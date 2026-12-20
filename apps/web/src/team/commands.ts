// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Agenten in ⌘K (Multica-Abgleich, Befehlsleiste): „Assign a task to Researcher“, „Watch Researcher“ (der laufende
// Lauf), „Run routine Morning briefing now“ und – wenn nichts anderes passt – „Hand to the main agent: <Eingabe>“.
// Rein: aus dem Snapshot und der Eingabe die Befehle; ausgeführt werden sie in App.tsx über runTeamCommand.
import { MAIN_AGENT_ID, type AgentSnapshot, type Assignee } from "@based/brain";
import type { NavCommand } from "../shell/sidebarNav.js";
import { agentRows } from "./model.js";

export const TEAM_COMMAND = /^team\.(assign|watch|run|hand):/;

/** Was ein Befehl tun soll (aus seiner Kennung gelesen). */
export type TeamCommand =
  | { kind: "assign"; to: Assignee; name: string }
  | { kind: "watch"; runID: string }
  | { kind: "run"; scheduleID: string }
  | { kind: "hand"; task: string };

const words = (s: string) => s.toLowerCase().split(/\s+/).filter(Boolean);
/** Passt die Eingabe? Jedes eingegebene Wort beginnt ein Wort des Textes. */
export function fits(query: string, text: string): boolean {
  const q = words(query), t = words(text);
  return q.length > 0 && q.every((w) => t.some((x) => x.startsWith(w)));
}

export function teamCommands(snap: AgentSnapshot | undefined, query: string, nowMs = Date.now()): NavCommand[] {
  if (!snap || !query.trim()) return [];
  const out: NavCommand[] = [];
  for (const a of agentRows(snap, nowMs)) {
    const assign = `Assign a task to ${a.name}`;
    if (fits(query, assign) || fits(query, a.name)) out.push({ id: `team.assign:agent:${a.id}`, label: assign, keywords: [] });
    if (a.now && a.presence === "working" && (fits(query, `watch ${a.name}`) || fits(query, a.name))) out.push({ id: `team.watch:${a.now.runID}`, label: `Watch ${a.name}: ${a.now.title}`, keywords: [] });
  }
  for (const q of snap.squads ?? []) {
    const assign = `Assign a task to ${q.name}`;
    if (fits(query, assign) || fits(query, q.name)) out.push({ id: `team.assign:squad:${q.id}`, label: assign, keywords: [] });
  }
  for (const r of snap.schedules) {
    const label = `Run routine ${r.name} now`;
    if (fits(query, label) || fits(query, r.name)) out.push({ id: `team.run:${r.id}`, label, keywords: [] });
  }
  // Nichts aus dem Workspace passt und die Eingabe ist ein Satz: dem Hauptagenten geben (wie „Create with agent“)
  if (!out.length && words(query).length >= 3) out.push({ id: `team.hand:${query.trim()}`, label: `Hand to the main agent: ${query.trim()}`, keywords: [] });
  return out.slice(0, 6);
}

export function parseTeamCommand(id: string, snap: AgentSnapshot | undefined): TeamCommand | undefined {
  const m = TEAM_COMMAND.exec(id);
  if (!m) return undefined;
  const rest = id.slice(m[0].length);
  if (m[1] === "watch") return { kind: "watch", runID: rest };
  if (m[1] === "run") return { kind: "run", scheduleID: rest };
  if (m[1] === "hand") return rest.trim() ? { kind: "hand", task: rest.trim() } : undefined;
  const [type, ref] = [rest.slice(0, rest.indexOf(":")), rest.slice(rest.indexOf(":") + 1)];
  if (type === "agent") return { kind: "assign", to: { agentID: ref }, name: ref === MAIN_AGENT_ID ? "Main agent" : snap?.agents?.find((a) => a.id === ref)?.name ?? "Agent" };
  if (type === "squad") return { kind: "assign", to: { squadID: ref }, name: snap?.squads?.find((q) => q.id === ref)?.name ?? "Squad" };
  return undefined;
}

// „Assign a task to …“ fokussiert die Aufgabe im Bereich Agents; der Bereich holt den Auftrag beim Öffnen ab.
let pending: Extract<TeamCommand, { kind: "assign" }> | undefined;
const listeners = new Set<() => void>();
export function requestAssign(c: Extract<TeamCommand, { kind: "assign" }>) { pending = c; listeners.forEach((l) => l()); }
export function takeAssign() { const p = pending; pending = undefined; return p; }
export function onAssignRequest(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; }
