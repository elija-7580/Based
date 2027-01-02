// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine Aufgabe zuweisen und die Zuweisung zurücknehmen: derselbe Weg für „Unassign“ auf Home und für ⌘Z nach „Assign“
// in jedem Bereich (24.12.2026).
import { isRunFinished, type DelegateResult, type Rec, type RunData } from "@based/brain";
import { offerUndo } from "../shell/pageUndo.js";
import { tasksRuntime } from "../tasks/runtime.js";
import type { StoreClient } from "../worker/client.js";

const changed = () => window.dispatchEvent(new Event("based:relations-changed"));

/**
 * Offene Läufe beenden. Gefragt wird der Store, nicht der Stand im Fenster: der fehlt nach dem Start oder hinkt nach.
 * Scheitert einer, kommen die übrigen trotzdem dran; der erste Fehler geht danach an den Aufrufer.
 */
async function stopRuns(client: StoreClient, ids: readonly string[]): Promise<void> {
  const errors: unknown[] = [];
  for (const id of ids) {
    try {
      const run = await client.agents<Rec<RunData> | undefined>({ op: "run", id });
      if (!run || isRunFinished(run.data.status)) continue;
      await tasksRuntime(client).stopRun(id);
    } catch (e) { errors.push(e); }
  }
  if (errors.length) throw errors[0];
}

/** Niemand ist mehr zuständig. Wer es war, arbeitet auch nicht weiter: seine offenen Läufe an der Aufgabe enden. */
export async function unassignTask(client: StoreClient, rowID: string): Promise<void> {
  // Vorher gelesen: wer die Aufgabe gleich danach neu bekommt, behält seinen Lauf.
  const open = (await client.agents<Rec<RunData>[]>({ op: "runs" })).filter((r) => r.data.taskRowID === rowID && !isRunFinished(r.data.status));
  const removed = await client.agents<string[]>({ op: "unassignTask", rowID });
  try {
    await stopRuns(client, open.filter((r) => typeof r.data.assignee === "string" && removed.includes(r.data.assignee)).map((r) => r.id));
  } finally { changed(); }
}

export type AssignTo = { agentID: string } | { squadID: string };

/** Eine bestehende Aufgabe zuweisen. `note`: was der Zuständige zusätzlich beachten soll. Wirft, wenn es nicht geht. */
export async function assignTaskTo(client: StoreClient, rowID: string, to: AssignTo, note = ""): Promise<Exclude<DelegateResult, { status: "rejected" }>> {
  const result = await client.agents<DelegateResult>({ op: "delegate", to, text: note, rowID });
  if (result.status === "rejected") throw new Error(result.message);
  changed();
  return result;
}

/**
 * Weg zurück und noch einmal hin für eine Zuweisung: nimmt nur den eben ergänzten Zuständigen und seinen neuen Lauf
 * zurück. Wer schon vorher an der Aufgabe arbeitete, arbeitet weiter. Gab es den Lauf beim Wiederholen schon
 * („duplicate“), gehört er nicht diesem Schritt: ⌘Z nimmt dann nur zurück, was an der Zeile dazukam.
 */
export function assignSteps(client: StoreClient, first: Exclude<DelegateResult, { status: "rejected" }>, to: AssignTo, note = ""): { undo: () => Promise<void>; redo: () => Promise<void> } {
  let last = first;
  return {
    undo: async () => {
      await client.agents({ op: "undoAssign", rowID: last.rowID, back: last.back ?? {} });
      try {
        if (last.status === "assigned") await stopRuns(client, [last.run.id]);
      } finally { changed(); }
    },
    redo: async () => { last = await assignTaskTo(client, last.rowID, to, note); },
  };
}

/** Wie `assignTaskTo`, mit Hinweis und ⌘Z. */
export async function assignWithUndo(client: StoreClient, rowID: string, to: AssignTo, name: string, note = ""): Promise<void> {
  const result = await assignTaskTo(client, rowID, to, note);
  if (result.status === "duplicate") return;
  const { undo, redo } = assignSteps(client, result, to, note);
  offerUndo(`Assigned to ${name}`, undo, { redo });
}
