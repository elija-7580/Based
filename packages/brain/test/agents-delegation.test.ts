// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import { AgentStore, domain, localBackend, MAIN_AGENT_ID, ModelEngine, parsePlan, resultAcceptance, ScriptedEngine, TaskRunner, type RunData, type TaskData } from "../src/index.js";
import { taskCard } from "../src/home/model.js";

import { ScriptedProvider } from "./helpers.js";

const spawn = { type: "spawn_agent", title: "Layout", instructions: "Prepare a draft" };
const graph = { type: "plan_graph", title: "Website", nodes: [
  { id: "a", title: "Design" }, { id: "b", title: "Copy" },
  { id: "c", title: "Review", role: "reviewer", depends_on: ["a", "b"] },
] };

function open(persistence = new MemoryPersistence()) {
  let time = 1000;
  const store = new WorkspaceStore({ node: "a", persistence, now: () => ++time });
  const agents = new AgentStore(store);
  const runner = new TaskRunner({ backend: localBackend(agents), engine: () => { throw new Error("Unexpected model call."); } });
  return { store, agents, runner, persistence };
}

function start(actions: object[], autoReview = false) {
  const s = open();
  const { agents } = s;
  const projectID = agents.createProject("Studio").id;
  if (autoReview) agents.updateProject(projectID, { autoReview, goal: "Publish a bilingual site" });
  const id = agents.createTask("Build the website", { projectID }).id;
  const parsed = parsePlan(JSON.stringify({ actions }));
  if (!parsed.ok) throw new Error(parsed.error);
  agents.apply(id, { type: "understand" });
  agents.apply(id, { type: "planned", plan: parsed.plan, decisions: Object.fromEntries(parsed.plan.actions.map((a) => [a.id, "propose" as const])), next: "proposal" });
  agents.apply(id, { type: "confirm" });
  const t = agents.execute(id);
  const step = (i: number) => t.data.delegatedRunIDs![i]!;
  const main = () => agents.run(t.data.runID!)!.data;
  const task = () => agents.task(id).data;
  return { ...s, id, projectID, step, main, task };
}

describe("Rückgabe an den Hauptagenten", () => {
  it("wartet auf alle Schritte, zeigt ein Ergebnis beim ursprünglichen Ziel, schließt erst nach Prüfung", async () => {
    const { agents, task, main, store, id, step, runner, projectID } = start([spawn, graph]);
    expect(task().state).toBe("delegated");
    expect(domain.getTask(store, { kind: "request", id })!.phase).toBe("active");
    expect(main()).toMatchObject({ status: "running", projectID });
    expect(task().delegatedRunIDs).toHaveLength(4);
    expect(agents.runs().every((r) => r.data.projectID === projectID)).toBe(true);
    agents.updateRun(step(0), { status: "needsYou" });
    expect(task().state).toBe("delegated");
    expect(task().result).toContain("needs approval");
    for (const i of [2, 0, 1]) agents.updateRun(step(i), { status: "done", result: "Draft ready" });
    expect(main().status).toBe("running");
    expect(task().result).toContain("3 of 4");
    agents.updateRun(step(3), { status: "done", result: "Checked at three widths" });
    expect(task().state).toBe("question");
    expect(task().question?.text).toContain("Build the website");
    expect(task().question?.text).toContain("Checked at three widths");
    expect(main().status).toBe("needsYou");
    expect(domain.getTask(store, { kind: "request", id })!.phase).toBe("waiting");
    const before = store.revision;
    agents.reconcileDelegations();
    expect(store.revision).toBe(before);
    await runner.answer(id, "Mark complete", resultAcceptance(task()));
    expect(task().state).toBe("done");
    expect(main().status).toBe("done");
    expect(main().result).toContain("Checked at three widths");
    expect(agents.runs()).toHaveLength(5);
  });

  it("ein Fehler blockiert den Review. Nur der gescheiterte Schritt startet nach ausdrücklicher Antwort neu", async () => {
    const { agents, runner, id, task, main, step } = start([graph]);
    agents.updateRun(step(0), { status: "done", result: "Done once" });
    agents.updateRun(step(1), { status: "failed", result: "Out of budget", resume: { callID: "old", name: "write", arguments: {}, ok: true } });
    expect(task().question?.text).toContain("Out of budget");
    expect(task().question?.options).not.toContain("Mark complete");
    await expect(runner.answer(id, "Mark complete")).rejects.toThrow("changed");
    await runner.answer(id, "Retry failed steps");
    expect(agents.run(step(1))?.data.resume).toBeUndefined();
    expect(agents.run(step(1))?.data.status).toBe("queued");
    expect(agents.run(step(0))?.data.result).toBe("Done once");
    expect(agents.runs()).toHaveLength(4);
    expect(task().state).toBe("delegated");
    expect(task().question).toBeUndefined();
    expect(main().status).toBe("running");
    agents.updateRun(step(1), { status: "done", result: "Fixed" });
    agents.updateRun(step(2), { status: "done", result: "Reviewed" });
    expect(task().question?.options).toContain("Mark complete");
  });

  it("Abbruch und Wiederanlauf lassen keine alte Freigabe oder ein falsches Erfolgssignal zurück", () => {
    const { agents, task, step } = start([graph]);
    agents.updateRun(step(0), { status: "failed" });
    expect(task().question?.options).toContain("Retry failed steps");
    agents.cancelPlan(agents.plans()[0]!.id);
    expect(task().question?.text).toContain("cancelled");
    expect(task().question?.options).not.toContain("Mark complete");
    expect(task().question?.options).not.toContain("Retry failed steps");
    expect(agents.retryRun(step(0))?.data.status).toBe("failed");
    expect(agents.retryRun(step(1))?.data.status).toBe("cancelled");
  });

  it("weitere Übergaben zählen mit, nachträgliche Nachfragen und Routinen nicht", () => {
    const { agents, projectID, step, id, task } = start([spawn]);
    agents.updateRun(step(0), { status: "running" });
    const nested = agents.assign({ agentID: MAIN_AGENT_ID }, "Images", { parentID: step(0) });
    expect(nested.data).toMatchObject({ taskID: id, projectID });
    agents.updateRun(step(0), { status: "done", result: "Delegated images" });
    expect(task().state).toBe("delegated");
    agents.followUp(step(0), "Separate task");
    agents.createRun({ kind: "schedule", taskID: id, title: "Unrelated", agentID: MAIN_AGENT_ID, status: "queued" });
    agents.updateRun(nested.id, { status: "done", result: "Image list" });
    expect(task().delegatedRunIDs).toEqual([step(0), nested.id]);
    expect(task().question?.text).toContain("Image list");
  });

  it("empfangene Rückgabe nach Neustart wird genau einmal und auch außerhalb des 200er Fensters verarbeitet", () => {
    const s = start([spawn]);
    for (let i = 0; i < 201; i++) s.agents.createTask("Another request");
    s.store.transact("Sync", (tx) => tx.update(s.step(0), (b) => {
      const run = (b.props as { run: RunData }).run;
      run.status = "done";
      run.result = "Uploaded draft";
    }), { undoable: false });
    const { agents, store } = open(s.persistence);
    agents.reconcileDelegations();
    expect(agents.task(s.id).data.question?.text).toContain("Uploaded draft");
    expect(agents.snapshot().tasks.some((t) => t.id === s.id)).toBe(true);
    const before = store.revision;
    agents.reconcileDelegations();
    expect(store.revision).toBe(before);
  });

  it("eine verspätete Antwort kann ein geändertes Ergebnis nicht bestätigen", async () => {
    const { store, agents, task, step, runner, id } = start([spawn]);
    agents.updateRun(step(0), { status: "done", result: "Draft A" });
    const shown = resultAcceptance(task());
    store.transact("Sync", (tx) => tx.update(step(0), (b) => {
      (b.props as { run: RunData }).run.result = "Draft B";
    }), { undoable: false });
    await expect(runner.answer(id, "Mark complete", shown)).rejects.toThrow("changed");
    expect(task().question?.text).toContain("Draft B");
    await runner.answer(id, "Mark complete", resultAcceptance(task()));
    expect(task().state).toBe("done");
  });

  it("eine fehlende Rückgabe wird sichtbar und das bloße Lesen ändert keine Records", () => {
    const { store, agents, step, task } = start([spawn]);
    store.transact("Sync", (tx) => tx.remove(`block:${step(0)}`), { undoable: false });
    const before = store.revision;
    agents.snapshot();
    expect(store.revision).toBe(before);
    agents.reconcileDelegations();
    expect(task().question?.options).not.toContain("Mark complete");
    expect(task().question?.text).toContain("unavailable");
  });

  it("Neustart zwischen Ausführen und Übergabe verwendet vorhandene Lauf-IDs ohne doppelten Auftrag", async () => {
    const s = start([spawn, graph]);
    s.store.transact("Crash", (tx) => tx.update(s.id, (b) => {
      const task = (b.props as { task: TaskData }).task;
      task.state = "executing";
      delete task.delegatedRunIDs;
    }), { undoable: false });
    const { agents, runner } = open(s.persistence);
    await runner.resume();
    expect(agents.task(s.id).data.delegatedRunIDs).toEqual([s.step(0), s.step(1), s.step(2), s.step(3)]);
    expect(agents.runs()).toHaveLength(5);
    expect(agents.task(s.id).data.state).toBe("delegated");
  });
});

describe("Opt-in zur Ergebnisprüfung", () => {
  const text = JSON.stringify({ assessment: "Layout ready.", next: "Which photo should be used?" });
  const reviewer = (agents: AgentStore, provider: ScriptedProvider) => new TaskRunner({
    backend: localBackend(agents), engine: () => new ModelEngine({ provider, model: "m" }),
    onError: (error) => { throw error; },
  });
  function ready() {
    const s = start([spawn], true);
    s.agents.updateRun(s.step(0), { status: "done", result: "Draft without a photo" });
    expect(s.task().goalReview?.state).toBe("pending");
    return s;
  }

  describe.each(["off", "complete", "manual"] as const)("Abnahme mit Zielprüfung %s", (mode) => {
    async function offered(result: string, count = 1) {
      const s = start(Array.from({ length: count }, (_, i) => ({ ...spawn, title: `Step ${i + 1}` })), mode !== "off");
      const provider = new ScriptedProvider([{ text: mode === "complete" ? text : "invalid" }]);
      for (let i = 0; i < count; i++) s.agents.updateRun(s.step(i), { status: "done", result: i === count - 1 ? result : "Ready" });
      const runner = reviewer(s.agents, provider);
      await runner.resume();
      expect(s.task().goalReview?.state).toBe(mode === "off" ? undefined : mode);
      expect(s.task().question?.options).toContain("Mark complete");
      const shown = (agents = s.agents) => taskCard(agents.task(s.id), agents.runs()).question?.acceptance;
      const sync = (patch: Partial<RunData>, id = s.step(count - 1)) => s.store.transact("Sync", tx => tx.update(id, b => {
        Object.assign((b.props as { run: RunData }).run, patch);
      }), { undoable: false });
      return { ...s, runner, provider, shown, sync };
    }

    it.each([
      { change: "gleiches Präfix", prefix: "x".repeat(180), count: 1 },
      { change: "viertes Endergebnis", prefix: "", count: 4 },
      { change: "sichtbare Änderung", prefix: "Draft ", count: 1 },
    ])("weist eine verspätete Antwort auch nach Aktualisierung ab: $change", async ({ prefix, count }) => {
      const s = await offered(prefix + "A", count);
      const before = s.shown(), preview = s.task().question!.text;
      s.sync({ result: prefix + "B" });
      await expect(s.runner.answer(s.id, "Mark complete", before)).rejects.toThrow("changed");
      s.agents.reconcileDelegations();
      expect(s.task().state).toBe("question");
      if (mode !== "complete" && (count === 4 || prefix.length > 160)) expect(s.task().question!.text).toBe(preview);
      await expect(s.runner.answer(s.id, "Mark complete", before)).rejects.toThrow("changed");
      const current = s.shown();
      expect(current?.resultKey).not.toBe(before?.resultKey);
      await expect(s.runner.answer(s.id, "Mark complete")).rejects.toThrow("changed");
      await s.runner.answer(s.id, "Mark complete", current);
      expect(s.task().state).toBe("done");
      expect(s.provider.seen).toHaveLength(mode === "off" ? 0 : 1);
    });

    it.each(["Hauptlauf", "Schritt"])("weist einen neuen Versuch mit gleichem Ergebnis nach Neustart ab (%s)", async run => {
      const s = await offered("Draft");
      const before = s.shown()!;
      s.sync({ retryCount: 1 }, run === "Hauptlauf" ? s.task().runID : s.step(0));
      const { agents } = open(s.persistence);
      const runner = reviewer(agents, s.provider);
      agents.reconcileDelegations();
      const current = s.shown(agents)!;
      expect(current.resultKey).not.toBe(before.resultKey);
      // Auch bei gleichen Zeitstempeln zählt die Fassung der angezeigten Ergebnisse.
      await expect(runner.answer(s.id, "Mark complete", { ...before, questionAt: current.questionAt })).rejects.toThrow("changed");
      await runner.answer(s.id, "Mark complete", current);
      expect(agents.task(s.id).data.state).toBe("done");
      expect(s.provider.seen).toHaveLength(mode === "off" ? 0 : 1);
    });

    it("lässt alte offene Fragen lesbar und fordert vor dem Abschluss eine neue Prüfung", async () => {
      const s = await offered("Draft");
      s.store.transact("Old question", tx => tx.update(s.id, b => {
        delete (b.props as { task: TaskData }).task.question!.resultKey;
      }), { undoable: false });
      const { agents, store } = open(s.persistence);
      const runner = reviewer(agents, s.provider);
      const revision = store.revision;
      expect(agents.task(s.id).data.question?.text).toContain("Draft");
      expect(s.shown(agents)).toBeUndefined();
      expect(store.revision).toBe(revision);
      await expect(runner.answer(s.id, "Mark complete")).rejects.toThrow("changed");
      expect(agents.task(s.id).data.state).toBe("question");
      await runner.answer(s.id, "Mark complete", s.shown(agents));
      expect(agents.task(s.id).data.state).toBe("done");
      expect(s.provider.seen).toHaveLength(mode === "off" ? 0 : 1);
    });

    it("akzeptiert denselben Stand nach Neustart genau einmal und gibt kein Werkzeug frei", async () => {
      const s = await offered("Draft");
      const before = s.shown();
      const { agents, store } = open(s.persistence);
      const runner = reviewer(agents, s.provider);
      const revision = store.revision;
      agents.reconcileDelegations();
      await runner.resume();
      expect(store.revision).toBe(revision);
      await runner.answer(s.id, "Mark complete", before);
      await runner.answer(s.id, "Mark complete", before);
      expect(agents.task(s.id).data.state).toBe("done");
      expect(agents.task(s.id).data.log.filter(e => e.text === "Result accepted")).toHaveLength(1);
      expect(agents.runs().every(r => !r.data.grantedCall && !r.data.resume)).toBe(true);
      expect(s.provider.seen).toHaveLength(mode === "off" ? 0 : 1);
    });
  });

  it("prüft nach Neustart genau einmal mit Ziel und Ergebnissen, ohne Werkzeuge oder Freigabe", async () => {
    const s = start([spawn, graph], true);
    const provider = new ScriptedProvider([{ text, usage: { inputTokens: 34, outputTokens: 18 } }]);
    s.agents.createProject("Unrelated private note");
    for (const i of [0, 1, 2]) s.agents.updateRun(s.step(i), { status: "done", result: "Draft ready" });
    await reviewer(s.agents, provider).resume();
    expect(provider.seen).toHaveLength(0);
    s.agents.updateRun(s.step(3), { status: "done", result: "No photo yet" });
    const { agents, store } = open(s.persistence);
    const runner = reviewer(agents, provider);
    await Promise.all([runner.resume(), reviewer(agents, provider).resume()]);
    const task = agents.task(s.id).data;
    expect(task).toMatchObject({ state: "question", goalReview: { state: "complete" }, usage: { inputTokens: 34, outputTokens: 18 } });
    expect(agents.run(task.runID!)?.data).toMatchObject({ status: "needsYou", usage: task.usage });
    expect(provider.seenOptions[0]).toMatchObject({ tools: [], maxTokens: 512 });
    const prompt = provider.seen[0]![1]!.content;
    expect(prompt).toContain("Publish a bilingual site");
    expect(prompt).toContain("Build the website");
    expect(prompt).toContain("No photo yet");
    expect(prompt).not.toContain("Unrelated private note");
    expect(task.question?.text).toContain("Which photo should be used?");
    expect(task.question?.text).toContain("No photo yet");
    const before = store.revision;
    agents.reconcileDelegations();
    await runner.resume();
    expect(store.revision).toBe(before);
    await runner.answer(s.id, "Mark complete", resultAcceptance(task));
    expect(agents.task(s.id).data.state).toBe("done");
    expect(agents.runs()).toHaveLength(5);
    expect(provider.seen).toHaveLength(1);
  });

  it("aktiviert keine vor dem Opt-in delegierten Aufträge", async () => {
    const s = start([spawn]);
    s.agents.updateProject(s.projectID, { autoReview: true });
    s.agents.updateRun(s.step(0), { status: "done", result: "Done already" });
    const provider = new ScriptedProvider([]);
    await reviewer(s.agents, provider).resume();
    expect(provider.seen).toHaveLength(0);
    expect(s.task().state).toBe("question");
    expect(s.task().goalReview).toBeUndefined();
  });

  it.each([
    { autoReview: false }, { status: "paused" as const }, { permissions: "deny review_results" },
    { permissions: "ask review_results" }, { permissions: "invalid" }, { budgetEUR: 0 }, { goal: "New goal" },
  ])("prüft vor dem Aufruf erneut und fällt ohne Kosten auf manuell zurück bei %j", async (patch) => {
    const s = ready();
    s.agents.updateProject(s.projectID, patch);
    const provider = new ScriptedProvider([{ text }]);
    await reviewer(s.agents, provider).resume();
    expect(s.task()).toMatchObject({ state: "question", goalReview: { state: "manual" } });
    expect(s.task().question?.text).toContain("Draft without a photo");
    expect(provider.seen).toHaveLength(0);
    expect(s.main().budgetHold).toBeUndefined();
  });

  it("achtet auch bei eigener Projektfreigabe auf die Regeln und das Budget des Hauptagenten", async () => {
    for (const patch of [{ dailyTokenBudget: 0 }, { monthlyBudgetEUR: 0 }, { perTaskEUR: 0 },
      { permissions: { mode: "free", rules: "deny review_results" } }]) {
      const s = ready();
      s.agents.saveMain((agent) => { Object.assign(agent, patch); });
      s.agents.updateProject(s.projectID, { permissions: "allow review_results" });
      const provider = new ScriptedProvider([{ text }]);
      await reviewer(s.agents, provider).resume();
      expect(provider.seen).toHaveLength(0);
      expect(s.task().goalReview?.state).toBe("manual");
    }
  });

  it("prüft die Freigabe unmittelbar vor der Budgetreservierung erneut", async () => {
    const s = ready();
    const provider = new ScriptedProvider([{ text }]);
    const backend = localBackend(s.agents);
    const runner = new TaskRunner({
      backend: { ...backend, updateRun: (id, patch) => {
        if (patch.reserveUSD != null) s.agents.updateProject(s.projectID, { autoReview: false });
        return backend.updateRun(id, patch);
      } },
      engine: () => new ModelEngine({ provider, model: "m" }),
    });
    await runner.resume();
    expect(provider.seen).toHaveLength(0);
    expect(s.task().goalReview?.state).toBe("manual");
  });

  it("wiederholt einen unsicher abgebrochenen Aufruf nach Neustart nicht", async () => {
    const s = ready();
    const review = s.task().goalReview;
    if (review?.state !== "pending") throw new Error("Expected review");
    const action = { type: "returned", result: "", reviewAction: { phase: "start", key: review.key, owner: "tab" } } as const;
    expect(s.agents.apply(s.id, action).reviewPrompt).toBeUndefined();
    s.agents.claim(s.id, "tab");
    expect(s.agents.apply(s.id, action).reviewPrompt).toContain("Draft without a photo");
    expect(s.agents.apply(s.id, action).reviewPrompt).toBeUndefined();
    s.agents.release(s.id, "tab");
    const { agents } = open(s.persistence);
    const provider = new ScriptedProvider([{ text }]);
    await reviewer(agents, provider).resume();
    expect(agents.task(s.id).data).toMatchObject({ state: "question", goalReview: { state: "manual" } });
    expect(provider.seen).toHaveLength(0);
  });

  it("verwirft veraltete Empfehlungen und führt keine frühere Freigabe aus", async () => {
    const s = ready();
    const provider = new ScriptedProvider([{ text }]);
    const runner = reviewer(s.agents, provider);
    await runner.resume();
    s.agents.updateProject(s.projectID, { goal: "Changed" });
    await expect(runner.answer(s.id, "Mark complete", resultAcceptance(s.task()))).rejects.toThrow(/changed/);
    s.agents.reconcileDelegations();
    await runner.resume();
    expect(s.task().goalReview?.state).toBe("manual");
    expect(s.task().question?.text).not.toContain("Which photo");
    expect(provider.seen).toHaveLength(1);
  });

  it("keine automatische Ausführung von Werkzeugaufrufen, kein Retry", async () => {
    const s = ready();
    const provider = new ScriptedProvider([{ text, calls: [{ id: "bad", name: "create_page", arguments: {} }] }]);
    const runner = reviewer(s.agents, provider);
    await runner.resume();
    await runner.resume();
    expect(provider.seen).toHaveLength(1);
    expect(s.task()).toMatchObject({ state: "question", goalReview: { state: "manual" } });
    expect(s.agents.runs()).toHaveLength(2);
  });

  it("verwendet keine Engine mit unkontrollierbaren Werkzeugen", async () => {
    const s = ready();
    const engine = new ScriptedEngine({ script: [{ text }] });
    await new TaskRunner({ backend: localBackend(s.agents), engine: () => engine }).resume();
    expect(engine.requests).toHaveLength(0);
    expect(s.task().goalReview?.state).toBe("manual");
  });
});
