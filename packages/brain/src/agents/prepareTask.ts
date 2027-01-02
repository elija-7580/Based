// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// „Prepare it“ der Checkliste (#624): Der Main Agent schreibt einen ersten Entwurf in die Aufgabe. Ein eigener Auftrag,
// kein Zuweisen: Assignee, Reviewer, Status und Ergebnisfeld bleiben, wie sie sind, und aus der Zeile kann deshalb auch
// kein anderes Gerät und kein Server einen regulären Auftrag ableiten.
import { agentPerson, isTrashed, type WorkspaceStore } from "@based/core";
import { dueState, type DueState } from "../home/due.js";
import { fixed } from "./brief.js";
import { isPreparation, MAIN_AGENT_ID } from "./records.js";
import type { AgentStore } from "./store.js";
import { assignTask, type AssignTaskResult } from "./taskAssignment.js";
import { taskOutputID, taskRowBrief } from "./taskRows.js";

const PREPARE = fixed`Only prepare this task, do not carry it out. Collect what this workspace already says about it, list the open questions, say plainly what you could not find, and write a short first draft the person can finish. Do not contact anyone and do not mark the task as done. Answer with the draft: Based adds your answer to the task.`;

/** Einen Entwurf anfordern. `duplicate`: An der Aufgabe arbeitet schon jemand; dann entsteht kein zweiter Lauf. */
export function prepareTask(store: WorkspaceStore, agents: AgentStore, rowID: string): AssignTaskResult {
  return assignTask(store, agents, {
    type: "assignTask", rowID, assignee: agentPerson(MAIN_AGENT_ID), source: { kind: "prepare" },
    brief: ({ row, db }) => taskRowBrief(store, row, db, PREPARE),
  });
}

/** Steht ein vorbereiteter Entwurf wirklich in der Aufgabe? Ein fertiger Lauf allein genügt nicht. */
export function taskDraft(store: WorkspaceStore, agents: AgentStore, rowID: string): boolean {
  return agents.runs().some((run) => {
    if (run.data.taskRowID !== rowID || run.data.status !== "done" || !isPreparation(run.data)) return false;
    const block = taskOutputID(store, run);
    return store.blocks.get(block)?.parent === "b:" + rowID && !isTrashed(store, block);
  });
}

/** `dueState` samt `draft`. */
export function taskState(store: WorkspaceStore, agents: AgentStore, rowID: string): DueState | null {
  const state = dueState(store, rowID);
  return state && taskDraft(store, agents, rowID) ? { ...state, draft: true } : state;
}
