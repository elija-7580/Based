// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { AGENT_TYPE, AgentStore, getRecord, isSquadPartOf, isToolRequest, MAIN_AGENT_ID, type AgentData, type Rec, type RunData } from "@based/brain";
import { canonicalEqual, type WorkspaceStore } from "@based/core";

// Zuordnung von Läufen für Sicherheitshinweise (#855). Nur lesen: nichts hier erlaubt, startet oder beendet einen Lauf.
// `parentID` allein beweist nichts, `create_run` nimmt `parent_run` ungeprüft vom Aufrufer an.

/** Mehr Ebenen entstehen im Betrieb nicht. Darüber bleibt der Lauf eigenständig. */
const MAX_DEPTH = 32;

export interface NoticeRuns {
  /** Oberster Lauf desselben Auftrags mit denselben Rechten. Ohne Nachweis undefined. */
  rootRun: (id: string) => string | undefined;
  /** Der Lauf steht noch im Workspace. Das Recht des Betrachters prüft die Route vorher. */
  canReadRun: (id: string) => boolean;
}

/** Je Anfrage neu anlegen, damit gelöschte Läufe und geänderte Rechte sofort zählen.
 * `allowed`: das Konto hinter dem Lauf ist noch berechtigt (RunAccess). */
export function noticeRuns(store: WorkspaceStore, allowed: (id: string) => boolean): NoticeRuns {
  const agents = new AgentStore(store);
  const roots = new Map<string, string | undefined>();

  const run = (id: string): Rec<RunData> | undefined => store.blocks.get(id)?.parent === "w" ? agents.run(id) : undefined;

  /** Rechte von heute. Das Protokoll hält die Rechte zum Zeitpunkt der Ablehnung nicht fest. */
  const scope = (agentID: string) => {
    const agent = agentID === MAIN_AGENT_ID ? agents.main() : getRecord<AgentData>(store, AGENT_TYPE, agentID)?.data;
    return agent && { rules: agent.permissions, connections: agent.connections, writes: agent.writeScope, account: agent.account };
  };
  const sameScope = (child: Rec<RunData>, parent: Rec<RunData>): boolean => {
    if (child.data.projectID !== parent.data.projectID || child.data.deviceID !== parent.data.deviceID
      || child.data.account !== parent.data.account || allowed(child.id) !== allowed(parent.id)) return false;
    if (child.data.agentID === parent.data.agentID) return true;
    const own = scope(child.data.agentID), above = scope(parent.data.agentID);
    return !!own && !!above && canonicalEqual(own, above);
  };

  const findRoot = (id: string): string | undefined => {
    const seen = new Set([id]);
    let current = run(id), root: string | undefined;
    while (current?.data.parentID) {
      const parent = run(current.data.parentID);
      if (!parent || !sameTask(current, parent) || !sameScope(current, parent)) return root;
      // Ein Kreis oder eine zu lange Kette hat keinen belegbaren Anfang.
      if (seen.has(parent.id) || seen.size >= MAX_DEPTH) return undefined;
      seen.add(parent.id);
      root = parent.id;
      current = parent;
    }
    return root;
  };

  return {
    rootRun: id => {
      if (!roots.has(id)) roots.set(id, findRoot(id));
      return roots.get(id);
    },
    canReadRun: id => run(id) !== undefined,
  };
}

/** Nur vom Speicher vergebene Zuordnungen: Squad-Teil, Aufgabe einer Übergabe oder Aufgabenzeile. */
function sameTask(child: Rec<RunData>, parent: Rec<RunData>): boolean {
  if (isSquadPartOf(parent, child)) return true;
  // Chat-Nachrichten und Hintergrundaufträge sind eigene Aufträge, auch wenn sie am selben Gespräch hängen.
  if (separate(child.data) || separate(parent.data)) return false;
  const { taskID, taskRowID } = child.data;
  return (!!taskID && taskID === parent.data.taskID) || (!!taskRowID && taskRowID === parent.data.taskRowID);
}

const separate = (run: RunData): boolean => !!run.external || !!run.conversation || run.via === "project-reply" || isToolRequest(run);
