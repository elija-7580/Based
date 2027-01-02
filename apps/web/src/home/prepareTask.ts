// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// „Prepare it“ in der Checkliste (FirstDaysList.tsx): Based schreibt einen ersten Entwurf in die geplante Aufgabe. An der
// Aufgabe selbst ändert sich nichts, auch niemand wird zuständig (packages/brain/src/agents/prepareTask.ts). Eigene Datei,
// weil sie Agenten-Code mitzieht: Sie lädt erst mit dem Klick, und die Beta lädt sie nie (BSD-595).
import type { AssignTaskResult, Rec, RunData } from "@based/brain";
import { isRunFinished } from "@based/brain/home";
import { offerUndo } from "../shell/pageUndo.js";
import { tasksRuntime } from "../tasks/runtime.js";
import type { StoreClient } from "../worker/client.js";

export async function prepareTask(client: StoreClient, rowID: string): Promise<void> {
  let run = await begin(client, rowID);
  if (!run) return;
  offerUndo("Preparing the task", () => stop(client, run), { redo: async () => { run = await begin(client, rowID); } });
}

/** Kennung des neuen Laufs. Keine, wenn an der Aufgabe schon jemand arbeitet: Den zeigt dann der Schritt selbst. */
async function begin(client: StoreClient, rowID: string): Promise<string | undefined> {
  const result = await client.agents<AssignTaskResult | undefined>({ op: "prepareTask", rowID });
  // Ein älteres Based-Fenster führt den Store und kennt den Auftrag nicht.
  if (!result) throw new Error("Couldn’t start the draft. Close other Based windows and reload.");
  if (result.status === "rejected") throw new Error(result.message);
  return result.status === "assigned" ? result.run.id : undefined;
}

/** Ein fertiger Entwurf bleibt: Zurückgenommen wird nur, was noch läuft. */
async function stop(client: StoreClient, id: string | undefined): Promise<void> {
  const run = id === undefined ? undefined : await client.agents<Rec<RunData> | undefined>({ op: "run", id });
  if (run && !isRunFinished(run.data.status)) await tasksRuntime(client).stopRun(run.id);
}
