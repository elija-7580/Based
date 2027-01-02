// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// „Prepare it“ in der Checkliste (FirstDaysList.tsx): die geplante Aufgabe dem Main Agent geben. Eigene Datei, weil sie
// Agenten-Code mitzieht. Sie lädt erst mit dem Klick; die Liste selbst steht auch in der Beta, die ihn nie lädt (BSD-595).
import { agentName, isRunFinished, MAIN_AGENT_ID, type AgentSnapshot } from "@based/brain";
import { agentPerson } from "@based/core";
import { offerUndo } from "../shell/pageUndo.js";
import { assignSteps, assignTaskTo, type Assigned } from "../team/unassign.js";
import type { StoreClient } from "../worker/client.js";

/** Was der Main Agent zur Aufgabe dazu gesagt bekommt. */
const PREPARE = "Only prepare this task, do not carry it out. Collect what this workspace already says about it, list the open questions, say plainly what you could not find, and write a short first draft the person can finish. Do not contact anyone and do not mark the task as done.";

const MAIN = { agentID: MAIN_AGENT_ID };

/** `onRun` erfährt die Kennung des gestarteten Laufs, auch nach ⇧⌘Z: nur ihn darf die Liste werten und wiederholen. */
export async function prepareTask(client: StoreClient, taskID: string, agents: NonNullable<AgentSnapshot["agents"]>, onRun: (runID: string) => void): Promise<void> {
  const first = await start(client, taskID);
  onRun(first.run.id);
  const { undo, redo } = assignSteps(client, first, MAIN, PREPARE);
  offerUndo(`Assigned to ${agentName(MAIN_AGENT_ID, agents)}`, undo, { redo: async () => {
    const again = await redo();
    if (again.status === "assigned") onRun(again.run.id);
  } });
}

/** Einen neuen Lauf beginnen. War der Main Agent schon zuständig, gälte noch einmal zuweisen als doppelt und täte nichts. */
async function start(client: StoreClient, taskID: string): Promise<Assigned> {
  const first = await assignTaskTo(client, taskID, MAIN, PREPARE);
  if (first.status === "assigned") return first;
  if (!isRunFinished(first.run.data.status)) throw new Error("Based is already working on this task. Try again when it is done.");
  // Mit dem anderen Auftrag ist er fertig: kurz herausnehmen und neu zuweisen. Undo lässt ihn dann zuständig.
  await client.agents({ op: "undoAssign", rowID: taskID, back: { person: agentPerson(MAIN_AGENT_ID) } });
  const again = await assignTaskTo(client, taskID, MAIN, PREPARE);
  if (again.status === "duplicate") throw new Error("Couldn’t start the draft. Open the task and assign it there.");
  return { ...again, back: again.back?.status ? { status: again.back.status } : {} };
}
