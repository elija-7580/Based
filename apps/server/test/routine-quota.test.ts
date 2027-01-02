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
  ({ checkedAt, model, subscription: true, windows: [{ label, usedPercent, resetsAt }] });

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
  const persistence = new MemoryPersistence();
  const open = () => new WorkspaceStore({ node: "scheduler", persistence, now: () => fromMs(now) });
  const store = open();
  const agents = new AgentStore(store, () => now);
  const schedule = agents.createSchedule("Report", "every 2h", "Prepare");
  const queue = (patch: Partial<NewRun> = {}) => agents.createRun({ kind: "schedule", status: "queued", agentID: MAIN_AGENT_ID,
    scheduleID: schedule.id, title: "Report", trigger: { kind: "schedule" }, instructions: "Prepare", ...patch });
  return { agents, store, open, queue, now: () => now, advance: (ms: number) => { now += ms; } };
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

const week = (ref: string | undefined, usedPercent: number, resetsAt: number, now: number): PlanReport =>
  ({ ...sample(now, usedPercent, "Week", resetsAt), model: ref ?? model });
const settle = () => new Promise(resolve => setImmediate(resolve));

it("uses the approved alternative as soon as it is free, also after a restart while both plans were full", async () => {
  const { agents, store, queue, now, advance } = fixture();
  const run = queue();
  const target = "claude/auto";
  const stop = addCompanyPolicySource(() => ({ v: 1, execution: { subscriptionFallback: target } }), store);
  const calls: (string | undefined)[] = [];
  let free = false;
  const server = () => new Scheduler(store, { now,
    routineUsage: async ref => ref === target ? week(ref, free ? 20 : 100, free ? now() + 60_000 : start + 60_000, now()) : week(ref, 100, start + 86_400_000, now()),
    engine: ({ policy, model: ref }) => {
      calls.push(ref);
      return new ScriptedEngine({ policy, tools: new WorkspaceTools(store), script: [{ text: "Done" }] });
    } });
  const before = server();
  try {
    for (let i = 0; i < 4; i++) { await before.cycle(); await settle(); }
    expect(agents.run(run.id)?.data).toMatchObject({ status: "queued", modelRef: model,
      result: "Waiting for subscription capacity. ChatGPT reached the weekly limit. Approved alternative: Claude reached the weekly limit. Next check at 2026-12-29 12:01:00 UTC." });
  } finally { await before.stop(); }
  expect(calls).toEqual([]);
  const after = server();
  try {
    free = true;
    advance(61_000);
    for (let i = 0; i < 4; i++) { await Promise.all([after.cycle(), after.cycle()]); await settle(); }
    await vi.waitFor(() => expect(agents.run(run.id)?.data.status).toBe("done"));
    expect(calls).toEqual([target]);
    expect(agents.run(run.id)?.data).toMatchObject({ modelRef: target, result: "Done" });
  } finally { await after.stop(); stop(); }
});

it.each<[string, Partial<NewRun>, boolean, number | undefined]>([
  ["a fixed model", { model }, true, 100], ["a named account", { account: "personal" }, true, 100],
  ["a withdrawn rule", {}, false, 100], ["missing usage of its own plan", {}, true, undefined],
])("keeps a waiting run on its plan with %s", async (_case, patch, allowed, later) => {
  const { agents, store, queue, now, advance } = fixture();
  const target = "claude/auto";
  let policy = true, free = false, used: number | undefined = 100;
  const stop = addCompanyPolicySource(() => policy ? { v: 1, execution: { subscriptionFallback: target } } : undefined, store);
  const quota = new RoutineQuota(agents, async (ref, account) => {
    if (ref === target) return { ...week(ref, free ? 20 : 100, now() + 60_000, now()), ...(account !== undefined && { account }) };
    return used === undefined ? undefined : { ...week(ref, used, now() + 86_400_000, now()), ...(account !== undefined && { account }) };
  }, now, () => {});
  try {
    const run = queue(patch);
    const poll = async () => { for (let i = 0; i < 4; i++) { expect(quota.ready(agents.run(run.id)!)).toBe(false); await settle(); } };
    await poll();
    expect(agents.run(run.id)?.data.result).toContain("Waiting for subscription capacity.");
    policy = allowed;
    used = later;
    free = true;
    advance(121_000);
    await poll();
    const data = agents.run(run.id)?.data;
    expect(data?.modelRef ?? data?.model).toBe(model);
    expect(data).toMatchObject({ status: "queued", result: expect.stringContaining("Next check") });
  } finally { stop(); }
});

it("sets the next check by the plan that may be free first and never by missing usage", async () => {
  const target = "claude/auto";
  for (const [report, next, words] of [
    [week(target, 100, start + 20_000, start), start + 20_000, "Claude reached the weekly limit."],
    [week(target, 100, start + 90_000, start), start + 60_000, "Claude reached the weekly limit."],
    [undefined, start + 60_000, "latest usage unavailable."],
  ] as const) {
    const { agents, store, queue, now } = fixture();
    const stop = addCompanyPolicySource(() => ({ v: 1, execution: { subscriptionFallback: target } }), store);
    const recheck = vi.fn();
    const quota = new RoutineQuota(agents, async ref => ref === target ? report : week(ref, 100, start + 60_000, start), now, () => {}, recheck);
    try {
      const run = queue();
      for (let i = 0; i < 3; i++) { expect(quota.ready(agents.run(run.id)!)).toBe(false); await settle(); }
      expect(recheck).toHaveBeenLastCalledWith(next);
      expect(agents.run(run.id)?.data.result).toContain("Approved alternative: " + words);
    } finally { stop(); }
  }
});

/** The default plan stays full, the approved alternative is full until `release()`. */
function bothFull(now: () => number) {
  const target = "claude/auto";
  let free = false;
  const inspect = async (ref: string | undefined) => ref === target
    ? week(target, free ? 20 : 100, now() + 60_000, now()) : week(ref, 100, now() + 86_400_000, now());
  const allow = (store: WorkspaceStore) => addCompanyPolicySource(() => ({ v: 1, execution: { subscriptionFallback: target } }), store);
  return { target, inspect, allow, release: () => { free = true; } };
}

it.each<[string, { before?: boolean; waiting?: boolean }, boolean]>([
  ["chosen before the first check", { before: true }, false],
  ["chosen while it waits, even for the same plan", { waiting: true }, false],
  ["bound by the check alone", {}, true],
])("moves a waiting run to the alternative only without a selection: %s", async (_case, chosen, moves) => {
  for (const restart of [false, true]) {
    const { agents: first, store, open, queue, now, advance } = fixture();
    const plans = bothFull(now);
    const run = queue();
    let agents = first;
    let stop = plans.allow(store);
    let quota = new RoutineQuota(agents, plans.inspect, now, () => {});
    const poll = async () => { for (let i = 0; i < 4; i++) { quota.ready(agents.run(run.id)!); await settle(); } };
    try {
      // The selection arrives only as modelRef. `model` stays empty, as for a run that started before.
      if (chosen.before) agents.updateRun(run.id, { modelRef: model });
      await poll();
      if (chosen.waiting) agents.updateRun(run.id, { modelRef: model });
      const waiting = agents.run(run.id)!.data;
      expect(waiting).toMatchObject({ status: "queued", modelRef: model, result: expect.stringContaining("Waiting for subscription capacity.") });
      expect(waiting.model).toBeUndefined();
      expect(waiting.autoModelRef).toBe(moves ? model : undefined);
      plans.release();
      advance(121_000);
      if (restart) {
        stop();
        const reopened = open();
        agents = new AgentStore(reopened, now);
        stop = plans.allow(reopened);
        quota = new RoutineQuota(agents, plans.inspect, now, () => {});
      }
      await poll();
      const after = agents.run(run.id)!.data;
      expect(after.modelRef).toBe(moves ? plans.target : model);
      expect(after.autoModelRef).toBe(moves ? plans.target : undefined);
      // The own plan is kept, so that the alternative can be taken back before the run starts.
      expect(after.autoModelFrom).toBe(moves ? model : undefined);
      expect(after.result).toContain(moves ? "Using the approved alternative claude/auto." : "Next check at");
    } finally { stop(); }
  }
});

it("never reads permission to switch from the text shown for a waiting run", async () => {
  const { agents, store, queue, now } = fixture();
  const plans = bothFull(now);
  plans.release();
  const stop = plans.allow(store);
  const quota = new RoutineQuota(agents, plans.inspect, now, () => {});
  try {
    // Also the state an earlier version leaves behind: bound and waiting, but without evidence of who chose the plan.
    const run = queue({ modelRef: model, result: "Waiting for subscription capacity. ChatGPT reached the weekly limit." });
    for (let i = 0; i < 4; i++) { expect(quota.ready(agents.run(run.id)!)).toBe(false); await settle(); }
    expect(agents.run(run.id)?.data).toMatchObject({ status: "queued", modelRef: model, result: expect.stringContaining("Next check at") });
  } finally { stop(); }
});

it.each([model, "claude/claude-opus-5-6"])("leaves a run alone when it was assigned to %s after the runner read it", async chosen => {
  const { agents, store, queue, now, advance } = fixture();
  const plans = bothFull(now);
  const stop = plans.allow(store);
  const quota = new RoutineQuota(agents, plans.inspect, now, () => {});
  try {
    const run = queue();
    for (let i = 0; i < 4; i++) { quota.ready(agents.run(run.id)!); await settle(); }
    const old = agents.run(run.id)!;
    expect(old.data.autoModelRef).toBe(model);
    plans.release();
    advance(121_000);
    // Both plans are known again, so the next call with the old selection would switch.
    for (let i = 0; i < 2; i++) { expect(quota.ready(old)).toBe(false); await settle(); }
    agents.updateRun(run.id, { modelRef: chosen });
    const assigned = agents.run(run.id)!.data;
    expect(quota.ready(old)).toBe(false);
    expect(agents.run(run.id)?.data).toEqual(assigned);
    for (let i = 0; i < 3; i++) { quota.ready(agents.run(run.id)!); await settle(); }
    expect(agents.run(run.id)?.data.modelRef).toBe(chosen);
  } finally { stop(); }
});

/** What `routineUsage` returns when the run would start a session the report does not describe. */
const withoutProof = ({ model, checkedAt, windows }: PlanReport): PlanReport => ({ model, checkedAt, windows });

it.each([[model, "ChatGPT"], ["claude/auto", "Claude"]])("does not switch while the sessions of %s are not covered by its report", async (open, name) => {
  const { agents, store, queue, now } = fixture();
  const target = "claude/auto";
  const stop = addCompanyPolicySource(() => ({ v: 1, execution: { subscriptionFallback: target } }), store);
  const quota = new RoutineQuota(agents, async ref => {
    const report = week(ref, ref === target ? 20 : 100, now() + 60_000, now());
    return report.model === open ? withoutProof(report) : report;
  }, now, () => {});
  try {
    const run = queue();
    for (let i = 0; i < 4; i++) { expect(quota.ready(agents.run(run.id)!)).toBe(false); await settle(); }
    expect(agents.run(run.id)?.data).toMatchObject({ status: "queued", modelRef: model, autoModelRef: model,
      result: `Waiting for subscription capacity. ChatGPT reached the weekly limit. Approved alternative not used: ${name} sessions on this server may not use the subscription. Next check at 2026-12-29 12:01:00 UTC.` });
  } finally { stop(); }
});

it("starts and holds a run on its own plan as before when the report does not cover the session", async () => {
  const { agents, queue, now } = fixture();
  let used = 20;
  const quota = new RoutineQuota(agents, async ref => withoutProof(week(ref, used, now() + 60_000, now())), now, () => {});
  const patches: Partial<NewRun>[] = [{}, { model }, { modelRef: model }];
  for (const patch of patches) {
    const run = queue(patch);
    quota.ready(run);
    await settle();
    expect(quota.ready(agents.run(run.id)!)).toBe(true);
  }
  used = 100;
  const full = new RoutineQuota(agents, async ref => withoutProof(week(ref, used, now() + 60_000, now())), now, () => {});
  const run = queue({ model });
  full.ready(run);
  await settle();
  expect(full.ready(agents.run(run.id)!)).toBe(false);
  expect(agents.run(run.id)?.data).toMatchObject({ model, result: "Waiting for subscription capacity. ChatGPT reached the weekly limit. Next check at 2026-12-29 12:01:00 UTC." });
});

interface Plans {
  /** The workspace rule allows the alternative. */
  allowed: boolean;
  /** Used percent of the run's own plan. */
  own: number;
  /** Used percent of the alternative. Undefined: no report. */
  other: number | undefined;
  /** The report on the alternative covers the session. */
  proven: boolean;
}

/** A run that the check has moved to the free alternative. No engine has started it yet. */
async function moved() {
  const { store, open, queue, now, advance } = fixture();
  const target = "claude/auto";
  let plans: Plans = { allowed: true, own: 100, other: 20, proven: true };
  const inspect = async (ref: string | undefined): Promise<PlanReport | undefined> => {
    if (ref !== target) return week(ref, plans.own, now() + 86_400_000, now());
    if (plans.other === undefined) return undefined;
    const report = week(target, plans.other, now() + 60_000, now());
    return plans.proven ? report : withoutProof(report);
  };
  const serve = (on: WorkspaceStore) => {
    const agents = new AgentStore(on, now);
    return { on, agents, quota: new RoutineQuota(agents, inspect, now, () => {}),
      stop: addCompanyPolicySource(() => plans.allowed ? { v: 1, execution: { subscriptionFallback: target } } : undefined, on) };
  };
  const { id } = queue();
  let server = serve(store);
  const data = () => server.agents.run(id)!.data;
  const poll = async () => {
    const ready: boolean[] = [];
    for (let i = 0; i < 4; i++) { ready.push(server.quota.ready(server.agents.run(id)!)); await settle(); }
    return ready;
  };
  await poll();
  expect(data()).toMatchObject({ status: "queued", modelRef: target, autoModelRef: target, autoModelFrom: model });
  return { id, target, now, inspect, data, poll, advance, server: () => server, stop: () => server.stop(),
    change: (patch: Partial<Plans>) => { plans = { ...plans, ...patch }; },
    restart: () => { server.stop(); server = serve(open()); } };
}

it.each<[string, Partial<Plans>, string]>([
  ["the rule is withdrawn", { allowed: false }, "ChatGPT reached the weekly limit. Next check at"],
  ["its usage is unknown", { other: undefined }, "Approved alternative: latest usage unavailable. Next check at"],
  ["it is full as well", { other: 100 }, "Approved alternative: Claude reached the weekly limit. Next check at"],
  ["its report no longer covers the session", { proven: false }, "Approved alternative not used: Claude sessions on this server may not use the subscription. Next check at"],
])("returns a run from the alternative to its own plan before it starts when %s", async (_case, change, words) => {
  for (const restart of [false, true]) {
    const run = await moved();
    try {
      run.change(change);
      run.advance(121_000);
      if (restart) run.restart();
      expect(await run.poll()).toEqual([false, false, false, false]);
      expect(run.data()).toMatchObject({ status: "queued", modelRef: model, autoModelRef: model, result: expect.stringContaining(words) });
      expect(run.data().autoModelFrom).toBeUndefined();
    } finally { run.stop(); }
  }
});

it("does not wait for a new report when the rule is withdrawn right after the switch", async () => {
  const run = await moved();
  try {
    run.change({ allowed: false });
    expect((await run.poll())[0]).toBe(false);
    expect(run.data()).toMatchObject({ modelRef: model, autoModelRef: model, result: expect.stringContaining("Next check at") });
  } finally { run.stop(); }
});

it("keeps the alternative over a restart while the rule, its usage and its proof hold", async () => {
  const run = await moved();
  try {
    run.advance(121_000);
    run.restart();
    expect(await run.poll()).toEqual([false, true, true, true]);
    expect(run.data()).toMatchObject({ modelRef: run.target, autoModelRef: run.target, autoModelFrom: model });
  } finally { run.stop(); }
});

it.each([true, false])("retries a run that was cancelled before it started only on a plan that is still allowed: %s", async allowed => {
  const run = await moved();
  try {
    const { agents } = run.server();
    agents.updateRun(run.id, { status: "cancelled" });
    run.change({ allowed });
    agents.retryRun(run.id);
    expect(run.data()).toMatchObject({ status: "queued", retryCount: 1, modelRef: run.target });
    // The retry is an explicit request, so the own plan starts without waiting, as for any other retry.
    expect((await run.poll()).at(-1)).toBe(true);
    expect(run.data().modelRef).toBe(allowed ? run.target : model);
    expect(run.data().autoModelFrom).toBe(allowed ? model : undefined);
    expect(run.data().result || undefined).toBeUndefined();
  } finally { run.stop(); }
});

it("leaves the same plan alone once the user has chosen it", async () => {
  const run = await moved();
  try {
    run.server().agents.updateRun(run.id, { modelRef: run.target });
    run.change({ allowed: false, proven: false });
    run.advance(121_000);
    run.restart();
    expect((await run.poll()).at(-1)).toBe(true);
    expect(run.data().modelRef).toBe(run.target);
    expect(run.data().autoModelRef).toBeUndefined();
    expect(run.data().autoModelFrom).toBeUndefined();
  } finally { run.stop(); }
});

it.each([true, false])("starts a moved run exactly once on the plan that is allowed at that moment: %s", async allowed => {
  const run = await moved();
  const { agents, on } = run.server();
  const calls: (string | undefined)[] = [];
  run.change({ allowed, own: allowed ? 100 : 10 });
  run.advance(121_000);
  const scheduler = new Scheduler(on, { now: run.now, routineUsage: run.inspect, engine: ({ policy, model: ref }) => {
    calls.push(ref);
    return new ScriptedEngine({ policy, tools: new WorkspaceTools(on), script: [{ text: "Done" }] });
  } });
  try {
    for (let i = 0; i < 4; i++) { await scheduler.cycle(); await settle(); }
    await vi.waitFor(() => expect(agents.run(run.id)?.data.status).toBe("done"));
    expect(calls).toEqual([allowed ? run.target : model]);
    // From here on the plan belongs to the run that used it.
    expect(run.data().autoModelFrom).toBeUndefined();
  } finally { await scheduler.stop(); run.stop(); }
});
