// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Workflows für Aufgaben (Elija 11.12.2026, Multica-Abgleich): je Status eines Aufgaben-Trackers kann ein Agent oder
// Squad zuständig sein („In review“ → Reviewer). Kommt eine Aufgabe in diesen Status, bekommt er einen Lauf mit den
// Anweisungen des Schritts; ist der fertig, steht das Ergebnis in der Aufgabe und sie geht in den nächsten Status.
// Der Workflow liegt am Block der Datenbank (`props.taskWorkflow`, additiv); Zeilen werden dafür nicht umgeschrieben.
import { personRef, type Block, type Database, type JSONValue, type WorkspaceStore } from "@based/core";
import type { Assignee } from "./store.js";

export const WORKFLOW_ASSIGNEE = "workflow:";

export interface WorkflowStep {
  /** Status-Option, bei der der Schritt greift. */
  statusID: string;
  /** `agent:<id>` oder `squad:<id>`. */
  handler: string;
  instructions?: string;
  /** Status danach; leer = „In review“ wie bei jeder Agenten-Aufgabe. */
  nextStatusID?: string;
}

export interface TaskWorkflow { v: 1; steps: WorkflowStep[] }

export function readWorkflow(store: WorkspaceStore, db: Database): TaskWorkflow | undefined {
  const w = (store.blocks.get(db.blockID)?.props as Record<string, unknown> | undefined)?.taskWorkflow as TaskWorkflow | undefined;
  return w && w.v === 1 && Array.isArray(w.steps) ? w : undefined;
}

/** Workflow speichern (leere Liste entfernt ihn). Schritte ohne gültigen Zuständigen fallen weg, je Status einer. */
export function saveWorkflow(store: WorkspaceStore, databaseID: string, steps: readonly WorkflowStep[]) {
  const db = store.databases.get(databaseID);
  if (!db) throw new Error("This database no longer exists.");
  const status = db.properties.find((p) => p.type === "status");
  const known = new Set(status?.options?.map((o) => o.id) ?? []);
  const seen = new Set<string>();
  const clean: WorkflowStep[] = [];
  for (const s of steps) {
    if (!known.has(s.statusID) || seen.has(s.statusID) || !personRef(s.handler)) continue;
    seen.add(s.statusID);
    const instructions = s.instructions?.trim().slice(0, 4000);
    clean.push({ statusID: s.statusID, handler: s.handler, ...(instructions ? { instructions } : {}), ...(s.nextStatusID && known.has(s.nextStatusID) && s.nextStatusID !== s.statusID ? { nextStatusID: s.nextStatusID } : {}) });
  }
  store.transact("Workflow", (tx) => tx.update(db.blockID, (b: Block) => {
    const props = { ...(b.props ?? {}) } as Record<string, JSONValue>;
    if (clean.length) props.taskWorkflow = { v: 1, steps: clean } as unknown as JSONValue;
    else delete props.taskWorkflow;
    b.props = props as Block["props"];
  }), { undoable: true });
}

export const workflowAssignee = (statusID: string, handler: string) => `${WORKFLOW_ASSIGNEE}${statusID}:${handler}`;

/** Status und Zuständiger aus dem Zuständiger-Wert eines Workflow-Laufs. */
export function parseWorkflowAssignee(v: unknown): { statusID: string; handler: string } | undefined {
  if (typeof v !== "string" || !v.startsWith(WORKFLOW_ASSIGNEE)) return undefined;
  const rest = v.slice(WORKFLOW_ASSIGNEE.length);
  const i = rest.indexOf(":");
  return i > 0 ? { statusID: rest.slice(0, i), handler: rest.slice(i + 1) } : undefined;
}

export function handlerAssignee(handler: string): Assignee | undefined {
  const ref = personRef(handler);
  return ref ? (ref.kind === "agent" ? { agentID: ref.id } : { squadID: ref.id }) : undefined;
}
