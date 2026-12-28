// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createPipeline, setPrivateNote } from "@based/brain/crm";
import { addOption, addRow, agentPerson, createPage, createTaskTracker, isTrashed, pv, setValue, trashPages } from "@based/core";
import { AgentBrain, AgentStore, answerToolRequest, createToolRequest, domain, MAIN_AGENT_ID } from "@based/brain";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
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
  await approve(await call("trash_page", { id: two }));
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
  const current = idIn(await reader("remember", { replaces: old, fact: "Launch in June" }));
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
  await approve(await call("crm_link", { remove: edge }));
  expect(await call("crm_get", { id: a })).not.toContain("edge id: " + edge);
});

const commandName = (name: string) => name.replaceAll(".", "_").replace(/[A-Z]/g, c => "_" + c.toLowerCase());
const requestID = (s: string) => {
  expect(s).toContain("Asked the user");
  return /request ([\da-f-]{36})/i.exec(s)![1]!;
};
async function approve(s: string) {
  const id = requestID(s);
  const agents = new AgentStore(app.sync.store);
  expect(agents.run(id)?.data.status).toBe("needsYou");
  answerToolRequest(app.sync.store, id, true);
  await vi.waitFor(() => expect(agents.run(id)?.data.status).toBe("done"));
  return agents.run(id)!.data.result!;
}

it("lists a working tool with the registered input and effect for every command, also through run_tool", async () => {
  const client = new Client({ name: "parity", version: "1" });
  clients.push(client);
  await client.connect(new StreamableHTTPClientTransport(new URL(app.url + "/mcp?tools=all"), { requestInit: { headers: auth } }));
  const tools = (await client.listTools()).tools;
  const call = await connect("parity");
  const checked = new Set<string>();
  const invoke = async (name: string, input: Record<string, unknown> = {}, needsApproval = false) => {
    checked.add(name);
    const response = await call(commandName(name), input);
    const output = JSON.parse(needsApproval ? await approve(response) : response);
    expect(output.ok).toBe(true);
    return output;
  };
  for (const [name, def] of domain.DOMAIN_COMMANDS) {
    const tool = tools.find(t => t.name === commandName(name));
    expect(tool, name).toBeDefined();
    expect(tool!.inputSchema).toMatchObject(domain.describeCommand(def).inputSchema as object);
    expect(tool!.annotations?.readOnlyHint).toBe(def.effect === "none");
  }
  const store = app.sync.store;
  const tracker = createTaskTracker(store, { parent: "w" });
  const taskID = addRow(store, tracker.databaseID, { title: "Review prototype" })!;
  expect((await invoke("task.get", { taskID })).value.title).toBe("Review prototype");
  expect((await invoke("task.list")).value.items).toHaveLength(1);
  await call("task_complete", { taskID, actor: "user" }, true);
  expect((await invoke("task.complete", { taskID })).changed).toBe(true);
  expect((await invoke("task.complete", { taskID })).changed).toBe(false);
  await invoke("task.reopen", { taskID });
  expect((await invoke("task.changeStatus", { taskID, statusName: "In review" })).value.phase).toBe("review");
  await invoke("task.addComment", { taskID, body: "Check with design" });
  const assignment = { taskID, assignee: agentPerson(MAIN_AGENT_ID) };
  const first = await invoke("task.assign", assignment);
  expect((await invoke("task.assign", assignment)).value).toMatchObject({ duplicate: true, runID: first.value.runID });
  const agents = new AgentStore(store);
  const optionID = addOption(store, tracker.databaseID, store.databases.get(tracker.databaseID)!.properties.find(p => p.name === "Project")!.id, "Launch")!;
  const projectID = agents.createProject("Launch").id;
  await invoke("project.list");
  await invoke("project.proposeLinks");
  const link = { projectID, databaseID: tracker.databaseID, optionID };
  await invoke("project.link", link, true);
  setValue(store, taskID, store.databases.get(tracker.databaseID)!.properties.find(p => p.name === "Project")!.id, pv("select", optionID));
  agents.updateProject(projectID, { permissions: "deny based.trash_page" });
  await call("trash_page", { id: taskID }, true);
  agents.updateProject(projectID, { permissions: "deny based.task_complete\ndeny based.update_row" });
  await call("task_complete", { taskID }, true);
  await call("update_row", { id: taskID, title: "Blocked" }, true);
  await call("update_rows", { rows: [{ id: taskID, title: "Blocked" }] }, true);
  agents.updateProject(projectID, { permissions: "deny based.update_rows\ndeny based.task_list\ndeny based.project_list\ndeny based.project_propose_links" });
  await call("update_rows", { rows: [{ id: taskID, title: "Bulk blocked" }] }, true);
  addRow(store, tracker.databaseID, { title: "Visible" });
  expect((await invoke("task.list")).value.items.map((i: { title: string }) => i.title)).toEqual(["Visible"]);
  expect(JSON.stringify((await invoke("project.list")).value)).not.toContain(projectID);
  expect(JSON.stringify((await invoke("project.proposeLinks")).value)).not.toContain(projectID);
  await invoke("project.unlink", link, true);
  agents.updateProject(projectID, { permissions: "deny based.project_link" });
  await call("project_link", link, true);
  expect([...checked].sort()).toEqual([...domain.DOMAIN_COMMANDS.keys()].sort());
  agents.saveMain(d => { d.permissions.rules = "deny based.task_get\ndeny based.assign_task"; });
  await call("task_get", { taskID }, true);
  await call("task_assign", assignment, true);
  agents.saveMain(d => { d.permissions.rules = "deny based.task_assign"; });
  await call("assign_task", { agent: "main", task: "Duplicate" }, true);
  expect((await client.callTool({ name: "task_assign", arguments: assignment })).isError).toBe(true);
});

it("requires exact, one-time human consent for deletion in free mode, also after changing the payload", async () => {
  const call = await connect("approval");
  const store = app.sync.store;
  const agents = new AgentStore(store);
  agents.saveMain(d => { d.permissions.mode = "free"; });
  const id = createPage(store, { title: "Remove this" });
  const other = createPage(store, { title: "Keep this" });
  const request = requestID(await call("trash_page", { id }));
  expect(isTrashed(store, id)).toBe(false);
  await call("resolve_inbox", { run_id: request, decision: "allow" }, true);
  await call("update_run", { id: request, status: "done" }, true);
  const change = { server: request, name: "trash_page", callID: "request", arguments: { id: other }, ok: true };
  agents.updateRun(request, { status: "queued", resume: change, approval: null });
  await vi.waitFor(() => expect(agents.run(request)?.data.status).toBe("failed"));
  expect(isTrashed(store, other)).toBe(false);
  expect(isTrashed(store, id)).toBe(false);
  const fresh = await call("trash_page", { id });
  await approve(fresh);
  expect(isTrashed(store, id)).toBe(true);
  await call("restore_page", { id });
  agents.updateRun(requestID(fresh), { status: "queued", resume: { ...change, server: requestID(fresh), arguments: { id } } });
  await vi.waitFor(() => expect(agents.run(requestID(fresh))?.data.status).toBe("failed"));
  expect(isTrashed(store, id)).toBe(false);
});

it("builds, changes and deletes an app over MCP, deleting only with approval", async () => {
  const call = await connect("apps");
  const id = /\(id: ([^,)]+)/.exec(await call("app_create", { preset: "sales", name: "Studio CRM" }))![1]!;
  const card = await call("app_get", { app: "Studio CRM" });
  expect(card).toContain("Pipeline");
  const page = /page id: ([^)]+)/.exec(card)![1]!;
  expect(await call("app_edit", { app: id, edits: [{ do: "add_block", page, kind: "mail", title: "Emails" }] })).toContain("“Emails”");
  await call("app_edit", { app: id, edits: [{ do: "add_block", page, kind: "weather" }] }, true);
  const request = await call("app_delete", { app: id });
  expect(await call("apps_list")).toContain("- Studio CRM");
  expect(await approve(request)).toContain("Deleted");
  expect(await call("app_delete", { app: id, restore: true })).toContain("Restored");
});

it("records a deal, reads the sales summary and merges duplicates only with approval", async () => {
  const call = await connect("crm");
  const keep = idIn(await call("crm_save", { kind: "person", name: "Alex" }));
  const drop = idIn(await call("crm_save", { kind: "person", name: "Alex B." }));
  const pipeline = createPipeline(app.sync.store, "Opportunities", "contact");
  expect(await call("crm_deal", { pipeline: pipeline.id, record: keep, title: "Studio", amount: 400 })).toContain("Added");
  expect(await call("crm_summary")).toContain("Opportunities: 1 open");
  const request = await call("crm_merge", { keep, drop });
  expect(isTrashed(app.sync.store, drop)).toBe(false);
  expect(await approve(request)).toContain("Merged");
  expect(isTrashed(app.sync.store, drop)).toBe(true);
});

it("binds the trash snapshot, rejects a missing decision reference and coalesces retries during approval", async () => {
  const call = await connect("snapshot");
  const store = app.sync.store;
  const agents = new AgentStore(store);
  const first = createPage(store, { title: "First" });
  const last = createPage(store, { title: "Last" });
  for (const dry_run of [true, "true"]) await call("trash_page", { id: first, dry_run });
  expect(isTrashed(store, first)).toBe(false);
  const unconfirmed = requestID(await call("trash_page", { id: first }));
  agents.updateRun(unconfirmed, { status: "queued", resume: { name: "trash_page", callID: "request", arguments: { id: first }, ok: true } });
  await vi.waitFor(() => expect(agents.run(unconfirmed)?.data.status).toBe("failed"));
  expect(isTrashed(store, first)).toBe(false);
  trashPages(store, [first]);
  const empty = requestID(await call("empty_trash"));
  trashPages(store, [last]);
  answerToolRequest(store, empty, true);
  await vi.waitFor(() => expect(agents.run(empty)?.data.status).toBe("failed"));
  expect(store.blocks.has(first) && store.blocks.has(last)).toBe(true);
  const page = createPage(store, { title: "Demo" });
  const share = requestID(await call("share_page", { id: page, kind: "invite" }));
  expect(await call("share_page", { kind: "invite", id: page })).toContain(share);
  answerToolRequest(store, share, true);
  // Repeat synchronously while queued, independent of the HTTP round trip and the server's timer.
  const again = createToolRequest(store, { actor: { kind: "agent", name: agents.run(share)!.data.agentID },
    name: "share_page", input: { kind: "invite", id: page }, title: "Retry", onCreated: () => { throw new Error("Unexpected duplicate"); } });
  expect(again).toContain(share);
  await vi.waitFor(() => expect(agents.run(share)?.data.status).toBe("done"));
});

it("checks each target of a destructive operation and filters path-restricted tasks", async () => {
  const call = await connect("paths");
  const store = app.sync.store;
  const agents = new AgentStore(store);
  const tracker = createTaskTracker(store, { parent: "w" });
  addRow(store, tracker.databaseID, { title: "Hidden" });
  addRow(store, tracker.databaseID, { title: "Public" });
  const ids = ["Allowed", "Secret"].map(title => createPage(store, { title }));
  trashPages(store, ids);
  const id = requestID(await call("delete_forever", { ids }));
  agents.saveMain(d => { d.permissions.rules = "deny based.delete_forever(path:Secret)\ndeny based.empty_trash(path:Secret)\ndeny based.task_list(path:**/Hidden)"; });
  answerToolRequest(store, id, true);
  await vi.waitFor(() => expect(agents.run(id)?.data.status).toBe("failed"));
  expect(ids.every(k => store.blocks.has(k))).toBe(true);
  await call("delete_forever", { ids }, true);
  await call("empty_trash", {}, true);
  const result = JSON.parse(await call("task_list"));
  expect(result.value.items.map((i: { title: string }) => i.title)).toEqual(["Public"]);
});

it("scopes inventory and direct and wrapped calls to the authenticated client, including pending approvals", async () => {
  const { get, post } = await import("./helpers.js");
  const create = async (commands: string[]) => {
    const r = await post(app.url + "/devices/mcp", { name: "Same display name", commands });
    expect(r.status).toBe(201);
    const { device, token } = r.body as { device: { id: string }; token: string };
    const headers = { Authorization: "Bearer " + token };
    const client = new Client({ name: "reader", version: "1" });
    clients.push(client);
    await client.connect(new StreamableHTTPClientTransport(new URL(app.url + "/mcp?tools=all"), { requestInit: { headers } }));
    return { client, headers, url: app.url + "/devices/mcp/" + device.id + "/commands" };
  };
  const read = await create(["list_pages"]);
  const edit = await create(["trash_page", "delete_forever"]);
  expect((await read.client.listTools()).tools.map(t => t.name)).toEqual(["list_pages"]);
  expect((await edit.client.listTools()).tools.map(t => t.name).sort()).toEqual(["delete_forever", "trash_page"]);
  const rights = (await get(edit.url)).body!.commands as { name: string; enabled: boolean }[];
  expect(rights.find(t => t.name === "trash_page")).toMatchObject({ enabled: true, approval: "required" });
  expect(rights.find(t => t.name === "list_pages")).toMatchObject({ enabled: false });
  expect((await get(edit.url, read.headers)).status).toBe(403);
  expect((await post(edit.url, { commands: [] }, edit.headers)).status).toBe(403);
  expect((await post(edit.url, { commands: ["unknown"] })).status).toBe(400);
  expect((await read.client.callTool({ name: "list_pages", arguments: {} })).isError).toBeFalsy();
  const id = createPage(app.sync.store, { title: "Protected" });
  const direct = { name: "trash_page", arguments: { id } };
  const wrapped = { name: "run_tool", arguments: { name: direct.name, args: { id } } };
  for (const call of [direct, wrapped]) expect((await read.client.callTool(call)).isError).toBe(true);
  const agents = new AgentStore(app.sync.store);
  expect(agents.runs()).toHaveLength(0);
  expect((await edit.client.callTool(wrapped)).isError).toBeFalsy();
  const request = agents.runs()[0]!;
  expect(request.data.status).toBe("needsYou");
  expect((await post(edit.url, { commands: ["trash_page"] })).status).toBe(200);
  expect(agents.run(request.id)?.data.status).toBe("needsYou");
  expect((await post(edit.url, { commands: [] })).status).toBe(200);
  expect((await edit.client.listTools()).tools).toEqual([]);
  expect((await edit.client.callTool(direct)).isError).toBe(true);
  expect(agents.run(request.id)?.data.status).toBe("cancelled");
  expect((await post(edit.url, { commands: ["trash_page"] })).status).toBe(200);
  expect((await edit.client.callTool(direct)).isError).toBeFalsy();
  const fresh = agents.runs().find(r => r.data.status === "needsYou")!;
  expect(fresh.id).not.toBe(request.id);
  answerToolRequest(app.sync.store, fresh.id, false);
  expect(isTrashed(app.sync.store, id)).toBe(false);
});

it("notes which connected app saved a memory, from its sign-in and not from the call", async () => {
  const device = (await (await fetch(app.url + "/devices/mcp", {
    method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ name: "Claude", commands: ["remember", "recall"] }),
  })).json()) as { token: string };
  const client = new Client({ name: "someone else", version: "1" });
  clients.push(client);
  await client.connect(new StreamableHTTPClientTransport(new URL(app.url + "/mcp"), { requestInit: { headers: { Authorization: "Bearer " + device.token } } }));
  const remember = async (args: Record<string, unknown>) => client.callTool({ name: "remember", arguments: args });
  expect((await remember({ fact: "Answers in German" })).isError).toBeFalsy();
  expect((await remember({ facts: [{ fact: "Plans on Sunday" }] })).isError).toBeFalsy();
  expect((await remember({ fact: "Forged", saved_by: { app: "Codex" } })).isError).toBe(true);
  await (await connect("owner"))("remember", { fact: "No app behind it" });
  const memories = new AgentBrain(app.sync.store).memories();
  expect(Object.fromEntries(memories.map((m) => [m.title, [m.app, m.by]]))).toEqual({
    "Answers in German": ["Claude", undefined], "Plans on Sunday": ["Claude", undefined], "No app behind it": [undefined, undefined],
  });
});
