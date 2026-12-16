// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { AgentStore, localBackend, RulesPlannerEngine, TaskRunner } from "@based/brain";
import { githubFromEnv } from "../src/github.js";
import { auth, get, post, startApp } from "./helpers.js";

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
function deliver(base: string, patch = {}, name = repo, key = secret, event = "issues") {
  const body = JSON.stringify({ repository: { full_name: name }, issue: { ...issue, ...patch } });
  const signature = "sha256=" + createHmac("sha256", key).update(body).digest("hex");
  return post(base + "/github/v1/webhook", body, { "x-github-event": event, "x-hub-signature-256": signature });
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
