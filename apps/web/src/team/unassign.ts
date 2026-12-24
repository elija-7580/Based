// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine Aufgabe zuweisen und die Zuweisung zurücknehmen: derselbe Weg für „Unassign“ auf Home und für ⌘Z nach „Assign“
// in jedem Bereich (24.12.2026).
import { isRunFinished, type DelegateResult } from "@based/brain";
import { offerUndo } from "../shell/pageUndo.js";
import { tasksRuntime } from "../tasks/runtime.js";
import type { StoreClient } from "../worker/client.js";

/** Niemand ist mehr zuständig. Wer es war, arbeitet auch nicht weiter: seine offenen Läufe an der Aufgabe enden. */
export async function unassignTask(client: StoreClient, rowID: string): Promise<void> {
  const removed = await client.agents<string[]>({ op: "unassignTask", rowID });
  for (const r of client.getState().agents?.runs ?? []) {
    if (r.data.taskRowID !== rowID || isRunFinished(r.data.status) || typeof r.data.assignee !== "string" || !removed.includes(r.data.assignee)) continue;
    tasksRuntime(client).agents.cancel(r.id);
    await client.agents({ op: "updateRun", id: r.id, patch: { status: "cancelled", lease: null } });
  }
  window.dispatchEvent(new Event("based:relations-changed"));
}

export type AssignTo = { agentID: string } | { squadID: string };

/** Eine bestehende Aufgabe zuweisen. Wirft, wenn es nicht geht. */
export async function assignTaskTo(client: StoreClient, rowID: string, to: AssignTo): Promise<Exclude<DelegateResult, { status: "rejected" }>> {
  const result = await client.agents<DelegateResult>({ op: "delegate", to, text: "", rowID });
  if (result.status === "rejected") throw new Error(result.message);
  window.dispatchEvent(new Event("based:relations-changed"));
  return result;
}

/**
 * Weg zurück und noch einmal hin für eine Zuweisung: nimmt nur den eben ergänzten Zuständigen und seinen neuen Lauf
 * zurück. Wer schon vorher an der Aufgabe arbeitete, arbeitet weiter.
 */
export function assignSteps(client: StoreClient, first: Exclude<DelegateResult, { status: "rejected" }>, to: AssignTo): { undo: () => Promise<void>; redo: () => Promise<void> } {
  let last = first;
  return {
    undo: async () => {
      await client.agents({ op: "undoAssign", rowID: last.rowID, back: last.back ?? {} });
      const run = client.getState().agents?.runs.find((r) => r.id === last.run.id);
      if (!run || !isRunFinished(run.data.status)) {
        tasksRuntime(client).agents.cancel(last.run.id);
        await client.agents({ op: "updateRun", id: last.run.id, patch: { status: "cancelled", lease: null } });
      }
      window.dispatchEvent(new Event("based:relations-changed"));
    },
    redo: async () => { last = await assignTaskTo(client, last.rowID, to); },
  };
}

/** Wie `assignTaskTo`, mit Hinweis und ⌘Z. */
export async function assignWithUndo(client: StoreClient, rowID: string, to: AssignTo, name: string): Promise<void> {
  const result = await assignTaskTo(client, rowID, to);
  if (result.status === "duplicate") return;
  const { undo, redo } = assignSteps(client, result, to);
  offerUndo(`Assigned to ${name}`, undo, { redo });
}
