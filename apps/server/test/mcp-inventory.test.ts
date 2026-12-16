// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { setPrivateNote } from "@based/brain/crm";
import { afterEach, beforeEach, expect, it } from "vitest";
import { auth, startApp } from "./helpers.js";

let app: Awaited<ReturnType<typeof startApp>>;
const clients: Client[] = [];
beforeEach(async () => { app = await startApp(); });
afterEach(async () => {
  for (const client of clients.splice(0)) await client.close();
  await app.close();
});

async function connect(name: string) {
  const client = new Client({ name, version: "1" });
  clients.push(client);
  await client.connect(new StreamableHTTPClientTransport(new URL(app.url + "/mcp"), { requestInit: { headers: auth } }));
  return async (tool: string, args: Record<string, unknown> = {}, expectError = false) => {
    const result = await client.callTool({ name: "run_tool", arguments: { name: tool, args } });
    const text = (result.content as { text: string }[]).map((r) => r.text).join("\n");
    expect(!!result.isError, text).toBe(expectError);
    return text;
  };
}
function idIn(text: string) {
  const id = /id: ([a-f0-9-]{36})/i.exec(text)?.[1];
  if (!id) throw new Error("Missing id: " + text);
  return id;
}

it("reads real sidebar order, page layout and inline database ids without leaking content or signed image URLs", async () => {
  const call = await connect("designer");
  const root = idIn(await call("create_page", { title: "Home", markdown: "private body" }));
  const one = idIn(await call("create_page", { title: "One", parent: root }));
  const two = idIn(await call("create_page", { title: "Two", parent: root }));
  await call("update_page", { id: root, icon: "🎯", font: "serif", full_width: true, cover: "gradient:3", cover_height: 1.5 });
  await call("update_page", { id: two, cover: "https://example.org/photo?signature=secret" });
  await call("move_page", { id: two, before: one });
  const db = (await call("create_database", { title: "Tasks", parent_id: one, properties: { Due: "date" } })).split(" ")[2]!;
  await call("add_row", { id: db, title: "hidden row" });
  const input = { view: "tree", root, limit: 2 };
  const first = await call("get_workspace", input);
  const last = await call("get_workspace", { ...input, offset: 2 });
  expect(first + last).not.toMatch(/secret|private body|hidden row/);
  expect(JSON.parse(first)).toMatchObject({ pages: [
    { id: root, children: 2, style: { font: "serif", full_width: true, icon: "🎯", cover: "gradient:3", cover_height: 1.5 } },
    { id: two, parent: root, style: { remote_cover: true } },
  ], nextOffset: 2 });
  expect(JSON.parse(last)).toMatchObject({ pages: [{ id: one }, { parent: one, kind: "database", database_id: db }], nextOffset: null });
  expect(JSON.parse(await call("get_workspace", { ...input, depth: 0 })).pages).toHaveLength(1);
  await call("trash_page", { id: two });
  await call("get_workspace", { ...input, root: two }, true);
  await call("get_workspace", { ...input, depth: -1 }, true);
});

it("carries current memory across MCP clients and rejects obsolete replacement ids", async () => {
  const writer = await connect("writer");
  const page = idIn(await writer("create_page", { title: "Project" }));
  const old = idIn(await writer("remember", { type: "Work", fact: "Launch in May", about: [page] }));
  await writer("remember", { fact: "Pays 900 € salary to an assistant." });
  await writer("remember", { type: "People", fact: "Sam works in logistics" });
  const reader = await connect("reader");
  const initial = await reader("about_me", { view: "memories", limit: 1 });
  expect(JSON.parse(initial)).toMatchObject({ total: 2, nextOffset: 1 });
  expect(initial).not.toContain("salary");
  const input = { view: "memories", about: page, type: "Work" };
  expect(JSON.parse(await reader("about_me", input)).memories).toMatchObject([{ id: old, fact: "Launch in May" }]);
  const current = idIn(await reader("remember", { replaces: old, fact: "Launch in June", type: "Work", about: [page] }));
  await writer("remember", { replaces: old, fact: "Launch in July" }, true);
  expect(JSON.parse(await writer("about_me", input))).toMatchObject({ total: 1, memories: [{ id: current, fact: "Launch in June" }] });
});

it("pages contacts without their private notes and records an interaction without sending anything", async () => {
  const call = await connect("assistant");
  const input = { format: "json", kind: "person", limit: 1 };
  expect(JSON.parse(await call("crm_search", input))).toEqual({ total: 0, nextOffset: null, results: [] });
  const a = idIn(await call("crm_save", { kind: "person", name: "Anne", email: "anne@example.org" }));
  const b = idIn(await call("crm_save", { kind: "person", name: "Bo", phone: "+431234560" }));
  setPrivateNote(app.sync.store, a, { body: "not shared", agents: false });
  await call("crm_save", { id: a, contacted_today: true });
  await call("crm_save", { id: a, email: "bad address" }, true);
  await call("crm_save", { name: "Other", kind: "person", contacted_today: true }, true);
  const first = await call("crm_search", input);
  expect(first).not.toContain("not shared");
  expect(JSON.parse(first)).toMatchObject({ total: 2, nextOffset: 1, results: [{ id: a, email: "anne@example.org", last_contact_ms: expect.any(Number) }] });
  expect(JSON.parse(await call("crm_search", { ...input, offset: 1 }))).toMatchObject({ nextOffset: null, results: [{ id: b }] });
  const edge = idIn(await call("crm_link", { from: a, to: b }));
  expect(await call("crm_get", { id: a })).toContain("edge id: " + edge);
  await call("crm_link", { remove: edge });
  expect(await call("crm_get", { id: a })).not.toContain("edge id: " + edge);
});
