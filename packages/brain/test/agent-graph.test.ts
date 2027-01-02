// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Agenten-Graph (11.12.2026): Abhängigkeiten, Wellen, Rollen, Pläne; der Runner startet erst nach den Abhängigkeiten.
import { briefText } from "../src/index.js";
import { createPage, MemoryPersistence, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import {
  AgentRunner, AgentStore, computeWaves, isReadOnlyRole, PLAN_TEMPLATES, planBudget, planFromTemplate, dependencyContext, dependencyState, fromMs, getRecord, MAIN_AGENT_ID, PLAN_TYPE, planProgress, runGraph, runsByID, ScriptedEngine, startableRuns, validatePlan,
  type AgentPlanData, type AgentRunBackend, type PlanNode,
} from "../src/index.js";
import { WorkspaceTools } from "../src/tools.js";

async function setup() {
  let t = fromMs(Date.UTC(2026, 11, 11, 8));
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => (t += 1) });
  return { store, agents: new AgentStore(store) };
}

const nodes: PlanNode[] = [
  { id: "model", title: "Datenmodell", role: "implementer" },
  { id: "runner", title: "Runner", dependsOn: ["model"] },
  { id: "tools", title: "Werkzeuge", dependsOn: ["model"] },
  { id: "review", title: "Prüfen", role: "reviewer", dependsOn: ["runner", "tools"] },
];

function backendOf(agents: AgentStore): AgentRunBackend {
  const wrap = <T,>(f: () => T) => Promise.resolve().then(f);
  let chat = 0;
  return {
    runs: () => wrap(() => agents.runs()), claimRun: (id, o) => wrap(() => agents.claimRun(id, o)), updateRun: (id, p) => wrap(() => agents.updateRun(id, p)),
    createRun: (d) => wrap(() => agents.createRun(d)), main: () => wrap(() => agents.main()), projects: () => wrap(() => agents.projects()), schedules: () => wrap(() => agents.schedules()),
    claimSchedule: (id, now) => wrap(() => agents.claimSchedule(id, now)), chatCreate: async () => ({ id: `c${++chat}` }), chatSave: async () => undefined,
  };
}

const settle = async (agents: AgentStore, ids: string[]) => {
  for (let i = 0; i < 100 && ids.some((id) => agents.run(id)!.data.status === "running"); i++) await new Promise((r) => setTimeout(r, 5));
};

describe("Plan prüfen und Wellen rechnen", () => {
  it("Wellen folgen den Abhängigkeiten, gewünschte Welle schiebt nach hinten", () => {
    const w = computeWaves([...nodes, { id: "docs", title: "Doku", wave: 3 }]);
    expect(Object.fromEntries(w)).toEqual({ model: 1, runner: 2, tools: 2, review: 3, docs: 3 });
    expect(computeWaves([{ id: "a", wave: 4 }, { id: "b", dependsOn: ["a"], wave: 1 }]).get("b")).toBe(5);
  });

  it("meldet doppelte IDs, unbekannte Abhängigkeiten, sich selbst und Kreise", () => {
    expect(validatePlan(nodes)).toEqual([]);
    expect(validatePlan([])).toEqual(["The plan has no steps."]);
    expect(validatePlan([{ id: "a", title: "A" }, { id: "a", title: "B" }])).toEqual(["The id “a” is used twice."]);
    expect(validatePlan([{ id: "a", title: "A", dependsOn: ["x"] }])[0]).toContain("“x”, which is not in the plan");
    expect(validatePlan([{ id: "a", title: "A", dependsOn: ["a"] }])).toEqual(["Step “a” depends on itself."]);
    expect(validatePlan([{ id: "a", title: "A", dependsOn: ["b"] }, { id: "b", title: "B", dependsOn: ["a"] }])).toEqual(["The steps depend on each other in a circle."]);
  });
});

describe("Läufe mit Abhängigkeiten", () => {
  it("wartet, solange eine Abhängigkeit läuft; blockiert, wenn sie fehlschlägt oder fehlt", async () => {
    const { agents } = await setup();
    const a = agents.assign({ agentID: MAIN_AGENT_ID }, "A");
    const b = agents.assign({ agentID: MAIN_AGENT_ID }, "B", { dependsOn: [a.id, " ", a.id], role: "Reviewer", wave: 2 });
    expect(b.data).toMatchObject({ dependsOn: [a.id], role: "reviewer", wave: 2 });
    const state = () => dependencyState(agents.run(b.id)!.data, runsByID(agents.runs()));
    expect(state()).toBe("waiting");
    expect(startableRuns(agents.runs()).map((r) => r.id)).toEqual([a.id]);
    agents.updateRun(a.id, { status: "done", result: "Schema steht." });
    expect(state()).toBe("ready");
    expect(briefText(dependencyContext(agents.run(b.id)!.data, runsByID(agents.runs())))).toContain("- A: Schema steht.");
    expect(briefText(dependencyContext(agents.run(b.id)!.data, runsByID(agents.runs())))).toContain("Your role in this plan: reviewer.");
    agents.updateRun(a.id, { status: "failed", result: "Kaputt" });
    expect(state()).toBe("blocked");
    expect(startableRuns(agents.runs())).toEqual([]);
    agents.retryRun(a.id);
    expect(agents.run(a.id)!.data.status).toBe("queued");
    expect(state()).toBe("waiting");
    const c = agents.assign({ agentID: MAIN_AGENT_ID }, "C", { dependsOn: ["gibt-es-nicht"] });
    expect(dependencyState(c.data, runsByID(agents.runs()))).toBe("blocked");
  });

  it("Lauf ohne dependsOn verhält sich wie bisher; unbekannte Felder bleiben (ADR 0002)", async () => {
    const { store, agents } = await setup();
    const a = agents.assign({ agentID: MAIN_AGENT_ID }, "A");
    expect(a.data.dependsOn).toBeUndefined();
    expect(a.data.role).toBeUndefined();
    store.transact("fremd", (tx) => tx.update(a.id, (b) => { (b.props as Record<string, Record<string, unknown>>).run!.future = { x: 1 }; }), { undoable: false });
    agents.updateRun(a.id, { status: "done" });
    expect(agents.run(a.id)!.data.future).toEqual({ x: 1 });
  });
});

describe("Pläne", () => {
  it("Entwurf → Los: je Knoten ein Lauf mit abgeleiteter ID, Abhängigkeiten als Lauf-IDs, Welle und Rolle", async () => {
    const { store, agents } = await setup();
    const p = agents.createPlan({ name: " Feature ", goal: "Agenten-Graph", nodes: [...nodes, { id: "x", title: "Extra", agentID: "weg", future: 1 } as PlanNode] });
    expect(p.name).toBe("Feature");
    expect(p.data.status).toBe("draft");
    expect(p.data.nodes[4]).toMatchObject({ id: "x", future: 1 });
    expect(p.data.nodes[4]!.agentID).toBe("weg");
    expect(agents.runs()).toEqual([]);
    expect(planProgress(p.data, agents.runs()).status).toBe("draft");

    const started = agents.startPlan(p.id);
    expect(started.data.status).toBe("started");
    const runs = agents.runs();
    expect(runs).toHaveLength(5);
    const runOf = (id: string) => runs.find((r) => r.id === started.data.nodes.find((n) => n.id === id)!.runID)!;
    expect(runOf("review").data).toMatchObject({ planID: p.id, planNodeID: "review", role: "reviewer", wave: 3, title: "Prüfen", dependsOn: [runOf("runner").id, runOf("tools").id] });
    expect(runOf("x").data.agentID).toBe(MAIN_AGENT_ID);
    // zweites Gerät / zweiter Klick: keine doppelten Läufe
    expect(agents.startPlan(p.id).data.status).toBe("started");
    expect(agents.runs()).toHaveLength(5);
    expect(() => agents.updatePlan(p.id, { nodes })).toThrow("already started");

    const graph = runGraph(agents.runs());
    expect(graph.map((w) => [w.wave, w.nodes.map((n) => n.title)])).toEqual([[1, ["Datenmodell", "Extra"]], [2, ["Runner", "Werkzeuge"]], [3, ["Prüfen"]]]);
    expect(graph[1]!.nodes[0]!.state).toBe("waiting");
    expect(getRecord<AgentPlanData>(store, PLAN_TYPE, p.id)).toBeDefined();
    expect(agents.snapshot().plans?.map((x) => x.id)).toEqual([p.id]);
  });

  it("Fortschritt: läuft, braucht dich (blockiert), fertig; Abbrechen lässt Fertiges stehen", async () => {
    const { agents } = await setup();
    const p = agents.startPlan(agents.createPlan({ name: "P", nodes }).id);
    const run = (id: string) => p.data.nodes.find((n) => n.id === id)!.runID!;
    const prog = () => planProgress(agents.plan(p.id)!.data, agents.runs());
    expect(prog()).toMatchObject({ status: "running", total: 4, done: 0 });
    agents.updateRun(run("model"), { status: "done" });
    agents.updateRun(run("runner"), { status: "failed" });
    expect(prog()).toMatchObject({ status: "needsYou", done: 1, needsYou: ["review"] });
    agents.updateRun(run("tools"), { status: "done" });
    expect(prog().status).toBe("failed");
    agents.retryRun(run("runner"));
    agents.updateRun(run("runner"), { status: "done" });
    agents.updateRun(run("review"), { status: "done" });
    expect(prog()).toMatchObject({ status: "done", done: 4 });

    const q = agents.startPlan(agents.createPlan({ name: "Q", nodes }).id);
    agents.updateRun(q.data.nodes[0]!.runID!, { status: "done" });
    agents.cancelPlan(q.id);
    expect(q.data.nodes.map((n) => agents.run(n.runID!)!.data.status)).toEqual(["done", "cancelled", "cancelled", "cancelled"]);
    expect(planProgress(agents.plan(q.id)!.data, agents.runs()).status).toBe("cancelled");
  });

  it("ungültige Pläne werden nicht angelegt", async () => {
    const { agents } = await setup();
    expect(() => agents.createPlan({ name: "P", nodes: [{ id: "a", title: "A", dependsOn: ["b"] }] })).toThrow("not in the plan");
    expect(agents.plans()).toEqual([]);
  });
});

describe("AgentRunner beachtet Abhängigkeiten", () => {
  it("Stop during plan preparation releases the step, blocks its successor and allows one explicit retry", async () => {
    const { agents } = await setup();
    const plan = agents.startPlan(agents.createPlan({ name: "Launch", budgetEUR: 5, nodes: [
      { id: "a", title: "Find sources" }, { id: "b", title: "Outline" },
      { id: "c", title: "Write", dependsOn: ["a", "b"] },
    ] }).id);
    const id = (node: string) => plan.data.nodes.find(n => n.id === node)!.runID!;
    const data = (node: string) => agents.run(id(node))!.data;
    const engine = new ScriptedEngine({ script: [{ text: "Ready." }] });
    let preparing = false, release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const runner = new AgentRunner({
      backend: { ...backendOf(agents), plans: async () => agents.plans() }, autoRetry: true,
      engine: async ({ runID }) => {
        if (runID === id("b")) { preparing = true; await gate; }
        return engine;
      },
    });
    await runner.tick(false);
    await expect.poll(() => [data("a").status, data("b").status, preparing]).toEqual(["done", "running", true]);
    runner.cancel(id("b"));
    runner.cancel(id("b"));
    release();
    await expect.poll(() => runner.activeRuns).toEqual([]);
    expect(data("b").status).toBe("cancelled");
    expect(data("b").lease).toBeUndefined();
    expect(data("b").chatID).toBeUndefined();
    expect(data("b").budgetHold).toBeUndefined();
    expect(data("b").autoRetries).toBeUndefined();
    await runner.tick(false);
    expect(dependencyState(data("c"), runsByID(agents.runs()))).toBe("blocked");
    expect(engine.requests.map(r => r.prompt)).toEqual(["Find sources"]);

    agents.restartRun(id("b"), 0);
    for (const step of ["b", "c"]) {
      await runner.tick(false);
      await expect.poll(() => data(step).status).toBe("done");
    }
    expect(engine.requests.map(r => r.prompt)).toEqual(["Find sources", "Outline", "Write"]);
    expect(planProgress(plan.data, agents.runs()).status).toBe("done");
  });

  it("Stop during setup leaves another owner's lease intact", async () => {
    const { agents } = await setup();
    const id = agents.assign({ agentID: MAIN_AGENT_ID }, "Outline").id;
    const engine = new ScriptedEngine({ script: [{ text: "Never." }] });
    const runner = new AgentRunner({ backend: backendOf(agents), engine: () => {
      agents.updateRun(id, { lease: { owner: "other", until: fromMs(Date.now()) + 300 } });
      runner.cancel(id);
      return engine;
    } });
    await runner.start(id);
    expect(agents.run(id)?.data).toMatchObject({ status: "running", lease: { owner: "other" } });
    expect(engine.requests).toEqual([]);
  });

  it("startet Welle für Welle und gibt Ergebnisse der Vorgänger mit", async () => {
    const { agents } = await setup();
    const p = agents.startPlan(agents.createPlan({ name: "P", nodes }).id);
    const ids = p.data.nodes.map((n) => n.runID!);
    const engine = new ScriptedEngine({ script: [{ text: "ok" }] });
    const runner = new AgentRunner({ backend: backendOf(agents), engine: () => engine, concurrency: 4 });
    const statuses = () => ids.map((id) => agents.run(id)!.data.status);

    await runner.tick();
    await settle(agents, ids);
    expect(statuses()).toEqual(["done", "queued", "queued", "queued"]);
    await runner.tick();
    await settle(agents, ids);
    expect(statuses()).toEqual(["done", "done", "done", "queued"]);
    await runner.tick();
    await settle(agents, ids);
    expect(statuses()).toEqual(["done", "done", "done", "done"]);
    const last = engine.requests.at(-1)!;
    expect(last.system).toContain("Your role in this plan: reviewer.");
    expect(last.system).toContain("- Runner: ok");
    expect(last.system).toContain("- Werkzeuge: ok");
  });

  it("ein Fehlschlag hält die abhängigen Läufe an", async () => {
    const { agents } = await setup();
    const p = agents.startPlan(agents.createPlan({ name: "P", nodes }).id);
    const ids = p.data.nodes.map((n) => n.runID!);
    agents.updateRun(ids[0]!, { status: "failed", result: "x" });
    const engine = new ScriptedEngine({ script: [{ text: "ok" }] });
    const runner = new AgentRunner({ backend: backendOf(agents), engine: () => engine, concurrency: 4 });
    await runner.tick();
    await settle(agents, ids);
    expect(ids.map((id) => agents.run(id)!.data.status)).toEqual(["failed", "queued", "queued", "queued"]);
    expect(engine.requests).toEqual([]);
  });
});

describe("Welle 3: Kontext-Pakete und Rollen-Rechte", () => {
  it("Kontext-Paket: Seiten des Projekts und des Knotens als Text, gelöschte und fehlende fallen weg", async () => {
    const { store, agents } = await setup();
    const roadmap = createPage(store, { title: "Roadmap" });
    const spec = createPage(store, { title: "Spec" });
    const proj = agents.createProject("Launch");
    agents.updateProject(proj.id, { contextPages: [roadmap, roadmap, "weg"] });
    expect(agents.projects()[0]!.data.contextPages).toEqual([roadmap, "weg"]);
    const p = agents.startPlan(agents.createPlan({ name: "P", projectID: proj.id, nodes: [{ id: "a", title: "A", contextPack: [spec] }] }).id);
    const pack = briefText(agents.contextPack(p.data.nodes[0]!.runID!));
    expect(pack).toContain("Context for this run");
    expect(pack).toContain("# Roadmap");
    expect(pack).toContain("# Spec");
    expect(pack).not.toContain("weg");
    agents.updateProject(proj.id, { contextPages: null });
    expect(agents.projects()[0]!.data.contextPages).toBeUndefined();
    const plain = agents.assign({ agentID: MAIN_AGENT_ID }, "ohne Projekt");
    expect(briefText(agents.contextPack(plain.id))).toBe("");
  });

  it("Runner: Kontext geht in den System-Text; Prüfer laufen im Plan-Modus, Umsetzer nicht", async () => {
    const { store, agents } = await setup();
    const roadmap = createPage(store, { title: "Roadmap" });
    const proj = agents.createProject("Launch");
    agents.updateProject(proj.id, { contextPages: [roadmap] });
    const p = agents.startPlan(agents.createPlan({ name: "P", projectID: proj.id, nodes: [{ id: "a", title: "A", role: "implementer" }, { id: "b", title: "B", role: "reviewer", dependsOn: ["a"] }] }).id);
    const ids = p.data.nodes.map((n) => n.runID!);
    const engine = new ScriptedEngine({ script: [{ text: "ok" }] });
    const modes: string[] = [];
    const backend = { ...backendOf(agents), contextPack: async (id: string) => agents.contextPack(id) };
    const runner = new AgentRunner({ backend, engine: (req) => { modes.push(req.policy.mode); return engine; }, concurrency: 2 });
    for (let i = 0; i < 2; i++) { await runner.tick(); await settle(agents, ids); }
    expect(ids.map((id) => agents.run(id)!.data.status)).toEqual(["done", "done"]);
    expect(modes).toEqual(["askEdits", "plan"]);
    expect(engine.requests[0]!.system).toContain("# Roadmap");
    expect(isReadOnlyRole("advisor")).toBe(true);
    expect(isReadOnlyRole("implementer")).toBe(false);
  });

  it("update_project setzt das Kontext-Paket, get_project zeigt es", async () => {
    const { store } = await setup();
    const roadmap = createPage(store, { title: "Roadmap" });
    const tools = new WorkspaceTools(store);
    const agents = new AgentStore(store);
    agents.createProject("Launch");
    const call = async (n: string, a: Record<string, unknown>) => (await tools.call(n, a as never));
    expect((await call("update_project", { project: "Launch", context_pages: [roadmap] })).text).toContain("contextPages");
    expect((await call("get_project", { project_id: "Launch" })).text).toContain(`Context pack (every run reads these first): Roadmap (id: ${roadmap})`);
    const bad = await call("update_project", { project: "Launch", context_pages: ["nope"] });
    expect(bad.isError).toBe(true);
    expect(bad.text).toContain("Not a page: nope");
    expect((await call("update_project", { project: "Launch", context_pages: [] })).text).toContain("contextPages");
    expect(agents.projects()[0]!.data.contextPages).toBeUndefined();
  });
});

describe("Welle 4: Budget je Plan und Vorlagen", () => {
  it("planBudget: ok, ab 80 % low, ab 100 % stop; ohne Budget immer ok", async () => {
    const { agents } = await setup();
    const p = agents.startPlan(agents.createPlan({ name: "P", budgetEUR: 1, nodes }).id);
    const ids = p.data.nodes.map((n) => n.runID!);
    expect(planBudget(p.id, 1, agents.runs()).level).toBe("ok");
    agents.updateRun(ids[0]!, { status: "done", addUsage: { inputTokens: 0, outputTokens: 0, costUSD: 0.9 } });
    expect(planBudget(p.id, 1, agents.runs()).level).toBe("low");
    agents.updateRun(ids[1]!, { addUsage: { inputTokens: 0, outputTokens: 0, costUSD: 0.3 } });
    expect(planBudget(p.id, 1, agents.runs())).toMatchObject({ level: "stop" });
    expect(planBudget(p.id, undefined, agents.runs()).level).toBe("ok");
    expect(planProgress(agents.plan(p.id)!.data, agents.runs())).toMatchObject({ status: "needsYou", budgetStop: true });
  });

  it("Runner: aufgebrauchtes Plan-Budget hält weitere Schritte an, erhöhtes lässt sie weiterlaufen; ab 80 % Low", async () => {
    const { agents } = await setup();
    const p = agents.startPlan(agents.createPlan({ name: "P", budgetEUR: 1, nodes: [{ id: "a", title: "A" }, { id: "b", title: "B", dependsOn: ["a"] }] }).id);
    const ids = p.data.nodes.map((n) => n.runID!);
    agents.updateRun(ids[0]!, { status: "done", addUsage: { inputTokens: 0, outputTokens: 0, costUSD: 2 } });
    const engine = new ScriptedEngine({ script: [{ text: "ok" }] });
    const lows: boolean[] = [];
    const backend = { ...backendOf(agents), plans: async () => agents.plans() };
    const runner = new AgentRunner({ backend, engine: (req) => { lows.push(req.forceLow === true); return engine; } });
    await runner.tick();
    await settle(agents, ids);
    expect(agents.run(ids[1]!)!.data.status).toBe("queued");
    agents.updatePlan(p.id, { budgetEUR: 2.2 });
    await runner.tick();
    await settle(agents, ids);
    expect(agents.run(ids[1]!)!.data.status).toBe("done");
    expect(lows).toEqual([true]);
  });

  it("Vorlagen: Ziel wird eingesetzt, Plan ist gültig; create_plan mit template", async () => {
    const { store, agents } = await setup();
    for (const t of PLAN_TEMPLATES) expect(validatePlan(planFromTemplate(t.id, "x")!)).toEqual([]);
    expect(planFromTemplate("research", "Notion-Alternativen")![0]!.instructions).toContain("Notion-Alternativen");
    expect(planFromTemplate("gibt-es-nicht", "x")).toBeUndefined();
    const p = agents.createPlanFromTemplate("feature", { name: "Kommentare", goal: "Kommentare in Seiten" });
    expect(computeWaves(p.data.nodes).get("summary")).toBe(5);
    const tools = new WorkspaceTools(store);
    const r = await tools.call("create_plan", { name: "R", template: "research", goal: "Vektor-DBs" } as never);
    expect(r.isError).toBe(false);
    expect(r.text).toContain("4 steps");
    expect((await tools.call("create_plan", { name: "R", template: "research" } as never)).text).toContain("needs a goal");
    const u = await tools.call("update_plan", { id: "R", budget_eur: 3 } as never);
    expect(u.text).toContain("budget €3.00");
  });
});
