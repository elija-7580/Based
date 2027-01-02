// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// „Prepare it“ in der Checkliste (FirstDaysList.tsx): die geplante Aufgabe dem Main Agent geben. Eigene Datei, weil sie
// Agenten-Code mitzieht. Sie lädt erst mit dem Klick; die Liste selbst steht auch in der Beta, die ihn nie lädt (BSD-595).
import { agentName, MAIN_AGENT_ID, type AgentSnapshot } from "@based/brain";
import { assignWithUndo } from "../team/unassign.js";
import type { StoreClient } from "../worker/client.js";

/** Was der Main Agent zur Aufgabe dazu gesagt bekommt. */
const PREPARE = "Only prepare this task, do not carry it out. Collect what this workspace already says about it, list the open questions, say plainly what you could not find, and write a short first draft the person can finish. Do not contact anyone and do not mark the task as done.";

export function prepareTask(client: StoreClient, taskID: string, agents: NonNullable<AgentSnapshot["agents"]>): ReturnType<typeof assignWithUndo> {
  return assignWithUndo(client, taskID, { agentID: MAIN_AGENT_ID }, agentName(MAIN_AGENT_ID, agents), PREPARE);
}
