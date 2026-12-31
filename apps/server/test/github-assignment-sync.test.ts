// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { AgentStore } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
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
