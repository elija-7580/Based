// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zuweisen und zurücknehmen beendet genau die gemeinten Läufe, nie die Arbeit eines anderen.
import { AgentStore, delegateTask, unassignTask as unassignRow, undoAssign, type RunPatch } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { StoreClient } from "../worker/client.js";
import { assignSteps, assignTaskTo, unassignTask } from "./unassign.js";

const cancel = vi.hoisted(() => vi.fn());
vi.mock("../tasks/runtime.js", () => ({ tasksRuntime: () => ({ agents: { cancel } }) }));

const told = vi.fn();
beforeEach(() => { cancel.mockClear(); told.mockClear(); vi.stubGlobal("window", { dispatchEvent: told }); });
afterEach(() => vi.unstubAllGlobals());

type Query = { op: string; id: string; rowID: string; patch: RunPatch; to: { agentID: string }; back: object };
function open(before: (q: Query) => void = () => {}) {
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() });
  const agents = new AgentStore(store);
  const client = {
    getState: () => ({}), // gleich nach dem Start: das Fenster kennt noch keine Läufe
    agents: async (q: Query) => {
      before(q);
      switch (q.op) {
        case "run": return agents.run(q.id);
        case "runs": return agents.runs();
        case "updateRun": return agents.updateRun(q.id, q.patch);
        case "delegate": return delegateTask(store, agents, { to: q.to, text: "", rowID: q.rowID });
        case "unassignTask": return unassignRow(store, q.rowID);
        case "undoAssign": return undoAssign(store, q.rowID, q.back);
        default: throw new Error(q.op);
      }
    },
  } as unknown as StoreClient;
  const agent = (name: string) => ({ agentID: agents.createAgent({ name }).id });
  const ann = agent("Ann");
  const made = delegateTask(store, agents, { to: ann, text: "Write report" });
  if (made.status !== "assigned") throw new Error(made.status);
  return { client, agents, agent, ann, rowID: made.rowID, first: made.run.id, status: (id: string) => agents.run(id)!.data.status };
}

it("⌘Z nach ⇧⌘Z bricht einen Lauf nicht ab, den es beim Wiederholen schon gab", async () => {
  const t = open();
  const ben = t.agent("Ben");
  const done = await assignTaskTo(t.client, t.rowID, ben);
  const steps = assignSteps(t.client, done, ben);
  await steps.undo();
  expect(t.status(done.run.id)).toBe("cancelled");
  // Unabhängig davon arbeitet Ben inzwischen wieder daran
  await assignTaskTo(t.client, t.rowID, ben);
  t.agents.updateRun(done.run.id, { retry: true, status: "queued" });
  await steps.redo();
  await steps.undo();
  expect(t.status(done.run.id)).toBe("queued");
});

it("Unassign beendet offene Läufe auch, wenn das Fenster noch keine kennt; einer scheitert, der nächste endet trotzdem", async () => {
  let broken = "";
  const t = open((q) => { if (q.op === "updateRun" && q.id === broken) throw new Error("offline"); });
  const second = await assignTaskTo(t.client, t.rowID, t.agent("Ben"));
  broken = t.agents.runs().find((r) => r.data.taskRowID === t.rowID)!.id;
  const other = broken === t.first ? second.run.id : t.first;
  told.mockClear();
  await expect(unassignTask(t.client, t.rowID)).rejects.toThrow("offline");
  expect(t.status(other)).toBe("cancelled");
  // Die Zeile hat sich geändert, also erfahren es die Listen
  expect(told).toHaveBeenCalledTimes(1);
});

it("ein Lauf, der gerade fertig wurde, behält sein Ergebnis", async () => {
  const t = open((q) => { if (q.op === "updateRun") t.agents.updateRun(t.first, { status: "done", result: "Report" }); });
  await unassignTask(t.client, t.rowID);
  expect(t.agents.run(t.first)!.data).toMatchObject({ status: "done", result: "Report" });
});
