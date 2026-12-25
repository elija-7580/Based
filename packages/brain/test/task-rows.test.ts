// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Agenten als Zuständige einer Aufgabe (Elija 11.12.2026): Zeile im Aufgaben-Tracker → Lauf → Ergebnis in der Aufgabe.
import { addRow, agentPerson, createDatabase, createTaskTracker, MemoryPersistence, plainText, pv, setValue, squadPerson, valueCase, WorkspaceStore, addProperty, type CreatedTaskTracker } from "@based/core";
import { describe, expect, it } from "vitest";
import { AgentStore, fromMs, MAIN_AGENT_ID, TaskRowAgents, taskResultBlockID } from "../src/index.js";

function setup() {
  let t = fromMs(Date.UTC(2026, 11, 11, 8));
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => (t += 1) });
  const agents = new AgentStore(store);
  const errors: unknown[] = [];
  const link = new TaskRowAgents(store, agents, { remoteDelayMs: () => 0, onError: (e) => errors.push(e) });
  store.observe((c) => link.noteChange(c));
  const tracker = createTaskTracker(store, { parent: "w" });
  return { store, agents, link, tracker, errors };
}

const statusName = (store: WorkspaceStore, c: CreatedTaskTracker, row: string) => {
  const p = store.databases.get(c.databaseID)!.properties.find((x) => x.id === c.properties.status)!;
  const v = valueCase(store.blocks.get(row)!.values?.[p.id]);
  return p.options!.find((o) => o.id === v?.[1])?.name;
};
const taskRuns = (agents: AgentStore, row: string) => agents.runs().filter((r) => r.data.taskRowID === row);
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

describe("Agent als Zuständiger", () => {
  it("Agent eintragen: ein wartender Lauf mit Titel, Eigenschaften und Text; Status „In progress“; weitere Änderungen vergeben nicht noch einmal", async () => {
    const { store, agents, tracker, errors } = setup();
    const a = agents.createAgent({ name: "Researcher", role: "finds sources" });
    const row = addRow(store, tracker.databaseID)!;
    store.setText(row, "Compare three calendar APIs");
    const db = store.databases.get(tracker.databaseID)!;
    setValue(store, row, tracker.properties.priority, pv("select", db.properties.find((p) => p.id === tracker.properties.priority)!.options![1]!.id));
    await tick();
    expect(taskRuns(agents, row)).toEqual([]);
    setValue(store, row, tracker.properties.assignee, pv("person", ["me", agentPerson(a.id)]));
    await tick();
    const runs = taskRuns(agents, row);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.data).toMatchObject({ kind: "subagent", status: "queued", agentID: a.id, assignee: agentPerson(a.id), title: "Compare three calendar APIs" });
    expect(runs[0]!.data.instructions).toContain("Priority: High");
    expect(runs[0]!.data.instructions).toContain(row);
    expect(runs[0]!.data.system).toContain("Researcher");
    expect(statusName(store, tracker, row)).toBe("In progress");
    store.setText(row, "Compare four calendar APIs");
    await tick();
    expect(taskRuns(agents, row)).toHaveLength(1);
    expect(errors).toEqual([]);
  });

  it("fertiger Lauf: Ergebnis steht einmal unten in der Aufgabe, Status „In review“; ein gescheiterter Lauf lässt den Status", async () => {
    const { store, agents, link, tracker } = setup();
    const row = addRow(store, tracker.databaseID)!;
    store.setText(row, "Draft the launch post");
    setValue(store, row, tracker.properties.assignee, pv("person", [agentPerson(MAIN_AGENT_ID)]));
    await tick();
    const run = taskRuns(agents, row)[0]!;
    agents.updateRun(run.id, { status: "running" });
    await tick();
    expect(store.blocks.has(taskResultBlockID(run.id))).toBe(false);
    agents.updateRun(run.id, { status: "done", result: "Here is the draft.\n\n- point one\n- point two" });
    await tick();
    const texts = store.children("b:" + row).map((id) => plainText(store.blocks.get(id)!.text));
    expect(texts[0]).toBe("Result from Main agent");
    expect(texts).toContain("Here is the draft.");
    expect(store.blocks.get(taskResultBlockID(run.id))!.parent).toBe("b:" + row);
    expect(statusName(store, tracker, row)).toBe("In review");
    const n = store.children("b:" + row).length;
    expect(link.report(run.id)).toBe(false);
    expect(store.children("b:" + row)).toHaveLength(n);

    const other = addRow(store, tracker.databaseID)!;
    store.setText(other, "Book a venue");
    setValue(store, other, tracker.properties.assignee, pv("person", [agentPerson(MAIN_AGENT_ID)]));
    await tick();
    agents.updateRun(taskRuns(agents, other)[0]!.id, { status: "failed", result: "No model set up." });
    await tick();
    expect(plainText(store.blocks.get(store.children("b:" + other)[0]!)!.text)).toBe("Main agent could not finish");
    // niemand arbeitet mehr daran: zurück auf den ersten offenen Status, und daraus entsteht kein neuer Lauf
    expect(statusName(store, tracker, other)).toBe("Not started");
    expect(taskRuns(agents, other)).toHaveLength(1);
  });

  it("Squad: Lauf der Leitung; abgeschlossene Aufgaben, Zeilen ohne Titel, gelöschte Agenten und andere Datenbanken lösen nichts aus", async () => {
    const { store, agents, link, tracker, errors } = setup();
    const a = agents.createAgent({ name: "Writer" });
    const squad = agents.createSquad({ name: "Launch", leaderID: a.id, memberIDs: [MAIN_AGENT_ID] });
    const row = addRow(store, tracker.databaseID)!;
    setValue(store, row, tracker.properties.assignee, pv("person", [squadPerson(squad.id)]));
    await tick();
    expect(taskRuns(agents, row)).toEqual([]);
    store.setText(row, "Plan the launch week");
    await tick();
    expect(taskRuns(agents, row)[0]!.data).toMatchObject({ agentID: a.id, squadID: squad.id, assignee: squadPerson(squad.id) });

    const done = addRow(store, tracker.databaseID)!;
    store.setText(done, "Already shipped");
    const status = store.databases.get(tracker.databaseID)!.properties.find((p) => p.id === tracker.properties.status)!;
    setValue(store, done, status.id, pv("status", status.options!.find((o) => o.name === "Completed")!.id));
    setValue(store, done, tracker.properties.assignee, pv("person", [agentPerson(a.id)]));
    await tick();
    expect(taskRuns(agents, done)).toEqual([]);

    const gone = addRow(store, tracker.databaseID)!;
    store.setText(gone, "For nobody");
    setValue(store, gone, tracker.properties.assignee, pv("person", [agentPerson("NOPE")]));
    await tick();
    expect(taskRuns(agents, gone)).toEqual([]);
    expect(errors).toHaveLength(1);
    expect(statusName(store, tracker, gone)).toBe("Not started");

    // Änderung aus einer Ansicht der App (kommt mit Stempeln an, Herkunft „import“): gemeldet über noteEdited
    const viaApp = addRow(store, tracker.databaseID)!;
    await tick();
    store.transact("Edit", (tx) => tx.update(viaApp, (b) => { b.text = "From the table"; b.values = { ...b.values, [tracker.properties.assignee]: pv("person", [agentPerson(a.id)]) }; }), { undoable: false, keepStamps: true });
    await tick();
    expect(taskRuns(agents, viaApp)).toEqual([]);
    link.noteEdited([viaApp, "missing"]);
    await tick();
    expect(taskRuns(agents, viaApp)).toHaveLength(1);

    const plain = createDatabase(store, { parent: "w" });
    const person = addProperty(store, plain.databaseID, "Owner", "person")!;
    const r = addRow(store, plain.databaseID)!;
    store.setText(r, "Not a task");
    setValue(store, r, person, pv("person", [agentPerson(a.id)]));
    await tick();
    expect(taskRuns(agents, r)).toEqual([]);
  });
});

it("recognises a failure written before separate failure IDs and delivers a retry next to it", async () => {
  const { store, agents, link, tracker } = setup();
  const row = addRow(store, tracker.databaseID)!;
  store.setText(row, "Old result");
  setValue(store, row, tracker.properties.assignee, pv("person", [agentPerson(MAIN_AGENT_ID)]));
  await tick();
  const run = agents.runs()[0]!;
  agents.updateRun(run.id, { status: "done", result: "Old failure" });
  await tick();
  store.setText(taskResultBlockID(run.id), "Main agent could not finish");
  agents.updateRun(run.id, { status: "failed", result: "Old failure" });
  expect(link.report(run.id)).toBe(false);
  agents.retryRun(run.id);
  agents.updateRun(run.id, { status: "done", result: "Recovered" });
  await tick();
  const lines = store.children("b:" + row).map((id) => plainText(store.blocks.get(id)!.text));
  expect(lines).toEqual(["Main agent could not finish", "Old failure", "Result from Main agent", "Recovered"]);
});

it("viele Zeilen in einem Schritt: Agenten, Squads und Läufe werden je Durchgang einmal gelesen, vergeben wird wie einzeln", async () => {
  const { store, agents, link, tracker, errors } = setup();
  const a = agents.createAgent({ name: "Researcher" });
  const rows = Array.from({ length: 60 }, (_, i) => addRow(store, tracker.databaseID, { title: "Task " + i })!);
  await tick();
  store.transact("sync", (tx) => { for (const id of rows.slice(0, 40)) tx.update(id, (b) => { b.values = { ...b.values, [tracker.properties.assignee]: pv("person", [agentPerson(a.id), agentPerson(a.id)]) }; }); });
  await tick();
  expect(agents.runs()).toHaveLength(40);
  // Ein im selben Durchgang entstandener Lauf zählt sofort als vergeben, ein im Durchgang entfernter Agent bekommt nichts mehr.
  const reads: Record<string, number> = {};
  const rootIDs = store.rootIDs.bind(store);
  store.rootIDs = (type) => { reads[type] = (reads[type] ?? 0) + 1; return rootIDs(type); };
  link.noteEdited(rows);
  link.flush();
  expect(agents.runs()).toHaveLength(40);
  expect(reads.agentRun).toBeLessThanOrEqual(2);
  expect(reads.agentProfile).toBeLessThanOrEqual(2);
  expect(errors).toEqual([]);

  const assign = link.assignRow.bind(link);
  let n = 0;
  link.assignRow = (id, lookup) => { if (++n === 11) agents.deleteAgent(a.id); return assign(id, lookup); };
  const late = Array.from({ length: 20 }, (_, i) => addRow(store, tracker.databaseID, { title: "Late " + i, values: { [tracker.properties.assignee]: pv("person", [agentPerson(a.id)]) } })!);
  link.noteEdited([...late, late[0]!]);
  link.flush();
  expect(late.map((id) => taskRuns(agents, id).length)).toEqual([...Array(10).fill(1), ...Array(10).fill(0)]);
});
