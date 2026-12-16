// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Gemeinsame Leseschnittstelle für Aufgaben (docs/architecture/task-project-migration.md): Aufgabe, Auftrag und
// Ausführung getrennt; mehrere Läufe je Aufgabe; alte Records; Neustart; Schreibschutz.
import { addRow, agentPerson, createTaskTracker, makeBlock, MemoryPersistence, pv, setValue, sortKeys, squadPerson, WorkspaceStore, type JSONValue } from "@based/core";
import { describe, expect, it } from "vitest";
import { addTaskComment, AgentStore, domain, fromMs, MAIN_AGENT_ID, RUN_TYPE, saveWorkflow, TaskRowAgents } from "../src/index.js";

const { getTask, listTasks, taskOfRun, TaskIndex } = domain;
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

function open(persistence = new MemoryPersistence()) {
  let t = fromMs(Date.UTC(2026, 11, 12, 8));
  const store = new WorkspaceStore({ node: "t", persistence, now: () => (t += 1) });
  const agents = new AgentStore(store);
  const link = new TaskRowAgents(store, agents, { remoteDelayMs: () => 0 });
  store.observe((c) => link.noteChange(c));
  return { store, agents, link, persistence };
}

/** Record so anlegen, wie ihn eine ältere App geschrieben hätte (nur die Felder, die es damals gab). */
function rawRecord(store: WorkspaceStore, type: string, field: string, id: string, name: string, data: Record<string, unknown>) {
  const [sk] = sortKeys(store, "w", { kind: "end" }, 1);
  store.transact("Old", (tx) => tx.put({ kind: "block", data: makeBlock({ id, type, parent: "w", sk: sk!, text: name, props: { [field]: data as JSONValue } }, store.now()) }), { undoable: false });
}

describe("Aufgabe mit mehreren Ausführungen", () => {
  it("Feld, Workflow-Schritt und Erwähnung bleiben als drei Läufe an derselben Aufgabe; das Ergebnis zeigt auf seinen Block", async () => {
    const s = open();
    const tracker = createTaskTracker(s.store, { parent: "w" });
    const a = s.agents.createAgent({ name: "Researcher" });
    const r = s.agents.createAgent({ name: "Reviewer" });
    const status = s.store.databases.get(tracker.databaseID)!.properties.find((p) => p.id === tracker.properties.status)!;
    const inReview = status.options!.find((o) => o.name === "In review")!.id;
    saveWorkflow(s.store, tracker.databaseID, [{ statusID: inReview, handler: agentPerson(r.id) }]);
    const row = addRow(s.store, tracker.databaseID)!;
    s.store.setText(row, "Compare calendar APIs");
    await tick();
    setValue(s.store, row, tracker.properties.assignee, pv("person", [agentPerson(a.id)]));
    await tick();
    const first = s.agents.runs().find((x) => x.data.taskRowID === row)!;
    s.agents.updateRun(first.id, { status: "done", result: "CalDAV wins." });
    await tick();
    s.link.flush();
    addTaskComment(s.agents, row, "@Researcher why?");
    await tick();
    const v = getTask(s.store, { kind: "row", id: row })!;
    expect(v.phase).toBe("review");
    expect(v.assignees.map((x) => x.name)).toEqual(["Researcher"]);
    expect(v.executions.map((e) => e.via).sort()).toEqual(["comment", "field", "workflow"]);
    const field = v.executions.find((e) => e.via === "field")!;
    expect(field).toMatchObject({ runID: first.id, status: "done", result: "CalDAV wins." });
    expect(field.resultBlockID && s.store.blocks.has(field.resultBlockID)).toBe(true);
    expect(v.executions.find((e) => e.via === "workflow")!.workflowStatusID).toBe(inReview);
    // neueste zuerst
    expect(v.executions[0]!.startedAtMs).toBeGreaterThanOrEqual(v.executions[2]!.startedAtMs);
    const ix = new TaskIndex(s.store);
    for (const e of v.executions) expect(taskOfRun(ix, e.runID)).toEqual({ kind: "row", id: row });
  });

  it("eine Nachfrage zu einem Aufgaben-Lauf gehört weiter zur Aufgabe", async () => {
    const s = open();
    const tracker = createTaskTracker(s.store, { parent: "w" });
    const row = addRow(s.store, tracker.databaseID)!;
    s.store.setText(row, "Draft agenda");
    setValue(s.store, row, tracker.properties.assignee, pv("person", [agentPerson(MAIN_AGENT_ID)]));
    await tick();
    const run = s.agents.runs()[0]!;
    s.agents.updateRun(run.id, { status: "done", result: "ok" });
    const f = s.agents.followUp(run.id, "Shorter please");
    expect(taskOfRun(new TaskIndex(s.store), f.id)).toEqual({ kind: "row", id: row });
    expect(getTask(s.store, { kind: "row", id: row })!.executions).toHaveLength(2);
  });
});

describe("Aufträge ohne Zeile", () => {
  it("„Assign task“ im Bereich Agents: der oberste Lauf ist der Auftrag, Nachfragen sind weitere Ausführungen", () => {
    const s = open();
    const a = s.agents.createAgent({ name: "Writer" });
    const root = s.agents.assign({ agentID: a.id }, "Write the intro");
    s.agents.updateRun(root.id, { status: "done", result: "Intro." });
    const f = s.agents.followUp(root.id, "Add a hook");
    const ix = new TaskIndex(s.store);
    expect(taskOfRun(ix, f.id)).toEqual({ kind: "assignment", id: root.id });
    const v = getTask(s.store, { kind: "assignment", id: root.id })!;
    expect(v.executions.map((e) => e.via).sort()).toEqual(["assignment", "followUp"]);
    expect(v.phase).toBe("open");
    expect(v.assignees[0]).toMatchObject({ kind: "agent", name: "Writer" });
    // die Nachfrage ist kein eigener Auftrag
    expect(getTask(s.store, { kind: "assignment", id: f.id })).toBeUndefined();
    expect(listTasks(s.store, { kinds: ["assignment"] }).items.map((x) => x.ref.id)).toEqual([root.id]);
  });

  it("Squad als Zuständiger eines Auftrags", () => {
    const s = open();
    const q = s.agents.createSquad({ name: "Research", leaderID: MAIN_AGENT_ID, memberIDs: [] });
    const root = s.agents.assign({ squadID: q.id }, "Find sources", { assignee: squadPerson(q.id) });
    expect(getTask(s.store, { kind: "assignment", id: root.id })!.assignees[0]).toMatchObject({ kind: "squad", name: "Research" });
  });

  it("eine fertige Teilaufgabe verdeckt weder laufende Geschwister noch deren Rückfragen", () => {
    const s = open();
    const to = { agentID: MAIN_AGENT_ID };
    const root = s.agents.assign(to, "Website");
    const photos = s.agents.assign(to, "Photos", { parentID: root.id });
    const layout = s.agents.assign(to, "Layout", { parentID: root.id });
    s.agents.updateRun(root.id, { status: "done" });
    s.agents.updateRun(layout.id, { status: "done" });
    const phase = () => getTask(s.store, { kind: "assignment", id: root.id })!.phase;
    expect(phase()).toBe("open");
    s.agents.updateRun(photos.id, { status: "running" });
    expect(phase()).toBe("active");
    s.agents.updateRun(photos.id, { status: "needsYou" });
    expect(phase()).toBe("waiting");
    s.agents.updateRun(photos.id, { status: "failed" });
    expect(phase()).toBe("failed");
    s.agents.retryRun(photos.id);
    s.agents.updateRun(photos.id, { status: "done" });
    expect(phase()).toBe("done");
  });

  it("Chat-, Routinen- und Rückfrage-Läufe sind Ausführungen ohne Aufgabe", () => {
    const s = open();
    const chat = s.agents.createRun({ kind: "chat", status: "done", agentID: MAIN_AGENT_ID, title: "Chat" });
    const req = s.agents.createRun({ kind: "request", status: "needsYou", agentID: "claude", title: "Delete page" });
    const ix = new TaskIndex(s.store);
    expect(taskOfRun(ix, chat.id)).toBeUndefined();
    expect(taskOfRun(ix, req.id)).toBeUndefined();
    expect(listTasks(s.store).items).toEqual([]);
  });
});

describe("alte Daten bleiben lesbar", () => {
  it("Läufe ohne Kosten/Zuständigen und mit unbekannten Feldern, Aufträge mit wenigen Feldern, gelöschte Agenten", async () => {
    const s = open();
    const tracker = createTaskTracker(s.store, { parent: "w" });
    const row = addRow(s.store, tracker.databaseID)!;
    s.store.setText(row, "Old task");
    setValue(s.store, row, tracker.properties.assignee, pv("person", ["me", "Anna", agentPerson("00000000-0000-4000-8000-0000000000aa")]));
    await tick();
    rawRecord(s.store, RUN_TYPE, "run", "00000000-0000-4000-8000-000000000b01", "Old run", { v: 1, kind: "subagent", status: "done", agentID: "gone", title: "Old run", startedAt: fromMs(Date.UTC(2026, 0, 1)), taskRowID: row, futureField: { x: 1 } });
    rawRecord(s.store, "agentTask", "task", "00000000-0000-4000-8000-000000000b02", "Old request", { v: 1, state: "filed", input: "Old request", createdAt: 0, updatedAt: 0, attempts: 0 });
    rawRecord(s.store, RUN_TYPE, "run", "00000000-0000-4000-8000-000000000b03", "Version 2 run", { v: 2, kind: "subagent", status: "done", agentID: "x", title: "v2", startedAt: 0, taskRowID: row });
    const v = getTask(s.store, { kind: "row", id: row })!;
    expect(v.assignees.map((x) => [x.kind, x.name, x.missing ?? false])).toEqual([["me", "Me", false], ["person", "Anna", false], ["agent", "Removed agent", true]]);
    expect(v.executions.map((e) => e.runID)).toContain("00000000-0000-4000-8000-000000000b01");
    // unbekannte Version wird nicht gelesen (dataOf), aber auch nicht angefasst
    expect(v.executions.map((e) => e.runID)).not.toContain("00000000-0000-4000-8000-000000000b03");
    expect(getTask(s.store, { kind: "request", id: "00000000-0000-4000-8000-000000000b02" })).toMatchObject({ phase: "cancelled", title: "Old request" });
    expect((s.store.blocks.get("00000000-0000-4000-8000-000000000b01")!.props as Record<string, { futureField?: unknown }>).run!.futureField).toEqual({ x: 1 });
  });
});

describe("Neustart und Schreibschutz", () => {
  it("nach einem Neustart liest dieselbe Abfrage dasselbe; schreibgeschützt geht Lesen weiter", async () => {
    const persistence = new MemoryPersistence();
    const s = open(persistence);
    const tracker = createTaskTracker(s.store, { parent: "w" });
    const row = addRow(s.store, tracker.databaseID)!;
    s.store.setText(row, "Survive restart");
    setValue(s.store, row, tracker.properties.assignee, pv("person", [agentPerson(MAIN_AGENT_ID)]));
    await tick();
    s.agents.createTask("Ask the main agent");
    const before = JSON.stringify(listTasks(s.store));
    const s2 = open(persistence);
    Object.defineProperty(s2.store, "isReadOnly", { get: () => true });
    expect(JSON.stringify(listTasks(s2.store))).toBe(before);
    expect(listTasks(s2.store).items).toHaveLength(2);
  });
});
