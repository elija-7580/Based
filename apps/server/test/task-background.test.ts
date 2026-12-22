// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { AgentStore, TaskRowAgents, MAIN_AGENT_ID, ScriptedEngine, taskResultBlockID } from "@based/brain";
import { addRow, agentPerson, MemoryPersistence, WorkspaceStore, createTaskTracker, plainText, pv, setValue, squadPerson } from "@based/core";
import { afterEach, expect, it, vi } from "vitest";
import { Scheduler } from "../src/scheduler.js";
import { auth, post, startApp } from "./helpers.js";

const apps: { close(): Promise<void> }[] = [];
afterEach(async () => { for (const app of apps.splice(0)) await app.close(); });

function task(store: WorkspaceStore, assignee: string) {
  const tracker = createTaskTracker(store, { parent: "w" });
  const row = addRow(store, tracker.databaseID)!;
  store.setText(row, "Check notes");
  setValue(store, row, tracker.properties.assignee, pv("person", [assignee]));
  return row;
}
const attached = (store: WorkspaceStore, row: string) => store.children("b:" + row).map((id) => plainText(store.blocks.get(id)?.text));
const now = Date.UTC(2026, 11, 17, 4);

it("runs a squad on assignment, attaches the complete answer and exposes it over MCP without waiting for the clock", async () => {
  const result = "Check ".repeat(80) + "end.";
  let clock = now;
  const engine = new ScriptedEngine({ label: "test/plan", script: () => { clock += 2750; return [{ text: result }]; } });
  const app = await startApp({ nowMillis: () => clock, scheduleEvery: 3_600_000, agentEngine: () => () => engine });
  apps.push(app);
  const store = app.sync.store, agents = new AgentStore(store, () => now);
  const lead = agents.createAgent({ name: "Ada" });
  const squad = agents.createSquad({ name: "Research", leaderID: lead.id, memberIDs: [MAIN_AGENT_ID] });
  const row = task(store, squadPerson(squad.id));
  await vi.waitFor(() => expect(attached(store, row)).toContain(result));
  store.setText(row, "Edit after delivery");
  await app.scheduler.cycle();
  expect(agents.runs()).toHaveLength(1);
  expect(engine.requests).toHaveLength(1);
  const run = agents.runs()[0]!;
  expect(run.data).toMatchObject({ agentID: lead.id, taskRowID: row, squadID: squad.id, status: "done", result });
  const client = new Client({ name: "tasks", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(app.url + "/mcp?tools=all"), { requestInit: { headers: auth } }));
  try {
    const list = await client.callTool({ name: "list_runs", arguments: {} });
    expect(JSON.stringify(list.content)).toContain(run.id);
    const reply = await client.callTool({ name: "get_run", arguments: { run_id: run.id } });
    expect(reply.isError).not.toBe(true);
    for (const value of [result, "test/plan", row, squad.id, "Duration: 2750 ms", "Trigger", taskResultBlockID(run.id)]) expect(JSON.stringify(reply.content)).toContain(value);
  } finally { await client.close(); }
});

it("recovers an expired lease from SQLite on its own, waits out a rate limit and delivers once", async () => {
  const db = join(mkdtempSync(join(tmpdir(), "based-task-")), "data.sqlite");
  const before = await startApp({ db, nowMillis: () => now, scheduleEvery: false });
  const previous = new AgentStore(before.sync.store, () => now);
  const row = task(before.sync.store, agentPerson(MAIN_AGENT_ID));
  const run = previous.assign({ agentID: MAIN_AGENT_ID }, "Check notes", { taskRowID: row, assignee: agentPerson(MAIN_AGENT_ID) });
  expect(previous.claimRun(run.id, "server:before")).toBe(true);
  await before.close();
  const engine = new ScriptedEngine({ script: (_, n) => n === 0 ? [{ fail: "Rate limit (429)" }] : [{ text: "Recovered." }] });
  let clock = now + 310_000;
  const after = await startApp({ db, nowMillis: () => clock, scheduleEvery: 3_600_000, agentEngine: () => () => engine });
  apps.push(after);
  const agents = new AgentStore(after.sync.store, () => clock);
  // Nothing had been written, so the restart does not need a person. The rate limit then waits its turn quietly.
  await vi.waitFor(() => expect(agents.run(run.id)?.data).toMatchObject({ status: "queued", result: expect.stringContaining("429"), autoRetries: 2 }));
  expect(attached(after.sync.store, row)).toEqual([]);
  await after.scheduler.cycle();
  expect(engine.requests).toHaveLength(1);
  clock += 301_000;
  await after.scheduler.cycle();
  await vi.waitFor(() => expect(attached(after.sync.store, row).filter((s) => s === "Recovered.")).toHaveLength(1));
  expect(agents.runs()).toHaveLength(1);
  expect(engine.requests).toHaveLength(2);
});

it("bounds provider setup and discards a late engine after manual retry", async () => {
  const late = new ScriptedEngine({ script: [{ text: "Stale" }] });
  const fresh = new ScriptedEngine({ script: [{ text: "Fresh" }] });
  let release!: (engine: ScriptedEngine) => void;
  const gate = new Promise<ScriptedEngine>((resolve) => { release = resolve; });
  let attempts = 0;
  const app = await startApp({ nowMillis: () => now, scheduleEvery: 3_600_000, runTimeoutMs: 150, agentEngine: () => () => ++attempts === 1 ? gate : fresh });
  apps.push(app);
  const agents = new AgentStore(app.sync.store, () => now);
  const row = task(app.sync.store, agentPerson(MAIN_AGENT_ID));
  await vi.waitFor(() => expect(agents.runs()[0]?.data.result).toMatch(/timed out/));
  agents.retryRun(agents.runs()[0]!.id);
  await vi.waitFor(() => expect(attached(app.sync.store, row)).toContain("Fresh"));
  release(late);
  await new Promise((resolve) => setImmediate(resolve));
  expect(late.requests).toHaveLength(0);
  expect(agents.runs()[0]?.data.result).toBe("Fresh");
});

it("a delayed second device cannot override the result with its own copy of the assignment", async () => {
  const engine = new ScriptedEngine({ script: [{ text: "Once" }] });
  const app = await startApp({ nowMillis: () => now, scheduleEvery: 3_600_000, agentEngine: () => () => engine });
  apps.push(app);
  const store = app.sync.store;
  const tracker = createTaskTracker(store, { parent: "w" });
  const row = addRow(store, tracker.databaseID)!;
  store.setText(row, "Check notes");
  const device = new WorkspaceStore({ node: "phone", persistence: new MemoryPersistence(), propertyRecords: store.propertyRecords });
  const db = store.databases.get(tracker.databaseID)!;
  device.applyRemote([store.record(`block:${db.blockID}`)!, { kind: "database", data: db }, store.record(`block:${row}`)!], []);
  setValue(device, row, tracker.properties.assignee, pv("person", [agentPerson(MAIN_AGENT_ID)]));
  const [copy] = new TaskRowAgents(device, new AgentStore(device)).assignRow(row);
  expect(copy).toBeDefined();
  const push = (record: unknown) => post(app.url + "/sync/v2/push", { records: [record], deletions: [] });
  expect((await push(device.record(`block:${row}`))).status).toBe(200);
  const agents = new AgentStore(store, () => now);
  await vi.waitFor(() => expect(agents.run(copy!.id)?.data.status).toBe("done"));
  const data = device.blocks.get(copy!.id)!;
  const reply = await push({ kind: "block", data: { ...data, stamp: { millis: Date.now() + 5000, counter: 0, node: "phone" } } });
  expect(reply.status).toBe(200);
  expect(reply.body?.restamped).toContainEqual({ kind: "block", id: copy!.id });
  await app.scheduler.cycle();
  const legacy = { ...data, id: "48000000-0000-4000-8000-000000004200" };
  expect((await push({ kind: "block", data: legacy })).status).toBe(200);
  await app.scheduler.cycle();
  expect(agents.runs()).toHaveLength(1);
  expect(agents.run(copy!.id)?.data.status).toBe("done");
  expect(engine.requests).toHaveLength(1);
});

it("two schedulers cannot take one assignment or overwrite a newer lease", async () => {
  let clock = now;
  const engine = new ScriptedEngine({ script: [{ text: "One" }] });
  const app = await startApp({ nowMillis: () => clock, scheduleEvery: false, agentEngine: () => () => engine });
  apps.push(app);
  const agents = new AgentStore(app.sync.store, () => clock);
  const row = task(app.sync.store, agentPerson(MAIN_AGENT_ID));
  const [run] = new TaskRowAgents(app.sync.store, agents).assignRow(row);
  const second = new Scheduler(app.sync.store, { now: () => clock, engine: () => engine });
  await Promise.all([app.scheduler.cycle(), second.cycle()]);
  await vi.waitFor(() => expect(agents.run(run!.id)?.data.status).toBe("done"));
  expect(engine.requests).toHaveLength(1);
  const other = agents.assign({ agentID: MAIN_AGENT_ID }, "Two");
  expect(agents.claimRun(other.id, "server:old")).toBe(true);
  clock += 301_000;
  expect(agents.claimRun(other.id, "server:new")).toBe(true);
  expect(agents.updateRun(other.id, { requireOwner: "server:old", status: "failed" })).toBeUndefined();
  expect(agents.updateRun(other.id, { requireExpired: true, status: "failed" })).toBeUndefined();
  expect(agents.run(other.id)?.data.lease?.owner).toBe("server:new");
});

it("does not accept late stream output after timeout, releases the budget and preserves a successful retry", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let calls = 0;
  const app = await startApp({ nowMillis: () => now, scheduleEvery: 3_600_000, runTimeoutMs: 180, agentEngine: () => () => ++calls === 1 ? {
    label: "Slow",
    async *run() { await gate; yield { type: "text", text: "Late" } as const; },
  } : new ScriptedEngine({ script: [{ text: "Finished" }] }) });
  apps.push(app);
  const agents = new AgentStore(app.sync.store, () => now);
  agents.saveMain((d) => { d.monthlyBudgetEUR = 5; });
  const row = task(app.sync.store, agentPerson(MAIN_AGENT_ID));
  await vi.waitFor(() => expect(agents.runs()[0]?.data.result).toMatch(/timed out/));
  expect(agents.runs()[0]?.data.budgetHold).toBeUndefined();
  agents.retryRun(agents.runs()[0]!.id);
  await vi.waitFor(() => expect(attached(app.sync.store, row)).toContain("Finished"));
  release();
  await new Promise((resolve) => setImmediate(resolve));
  expect(agents.runs()[0]?.data.result).toBe("Finished");
  expect(attached(app.sync.store, row)).not.toContain("Late");
});

it("a queued run arriving before the task waits for the row and finishes on the next sync push", async () => {
  const engine = new ScriptedEngine({ script: [{ text: "Delivered" }] });
  const app = await startApp({ nowMillis: () => now, scheduleEvery: 3_600_000, agentEngine: () => () => engine });
  apps.push(app);
  const store = app.sync.store;
  const tracker = createTaskTracker(store, { parent: "w" });
  const device = new WorkspaceStore({ node: "tablet", persistence: new MemoryPersistence(), propertyRecords: store.propertyRecords });
  const db = store.databases.get(tracker.databaseID)!;
  device.applyRemote([store.record(`block:${db.blockID}`)!, { kind: "database", data: db }]);
  const row = addRow(device, db.id)!;
  device.setText(row, "Delayed");
  const unassigned = device.record(`block:${row}`)!;
  setValue(device, row, tracker.properties.assignee, pv("person", [agentPerson(MAIN_AGENT_ID)]));
  const [run] = new TaskRowAgents(device, new AgentStore(device)).assignRow(row);
  const push = (id: string) => post(app.url + "/sync/v2/push", { records: [device.record(`block:${id}`)] });
  expect((await push(run!.id)).status).toBe(200);
  await app.scheduler.cycle();
  expect(engine.requests).toHaveLength(0);
  expect((await post(app.url + "/sync/v2/push", { records: [unassigned] })).status).toBe(200);
  await app.scheduler.cycle();
  expect(engine.requests).toHaveLength(0);
  expect((await push(row)).status).toBe(200);
  await vi.waitFor(() => expect(attached(store, row)).toContain("Delivered"));
  expect(engine.requests).toHaveLength(1);
});

it("keeps the server transcript and costs on a stale cancellation and protects the next approval", async () => {
  const app = await startApp({ nowMillis: () => now, scheduleEvery: false, agentEngine: () => () => undefined });
  apps.push(app);
  const store = app.sync.store;
  const agents = new AgentStore(store, () => now);
  const row = task(store, agentPerson(MAIN_AGENT_ID));
  const [run] = new TaskRowAgents(store, agents).assignRow(row);
  const id = run!.id;
  const original = store.blocks.get(id)!;
  const push = (data: unknown) => post(app.url + "/sync/v2/push", { records: [{ kind: "block", data: { ...original, props: { run: data } } }] });
  agents.updateRun(id, { status: "running", chatID: "abc", modelRef: "claude/auto", addUsage: { costUSD: 2, inputTokens: 10, outputTokens: 5 } });
  expect((await push({ ...run!.data, status: "cancelled" })).status).toBe(200);
  expect(agents.run(id)?.data).toMatchObject({ status: "cancelled", chatID: "abc", modelRef: "claude/auto", usage: { costUSD: 2 } });
  agents.retryRun(id);
  const approval = { callID: "same", name: "create_page", arguments: { title: "B" }, server: "question-b" };
  const current = agents.updateRun(id, { status: "needsYou", approval })!.data;
  expect((await push({ ...current, status: "failed", approval: undefined, declinedApprovalID: "question-a" })).status).toBe(200);
  expect(agents.run(id)?.data.status).toBe("needsYou");
  expect((await post(app.url + "/sync/v2/push", { records: [], deletions: [{ kind: "block", id }] })).status).toBe(200);
  expect(agents.run(id)?.data.approval).toEqual(approval);
  expect((await push({ ...current, status: "queued", approval: undefined, resume: { ...approval, ok: true }, chatID: "stale" })).status).toBe(200);
  expect(agents.run(id)?.data).toMatchObject({ status: "queued", resume: { ...approval, ok: true }, chatID: "abc" });
});

// Abnahme Runde 2 (22. 12. 2026): Merksätze eines Laufs warten am Ende in einer Freigabe. Ablehnen vom Gerät aus
// beendet den Lauf am Server als erledigt mit seinem Ergebnis, nicht als gescheitert.
it("declining the collected memories of a server run finishes it as done with its result", async () => {
  const app = await startApp({ nowMillis: () => now, scheduleEvery: false, agentEngine: () => () => undefined });
  apps.push(app);
  const store = app.sync.store;
  const agents = new AgentStore(store, () => now);
  const schedule = agents.createSchedule("Learn", "daily 07:00", "Read and learn");
  const run = agents.fireRoutine(schedule.id, { kind: "manual" })!;
  const original = store.blocks.get(run.id)!;
  const push = (data: unknown) => post(app.url + "/sync/v2/push", { records: [{ kind: "block", data: { ...original, props: { run: data } } }] });
  const approval = { callID: "memories:" + run.id, name: "remember", arguments: { facts: [{ fact: "Elija prefers short mails." }] }, server: "question-m" };
  const current = agents.updateRun(run.id, { status: "needsYou", approval, result: "Read the pages." })!.data;
  // Die App lehnt ab (schreibt „done“ ohne offene Frage): der Server schließt den Lauf mit seinem eigenen Ergebnis ab.
  expect((await push({ ...current, status: "done", approval: undefined, result: "Changed by the device" })).status).toBe(200);
  expect(agents.run(run.id)?.data).toMatchObject({ status: "done", result: "Read the pages." });
  expect(agents.run(run.id)?.data.approval).toBeUndefined();
});

it("uses the scheduler clock to reserve a shared budget across two assignments", async () => {
  const clock = () => Date.UTC(2030, 11, 17);
  const app = await startApp({ nowMillis: clock, scheduleEvery: false });
  apps.push(app);
  const agents = new AgentStore(app.sync.store, clock);
  agents.saveMain((d) => { d.monthlyBudgetEUR = 1; d.eurPerUSD = 1; });
  const a = agents.assign({ agentID: MAIN_AGENT_ID }, "First");
  const b = agents.assign({ agentID: MAIN_AGENT_ID }, "Second");
  agents.updateRun(a.id, { reserveUSD: 1 });
  expect(() => agents.updateRun(b.id, { reserveUSD: 1 })).toThrow();
  agents.updateRun(a.id, { reserveUSD: null });
  expect(agents.updateRun(b.id, { reserveUSD: 1 })?.data.budgetHold?.eur).toBe(1);
});
