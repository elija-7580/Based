// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Workflows für Aufgaben (Elija 11.12.2026, Multica-Abgleich): Status mit Zuständigem → Lauf → nächster Status.
import { addRow, agentPerson, createTaskTracker, MemoryPersistence, pv, setValue, valueCase, WorkspaceStore, type CreatedTaskTracker } from "@based/core";
import { describe, expect, it } from "vitest";
import { AgentStore, fromMs, readWorkflow, saveWorkflow, TaskRowAgents } from "../src/index.js";

function setup() {
  let t = fromMs(Date.UTC(2026, 11, 11, 8));
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => (t += 1) });
  const agents = new AgentStore(store);
  const link = new TaskRowAgents(store, agents, { remoteDelayMs: () => 0 });
  store.observe((c) => link.noteChange(c));
  const tracker = createTaskTracker(store, { parent: "w" });
  return { store, agents, tracker };
}
const tick = () => new Promise<void>((r) => setTimeout(r, 0));
const opt = (store: WorkspaceStore, c: CreatedTaskTracker, name: string) => store.databases.get(c.databaseID)!.properties.find((p) => p.id === c.properties.status)!.options!.find((o) => o.name === name)!.id;
const statusOf = (store: WorkspaceStore, c: CreatedTaskTracker, row: string) => {
  const id = valueCase(store.blocks.get(row)!.values?.[c.properties.status])?.[1];
  return store.databases.get(c.databaseID)!.properties.find((p) => p.id === c.properties.status)!.options!.find((o) => o.id === id)?.name;
};

describe("Workflows", () => {
  it("speichern: unbekannte Status und Zuständige fallen weg, je Status ein Schritt", () => {
    const { store, tracker, agents } = setup();
    const r = agents.createAgent({ name: "Reviewer" });
    const review = opt(store, tracker, "In review"), done = opt(store, tracker, "Completed");
    saveWorkflow(store, tracker.databaseID, [
      { statusID: review, handler: agentPerson(r.id), instructions: " Check facts. ", nextStatusID: done },
      { statusID: review, handler: agentPerson(r.id) },
      { statusID: "nope", handler: agentPerson(r.id) },
      { statusID: done, handler: "me" },
    ]);
    expect(readWorkflow(store, store.databases.get(tracker.databaseID)!)?.steps).toEqual([{ statusID: review, handler: agentPerson(r.id), instructions: "Check facts.", nextStatusID: done }]);
    saveWorkflow(store, tracker.databaseID, []);
    expect(readWorkflow(store, store.databases.get(tracker.databaseID)!)).toBeUndefined();
  });

  it("Aufgabe kommt in den Status: der Zuständige bekommt einen Lauf; fertig → nächster Status; Bearbeiten startet nichts neu", async () => {
    const { store, agents, tracker } = setup();
    const r = agents.createAgent({ name: "Reviewer" });
    const review = opt(store, tracker, "In review"), done = opt(store, tracker, "Completed");
    saveWorkflow(store, tracker.databaseID, [{ statusID: review, handler: agentPerson(r.id), instructions: "Check every number.", nextStatusID: done }]);
    const row = addRow(store, tracker.databaseID)!;
    store.setText(row, "Write the quarterly report");
    await tick();
    expect(agents.runs()).toEqual([]);
    setValue(store, row, tracker.properties.status, pv("status", review));
    await tick();
    const runs = agents.runs().filter((x) => x.data.taskRowID === row);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.data).toMatchObject({ agentID: r.id, assignee: `workflow:${review}:${agentPerson(r.id)}` });
    expect(runs[0]!.data.instructions).toContain("Check every number.");
    expect(runs[0]!.data.instructions).toContain('moves the task to "Completed"');
    store.setText(row, "Write the Q4 report");
    await tick();
    expect(agents.runs().filter((x) => x.data.taskRowID === row)).toHaveLength(1);
    agents.updateRun(runs[0]!.id, { status: "done", result: "All numbers check out." });
    await tick();
    expect(statusOf(store, tracker, row)).toBe("Completed");
  });
});
