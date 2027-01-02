// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Gemeinsamer Befehl für die Zuweisung einer Tracker-Aufgabe an Agent oder Squad (Elija 12.12.2026): doppelte
// Zuweisung, erneute Verarbeitung nach Neustart, ungültige Zuständige, Aufgabe ≠ Ausführung.
import { fixed, idText } from "../src/index.js";
import { addProperty, addRow, agentPerson, createDatabase, createTaskTracker, MemoryPersistence, pv, setValue, squadPerson, valueCase, WorkspaceStore, type CreatedTaskTracker } from "@based/core";
import { describe, expect, it } from "vitest";
import * as brain from "../src/index.js";
import { AgentStore, fromMs, MAIN_AGENT_ID, saveWorkflow, TaskRowAgents } from "../src/index.js";
import { assignTask, resolveAssignee, runAssignee, type AssignTaskCommand, type TaskAssignmentSource } from "../src/agents/taskAssignment.js";

function open(persistence = new MemoryPersistence(), node = "t") {
  let t = fromMs(Date.UTC(2026, 11, 12, 8));
  const store = new WorkspaceStore({ node, persistence, now: () => (t += 1) });
  const agents = new AgentStore(store);
  const errors: unknown[] = [];
  const link = new TaskRowAgents(store, agents, { remoteDelayMs: () => 0, onError: (e) => errors.push(e) });
  store.observe((c) => link.noteChange(c));
  return { store, agents, link, errors, persistence };
}

function setup() {
  const s = open();
  const tracker = createTaskTracker(s.store, { parent: "w" });
  return { ...s, tracker };
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0));
const taskRuns = (agents: AgentStore, row: string) => agents.runs().filter((r) => r.data.taskRowID === row);
const cmd = (rowID: string, assignee: string, source: TaskAssignmentSource = { kind: "field" }): AssignTaskCommand => ({ type: "assignTask", rowID, assignee, source, brief: () => fixed`Do it.` });
const snapshot = (store: WorkspaceStore, id: string) => JSON.stringify(store.blocks.get(id));
const opt = (store: WorkspaceStore, c: CreatedTaskTracker, name: string) => store.databases.get(c.databaseID)!.properties.find((p) => p.id === c.properties.status)!.options!.find((o) => o.name === name)!.id;
const statusOf = (store: WorkspaceStore, c: CreatedTaskTracker, row: string) => {
  const id = valueCase(store.blocks.get(row)!.values?.[c.properties.status])?.[1];
  return store.databases.get(c.databaseID)!.properties.find((p) => p.id === c.properties.status)!.options!.find((o) => o.id === id)?.name;
};

/** Zeile mit Titel, ohne dass TaskRowAgents sie schon verarbeitet (der Befehl wird direkt geprüft). */
function task(s: ReturnType<typeof setup>, title: string) {
  const row = addRow(s.store, s.tracker.databaseID)!;
  s.store.setText(row, title);
  return row;
}

describe("assignTask: Aufgabe und Ausführung bleiben getrennt", () => {
  it("legt nur einen wartenden Lauf an, der auf die Aufgabe zeigt; die Zeile und die Aufträge des Hauptagenten bleiben unberührt", async () => {
    const s = setup();
    const a = s.agents.createAgent({ name: "Researcher" });
    const row = task(s, "Compare calendar APIs");
    await tick();
    const before = snapshot(s.store, row);
    const r = assignTask(s.store, s.agents, { ...cmd(row, agentPerson(a.id)), brief: ({ row: b, db }) => fixed`${idText(b.id)} in ${idText(db.id)}` });
    expect(r.status).toBe("assigned");
    if (r.status !== "assigned") return;
    expect(r.run.data).toMatchObject({ kind: "subagent", status: "queued", agentID: a.id, taskRowID: row, assignee: agentPerson(a.id), instructions: `${row} in ${s.tracker.databaseID}` });
    expect(snapshot(s.store, row)).toBe(before);
    expect(statusOf(s.store, s.tracker, row)).toBe("Not started");
    expect(s.agents.tasks()).toEqual([]);
  });

  it("Zuständiger am Lauf im bisherigen Format je Herkunft", () => {
    expect(runAssignee({ kind: "field" }, "agent:a")).toBe("agent:a");
    expect(runAssignee({ kind: "comment" }, "squad:q")).toBe("comment:squad:q");
    expect(runAssignee({ kind: "workflow", statusID: "s1", firstSeen: false }, "agent:a")).toBe("workflow:s1:agent:a");
  });

  it("bleibt intern: keine neuen öffentlichen Exporte von @based/brain", () => {
    for (const name of ["assignTask", "resolveAssignee", "runAssignee"]) expect(name in brain).toBe(false);
  });
});

describe("assignTask: doppelte Zuweisung", () => {
  it("Feld: derselbe Zuständige bekommt die Aufgabe einmal, auch wenn sein Lauf schon fertig ist; Agent und Squad sind zwei Zuständige", () => {
    const s = setup();
    const a = s.agents.createAgent({ name: "Writer" });
    const q = s.agents.createSquad({ name: "Launch", leaderID: a.id, memberIDs: [] });
    const row = task(s, "Write the launch post");
    const first = assignTask(s.store, s.agents, cmd(row, agentPerson(a.id)));
    expect(first.status).toBe("assigned");
    const again = assignTask(s.store, s.agents, cmd(row, agentPerson(a.id)));
    expect(again).toEqual({ status: "duplicate", run: first.status === "assigned" ? first.run : undefined });
    s.agents.updateRun(taskRuns(s.agents, row)[0]!.id, { status: "done", result: "Done." });
    expect(assignTask(s.store, s.agents, cmd(row, agentPerson(a.id))).status).toBe("duplicate");
    expect(assignTask(s.store, s.agents, cmd(row, squadPerson(q.id))).status).toBe("assigned");
    expect(taskRuns(s.agents, row).map((r) => r.data.assignee).sort()).toEqual([agentPerson(a.id), squadPerson(q.id)].sort());
  });

  it("Workflow: doppelt, solange ein Lauf des Schritts offen ist; nach dem Ende darf derselbe Schritt erneut laufen", () => {
    const s = setup();
    const a = s.agents.createAgent({ name: "Reviewer" });
    const row = task(s, "Check the report");
    const src = { kind: "workflow", statusID: "st", firstSeen: false } as const;
    const first = assignTask(s.store, s.agents, cmd(row, agentPerson(a.id), src));
    expect(first.status).toBe("assigned");
    expect(assignTask(s.store, s.agents, cmd(row, agentPerson(a.id), src)).status).toBe("duplicate");
    s.agents.updateRun(taskRuns(s.agents, row)[0]!.id, { status: "done", result: "ok" });
    expect(assignTask(s.store, s.agents, cmd(row, agentPerson(a.id), { ...src, firstSeen: true })).status).toBe("duplicate");
    expect(assignTask(s.store, s.agents, cmd(row, agentPerson(a.id), src)).status).toBe("assigned");
    // Feld und Workflow zählen getrennt
    expect(assignTask(s.store, s.agents, cmd(row, agentPerson(a.id))).status).toBe("assigned");
    expect(taskRuns(s.agents, row)).toHaveLength(3);
  });

  it("Kommentar: jede Erwähnung ist eine eigene Bitte", () => {
    const s = setup();
    const row = task(s, "Plan the offsite");
    expect(assignTask(s.store, s.agents, cmd(row, agentPerson(MAIN_AGENT_ID), { kind: "comment" })).status).toBe("assigned");
    expect(assignTask(s.store, s.agents, cmd(row, agentPerson(MAIN_AGENT_ID), { kind: "comment" })).status).toBe("assigned");
    expect(taskRuns(s.agents, row)).toHaveLength(2);
  });

  it("TaskRowAgents: dieselbe Zeile mehrfach gemeldet (Store-Beobachter, Ansicht, direkter Aufruf) ergibt einen Lauf", async () => {
    const s = setup();
    const a = s.agents.createAgent({ name: "Writer" });
    const row = task(s, "Draft the FAQ");
    setValue(s.store, row, s.tracker.properties.assignee, pv("person", [agentPerson(a.id), agentPerson(a.id), "me"]));
    s.link.noteEdited([row]);
    s.link.noteEdited([row]);
    await tick();
    s.link.noteEdited([row]);
    await tick();
    expect(s.link.assignRow(row)).toEqual([]);
    expect(taskRuns(s.agents, row)).toHaveLength(1);
    expect(statusOf(s.store, s.tracker, row)).toBe("In progress");
    expect(s.errors).toEqual([]);
  });
});

describe("assignTask: weg und wieder da (Elijá 26.12.2026)", () => {
  const setWho = (s: ReturnType<typeof setup>, row: string, who: string[]) => setValue(s.store, row, s.tracker.properties.assignee, pv("person", who));

  it("im Feld entfernt und wieder eingetragen fängt neu an; nur gestoppt nicht", async () => {
    const s = setup();
    const a = agentPerson(s.agents.createAgent({ name: "Writer" }).id);
    const row = task(s, "Draft the FAQ");
    setWho(s, row, [a]);
    await tick();
    const [first] = taskRuns(s.agents, row);
    s.agents.updateRun(first!.id, { status: "cancelled" });
    s.store.setText(row, "Draft the short FAQ");
    await tick();
    expect(taskRuns(s.agents, row)).toHaveLength(1);
    setWho(s, row, []);
    await tick();
    setWho(s, row, [a]);
    await tick();
    expect(taskRuns(s.agents, row).map((r) => r.data.status).sort()).toEqual(["cancelled", "queued"]);
  });

  it("auf zwei Geräten zugleich neu zugewiesen ergibt denselben Lauf", () => {
    const s = setup();
    const a = agentPerson(s.agents.createAgent({ name: "Writer" }).id);
    const row = task(s, "Draft the FAQ");
    const first = assignTask(s.store, s.agents, cmd(row, a));
    if (first.status !== "assigned") throw new Error(first.status);
    s.agents.updateRun(first.run.id, { status: "cancelled" });
    const other = new WorkspaceStore({ node: "u", persistence: new MemoryPersistence() });
    other.applyRemote([...s.store.allRecords()]);
    const again = { kind: "field", again: true } as const;
    const here = assignTask(s.store, s.agents, cmd(row, a, again)), there = assignTask(other, new AgentStore(other), cmd(row, a, again));
    expect(here.status).toBe("assigned");
    if (here.status === "assigned" && there.status === "assigned") expect(there.run.id).toBe(here.run.id);
    expect(there.status).toBe("assigned");
  });
});

describe("assignTask: erneute Verarbeitung nach Neustart", () => {
  it("Feld: nach einem Neustart vergibt erneutes Verarbeiten nichts doppelt, weder offen noch fertig", async () => {
    const s = setup();
    const a = s.agents.createAgent({ name: "Writer" });
    const row = task(s, "Write release notes");
    setValue(s.store, row, s.tracker.properties.assignee, pv("person", [agentPerson(a.id)]));
    await tick();
    expect(taskRuns(s.agents, row)).toHaveLength(1);

    const b = open(s.persistence, "t2");
    expect(b.agents.runs()).toHaveLength(1);
    b.link.noteEdited([row]);
    await tick();
    expect(b.link.assignRow(row)).toEqual([]);
    expect(taskRuns(b.agents, row)).toHaveLength(1);

    b.agents.updateRun(taskRuns(b.agents, row)[0]!.id, { status: "done", result: "Notes written." });
    await tick();
    const c = open(s.persistence, "t3");
    c.store.setText(row, "Write release notes v2");
    await tick();
    expect(c.link.assignRow(row)).toEqual([]);
    expect(taskRuns(c.agents, row)).toHaveLength(1);
    expect(b.errors).toEqual([]);
    expect(c.errors).toEqual([]);
  });

  it("Absturz vor der Verarbeitung: nach dem Neustart wird die Zuweisung genau einmal nachgeholt", async () => {
    const persistence = new MemoryPersistence();
    let t = fromMs(Date.UTC(2026, 11, 12, 8));
    const store = new WorkspaceStore({ node: "t", persistence, now: () => (t += 1) });
    const agents = new AgentStore(store);
    const tracker = createTaskTracker(store, { parent: "w" });
    const a = agents.createAgent({ name: "Writer" });
    const row = addRow(store, tracker.databaseID)!;
    store.setText(row, "Write the changelog");
    // kein Beobachter: die Zeile ist gespeichert, aber nie verarbeitet worden
    setValue(store, row, tracker.properties.assignee, pv("person", [agentPerson(a.id)]));
    expect(agents.runs()).toEqual([]);

    const b = open(persistence, "t2");
    b.link.noteEdited([row]);
    b.link.noteEdited([row]);
    await tick();
    b.link.flush();
    expect(taskRuns(b.agents, row)).toHaveLength(1);
    expect(b.link.assignRow(row)).toEqual([]);
    expect(taskRuns(b.agents, row)).toHaveLength(1);
  });

  it("Workflow: ein schon gelaufener Schritt startet nach dem Neustart nicht noch einmal, ein offener auch nicht", async () => {
    const s = setup();
    const r = s.agents.createAgent({ name: "Reviewer" });
    const review = opt(s.store, s.tracker, "In review"), done = opt(s.store, s.tracker, "Completed");
    saveWorkflow(s.store, s.tracker.databaseID, [{ statusID: review, handler: agentPerson(r.id), nextStatusID: done }]);
    const row = task(s, "Review the contract");
    await tick();
    setValue(s.store, row, s.tracker.properties.status, pv("status", review));
    await tick();
    expect(taskRuns(s.agents, row)).toHaveLength(1);

    const b = open(s.persistence, "t2");
    b.store.setText(row, "Review the contract again");
    await tick();
    expect(taskRuns(b.agents, row)).toHaveLength(1);

    // Lauf endet, die Aufgabe bleibt (vom Menschen zurückgestellt) in „In review“; ein weiterer Neustart startet nichts
    b.agents.updateRun(taskRuns(b.agents, row)[0]!.id, { status: "done", result: "Looks fine." });
    await tick();
    setValue(b.store, row, s.tracker.properties.status, pv("status", review));
    await tick();
    const runsBefore = taskRuns(b.agents, row).length;
    const c = open(s.persistence, "t3");
    c.store.setText(row, "Review the contract, third pass");
    await tick();
    expect(taskRuns(c.agents, row)).toHaveLength(runsBefore);
    expect(c.errors).toEqual([]);
  });
});

describe("assignTask: ungültige Zuständige", () => {
  it("lehnt typisiert ab und ändert nichts: kein Lauf, Zeile unverändert", async () => {
    const s = setup();
    const a = s.agents.createAgent({ name: "Writer" });
    const q = s.agents.createSquad({ name: "Gone", leaderID: a.id, memberIDs: [] });
    s.agents.deleteSquad(q.id);
    const row = task(s, "Something to do");
    await tick();
    const before = snapshot(s.store, row);
    const cases: [string, string][] = [
      ["me", "invalid-assignee"],
      ["", "invalid-assignee"],
      ["agent:", "invalid-assignee"],
      ["squad:", "invalid-assignee"],
      ["agent: " + a.id, "invalid-assignee"],
      ["robot:" + a.id, "invalid-assignee"],
      [a.id, "invalid-assignee"],
      [agentPerson("NOPE"), "unknown-agent"],
      [squadPerson("NOPE"), "unknown-squad"],
      [squadPerson(q.id), "unknown-squad"],
    ];
    for (const [value, reason] of cases) {
      for (const source of [{ kind: "field" }, { kind: "comment" }, { kind: "workflow", statusID: "x", firstSeen: true }] as TaskAssignmentSource[]) {
        const r = assignTask(s.store, s.agents, cmd(row, value, source));
        expect(r, `${JSON.stringify(value)} via ${source.kind}`).toMatchObject({ status: "rejected", reason });
        if (r.status === "rejected") expect(r.message).toBeTruthy();
      }
    }
    expect(s.agents.runs()).toEqual([]);
    expect(snapshot(s.store, row)).toBe(before);
    expect(resolveAssignee(s.agents, agentPerson(MAIN_AGENT_ID))).toEqual({ to: { agentID: MAIN_AGENT_ID } });
  });

  it("Agent nach dem Eintragen gelöscht: Lauf gibt es keinen, Status bleibt, Fehler einmal gemeldet; „me“ allein meldet nichts", async () => {
    const s = setup();
    const a = s.agents.createAgent({ name: "Temp" });
    const row = task(s, "For a removed agent");
    s.agents.deleteAgent(a.id);
    setValue(s.store, row, s.tracker.properties.assignee, pv("person", ["me", agentPerson(a.id)]));
    await tick();
    expect(taskRuns(s.agents, row)).toEqual([]);
    expect(statusOf(s.store, s.tracker, row)).toBe("Not started");
    expect(s.errors).toHaveLength(1);
    expect(String(s.errors[0])).toContain("no longer exists");

    const mine = task(s, "Only for me");
    setValue(s.store, mine, s.tracker.properties.assignee, pv("person", ["me"]));
    await tick();
    expect(taskRuns(s.agents, mine)).toEqual([]);
    expect(s.errors).toHaveLength(1);
  });

  it("Workflow-Schritt mit gelöschtem Zuständigen: kein Lauf, Fehler gemeldet, Aufgabe bleibt im Status", async () => {
    const s = setup();
    const r = s.agents.createAgent({ name: "Reviewer" });
    const review = opt(s.store, s.tracker, "In review");
    saveWorkflow(s.store, s.tracker.databaseID, [{ statusID: review, handler: agentPerson(r.id) }]);
    s.agents.deleteAgent(r.id);
    const row = task(s, "Review without reviewer");
    await tick();
    setValue(s.store, row, s.tracker.properties.status, pv("status", review));
    await tick();
    expect(taskRuns(s.agents, row)).toEqual([]);
    expect(statusOf(s.store, s.tracker, row)).toBe("In review");
    expect(s.errors.length).toBeGreaterThanOrEqual(1);
  });

  it("keine Aufgabe, ohne Titel, abgeschlossen: abgelehnt mit Grund", () => {
    const s = setup();
    const value = agentPerson(MAIN_AGENT_ID);
    expect(assignTask(s.store, s.agents, cmd("missing", value))).toMatchObject({ status: "rejected", reason: "not-a-task" });
    const plain = createDatabase(s.store, { parent: "w" });
    addProperty(s.store, plain.databaseID, "Owner", "person");
    const other = addRow(s.store, plain.databaseID)!;
    s.store.setText(other, "Not a task");
    expect(assignTask(s.store, s.agents, cmd(other, value))).toMatchObject({ status: "rejected", reason: "not-a-task" });
    const blank = addRow(s.store, s.tracker.databaseID)!;
    expect(assignTask(s.store, s.agents, cmd(blank, value))).toMatchObject({ status: "rejected", reason: "untitled" });
    expect(assignTask(s.store, s.agents, cmd(blank, value, { kind: "comment" })).status).toBe("assigned");
    const closed = task(s, "Shipped");
    setValue(s.store, closed, s.tracker.properties.status, pv("status", opt(s.store, s.tracker, "Completed")));
    expect(assignTask(s.store, s.agents, cmd(closed, value))).toMatchObject({ status: "rejected", reason: "task-closed" });
    const trashed = task(s, "Thrown away");
    s.store.transact("Trash", (tx) => tx.update(trashed, (b) => { b.trashedAt = s.store.now(); }), { undoable: false });
    expect(assignTask(s.store, s.agents, cmd(trashed, value))).toMatchObject({ status: "rejected", reason: "not-a-task" });
  });
});
