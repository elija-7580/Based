// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Projekt löschen (26.12.2026): in den Papierkorb und zurück, was mitgeht und was bleibt, die eine Rückfrage des
// Hauptagenten und die wiederholte Nachricht, die keine zweite gleiche Frage stellt.
import { buildOutline, MemoryPersistence, WorkspaceStore, createPage } from "@based/core";
import { describe, expect, it } from "vitest";
import {
  AgentStore, createTask, directPlan, fromMs, getRecord, localBackend, plannerPrompt, PROJECT_TYPE, TaskRunner, trashLines, WorkspaceTools,
  type ChatEngine, type ChatRequest, type RunData,
} from "../src/index.js";
import { taskCard } from "../src/home/index.js";

function open() {
  let t = fromMs(Date.UTC(2026, 11, 26, 11));
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => (t += 1) });
  const agents = new AgentStore(store);
  return { store, agents, backend: localBackend(agents) };
}

/** Projekt „Garden“ mit Seite, Unterseite, Aufgabe, Läufen, Routine, Anfrage und Plan-Entwurf. */
function garden() {
  const x = open();
  const { store, agents } = x;
  const p = agents.createProject("Garden");
  const page = agents.ensureProjectPage(p.id);
  const sub = createPage(store, { title: "Beds", parent: page });
  const made = createTask(store, { title: "Buy seeds", projectID: p.id });
  if (!made.ok) throw new Error(made.message);
  const run = (status: RunData["status"]) => agents.createRun({ kind: "subagent", status, agentID: "main", title: status, projectID: p.id }).id;
  const live = run("queued"), done = run("done");
  const routine = agents.createSchedule("Water", "daily 08:00", "Check", { projectID: p.id }).id;
  const ask = agents.createTask("Which bed first?", { projectID: p.id }).id;
  const plan = agents.createPlan({ name: "Spring", goal: "Plant", projectID: p.id, nodes: [{ id: "a", title: "Dig" }, { id: "b", title: "Sow" }] }).id;
  return { ...x, p, page, sub, row: made.rowID, live, done, routine, ask, plan };
}

const silent = (text: string): ChatEngine & { requests: ChatRequest[] } => {
  const requests: ChatRequest[] = [];
  return { label: "x", requests, async *run(r) { requests.push(r); yield { type: "text" as const, text }; } };
};
const runnerFor = (backend: ReturnType<typeof localBackend>, engine: ChatEngine) =>
  new TaskRunner({ backend, engine: () => engine, today: () => "2026-12-26", owner: "tab" });

describe("Projekt in den Papierkorb", () => {
  it("nimmt Seite, Anfragen und Entwürfe mit; Aufgaben und fertige Läufe bleiben; Laufendes hält an", () => {
    const g = garden();
    expect(g.agents.projectTrashPreview(g.p.id)).toMatchObject({ name: "Garden", tasks: 1, pages: 2, runs: 1, routines: 1, requests: 1 });
    g.agents.trashProject(g.p.id);
    expect(g.agents.projects()).toEqual([]);
    expect(g.agents.trashedProjects()).toMatchObject([{ id: g.p.id, name: "Garden", pageID: g.page }]);
    expect(g.store.blocks.get(g.page)?.trashedAt).toBe(g.store.blocks.get(g.p.id)?.trashedAt);
    expect(g.agents.tasks()).toEqual([]);
    expect(g.agents.plans()).toEqual([]);
    expect(g.store.blocks.get(g.row)?.trashedAt).toBeUndefined();
    expect(g.agents.run(g.live)?.data).toMatchObject({ status: "cancelled", result: "Stopped: the project was moved to the Trash." });
    expect(g.agents.run(g.done)?.data.status).toBe("done");
    expect(g.agents.schedules().find((s) => s.id === g.routine)?.data.enabled).toBe(false);
    expect(g.agents.snapshot().trashedProjects).toHaveLength(1);
  });

  it("Zurückholen bringt Projekt, Seite, Anfrage und Entwurf wieder; Routine und Lauf bleiben angehalten", () => {
    const g = garden();
    g.agents.trashProject(g.p.id);
    g.agents.restoreProject(g.p.id);
    expect(g.agents.projects().map((p) => p.name)).toEqual(["Garden"]);
    expect(getRecord<{ pageID?: string }>(g.store, PROJECT_TYPE, g.p.id)?.data.pageID).toBe(g.page);
    expect(g.store.blocks.get(g.page)?.trashedAt).toBeUndefined();
    expect(g.agents.tasks().map((t) => t.id)).toEqual([g.ask]);
    expect(g.agents.plans().map((p) => p.id)).toEqual([g.plan]);
    expect(g.agents.schedules()[0]?.data.enabled).toBe(false);
    expect(g.agents.run(g.live)?.data.status).toBe("cancelled");
    expect(g.agents.snapshot().trashedProjects).toBeUndefined();
    expect(() => g.agents.restoreProject(g.p.id)).toThrow("isn’t in the Trash");
  });

  it("⌘Z nimmt genau diesen Schritt zurück, auch die Pause der Routine, startet aber keinen Lauf neu", () => {
    const g = garden();
    g.agents.trashProject(g.p.id);
    expect(g.store.undoStep(g.store.lastUndoStep!).applied).toBeGreaterThan(0);
    expect(g.agents.projects()).toHaveLength(1);
    expect(g.agents.schedules()[0]?.data.enabled).toBe(true);
    expect(g.agents.run(g.live)?.data.status).toBe("cancelled");
  });

  it("was schon vorher im Papierkorb lag, bleibt dort", () => {
    const g = garden();
    const other = g.agents.createTask("Old question", { projectID: g.p.id }).id;
    g.store.transact("x", (tx) => tx.update(other, (b) => { b.trashedAt = 5; }));
    g.agents.trashProject(g.p.id);
    g.agents.restoreProject(g.p.id);
    expect(g.store.blocks.get(other)?.trashedAt).toBe(5);
  });

  it("Endgültig löschen entfernt Projekt, Seiten und Anfragen, nie die Aufgabe", () => {
    const g = garden();
    expect(() => g.agents.deleteProjectForever(g.p.id)).toThrow();
    g.agents.trashProject(g.p.id);
    g.agents.deleteProjectForever(g.p.id);
    for (const id of [g.p.id, g.page, g.sub, g.ask, g.plan]) expect(g.store.blocks.has(id), id).toBe(false);
    expect(g.store.blocks.has(g.row)).toBe(true);
    expect(g.agents.trashedProjects()).toEqual([]);
  });

  it("sagt nur, was es an diesem Projekt gibt, mit richtiger Ein- und Mehrzahl", () => {
    const none = { name: "A", tasks: 0, pages: 0, runs: 0, routines: 0, requests: 0 };
    expect(trashLines(none)).toEqual(["It moves to the Trash. You can restore it from there.", "Finished runs stay in Runs."]);
    expect(trashLines({ ...none, tasks: 1, pages: 1, runs: 1, routines: 1, requests: 1 })).toEqual([
      "It moves to the Trash with its page and 1 open request. You can restore it from there.",
      "1 task stays in Tasks. Finished runs stay in Runs.", "1 unfinished run stops and won’t restart.", "1 routine pauses and stays paused after a restore."]);
    expect(trashLines({ ...none, tasks: 7, pages: 4, runs: 2, routines: 2 })).toEqual([
      "It moves to the Trash with its page and 3 subpages. You can restore it from there.",
      "7 tasks stay in Tasks. Finished runs stay in Runs.", "2 unfinished runs stop and won’t restart.", "2 routines pause and stay paused after a restore."]);
  });
});

describe("Der Hauptagent löscht das Projekt", () => {
  it("„delete the project“ ergibt sofort die eine Rückfrage mit den Folgen; das Modell wird nicht gefragt", async () => {
    const g = garden();
    const engine = silent('{"actions":[{"type":"ask","question":"Which project?","options":["A","B"]}]}');
    const r = runnerFor(g.backend, engine);
    const t = await r.submit("delete the project", { projectID: g.p.id });
    await r.idle();
    const now = g.agents.task(t.id);
    expect(engine.requests).toEqual([]);
    expect(now.data.state).toBe("proposal");
    expect(taskCard(now, [], () => "Garden")).toMatchObject({
      confirmLabel: "Delete project", dismissLabel: "Keep project", danger: true, canConfirm: true, plan: [{ label: "Delete the project “Garden”?" }],
      reasons: ["It moves to the Trash with its page, 1 subpage and 1 open request. You can restore it from there.", "1 task stays in Tasks. Finished runs stay in Runs.",
        "1 unfinished run stops and won’t restart.", "1 routine pauses and stays paused after a restore."],
    });
    expect(g.agents.projects()).toHaveLength(1);

    await r.confirm(t.id);
    await r.idle();
    expect(g.agents.projects()).toEqual([]);
    expect(g.agents.task(t.id).data).toMatchObject({ state: "done", result: "Moved “Garden” to the Trash" });

    await r.undo(t.id);
    expect(g.agents.projects().map((p) => p.name)).toEqual(["Garden"]);
    expect(g.agents.run(g.live)?.data.status).toBe("cancelled");
  });

  it("auch „Work freely“ und eine Erlaubt-Regel löschen nie ohne den Knopf", async () => {
    const { agents, backend } = open();
    const p = agents.createProject("Garden");
    agents.saveMain((d) => { d.permissions = { mode: "free", rules: "allow based.trash_project" }; });
    const r = runnerFor(backend, silent(""));
    const t = await r.submit("Lösche das Projekt.", { projectID: p.id });
    await r.idle();
    expect(agents.task(t.id).data.state).toBe("proposal");
    expect(agents.projects()).toHaveLength(1);
  });

  it("„Keep project“ lässt alles, wie es ist, und legt keine Notiz ab", async () => {
    const { store, agents, backend } = open();
    const p = agents.createProject("Garden");
    const r = runnerFor(backend, silent(""));
    const t = await r.submit("delete this project", { projectID: p.id });
    await r.idle();
    await r.dismiss(t.id);
    expect(agents.task(t.id).data).toMatchObject({ state: "done", result: "Kept “Garden”", applied: [] });
    expect(agents.task(t.id).data.noteID).toBeUndefined();
    expect([...store.blocks.values()].some((b) => b.type === "page")).toBe(false);
    expect(taskCard(agents.task(t.id), []).canUndo).toBe(false);
  });

  it("dieselbe Nachricht noch einmal führt die offene Frage fort, statt eine zweite Karte anzulegen", async () => {
    const { agents, backend } = open();
    const p = agents.createProject("Garden"), other = agents.createProject("Kitchen");
    const r = runnerFor(backend, silent('{"actions":[{"type":"ask","question":"Do you mean Garden?","options":["Yes","Other"]}]}'));
    const first = await r.submit("tidy it up", { projectID: p.id });
    await r.idle();
    expect(agents.task(first.id).data.state).toBe("question");
    const again = await r.submit("  Tidy it up. ", { projectID: p.id });
    await r.idle();
    expect(again.id).toBe(first.id);
    expect(agents.task(first.id).data.answers).toEqual(["Tidy it up."]);
    expect(agents.tasks()).toHaveLength(1);
    // Anderes Projekt, anderer Text: eine neue Anfrage
    await r.submit("tidy it up", { projectID: other.id });
    await r.submit("tidy up the shed", { projectID: p.id });
    await r.idle();
    expect(agents.tasks()).toHaveLength(3);
  });

  it("die wiederholte Löschbitte behält die eine Rückfrage; nach dem Ende beginnt eine neue", async () => {
    const { agents, backend } = open();
    const p = agents.createProject("Garden");
    const r = runnerFor(backend, silent(""));
    const a = await r.submit("delete the project", { projectID: p.id });
    await r.idle();
    expect((await r.submit("delete the project", { projectID: p.id })).id).toBe(a.id);
    await r.dismiss(a.id);
    expect((await r.submit("delete the project", { projectID: p.id })).id).not.toBe(a.id);
  });

  it("umbenennen läuft über update_project; ein pausiertes Projekt lässt sich löschen, aber nicht füllen", async () => {
    const { agents, backend } = open();
    const p = agents.createProject("Garden"), old = agents.createProject("Shed");
    agents.updateProject(old.id, { status: "paused" });
    agents.saveMain((d) => { d.permissions = { mode: "free", rules: "" }; });
    const rename = runnerFor(backend, silent(JSON.stringify({ actions: [{ type: "update_project", projectID: p.id, name: "Yard" }] })));
    const t = await rename.submit("call it Yard", { projectID: p.id });
    await rename.idle();
    expect(agents.task(t.id).data).toMatchObject({ state: "done", result: "Renamed “Garden” to “Yard”" });
    await rename.undo(t.id);
    expect(agents.projects().map((x) => x.name)).toEqual(["Garden", "Shed"]);
    const del = runnerFor(backend, silent(JSON.stringify({ actions: [{ type: "trash_project", projectID: old.id, confidence: 0.1 }] })));
    const d = await del.submit("delete the shed project");
    await del.idle();
    expect(agents.task(d.id).data.state).toBe("proposal");
    const fill = runnerFor(backend, silent(JSON.stringify({ actions: [{ type: "create_task", title: "x", projectID: old.id }] })));
    const f = await fill.submit("add x to the shed");
    await fill.idle();
    expect(agents.task(f.id).data.state).toBe("filed");
  });

  it("erkennt nur die eindeutige Bitte; der Prompt nennt das Projekt, in dem man schreibt", () => {
    for (const s of ["delete the project", "Delete this project!", "please remove the whole project", "Lösche das Projekt", "das Projekt löschen", "Bitte lösche dieses Projekt."]) expect(directPlan(s, "p"), s).toBeDefined();
    for (const s of ["delete the project page", "delete the project Garden", "don't delete the project", "delete the task"]) expect(directPlan(s, "p"), s).toBeUndefined();
    expect(directPlan("delete the project", undefined)).toBeUndefined();
    const prompt = plannerPrompt("x", { projects: [{ id: "p", name: "Garden" }], currentProjectID: "p", inactive: [{ id: "q", name: "Shed" }], today: "2026-12-26" });
    expect(prompt).toContain('CURRENT PROJECT: {"id":"p","name":"Garden"}');
    expect(prompt).toContain('PAUSED OR FINISHED PROJECTS (only for update_project and trash_project): [{"id":"q","name":"Shed"}]');
  });
});

describe("Werkzeuge", () => {
  it("trash_project und restore_project", () => {
    const { store, agents } = open();
    const p = agents.createProject("Garden");
    const tools = new WorkspaceTools(store);
    expect(tools.callSync("trash_project", { project: "garden" })).toMatchObject({ isError: false });
    expect(agents.projects()).toEqual([]);
    expect(tools.callSync("trash_project", { project: "garden" }).isError).toBe(true);
    expect(tools.callSync("restore_project", { project: "nope" }).text).toContain(p.id);
    expect(tools.callSync("restore_project", { project: p.id })).toMatchObject({ isError: false });
    expect(agents.projects()).toHaveLength(1);
  });

  it("der Papierkorb der Seiten nennt weder das Projekt noch Läufe und Anfragen; beim Leeren steht es in der Frage", () => {
    const { store, agents, p, page } = garden();
    agents.trashProject(p.id);
    expect(buildOutline(store).trash.map((e) => e.id)).toEqual([page]);
    const tools = new WorkspaceTools(store);
    expect(tools.callSync("empty_trash", {}).text).toContain("“Empty the Trash (1 page and 1 project)”");
  });
});
