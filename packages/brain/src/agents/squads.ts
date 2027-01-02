// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Squads (Elija 11.12.2026): eigene Agenten mit Rolle und Anweisungen, und Squads – Gruppen aus Agenten mit einer
// Leitung. Eine Aufgabe an einen Agenten wird ein wartender Lauf (`subagent`) mit dessen Rolle als System-Text; eine
// Aufgabe an einen Squad wird ein Lauf der Leitung, die sie mit dem Werkzeug `delegate_task` an die Mitglieder
// verteilt (jede Weitergabe ist wieder ein Lauf, mit `parentID` der Leitung). Hier: die reinen Texte und Prüfungen;
// geschrieben wird im AgentStore (store.ts), ausgeführt vom AgentRunner wie jeder andere Lauf.
import { EMPTY, fixed, from, idText, joined, type Brief } from "./brief.js";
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

/** System-Text eines eigenen Agenten: Name, Rolle, Anweisungen. Leer für den Hauptagenten ohne Angaben. */
export function agentSystem(id: string, name: string, d: Pick<AgentData, "role" | "instructions"> | undefined): Brief {
  return joined([d?.role ? fixed`You are ${from(id, name)}, ${from(id, d.role)}.` : name && name !== "Main agent" ? fixed`You are ${from(id, name)}.` : EMPTY, from(id, d?.instructions?.trim() ?? "")], "\n");
}

/** System-Text für die Leitung eines Squads: wer dazugehört und wie verteilt wird. `runID`: der Lauf der Leitung. */
export function squadLeadSystem(o: { squadID: string; squad: string; instructions?: string | undefined; lead: Brief; members: readonly TeamMember[]; runID: string }): Brief {
  const roster = joined(o.members.map((m) => from(m.id, `- ${m.name}${m.role ? ` — ${m.role}` : ""} (id: ${m.id})`)), "\n");
  return joined([
    o.lead,
    fixed`You lead the squad “${from(o.squadID, o.squad)}”. Split the task below into parts and hand each part to the member whose role fits best with the tool delegate_task (if it is not in your tool list, call it through run_tool with name delegate_task; agent: the member's name, task: everything they need to know, parent_run: ${idText(o.runID)}). Members work in parallel and cannot see this conversation, so each task must stand on its own. Do a part yourself only if no member fits.`,
    fixed`Hand out independent parts in parallel. For a dependent step pass depends_on with the earlier run IDs from delegate_task. It will wait for their findings. Never use runs from another assignment.`,
    o.members.length ? fixed`Members:\n${roster}` : fixed`This squad has no other members yet: do the task yourself.`,
    o.instructions?.trim() ? fixed`How this squad works:\n${from(o.squadID, o.instructions.trim())}` : EMPTY,
    fixed`Report any findings of your own and who is covering each outstanding part. Do not claim completion at handoff. Based will attach each returned finding to this assignment with a link to the run.`,
  ], "\n\n");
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
