// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// „Prepare it“ der Checkliste (#624): ein eigener Auftrag an den Main Agent, der die Aufgabe nicht verändert.
import { addProperty, addRow, agentPerson, createTaskTracker, MemoryPersistence, plainText, pv, setValue, valueCase, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import { AgentStore, fixed, fromMs, isRunFinished, MAIN_AGENT_ID, TaskRowAgents, taskActivity, taskResultBlockID } from "../src/index.js";
import { assignTask } from "../src/agents/taskAssignment.js";
import { prepareTask, taskDraft } from "../src/agents/prepareTask.js";

const MAIN = agentPerson(MAIN_AGENT_ID);

function setup() {
  let t = fromMs(Date.UTC(2027, 0, 2, 8));
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => (t += 1) });
  const agents = new AgentStore(store);
  const link = new TaskRowAgents(store, agents, { remoteDelayMs: () => 0, onError: (e) => { throw e; } });
  store.observe((c) => link.noteChange(c));
  const tracker = createTaskTracker(store, { parent: "w" });
  const row = addRow(store, tracker.databaseID)!;
  store.setText(row, "Write the offer");
  const runs = () => agents.runs().filter((r) => r.data.taskRowID === row);
  const values = () => JSON.stringify(store.blocks.get(row)!.values ?? {});
  const texts = () => store.children("b:" + row).map((id) => plainText(store.blocks.get(id)?.text));
  /** Der Lauf endet und die Zeile bekommt ihr Ergebnis, wie am ausführenden Gerät. */
  const end = async (id: string, status: "done" | "failed", result: string) => {
    agents.updateRun(id, { status, result });
    link.report(id);
    await new Promise((r) => setTimeout(r, 0));
  };
  return { store, agents, link, tracker, row, runs, values, texts, end };
}
type S = ReturnType<typeof setup>;

function start(s: S) {
  const r = prepareTask(s.store, s.agents, s.row);
  if (r.status !== "assigned") throw new Error(r.status);
  return r.run;
}

describe("prepareTask: kein Feld der Aufgabe ändert sich", () => {
  it("legt einen wartenden Lauf mit dem Vorbereitungstext an und lässt die Zeile, wie sie ist", async () => {
    const s = setup(), before = s.values();
    const run = start(s);
    expect(run.data).toMatchObject({ status: "queued", agentID: MAIN_AGENT_ID, taskRowID: s.row });
    expect(run.data.instructions).toContain("Only prepare this task, do not carry it out.");
    expect(run.data.instructions).not.toContain("Do the work");
    await new Promise((r) => setTimeout(r, 0));
    expect(s.values()).toBe(before);
    expect(s.runs()).toHaveLength(1);
  });

  it("Main Agent in Assignee und Reviewer: beide Felder bleiben, auch wenn ein fertiger Auftrag da ist", async () => {
    const s = setup();
    const reviewer = addProperty(s.store, s.tracker.databaseID, "Reviewer", "person");
    setValue(s.store, s.row, reviewer!, pv("person", [MAIN]));
    setValue(s.store, s.row, s.tracker.properties.assignee, pv("person", [MAIN]));
    await new Promise((r) => setTimeout(r, 0));
    await s.end(s.runs()[0]!.id, "done", "Finished work.");
    const before = s.values();
    start(s);
    await new Promise((r) => setTimeout(r, 0));
    expect(s.values()).toBe(before);
  });

  it("der fertige Entwurf steht in der Aufgabe, Status und Ergebnisfeld bleiben unberührt", async () => {
    const s = setup(), before = s.values();
    const run = start(s);
    expect(taskDraft(s.store, s.agents, s.row)).toBe(false);
    await s.end(run.id, "done", "Draft: three open questions.");
    expect(s.texts()).toContain("Draft: three open questions.");
    expect(s.values()).toBe(before);
    expect(taskDraft(s.store, s.agents, s.row)).toBe(true);
  });

  it("scheitert die Vorbereitung, bleibt der Status", async () => {
    const s = setup(), before = s.values();
    await s.end(start(s).id, "failed", "No model.");
    expect(s.values()).toBe(before);
    expect(taskDraft(s.store, s.agents, s.row)).toBe(false);
  });
});

describe("prepareTask: höchstens ein Auftrag je Aufgabe", () => {
  it("läuft schon ein anderer Agent oder ein regulärer Auftrag, entsteht kein zweiter", () => {
    const s = setup();
    const ada = s.agents.createAgent({ name: "Ada" });
    const other = assignTask(s.store, s.agents, { type: "assignTask", rowID: s.row, assignee: agentPerson(ada.id), source: { kind: "field" }, brief: () => fixed`Do it.` });
    if (other.status !== "assigned") throw new Error(other.status);
    expect(prepareTask(s.store, s.agents, s.row)).toMatchObject({ status: "duplicate", run: { id: other.run.id } });
    expect(s.runs()).toHaveLength(1);
  });

  it("zweimal gedrückt ergibt eine Vorbereitung", () => {
    const s = setup(), first = start(s);
    expect(prepareTask(s.store, s.agents, s.row)).toMatchObject({ status: "duplicate", run: { id: first.id } });
    expect(s.runs()).toHaveLength(1);
  });

  it("auf zwei Geräten zugleich entsteht derselbe Lauf", () => {
    const a = setup(), b = new WorkspaceStore({ node: "u", persistence: new MemoryPersistence() });
    b.applyRemote([...a.store.allRecords()]);
    const one = start(a), two = prepareTask(b, new AgentStore(b), a.row);
    expect(two).toMatchObject({ status: "assigned", run: { id: one.id } });
  });

  it("nach dem Abbrechen beginnt eine neue Vorbereitung, nie der reguläre Auftrag", () => {
    const s = setup();
    const regular = assignTask(s.store, s.agents, { type: "assignTask", rowID: s.row, assignee: MAIN, source: { kind: "field" }, brief: () => fixed`Do the work.` });
    if (regular.status !== "assigned") throw new Error(regular.status);
    s.agents.stopRun(regular.run.id);
    const first = start(s);
    s.agents.stopRun(first.id);
    const second = start(s);
    expect(new Set([regular.run.id, first.id, second.id]).size).toBe(3);
    expect(second.data.instructions).toContain("Only prepare this task");
    expect(s.agents.run(regular.run.id)?.data.status).toBe("cancelled");
  });

  it("Vorbereiten, abbrechen, erneut vorbereiten: der zweite Entwurf kommt an", async () => {
    const s = setup();
    s.agents.stopRun(start(s).id);
    const again = start(s);
    await s.end(again.id, "done", "Second draft.");
    expect(s.texts()).toContain("Second draft.");
    expect(s.store.blocks.has(taskResultBlockID(again.id))).toBe(true);
    expect(taskDraft(s.store, s.agents, s.row)).toBe(true);
  });
});

describe("prepareTask: neben dem regulären Auftrag", () => {
  it("eine offene Vorbereitung hält den fertigen regulären Auftrag nicht in Arbeit", async () => {
    const s = setup();
    start(s);
    setValue(s.store, s.row, s.tracker.properties.assignee, pv("person", [MAIN]));
    await new Promise((r) => setTimeout(r, 0));
    const regular = s.runs().find((r) => r.data.assignee === MAIN)!;
    await s.end(regular.id, "done", "All done.");
    const status = s.store.databases.get(s.tracker.databaseID)!.properties.find((p) => p.id === s.tracker.properties.status)!;
    const review = status.options!.find((o) => o.name === "In review")!;
    expect(valueCase(s.store.blocks.get(s.row)!.values![status.id])?.[1]).toBe(review.id);
    expect(s.runs().filter((r) => !isRunFinished(r.data.status))).toHaveLength(1);
  });

  it("der Verlauf der Aufgabe nennt den Agenten beim Namen", () => {
    const s = setup();
    start(s);
    expect(JSON.stringify(taskActivity(s.agents, s.row))).not.toContain("prepare:");
  });

  it("keine Aufgabe, ohne Titel oder abgeschlossen: abgelehnt, nichts entsteht", () => {
    const s = setup();
    s.store.setText(s.row, "");
    expect(prepareTask(s.store, s.agents, s.row)).toMatchObject({ status: "rejected", reason: "untitled" });
    expect(prepareTask(s.store, s.agents, "nope")).toMatchObject({ status: "rejected" });
    expect(s.agents.runs()).toEqual([]);
  });
});
