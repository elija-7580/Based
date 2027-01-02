// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Squads (Elija 11.12.2026): eigene Agenten mit Rolle und Anweisungen, und Squads – Gruppen aus Agenten mit einer
// Leitung. Eine Aufgabe an einen Agenten wird ein wartender Lauf (`subagent`) mit dessen Rolle als System-Text; eine
// Aufgabe an einen Squad wird ein Lauf der Leitung, die sie mit dem Werkzeug `delegate_task` an die Mitglieder
// verteilt (jede Weitergabe ist wieder ein Lauf, mit `parentID` der Leitung). Hier: die reinen Prüfungen, die Texte stehen in teamBrief.ts;
// geschrieben wird im AgentStore (store.ts), ausgeführt vom AgentRunner wie jeder andere Lauf.
import { MAIN_AGENT_ID } from "./basics.js";
import type { AgentData, Rec, RunData, SquadData } from "./records.js";

export const AGENT_NAME_MAX = 60;
export const AGENT_ROLE_MAX = 120;
export const AGENT_INSTRUCTIONS_MAX = 8000;
/**
 * Zu wem ein Lauf zählt: sein Agent. Programme von außen (`external` mit Namen) tragen zwar die Kennung des
 * Hauptagenten, zählen aber für sich, sonst stünde dort „Main agent · Needs you“ für eine Frage von Claude Code.
 */
export const runOwnerID = (d: RunData): string =>
  d.external === true && d.externalAgent ? `external:${d.externalAgent}` : d.agentID ?? MAIN_AGENT_ID;

/** So viele Mitglieder hat ein Squad höchstens (ohne Leitung). */
export const SQUAD_MEMBERS_MAX = 12;

export interface TeamMember {
  id: string;
  name: string;
  role?: string;
}

/** Name des Agenten für Anzeige und Texte; der Hauptagent hat keinen eigenen Record nötig. */
export const agentName = (id: string, agents: readonly Rec<AgentData>[]) => (id === MAIN_AGENT_ID ? "Main agent" : agents.find((a) => a.id === id)?.name ?? "Removed agent");

/**
 * Wer hinter einem Lauf steht, zum Anzeigen. Bei der Anfrage einer AI-App steht in `agentID` ihr Name und kein Agent aus
 * dem Workspace; im Eingang hieß sie deshalb „Removed agent“, auf der Freigabekarte aber „claude-code“.
 */
export function runActorName(d: RunData, nameOf: (id: string) => string): string {
  if (d.external === true && typeof d.externalAgent === "string" && d.externalAgent.trim()) return d.externalAgent.trim();
  if (d.kind !== "request") return nameOf(d.agentID);
  const by = (d.requestedBy as { name?: unknown } | undefined)?.name;
  if (typeof by === "string" && by.trim() && by !== "MCP client") return by.trim();
  const known = nameOf(d.agentID);
  return known === "Removed agent" ? "An AI app" : known;
}

/** Mitglieder eines Squads mit Namen und Rolle (entfernte Agenten fallen weg, die Leitung steht nicht in der Liste). */
export function squadMembers(squad: SquadData, agents: readonly Rec<AgentData>[]): TeamMember[] {
  const out: TeamMember[] = [];
  for (const id of squad.memberIDs) {
    if (id === squad.leaderID || out.some((m) => m.id === id)) continue;
    if (id === MAIN_AGENT_ID) out.push({ id, name: "Main agent" });
    const a = agents.find((x) => x.id === id);
    if (a) out.push({ id, name: a.name, ...(a.data.role ? { role: a.data.role } : {}) });
  }
  return out;
}

/** Agent nach Name oder ID finden (für `delegate_task`): genau, dann ohne Groß-/Kleinschreibung. */
export function findAgent(agents: readonly Rec<AgentData>[], ref: string): Rec<AgentData> | undefined {
  const k = ref.trim();
  return agents.find((a) => a.id === k) ?? agents.find((a) => a.name === k) ?? agents.find((a) => a.name.toLowerCase() === k.toLowerCase());
}

/** Titel eines Laufs aus dem Auftrag: erste Zeile, gekürzt. */
export function assignmentTitle(task: string): string {
  const first = task.trim().split("\n")[0]!.trim();
  return first.length > 80 ? first.slice(0, 79).trimEnd() + "…" : first;
}
