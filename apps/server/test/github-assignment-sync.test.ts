// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { AgentStore, briefText, ChatStore, CHECK_IN_ID, fromMs } from "@based/brain";
import { openTasks, projectOnlyRows } from "@based/brain/home";
import { storeRunBackend } from "../src/scheduler.js";
import { derivedID, MemoryPersistence, WorkspaceStore } from "@based/core";
import { openNodeDatabase } from "@based/sync/node";
import { EffectLedger } from "../src/effect-ledger.js";
import { createGithub } from "../src/github.js";
import { silentLogger } from "../src/log.js";
import { Router, type RouteContext } from "../src/router.js";

test("refreshes existing assignments on upgrade and login changes, ignoring stale pulls", async () => {
  const db = openNodeDatabase();
  const store = new WorkspaceStore({ node: "fixture", persistence: new MemoryPersistence() });
  const agents = new AgentStore(store);
  const projectID = agents.createProject("Website").id, repo = "studio/site";
  const issue = { number: 1, title: "Website", updated_at: "2026-12-01T10:05:07Z", state: "open", assignees: [{ login: "Alice" }] };
  const requests: URLSearchParams[] = [];
  let login = "alice", delay = false;
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const github = createGithub(store, { projects: {}, fetch: async input => {
    const url = new URL(String(input));
    if (url.pathname === "/user") return Response.json({ login });
    if (!url.pathname.endsWith("/issues")) return Response.json([]);
    requests.push(url.searchParams);
    if (delay) {
      await waiting;
      return Response.json([{ ...issue, updated_at: "2026-12-02T10:05:07Z", title: "Stale" }]);
    }
    return Response.json([issue]);
  } }, Date.now, new EffectLedger(db), false, db);
  const router = new Router({ token: randomUUID(), log: silentLogger });
  github.register(router);
  const invoke = async (method: string, path: string, data: unknown) =>
    router.routes.find(r => r.method === method && r.path === "/github/v1/" + path)!.handler({ body: Buffer.from(JSON.stringify(data)) } as RouteContext);
  const connect = async () => expect((await invoke("PUT", "connection", { token: randomUUID(), repositories: [{ repo, projectID }] }))?.status).toBe(200);
  const sync = () => invoke("POST", "sync", { repo });
  try {
    db.run("INSERT INTO server_github_sync VALUES (?, ?, ?, ?, ?)", [repo, projectID, Date.now(), Date.now(), 6]);
    await connect();
    expect((await sync())?.status).toBe(200);
    expect(requests[0]?.get("page")).toBe("1");
    expect(requests[0]?.has("since")).toBe(false);
    expect(agents.tasks()[0]?.data.githubIssue?.assignedToAccount).toBe(true);

    delay = true;
    const stale = sync();
    expect(requests[1]?.has("since")).toBe(true);
    login = "bob";
    await connect();
    delay = false;
    const fresh = sync();
    release();
    expect((await fresh)?.status).toBe(200);
    expect((await stale)?.status).toBe(502);
    expect(requests[2]?.has("since")).toBe(false);
    expect(agents.tasks()[0]?.data.githubIssue).toMatchObject({ title: "Website", assignedToAccount: false });

    login = "alice";
    await connect();
    expect((await sync())?.status).toBe(200);
    expect(requests[3]?.has("since")).toBe(false);
    expect(agents.tasks()).toHaveLength(1);
    expect(agents.tasks()[0]?.data.githubIssue?.assignedToAccount).toBe(true);
  } finally { release(); github.stop(); db.close(); }
});

test("100 mirrored issues yield two assignments and one adopted task in the scheduled briefing", async () => {
  const now = Date.UTC(2026, 11, 30, 10);
  const db = openNodeDatabase();
  const store = new WorkspaceStore({ node: "issues", persistence: new MemoryPersistence(), now: () => fromMs(now) });
  const agents = new AgentStore(store, () => now);
  const projectID = agents.createProject("Website").id, repo = "studio/site";
  const issues = Array.from({ length: 100 }, (_, i) => ({
    number: i + 1, title: "Work item " + (i + 1), updated_at: new Date(now - 60000).toISOString(),
    state: "open", assignees: i < 2 ? [{ login: "Alice" }] : [],
  }));
  const github = createGithub(store, { projects: {}, fetch: async input => {
    const url = new URL(String(input));
    if (url.pathname === "/user") return Response.json({ login: "alice" });
    return Response.json(url.pathname.endsWith("/issues") && url.searchParams.get("page") === "1" ? issues : []);
  } }, () => now, new EffectLedger(db), false, db);
  const router = new Router({ token: randomUUID(), log: silentLogger });
  github.register(router);
  const invoke = async (method: string, path: string, data: unknown) =>
    router.routes.find(r => r.method === method && r.path === "/github/v1/" + path)!.handler({ body: Buffer.from(JSON.stringify(data)) } as RouteContext);
  const sync = async () => expect((await invoke("POST", "sync", { repo }))?.status).toBe(200);
  const mine = () => openTasks(store, Infinity, projectOnlyRows(agents.snapshot())).map(t => t.title).sort();
  try {
    expect((await invoke("PUT", "connection", { token: randomUUID(), repositories: [{ repo, projectID }] }))?.status).toBe(200);
    await sync();
    const third = agents.tasks().find(t => t.data.githubIssue?.number === 3)!.id;
    agents.setPersonalIssue(third, true);
    await sync();
    expect(mine()).toEqual(["#1 Work item 1", "#2 Work item 2", "#3 Work item 3"]);
    agents.setCheckIn({ enabled: true, everyHours: 1 }, "Europe/Vienna");
    agents.pollBriefing = () => true;
    const run = agents.fireDueSchedule(CHECK_IN_ID)!.id;
    expect(agents.claimRun(run, "server")).toBe(true);
    const brief = await storeRunBackend(agents, new ChatStore(store)).briefing!(run, now);
    for (const title of mine()) expect(briefText(brief!.text)).toContain(title);
    expect(briefText(brief!.text)).not.toContain("Work item 4");
    const asks = agents.tasks().map(t => derivedID("ask", t.id, String(t.data.updatedAt)));
    expect(brief!.receipt.attention.filter(key => asks.includes(key))).toEqual([]);
    issues[0]!.assignees = [];
    issues[3]!.assignees = [{ login: "alice" }];
    issues[2]!.state = "closed";
    issues[2]!.updated_at = new Date(now - 30000).toISOString();
    await sync();
    expect(mine()).toEqual(["#2 Work item 2", "#4 Work item 4"]);
    issues[2]!.state = "open";
    issues[2]!.updated_at = new Date(now).toISOString();
    await sync();
    expect(mine()).toEqual(["#2 Work item 2", "#3 Work item 3", "#4 Work item 4"]);
    expect(openTasks(store, Infinity)).toHaveLength(100);
    // Adoption survives reassignment in both directions. Import never assigns
    // the source issue or changes its open state on behalf of the local user.
    for (const login of ["alice", "someone-else"]) {
      issues[2]!.assignees = [{ login }];
      await sync();
      await sync();
      expect(agents.tasks().filter(t => t.data.githubIssue?.number === 3)).toHaveLength(1);
      expect(agents.tasks().find(t => t.id === third)?.data.personalIssue).toBe(true);
      expect(mine()).toEqual(["#2 Work item 2", "#3 Work item 3", "#4 Work item 4"]);
      expect(openTasks(store, Infinity)).toHaveLength(100);
    }
    agents.setPersonalIssue(third, false);
    expect(mine()).toHaveLength(2);
  } finally { github.stop(); db.close(); }
});
