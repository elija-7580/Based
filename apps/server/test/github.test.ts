// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentStore, domain, githubIssueRowID, ScriptedEngine, localBackend, RulesPlannerEngine, TaskRunner } from "@based/brain";
import { deleteRows, plainText, rowsOf, WORKSPACE_TASKS_DATABASE_ID, type WorkspaceStore } from "@based/core";
import { githubFromEnv } from "../src/github.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { reviewGitHubTask } from "../../web/src/brain/github.js";
import { auth, get, post, startApp, TOKEN } from "./helpers.js";

const secret = "fixture-webhook-secret";
const token = "private-token";
const repo = "studio/site";
const projectID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const github = { secret, projects: { [repo]: projectID } };
const close: (() => Promise<void>)[] = [];
afterEach(async () => { for (const fn of close.splice(0)) await fn(); });

const issue = {
  number: 7, title: "Update the gallery", body: "private issue body",
  state: "open", updated_at: "2026-12-01T10:05:07Z",
};
function deliver(base: string, patch = {}, name = repo, key = secret, event = "issues", action = "edited", deliveryID?: string) {
  const body = JSON.stringify({ action, repository: { full_name: name }, issue: { ...issue, ...patch } });
  const signature = "sha256=" + createHmac("sha256", key).update(body).digest("hex");
  return post(base + "/github/v1/webhook", body, { "x-github-event": event, "x-hub-signature-256": signature, ...(deliveryID ? { "x-github-delivery": deliveryID } : {}) });
}

async function setup(extra = {}) {
  const app = await startApp({ github: { ...github, ...extra }, scheduleEvery: false });
  close.push(() => app.close());
  const a = new AgentStore(app.sync.store);
  a.createProject("Site", { id: projectID });
  return { app, a };
}

describe("GitHub issue intake", () => {
  it("is off without configuration and rejects invalid config or missing credentials", async () => {
    const app = await startApp();
    close.push(() => app.close());
    expect((await deliver(app.url)).status).toBe(404);
    expect(githubFromEnv({ BASED_GITHUB_PROJECTS: "{}" })).toBeUndefined();
    expect(githubFromEnv({ BASED_GITHUB_PROJECTS: '{"https://invalid.com":"id"}', BASED_GITHUB_TOKEN: token })).toBeUndefined();
    expect(githubFromEnv({ BASED_GITHUB_PROJECTS: JSON.stringify(github.projects), BASED_GITHUB_WEBHOOK_SECRET: secret })).toEqual(github);
  });

  it("only accepts signed issues for a configured repository on the dedicated public path", async () => {
    const { app, a } = await setup();
    const gate = await app.listenPublic(0);
    const url = "http://127.0.0.1:" + gate.port;
    expect((await get(url + "/agents/v1/background", {})).status).toBe(404);
    expect((await deliver(url, {}, repo, "incorrect")).status).toBe(401);
    expect((await deliver(url, {}, "unknown/repo")).status).toBe(403);
    expect((await deliver(url, {}, repo, secret, "ping")).body).toEqual({ accepted: false });
    expect(a.tasks()).toHaveLength(0);
    expect((await deliver(url)).body).toEqual({ accepted: true });
    expect((await deliver(url)).body).toEqual({ accepted: false });
    expect(a.tasks()).toHaveLength(1);
    const task = a.tasks()[0]!.data;
    expect(task).toMatchObject({ state: "question", projectID, githubIssue: { repo, number: 7, title: issue.title } });
    expect(task.question?.text).toContain("https://github.com/studio/site/issues/7");
    expect(JSON.stringify(task)).not.toContain(issue.body);
    await app.scheduler.cycle();
    expect(a.runs()).toHaveLength(0);
    const status = await get(app.url + "/agents/v1/background", auth);
    expect(status.body?.github).toMatchObject({ enabled: true, repositories: [{ repo, projectID, count: 1, lastIssue: 7 }] });
    expect(JSON.stringify(status)).not.toContain(secret);
  });

  it("preserves local decisions and ignores stale events across edits, close and reopen", async () => {
    const { app, a } = await setup();
    await deliver(app.url);
    const id = a.tasks()[0]!.id;
    await deliver(app.url, { updated_at: "2026-12-02T10:00:00Z", state: "closed" });
    expect(a.task(id).data.state).toBe("done");
    await deliver(app.url);
    expect(a.task(id).data.state).toBe("done");
    await deliver(app.url, { updated_at: "2026-12-03T10:00:00Z", title: "Revised gallery" });
    expect(a.task(id).data.question?.text).toContain("Revised gallery");
    const planner = new TaskRunner({ backend: localBackend(a), engine: () => new RulesPlannerEngine() });
    await planner.answer(id, "File as note");
    await deliver(app.url, { updated_at: "2026-12-04T10:00:00Z", title: "Another change" });
    expect(a.task(id).data.state).toBe("filed");
    expect(a.task(id).data.input).toContain("Revised gallery");
    expect(a.task(id).data.githubIssue?.title).toBe("Another change");
  });

  it("pulls from a fixed GitHub origin with an owner request only, excluding PRs and older closed issues", async () => {
    let calls = 0;
    const { app, a } = await setup({ token, fetch: async (url: string, init: RequestInit) => {
      expect(url).toContain("https://api.github.com/repos/studio/site/issues?");
      expect(init.redirect).toBe("error");
      expect(init.headers).toMatchObject({ Authorization: "Bearer " + token });
      calls++;
      return Response.json([issue, { ...issue, number: 8, pull_request: {} }, { ...issue, number: 9, state: "closed" }]);
    } });
    const url = app.url + "/github/v1/sync";
    expect((await post(url, { repo }, {})).status).toBe(401);
    expect((await post(url, { repo: "https://external.site" })).status).toBe(403);
    expect(calls).toBe(0);
    expect((await post(url, { repo })).body).toEqual({ imported: 1, truncated: false });
    expect((await post(url, { repo })).body).toEqual({ imported: 0, truncated: false });
    expect((await deliver(app.url)).body).toEqual({ accepted: false });
    expect(a.tasks()).toHaveLength(1);
    expect(JSON.stringify((await get(app.url + "/agents/v1/background")).body)).not.toContain(token);
  });
});

// BSD-678: Issues stehen auch als Zeilen im Aufgaben-Tracker (Board, Gantt, Projekt). GitHub ist nachgestellt:
// signierte Webhooks und ein `fetch`, das wie api.github.com antwortet.
describe("GitHub issues as rows in Tasks", () => {
  const rows = (store: WorkspaceStore) => rowsOf(store, WORKSPACE_TASKS_DATABASE_ID).filter((r) => r.trashedAt === undefined);
  const statusOf = (store: WorkspaceStore, id: string) => {
    const db = store.databases.get(WORKSPACE_TASKS_DATABASE_ID)!;
    const p = db.properties.find((x) => x.type === "status")!;
    const v = (store.blocks.get(id)?.values?.[p.id] as { status?: { _0?: string } } | undefined)?.status?._0;
    return p.options?.find((o) => o.id === v)?.name;
  };

  it("mirrors an open issue with project and link, follows title, close and reopen, and keeps local edits", async () => {
    const { app } = await setup();
    const store = app.sync.store;
    const rowID = githubIssueRowID(projectID, repo, 7);
    expect((await deliver(app.url)).body).toEqual({ accepted: true });
    expect(rows(store).map((r) => [r.id, plainText(r.text)])).toEqual([[rowID, "#7 Update the gallery"]]);
    expect(statusOf(store, rowID)).toBe("Not started");
    // Projekt-Option „Site“, ausdrücklich mit dem Agenten-Projekt verbunden; der Link steht in der Aufgabe
    const tasks = domain.projectTasks(store, projectID)!;
    expect(tasks.linked.map((l) => l.name)).toEqual(["Site"]);
    expect(tasks.tasks.map((t) => t.id)).toEqual([rowID]);
    expect(store.children("b:" + rowID).map((id) => plainText(store.blocks.get(id)!.text))).toEqual(["https://github.com/studio/site/issues/7"]);
    expect(JSON.stringify(store.blocks.get(rowID))).not.toContain(issue.body);

    // Titel auf GitHub geändert: die Aufgabe folgt, solange ihr Titel nicht von Hand geändert wurde
    await deliver(app.url, { title: "Update the gallery page", updated_at: "2026-12-01T10:06:00Z" });
    expect(plainText(store.blocks.get(rowID)!.text)).toBe("#7 Update the gallery page");
    store.setText(rowID, "Gallery (my wording)");
    await deliver(app.url, { title: "Gallery v2", updated_at: "2026-12-01T10:07:00Z" });
    expect(plainText(store.blocks.get(rowID)!.text)).toBe("Gallery (my wording)");

    // geschlossen auf GitHub → Completed; wieder geöffnet → zurück an den Anfang
    await deliver(app.url, { title: "Gallery v2", state: "closed", updated_at: "2026-12-01T10:08:00Z" }, repo, secret, "issues", "closed");
    expect(statusOf(store, rowID)).toBe("Completed");
    await deliver(app.url, { title: "Gallery v2", state: "open", updated_at: "2026-12-01T10:09:00Z" }, repo, secret, "issues", "reopened");
    expect(statusOf(store, rowID)).toBe("Not started");
    expect(rows(store)).toHaveLength(1);

    // gelöschte Aufgabe kommt mit dem nächsten Ereignis nicht wieder
    deleteRows(store, [rowID]);
    await deliver(app.url, { title: "Gallery v3", updated_at: "2026-12-01T10:10:00Z" });
    expect(rows(store)).toHaveLength(0);
    const status = await get(app.url + "/agents/v1/background", auth);
    expect(status.body?.github).toMatchObject({ repositories: [{ repo, tasks: true }] });
  });

  it("pull mirrors open issues only (no pull requests, no closed ones); \"tasks\": false keeps requests only", async () => {
    const api = async () => Response.json([issue, { ...issue, number: 8, pull_request: {} }, { ...issue, number: 9, state: "closed" }, { ...issue, number: 10, title: "Fix the footer" }]);
    const { app, a } = await setup({ token, fetch: api });
    expect((await post(app.url + "/github/v1/sync", { repo })).body).toEqual({ imported: 2, truncated: false });
    expect(rows(app.sync.store).map((r) => plainText(r.text)).sort()).toEqual(["#10 Fix the footer", "#7 Update the gallery"]);
    expect(a.tasks()).toHaveLength(2);

    const config = githubFromEnv({ BASED_GITHUB_PROJECTS: JSON.stringify({ [repo]: { projectID, tasks: false } }), BASED_GITHUB_TOKEN: token });
    expect(config).toMatchObject({ noTasks: [repo] });
    const off = await startApp({ github: { ...config!, fetch: api }, scheduleEvery: false });
    close.push(() => off.close());
    const agents = new AgentStore(off.sync.store);
    agents.createProject("Site", { id: projectID });
    expect((await post(off.url + "/github/v1/sync", { repo })).body).toEqual({ imported: 2, truncated: false });
    expect(agents.tasks()).toHaveLength(2);
    expect(off.sync.store.databases.has(WORKSPACE_TASKS_DATABASE_ID) ? rows(off.sync.store) : []).toHaveLength(0);
  });
});

it("recovers missed webhooks, assigns through MCP and closes on explicit completion only once", async () => {
  let now = Date.parse("2026-12-02T10:00:00Z");
  let remote = issue;
  let showChanges = false;
  const patches: unknown[] = [];
  const model = new ScriptedEngine({ script: [{ text: "Review ready" }] });
  const config = githubFromEnv({
    BASED_GITHUB_PROJECTS: JSON.stringify({ [repo]: { projectID, closeOnDone: true } }),
    BASED_GITHUB_WEBHOOK_SECRET: secret, BASED_GITHUB_TOKEN: token,
  });
  expect(config?.projects).toEqual(github.projects);
  const app = await startApp({
    github: { ...config!, reconcileMs: 50, fetch: async (url, init) => {
      expect(init?.redirect).toBe("error");
      expect(String(url)).toMatch(/^https:\/\/api.github.com\/repos\/studio\/site\/issues/);
      if (String(url).includes("?")) return Response.json(showChanges ? [remote] : []);
      expect(String(url)).toBe("https://api.github.com/repos/studio/site/issues/7");
      if (init?.method === "PATCH") {
        patches.push(JSON.parse(String(init.body)));
        remote = { ...remote, state: "closed", updated_at: "2026-12-03T12:00:00Z" };
      }
      return Response.json(remote);
    } },
    nowMillis: () => now, agentEngine: () => () => model, scheduleEvery: 3_600_000,
  });
  close.push(() => app.close());
  const agents = new AgentStore(app.sync.store, () => now);
  agents.createProject("Site", { id: projectID });
  const agent = agents.createAgent({ name: "Reviewer" });
  expect((await get(app.url + "/github/v1/status", {})).status).toBe(401);
  expect((await deliver(app.url)).body).toEqual({ accepted: true });
  expect((await deliver(app.url)).body).toEqual({ accepted: false });
  const id = agents.tasks()[0]!.id;
  now += 60_000;
  remote = { ...issue, title: "Missed edit", updated_at: "2026-12-02T10:01:00Z" };
  showChanges = true;
  await vi.waitFor(() => expect(agents.task(id).data.githubIssue?.title).toBe("Missed edit"));
  expect(model.requests).toHaveLength(0);
  const client = new Client({ name: "reviewer", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(app.url + "/mcp?tools=all"), { requestInit: { headers: auth } }));
  try {
    const call = async (name: string, args: Record<string, unknown>) => JSON.stringify((await client.callTool({ name, arguments: args })).content);
    expect(await call("get_project", { project_id: projectID })).toContain(id);
    const args = { agent: agent.id, task: "Review", issue_task_id: id };
    expect(await call("assign_task", args)).toContain("Assigned");
    await vi.waitFor(() => expect(agents.runs()[0]?.data.status).toBe("done"));
    const run = agents.runs()[0]!;
    expect(await call("assign_task", args)).toContain(run.id);
    const receipt = await call("get_run", { run_id: run.id });
    expect(receipt).toContain("Review ready");
    expect(receipt).toContain("Trigger: github.issue");
    expect(run.data).toMatchObject({ taskID: id, projectID, instructions: expect.stringContaining("Missed edit") });
    expect(model.requests).toHaveLength(1);
    expect(patches).toHaveLength(0);
  } finally { await client.close(); }
  const complete = () => domain.execute(domain.taskComplete, { store: agents.store, agents, actor: { kind: "user" }, permissions: new Set(["tasks.write"]) }, { taskID: id });
  expect(complete()).toMatchObject({ ok: true, changed: true });
  expect(complete()).toMatchObject({ ok: true, changed: false });
  expect(agents.task(id).data.githubIssue?.closeRequestedFor).toBeUndefined();
  const finish = { taskID: id, revision: (await get(app.url + "/github/v1/issues/" + id)).body!.revision };
  expect((await post(app.url + "/github/v1/complete", finish, {})).status).toBe(401);
  expect((await post(app.url + "/github/v1/complete", { ...finish, revision: "old" })).status).toBe(409);
  expect(patches).toHaveLength(0);
  const review = await reviewGitHubTask({ url: app.url, token: TOKEN }, id);
  expect(review.issue.title).toBe("Missed edit");
  await Promise.all([review.confirmCompletion(), review.confirmCompletion()]);
  await vi.waitFor(() => expect(agents.task(id).data.githubIssue?.state).toBe("closed"));
  expect(patches).toEqual([{ state: "closed" }]);
  expect((await deliver(app.url, remote)).body).toEqual({ accepted: false });
  remote = { ...issue, updated_at: "2026-12-04T12:00:00Z" };
  await deliver(app.url, remote);
  expect(agents.task(id).data.state).toBe("question");
  const status = await get(app.url + "/github/v1/status");
  expect(status.body).toMatchObject({ webhookEnabled: true, pullEnabled: true, repositories: [{ count: 1, closeOnDone: true, lastPullAt: expect.any(Number) }] });
  expect(JSON.stringify(status)).not.toContain(token);
  expect(agents.tasks()).toHaveLength(1);
  expect(patches).toHaveLength(1);
});

it("offers setup and errors without exposing credentials or making legacy mappings writable", async () => {
  const off = await startApp();
  close.push(() => off.close());
  expect((await get(off.url + "/github/v1/status")).body).toMatchObject({ enabled: false, fix: expect.stringContaining("BASED_GITHUB_PROJECTS") });
  const { app } = await setup({ token, fetch: async () => { throw new Error(token); } });
  expect((await post(app.url + "/github/v1/sync", { repo })).status).toBe(502);
  const result = await get(app.url + "/github/v1/status");
  expect(result.body).toMatchObject({ repositories: [{ closeOnDone: false, error: expect.any(String) }] });
  expect(JSON.stringify(result)).not.toContain(token);
});

it("continues a large backlog in bounded batches and reconciles changes within one second", async () => {
  const pages: number[] = [];
  let next = issue;
  const db = join(mkdtempSync(join(tmpdir(), "issues-")), "workspace.sqlite");
  const start = () => startApp({ db, scheduleEvery: false, github: { ...github, token, fetch: async (url) => {
    const params = new URL(String(url)).searchParams;
    if (pages.length === 6) expect(params.get("since")).toBe("2026-12-01T10:05:06.000Z");
    const page = Number(params.get("page"));
    pages.push(page);
    if (pages.length <= 5) return Response.json(Array.from({ length: 100 }, (_, n) => ({
      ...issue, number: 100 * page + n, state: "closed",
    })));
    return Response.json([next]);
  } } });
  const before = await start();
  new AgentStore(before.sync.store).createProject("Site", { id: projectID });
  expect((await post(before.url + "/github/v1/sync", { repo })).body).toMatchObject({ truncated: true });
  await before.close();
  const app = await start();
  close.push(() => app.close());
  const a = new AgentStore(app.sync.store);
  const sync = () => post(app.url + "/github/v1/sync", { repo });
  expect((await sync()).body).toMatchObject({ imported: 1, truncated: false });
  expect(pages).toEqual([1, 2, 3, 4, 5, 6]);
  next = { ...issue, title: "Corrected" };
  await sync();
  expect(a.tasks()[0]?.data.githubIssue?.title).toBe("Corrected");
  expect(a.tasks()).toHaveLength(1);
});

it("requires fresh confirmation after a concurrent edit and declines a pull request", async () => {
  let remote: Record<string, unknown> = { ...issue, title: "New title", updated_at: "2026-12-10T10:00:00Z" };
  let patches = 0;
  const { app, a } = await setup({ token, closeOnDone: [repo], fetch: async (_url: string, init: RequestInit) => {
    if (init.method === "PATCH") patches++;
    return Response.json(remote);
  } });
  await deliver(app.url);
  const taskID = a.tasks()[0]!.id;
  const finish = async () => post(app.url + "/github/v1/complete", {
    taskID, revision: (await get(app.url + "/github/v1/issues/" + taskID)).body!.revision,
  });
  expect((await finish()).status).toBe(200);
  await vi.waitFor(() => expect(a.task(taskID).data.githubIssue?.title).toBe("New title"));
  expect(a.task(taskID).data.state).toBe("question");
  remote = { ...remote, pull_request: {} };
  await finish();
  await vi.waitFor(async () => expect((await get(app.url + "/github/v1/status")).body).toMatchObject({
    repositories: [{ closeError: expect.stringContaining("not confirmed") }],
  }));
  expect(patches).toBe(0);
});

it("binds completion to the reviewed content, follows close and reopen, and retries only confirmed rejections", async () => {
  let remote = issue;
  let patches = 0;
  const { app, a } = await setup({ token, closeOnDone: [repo], fetch: async (_url: string, init: RequestInit) => {
    if (init.method === "PATCH") {
      if (++patches === 1) return new Response(null, { status: 403 });
      remote = { ...remote, state: "closed" };
    }
    return Response.json(remote);
  } });
  await deliver(app.url, {}, repo, secret, "issues", "opened");
  const taskID = a.tasks()[0]!.id;
  const agentID = a.createAgent({ name: "Author" }).id;
  const review = () => a.assignIssue(taskID, { agentID }, "Review").run.id;
  const first = review();
  const read = async () => (await get(app.url + "/github/v1/issues/" + taskID)).body!;
  const initial = await read();
  expect(initial).toMatchObject({ revision: expect.any(String), title: issue.title, closeOnDone: true });
  remote = { ...issue, title: "Same-second update" };
  await deliver(app.url, remote);
  const updated = review();
  expect(updated).not.toBe(first);
  expect((await deliver(app.url, {}, repo, secret, "issues", "opened")).body).toEqual({ accepted: false });
  expect(review()).toBe(updated);
  const finish = (revision: unknown) => post(app.url + "/github/v1/complete", { taskID, revision });
  expect((await finish(initial.revision)).status).toBe(409);
  expect(patches).toBe(0);
  await deliver(app.url, { ...remote, state: "closed" }, repo, secret, "issues", "closed");
  expect(a.task(taskID).data.state).toBe("done");
  await deliver(app.url, remote, repo, secret, "issues", "reopened");
  expect(a.task(taskID).data.state).toBe("question");
  expect((await deliver(app.url, { ...remote, state: "closed" }, repo, secret, "issues", "closed")).body).toEqual({ accepted: false });
  expect(a.task(taskID).data.state).toBe("question");
  const current = await read();
  expect((await finish(current.revision)).status).toBe(200);
  await vi.waitFor(async () => expect((await get(app.url + "/github/v1/status")).body).toMatchObject({
    repositories: [{ closeError: expect.stringContaining("rejected"), pending: [], needsReview: [taskID] }],
  }));
  expect((await finish(current.revision)).status).toBe(200);
  await vi.waitFor(() => expect(a.task(taskID).data.githubIssue?.state).toBe("closed"));
  expect(patches).toBe(2);
});

it("does not drop an approved revision while an obsolete preflight is still in flight", async () => {
  let remote = issue;
  let release!: () => void;
  let reads = 0, writes = 0;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  const { app, a } = await setup({ token, closeOnDone: [repo], fetch: async (_url: string, init: RequestInit) => {
    if (init.method === "PATCH") {
      writes++;
      remote = { ...remote, state: "closed" };
    } else if (++reads === 1) await wait;
    return Response.json(remote);
  } });
  await deliver(app.url);
  const id = a.tasks()[0]!.id;
  const review = () => reviewGitHubTask({ url: app.url, token: TOKEN }, id);
  await (await review()).confirmCompletion();
  remote = { ...issue, title: "New approval", updated_at: "2026-12-09T10:00:00Z" };
  await deliver(app.url, remote);
  await (await review()).confirmCompletion();
  release();
  await vi.waitFor(() => expect(a.task(id).data.githubIssue?.state).toBe("closed"));
  expect(writes).toBe(1);
});

it("distinguishes an interleaved replay from a real second closure by GitHub delivery ID", async () => {
  const { app, a } = await setup();
  const event = (name: string, delivery: string, patch = {}) => deliver(app.url, patch, repo, secret, "issues", name, delivery);
  await event("opened", "a");
  await event("edited", "b");
  await event("edited", "c", { title: "Revised" });
  await event("edited", "b");
  expect(a.tasks()[0]!.data.githubIssue?.title).toBe("Revised");
  await event("closed", "d", { state: "closed" });
  await event("reopened", "e");
  await event("closed", "d", { state: "closed" });
  expect(a.tasks()[0]!.data.state).toBe("question");
  await event("closed", "f", { state: "closed" });
  expect(a.tasks()[0]!.data.state).toBe("done");
});

it("does not retry an earlier review once the owner requested closure", async () => {
  const { app, a } = await setup();
  await deliver(app.url);
  const id = a.tasks()[0]!.id;
  const { run } = a.assignIssue(id, { agentID: a.createAgent({ name: "Review" }).id }, "Check");
  a.updateRun(run.id, { status: "failed", result: "Offline" });
  expect(a.activity(a.run(run.id)!).retry).toBe(true);
  a.completeIssue(id, true);
  expect(a.activity(a.run(run.id)!).blocked).toContain("GitHub");
  expect(a.retryRun(run.id)?.data.status).toBe("failed");
});
