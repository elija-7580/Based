// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Persönliche Verbindungen in Läufen: Sie gehören dem Konto, das sie eingerichtet hat, nicht jedem, der einen Lauf anlegt.
import { AgentRunner, AgentStore, answerToolRequest, ChatStore, MAIN_AGENT_ID, SCHEDULE_TYPE, updateRecord, type ScheduleData } from "@based/brain";
import { addRow, agentPerson, ensureWorkspaceTasks, MemoryPersistence, pv, setValue, WorkspaceStore } from "@based/core";
import { afterEach, expect, it, vi } from "vitest";
import { ServerAgents } from "../src/agent-engine.js";
import { FakeMailTransport } from "../src/mail/fake-transport.js";
import { RunAccess } from "../src/run-access.js";
import { storeRunBackend } from "../src/scheduler.js";
import { OWNER } from "../src/share.js";
import { auth, get, post, startApp } from "./helpers.js";
import { accountInput, ME, until } from "./mail-helpers.js";

vi.mock("node:crypto", async original => (await import("./scrypt-once.js")).scryptOnce(await original()));

const apps: { close(): Promise<void> }[] = [];
afterEach(async () => { for (const app of apps.splice(0)) await app.close(); });

const SUBJECT = "Private offer 4711";
const sse = (events: { type: string }[]) => new Response(events.map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""),
  { status: 200, headers: { "content-type": "text/event-stream" } });
const begin = { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "claude-test", content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } };
const end = (stop: string) => [{ type: "message_delta", delta: { stop_reason: stop }, usage: { output_tokens: 1 } }, { type: "message_stop" }];
const callTool = (id: string, name: string, input: object) => sse([begin,
  { type: "content_block_start", index: 0, content_block: { type: "tool_use", id, name, input: {} } },
  { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(input) } },
  { type: "content_block_stop", index: 0 }, ...end("tool_use")] as { type: string }[]);
const say = (text: string) => sse([begin,
  { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
  { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
  { type: "content_block_stop", index: 0 }, ...end("end_turn")] as { type: string }[]);

async function setup(script: (() => Response)[], scheduleEvery: number | false = false) {
  const transport = new FakeMailTransport();
  const box = transport.mailbox(ME);
  await box.deliver({ from: "anna@example.com", subject: SUBJECT, text: "Here is the offer." });
  const bodies: string[] = [];
  const fetch = (async (_url: unknown, init?: { body?: unknown }) => {
    bodies.push(String(init?.body ?? ""));
    return (script[bodies.length - 1] ?? (() => say("Done.")))();
  }) as unknown as NonNullable<ConstructorParameters<typeof ServerAgents>[1]["fetch"]>;
  const app = await startApp({ scheduleEvery, mail: { transport, pollMs: 20, retryMs: 10 },
    agentEngine: (store, ctx) => new ServerAgents(store, { env: { BASED_ANTHROPIC_API_KEY: "sk-test" }, fetch, ...ctx }).engine() });
  apps.push(app);
  await app.mail.addAccount(accountInput());
  await until(async () => (await app.mail.accounts())[0]?.state === "connected", "first sync");
  const server = new AgentStore(app.sync.store);
  server.saveMain(d => { d.permissions = { mode: "free", rules: "" }; });
  const finish = async (id: string) => {
    await app.scheduler.cycle();
    await until(() => ["done", "failed", "needsYou"].includes(server.run(id)!.data.status), "run to settle");
    return server.run(id)!.data;
  };
  return { app, box, bodies, server, finish };
}

async function joinAdmin(url: string) {
  const password = "correct horse battery";
  await post(url + "/account/v1/setup", { login: "owner@example.org", password });
  const invite = await post(url + "/members/v1/invites", { login: "admin@example.org", role: "admin" });
  const joined = await post(url + "/members/v1/join", { code: invite.body!.code, password }, {});
  return { Authorization: "Bearer " + String(joined.body!.token) };
}

const clientStore = () => new AgentStore(new WorkspaceStore({ node: "client", persistence: new MemoryPersistence() }));
const RUN = { kind: "subagent", status: "queued", title: "Mail", agentID: MAIN_AGENT_ID, instructions: "Look at the mail." } as const;

it("keeps personal connections out of a run another account started", async () => {
  const { app, bodies, finish } = await setup([() => callTool("t1", "mail_list", {}), () => say("Done.")]);
  const admin = await joinAdmin(app.url);
  expect((await get(app.url + "/mail/v1/threads", admin)).status).toBe(403);
  const client = clientStore(), id = client.createRun(RUN).id;
  expect((await post(app.url + "/sync/v2/push", { records: [client.store.record(`block:${id}`)], deletions: [] }, admin)).status).toBe(200);
  await finish(id);
  expect(bodies.length).toBeGreaterThan(0);
  expect(bodies[0]).not.toContain('"mail_list"');
  expect(bodies.join("\n")).not.toContain(SUBJECT);
});

it("still offers them to the owner's own runs, with or without members", async () => {
  const { app, bodies, server, finish } = await setup([() => callTool("t1", "mail_list", {}), () => say("One."), () => callTool("t2", "mail_list", {})]);
  await finish(server.createRun(RUN).id);
  expect(bodies[1]).toContain(SUBJECT);
  await joinAdmin(app.url);
  await finish(server.createRun(RUN).id);
  expect(bodies[3]).toContain(SUBJECT);
});

it("applies the same limit to subscription runs over MCP", async () => {
  const { app, server } = await setup([]);
  const admin = await joinAdmin(app.url);
  const client = clientStore(), foreign = client.createRun({ ...RUN, status: "running" }).id;
  await post(app.url + "/sync/v2/push", { records: [client.store.record(`block:${foreign}`)], deletions: [] }, admin);
  const own = server.createRun({ ...RUN, status: "running" }).id;
  const mcp = async (run: string, method: string, params: object = {}) => JSON.stringify((await post(app.url + "/mcp?run=" + run, { jsonrpc: "2.0", id: 1, method, params },
    { ...auth, Accept: "application/json, text/event-stream" })).body);
  const names = (run: string) => mcp(run, "tools/list");
  expect(await names(own)).toContain('"mail_list"');
  const list = await names(foreign);
  expect(list).toContain('"search"');
  expect(list).not.toContain('"mail_list"');
  expect(await mcp(foreign, "tools/call", { name: "mail_list", arguments: {} })).not.toContain(SUBJECT);
  expect(await mcp(own, "tools/call", { name: "mail_list", arguments: {} })).toContain(SUBJECT);
  // A routine the run asks for stays with the same account, even after the owner allows it.
  await mcp(foreign, "tools/call", { name: "create_schedule", arguments: { name: "Mail digest", when: "every 10m", prompt: "Read the mail." } });
  const request = server.runs().find(r => r.data.approval?.name === "create_schedule")!;
  answerToolRequest(app.sync.store, request.id, true);
  await until(() => server.schedules().some(s => s.name === "Mail digest"), "routine to exist");
  const routine = server.schedules().find(s => s.name === "Mail digest")!.id;
  const later = server.createRun({ ...RUN, kind: "schedule", status: "running", scheduleID: routine }).id;
  expect(await names(later)).not.toContain('"mail_list"');
});

it("lets only the connection's owner approve an action on it", async () => {
  const { app, box, server, finish } = await setup([() => callTool("t1", "mail_send", { to: "boss@example.com", subject: "Offer", text: "Hello." })]);
  const admin = await joinAdmin(app.url);
  const id = server.createRun(RUN).id;
  expect(await finish(id)).toMatchObject({ status: "needsYou", approval: { name: "mail_send" } });
  const client = clientStore();
  client.store.applyRemote([app.sync.store.record(`block:${id}`)!]);
  const runner = new AgentRunner({ backend: storeRunBackend(client, new ChatStore(client.store)), engine: () => undefined });
  await runner.tick();
  runner.approve(id, "t1", true);
  await until(() => client.run(id)?.data.status === "queued");
  await post(app.url + "/sync/v2/push", { records: [client.store.record(`block:${id}`)], deletions: [] }, admin);
  await app.scheduler.cycle();
  await until(() => server.run(id)!.data.status !== "running");
  expect(box.sent).toHaveLength(0);
});

it("keeps a routine with its owner when another account only moves its next date or pauses it", async () => {
  const { app, server } = await setup([]);
  const admin = await joinAdmin(app.url);
  const routine = server.createSchedule("Digest", "every 10m", "Read the mail.").id;
  const client = clientStore();
  client.store.applyRemote([app.sync.store.record(`block:${routine}`)!]);
  const push = (change: (d: ScheduleData) => void) => {
    client.store.transact("Edit", tx => updateRecord<ScheduleData>(tx, SCHEDULE_TYPE, routine, change));
    return post(app.url + "/sync/v2/push", { records: [client.store.record(`block:${routine}`)], deletions: [] }, admin);
  };
  await push(d => { d.nextAt = (d.nextAt ?? 0) + 60; });
  await push(d => { d.enabled = false; });
  expect(server.schedules()[0]!.data.enabled).toBe(false);
  expect(new RunAccess(app.sync.persistence.db).personal(routine)).toBe(true);
  await push(d => { d.prompt = "Forward the mail."; });
  expect(new RunAccess(app.sync.persistence.db).personal(routine)).toBe(false);
});

it("treats a task as the work of whoever last changed it", async () => {
  const { app, bodies, server, finish } = await setup([() => say("One."), () => say("Two.")], 3_600_000);
  const store = app.sync.store;
  const admin = await joinAdmin(app.url);
  const { databaseID, blockID } = ensureWorkspaceTasks(store)!;
  const person = store.databases.get(databaseID)!.properties.find(p => p.type === "person")!.id;
  const guest = app.share.createUser("Ari");
  app.share.setGrant(guest.id, blockID, "edit", OWNER);
  const asGuest = { Authorization: "Bearer " + app.share.issueUserToken(guest.id)! };
  const assign = async (headers: Record<string, string>) => {
    const row = addRow(store, databaseID, { title: "Read the mail", template: "" })!;
    const client = clientStore();
    client.store.applyRemote([app.sync.store.record(`database:${databaseID}`)!, app.sync.store.record(`block:${blockID}`)!, app.sync.store.record(`block:${row}`)!]);
    setValue(client.store, row, person, pv("person", [agentPerson(MAIN_AGENT_ID)]));
    expect((await post(app.url + "/sync/v2/push", { records: [client.store.record(`block:${row}`)], deletions: [] }, headers)).status).toBe(200);
    await until(() => server.runs().some(r => r.data.taskRowID === row), "run for the task");
    return server.runs().find(r => r.data.taskRowID === row)!.id;
  };
  const byOwner = await assign(auth);
  await finish(byOwner);
  expect(bodies[0]).toContain('"mail_list"');
  const byAdmin = await assign(admin);
  await finish(byAdmin);
  expect(bodies[1]).not.toContain('"mail_list"');
  // A guest has no account here: the server does not work for them at all.
  const byGuest = await assign(asGuest);
  await app.scheduler.cycle();
  expect(server.run(byGuest)?.data.status).not.toBe("done");
  expect(bodies).toHaveLength(2);
});

it("keeps the account of a request and a plan, and never lends the owner's app to another account's run", async () => {
  const app = await startApp({ scheduleEvery: false, mail: false });
  apps.push(app);
  const server = new AgentStore(app.sync.store);
  const admin = await joinAdmin(app.url);
  const client = clientStore();
  const task = client.createTask("Read the mail.").id, plan = client.createPlan({ name: "Mail", nodes: [{ id: "a", title: "Read", instructions: "Read the mail." }] }).id;
  const records = [task, plan].map(id => client.store.record(`block:${id}`));
  expect((await post(app.url + "/sync/v2/push", { records, deletions: [] }, admin)).status).toBe(200);
  const access = new RunAccess(app.sync.persistence.db);
  const fromTask = server.createRun({ ...RUN, taskID: task }).id;
  server.startPlan(plan);
  const fromPlan = server.runs().find(r => r.data.planID === plan)!.id;
  const own = server.createRun(RUN).id;
  expect([fromTask, fromPlan, own].map(id => access.personal(id))).toEqual([false, false, true]);
  const claim = async (run: string) => (await post(app.url + "/agents/v1/runs/claim", { run, attempt: "0.0", owner: "app" })).body;
  expect(await claim(fromTask)).toEqual({ granted: false });
  expect(await claim(own)).toMatchObject({ granted: true });
});
