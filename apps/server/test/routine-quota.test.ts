// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, it, vi } from "vitest";
import { addCompanyPolicySource, AgentStore, fromMs, MAIN_AGENT_ID, ScriptedEngine, WorkspaceTools, type NewRun } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { checkQuota, RoutineQuota, type PlanReport } from "../src/routine-quota.js";
import { Scheduler } from "../src/scheduler.js";

const start = Date.UTC(2026, 11, 29, 12);
const model = "chatgpt/auto";
const sample = (checkedAt: number, usedPercent: number, label = "5 hours", resetsAt = checkedAt + 60_000): PlanReport =>
  ({ checkedAt, model, windows: [{ label, usedPercent, resetsAt }] });

it("distinguishes warnings, exhausted windows and stale evidence", () => {
  expect(checkQuota(sample(start, 80), start).state).toBe("available");
  for (const label of ["5 hours", "Week", "Session"]) {
    expect(checkQuota(sample(start, 100, label), start)).toMatchObject({ state: "exhausted", until: start + 60_000 });
  }
  expect(checkQuota({ ...sample(start, 80), windows: [...sample(start, 80).windows, ...sample(start, 100, "Week").windows] }, start).state).toBe("exhausted");
  for (const report of [undefined, sample(start, 100, "Week (Opus)"), sample(start - 121_000, 100, "Week", start + 1),
    sample(start, 100, "Week", start), sample(start + 1, 100), sample(start, NaN)]) {
    expect(checkQuota(report, start).state).toBe("unknown");
  }
});

function fixture() {
  let now = start;
  const store = new WorkspaceStore({ node: "scheduler", persistence: new MemoryPersistence(), now: () => fromMs(now) });
  const agents = new AgentStore(store, () => now);
  const schedule = agents.createSchedule("Report", "every 2h", "Prepare");
  const queue = (patch: Partial<NewRun> = {}) => agents.createRun({ kind: "schedule", status: "queued", agentID: MAIN_AGENT_ID,
    scheduleID: schedule.id, title: "Report", trigger: { kind: "schedule" }, instructions: "Prepare", ...patch });
  return { agents, store, queue, now: () => now, advance: (ms: number) => { now += ms; } };
}

it("checks independent account profiles without changing manual choices or resuming prior steps", async () => {
  const { agents, queue, now } = fixture();
  const inspect = vi.fn(async (_model, account) => ({ ...sample(start, account === "a" ? 100 : 80), account }));
  const quota = new RoutineQuota(agents, inspect, now, () => {});
  for (const patch of [{ trigger: { kind: "manual" } }, { model: "openai/default" }, { retryCount: 1 }, { writeAttempt: "tool" }, { chatID: "previous" }]) {
    expect(quota.ready(queue({ model, ...patch }))).toBe(true);
  }
  expect(inspect).not.toHaveBeenCalled();
  const a = queue({ model, account: "a" }), b = queue({ model, account: "b" });
  expect(quota.ready(a)).toBe(false);
  expect(quota.ready(a)).toBe(false);
  expect(quota.ready(b)).toBe(false);
  await new Promise(resolve => setImmediate(resolve));
  expect(inspect).toHaveBeenCalledTimes(2);
  expect(quota.ready(a)).toBe(false);
  expect(quota.ready(b)).toBe(true);
  expect(agents.run(a.id)?.data).toMatchObject({ model, account: "a", status: "queued", result: expect.stringContaining("Next check") });
});

it("preserves the original subscription after restart and dispatches once after fresh availability", async () => {
  const { agents, store, queue, now, advance } = fixture();
  const run = queue();
  const calls: string[] = [];
  let report: PlanReport | undefined = sample(start, 100);
  const inspect = vi.fn(async () => report);
  const server = () => new Scheduler(store, { now, routineUsage: inspect, engine: ({ policy, model: ref }) => {
    calls.push(ref ?? "paid-fallback");
    return new ScriptedEngine({ policy, tools: new WorkspaceTools(store), script: [{ text: "Done" }] });
  } });
  const before = server();
  await before.cycle();
  await before.cycle();
  expect(agents.run(run.id)?.data).toMatchObject({ status: "queued", modelRef: model, result: expect.stringContaining("ChatGPT reached the 5-hour limit. Next check at 2026-12-29 12:01:00 UTC.") });
  expect(calls).toEqual([]);
  await before.stop();
  const after = server();
  try {
    report = undefined;
    advance(60_000);
    await after.cycle();
    await after.cycle();
    expect(calls).toEqual([]);
    expect(agents.run(run.id)?.data.result).toContain("The latest usage is unavailable. Next check at 2026-12-29 12:01:30 UTC.");
    advance(30_000);
    report = sample(now(), 30);
    await after.cycle();
    await Promise.all([after.cycle(), after.cycle()]);
    await vi.waitFor(() => expect(agents.run(run.id)?.data.status).toBe("done"));
    expect(calls).toEqual([model]);
    expect(agents.run(run.id)?.data.result).toBe("Done");
  } finally { await after.stop(); }
});

it("keeps a cancelled run untouched when a delayed inspection finishes", async () => {
  const { agents, queue, now } = fixture();
  const run = queue();
  const quota = new RoutineQuota(agents, async () => sample(start, 100), now, () => {});
  expect(quota.ready(run)).toBe(false);
  agents.updateRun(run.id, { status: "cancelled", result: "Cancelled by owner" });
  await new Promise(resolve => setImmediate(resolve));
  expect(quota.ready(run)).toBe(false);
  expect(agents.run(run.id)?.data.result).toBe("Cancelled by owner");
});

it("wakes at each account's advertised check, reuses reports and starts each routine only once", async () => {
  vi.useFakeTimers({ now: start });
  const { agents, store, queue } = fixture();
  const calls: string[] = [];
  const inspect = vi.fn(async (_model, account) => {
    const reset = start + (account === "first" ? 7_000 : 16_000);
    const full = Date.now() < reset;
    return { ...sample(Date.now(), full ? 100 : 10, "Week", full ? reset : Date.now() + 60_000), account };
  });
  const server = new Scheduler(store, { intervalMs: 3_600_000, routineUsage: inspect, engine: ({ policy, runID }) => {
    calls.push(runID!);
    return new ScriptedEngine({ policy, tools: new WorkspaceTools(store), script: [{ text: "Done" }] });
  } });
  try {
    const later = queue({ model, account: "later" });
    const first = queue({ model, account: "first" });
    server.start();
    await vi.advanceTimersByTimeAsync(6_999);
    expect(agents.run(first.id)?.data.result).toContain("12:00:07 UTC");
    expect(agents.run(later.id)?.data.result).toContain("12:00:16 UTC");
    expect(calls).toEqual([]);
    expect(inspect).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(100);
    expect(calls).toEqual([first.id]);
    expect(agents.run(first.id)?.data.status).toBe("done");
    await vi.advanceTimersByTimeAsync(9_000);
    expect(calls).toEqual([first.id, later.id]);
    expect(agents.run(later.id)?.data.status).toBe("done");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(inspect).toHaveBeenCalledTimes(4);
    expect(calls).toHaveLength(2);
  } finally { await server.stop(); vi.useRealTimers(); }
});

it("drops a pending quota alarm on shutdown without inspecting accounts or starting work", async () => {
  vi.useFakeTimers({ now: start });
  const { store, queue, agents } = fixture();
  const inspect = vi.fn(async () => sample(Date.now(), 100));
  const engine = vi.fn(() => undefined);
  const server = new Scheduler(store, { routineUsage: inspect, engine });
  try {
    const run = queue({ model });
    server.start();
    await vi.advanceTimersByTimeAsync(100);
    expect(agents.run(run.id)?.data.result).toContain("Next check");
    await server.stop();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(inspect).toHaveBeenCalledTimes(1);
    expect(engine).not.toHaveBeenCalled();
  } finally { await server.stop(); vi.useRealTimers(); }
});

it("continues a single manual scheduler cycle after a delayed account check", async () => {
  const { store, agents, queue, now } = fixture();
  const run = queue({ model });
  let reply!: (report: PlanReport) => void;
  const usage = new Promise<PlanReport>(resolve => { reply = resolve; });
  const engine = vi.fn(({ policy }) => new ScriptedEngine({ policy, tools: new WorkspaceTools(store), script: [{ text: "Done" }] }));
  const server = new Scheduler(store, { now, routineUsage: () => usage, engine });
  try {
    await server.cycle();
    expect(engine).not.toHaveBeenCalled();
    reply(sample(start, 35));
    await vi.waitFor(() => expect(agents.run(run.id)?.data.status).toBe("done"), { timeout: 1000 });
    expect(engine).toHaveBeenCalledTimes(1);
  } finally { await server.stop(); }
});

it("does not resume a manual cycle when its account check returns after shutdown", async () => {
  const { store, agents, queue, now } = fixture();
  const run = queue({ model });
  let reply!: (report: PlanReport) => void;
  const usage = new Promise<PlanReport>(resolve => { reply = resolve; });
  const engine = vi.fn(() => undefined);
  const server = new Scheduler(store, { now, routineUsage: () => usage, engine });
  await server.cycle();
  await server.stop();
  reply(sample(start, 35));
  await new Promise(resolve => setImmediate(() => setImmediate(resolve)));
  expect(engine).not.toHaveBeenCalled();
  expect(agents.run(run.id)?.data.status).toBe("queued");
});

it("applies scoped weekly windows only to the selected Claude family and respects other session lengths", () => {
  const report = { ...sample(start, 100, "Week (Opus)"), model: "claude/claude-opus-5-6@high" };
  expect(checkQuota(report, start)).toMatchObject({ state: "exhausted", reason: "Claude reached the weekly opus limit." });
  for (const other of ["claude/auto", "claude/sonnet", "claude/opuslike", "chatgpt/opus"]) {
    expect(checkQuota({ ...report, model: other }, start).state).toBe("unknown");
  }
  expect(checkQuota(sample(start, 100, "3 hours"), start)).toMatchObject({ state: "exhausted", reason: "ChatGPT reached the 3-hour limit." });
});

it("switches only unbound schedules to a fresh, explicitly permitted alternative", async () => {
  const { agents, store, queue, now } = fixture();
  const target = "claude/auto";
  const inspect = vi.fn(async (ref, account) => ({ ...sample(start, ref === target ? 80 : 100), model: ref ?? model, account }));
  const quota = new RoutineQuota(agents, inspect, now, () => {});
  const stop = addCompanyPolicySource(() => ({ v: 1, execution: { subscriptionFallback: target } }), store);
  try {
    const run = queue(), fixed = queue({ model }), named = queue({ account: "personal" });
    for (const r of [run, fixed, named]) expect(quota.ready(r)).toBe(false);
    await new Promise(resolve => setImmediate(resolve));
    expect(quota.ready(run)).toBe(false);
    await new Promise(resolve => setImmediate(resolve));
    expect(quota.ready(run)).toBe(true);
    expect(agents.run(run.id)?.data).toMatchObject({ modelRef: target, result: expect.stringContaining("approved alternative") });
    expect(quota.ready(fixed)).toBe(false);
    expect(quota.ready(named)).toBe(false);
    expect(agents.run(named.id)?.data.modelRef).toBe(model);
    expect(inspect).toHaveBeenCalledTimes(4);
  } finally { stop(); }
});

it.each(["revoked", "stale", "blocked", "different account"])("waits when an alternative is %s", async problem => {
  const { agents, store, queue, now } = fixture();
  const target = "claude/auto";
  const quota = new RoutineQuota(agents, async ref => ref === target
    ? { ...sample(start - (problem === "stale" ? 121000 : 0), 30), model: target, ...(problem === "different account" && { account: "other" }) }
    : sample(start, 100), now, () => {});
  const stop = addCompanyPolicySource(() => ({ v: 1, execution: { subscriptionFallback: target,
    ...(problem === "blocked" && { providers: ["chatgpt"] }) } }), store);
  try {
    const run = queue();
    expect(quota.ready(run)).toBe(false);
    await new Promise(resolve => setImmediate(resolve));
    expect(quota.ready(run)).toBe(false);
    await new Promise(resolve => setImmediate(resolve));
    if (problem === "revoked") stop();
    expect(quota.ready(run)).toBe(false);
    expect(agents.run(run.id)?.data).toMatchObject({ modelRef: model, result: expect.stringContaining("Next check") });
  } finally { stop(); }
});

it("dispatches the approved plan exactly once over concurrent scheduler cycles", async () => {
  const { agents, store, queue, now } = fixture();
  const run = queue();
  const target = "claude/auto";
  const stop = addCompanyPolicySource(() => ({ v: 1, execution: { subscriptionFallback: target } }), store);
  const calls: (string | undefined)[] = [];
  const server = new Scheduler(store, { now, routineUsage: async ref => ({ ...sample(start, ref === target ? 32 : 100), model: ref ?? model }),
    engine: ({ policy, model: ref }) => {
      calls.push(ref);
      return new ScriptedEngine({ policy, tools: new WorkspaceTools(store), script: [{ text: "Done" }] });
    } });
  try {
    await server.cycle();
    await Promise.all([server.cycle(), server.cycle()]);
    await vi.waitFor(() => expect(agents.run(run.id)?.data.status).toBe("done"));
    expect(calls).toEqual([target]);
    expect(agents.run(run.id)?.data.modelRef).toBe(target);
  } finally { await server.stop(); stop(); }
});
