// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { OWNER } from "../src/share.js";
import { auth, get, post, startApp } from "./helpers.js";

it("keeps a private space, two organisations and a guest separate even with identical titles and server tokens", async () => {
  const apps: Awaited<ReturnType<typeof startApp>>[] = [];
  try {
    for (let n = 0; n < 3; n++) apps.push(await startApp({ scheduleEvery: false }));
    const rows = await Promise.all(apps.map(async app => {
      const id = app.pages.create({ title: "Lunora", markdown: "" });
      const { workspaceID, memberID } = (await get(app.url + "/sync/v2/info")).body!.scope as { workspaceID: string; memberID: string };
      return { app, id, headers: { ...auth, "X-Based-Workspace": workspaceID, "X-Based-Member": memberID } };
    }));
    expect(new Set(rows.map(r => r.headers["X-Based-Workspace"])).size).toBe(3);
    const bytes = "Lunora";
    const asset = "/sync/v2/asset/" + createHash("sha256").update(bytes).digest("hex");
    const search = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "run_tool", arguments: { name: "search", args: { query: "Lunora" } } } };
    for (const { app, id, headers } of rows) {
      const guest = app.share.createUser("Ari");
      app.share.setGrant(guest.id, id, "view", OWNER);
      const guestAuth = { Authorization: "Bearer " + app.share.issueUserToken(guest.id)! };
      const guestScope = (await get(app.url + "/sync/v2/info", guestAuth)).body!.scope as { memberID: string };
      const read = { ...headers, ...guestAuth, "X-Based-Member": guestScope.memberID };
      expect((await get(app.url + "/sync/v2/pull", read)).status).toBe(200);
      expect((await get(app.url + "/sync/v2/pull", { ...headers, ...guestAuth })).status).toBe(403);
      expect((await fetch(app.url + asset, { method: "PUT", headers, body: bytes })).ok).toBe(true);
      const paths = ["/sync/v2/pull", "/connections/v1", "/agents/v1/policy", "/calendar/v1/accounts", asset];
      for (const path of paths) expect((await get(app.url + path, headers)).status, path).toBe(200);
      const mcp = { Accept: "application/json, text/event-stream" };
      const response = await fetch(app.url + "/mcp", {
        method: "POST", headers: { ...headers, ...mcp, "Content-Type": "application/json" }, body: JSON.stringify(search),
      });
      expect(response.status).toBe(200);
      const results = await response.text();
      expect(results).toContain(id);
      const before = app.sync.seq;
      for (const other of rows.filter(row => row.app !== app)) {
        expect(results).not.toContain(other.id);
        const create = { ...search, params: { name: "run_tool", arguments: { name: "create_page", args: { title: "Wrong workspace" } } } };
        expect((await post(app.url + "/mcp", create, { ...other.headers, ...mcp })).status).toBe(403);
        for (const path of paths) expect((await get(app.url + path, other.headers)).status, path).toBe(403);
        expect((await post(app.url + "/sync/v2/push", { records: [], deletions: [] }, other.headers)).status).toBe(403);
        expect((await post(app.url + "/mcp", search, { ...other.headers, ...mcp })).status).toBe(403);
        expect((await get(app.url + "/sync/v2/pull", { ...read, "X-Based-Workspace": other.headers["X-Based-Workspace"] })).status).toBe(403);
      }
      expect(app.sync.seq).toBe(before);
    }
  } finally { await Promise.all(apps.map(app => app.close())); }
});
