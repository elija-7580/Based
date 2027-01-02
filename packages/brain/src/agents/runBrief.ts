// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was ein Lauf beim Start zusätzlich zu seinem gespeicherten Auftrag liest: Projekt, Ergebnisse vorheriger Schritte,
// Seiten des Projekts, Gedächtnis, das Gespräch davor und die Übersicht des Tages. Alles als Stücke mit Quelle
// (brief.ts), damit der Server es prüfen kann, bevor es ein Modell sieht.
import { constant, EMPTY, fixed, from, joined, type Brief } from "./brief.js";
import { asksForBriefing, overviewBrief } from "./briefing.js";
import { isCheckIn } from "./checkIn.js";
import { CONVERSATION_SYSTEM, conversationHistory, isConversationTurn } from "./conversation.js";
import { runsByID } from "./graph.js";
import { addedOrder } from "./planReviewVerdict.js";
import { dependencyContext } from "./teamBrief.js";
import { openView } from "./openView.js";
import type { ProjectData, Rec, RunData } from "./records.js";
import type { AgentStore } from "./store.js";

export const SUBAGENT_SYSTEM = "You are a sub-agent of Based's main agent. Answer the request directly in the requested format. Use workspace tools only when needed, then report the result and affected pages. Stay within the task. The user reads only your last message: make it the complete result, never an announcement of what you are about to do.";

export interface RunSurroundings {
  run: Rec<RunData>;
  project?: Pick<Rec<ProjectData>, "id" | "name" | "data"> | undefined;
  /** Läufe, auf die er wartet. */
  before: readonly Rec<RunData>[];
  /** Seiten und Gedächtnis (`AgentStore.contextPack`). */
  pack: Brief;
  /** Was der Nutzer dabei offen hatte (`shownView`); ohne Angabe, wie es am Lauf steht. */
  open?: Brief | undefined;
  /** Darf nur antworten, nichts ändern. */
  inquiry?: boolean;
  /** Feste Hinweise für genau diesen Lauf. */
  hints?: readonly Brief[];
}

/** Der System-Text eines Laufs. */
export function runSystem({ run, project, before, pack, open, inquiry, hints = [] }: RunSurroundings): Brief {
  return joined([
    inquiry ? fixed`Answer the question using the available results and permitted reads. Do not start work, change anything or ask for approval.`
      : isConversationTurn(run.data) ? constant(CONVERSATION_SYSTEM) : constant(SUBAGENT_SYSTEM),
    open ?? openView(run.data) ?? from(run.id, typeof run.data.system === "string" ? run.data.system : ""),
    ...hints,
    project ? from(project.id, `Project: ${project.name}${project.data.goal ? ` — goal: ${project.data.goal}` : ""}`) : EMPTY,
    dependencyContext(run.data, runsByID([...before])),
    pack,
  ], "\n");
}

/** Wartet ein Gespräch davor, das diese Nachricht kennt? */
export const readsConversation = (run: RunData): boolean => isConversationTurn(run) || isCheckIn(run);
/** Bekommt dieser Lauf die Übersicht des Tages? */
export const readsOverview = (run: RunData): boolean =>
  isCheckIn(run) || (isConversationTurn(run) && !run.via && asksForBriefing(run.instructions ?? ""));

/**
 * Was eine App diesem Lauf mitgibt, aus dem Stand des Servers: Er kennt die Quellen, auch wenn die App sie nicht nennt.
 * Aus dem Gespräch zählt jeder Eintrag, den sie mitschicken könnte.
 */
export async function surroundingsOf(agents: AgentStore, runID: string, nowMs: number): Promise<Brief> {
  const run = agents.run(runID);
  if (!run) return EMPTY;
  const reads: unknown = run.data.review ? run.data.review.steps : run.data.dependsOn;
  const before = (Array.isArray(reads) ? reads as string[] : []).flatMap(id => agents.run(id) ?? []);
  const project = run.data.projectID ? agents.projects().find(p => p.id === run.data.projectID) : undefined;
  const talk = readsConversation(run.data) ? await conversationHistory(agents.conversation(), runID) : undefined;
  return joined([runSystem({ run, project, before, pack: agents.contextPack(runID, true) }), addedOrder(run, runsByID(before)), talk?.brief,
    readsOverview(run.data) ? overviewBrief(agents.store, nowMs) : EMPTY], "\n");
}
