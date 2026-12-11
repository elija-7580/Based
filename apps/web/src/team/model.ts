// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich „Team“ (Elija 11.12.2026): was die Listen zeigen – rein, ohne DOM. Agenten (der Hauptagent zuerst) mit
// Rolle und dem, was gerade läuft; Squads mit Leitung und Mitgliedern; die letzten Aufgaben mit Agent und Status.
import { agentName, isRunFinished, MAIN_AGENT_ID, type AgentData, type AgentSnapshot, type Rec, type RunData, type RunStatus, type SquadData } from "@based/brain";

export interface AgentRow {
  id: string;
  name: string;
  /** Zweite Zeile: Rolle, sonst ein Hinweis. */
  detail: string;
  model?: string;
  main: boolean;
  /** Läufe, die warten oder laufen. */
  open: number;
}

export interface SquadRow {
  id: string;
  name: string;
  /** „Lead: Researcher · Writer, Main agent“. */
  detail: string;
  open: number;
}

export interface WorkRow {
  runID: string;
  title: string;
  /** „Researcher · Launch“ (Agent, dann Squad). */
  who: string;
  status: RunStatus;
  label: string;
  result?: string;
}

const STATUS: Record<RunStatus, string> = { queued: "Queued", running: "Running", needsYou: "Needs you", done: "Done", failed: "Failed", cancelled: "Stopped" };
export const statusLabel = (s: RunStatus) => STATUS[s] ?? s;

const isWork = (r: Rec<RunData>) => r.data.kind === "subagent" || r.data.kind === "schedule";
const openRuns = (runs: readonly Rec<RunData>[], f: (r: Rec<RunData>) => boolean) => runs.filter((r) => isWork(r) && !isRunFinished(r.data.status) && f(r)).length;

export function agentRows(snap: AgentSnapshot): AgentRow[] {
  const main: AgentRow = { id: MAIN_AGENT_ID, name: "Main agent", detail: "Plans what you type on Home and does it", main: true, open: openRuns(snap.runs, (r) => (r.data.agentID ?? MAIN_AGENT_ID) === MAIN_AGENT_ID), ...(snap.main.model ? { model: snap.main.model } : {}) };
  return [main, ...(snap.agents ?? []).map((a: Rec<AgentData>) => ({
    id: a.id, name: a.name, detail: a.data.role ?? "No role yet", main: false, open: openRuns(snap.runs, (r) => r.data.agentID === a.id), ...(a.data.model ? { model: a.data.model } : {}),
  }))];
}

export function squadRows(snap: AgentSnapshot): SquadRow[] {
  const agents = snap.agents ?? [];
  return (snap.squads ?? []).map((q: Rec<SquadData>) => {
    const members = q.data.memberIDs.filter((m) => m !== q.data.leaderID).map((m) => agentName(m, agents));
    return { id: q.id, name: q.name, detail: `Lead: ${agentName(q.data.leaderID, agents)} · ${members.length ? members.join(", ") : "no other members"}`, open: openRuns(snap.runs, (r) => r.data.squadID === q.id) };
  });
}

/** Die letzten Aufgaben an Agenten und Squads, neueste zuerst. */
export function workRows(snap: AgentSnapshot, limit = 12): WorkRow[] {
  const agents = snap.agents ?? [], squads = snap.squads ?? [];
  return snap.runs.filter((r) => isWork(r) && r.data.loopGuard !== true).sort((a, b) => b.data.startedAt - a.data.startedAt).slice(0, limit).map((r) => {
    const squad = typeof r.data.squadID === "string" ? squads.find((q) => q.id === r.data.squadID)?.name : undefined;
    return {
      runID: r.id, title: r.data.title || r.name || "Task", who: [agentName(r.data.agentID ?? MAIN_AGENT_ID, agents), squad].filter(Boolean).join(" · "),
      status: r.data.status, label: statusLabel(r.data.status), ...(r.data.result ? { result: r.data.result } : {}),
    };
  });
}

/** „2 agents · 1 squad“ für den Kopf. */
export function teamCount(snap: AgentSnapshot | undefined): string {
  const a = (snap?.agents?.length ?? 0) + 1, s = snap?.squads?.length ?? 0;
  return `${a} ${a === 1 ? "agent" : "agents"} · ${s} ${s === 1 ? "squad" : "squads"}`;
}
