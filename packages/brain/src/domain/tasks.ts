// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Gemeinsame Leseschnittstelle für Aufgaben (Elija 12.12.2026, docs/architecture/task-project-migration.md).
// Drei Begriffe bleiben getrennt und werden hier nur nebeneinander gelesen, nie zusammengeführt:
//
//   Aufgabe    – Zeile eines Aufgaben-Trackers (`isTaskTracker`), Kennung = Block-ID der Zeile   → TaskRef { kind: "row" }
//   Auftrag    – Eingabe an den Hauptagenten (`agentTask`, task.ts), in Tasks unter „Requests“   → TaskRef { kind: "request" }
//   Ausführung – Lauf (`agentRun`), zeigt über `taskRowID` bzw. `taskID` auf Aufgabe oder Auftrag → ExecutionView
//
// Dazu ein dritter Auftrag ohne eigenen Record: „Assign task“ im Bereich Agents legt direkt einen Lauf an (ohne Zeile,
// ohne `agentTask`). Der oberste solche Lauf steht für den Auftrag (TaskRef { kind: "assignment", id: Lauf-ID }),
// Nachfragen und Weitergaben darunter (`parentID`) sind weitere Ausführungen desselben Auftrags.
//
// Eine Aufgabe kann beliebig viele Läufe haben (Feld, Workflow-Schritte, @Erwähnungen, Wiederholungen); alle bleiben
// als Verlauf an ihr sichtbar. Kein neues Feld, kein neuer Record-Typ: gelesen wird, was heute gespeichert ist. Ohne
// Titelvergleich: Zeile und Auftrag mit gleichem Text sind zwei Dinge.
import { isTaskTracker, isTrashed, personRef, plainText, rowsOf, valueCase, type Block, type Database, type PropertySchema, type WorkspaceStore } from "@based/core";
import { dueRule } from "../home/due.js";
import { listRecordsOf, MAIN_AGENT_ID, RUN_TYPE, SQUAD_TYPE, AGENT_TYPE, toMs, type AgentData, type Rec, type RunData, type SquadData } from "../agents/records.js";
import { TASK_TYPE, type TaskData, type TaskState as RequestState, untouchedIssue } from "../agents/task.js";
import { statusProperty, taskResultBlockID, taskRowDatabase } from "../agents/taskRows.js";
import { COMMENT_ASSIGNEE } from "../agents/taskComments.js";
import { parseWorkflowAssignee, WORKFLOW_ASSIGNEE } from "../agents/taskWorkflow.js";

export type TaskRef = { kind: "row"; id: string } | { kind: "request"; id: string } | { kind: "assignment"; id: string };

/** Einheitlicher Stand für Filter und Anzeige. Der echte Status (Option, Zustand des Auftrags) steht daneben. */
export type TaskPhase = "open" | "active" | "waiting" | "review" | "done" | "cancelled" | "failed";

export interface AssigneeView {
  /** Wert wie gespeichert („me“, `agent:<id>`, `squad:<id>`, Name als Text). */
  value: string;
  kind: "me" | "person" | "agent" | "squad";
  id?: string;
  name: string;
  /** Agent oder Squad gibt es nicht mehr; der Wert steht noch in der Zeile. */
  missing?: true;
}

/** Wie der Lauf zur Aufgabe kam. */
export type ExecutionVia = "field" | "workflow" | "comment" | "request" | "assignment" | "followUp" | "other";

export interface ExecutionView {
  runID: string;
  status: RunData["status"];
  agentID: string;
  squadID?: string;
  via: ExecutionVia;
  /** Bei `workflow`: Status-Option, deren Schritt lief. */
  workflowStatusID?: string;
  title: string;
  startedAtMs: number;
  endedAtMs?: number;
  /** Ergebnistext des Laufs, gekürzt. */
  result?: string;
  /** Block in der Aufgabe, mit dem das eingetragene Ergebnis beginnt (nur wenn es ihn gibt). */
  resultBlockID?: string;
}

export interface TaskProjectRef {
  /** `option`: Auswahl „Project“ im Tracker. Die Verbindung zu `agentProject` liest projects.ts. */
  kind: "option";
  databaseID: string;
  propertyID: string;
  optionID: string;
  name: string;
}

export interface TaskView {
  ref: TaskRef;
  title: string;
  phase: TaskPhase;
  /** Zeile: Status-Option; Auftrag: Zustand (`received` …). */
  status?: { id: string; name: string };
  databaseID?: string;
  assignees: AssigneeView[];
  /** Fälligkeit (Beginn des Datums, ms) – nur Zeilen mit Datums-Property. */
  dueMs?: number;
  project?: TaskProjectRef;
  /** Bei Aufträgen: das Agenten-Projekt (`agentProject`), falls gesetzt. */
  agentProjectID?: string;
  /** Alle Läufe, neueste zuerst. */
  executions: ExecutionView[];
  createdAtMs: number;
  updatedAtMs: number;
}

const RESULT_PREVIEW = 600;
const clip = (s: string) => (s.length > RESULT_PREVIEW ? s.slice(0, RESULT_PREVIEW - 1) + "…" : s);

/** Welche Spalten eines Trackers eine Aufgabe ausmachen (`due`: ID der Datums-Property). */
interface TrackerColumns { status: PropertySchema | undefined; due: string | undefined; project: PropertySchema | undefined; persons: PropertySchema[]; phases: Map<string | undefined, TaskPhase> }

/**
 * Was eine Abfrage einmal liest und für alle Aufgaben teilt: Läufe je Aufgabe, Namen von Agenten und Squads. Ein
 * Durchgang über die Workspace-Wurzel statt je Aufgabe einer (Auftrag 7).
 */
export class TaskIndex {
  readonly runsByRow = new Map<string, Rec<RunData>[]>();
  readonly runsByRequest = new Map<string, Rec<RunData>[]>();
  readonly runsByID = new Map<string, Rec<RunData>>();
  readonly children = new Map<string, Rec<RunData>[]>();
  /** Oberste Läufe ohne Aufgabe und Auftrag: „Assign task“ im Bereich Agents. */
  readonly assignments: Rec<RunData>[] = [];
  readonly agents = new Map<string, string>();
  readonly squads = new Map<string, string>();
  readonly requests: Rec<TaskData>[];
  private readonly columns = new Map<Database, TrackerColumns>();

  constructor(readonly store: WorkspaceStore) {
    const r = listRecordsOf(store, [RUN_TYPE, AGENT_TYPE, SQUAD_TYPE, TASK_TYPE]);
    for (const run of r[RUN_TYPE] as Rec<RunData>[]) {
      const row = run.data.taskRowID, req = run.data.taskID;
      if (typeof row === "string") push(this.runsByRow, row, run);
      if (typeof req === "string") push(this.runsByRequest, req, run);
      this.runsByID.set(run.id, run);
      if (typeof run.data.parentID === "string") push(this.children, run.data.parentID, run);
      else if (isAssignmentRoot(run.data)) this.assignments.push(run);
    }
    for (const a of r[AGENT_TYPE] as Rec<AgentData>[]) this.agents.set(a.id, a.name);
    for (const q of r[SQUAD_TYPE] as Rec<SquadData>[]) this.squads.set(q.id, q.name);
    this.requests = r[TASK_TYPE] as Rec<TaskData>[];
  }

  /** Spalten eines Trackers, je Abfrage einmal bestimmt statt je Zeile. */
  columnsOf(db: Database): TrackerColumns {
    let c = this.columns.get(db);
    if (!c) this.columns.set(db, (c = { status: statusProperty(db), due: dueRule(db)?.date.id, project: projectProperty(db), persons: db.properties.filter((p) => p.type === "person"), phases: new Map() }));
    return c;
  }

  agentName(id: string): string | undefined {
    return id === MAIN_AGENT_ID ? "Main agent" : this.agents.get(id);
  }
}

/** Oberster Lauf von „Assign task“: Unteragent ohne Aufgabe, Auftrag, Routine, Plan oder Elternlauf. */
export const isAssignmentRoot = (d: RunData) =>
  d.kind === "subagent" && d.taskRowID === undefined && d.taskID === undefined && d.parentID === undefined && d.scheduleID === undefined && d.planID === undefined && d.external !== true;

function push<K, V>(m: Map<K, V[]>, k: K, v: V) {
  const a = m.get(k);
  if (a) a.push(v);
  else m.set(k, [v]);
}

function assigneeView(ix: TaskIndex, value: string): AssigneeView {
  if (value === "me") return { value, kind: "me", name: "Me" };
  const ref = personRef(value);
  if (!ref) return { value, kind: "person", name: value };
  const name = ref.kind === "agent" ? ix.agentName(ref.id) : ix.squads.get(ref.id);
  return { value, kind: ref.kind, id: ref.id, name: name ?? (ref.kind === "agent" ? "Removed agent" : "Removed squad"), ...(name === undefined ? { missing: true as const } : {}) };
}

function execution(store: WorkspaceStore, run: Rec<RunData>, request: boolean, forced?: ExecutionVia): ExecutionView {
  const a = typeof run.data.assignee === "string" ? run.data.assignee : "";
  const flow = parseWorkflowAssignee(a);
  const via: ExecutionVia = forced ?? (request ? "request" : a.startsWith(COMMENT_ASSIGNEE) ? "comment" : a.startsWith(WORKFLOW_ASSIGNEE) ? "workflow" : personRef(a) ? "field" : "other");
  const resultBlock = taskResultBlockID(run.id);
  return {
    runID: run.id, status: run.data.status, agentID: run.data.agentID, via, title: run.data.title || run.name, startedAtMs: toMs(run.data.startedAt),
    ...(run.data.squadID ? { squadID: run.data.squadID } : {}),
    ...(flow ? { workflowStatusID: flow.statusID } : {}),
    ...(run.data.endedAt !== undefined ? { endedAtMs: toMs(run.data.endedAt) } : {}),
    ...(run.data.result ? { result: clip(run.data.result) } : {}),
    ...(!request && store.blocks.has(resultBlock) ? { resultBlockID: resultBlock } : {}),
  };
}

const byNewest = (a: ExecutionView, b: ExecutionView) => b.startedAtMs - a.startedAtMs || (a.runID < b.runID ? 1 : -1);

/** Phase einer Zeile aus ihrer Status-Gruppe (0 offen, 1 in Arbeit, 2 abgeschlossen) und dem Namen der Option. */
export function rowPhase(status: PropertySchema | undefined, optionID: string | undefined): TaskPhase {
  if (!status || !optionID) return "open";
  const groups = status.statusGroups ?? [];
  const g = groups.findIndex((x) => x.optionIDs.includes(optionID));
  const name = status.options?.find((o) => o.id === optionID)?.name.trim().toLowerCase() ?? "";
  if (g < 0 || g === 0) return "open";
  if (g === groups.length - 1) return /^(cancel+ed|canceled|abgebrochen|verworfen)$/.test(name) ? "cancelled" : "done";
  return /review|prüf/.test(name) ? "review" : "active";
}

export function requestPhase(s: RequestState): TaskPhase {
  switch (s) {
    case "received": case "understanding": case "executing": case "delegated": return "active";
    case "question": case "proposal": return "waiting";
    case "done": return "done";
    case "failed": return "failed";
    case "filed": case "undone": return "cancelled";
  }
}

/** Erste Personen-Spalte und erste Auswahl „Project“ eines Trackers. */
const projectProperty = (db: Database) => db.properties.find((p) => p.type === "select" && /^(project|projekt)$/i.test(p.name.trim()));

/** Gewählte Option einer Spalte (Status oder Auswahl). */
function optionOf(row: Block, p: PropertySchema | undefined, cases: readonly string[]): string | undefined {
  const c = p ? valueCase(row.values?.[p.id]) : undefined;
  return c && cases.includes(c[0]) && typeof c[1] === "string" ? c[1] : undefined;
}
const STATUS_CASES = ["status", "select"], PROJECT_CASES = ["select"];

/** Phase einer Zeile; je Tracker und Option nur einmal gerechnet. */
function phaseOf(ix: TaskIndex, row: Block, db: Database): TaskPhase {
  const { status, phases } = ix.columnsOf(db);
  const option = optionOf(row, status, STATUS_CASES);
  let phase = phases.get(option);
  if (phase === undefined) phases.set(option, (phase = rowPhase(status, option)));
  return phase;
}

/** Projekt-Option einer Zeile, sofern es die Option (noch) gibt. */
function projectOptionOf(ix: TaskIndex, row: Block, db: Database) {
  const pp = ix.columnsOf(db).project;
  const id = optionOf(row, pp, PROJECT_CASES);
  return id === undefined ? undefined : pp?.options?.find((o) => o.id === id);
}

export function rowView(ix: TaskIndex, row: Block, db: Database): TaskView {
  const store = ix.store;
  const { status, due: dueID, project: pp, persons } = ix.columnsOf(db);
  const statusID = optionOf(row, status, STATUS_CASES);
  const statusName = statusID ? status?.options?.find((o) => o.id === statusID)?.name : undefined;
  const assignees: AssigneeView[] = [];
  for (const p of persons) {
    const c = valueCase(row.values?.[p.id]);
    if (c?.[0] !== "person" || !Array.isArray(c[1])) continue;
    for (const v of c[1] as unknown[]) if (typeof v === "string" && !assignees.some((x) => x.value === v)) assignees.push(assigneeView(ix, v));
  }
  const due = dueID ? (row.values?.[dueID] as { date?: { _0?: { start: number } } } | undefined)?.date?._0?.start : undefined;
  const option = projectOptionOf(ix, row, db);
  return {
    ref: { kind: "row", id: row.id }, title: plainText(row.text).trim(), phase: phaseOf(ix, row, db),
    ...(statusID ? { status: { id: statusID, name: statusName ?? "" } } : {}),
    databaseID: db.id, assignees,
    ...(typeof due === "number" ? { dueMs: toMs(due) } : {}),
    ...(pp && option ? { project: { kind: "option" as const, databaseID: db.id, propertyID: pp.id, optionID: option.id, name: option.name } } : {}),
    executions: (ix.runsByRow.get(row.id) ?? []).map((r) => execution(store, r, false)).sort(byNewest),
    createdAtMs: toMs(row.createdAt), updatedAtMs: toMs(row.updatedAt),
  };
}

export function requestView(ix: TaskIndex, t: Rec<TaskData>): TaskView {
  return {
    ref: { kind: "request", id: t.id }, title: (t.data.input ?? t.name).trim(), phase: untouchedIssue(t.data) ? "open" : requestPhase(t.data.state), status: { id: t.data.state, name: t.data.state },
    assignees: [{ value: `agent:${MAIN_AGENT_ID}`, kind: "agent", id: MAIN_AGENT_ID, name: "Main agent" }],
    ...(t.data.projectID ? { agentProjectID: t.data.projectID } : {}),
    executions: (ix.runsByRequest.get(t.id) ?? []).map((r) => execution(ix.store, r, true)).sort(byNewest),
    createdAtMs: toMs(t.createdAt), updatedAtMs: toMs(t.updatedAt),
  };
}

/** Lauf und alle Läufe darunter (`parentID`), ohne Zyklen. */
function subtree(ix: TaskIndex, root: Rec<RunData>): Rec<RunData>[] {
  const out: Rec<RunData>[] = [];
  const seen = new Set<string>();
  const stack = [root];
  while (stack.length) {
    const r = stack.pop()!;
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    out.push(r);
    stack.push(...(ix.children.get(r.id) ?? []));
  }
  return out;
}

export function assignmentView(ix: TaskIndex, root: Rec<RunData>): TaskView {
  const runs = subtree(ix, root);
  const latest = runs.reduce((a, b) => (b.data.startedAt > a.data.startedAt ? b : a), root);
  // In einem Squad darf die jüngste Rückgabe ihre noch offenen Geschwister nicht verdecken.
  const statuses = new Set(runs
    .filter((r) => !ix.children.get(r.id)?.some((c) => r.data.endedAt !== undefined && c.data.startedAt >= r.data.endedAt))
    .map((r) => r.data.status));
  const st = (["needsYou", "running", "queued", "failed", "cancelled"] as const).find((status) => statuses.has(status)) ?? latest.data.status;
  const phase: TaskPhase = st === "queued" ? "open" : st === "running" ? "active" : st === "needsYou" ? "waiting" : st === "done" ? "done" : st === "failed" ? "failed" : "cancelled";
  const who = root.data.squadID && root.data.assignee === `squad:${root.data.squadID}` ? `squad:${root.data.squadID}` : `agent:${root.data.agentID}`;
  return {
    ref: { kind: "assignment", id: root.id }, title: (root.data.title || root.name).trim(), phase, status: { id: st, name: st },
    assignees: [assigneeView(ix, who)],
    ...(root.data.projectID ? { agentProjectID: root.data.projectID } : {}),
    executions: runs.map((r) => execution(ix.store, r, false, r.id === root.id ? "assignment" : "followUp")).sort(byNewest),
    createdAtMs: toMs(root.data.startedAt), updatedAtMs: Math.max(...runs.map((r) => toMs(r.data.endedAt ?? r.data.startedAt))),
  };
}

/**
 * Zu welcher Aufgabe oder welchem Auftrag gehört ein Lauf? Folgt `parentID` nach oben (Nachfragen, Weitergaben im
 * Squad). `undefined`: Chat, Routine, Plan, externer Lauf, Rückfrage – Ausführungen ohne Aufgabe.
 */
export function taskOfRun(ix: TaskIndex, runID: string): TaskRef | undefined {
  const seen = new Set<string>();
  let r = ix.runsByID.get(runID);
  while (r && !seen.has(r.id)) {
    seen.add(r.id);
    if (typeof r.data.taskRowID === "string") return { kind: "row", id: r.data.taskRowID };
    if (typeof r.data.taskID === "string") return { kind: "request", id: r.data.taskID };
    if (typeof r.data.parentID !== "string") return isAssignmentRoot(r.data) ? { kind: "assignment", id: r.id } : undefined;
    r = ix.runsByID.get(r.data.parentID);
  }
  return undefined;
}

/** Eine Aufgabe oder ein Auftrag; `undefined`, wenn es sie nicht (mehr) gibt. */
export function getTask(store: WorkspaceStore, ref: TaskRef, ix = new TaskIndex(store)): TaskView | undefined {
  if (ref.kind === "row") {
    const row = store.blocks.get(ref.id);
    const db = taskRowDatabase(store, row);
    return row && db ? rowView(ix, row, db) : undefined;
  }
  if (ref.kind === "assignment") {
    const r = ix.runsByID.get(ref.id);
    return r && isAssignmentRoot(r.data) ? assignmentView(ix, r) : undefined;
  }
  const t = ix.requests.find((x) => x.id === ref.id);
  return t ? requestView(ix, t) : undefined;
}

/** Datenbanken aller Aufgaben-Tracker (nicht im Papierkorb). */
export function taskTrackers(store: WorkspaceStore): Database[] {
  const out: Database[] = [];
  for (const db of store.databases.values()) {
    const b = store.blocks.get(db.blockID);
    if (isTaskTracker(b) && !isTrashed(store, db.blockID)) out.push(db);
  }
  return out;
}

export interface TaskQuery {
  /** Welche Arten; Standard alle drei. */
  kinds?: readonly TaskRef["kind"][];
  /** Nur dieser Tracker. */
  databaseID?: string;
  phases?: readonly TaskPhase[];
  /** Personen-Wert wie gespeichert („me“, `agent:<id>`, `squad:<id>`). */
  assignee?: string;
  /** Auswahl-Option „Project“. */
  projectOptionID?: string;
  /** Höchstens so viele (Standard 200, höchstens 1000). */
  limit?: number;
}

export interface TaskList {
  items: TaskView[];
  /** Mehr Treffer, als `limit` zuließ. */
  truncated: boolean;
}

/**
 * Aufgaben und Aufträge, zuletzt geändert zuerst. Liest die Workspace-Wurzel einmal (TaskIndex) und die Zeilen der
 * Tracker; keine Zeile fremder Datenbanken.
 */
export function listTasks(store: WorkspaceStore, q: TaskQuery = {}, ix = new TaskIndex(store)): TaskList {
  const kinds = new Set(q.kinds ?? ["row", "request", "assignment"]);
  const phases = q.phases ? new Set(q.phases) : undefined;
  const limit = Math.max(1, Math.min(q.limit ?? 200, 1000));
  // Von einer Zeile werden erst nur Kennung und Zeit gebraucht (sortieren, abschneiden); ihr Bild entsteht danach, nur
  // für die Treffer innerhalb von `limit`.
  const out: { id: string; updatedAtMs: number; view: () => TaskView }[] = [];
  const add = (v: TaskView) => out.push({ id: v.ref.id, updatedAtMs: v.updatedAtMs, view: () => v });
  if (kinds.has("row")) {
    for (const db of taskTrackers(store)) {
      if (q.databaseID && db.id !== q.databaseID) continue;
      for (const row of rowsOf(store, db.id)) {
        if (row.trashedAt !== undefined || row.props?.isTemplate === true) continue;
        if (phases && !phases.has(phaseOf(ix, row, db))) continue;
        if (q.projectOptionID && projectOptionOf(ix, row, db)?.id !== q.projectOptionID) continue;
        if (!q.assignee) { out.push({ id: row.id, updatedAtMs: toMs(row.updatedAt), view: () => rowView(ix, row, db) }); continue; }
        const v = rowView(ix, row, db);
        if (v.assignees.some((a) => a.value === q.assignee)) add(v);
      }
    }
  }
  if (kinds.has("request") && !q.databaseID && !q.projectOptionID) {
    for (const t of ix.requests) {
      const v = requestView(ix, t);
      if (phases && !phases.has(v.phase)) continue;
      if (q.assignee && q.assignee !== `agent:${MAIN_AGENT_ID}`) continue;
      add(v);
    }
  }
  if (kinds.has("assignment") && !q.databaseID && !q.projectOptionID) {
    for (const r of ix.assignments) {
      const v = assignmentView(ix, r);
      if (phases && !phases.has(v.phase)) continue;
      if (q.assignee && !v.assignees.some((a) => a.value === q.assignee)) continue;
      add(v);
    }
  }
  out.sort((a, b) => b.updatedAtMs - a.updatedAtMs || (a.id < b.id ? -1 : 1));
  return { items: out.slice(0, limit).map((x) => x.view()), truncated: out.length > limit };
}
