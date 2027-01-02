// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Coding an einer Aufgabe (28.12.2026): Eine Sitzung im Bereich Coding arbeitet an einer Zeile des Trackers. An der
// Aufgabe steht dafür ein externer Lauf (`external`, `taskRowID`, `coding`). Seinen Stand führt der Server der Sitzung,
// wenn er diesen Workspace kennt (apps/server/src/coding-work.ts), sonst die offene App (apps/web/src/coding/work.ts):
// beide rechnen mit `followCodingRun`. Das Ergebnis reicht der Mensch ein (`handInCodingRun`); in die Aufgabe trägt es
// derselbe Weg wie bei jedem Lauf (taskRows.ts).
import { briefText, constant, fixed, idText, said, trimmed, type Brief } from "./brief.js";
import { plainText, valueCase, type WorkspaceStore } from "@based/core";
import { resolveProjectLinks } from "../domain/projects.js";
import type { CodingSessionState } from "../acp/sessions.js";
import { isRunFinished, MAIN_AGENT_ID, toMs, type Rec, type RunCoding, type RunData, type RunStatus } from "./records.js";
import { assignmentTitle } from "./squads.js";
import type { AgentStore } from "./store.js";
import { startTaskRow, taskClosed, taskRowBrief, taskRowDatabase } from "./taskRows.js";

const CLOSING = "Work in the folder this session was opened in. Based already tracks this session at the task, so don't register a run for it. When you are finished, answer with a short summary of what you changed and how you checked it: the user hands it in as the result of the task.";
/** In einem anderen Programm läuft der Agent mit den Einstellungen des Nutzers: Ist er mit Based verbunden, meldet er sein Ergebnis selbst. */
const closingElsewhere = (runID: string) => fixed`Work in the folder this session was opened in. Based already tracks this session at the task as run ${idText(runID)}, so don't register another one. When you are finished, sum up in a few sentences what you changed and how you checked it. If you have the Based tools, call update_run with that id, status done and the summary as the result. Otherwise answer with the summary.`;
export const CODING_ENDED = "The session ended without a result.";

export interface CodingTaskRun { id: string; status: RunStatus; who: string; startedAtMs: number; coding: RunCoding; result?: string }
export interface CodingTask {
  title: string;
  closed: boolean;
  /** Projekt der Aufgabe (über ihre Option „Project“) und sein Ordner mit dem Code. */
  project?: { id: string; name: string; folder?: string };
  /** Sitzungen an dieser Aufgabe, die neueste zuerst. */
  runs: CodingTaskRun[];
}

/** Was „Start coding“ über eine Aufgabe wissen muss; `undefined`: keine Zeile eines Trackers. */
export function codingTask(agents: AgentStore, rowID: string): CodingTask | undefined {
  const store = agents.store, row = store.blocks.get(rowID), db = taskRowDatabase(store, row);
  if (!row || !db) return undefined;
  const id = projectOfRow(store, rowID), p = id ? agents.projects().find((x) => x.id === id) : undefined;
  const runs = agents.runs().filter((r) => r.data.taskRowID === rowID && r.data.external === true && r.data.coding)
    .sort((a, b) => b.data.startedAt - a.data.startedAt);
  return {
    title: plainText(row.text).trim(), closed: taskClosed(row, db),
    ...(p ? { project: { id: p.id, name: p.name, ...(typeof p.data.codeFolder === "string" && p.data.codeFolder ? { folder: p.data.codeFolder } : {}) } } : {}),
    runs: runs.map((r) => ({
      id: r.id, status: r.data.status, who: r.data.externalAgent ?? "Coding agent", startedAtMs: toMs(r.data.startedAt), coding: r.data.coding!,
      ...(r.data.result ? { result: r.data.result } : {}),
    })),
  };
}

/** Agenten-Projekt einer Aufgabe über ihre Optionen (ausdrücklich verbunden oder eindeutig gleicher Name). */
function projectOfRow(store: WorkspaceStore, rowID: string): string | undefined {
  const row = store.blocks.get(rowID), db = taskRowDatabase(store, row);
  if (!row || !db) return undefined;
  const links = resolveProjectLinks(store);
  for (const p of db.properties) {
    const v = p.type === "select" ? valueCase(row.values?.[p.id]) : undefined;
    const id = v?.[0] === "select" && typeof v[1] === "string" ? links.projectOf(db.id, v[1]) : undefined;
    if (id) return id;
  }
  return undefined;
}

/** Die erste Nachricht an den Agenten: die Aufgabe mit ihren Notizen und was der Nutzer dazuschreibt. */
export function codingBrief(agents: AgentStore, o: { runID: string; rowID: string; elsewhere?: boolean; instructions?: string }): Brief {
  const store = agents.store, row = store.blocks.get(o.rowID), db = taskRowDatabase(store, row);
  if (!row || !db) throw new Error("This task no longer exists.");
  const brief = taskRowBrief(store, row, db, o.elsewhere ? closingElsewhere(o.runID) : constant(CLOSING));
  return o.instructions?.trim() ? fixed`${brief}\n\nWhat the user adds:\n${trimmed(said(o.instructions))}` : brief;
}

/** Die Sitzung als Lauf an der Aufgabe eintragen. Rückgabe: ihre erste Nachricht an den Agenten. */
export function startCodingRun(agents: AgentStore, o: { runID: string; rowID: string; agentName: string; coding: RunCoding; instructions?: string }): { brief: string } {
  const brief = codingBrief(agents, { ...o, elsewhere: !!o.coding.host });
  const store = agents.store, row = store.blocks.get(o.rowID)!, db = taskRowDatabase(store, row)!;
  if (!agents.run(o.runID)) {
    const projectID = projectOfRow(store, o.rowID);
    agents.createRun({
      kind: "subagent", status: "running", agentID: MAIN_AGENT_ID, external: true, externalAgent: o.agentName, taskRowID: row.id, coding: o.coding,
      title: assignmentTitle(plainText(row.text).trim() || "Untitled"), ...(projectID ? { projectID } : {}),
    }, o.runID);
    startTaskRow(store, row, db, o.agentName);
  }
  return { brief: briefText(brief) };
}

/** Was von einer Sitzung zählt (`CodingSessionView`); `asking`: eine Freigabe ist offen. */
export interface CodingRunSession { id: string; agentName: string; state: CodingSessionState; eventCount: number; asking: boolean }

/**
 * Den Lauf auf den Stand der Sitzung bringen. `undefined`: es gibt sie nicht mehr (Server neu gestartet). Ein beendeter
 * Lauf bleibt, wie er ist. Rückgabe: ob etwas geschrieben wurde.
 */
export function followCodingRun(agents: AgentStore, runID: string, s: CodingRunSession | undefined): boolean {
  const run = agents.run(runID), coding = run?.data.coding;
  if (agents.store.isReadOnly || !run || !coding || isRunFinished(run.data.status)) return false;
  if (!s || s.state === "closed" || s.state === "failed") {
    agents.updateRun(runID, { status: "cancelled", result: CODING_ENDED });
    return true;
  }
  // Agent gewechselt: Die neue Sitzung führt dieselbe Aufgabe weiter.
  const moved = coding.session !== s.id ? { coding: { ...coding, session: s.id }, externalAgent: s.agentName } : {};
  const status: RunStatus = s.asking || (s.state === "idle" && s.eventCount > 0) ? "needsYou" : "running";
  if (status === run.data.status && !("coding" in moved)) return false;
  agents.updateRun(runID, { ...moved, ...(status !== run.data.status ? { status } : {}) });
  return true;
}

/** Ergebnis einreichen: der Lauf ist fertig, sein Text kommt in die Aufgabe und sie wechselt auf „In review“. */
export function handInCodingRun(agents: AgentStore, runID: string, result: string): Rec<RunData> {
  const run = agents.run(runID);
  if (!run?.data.coding) throw new Error("This session is no longer linked to a task.");
  if (isRunFinished(run.data.status)) throw new Error("The result of this session is already on the task.");
  return agents.updateRun(runID, { status: "done", result: result.trim() })!;
}
