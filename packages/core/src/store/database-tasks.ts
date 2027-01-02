// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Aufgaben-Tracker, Läufe der Agenten und Wiederholung (Herkunft siehe database-ops.ts). Eigene Datei, weil der
// Store-Worker sie vor dem ersten Bild nicht braucht.
import { ZERO_STAMP, type Stamp } from "../hlc.js";
import type { Block, Database, PropertySchema, RichText } from "../model/records.js";
import { isTaskTracker, TASK_TRACKER_KIND } from "../model/task-tracker.js";
import { keysBetween } from "../sortkeys.js";
import { databaseOfRow, enumCase, TITLE_PROPERTY_ID } from "../query/rows.js";
import { newID } from "./conversion.js";
import { keyOf, type WorkspaceStore } from "./store.js";
import { updDB, newView, newBlock, type InsertPosition, sortKeyIn } from "./database-tx.js";
import { pv, uniquePropertyName, type CreatedDatabase, setValue } from "./database-ops.js";

/** Prioritäten des Aufgaben-Trackers, wichtigste zuerst (Reihenfolge der Optionen = Sortierung). */
export const TASK_PRIORITIES: readonly { name: string; color: string }[] = [
  { name: "Urgent", color: "red" }, { name: "High", color: "orange" }, { name: "Medium", color: "yellow" }, { name: "Low", color: "gray" },
];

export interface CreatedTaskTracker extends CreatedDatabase {
  /** Property-IDs, damit Aufrufer Zeilen füllen können. */
  properties: { status: string; priority: string; start: string; due: string; project: string; assignee: string; blockedBy: string; parent: string; subtasks: string };
  /** Alle Ansichten in ihrer Reihenfolge: All tasks, Board, Gantt, By project, Calendar. */
  viewIDs: string[];
}

/** Status einer Aufgabe (Elija 11.12.2026, Vorbild Macro), in der Reihenfolge der Board-Spalten; `group` = Statusgruppe. */
export const TASK_STATUSES: readonly { name: string; color: string; group: 0 | 1 | 2 }[] = [
  { name: "Not started", color: "default", group: 0 }, { name: "In progress", color: "blue", group: 1 }, { name: "In review", color: "purple", group: 1 },
  { name: "Completed", color: "green", group: 2 }, { name: "Canceled", color: "gray", group: 2 },
];
const TASK_STATUS_GROUPS: readonly { name: string; color: string }[] = [{ name: "To-do", color: "gray" }, { name: "In progress", color: "blue" }, { name: "Complete", color: "green" }];

/** Feste Kennungen des einen Trackers je Workspace (Bereich „Tasks“): zwei Geräte legen dieselben Records an, Sync führt sie zusammen. */
const wsTaskID = (n: number) => "00000000-0000-4000-8000-00007A5C" + n.toString(16).toUpperCase().padStart(4, "0");
export const WORKSPACE_TASKS_BLOCK_ID = wsTaskID(1);
export const WORKSPACE_TASKS_DATABASE_ID = wsTaskID(2);
/** „All tasks“ im Tracker des Bereichs (die erste fortlaufende Kennung einer Ansicht). */
export const WORKSPACE_TASKS_LIST_ID = wsTaskID(0x15);
/** „Blocked by“ im Tracker des Bereichs: eigene feste Kennung außerhalb der fortlaufenden, damit nichts verrutscht. */
const WORKSPACE_TASKS_BLOCKED_BY_ID = wsTaskID(0x100);
export const TASK_BLOCKED_BY = "Blocked by";
/** Unteraufgaben: eine Relation in beide Richtungen auf den Tracker selbst (wie Sub-items), feste Kennungen im Bereich. */
export const TASK_PARENT = "Parent task";
export const TASK_SUBTASKS = "Sub-tasks";
const WORKSPACE_TASKS_PARENT_ID = wsTaskID(0x101);
const WORKSPACE_TASKS_SUBTASKS_ID = wsTaskID(0x102);

/** Die beiden Spalten für Unteraufgaben (Oberaufgabe ↔ Unteraufgaben), aufeinander bezogen. */
function subtaskProperties(databaseID: string, ids: { parent: string; subtasks: string }): [PropertySchema, PropertySchema] {
  return [
    { id: ids.parent, name: TASK_PARENT, type: "relation", relation: { databaseID, syncedPropertyID: ids.subtasks } },
    { id: ids.subtasks, name: TASK_SUBTASKS, type: "relation", relation: { databaseID, syncedPropertyID: ids.parent } },
  ];
}

/** Spalte „Sub-tasks“ eines Trackers (oder undefined). */
export function subtasksProperty(db: Database | undefined): PropertySchema | undefined {
  return db?.properties.find((p) => p.type === "relation" && p.name === TASK_SUBTASKS && p.relation?.databaseID === db.id && p.relation.syncedPropertyID !== undefined);
}

/**
 * Abhängigkeiten (Elija 11.12.2026, Gantt wie Macro): die Relation einer Datenbank auf sich selbst – „diese Zeile
 * wartet auf jene“. Die Zeitleiste zeichnet daraus Pfeile. Gibt es mehrere, gilt die erste.
 */
export function dependencyProperty(db: Database | undefined): PropertySchema | undefined {
  // Zwei-Wege-Relationen (Unteraufgaben, Eltern/Kind) sind keine Abhängigkeiten; „Blocked by“ geht vor.
  const self = db?.properties.filter((p) => p.type === "relation" && p.relation?.databaseID === db.id && p.relation.syncedPropertyID === undefined) ?? [];
  return self.find((p) => p.name === TASK_BLOCKED_BY) ?? self[0];
}

/**
 * Aufgaben-Tracker (Elija 11.12.2026: Tasks mit Prioritäten, nach Projekten unterteilt; Stand wie Macro): eine gewöhnliche
 * Datenbank „Tasks“ mit Status (fünf Stufen), Priorität, Beginn, Fälligkeit, Projekt und Zuständigen (Personen: „me“,
 * `agent:<id>`, `squad:<id>`), dazu Liste, Board nach Status, Gantt (Beginn bis Fälligkeit), Board nach Projekt und
 * Kalender. Nur vorhandene Record-Formen, eine Transaktion. `workspace`: der eine Tracker des Bereichs „Tasks“ mit
 * festen Kennungen. `stamp`: alle Records tragen diesen Stempel statt des nächsten der Uhr.
 */
export function createTaskTracker(store: WorkspaceStore, opts: { parent: string; title?: RichText; position?: InsertPosition; undoable?: boolean; workspace?: boolean; stamp?: Stamp }): CreatedTaskTracker {
  const stamped = opts.stamp ? { stamp: opts.stamp } : {};
  return store.transact("New task tracker", (tx) => {
    const t = store.now();
    let n = 2;
    const id = opts.workspace ? () => wsTaskID(++n) : newID;
    const blockID = opts.workspace ? WORKSPACE_TASKS_BLOCK_ID : newID();
    const status: PropertySchema = { id: id(), name: "Status", type: "status" };
    status.options = TASK_STATUSES.map((o) => ({ id: id(), name: o.name, color: o.color }));
    status.statusGroups = TASK_STATUS_GROUPS.map((g, i) => ({ id: id(), name: g.name, color: g.color, optionIDs: status.options!.filter((_, k) => TASK_STATUSES[k]!.group === i).map((o) => o.id) }));
    const priority: PropertySchema = { id: id(), name: "Priority", type: "select" };
    priority.options = TASK_PRIORITIES.map((o) => ({ id: id(), name: o.name, color: o.color }));
    const start: PropertySchema = { id: id(), name: "Start", type: "date" };
    const due: PropertySchema = { id: id(), name: "Due", type: "date" };
    const project: PropertySchema = { id: id(), name: "Project", type: "select", options: [] };
    const assignee: PropertySchema = { id: id(), name: "Assignee", type: "person" };
    const databaseID = opts.workspace ? WORKSPACE_TASKS_DATABASE_ID : newID();
    const blockedBy: PropertySchema = { id: opts.workspace ? WORKSPACE_TASKS_BLOCKED_BY_ID : newID(), name: TASK_BLOCKED_BY, type: "relation", relation: { databaseID } };
    const [parent, subtasks] = subtaskProperties(databaseID, opts.workspace ? { parent: WORKSPACE_TASKS_PARENT_ID, subtasks: WORKSPACE_TASKS_SUBTASKS_ID } : { parent: newID(), subtasks: newID() });
    const db: Database = {
      id: databaseID, blockID, title: opts.title ?? "Tasks", createdAt: t, updatedAt: t, stamp: { ...ZERO_STAMP }, ...stamped,
      properties: [{ id: TITLE_PROPERTY_ID, name: "Name", type: "title" }, status, priority, due, project, assignee, start, blockedBy, parent, subtasks],
    };
    tx.put({ kind: "database", data: db });
    const keys = keysBetween(5, undefined, undefined);
    const byPriority = [{ propertyID: priority.id, ascending: true }, { propertyID: due.id, ascending: true }];
    const view = (name: string, type: string, i: number) => {
      const v = newView(store, db.id, blockID, name, type, keys[i]!);
      if (opts.workspace) v.id = id();
      return v;
    };
    const all = view("All tasks", "table", 0);
    all.sorts = byPriority;
    const show = (...ids: string[]) => db.properties.map((p) => ({ id: p.id, visible: ids.includes(p.id) }));
    // Breiten so, dass alle sechs Spalten bei 1280 px ohne Schieben zu sehen sind.
    const widths: Record<string, number> = { [TITLE_PROPERTY_ID]: 260, [status.id]: 120, [priority.id]: 110, [due.id]: 120, [project.id]: 130, [assignee.id]: 160 };
    const columns = show(TITLE_PROPERTY_ID, status.id, priority.id, due.id, project.id, assignee.id);
    if (opts.workspace) {
      const [owner] = columns.splice(columns.findIndex(p => p.id === assignee.id), 1);
      columns.splice(columns.findIndex(p => p.id === status.id) + 1, 0, owner!);
    }
    all.properties = columns.map((p) => (widths[p.id] ? { ...p, width: widths[p.id]! } : p));
    const board = view("Board", "board", 1);
    // Jede Aufgabe hat einen Status: die leere Spalte bleibt zu (wie in der Startvorlage „Tasks“).
    board.groupBy = { propertyID: status.id, hiddenGroups: [""] };
    board.sorts = byPriority;
    board.properties = show(TITLE_PROPERTY_ID, priority.id, due.id, assignee.id);
    const gantt = view("Gantt", "timeline", 2);
    gantt.datePropertyID = start.id;
    gantt.endDatePropertyID = due.id;
    const projects = view("By project", "board", 3);
    projects.groupBy = { propertyID: project.id };
    projects.sorts = byPriority;
    projects.properties = show(TITLE_PROPERTY_ID, status.id, priority.id, assignee.id);
    const calendar = view("Calendar", "calendar", 4);
    calendar.datePropertyID = due.id;
    const views = [all, board, gantt, projects, calendar];
    for (const v of views) tx.put({ kind: "view", data: { ...v, ...stamped } });
    const block = newBlock(store, { type: "databasePage", parent: opts.parent, sk: sortKeyIn(store, opts.parent, opts.position) });
    block.id = blockID;
    block.props = { databaseID: db.id, viewIDs: views.map((v) => v.id), tracker: TASK_TRACKER_KIND };
    tx.put({ kind: "block", data: { ...block, ...stamped } });
    return { blockID, databaseID: db.id, viewID: all.id, viewIDs: views.map((v) => v.id), properties: { status: status.id, priority: priority.id, start: start.id, due: due.id, project: project.id, assignee: assignee.id, blockedBy: blockedBy.id, parent: parent.id, subtasks: subtasks.id } };
  }, opts.stamp ? { keepStamps: true } : { undoable: opts.undoable ?? true });
}

/**
 * Der Tracker des Bereichs „Tasks“: gibt es ihn (auch im Papierkorb), bleibt er, wie er ist; sonst wird er oben im
 * Workspace angelegt (nicht rückgängig zu machen, wie der Eingang). `undefined`: die Kennung ist anders belegt.
 */
export function ensureWorkspaceTasks(store: WorkspaceStore): { blockID: string; databaseID: string; created: boolean } | undefined {
  const b = store.blocks.get(WORKSPACE_TASKS_BLOCK_ID);
  if (b) {
    const db = b.props?.databaseID === WORKSPACE_TASKS_DATABASE_ID ? store.databases.get(WORKSPACE_TASKS_DATABASE_ID) : undefined;
    if (!db) return undefined;
    // Tracker von vor den Abhängigkeiten: die eine Spalte kommt dazu (wie von Hand angelegt, feste Kennung – zwei
    // Geräte legen dieselbe an). Sonst bleibt alles, wie es ist; Zeilen und Ansichten werden nicht angefasst.
    const needsDep = !dependencyProperty(db), needsSub = !subtasksProperty(db) && !db.properties.some((p) => p.id === WORKSPACE_TASKS_PARENT_ID || p.id === WORKSPACE_TASKS_SUBTASKS_ID);
    if ((needsDep || needsSub) && !db.locked) {
      store.transact("Add property", (tx) => updDB(tx, store, db.id, (d) => {
        if (needsDep) d.properties.push({ id: WORKSPACE_TASKS_BLOCKED_BY_ID, name: uniquePropertyName(TASK_BLOCKED_BY, d), type: "relation", relation: { databaseID: d.id } });
        if (needsSub) for (const p of subtaskProperties(d.id, { parent: WORKSPACE_TASKS_PARENT_ID, subtasks: WORKSPACE_TASKS_SUBTASKS_ID })) d.properties.push({ ...p, name: uniquePropertyName(p.name, d) });
      }), { undoable: false });
    }
    return { blockID: b.id, databaseID: WORKSPACE_TASKS_DATABASE_ID, created: false };
  }
  if (store.databases.has(WORKSPACE_TASKS_DATABASE_ID)) return undefined;
  // Legen zwei Geräte (oder Gerät und Server) den Tracker gleichzeitig an, gewinnt je Record der spätere Stempel. Ein leerer
  // Tracker darf dabei nichts überschreiben, was woanders schon dazukam: das Projekt der ersten Aufgabe aus GitHub war sonst
  // weg (26.12.2026). Darum trägt er den ältesten Stempel, jede echte Änderung ist neuer. Nach einem Löschen für immer oder in
  // einer laufenden `atomic`-Transaktion gilt der gewöhnliche Stempel, sonst käme er nicht wieder oder ließe sich nicht zurückdrehen.
  const deleted = store.persistence?.tombstone(keyOf("block", WORKSPACE_TASKS_BLOCK_ID)) ?? store.persistence?.tombstone(keyOf("database", WORKSPACE_TASKS_DATABASE_ID));
  const stamp = deleted || store.inAtomic ? undefined : { millis: 1, counter: 0, node: store.clock.node };
  const c = createTaskTracker(store, { parent: "w", workspace: true, undoable: false, ...(stamp ? { stamp } : {}) });
  return { blockID: c.blockID, databaseID: c.databaseID, created: true };
}

// MARK: Läufe der Agenten als Datenbank (Elija 24.12.2026)
//
// „Diese Runs gehören einfach in eine Datenbank“: jeder Lauf eines Agenten steht als Zeile in einer gewöhnlichen
// Datenbank „Runs“, sein Ergebnis ist der Inhalt der Seite. Der Lauf selbst bleibt der Record `agentRun` (er führt
// aus); die Zeile ist das, was man ansieht, verlinkt, filtert und kommentiert. Feste Kennungen, damit zwei Geräte
// dieselben Records anlegen. Was in die Zeile kommt, steht in `@based/brain` (agents/runRows.ts).
export const RUNS_TRACKER_KIND = "runs";
const wsRunID = (n: number) => "00000000-0000-4000-8000-0000A6E5" + n.toString(16).toUpperCase().padStart(4, "0");
export const WORKSPACE_RUNS_BLOCK_ID = wsRunID(1);
export const WORKSPACE_RUNS_DATABASE_ID = wsRunID(2);
/** Stufen eines Laufs in der Reihenfolge des Boards; `key` ist der Stand am Lauf (`RunStatus`). */
export const RUN_ROW_STATUSES: readonly { key: string; name: string; color: string; group: 0 | 1 | 2 }[] = [
  { key: "queued", name: "Queued", color: "default", group: 0 },
  { key: "needsYou", name: "Needs you", color: "blue", group: 1 }, { key: "running", name: "Working", color: "gray", group: 1 },
  { key: "done", name: "Done", color: "green", group: 2 }, { key: "failed", name: "Failed", color: "red", group: 2 }, { key: "cancelled", name: "Stopped", color: "gray", group: 2 },
];
/** Woher ein Lauf kommt (Auswahl „Source“). */
export const RUN_ROW_SOURCES = ["Home", "Task", "Routine", "Plan", "Assigned"] as const;
export type RunRowSource = (typeof RUN_ROW_SOURCES)[number];
/** Kennungen der Spalten (fest je Workspace). „Task“ entsteht erst mit dem ersten Lauf zu einer Aufgabe des Bereichs. */
export const RUN_ROW_PROPERTIES = {
  status: wsRunID(0x10), agent: wsRunID(0x20), started: wsRunID(0x21), minutes: wsRunID(0x22), cost: wsRunID(0x23),
  source: wsRunID(0x24), task: wsRunID(0x30), follows: wsRunID(0x31), summary: wsRunID(0x32),
} as const;
export const runRowStatusOption = (key: string): string | undefined => {
  const i = RUN_ROW_STATUSES.findIndex((s) => s.key === key);
  return i < 0 ? undefined : wsRunID(0x11 + i);
};
export const runRowSourceOption = (source: RunRowSource): string => wsRunID(0x25 + RUN_ROW_SOURCES.indexOf(source));

/** Ist das der Block der Datenbank „Runs“? */
export const isRunsDatabase = (b: Block | undefined): boolean => b?.props?.tracker === RUNS_TRACKER_KIND;

/**
 * Die Datenbank der Läufe: gibt es sie (auch im Papierkorb), bleibt sie, wie sie ist; sonst wird sie oben im Workspace
 * angelegt (nicht rückgängig zu machen, wie der Tracker des Bereichs „Tasks“). `undefined`: die Kennung ist anders belegt.
 */
export function ensureWorkspaceRuns(store: WorkspaceStore): { blockID: string; databaseID: string; created: boolean } | undefined {
  const b = store.blocks.get(WORKSPACE_RUNS_BLOCK_ID);
  if (b) {
    const ok = b.props?.databaseID === WORKSPACE_RUNS_DATABASE_ID && store.databases.has(WORKSPACE_RUNS_DATABASE_ID);
    return ok ? { blockID: b.id, databaseID: WORKSPACE_RUNS_DATABASE_ID, created: false } : undefined;
  }
  if (store.databases.has(WORKSPACE_RUNS_DATABASE_ID)) return undefined;
  store.transact("New runs database", (tx) => {
    const t = store.now();
    const P = RUN_ROW_PROPERTIES;
    const status: PropertySchema = { id: P.status, name: "Status", type: "status" };
    status.options = RUN_ROW_STATUSES.map((o, i) => ({ id: wsRunID(0x11 + i), name: o.name, color: o.color }));
    status.statusGroups = TASK_STATUS_GROUPS.map((g, i) => ({ id: wsRunID(0x18 + i), name: g.name, color: g.color, optionIDs: status.options!.filter((_, k) => RUN_ROW_STATUSES[k]!.group === i).map((o) => o.id) }));
    const agent: PropertySchema = { id: P.agent, name: "Agent", type: "person" };
    const started: PropertySchema = { id: P.started, name: "Started", type: "date" };
    const minutes: PropertySchema = { id: P.minutes, name: "Minutes", type: "number" };
    const cost: PropertySchema = { id: P.cost, name: "Cost (€)", type: "number" };
    const source: PropertySchema = { id: P.source, name: "Source", type: "select", options: RUN_ROW_SOURCES.map((name) => ({ id: runRowSourceOption(name), name, color: "default" })) };
    // Letzter Stand in einer Zeile (worauf der Lauf wartet, erste Zeile des Ergebnisses): steht auf der Karte im Board.
    const summary: PropertySchema = { id: P.summary, name: "Summary", type: "text" };
    const follows: PropertySchema = { id: P.follows, name: "Follows", type: "relation", relation: { databaseID: WORKSPACE_RUNS_DATABASE_ID } };
    const db: Database = {
      id: WORKSPACE_RUNS_DATABASE_ID, blockID: WORKSPACE_RUNS_BLOCK_ID, title: "Runs", createdAt: t, updatedAt: t, stamp: { ...ZERO_STAMP },
      properties: [{ id: TITLE_PROPERTY_ID, name: "Name", type: "title" }, status, agent, summary, started, minutes, cost, source, follows],
    };
    tx.put({ kind: "database", data: db });
    const keys = keysBetween(2, undefined, undefined);
    const newest = [{ propertyID: started.id, ascending: false }];
    const show = (...ids: string[]) => db.properties.map((p) => ({ id: p.id, visible: ids.includes(p.id) }));
    const board = newView(store, db.id, WORKSPACE_RUNS_BLOCK_ID, "Board", "board", keys[0]!);
    board.id = wsRunID(0x40);
    // Jeder Lauf hat einen Stand: die leere Spalte bleibt zu; Stufen ohne Lauf zeigt das Board nicht.
    board.groupBy = { propertyID: status.id, hiddenGroups: [""], hideEmptyGroups: true };
    board.sorts = newest;
    board.properties = show(TITLE_PROPERTY_ID, agent.id, summary.id);
    const all = newView(store, db.id, WORKSPACE_RUNS_BLOCK_ID, "All runs", "table", keys[1]!);
    all.id = wsRunID(0x41);
    all.sorts = newest;
    const widths: Record<string, number> = { [TITLE_PROPERTY_ID]: 280, [status.id]: 120, [agent.id]: 140, [summary.id]: 260, [started.id]: 150, [minutes.id]: 90, [cost.id]: 90, [source.id]: 110 };
    all.properties = show(TITLE_PROPERTY_ID, status.id, agent.id, summary.id, started.id, minutes.id, cost.id, source.id).map((p) => (widths[p.id] ? { ...p, width: widths[p.id]! } : p));
    for (const v of [board, all]) tx.put({ kind: "view", data: v });
    const block = newBlock(store, { type: "databasePage", parent: "w", sk: sortKeyIn(store, "w", undefined) });
    block.id = WORKSPACE_RUNS_BLOCK_ID;
    block.props = { databaseID: db.id, viewIDs: [board.id, all.id], tracker: RUNS_TRACKER_KIND };
    tx.put({ kind: "block", data: block });
  }, { undoable: false });
  return { blockID: WORKSPACE_RUNS_BLOCK_ID, databaseID: WORKSPACE_RUNS_DATABASE_ID, created: true };
}

/** Spalte „Task“ der Läufe (Relation auf den Tracker des Bereichs „Tasks“): entsteht beim ersten Lauf, der sie braucht. */
export function ensureRunTaskProperty(store: WorkspaceStore): string | undefined {
  const db = store.databases.get(WORKSPACE_RUNS_DATABASE_ID);
  if (!db || !store.databases.has(WORKSPACE_TASKS_DATABASE_ID)) return undefined;
  if (db.properties.some((p) => p.id === RUN_ROW_PROPERTIES.task)) return RUN_ROW_PROPERTIES.task;
  if (db.locked || store.isReadOnly) return undefined;
  store.transact("Add property", (tx) => updDB(tx, store, db.id, (d) => {
    d.properties.push({ id: RUN_ROW_PROPERTIES.task, name: uniquePropertyName("Task", d), type: "relation", relation: { databaseID: WORKSPACE_TASKS_DATABASE_ID } });
  }), { undoable: false });
  return RUN_ROW_PROPERTIES.task;
}

// MARK: Wiederholung von Aufgaben (Abnahme 22.12.2026)
//
// Eine Aufgabe wiederholt sich über ein gewöhnliches Auswahl-Feld „Repeat“ (Daily … Yearly). Das Feld entsteht erst,
// wenn jemand zum ersten Mal eine Wiederholung setzt – kein Tracker wird deshalb ungefragt geändert. Im Tracker des
// Bereichs haben Feld und Optionen feste Kennungen, damit zwei Geräte dasselbe anlegen. Was beim Erledigen passiert,
// steht in `@based/brain` (agents/taskRepeat.ts).
const WORKSPACE_TASKS_REPEAT_ID = wsTaskID(0x103);
export const TASK_REPEAT = "Repeat";
export const TASK_REPEATS = ["Daily", "Weekdays", "Weekly", "Monthly", "Yearly"] as const;
export type TaskRepeat = (typeof TASK_REPEATS)[number];

/** Das Feld, das die Wiederholung trägt: das mit der festen Kennung, sonst ein Auswahl-Feld namens „Repeat“. */
export const repeatProperty = (db: Database): PropertySchema | undefined =>
  db.properties.find((p) => p.type === "select" && p.id === WORKSPACE_TASKS_REPEAT_ID)
  ?? db.properties.find((p) => p.type === "select" && p.name.trim().toLowerCase() === TASK_REPEAT.toLowerCase());

const repeatNamed = (name: string | undefined): TaskRepeat | undefined => TASK_REPEATS.find((r) => r.toLowerCase() === name?.trim().toLowerCase());

/** Wie sich die Zeile wiederholt (nach dem Namen der gewählten Option; andere Namen zählen nicht). */
export function taskRepeat(row: Block, db: Database): TaskRepeat | undefined {
  const p = repeatProperty(db);
  const c = p ? enumCase(row.values?.[p.id]) : undefined;
  return c?.[0] === "select" ? repeatNamed(p!.options?.find((o) => o.id === c[1])?.name) : undefined;
}

/**
 * Wiederholung einer Aufgabe setzen oder (ohne `rule`) entfernen. Nur in Aufgaben-Trackern. Fehlen Feld oder Option,
 * kommen sie dazu (additiv, ein Undo-Schritt mit dem Wert). `false`: keine Aufgabe oder der Tracker ist gesperrt.
 */
export function setTaskRepeat(store: WorkspaceStore, rowID: string, rule: TaskRepeat | undefined): boolean {
  const db = databaseOfRow(store, rowID);
  if (!db || db.locked || store.isReadOnly || !isTaskTracker(store.blocks.get(db.blockID))) return false;
  const existing = repeatProperty(db);
  if (!rule) {
    if (existing && store.blocks.get(rowID)?.values?.[existing.id] !== undefined) setValue(store, rowID, existing.id, null);
    return true;
  }
  const fixed = db.id === WORKSPACE_TASKS_DATABASE_ID;
  const optionID = (r: TaskRepeat) => (fixed ? wsTaskID(0x110 + TASK_REPEATS.indexOf(r)) : newID());
  store.atomic("Repeat task", () => {
    let prop = existing;
    if (!prop) {
      const created: PropertySchema = {
        id: fixed ? WORKSPACE_TASKS_REPEAT_ID : newID(), name: uniquePropertyName(TASK_REPEAT, db), type: "select",
        options: TASK_REPEATS.map((r) => ({ id: optionID(r), name: r, color: "gray" })),
      };
      store.transact("Add property", (tx) => updDB(tx, store, db.id, (d) => { d.properties.push(created); }));
      prop = created;
    }
    let option = prop.options?.find((o) => repeatNamed(o.name) === rule)?.id;
    if (!option) {
      const id = optionID(rule), propID = prop.id;
      store.transact("Add option", (tx) => updDB(tx, store, db.id, (d) => {
        const q = d.properties.find((x) => x.id === propID);
        if (q && !q.options?.some((o) => o.id === id)) q.options = [...(q.options ?? []), { id, name: rule, color: "gray" }];
      }));
      option = id;
    }
    setValue(store, rowID, prop.id, pv("select", option));
  });
  return true;
}

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
/**
 * Der nächste Termin nach `day` („2026-12-22“). Monatlich und jährlich bleibt der Tag des Monats; gibt es ihn nicht
 * (31. → Februar, 29. Februar), gilt der letzte Tag des Monats. `undefined` bei ungültigem Tag.
 */
export function nextRepeatDay(day: string, rule: TaskRepeat): string | undefined {
  const m = DAY_RE.exec(day);
  if (!m) return undefined;
  const y = Number(m[1]), mo = Number(m[2]) - 1, d = Number(m[3]);
  const at = new Date(Date.UTC(y, mo, d));
  if (at.getUTCFullYear() !== y || at.getUTCMonth() !== mo || at.getUTCDate() !== d) return undefined;
  const inMonth = (yy: number, mm: number) => new Date(Date.UTC(yy, mm, Math.min(d, new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate())));
  let next: Date;
  if (rule === "Daily") next = new Date(Date.UTC(y, mo, d + 1));
  else if (rule === "Weekly") next = new Date(Date.UTC(y, mo, d + 7));
  else if (rule === "Weekdays") {
    next = new Date(Date.UTC(y, mo, d + 1));
    while (next.getUTCDay() === 0 || next.getUTCDay() === 6) next = new Date(next.getTime() + 86_400_000);
  } else if (rule === "Monthly") next = inMonth(y + Math.floor((mo + 1) / 12), (mo + 1) % 12);
  else next = inMonth(y + 1, mo);
  return next.toISOString().slice(0, 10);
}
