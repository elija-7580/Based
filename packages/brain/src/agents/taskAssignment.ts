// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Befehl für die Zuweisung einer Tracker-Aufgabe an einen Agenten oder Squad (Elija 12.12.2026). Vorher hatten
// das Personen-Feld (taskRows.ts), der Workflow-Schritt (taskWorkflow.ts über taskRows.ts) und die @Erwähnung im
// Kommentar (taskComments.ts) je eigene Wege zu `AgentStore.assign` mit eigener Prüfung von Zuständigem, Doppelung und
// Fehlern. Hier steht das einmal, typisiert:
//
//   Aufgabe (Zeile eines Aufgaben-Trackers, `isTaskTracker`)  ──assignTask──▶  Ausführung (Lauf, `RunData`)
//
// Die Unterscheidung bleibt: der Befehl schreibt NIE in die Aufgabe (auch nicht ihren Status) und legt keinen
// Auftrag des Hauptagenten (`agentTask`, task.ts) an. Er legt höchstens einen wartenden Lauf an, der über `taskRowID`
// und `assignee` auf die Aufgabe zeigt. Was mit der Aufgabe passiert („In progress“, Ergebnis, „In review“), bleibt
// Sache des Aufrufers (TaskRowAgents).
//
// Ohne Gedächtnis: ob eine Zuweisung doppelt ist, sagen allein die gespeicherten Läufe. Deshalb gilt nach einem
// Neustart (frischer Store, frische TaskRowAgents) dasselbe wie davor. Kein neues Feld, kein neuer Record-Typ
// (docs/data-format.md). Bewusst nicht in index.ts: die öffentlichen Exporte von @based/brain bleiben, wie sie sind.
import { briefText, trimmed, type Brief } from "./brief.js";
import { derivedID, parseKey, personRef, plainText, type Block, type Database, type StoreChange, type WorkspaceStore } from "@based/core";
import { taskGrant } from "./writeScope.js";
import { AGENT_TYPE, getRecord, RUN_TYPE, SQUAD_TYPE, type SquadData, isRunFinished, MAIN_AGENT_ID, PREPARE_ASSIGNEE, type Rec, type RunData } from "./records.js";
import type { AgentStore, Assignee, AssignOptions } from "./store.js";
import { rowAgents, statusGroup, statusProperty, taskRowDatabase } from "./taskRows.js";
import { COMMENT_ASSIGNEE } from "./taskComments.js";
import { workflowAssignee } from "./taskWorkflow.js";

/**
 * Woher die Zuweisung kommt. Bestimmt, welcher Wert am Lauf als `assignee` steht (Format wie bisher), und wann eine
 * zweite Zuweisung derselben Aufgabe an denselben Zuständigen als doppelt gilt.
 */
export type TaskAssignmentSource =
  /**
   * Personen-Feld der Zeile. Einmal je Aufgabe und Zuständigem, solange es Läufe gibt (auch fertige). `again`: der
   * Zuständige war weg und kommt gerade wieder dazu (Elijá 26.12.2026: nach Undo oder Unassign neu zuweisen startet
   * neu). Dann zählt nur ein offener Lauf als doppelt. `"cancelled"`: nur neu, wenn der letzte Lauf abgebrochen wurde.
   */
  | { kind: "field"; again?: boolean | "cancelled" }
  /**
   * Workflow-Schritt beim Wechsel in `statusID`. Doppelt, solange ein Lauf dieses Schritts offen ist. `firstSeen`:
   * der Aufrufer hat den Status der Zeile in diesem Prozess noch nicht gesehen (z. B. nach einem Neustart) – dann ist
   * schon ein fertiger Lauf dieses Schritts genug, damit nichts noch einmal läuft.
   */
  | { kind: "workflow"; statusID: string; firstSeen: boolean }
  /** @Erwähnung in einem Kommentar: jede Erwähnung ist eine eigene Bitte, nie doppelt. */
  | { kind: "comment" }
  /**
   * Vorbereiten lassen (`prepareTask`, #624): ein Entwurf zur Aufgabe, ohne ein Feld der Zeile zu ändern. Doppelt,
   * solange an der Aufgabe irgendein Lauf offen ist, auch der eines anderen Agenten.
   */
  | { kind: "prepare" };

export interface AssignTaskCommand {
  selection?: AssignOptions["selection"];
  deviceID?: string;
  type: "assignTask";
  /** Die Aufgabe: Kennung der Zeile im Aufgaben-Tracker. */
  rowID: string;
  /** Zuständiger als Personen-Wert, wie er im Feld steht: `agent:<id>` oder `squad:<id>`. */
  assignee: string;
  source: TaskAssignmentSource;
  /** Der Auftrag an den Agenten; wird nur gebaut, wenn wirklich ein Lauf entsteht. */
  brief: (task: { row: Block; db: Database }) => Brief;
  orderSource?: { blocks: string[] } | { suffix: number };
  /** Agenten-Projekt, zu dem der Lauf zählt (Codex-Review F23: Kennung statt Name im Text). */
  projectID?: string;
}

export type AssignTaskRejection =
  /** Store nur lesbar (geteilter Workspace als Gast). */
  | "read-only"
  /** Keine Zeile eines Aufgaben-Trackers (gelöscht, Vorlage, andere Datenbank). */
  | "not-a-task"
  /** Aufgabe ohne Titel (Feld/Workflow warten, bis einer da ist). */
  | "untitled"
  /** Aufgabe steht in der letzten Status-Gruppe (abgeschlossen; nur Feld). */
  | "task-closed"
  /** Kein `agent:<id>` / `squad:<id>` (z. B. „me“, leer, Tippfehler). */
  | "invalid-assignee"
  /** Agent oder Squad gibt es (nicht mehr). Die Zeile behält den Wert. */
  | "invalid-device"
  | "unknown-agent"
  | "scope"
  | "unknown-squad";

export type AssignTaskResult =
  /** Neue Ausführung: wartender Lauf für die Aufgabe. */
  | { status: "assigned"; run: Rec<RunData> }
  /** Schon vergeben: der Lauf, der die neue Zuweisung überflüssig macht. Nichts geändert. */
  | { status: "duplicate"; run: Rec<RunData> }
  /** Nichts geändert. `message` ist für Menschen (Englisch wie die übrigen Fehlertexte). */
  | { status: "rejected"; reason: AssignTaskRejection; message: string };

const MESSAGES: Record<AssignTaskRejection, string> = {
  scope: "This agent may not write to this database.",
  "read-only": "This workspace is read-only.",
  "not-a-task": "This task no longer exists.",
  untitled: "Give the task a title first.",
  "task-closed": "This task is already completed.",
  "invalid-assignee": "Only an agent or a squad can work on a task.",
  "invalid-device": "This task already has an assignment. Choose a different task or check its run first.",
  "unknown-agent": "This agent no longer exists.",
  "unknown-squad": "This squad no longer exists.",
};

const reject = (reason: AssignTaskRejection): AssignTaskResult => ({ status: "rejected", reason, message: MESSAGES[reason] });

/** Wert, der am Lauf als `assignee` steht (unverändert gegenüber den bisherigen drei Wegen). */
export function runAssignee(source: TaskAssignmentSource, assignee: string): string {
  switch (source.kind) {
    case "field": return assignee;
    case "comment": return COMMENT_ASSIGNEE + assignee;
    case "prepare": return PREPARE_ASSIGNEE + assignee;
    case "workflow": return workflowAssignee(source.statusID, assignee);
  }
}

/**
 * Gelesene Listen für mehrere Zuweisungen hintereinander (12.12.2026, Messung: je Zuweisung lasen `agents()`,
 * `squads()` und `runs()` die ganze Workspace-Wurzel). Ohne Angabe liest jeder Aufruf selbst, wie bisher.
 * Nur innerhalb eines Durchgangs verwenden: neue Läufe dieses Durchgangs stehen nur darin, wenn der Aufrufer jede
 * Änderung des Stores an `note` weitergibt (`TaskRowAgents.flush`, ein Durchgang über viele Zeilen).
 */
export class AssignLookup {
  /** Läufe je Aufgabe, neueste zuerst (Reihenfolge von `AgentStore.runs`). */
  private _runs?: Map<string, Rec<RunData>[]> | undefined;
  private _agents?: Set<string> | undefined;
  private _squads?: Set<string> | undefined;
  constructor(private readonly agents: AgentStore) {}
  runsOf(rowID: string): readonly Rec<RunData>[] {
    if (!this._runs) {
      this._runs = new Map();
      for (const r of this.agents.runs()) this.addRun(this._runs, r);
    }
    return this._runs.get(rowID) ?? [];
  }
  hasAgent(id: string): boolean { return (this._agents ??= new Set(this.agents.agents().map((a) => a.id))).has(id); }
  hasSquad(id: string): boolean { return (this._squads ??= new Set(this.agents.squads().map((q) => q.id))).has(id); }

  private addRun(runs: Map<string, Rec<RunData>[]>, r: Rec<RunData>) {
    const row = r.data.taskRowID;
    if (typeof row !== "string") return;
    const list = runs.get(row);
    if (list) list.push(r); else runs.set(row, [r]);
  }

  /** Der Store hat sich während des Durchgangs geändert: ein neuer Lauf kommt dazu, alles andere wird neu gelesen. */
  note(change: StoreChange) {
    const store = this.agents.store;
    for (const key of change.keys) {
      const { kind, id } = parseKey(key);
      if (kind !== "block") continue;
      const type = store.blocks.get(id)?.type;
      const run = type === RUN_TYPE && change.created?.has(key) ? this.agents.run(id) : undefined;
      if (run) {
        if (!this._runs) continue;
        this.addRun(this._runs, run);
        this._runs.get(run.data.taskRowID as string)?.sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : 1));
      } else if (type === undefined || type === RUN_TYPE) this._runs = undefined;
      if (type === undefined || type === AGENT_TYPE || type === SQUAD_TYPE) this._agents = this._squads = undefined;
    }
  }
}

/** Personen-Wert → Zuständiger für `AgentStore.assign`, nur wenn es den Agenten/Squad gibt. */
export function resolveAssignee(agents: AgentStore, value: string, lookup = new AssignLookup(agents)): { to: Assignee } | { reason: "invalid-assignee" | "unknown-agent" | "unknown-squad" } {
  const ref = typeof value === "string" ? personRef(value) : undefined;
  if (!ref || ref.id.trim() !== ref.id) return { reason: "invalid-assignee" };
  if (ref.kind === "agent") return ref.id === MAIN_AGENT_ID || lookup.hasAgent(ref.id) ? { to: { agentID: ref.id } } : { reason: "unknown-agent" };
  return lookup.hasSquad(ref.id) ? { to: { squadID: ref.id } } : { reason: "unknown-squad" };
}

/** Der Lauf, der eine Zuweisung doppelt macht, oder `undefined`. */
function duplicateOf(lookup: AssignLookup, rowID: string, source: TaskAssignmentSource, value: string): Rec<RunData> | undefined {
  if (source.kind === "comment") return undefined;
  if (source.kind === "prepare") return lookup.runsOf(rowID).find((r) => !isRunFinished(r.data.status));
  const runs = lookup.runsOf(rowID).filter((r) => r.data.assignee === value);
  const open = runs.find((r) => !isRunFinished(r.data.status));
  if (source.kind === "field") return open ?? (source.again === true || (source.again && runs[0]?.data.status === "cancelled") ? undefined : runs[0]);
  return source.firstSeen ? runs[0] : open;
}

/**
 * Eine Aufgabe einem Agenten oder Squad geben. Prüft der Reihe nach: schreibbar, Aufgabe, Titel, abgeschlossen (nur
 * Feld), Zuständiger, doppelt – und legt erst dann den Lauf an. Wirft nur bei unerwarteten Fehlern des Stores.
 */
export function assignTask(store: WorkspaceStore, agents: AgentStore, cmd: AssignTaskCommand, lookup = new AssignLookup(agents)): AssignTaskResult {
  if (store.isReadOnly) return reject("read-only");
  const row = store.blocks.get(cmd.rowID);
  const db = taskRowDatabase(store, row);
  if (!row || !db) return reject("not-a-task");
  if (cmd.source.kind !== "comment" && !plainText(row.text).trim()) return reject("untitled");
  if (cmd.source.kind === "field" || cmd.source.kind === "prepare") {
    const status = statusProperty(db);
    const group = status ? statusGroup(row, status) : undefined;
    if (status && group !== undefined && group === (status.statusGroups?.length ?? 0) - 1) return reject("task-closed");
  }
  const who = resolveAssignee(agents, cmd.assignee, lookup);
  if ("reason" in who) return reject(who.reason);
  const agent = "agentID" in who.to ? who.to.agentID : getRecord<SquadData>(store, SQUAD_TYPE, who.to.squadID)?.data.leaderID;
  if (!agent || !taskGrant(store, agent, db)) return reject("scope");
  const value = runAssignee(cmd.source, cmd.assignee);
  const dup = duplicateOf(lookup, cmd.rowID, cmd.source, value);
  if (cmd.deviceID !== undefined && (dup ? dup.data.deviceID !== cmd.deviceID : rowAgents(row, db).includes(value))) return reject("invalid-device");
  if (dup) return { status: "duplicate", run: dup };
  // Field assignments and preparations have one identity on every replica; a restart derives its own from the run before it, so two
  // devices restarting the same assignment still make one run. Comments and repeated workflow steps remain independent.
  const space = cmd.source.kind === "field" ? "task-assignment" : cmd.source.kind === "prepare" ? "task-prepare" : undefined;
  const before = space ? lookup.runsOf(cmd.rowID).find((r) => r.data.assignee === value) : undefined;
  const id = space ? derivedID(space, cmd.rowID, value, ...(before ? [before.id] : [])) : undefined;
  const brief = trimmed(cmd.brief({ row, db }));
  const orderSource = cmd.orderSource && "suffix" in cmd.orderSource ? { start: briefText(brief).length - cmd.orderSource.suffix } : cmd.orderSource;
  const run = agents.assign(who.to, brief, {
    ...(cmd.deviceID !== undefined ? { deviceID: cmd.deviceID } : {}),
    ...(cmd.selection ? { selection: cmd.selection } : {}),
    ...(orderSource ? { orderSource } : {}),
    ...(id ? { id } : {}), taskRowID: cmd.rowID, assignee: value, ...(cmd.projectID ? { projectID: cmd.projectID } : {}),
    ...(id && rowAgents(row, db).includes(value) ? { fromPersonField: true } : {}),
  });
  return { status: "assigned", run };
}
