// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Auftragstexte für Agenten, Squads und Schritte eines Plans. Getrennt von squads.ts und graph.ts: die gehören zum
// Start der App, diese Texte (und brief.ts) braucht erst ein Lauf.
import { EMPTY, fixed, from, idText, joined, said, type Brief } from "./brief.js";
import type { AgentData, Rec, RunData } from "./records.js";
import type { TeamMember } from "./squads.js";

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

/**
 * Ergebnisse der Abhängigkeiten als Text für den Lauf (leer, wenn er keine hat). Eine Prüfung bekommt sie nicht hier,
 * sondern vollständig im Auftrag: als Belege, nicht als Anweisung (planReviewVerdict.ts).
 */
export function dependencyContext(run: RunData, byID: ReadonlyMap<string, Rec<RunData>>): Brief {
  const deps = Array.isArray(run.dependsOn) && !run.review ? run.dependsOn : [];
  const lines = deps.map((d) => byID.get(d)).filter((r): r is Rec<RunData> => !!r).map((r) => from(r.id, `- ${r.data.title || r.name}: ${(r.data.result ?? "").trim() || "(no result)"}`));
  const role = typeof run.role === "string" && run.role && run.role !== "watcher" ? fixed`Your role in this plan: ${said(run.role)}.${ROLE_HINT[run.role] ? fixed` ${ROLE_HINT[run.role]!}` : EMPTY}` : EMPTY;
  return joined([role, lines.length ? fixed`Steps this one builds on are finished. Their results:\n${joined(lines, "\n")}` : EMPTY], "\n");
}

const ROLE_HINT: Record<string, Brief> = {
  orchestrator: fixed`Split the work, hand out parts and keep the plan on track; do not do the parts yourself.`,
  advisor: fixed`Read the results of the others and judge them against the goal; do not change content yourself.`,
  implementer: fixed`Do exactly this step and say briefly what you changed.`,
  reviewer: fixed`Check the result of the steps before you; only read, do not change content. Say plainly whether it is good enough and what is missing.`,
  researcher: fixed`Find and check sources; report what you found with links. Do not change content.`,
};
