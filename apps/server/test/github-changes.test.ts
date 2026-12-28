// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was sich ändert, während eine Anfrage an GitHub läuft oder ein Ereignis verspätet kommt: Zuordnung, Schreibrecht,
// Labels, Kommentare und CI-Status. GitHub ist nachgestellt (github-fake.ts), jede Antwort lässt sich anhalten.
import { mkdtempSync } from "node:fs";
import { createHmac } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { AgentStore, COMMENT_TYPE, listRecords, type CommentData, type ToolHost } from "@based/brain";
import { startFakeGithub } from "./github-fake.js";
import { auth, post, startApp } from "./helpers.js";
import { until } from "./mail-helpers.js";

const closers: (() => Promise<void>)[] = [];
afterEach(async () => { for (const fn of closers.splice(0)) await fn(); });
const REPO = "studio/site";

/** Hält die erste passende Anfrage an, bis `open()` gerufen wird. */
function gate(match: (method: string, path: string) => boolean) {
  let open!: () => void, reached!: () => void, used = false;
  const wait = new Promise<void>((r) => { open = r; }), hit = new Promise<void>((r) => { reached = r; });
  return { open, hit, async pass(method: string, path: string) { if (!used && match(method, path)) { used = true; reached(); await wait; } } };
}

async function setup() {
  const github = await startFakeGithub();
  closers.push(() => github.close());
  let held: ReturnType<typeof gate> | undefined;
  let answer: ((path: string) => Response | undefined) | undefined;
  let tools!: ToolHost;
  const app = await startApp({
    db: join(mkdtempSync(join(tmpdir(), "github-changes-")), "workspace.sqlite"), scheduleEvery: false, mail: false,
    github: { projects: {}, api: github.url, fetch: async (url, init) => {
      const u = new URL(String(url));
      const response = answer?.(u.pathname + u.search) ?? await fetch(url as string, init);
      await held?.pass(init?.method ?? "GET", u.pathname);
      return response;
    } },
    agentEngine: (_store, ctx) => { tools = ctx.github!; return () => undefined; },
  });
  closers.push(() => app.close());
  const agents = new AgentStore(app.sync.store);
  const project = agents.createProject("Site");
  github.repo(REPO);
  const connect = async (repositories: object[], token?: string) => {
    const r = await fetch(app.url + "/github/v1/connection", { method: "PUT", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ ...(token ? { token } : {}), repositories }) });
    return r.status;
  };
  expect(await connect([{ repo: REPO, projectID: project.id, write: true }], github.token)).toBe(200);
  const hook = await (await fetch(app.url + "/github/v1/connection/webhook", { headers: auth })).json() as { path: string; secret: string };
  const send = async (event: string, payload: object, delivery = "d-" + Math.random()) => {
    const body = JSON.stringify({ repository: { full_name: REPO }, ...payload });
    return post(app.url + hook.path, body, { "x-github-event": event, "x-github-delivery": delivery, "x-hub-signature-256": "sha256=" + createHmac("sha256", hook.secret).update(body).digest("hex") });
  };
  const sync = () => post(app.url + "/github/v1/sync", { repo: REPO });
  const issue = () => agents.tasks()[0]!.data.githubIssue!;
  const comments = () => listRecords<CommentData>(app.sync.store, COMMENT_TYPE).map((c) => c.data.body).sort();
  return { github, app, agents, project, connect, send, sync, issue, comments, tools,
    hold: (match: (method: string, path: string) => boolean) => (held = gate(match)),
    answer: (fn: typeof answer) => { answer = fn; } };
}

it("checks write access again before the comment and before closing", async () => {
  const s = await setup();
  const number = await s.github.openIssue(REPO, "Gallery");
  await s.sync();
  const readOnly = () => s.connect([{ repo: REPO, projectID: s.project.id, write: false }]);
  const writes = () => s.github.requests.filter((r) => r.method !== "GET").map((r) => r.method);
  let held = s.hold((m, p) => m === "GET" && p.endsWith("/issues/" + number));
  let result = s.tools.call("github_close_issue", { issue: `${REPO}#${number}`, comment: "Done." });
  await held.hit;
  await readOnly();
  held.open();
  expect(await result).toMatchObject({ isError: true });
  expect(writes()).toEqual([]);

  await s.connect([{ repo: REPO, projectID: s.project.id, write: true }]);
  held = s.hold((m, p) => m === "POST" && p.endsWith("/comments"));
  result = s.tools.call("github_close_issue", { issue: `${REPO}#${number}`, comment: "Done." });
  await held.hit;
  await readOnly();
  held.open();
  expect(await result).toMatchObject({ isError: true, text: expect.stringContaining("comment was posted") });
  expect(writes()).toEqual(["POST"]);
  expect(s.github.snapshot()[REPO]!.issues[0]!.state).toBe("open");
});

it("a sync that started before the repository moved writes nothing, and the new project starts from the beginning", async () => {
  const s = await setup();
  await s.github.openIssue(REPO, "First");
  await s.sync();
  expect(s.agents.tasks().map((t) => t.data.projectID)).toEqual([s.project.id]);
  await s.github.openIssue(REPO, "Second");
  const other = s.agents.createProject("Shop");
  const held = s.hold((m, p) => m === "GET" && p.endsWith("/issues"));
  const running = s.sync();
  await held.hit;
  await s.connect([{ repo: REPO, projectID: other.id, write: true }]);
  held.open();
  expect((await running).status).toBe(502);
  expect(s.agents.tasks()).toHaveLength(1);
  expect((await s.sync()).body).toMatchObject({ imported: 2 });
  expect(s.agents.tasks().filter((t) => t.data.projectID === other.id)).toHaveLength(2);
});

it("a repeated delivery does not bring back earlier labels", async () => {
  const s = await setup();
  const at = "2026-12-22T09:00:00Z";
  const issue = (labels: string[]) => ({ number: 3, title: "Labels", state: "open", updated_at: at, labels: labels.map((name) => ({ name })) });
  await s.send("issues", { action: "opened", issue: issue([]) }, "a");
  await s.send("issues", { action: "labeled", issue: issue(["bug"]) }, "b");
  await s.send("issues", { action: "labeled", issue: issue(["bug", "ui"]) }, "c");
  expect(s.issue().labels).toEqual(["bug", "ui"]);
  await s.send("issues", { action: "labeled", issue: issue(["bug"]) }, "b");
  expect(s.issue().labels).toEqual(["bug", "ui"]);
});

it("late comment events restore neither a deleted comment nor an earlier text", async () => {
  const s = await setup();
  const number = await s.github.openIssue(REPO, "Gallery");
  await s.sync();
  const issue = { number, title: "Gallery", state: "open", updated_at: "2026-12-22T10:00:00Z", labels: [] };
  const comment = (id: number, body: string, updated_at = "2026-12-22T10:00:00Z") => ({ id, body, user: { login: "ada" }, created_at: "2026-12-22T10:00:00Z", updated_at });
  await s.send("issue_comment", { action: "deleted", issue, comment: comment(1, "Gone") });
  await s.send("issue_comment", { action: "created", issue, comment: comment(1, "Gone") });
  expect(s.comments()).toEqual([]);
  await s.send("issue_comment", { action: "edited", issue, comment: comment(2, "New text", "2026-12-22T10:05:00Z") });
  await s.send("issue_comment", { action: "created", issue, comment: comment(2, "Old text") });
  expect(s.comments()).toEqual(["New text"]);
});

it("reads every changed comment, also beyond one page", async () => {
  const s = await setup();
  const number = await s.github.openIssue(REPO, "Busy");
  await s.github.comment(REPO, number, "start");
  await s.sync();
  expect(s.comments()).toEqual(["start"]);
  const all = Array.from({ length: 250 }, (_, i) => {
    const at = new Date(Date.parse("2026-12-22T12:00:00Z") + Math.floor(i / 3) * 1000).toISOString();
    return { id: 9000 + i, body: "c" + String(i).padStart(3, "0"), user: { login: "ada" }, created_at: at, updated_at: at, issue_url: `${s.github.url}/repos/${REPO}/issues/${number}` };
  });
  s.answer((path) => {
    if (!path.includes("/issues/comments?")) return undefined;
    const q = new URL("http://x" + path).searchParams;
    const since = Date.parse(q.get("since") ?? "1970-01-01T00:00:00Z"), page = Number(q.get("page") ?? 1);
    const list = all.filter((c) => Date.parse(c.updated_at) >= since);
    if (q.get("direction") !== "asc") list.reverse();
    return Response.json(list.slice((page - 1) * 100, page * 100));
  });
  await s.sync();
  expect(s.comments()).toHaveLength(251);
}, 20_000);

it("shows a passing CI status only for the current commit and a complete answer", async () => {
  const s = await setup();
  const number = await s.github.openIssue(REPO, "Gallery");
  const pull = await s.github.openPull(REPO, "Fix", `Fixes #${number}`, "aaaaaaa1");
  await s.github.setCheck(REPO, "aaaaaaa1", "test", "success");
  let status: () => Response = () => Response.json({ state: "success", statuses: [{}] });
  let runs: (() => Response) | undefined;
  s.answer((path) => (path.endsWith("/status") ? status() : path.includes("/check-runs") ? runs?.() : undefined));
  await s.sync();
  const checks = () => s.issue().pulls?.[0]?.checks;
  await until(() => checks() === "passing");
  // neuer Commit per Webhook: der alte Status gilt nicht weiter, auch wenn das Nachlesen noch läuft
  const held = s.hold((m, p) => m === "GET" && p.endsWith("/pulls"));
  const current = { number: pull, title: "Fix", body: `Fixes #${number}`, state: "open", updated_at: "2027-01-01T00:00:00Z", head: { sha: "bbbbbbb2" } };
  await s.send("pull_request", { action: "synchronize", pull_request: current });
  await held.hit;
  expect(checks()).toBeUndefined();
  // ein verspätetes Ereignis der vorigen Fassung ändert nichts
  await s.send("pull_request", { action: "edited", pull_request: { ...current, title: "Earlier title", updated_at: "2026-12-01T00:00:00Z" } });
  expect(s.issue().pulls?.[0]?.title).toBe("Fix");
  held.open();
  await until(async () => (await s.sync()).status === 200);

  await s.github.setPull(REPO, pull, { sha: "ccccccc3" });
  s.github.repo(REPO).pulls.get(pull)!.updated_at = "2027-01-02T00:00:00Z";
  await s.github.setCheck(REPO, "ccccccc3", "test", "success");
  status = () => new Response(null, { status: 403 });
  await s.sync();
  expect(checks(), "Status nicht lesbar").toBeUndefined();
  status = () => Response.json({ state: "pending", statuses: [] });
  runs = () => Response.json({ total_count: 3, check_runs: [{ status: "completed", conclusion: "success" }] });
  await s.sync();
  expect(checks(), "unvollständige Liste").toBeUndefined();
  runs = undefined;
  await s.sync();
  expect(checks()).toBe("passing");
});

it("needs a request ID for a comment and takes issue addresses of this GitHub only", async () => {
  const s = await setup();
  const number = await s.github.openIssue(REPO, "Gallery");
  await s.sync();
  const taskID = s.agents.tasks()[0]!.id;
  for (const extra of [{}, { requestID: "x" }, { requestID: 5 }]) expect((await post(s.app.url + "/github/v1/comment", { taskID, body: "Hi", ...extra })).status).toBe(400);
  expect((await post(s.app.url + "/github/v1/labels", { taskID, labels: [], requestID: "?" })).status).toBe(400);
  expect(s.github.requests.filter((r) => r.method !== "GET")).toEqual([]);
  expect(await s.tools.call("github_issue", { issue: `https://example.com/${REPO}/issues/${number}` })).toMatchObject({ isError: true });
  for (const base of [s.github.url, "https://github.com"]) expect(await s.tools.call("github_issue", { issue: `${base}/${REPO}/issues/${number}` })).toMatchObject({ isError: false });
});

it("GitHub gave no answer: the same request says so until a person posts again, a finished one says it is there", async () => {
  const s = await setup();
  await s.github.openIssue(REPO, "Gallery");
  await s.sync();
  const taskID = s.agents.tasks()[0]!.id;
  const comment = async (requestID: string) => {
    const r = await post(s.app.url + "/github/v1/comment", { taskID, body: "Fixed", requestID });
    return { ...r.body as object, status: r.status };
  };
  s.answer((path) => (path.endsWith("/comments") ? new Response(null, { status: 503 }) : undefined));
  expect(await comment("request-1")).toMatchObject({ status: 504, uncertain: true });
  s.answer(() => undefined);
  const again = await comment("request-1");
  expect(again).toMatchObject({ status: 409, uncertain: true });
  expect(again).toHaveProperty("error", expect.not.stringContaining("already sent"));
  expect(await comment("request-2")).toMatchObject({ status: 200 });
  expect(await comment("request-2")).toMatchObject({ status: 409, done: true });
  // Während die erste Anfrage noch läuft, wartet die zweite auf ihr Ergebnis.
  const held = s.hold((m, p) => m === "POST" && p.endsWith("/comments"));
  const both = [comment("request-3"), comment("request-3")];
  await held.hit;
  held.open();
  for (const r of await Promise.all(both)) expect(r).toMatchObject({ status: 200 });
  expect(s.github.requests.filter((r) => r.method === "POST" && r.path.endsWith("/comments"))).toHaveLength(2);
});
