// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import {
  addCompanyPolicySource, companyVerdictIn, AgentRunner, AgentStore, fromMs, localBackend, MAIN_AGENT_ID, ModelEngine, projectSpentThisMonth, ScriptedEngine, TaskRunner,
  type AgentRunBackend, type ChatEngine,
} from "../src/index.js";
import { ScriptedProvider } from "./helpers.js";

function setup(cap = 1) {
  let clock = new Date(2026, 11, 16, 12).getTime();
  const now = () => clock;
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => fromMs(now()) });
  const a = new AgentStore(store, now);
  a.saveMain((m) => { m.eurPerUSD = 1; });
  const projectID = a.createProject("Site").id;
  a.updateProject(projectID, { budgetEUR: cap });
  const backend: AgentRunBackend = {
    runs: async () => a.runs(), claimRun: async (id, o) => a.claimRun(id, o), updateRun: async (id, p) => a.updateRun(id, p),
    createRun: async (d) => a.createRun(d), main: async () => a.main(), projects: async () => a.projects(), plans: async () => a.plans(),
    schedules: async () => [], claimSchedule: async () => false, chatCreate: async () => ({ id: "c" }), chatSave: async () => undefined,
  };
  const assign = (agentID = MAIN_AGENT_ID) => a.assign({ agentID }, "Review the page", { projectID }).id;
  const runner = (engine: ChatEngine) => new AgentRunner({ backend, engine: () => engine, now });
  return { a, assign, runner, now, projectID, backend, advance: (ms: number) => { clock += ms; } };
}

const usage = (costUSD: number) => ({ inputTokens: 1, outputTokens: 1, costUSD });

describe("Shared project budgets", () => {
  it("includes other agents, projected spend and earlier attempts, including on preapproved resume", async () => {
    const { a, runner, assign, projectID } = setup();
    const other = a.createAgent({ name: "Other" });
    a.updateRun(assign(other.id), { addUsage: usage(0.75), status: "done" });
    const id = assign();
    a.updateRun(id, { addUsage: usage(0.25), resume: { callID: "a", name: "create_page", arguments: {}, ok: true } });
    const engine = new ScriptedEngine({ script: [{ text: "must not run" }] });
    await runner(engine).start(id);
    expect(engine.requests).toHaveLength(0);
    expect(a.run(id)?.data).toMatchObject({ status: "failed", result: "Stopped: project monthly budget of 1.00 € reached" });
    a.updateProject(projectID, { budgetEUR: 2 });
    a.retryRun(id);
    await runner(engine).start(id);
    expect(engine.requests).toHaveLength(1);
    expect(a.run(id)?.data.status).toBe("done");
  });

  it("reserves across runners, releases on cancellation, and leaves unrelated projects free", async () => {
    const { a, runner, assign, projectID, now } = setup();
    const id = assign();
    const id2 = assign(a.createAgent({ name: "Design" }).id);
    const holding = new ScriptedEngine({ script: [{ hold: true }] });
    const first = runner(holding);
    const running = first.start(id);
    await expect.poll(() => holding.requests.length).toBe(1);
    expect(a.run(id)?.data.budgetHold?.eur).toBe(1);
    expect(projectSpentThisMonth(a.runs(), projectID, now())).toBe(0);
    const second = new ScriptedEngine({ script: [{ text: "ok" }] });
    await runner(second).start(id2);
    expect(second.requests).toHaveLength(0);
    expect(a.run(id2)?.data.status).toBe("queued");
    const independent = a.assign({ agentID: MAIN_AGENT_ID }, "Independent", { projectID: a.createProject("Another").id });
    await runner(second).start(independent.id);
    expect(second.requests).toHaveLength(1);
    first.cancel(id);
    await running;
    expect(a.run(id)?.data.budgetHold).toBeUndefined();
    await runner(second).start(id2);
    expect(a.run(id2)?.data.status).toBe("done");
  });

  it("frees the hold while asking and checks the remaining budget before acting on a live answer", async () => {
    const { a, assign, backend } = setup();
    const id = assign();
    let writes = 0;
    const r = new AgentRunner({ backend, engine: ({ policy }) => new ScriptedEngine({
      policy, script: [{ tool: "create_page", input: { title: "Draft" }, id: "live" }],
      tools: { specs: [{ name: "create_page", description: "", inputSchema: {} }], isWrite: () => true,
        call: async () => { writes++; return { text: "ok", isError: false }; } },
    }) });
    const job = r.start(id);
    await expect.poll(() => r.pendingApprovals.length).toBe(1);
    expect(a.run(id)?.data.budgetHold).toBeUndefined();
    a.updateRun(assign(), { addUsage: usage(1), status: "done" });
    r.approve(id, "live", true);
    await job;
    expect(writes).toBe(0);
    expect(a.run(id)?.data).toMatchObject({ status: "failed", result: "Stopped: project monthly budget of 1.00 € reached" });
  });

  it("never accepts two concurrent claims from the same runner and counts decimal reservations exactly", () => {
    const { a, assign } = setup(0.3);
    const id = assign();
    expect(a.claimRun(id, "tab")).toBe(true);
    expect(a.claimRun(id, "tab")).toBe(false);
    a.updateRun(id, { reserveUSD: 0.1 });
    expect(a.updateRun(assign(), { reserveUSD: 0.2 })?.data.budgetHold?.eur).toBe(0.2);
    expect(() => a.updateRun(assign(), { reserveUSD: "remaining" })).toThrow("reserved");
  });

  it("counts rolled-over charges in the correct month, while retaining total run and plan costs", () => {
    const { a, assign, now, advance, projectID } = setup();
    const id = assign();
    a.updateRun(id, { addUsage: usage(1) });
    const december = now();
    advance(31 * 86_400_000);
    a.updateRun(id, { reserveUSD: 0.5 });
    a.updateRun(id, { addUsage: usage(0.4), reserveUSD: null });
    expect(projectSpentThisMonth(a.runs(), projectID, december)).toBe(1);
    expect(projectSpentThisMonth(a.runs(), projectID, now())).toBe(0.4);
    expect(a.run(id)?.data.costEUR).toBe(1.4);
    expect(() => a.updateRun(assign(), { reserveUSD: 0.7 })).toThrow("project monthly budget");
  });

  it("respects the tighter plan and agent caps, with expiry for orphaned holds", () => {
    const { a, assign, advance, projectID } = setup(2);
    const id = assign(), next = assign();
    a.updateRun(id, { reserveUSD: 1.5 });
    expect(() => a.updateRun(next, { reserveUSD: 0.8 })).toThrow("reserved");
    advance(301_000);
    expect(a.updateRun(next, { reserveUSD: 0.8 })?.data.budgetHold?.eur).toBe(0.8);
    a.updateRun(next, { reserveUSD: null });
    a.saveMain((m) => { m.monthlyBudgetEUR = 0.5; });
    expect(() => a.updateRun(next, { reserveUSD: 0.8 })).toThrow("monthly budget of 0.50");
    const p = a.startPlan(a.createPlan({ name: "P", projectID, budgetEUR: 0.1, nodes: [{ id: "a", title: "Step" }] }).id);
    expect(() => a.updateRun(p.data.nodes[0]!.runID!, { reserveUSD: 0.2 })).toThrow("plan budget of 0.10");
  });

  it("budgets the main planner too and checks inherited project rules on actions without an ID", async () => {
    const { a, projectID, now } = setup(0);
    a.saveMain((m) => { m.permissions.mode = "free"; });
    a.updateProject(projectID, { permissions: "deny based.create_page" });
    const engine = new ScriptedEngine({ script: [{ event: { type: "usage", ...usage(0.3) } }, { text: '{"actions":[{"type":"create_page","title":"Brief"}]}' }] });
    const main = new TaskRunner({ backend: localBackend(a), engine: () => engine });
    const t = await main.submit("write the brief", { projectID });
    await main.idle();
    expect(engine.requests).toHaveLength(0);
    expect(a.task(t.id).data.waiting).toContain("project monthly budget");
    a.updateProject(projectID, { budgetEUR: 1 });
    await main.resume();
    expect(engine.requests).toHaveLength(1);
    expect(a.task(t.id).data.state).toBe("proposal");
    expect(Object.values(a.task(t.id).data.decisions ?? {})).toEqual(["deny"]);
    expect(projectSpentThisMonth(a.runs(), projectID, now())).toBe(0.3);
  });

  it("checks each provider step before dispatch, including automatic continuations, with no double charge", async () => {
    const { a, runner, assign } = setup(0.1);
    const provider = new ScriptedProvider([{ text: "partial", stop: "length", usage: { inputTokens: 100, outputTokens: 4000 } }, { text: "never" }]);
    const id = assign();
    await runner(new ModelEngine({ provider, model: "m" })).start(id);
    expect(provider.seen).toHaveLength(1);
    const run = a.run(id)!.data;
    expect(run.result).toContain("project monthly budget");
    expect(run.costEUR).toBeCloseTo(0.0603);
    expect(run.usage.outputTokens).toBe(4000);
    expect(run.budgetHold).toBeUndefined();
  });

  it("blocks an unaffordable first request and a remote Ollama while still permitting a local model", async () => {
    const { a, runner, assign } = setup(0);
    const provider = new ScriptedProvider([{ text: "local" }]);
    await runner(new ModelEngine({ provider, model: "m" })).start(assign());
    expect(provider.seen).toHaveLength(0);
    const ollama = (local?: boolean) => new ModelEngine({ provider: { ...provider, id: "ollama", local, stream: provider.stream.bind(provider) }, model: "m" });
    // The provider name alone must not open an exhausted budget.
    for (const remote of [false, undefined]) await runner(ollama(remote)).start(assign());
    expect(provider.seen).toHaveLength(0);
    const local = assign();
    await runner(ollama(true)).start(local);
    expect(a.run(local)?.data).toMatchObject({ status: "done", costEUR: 0, result: "local" });
  });
});

it("isolates workspace rules and shares monthly reservations across projects and agents", () => {
  const left = setup(10), right = setup(10);
  const a = left.a;
  const offA = addCompanyPolicySource(() => ({ v: 1, groups: { mail: "deny" },
    execution: { providers: ["fake"], models: ["fake/m"], monthlyBudgetEUR: 1 } }), a.store);
  const offB = addCompanyPolicySource(() => ({ v: 1, execution: { providers: ["other"] } }), right.a.store);
  try {
    expect(companyVerdictIn(a.store, "mail_send", {}, true)?.effect).toBe("deny");
    expect(companyVerdictIn(right.a.store, "mail_send", {}, true)).toBeUndefined();
    const id = left.assign();
    const request = { reserveModel: "fake/m", reserveUSD: 0.6 };
    expect(() => a.updateRun(id, { ...request, reserveModel: "other/m" })).toThrow("workspace rules");
    expect(() => a.updateRun(id, { ...request, reserveModel: "fake/other" })).toThrow("workspace rules");
    expect(right.a.updateRun(right.assign(), { ...request, reserveModel: "other/m" })).toBeDefined();
    a.updateRun(id, request);
    const second = a.assign({ agentID: a.createAgent({ name: "Other" }).id }, "Read", { projectID: a.createProject("Other").id });
    expect(() => a.updateRun(second.id, request)).toThrow("reserved");
    a.updateRun(id, { addUsage: usage(0.6), reserveUSD: null, status: "done" });
    expect(() => a.updateRun(second.id, request)).toThrow("workspace monthly budget");
    left.advance(31 * 86400_000);
    expect(a.updateRun(second.id, request)?.data.budgetHold?.eur).toBe(0.6);
  } finally { offA(); offB(); }
});

it("rechecks the actual provider before a continuation when the owner revokes access", async () => {
  const { a, runner, assign } = setup(10);
  const provider = new ScriptedProvider([{ text: "partial", stop: "length" }, { text: "never" }]);
  const off = addCompanyPolicySource(() => ({ v: 1, execution: { models: provider.seen.length ? [] : ["fake/m"] } }), a.store);
  try {
    const id = assign();
    await runner(new ModelEngine({ provider, model: "m" })).start(id);
    expect(provider.seen).toHaveLength(1);
    expect(a.run(id)?.data).toMatchObject({ status: "failed", result: expect.stringContaining("workspace rules") });
    expect(a.run(id)?.data.budgetHold).toBeUndefined();
  } finally { off(); }
});
