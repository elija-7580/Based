// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Agents, mittlere Spalte (21.12.2026): alle Aufgaben der Agenten in drei Gruppen – was auf dich wartet, was läuft,
// was fertig ist –, wahlweise nur die eines Agenten. Rein, ohne DOM; gerechnet wird in board.ts.
import { MAIN_AGENT_ID, type AgentSnapshot } from "@based/brain";
import { BOARD_LIMIT, boardColumns, liveActivity } from "./board.js";

export type WorkGroupID = "needsYou" | "working" | "finished";
export type WorkTone = "danger" | "active" | "queued" | "done" | "failed" | "stopped";

export interface WorkItem {
  id: string;
  /** `request`: Freigabe einer verbundenen App (Entscheidung im Eingang), `task`: Auftrag an den Hauptagenten ohne Lauf. */
  kind: "request" | "task" | "run";
  runID?: string;
  taskID?: string;
  title: string;
  agent: string;
  /** Fehlt bei verbundenen Apps: sie sind keine Agenten des Workspace. */
  agentID?: string;
  /** „Needs you · 3 min“, „Failed · 2 h ago“ … */
  state: string;
  /** Hinter dem Titel: nur, was die Gruppe nicht schon sagt. */
  note: string;
  at: number;
  tone: WorkTone;
}

export interface WorkGroup { id: WorkGroupID; label: string; items: WorkItem[]; /** Auch die über BOARD_LIMIT hinaus. */ total: number }

/** „now“, „12 min“, „5 h“, „3 d“: Spalte „When“. */
export function since(ms: number): string {
  const min = Math.floor(Math.max(0, ms) / 60_000);
  return min < 1 ? "now" : min < 60 ? `${min} min` : min < 60 * 24 ? `${Math.floor(min / 60)} h` : `${Math.floor(min / 1440)} d`;
}

export function agentWork(snap: AgentSnapshot, now: number, agentID?: string): WorkGroup[] {
  const [needsYou, running, queued] = liveActivity(snap, now);
  const open = (x: (typeof needsYou.items)[number], tone: WorkTone): WorkItem => {
    if (x.kind === "request") return { id: `request:${x.runID}`, kind: "request", runID: x.runID, title: x.title, agent: x.agent, state: x.state, note: x.preview, at: x.at, tone };
    const note = tone === "queued" ? x.state.split(" · ")[0]! : tone === "danger" ? x.preview : "";
    if (x.kind === "task") return { id: `task:${x.taskID}`, kind: "task", taskID: x.taskID, title: x.title, agent: x.agent, agentID: MAIN_AGENT_ID, state: x.state, note, at: x.at, tone };
    return { id: x.runID, kind: "run", runID: x.runID, title: x.title, agent: x.agent, agentID: x.agentID, state: x.state, note, at: x.at, tone };
  };
  const ended = boardColumns(snap, now, agentID ? { agentID } : {}).filter((c) => c.id === "done" || c.id === "failed");
  const finished = ended.flatMap((c) => c.cards).sort((a, b) => b.at - a.at).slice(0, BOARD_LIMIT).map((c): WorkItem => ({
    id: c.runID, kind: "run", runID: c.runID, title: c.title, agent: c.agent, agentID: c.agentID, state: c.state, at: c.at,
    note: c.status === "failed" ? "Failed" : c.status === "cancelled" ? "Stopped" : "", tone: c.status === "failed" ? "failed" : c.status === "cancelled" ? "stopped" : "done",
  }));
  const mine = (l: WorkItem[]) => (agentID ? l.filter((x) => x.agentID === agentID) : l);
  const wait = mine(needsYou.items.map((x) => open(x, "danger")));
  const work = mine([...running.items.map((x) => open(x, "active")), ...queued.items.map((x) => open(x, "queued"))]);
  return [
    { id: "needsYou", label: "Needs you", items: wait, total: wait.length },
    { id: "working", label: "Working", items: work, total: work.length },
    { id: "finished", label: "Finished", items: finished, total: ended.reduce((n, c) => n + c.total, 0) },
  ];
}
