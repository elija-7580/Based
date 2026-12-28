// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Agenten-Graph als Werkzeuge: Pläne anlegen, starten, lesen, abbrechen; Läufe anlegen; externe Läufe (Claude Code,
// Codex über MCP) melden sich selbst und werden vom Runner weder gestartet noch als unterbrochen gemeldet.
import { addRow, createPage, createTaskTracker, MemoryPersistence, pv, setValue, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import { AgentRunner, AgentStore, fromMs, MAIN_AGENT_ID, ScriptedEngine, taskActivity, TaskRowAgents, type AgentRunBackend } from "../src/index.js";
import { WorkspaceTools } from "../src/tools.js";

function setup() {
  let t = fromMs(Date.UTC(2026, 11, 11, 8));
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => (t += 1) });
  const agents = new AgentStore(store);
  const tools = new WorkspaceTools(store, { groups: ["team"] });
  const call = (name: string, args: Record<string, unknown> = {}) => tools.callSync(name, args as never);
  const ok = (name: string, args: Record<string, unknown> = {}) => {
    const r = call(name, args);
    expect(r.isError, r.text).toBe(false);
    return r.text;
  };
  return { store, agents, tools, call, ok };
}

const idIn = (s: string) => /id: ([^),\s]+)/.exec(s)?.[1] ?? "";

function backendOf(agents: AgentStore): AgentRunBackend {
  const wrap = <T,>(f: () => T) => Promise.resolve().then(f);
  let chat = 0;
  return {
    runs: () => wrap(() => agents.runs()), claimRun: (id, o) => wrap(() => agents.claimRun(id, o)), updateRun: (id, p) => wrap(() => agents.updateRun(id, p)),
    createRun: (d) => wrap(() => agents.createRun(d)), main: () => wrap(() => agents.main()), projects: () => wrap(() => agents.projects()), schedules: () => wrap(() => agents.schedules()),
    claimSchedule: (id, now) => wrap(() => agents.claimSchedule(id, now)), chatCreate: async () => ({ id: `c${++chat}` }), chatSave: async () => undefined,
  };
}

const NODES = [
  { id: "model", title: "Datenmodell", role: "implementer", agent: "Writer", files: ["records.ts"], acceptance: ["tests green"] },
  { id: "tools", title: "Werkzeuge", depends_on: ["model"] },
  { id: "review", title: "Prüfen", role: "reviewer", depends_on: ["tools"] },
];

describe("Plan-Werkzeuge", () => {
  it("create_plan legt einen Entwurf mit Wellen an, Agent nach Name; start_plan legt Läufe an; read_plan zeigt sie", () => {
    const { agents, ok, tools } = setup();
    const w = agents.createAgent({ name: "Writer", role: "writes" });
    const created = ok("create_plan", { name: "Graph", goal: "Build it", budget_eur: 5, nodes: NODES });
    expect(created).toContain("as a draft");
    expect(created).toContain("Wave 1: model (Datenmodell)\nWave 2: tools (Werkzeuge)\nWave 3: review (Prüfen)");
    const id = idIn(created);
    const plan = agents.plan(id)!;
    expect(plan.data).toMatchObject({ status: "draft", goal: "Build it", budgetEUR: 5 });
    expect(plan.data.nodes[0]).toMatchObject({ id: "model", agentID: w.id, role: "implementer", files: ["records.ts"], acceptance: ["tests green"] });
    expect(plan.data.nodes[1]).toMatchObject({ dependsOn: ["model"] });
    expect(plan.data.nodes[1]!.agentID).toBeUndefined();

    expect(ok("read_plan", { id })).toContain("Not started yet");
    expect(ok("read_plan", { id: "graph" }), "auch nach Name").toContain("# Graph");
    expect(ok("list_plans")).toMatch(/^- Graph \[Draft\] \(id: .+\) · 0\/3 done · €0\.00 — Build it$/);

    expect(ok("start_plan", { id })).toContain("3 runs queued");
    expect(ok("start_plan", { id })).toContain("already started");
    const p = agents.plan(id)!;
    const [m, t, r] = p.data.nodes.map((n) => agents.run(n.runID!)!);
    expect(m!.data).toMatchObject({ agentID: w.id, status: "queued", planID: id, wave: 1 });
    expect(t!.data.dependsOn).toEqual([m!.id]);

    agents.updateRun(m!.id, { status: "done", result: "Model done", addUsage: { inputTokens: 1, outputTokens: 1, costUSD: 1 } });
    const text = ok("read_plan", { id });
    expect(text).toContain("Status: Running · 1/3 done");
    expect(text).toContain("of €5.00");
    expect(text).toContain("## Wave 1");
    expect(text).toMatch(/- \[Done\] Datenmodell \(step: model, run: .+\) · implementer · Writer · €/);
    expect(text).toContain("  Result: Model done");
    expect(text).toContain("- [Queued] Werkzeuge (step: tools, run: " + t!.id + ") · Main agent · after: model (ready)");
    expect(text).toContain("after: tools (waiting)");

    expect(ok("cancel_plan", { id })).toBe("Cancelled the plan Graph.");
    expect(agents.run(r!.id)!.data.status).toBe("cancelled");
    expect(agents.run(m!.id)!.data.status).toBe("done");
    expect(ok("cancel_plan", { id })).toContain("already cancelled");
    expect(ok("list_plans")).toContain("[Cancelled]");
    expect(tools.isWrite("create_plan") && tools.isWrite("start_plan") && tools.isWrite("cancel_plan") && tools.isWrite("create_run")).toBe(true);
    expect(tools.isWrite("read_plan") || tools.isWrite("list_plans") || tools.isWrite("update_run")).toBe(false);
  });

  it("Fehler: unbekannter Agent, Kreis, unbekannte Abhängigkeit, unbekannter Plan, gestarteter Plan nach Abbruch", () => {
    const { call, ok } = setup();
    expect(ok("list_plans")).toContain("No plans yet");
    expect(call("create_plan", { name: "X", nodes: [{ id: "a", title: "A", agent: "nobody" }] }).text).toContain("No agent named “nobody”");
    expect(call("create_plan", { name: "X", nodes: [{ id: "a", title: "A", depends_on: ["b"] }, { id: "b", title: "B", depends_on: ["a"] }] }).text).toContain("circle");
    expect(call("create_plan", { name: "X", nodes: [{ id: "a", title: "A", depends_on: ["x"] }] }).text).toContain("not in the plan");
    expect(call("create_plan", { name: "X", nodes: [] }).text).toContain("no steps");
    expect(call("create_plan", { name: "X", nodes: [{ id: "a" }] }).text).toBe("Missing argument nodes[0].title.");
    expect(call("create_plan", { name: "X", project_id: "nope", nodes: [{ id: "a", title: "A" }] }).text).toContain("project no longer exists");
    for (const t of ["read_plan", "start_plan", "cancel_plan"]) expect(call(t, { id: "nope" })).toEqual({ text: "No plan with id nope. Use list_plans.", isError: true });
    const id = idIn(ok("create_plan", { name: "Y", nodes: [{ id: "a", title: "A" }] }));
    ok("cancel_plan", { id });
    expect(call("start_plan", { id })).toEqual({ text: "This plan was cancelled.", isError: true });
  });
});

describe("stop_run und retry_run", () => {
  it("hält einen Lauf an und startet ihn wieder; doppelt geht es nicht", () => {
    const { agents, call, ok } = setup();
    const id = idIn(ok("create_run", { title: "First" }));
    agents.claimRun(id, "app");
    expect(ok("stop_run", { id })).toBe("Stopped “First”. What it already changed stays.");
    expect(agents.run(id)!.data).toMatchObject({ status: "cancelled" });
    expect(agents.run(id)!.data.lease).toBeUndefined();
    expect(ok("stop_run", { id })).toContain("not running any more");
    expect(ok("retry_run", { id })).toContain("Started “First” again");
    expect(agents.run(id)!.data).toMatchObject({ status: "queued", retryCount: 1 });
    expect(call("retry_run", { id })).toMatchObject({ isError: true });
    expect(call("stop_run", { id: "nope" }).isError).toBe(true);
  });

  it("nicht: Rückfragen an den Nutzer, Chats, Läufe des Hauptagenten; nicht noch einmal nach einem Schreibversuch", () => {
    const { agents, call } = setup();
    for (const kind of ["request", "chat", "main"] as const) {
      const run = agents.createRun({ kind, status: "needsYou", agentID: "main", title: kind });
      expect(call("stop_run", { id: run.id }).isError, kind).toBe(true);
      expect(agents.run(run.id)!.data.status).toBe("needsYou");
    }
    const wrote = agents.createRun({ kind: "subagent", status: "failed", agentID: "main", title: "Send", writeAttempt: "mail_send" });
    expect(call("retry_run", { id: wrote.id }).text).toContain("“mail_send” was already started");
    expect(agents.run(wrote.id)!.data.status).toBe("failed");
  });
});

describe("create_run und update_run", () => {
  it("ohne external: wartender Lauf mit Abhängigkeiten, Rolle, Welle, Eltern-Lauf; Fehler bei unbekannten IDs", () => {
    const { agents, call, ok } = setup();
    const w = agents.createAgent({ name: "Writer" });
    const first = agents.run(idIn(ok("create_run", { title: "First", agent: "writer" })))!;
    expect(first.data).toMatchObject({ status: "queued", agentID: w.id, instructions: "First", title: "First" });
    const text = ok("create_run", { title: "Second", instructions: "Do the second part", role: "Reviewer", wave: 2, depends_on: [first.id], parent_run: first.id });
    expect(text).toContain("starts once the runs it depends on are done");
    const second = agents.run(idIn(text))!;
    expect(second.data).toMatchObject({ agentID: MAIN_AGENT_ID, status: "queued", role: "reviewer", wave: 2, dependsOn: [first.id], parentID: first.id, instructions: "Do the second part" });
    expect(second.data.external).toBeUndefined();
    expect(call("create_run", { title: "X", depends_on: ["nope"] }).text).toContain("No run in depends_on with id nope");
    expect(call("create_run", { title: "X", parent_run: "nope" }).text).toContain("No parent run with id nope");
    expect(call("create_run", { title: "X", agent: "nobody" }).text).toContain("No agent named");
    expect(call("create_run", { title: "X", project_id: "nope" }).isError).toBe(true);
    expect(call("create_run", { title: "X", wave: 0 }).text).toBe("Argument wave must be at least 1.");
    // update_run nur für externe Läufe
    expect(call("update_run", { id: first.id, status: "done" })).toEqual({ text: "First is run by Based, not by you; only runs registered with create_run (external: true) can be updated.", isError: true });
    expect(call("update_run", { id: "nope", status: "done" }).text).toContain("No run with id nope");
  });

  it("external: läuft sofort als „running“, Stand/Ergebnis/Kosten über update_run; Fehler bei falschem Status, Abbruch, leerem Aufruf", () => {
    const { agents, call, ok } = setup();
    const dep = agents.assign({ agentID: MAIN_AGENT_ID }, "Before");
    const text = ok("create_run", { title: "Claude Code: refactor", instructions: "Split the file", external: true, depends_on: [dep.id], role: "implementer" });
    expect(text).toContain("Registered your run");
    const id = idIn(text);
    expect(agents.run(id)!.data).toMatchObject({ kind: "subagent", status: "running", external: true, dependsOn: [dep.id], role: "implementer", instructions: "Split the file" });
    expect(call("create_run", { title: "X", external: true, agent: "main" }).text).toContain("leave it out with external");
    expect(call("create_run", { title: "X", external: true, project_id: "nope" }).text).toContain("No project with id nope");

    expect(call("update_run", { id }).text).toBe("Nothing to update: pass status, result or usage.");
    expect(call("update_run", { id, status: "queued" }).text).toBe("Argument status must be one of: running, needsYou, done, failed.");
    expect(ok("update_run", { id, add_cost_usd: 0.5, input_tokens: 100, output_tokens: 20 })).toMatch(/^Updated Claude Code: refactor: Running · €/);
    expect(ok("update_run", { id, add_cost_usd: 0.5, input_tokens: 1 })).toContain("Running");
    expect(agents.run(id)!.data.usage).toEqual({ inputTokens: 101, outputTokens: 20, costUSD: 1 });
    expect(agents.run(id)!.data.costEUR).toBeGreaterThan(0);
    ok("update_run", { id, status: "done", result: "Split into three files" });
    expect(agents.run(id)!.data).toMatchObject({ status: "done", result: "Split into three files" });
    expect(agents.run(id)!.data.endedAt).toBeDefined();
    agents.updateRun(id, { status: "cancelled" });
    expect(call("update_run", { id, status: "running" }).text).toContain("was cancelled in Based");
  });

  it("der Runner startet externe Läufe nie und meldet sie ohne Lease nicht als unterbrochen", async () => {
    const { agents, ok } = setup();
    const ext = idIn(ok("create_run", { title: "Outside", external: true }));
    const needs = idIn(ok("create_run", { title: "Outside waiting", external: true }));
    ok("update_run", { id: needs, status: "needsYou" });
    // auch ein (von Hand) wieder eingereihter externer Lauf wird nicht gestartet
    const queued = idIn(ok("create_run", { title: "Outside queued", external: true }));
    agents.updateRun(queued, { status: "queued" });
    const inner = agents.assign({ agentID: MAIN_AGENT_ID }, "Inside");
    const engine = new ScriptedEngine({ script: [{ text: "ok" }] });
    const runner = new AgentRunner({ backend: backendOf(agents), engine: () => engine, concurrency: 4 });
    await runner.tick();
    for (let i = 0; i < 100 && agents.run(inner.id)!.data.status !== "done"; i++) await new Promise((r) => setTimeout(r, 5));
    await runner.tick();
    expect(agents.run(inner.id)!.data.status).toBe("done");
    expect(agents.run(ext)!.data.status).toBe("running");
    expect(agents.run(ext)!.data.result).toBeUndefined();
    expect(agents.run(needs)!.data.status).toBe("needsYou");
    expect(agents.run(queued)!.data.status).toBe("queued");
    expect(agents.claimRun(ext, "someone")).toBe(false);
    expect(engine.requests).toHaveLength(1);
  });
});

describe("Agenten von außen übernehmen eine Aufgabe (based connect)", () => {
  function withTask() {
    const x = setup();
    const c = createTaskTracker(x.store, { parent: "w" });
    const row = addRow(x.store, c.databaseID)!;
    x.store.setText(row, "Fix the login button");
    const link = new TaskRowAgents(x.store, x.agents, { remoteDelayMs: () => 0 });
    x.store.observe((e) => link.noteChange(e));
    const status = () => {
      const p = x.store.databases.get(c.databaseID)!.properties.find((q) => q.id === c.properties.status)!;
      const v = JSON.stringify(x.store.blocks.get(row)!.values?.[p.id] ?? "");
      return p.options!.find((o) => v.includes(o.id))?.name;
    };
    const set = (name: string) => {
      const p = x.store.databases.get(c.databaseID)!.properties.find((q) => q.id === c.properties.status)!;
      setValue(x.store, row, p.id, pv("status", p.options!.find((o) => o.name === name)!.id));
    };
    const text = () => [...x.store.blocks.values()].filter((b) => b.parent === `b:${row}`).map((b) => JSON.stringify(b.text ?? "")).join("\n");
    return { ...x, row, link, status, set, text };
  }

  it("die Antwort trägt die Aufgabe, der Status wechselt, das Ergebnis steht mit dem Namen des Programms an der Aufgabe", async () => {
    const { agents, ok, row, link, status, text } = withTask();
    const answer = ok("create_run", { title: "Fix login", external: true, agent_name: "  Claude   Code ", taskID: `based://page/${row}` });
    expect(answer).toContain("The result is added to the task.");
    expect(answer).toContain("Fix the login button");
    const id = idIn(answer);
    expect(agents.run(id)!.data).toMatchObject({ external: true, externalAgent: "Claude Code", taskRowID: row, status: "running" });
    expect(status()).toBe("In progress");
    const second = ok("create_run", { title: "Again", external: true, agent_name: "Codex", taskID: row });
    expect(second).toContain(`Also open on this task: Claude Code, Running (run id: ${id})`);
    agents.updateRun(idIn(second), { status: "cancelled" });

    expect(taskActivity(agents, row)!.map((x) => x.who)).toEqual(["Claude Code", "Codex"]);
    ok("update_run", { id, status: "done", result: "Changed the button on branch fix/login." });
    await new Promise((r) => setTimeout(r, 0));
    link.flush();
    expect(status()).toBe("In review");
    expect(text()).toContain("Result from Claude Code");
    expect(text()).toContain("branch fix/login");
  });

  it("abgelehnt: ohne external, unbekannte, gewöhnliche Seite, geschlossene Aufgabe; dabei entsteht kein Lauf", () => {
    const { store, agents, call, row, set, status } = withTask();
    expect(call("create_run", { title: "X", taskID: row }).text).toContain("add external: true");
    expect(call("create_run", { title: "X", agent_name: "Codex" }).text).toContain("add external: true");
    expect(call("create_run", { title: "X", external: true, taskID: "nope" }).text).toContain("No task with id nope");
    expect(call("create_run", { title: "X", external: true, taskID: createPage(store, { title: "Page" }) }).isError).toBe(true);
    set("Completed");
    expect(call("create_run", { title: "X", external: true, taskID: row }).text).toContain("already closed");
    expect(status()).toBe("Completed");
    expect(agents.runs()).toEqual([]);
  });
});
