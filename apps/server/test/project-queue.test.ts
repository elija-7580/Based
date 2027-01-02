// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { fixed } from "@based/brain";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentRunner, AgentStore, APPROVED_UNCONFIRMED, ChatStore, fromMs, INCOMPLETE_ANSWER, MAIN_AGENT_ID, runStep,
  ScriptedEngine, type ChatEngine, type NewRun } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { openNodeDatabase } from "@based/sync/node";
import { expect, it, onTestFinished, vi } from "vitest";
import { RunClaims } from "../src/run-claims.js";
import { RunOwners } from "../src/run-owners.js";
import { Scheduler, storeRunBackend } from "../src/scheduler.js";
import { SyncService } from "../src/sync.js";

const start = Date.UTC(2026, 11, 29, 9);
const model = "chatgpt/auto";
const job = (projectID: string, extra: Partial<NewRun> = {}): NewRun =>
  ({ kind: "subagent", status: "queued", agentID: MAIN_AGENT_ID, title: "Check", instructions: fixed`Compare prices`, projectID, ...extra });

function database() {
  const dir = mkdtempSync(join(tmpdir(), "based-queue-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "server.sqlite");
}

function device() {
  let time = start;
  const now = () => time;
  const store = new WorkspaceStore({ node: "mac", persistence: new MemoryPersistence(), now: () => fromMs(time) });
  const agents = new AgentStore(store, now);
  const project = agents.createProject("Catalog");
  const queue = (extra: Partial<NewRun> = {}) => agents.createRun(job(project.id, extra)).id;
  const chats = new ChatStore(store);
  const backend = storeRunBackend(agents, chats);
  const record = (id: string) => ({ kind: "block", data: structuredClone(store.blocks.get(id)!) });
  return { store, now, queue, agents, chats, backend, record, advance: (ms: number) => { time += ms; } };
}

it("keeps reservations through the sync gap and a server restart, including an unconfirmed approval", () => {
  const file = database();
  let time = start;
  let db = openNodeDatabase(file);
  const claims = () => new RunClaims(() => undefined, () => time, () => false, db);
  const once = runStep({ resume: { ok: true, callID: "test-action", name: "test", arguments: {} } });
  const ask = (owner: string, attempt = "0.0") => claims().claim({ run: "project-step", owner, attempt });
  try {
    expect(ask("mac")).toBe(true);
    expect(ask("mac", once)).toBe(true);
    db.close();
    db = openNodeDatabase(file);
    expect(ask("mac")).toBe(true);
    expect(ask("other")).toBe(false);
    expect(ask("other", once)).toBe(false);
    expect(JSON.stringify(db.all("SELECT * FROM server_run_claims"))).not.toMatch(/project-step|test-action|mac/);
    time += 300_001;
    expect(ask("other")).toBe(true);
    expect(ask("other", once)).toBe("uncertain");
    expect(ask("mac", once)).toBe("uncertain");
  } finally { db.close(); }
});

it("applies queue preferences once, preserves existing permission and completes only server work with the Mac gone", async () => {
  const mac = device();
  const low = mac.queue({ priority: "low" }), normal = mac.queue(), high = mac.queue(), paused = mac.queue();
  const local = mac.queue({ deviceID: "mac" });
  const db = openNodeDatabase(":memory:");
  const sync = new SyncService(db, { executesTasks: true, nowMillis: mac.now });
  const order: string[] = [];
  const server = new Scheduler(sync.store, { now: mac.now, engine: ({ runID }) => {
    order.push(runID!);
    return new ScriptedEngine({ script: [{ text: "Complete." }] });
  } });
  const agents = new AgentStore(sync.store, mac.now);
  try {
    sync.push({ records: [...mac.store.blocks.keys()].map(mac.record) });
    const earlier = mac.record(paused);
    mac.agents.setRunQueue(high, { priority: "high" }, 0, 0);
    mac.agents.setRunQueue(paused, { paused: true }, 0, 0);
    expect(() => mac.agents.setRunQueue(paused, { paused: false }, 0, 0)).toThrow(/changed/);
    sync.push({ records: [mac.record(high), mac.record(paused)] });
    sync.push({ records: [earlier] });
    expect(agents.run(paused)?.data).toMatchObject({ status: "queued", paused: true, queueRevision: 1 });
    const duplicate = mac.record(high);
    const resume = { callID: "confirm", name: "test", arguments: {}, ok: true };
    const approved = agents.createRun(job(agents.projects()[0]!.id, { resume })).id;
    agents.setRunQueue(approved, { paused: true, priority: "high" });
    expect(agents.claimRun(approved, "server:one")).toBe(false);
    expect(agents.run(approved)?.data.resume).toEqual(resume);
    // No app runner or further client activity from here until all eligible work has completed.
    server.start();
    await vi.waitFor(() => expect(agents.run(low)?.data.status).toBe("done"));
    expect(order).toEqual([high, normal, low]);
    expect(agents.run(local)?.data).toMatchObject({ status: "queued", deviceID: "mac" });
    expect(agents.run(paused)?.data.status).toBe("queued");
    expect(agents.claimRun(local, "server:wrong")).toBe(false);
    expect(new AgentStore(sync.store, mac.now, "mac", true).claimRun(local, "server:local")).toBe(true);
    duplicate.data.stamp = sync.store.clock.now();
    sync.push({ records: [duplicate] });
    expect(agents.run(high)?.data).toMatchObject({ status: "done", result: "Complete." });
    expect(order).toHaveLength(3);
  } finally { await server.stop(); sync.close(); db.close(); }
});

it.each([false, true])("resumes a read after network loss and a hard restart with the same run, transcript, usage and model (%s)", async propertyRecords => {
  const file = database();
  let time = start;
  const now = () => time;
  const open = () => {
    const db = openNodeDatabase(file);
    const sync = new SyncService(db, { executesTasks: true, nowMillis: now, propertyRecords });
    const agents = new AgentStore(sync.store, now);
    const chats = new ChatStore(sync.store);
    const owners = new RunOwners(db, now);
    return { agents, chats, owners, store: sync.store, close: () => { sync.close(); db.close(); } };
  };
  let s = open();
  const project = s.agents.createProject("Catalog");
  const { id } = s.agents.createRun(job(project.id, { model, account: "test" }));
  const partial = new ScriptedEngine({ script: [
    { event: { type: "toolUse", id: "read", name: "read_page", input: {} } },
    { event: { type: "toolResult", id: "read", isError: false, output: "A costs 14" } },
    { event: { type: "usage", inputTokens: 24, outputTokens: 10, costUSD: 0.01 } },
    { fail: "Network connection reset" },
  ] });
  const old = new Scheduler(s.store, { now, owner: s.owners.owner, engine: () => partial });
  await old.runner!.start(id);
  const saved = s.agents.run(id)!.data;
  expect(saved).toMatchObject({ status: "queued", autoRetries: 1, modelRef: model, usage: { outputTokens: 10 } });
  expect(s.agents.claimRun(id, "server:early")).toBe(false);
  await old.stop();
  time += 60_001;
  // Lose the process immediately after its next claim, while the lease is still valid.
  expect(s.agents.claimRun(id, s.owners.owner)).toBe(true);
  s.close();
  s = open();
  const next = new ScriptedEngine({ script: [{ text: "B costs 12. B is cheaper." }] });
  const engine = vi.fn(() => next);
  const server = new Scheduler(s.store, { now, owner: s.owners.owner, deadOwner: s.owners.dead, engine });
  try {
    await server.cycle();
    expect(s.agents.run(id)?.data).toMatchObject({ status: "queued", autoRetries: 2 });
    time += 300_001;
    await Promise.all([server.cycle(), server.cycle()]);
    await vi.waitFor(() => expect(s.agents.run(id)?.data.status).toBe("done"));
    expect(engine).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ runID: id, model, account: "test" }));
    expect(next.requests[0]?.history).toContainEqual({ role: "tool", content: "A costs 14", toolCallID: "read" });
    expect(s.agents.run(id)?.data).toMatchObject({ chatID: saved.chatID, usage: { outputTokens: 10 }, result: "B costs 12. B is cheaper." });
    expect(s.chats.load(saved.chatID!).filter(e => e.type === "toolResult")).toHaveLength(1);
  } finally { await server.stop(); s.close(); }
});

it("leaves a truncated response available and continues only the unfinished step on explicit retry", async () => {
  const { queue, agents, chats, now, backend } = device();
  const id = queue();
  const engine = new ScriptedEngine({ script: (_, turn) => turn ? [{ text: "B is cheaper." }] : [
    { text: "A costs 14. B costs" }, { event: { type: "notice", text: "Length limit", incomplete: true } },
  ] });
  const runner = new AgentRunner({ now, backend, autoRetry: true, engine: () => engine });
  await runner.start(id);
  const failed = agents.run(id)!;
  expect(failed.data).toMatchObject({ status: "failed", result: INCOMPLETE_ANSWER });
  expect(agents.activity(failed).retry).toBe(true);
  agents.restartRun(id, 0);
  await runner.start(id);
  expect(agents.run(id)?.data).toMatchObject({ status: "done", chatID: failed.data.chatID, result: "B is cheaper." });
  expect(engine.requests[1]?.history).toContainEqual({ role: "assistant", content: "A costs 14. B costs" });
  expect(chats.load(failed.data.chatID!).filter(e => e.type === "userMessage")).toHaveLength(2);
});

it("ignores an old reservation after cancellation and a manual restart", async () => {
  const { queue, agents, now, backend } = device();
  const id = queue();
  let release!: () => void;
  const reserve = vi.fn(() => new Promise<boolean>(resolve => { release = () => resolve(true); }));
  const engine = vi.fn(() => undefined);
  const runner = new AgentRunner({ now, backend, engine, reserve });
  const work = runner.start(id);
  await vi.waitFor(() => expect(reserve).toHaveBeenCalledOnce());
  agents.updateRun(id, { status: "cancelled" });
  agents.restartRun(id, 0);
  release();
  await work;
  expect(engine).not.toHaveBeenCalled();
  expect(agents.run(id)?.data).toMatchObject({ status: "queued", retryCount: 1 });
});

it("ignores a late response from the previous owner after an expired lease", async () => {
  const { queue, agents, chats, now, advance, backend } = device();
  const id = queue();
  let release!: () => void;
  const stale: ChatEngine = { label: "old", async *run() {
    yield { type: "text", text: "A costs 14." };
    await new Promise<void>(resolve => { release = resolve; });
    yield { type: "text", text: "Late answer" };
  } };
  const old = new AgentRunner({ now, backend, owner: "one", engine: () => stale });
  const work = old.start(id);
  await vi.waitFor(() => expect(release).toBeDefined());
  const chatID = agents.run(id)!.data.chatID!;
  expect(JSON.stringify(chats.load(chatID))).toContain("A costs 14.");
  advance(300_001);
  const runner = new AgentRunner({ now, backend, autoRetry: true, owner: "two",
    engine: () => new ScriptedEngine({ script: [{ text: "B costs 12." }] }) });
  await runner.tick(false);
  await runner.start(id);
  release();
  await work;
  expect(agents.run(id)?.data).toMatchObject({ status: "done", chatID, result: "B costs 12." });
  expect(JSON.stringify(chats.load(chatID))).not.toContain("Late answer");
});

it.each(["shutdown", "restart"])("does not recover an unconfirmed effect after %s", async mode => {
  const { queue, agents, now, backend } = device();
  const id = queue();
  const engine = new ScriptedEngine({ script: [{ hold: true }] });
  const runner = new AgentRunner({ now, backend, owner: "server:next", deadOwner: () => true,
    recover: () => true, autoRetry: true, engine: () => engine });
  const work = mode === "shutdown" ? runner.start(id) : undefined;
  if (work) await vi.waitFor(() => expect(engine.requests).toHaveLength(1));
  else expect(agents.claimRun(id, "server:old")).toBe(true);
  agents.updateRun(id, { pendingEffect: "test-effect", writeAttempt: "test-action" });
  if (work) await runner.shutdown();
  else await runner.tick(false);
  await work;
  const run = agents.run(id)!;
  expect(run.data).toMatchObject({ status: "failed", result: APPROVED_UNCONFIRMED });
  expect(agents.activity(run).retry).toBe(false);
});

it("holds an exhausted project on its original subscription and enforces the daily cap before another request", async () => {
  const { now, advance, queue, agents, store } = device();
  const id = queue({ model, account: "project" });
  const engine = vi.fn(() => new ScriptedEngine({ script: [{ text: "Ready." }] }));
  const server = new Scheduler(store, { now, engine, routineUsage: async () => ({ model, account: "project", checkedAt: now(),
    windows: [{ label: "5 hours", usedPercent: now() === start ? 100 : 10, resetsAt: now() + 60_000 }] }) });
  try {
    await server.cycle();
    await server.cycle();
    expect(engine).not.toHaveBeenCalled();
    expect(agents.run(id)?.data).toMatchObject({ status: "queued", model, account: "project", result: expect.stringContaining("5-hour limit") });
    advance(60_001);
    await server.cycle();
    await server.cycle();
    await vi.waitFor(() => expect(agents.run(id)?.data.status).toBe("done"));
    expect(engine).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ model, account: "project" }));
    agents.saveMain(d => { d.dailyTokenBudget = 10; });
    agents.updateRun(id, { addUsage: { inputTokens: 10, outputTokens: 0, costUSD: 0 } });
    const more = queue({ model, account: "project" });
    await server.runner!.start(more);
    expect(agents.run(more)?.data).toMatchObject({ status: "failed", result: expect.stringContaining("budget") });
    expect(engine).toHaveBeenCalledOnce();
  } finally { await server.stop(); }
});
