// BSD-155: Datenbank-Operationen des TS-Kerns, portiert aus BasedCore Store/DatabaseOps.swift,
// Store/RelationIntegrity.swift (BSD-31) und Model/Chart.swift (DashboardConfig). Jede Operation ist genau
// eine Store-Transaktion (ein Undo-Schritt); Reparaturen (Spiegel, Rollups, Ansichten) laufen in derselben.
import { ZERO_STAMP, type Stamp } from "../hlc.js";
import type { Block, Database, DatabaseView, FilterGroup, FilterItem, PropertySchema, PropertyValue, RichText, WireRecord } from "../model/records.js";
import { withoutOrigin } from "../interop/import-origin.js";
import { isTaskTracker, TASK_TRACKER_KIND } from "../model/task-tracker.js";
export { isTaskTracker, TASK_TRACKER_KIND };
import { keyBetween, keysBetween } from "../sortkeys.js";
import { databaseOfRow, enumCase, propertyByName, richPlain, TITLE_PROPERTY_ID, titleProperty } from "../query/engine.js";
import { newID, plainString, propertyConversion } from "./conversion.js";
import { mirrorOf } from "./relations.js";
import { afterRemoteMerge, keyOf, type Tx, type WorkspaceStore } from "./store.js";

export type ViewType = DatabaseView["type"];
export type GroupRule = NonNullable<DatabaseView["groupBy"]>;
export type SortRule = NonNullable<DatabaseView["sorts"]>[number];
export type ChartConfig = NonNullable<DatabaseView["chart"]>;
export type DashboardConfig = NonNullable<DatabaseView["dashboard"]>;
type ViewProperty = NonNullable<DatabaseView["properties"]>[number];
type SelectOption = NonNullable<PropertySchema["options"]>[number];

const TEXT_COLORS = ["default", "gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"] as const;
/** Dashboard: 12 Spalten, höchstens 4 Widgets je Zeile (Swift `DashboardConfig`). */
export const DASHBOARD_COLUMNS = 12;
export const DASHBOARD_MAX_WIDGETS_PER_ROW = 4;
export const WIDGET_TYPES: readonly string[] = ["chart", "table", "board", "list", "gallery", "calendar", "timeline", "map"];

const DEFAULT_VIEW_NAMES: Record<string, string> = {
  table: "Table", board: "Board", list: "List", gallery: "Gallery", calendar: "Calendar", timeline: "Timeline", dashboard: "Dashboard",
};
export const defaultViewName = (type: string) => DEFAULT_VIEW_NAMES[type] ?? type.charAt(0).toUpperCase() + type.slice(1);

// MARK: Werte

type Case = [string, unknown];
/** Gespeicherter Wert im Swift-Enum-Format: `pv("number", 5)` → `{ "number": { "_0": 5 } }`. */
export const pv = (kind: string, value: unknown): PropertyValue => ({ [kind]: { _0: value } }) as PropertyValue;
/** `[fall, wert]` eines gespeicherten Werts (oder `undefined`). */
export const valueCase = (v: PropertyValue | undefined): Case | undefined => enumCase(v);
const relationIDs = (v: PropertyValue | undefined): string[] => {
  const c = enumCase(v);
  return c?.[0] === "relation" && Array.isArray(c[1]) ? (c[1] as string[]) : [];
};

function setRowValue(b: Block, propertyID: string, value: PropertyValue | null | undefined) {
  const values = { ...(b.values ?? {}) };
  if (value == null) delete values[propertyID];
  else values[propertyID] = value;
  if (Object.keys(values).length === 0) delete b.values;
  else b.values = values;
}

// MARK: Lesen

export const propertyOf = (db: Database, id: string): PropertySchema | undefined =>
  db.properties.find((p) => p.id === id) ?? (id === TITLE_PROPERTY_ID ? titleProperty(db) : undefined);
export const propertyNamed = propertyByName;

/** Ansichten (Tabs) eines Datenbank-Blocks nach (sortKey, id); Dashboard-Widgets zählen nicht. */
export function viewsForBlock(store: WorkspaceStore, blockID: string): DatabaseView[] {
  const out: DatabaseView[] = [];
  for (const v of store.views.values()) if (v.blockID === blockID && v.widgetOf === undefined) out.push(v);
  return out.sort((a, b) => (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Sichtbare Properties einer Ansicht in Anzeigereihenfolge (Swift `visiblePropertyIDs`). */
export function visiblePropertyIDs(view: DatabaseView, db: Database): string[] {
  const configured = view.properties ?? [];
  const ids = configured.filter((p) => p.visible).map((p) => p.id).filter((id) => propertyOf(db, id) !== undefined);
  const known = new Set(configured.map((p) => p.id));
  for (const p of db.properties) if (!known.has(p.id) && ((view.type === "table" && !p.hideByDefault) || p.type === "title") && !ids.includes(p.id)) ids.push(p.id);
  const title = titleProperty(db).id;
  if (!ids.includes(title)) ids.unshift(title);
  return ids;
}

/** Alle Zeilen (auch Papierkorb und Vorlagen) – für schemaweite Änderungen (BSD-122). */
const allRows = (store: WorkspaceStore, databaseID: string): Block[] =>
  store.children("d:" + databaseID).flatMap((id) => store.blocks.get(id) ?? []);

export function uniquePropertyName(name: string, db: Database): string {
  let candidate = name;
  for (let n = 2; propertyNamed(db, candidate); n++) candidate = `${name} ${n}`;
  return candidate;
}

// MARK: Tx-Helfer

function updDB(tx: Tx, store: WorkspaceStore, id: string, f: (d: Database) => void) {
  const d = store.databases.get(id);
  if (!d) return;
  const c = structuredClone(d);
  f(c);
  tx.put({ kind: "database", data: c });
}
function updView(tx: Tx, store: WorkspaceStore, id: string, f: (v: DatabaseView) => void) {
  const v = store.views.get(id);
  if (!v) return;
  const c = structuredClone(v);
  f(c);
  tx.put({ kind: "view", data: c });
}
function updProp(tx: Tx, store: WorkspaceStore, databaseID: string, propertyID: string, f: (p: PropertySchema) => void) {
  updDB(tx, store, databaseID, (d) => {
    const p = d.properties.find((x) => x.id === propertyID);
    if (p) f(p);
  });
}

function newView(store: WorkspaceStore, databaseID: string, blockID: string, name: string, type: string, sortKey: string): DatabaseView {
  const t = store.now();
  return { id: newID(), databaseID, blockID, name, type, sortKey, createdAt: t, updatedAt: t, stamp: { ...ZERO_STAMP } };
}
function newBlock(store: WorkspaceStore, init: Pick<Block, "type" | "parent" | "sk"> & Partial<Block>): Block {
  const t = store.now();
  const b: Block = { id: newID(), createdAt: t, updatedAt: t, ...init };
  if (store.userID != null && b.createdBy === undefined) b.createdBy = store.userID;
  return b;
}
const newProperty = (name: string, type: string): PropertySchema => ({ id: newID(), name, type });

function statusDefaults(p: PropertySchema) {
  const a = { id: newID(), name: "Not started", color: "default" }, b = { id: newID(), name: "In progress", color: "blue" }, c = { id: newID(), name: "Done", color: "green" };
  p.options = [a, b, c];
  p.statusGroups = [
    { id: newID(), name: "To-do", color: "gray", optionIDs: [a.id] },
    { id: newID(), name: "In progress", color: "blue", optionIDs: [b.id] },
    { id: newID(), name: "Complete", color: "green", optionIDs: [c.id] },
  ];
}
/** Neue Property mit sinnvollen Vorgaben je Typ (Status mit Gruppen, Formel leer). */
function makeProperty(name: string, type: string): PropertySchema {
  const p = newProperty(name, type);
  if (type === "status") statusDefaults(p);
  if (type === "select" || type === "multiSelect") p.options = [];
  if (type === "formula") p.formula = "";
  return p;
}

/** Position eines neuen Kinds: Ende (Standard), vor oder nach einem Geschwister. */
export type InsertPosition = { before: string } | { after: string } | "end" | "start";
function sortKeyIn(store: WorkspaceStore, parent: string, pos: InsertPosition = "end"): string {
  const kids = store.children(parent);
  const sk = (id: string | undefined) => (id ? store.blocks.get(id)?.sk : undefined);
  if (pos === "end") return keyBetween(sk(kids[kids.length - 1]), undefined);
  if (pos === "start") return keyBetween(undefined, sk(kids[0]));
  const anchor = "before" in pos ? pos.before : pos.after;
  const i = kids.indexOf(anchor);
  if (i < 0) return keyBetween(sk(kids[kids.length - 1]), undefined);
  return "before" in pos ? keyBetween(sk(kids[i - 1]), sk(anchor)) : keyBetween(sk(anchor), sk(kids[i + 1]));
}

// MARK: Datenbank anlegen

export interface CreatedDatabase {
  blockID: string;
  databaseID: string;
  viewID: string;
}

/** Datenbank inline (im Seiteninhalt) oder als ganze Seite, mit einer ersten Ansicht und Beispielzeilen. */
export function createDatabase(store: WorkspaceStore, opts: { parent: string; title?: RichText; inline?: boolean; viewType?: string; sampleRows?: number; position?: InsertPosition; blockID?: string; undoable?: boolean }): CreatedDatabase {
  const viewType = opts.viewType ?? "table";
  return store.transact("New database", (tx) => {
    const t = store.now();
    const blockID = opts.blockID ?? newID();
    const props: PropertySchema[] = [{ id: TITLE_PROPERTY_ID, name: "Name", type: "title" }];
    let groupBy: string | undefined, dateProp: string | undefined;
    if (viewType === "board") {
      const s = makeProperty("Status", "status");
      props.push(s);
      groupBy = s.id;
    } else if (viewType === "calendar" || viewType === "timeline") {
      const d = newProperty("Date", "date");
      props.push(d, makeProperty("Tags", "multiSelect"));
      dateProp = d.id;
    } else props.push(makeProperty("Tags", "multiSelect"));
    const db: Database = { id: newID(), blockID, title: opts.title ?? "", properties: props, createdAt: t, updatedAt: t, stamp: { ...ZERO_STAMP } };
    tx.put({ kind: "database", data: db });
    const view = newView(store, db.id, blockID, defaultViewName(viewType), viewType, keyBetween(undefined, undefined));
    if (groupBy) view.groupBy = { propertyID: groupBy };
    if (dateProp) view.datePropertyID = dateProp;
    if (viewType === "gallery") view.cardCover = { pageContent: {} };
    tx.put({ kind: "view", data: view });
    const block = newBlock(store, { type: opts.inline ? "databaseInline" : "databasePage", parent: opts.parent, sk: sortKeyIn(store, opts.parent, opts.position) });
    block.id = blockID;
    block.props = { databaseID: db.id, viewIDs: [view.id] };
    tx.put({ kind: "block", data: block });
    const n = opts.sampleRows ?? 0;
    if (n > 0 && viewType !== "calendar" && viewType !== "timeline") {
      for (const k of keysBetween(n, undefined, undefined)) tx.put({ kind: "block", data: newBlock(store, { type: "page", parent: "d:" + db.id, sk: k }) });
    }
    return { blockID, databaseID: db.id, viewID: view.id };
  }, { undoable: opts.undoable ?? true });
}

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

// MARK: Erledigt (Telefon, 22.12.2026)

/** Was in dieser Datenbank „erledigt“ heißt: das Statusfeld mit seiner letzten Gruppe. Ohne Statusgruppen gibt es kein Erledigt. */
export interface Completion { property: PropertySchema; done: string; open: string | undefined; doneIDs: readonly string[] }
export function completionOf(db: Database | undefined): Completion | undefined {
  const property = db?.properties.find((p) => p.type === "status");
  const groups = property?.statusGroups ?? [];
  const last = groups.at(-1), done = last?.optionIDs[0];
  return property && groups.length > 1 && done ? { property, done, open: groups[0]?.optionIDs[0], doneIDs: last!.optionIDs } : undefined;
}
export function isCompleted(row: Block, c: Completion): boolean {
  const v = valueCase(row.values?.[c.property.id]);
  return v?.[0] === "status" && c.doneIDs.includes(v[1] as string);
}
/** Erledigen und wieder öffnen; wieder geöffnet steht die Zeile auf der ersten Stufe. */
export function setCompleted(store: WorkspaceStore, rowID: string, c: Completion, done: boolean) {
  setValue(store, rowID, c.property.id, done ? pv("status", c.done) : c.open ? pv("status", c.open) : null);
}

/**
 * Eine sortierte Ansicht auf „von Hand“ stellen: Die Zeilen behalten die Reihenfolge, die man gerade sieht (`order`),
 * die Sortierung der Ansicht fällt weg. Ein Undo-Schritt. Geschrieben werden nur Zeilen, die dafür ihren Platz wechseln.
 */
export function sortByHand(store: WorkspaceStore, viewID: string, order: readonly string[]) {
  const rows = order.flatMap((id) => store.blocks.get(id) ?? []);
  const keys = rows.map((r) => r.sk).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const distinct = new Set(keys).size === keys.length ? keys : keysBetween(rows.length, undefined, undefined);
  store.transact("Sort by hand", (tx) => {
    rows.forEach((r, i) => { if (r.sk !== distinct[i]) tx.update(r.id, (b) => { b.sk = distinct[i]!; }); });
    updView(tx, store, viewID, (v) => { delete v.sorts; });
  });
}

/** „Linked view of database“: ein Block, der eine bestehende Datenbank mit eigenen Ansichten zeigt. */
export function createLinkedView(store: WorkspaceStore, databaseID: string, parent: string, type = "table", opts: { blockID?: string; position?: InsertPosition; undoable?: boolean } = {}): { blockID: string; viewID: string } | undefined {
  const source = store.databases.get(databaseID);
  if (!source) return undefined;
  return store.transact("Linked view", (tx) => {
    const blockID = opts.blockID ?? newID();
    const view = newView(store, databaseID, blockID, defaultViewName(type), type, keyBetween(undefined, undefined));
    viewDefaults(view, source);
    tx.put({ kind: "view", data: view });
    const b = newBlock(store, { type: "databaseInline", parent, sk: sortKeyIn(store, parent, opts.position) });
    b.id = blockID;
    b.props = { databaseID, viewIDs: [view.id] };
    tx.put({ kind: "block", data: b });
    return { blockID, viewID: view.id };
  }, { undoable: opts.undoable ?? true });
}

/**
 * BSD-212: Datenbanken, die Blöcke aus `ids` nur verknüpft zeigen (Datenbank gehört einem anderen Block). Eine
 * Seiten-Replik braucht für sie den Datenbank-Record und die Zeilen.
 */
export function linkedDatabases(store: WorkspaceStore, ids: Iterable<string>): Set<string> {
  const out = new Set<string>();
  for (const id of ids) {
    const db = store.blocks.get(id)?.props?.databaseID;
    if (typeof db === "string" && store.databases.has(db) && store.databases.get(db)!.blockID !== id) out.add(db);
  }
  return out;
}

/** Datenbank, in deren Zeilen (auch verschachtelt) `id` liegt – nur über Blöcke, ohne die Besitzer-Seite. */
export function enclosingDatabases(store: WorkspaceStore, id: string): string[] {
  const out: string[] = [];
  let p = store.blocks.get(id)?.parent;
  for (let n = 0; p && n < 10_000 && p !== "w"; n++) {
    let next: string | undefined;
    if (p.startsWith("d:")) {
      out.push(p.slice(2));
      next = store.databases.get(p.slice(2))?.blockID;
    } else if (p.startsWith("b:")) next = p.slice(2);
    if (!next) break;
    p = store.blocks.get(next)?.parent;
  }
  return out;
}

export function setDatabaseTitle(store: WorkspaceStore, databaseID: string, title: RichText) {
  if (!store.databases.has(databaseID)) return;
  store.transact("Rename database", (tx) => updDB(tx, store, databaseID, (d) => { d.title = title; }), { coalesce: "dbtitle:" + databaseID });
}

export function setDatabaseLocked(store: WorkspaceStore, databaseID: string, locked: boolean) {
  if (!store.databases.has(databaseID)) return;
  store.transact("Lock database", (tx) => updDB(tx, store, databaseID, (d) => { if (locked) d.locked = true; else delete d.locked; }));
}

// MARK: Zeilen

/** Nach dem Anlegen/Kopieren einer Zeile mit Relationswerten: Gegenseiten zeigen zurück (two-way). */
export function linkMirrors(store: WorkspaceStore, rowID: string, tx: Tx) {
  const row = tx.block(rowID);
  const db = row && databaseOfRow(store, rowID);
  if (!row || !db) return;
  for (const p of db.properties) {
    const mirror = p.type === "relation" ? mirrorOf(store, db.id, p.id)?.id : undefined;
    if (!mirror) continue;
    const single = mirrorOf(store, db.id, p.id)?.relation?.limitOne === true;
    for (const t of relationIDs(row.values?.[p.id])) {
      if (tx.block(t)?.parent !== "d:" + p.relation!.databaseID) continue;
      // „Limit to 1 page“ auf der Gegenseite: Eine Kopie nimmt dem Original sein Ziel nicht weg, sie lässt es los.
      if (single && relationIDs(tx.block(t)!.values?.[mirror]).some((x) => x !== rowID)) {
        tx.update(rowID, (b) => setRowValue(b, p.id, pv("relation", relationIDs(b.values?.[p.id]).filter((x) => x !== t))));
        continue;
      }
      tx.update(t, (b) => {
        const ids = relationIDs(b.values?.[mirror]);
        if (!ids.includes(rowID)) setRowValue(b, mirror, pv("relation", [...ids, rowID]));
      });
    }
  }
}

// MARK: BSD-123 – doppelte ID-Nummern nach Sync (Port von Swift `UniqueIDRepair.swift`)
//
// Die nächste Nummer liegt im Datenbank-Record und wird lokal hochgezählt. Zwei Geräte, die zwischen zwei Syncs
// Zeilen anlegen, vergeben dieselbe Nummer; LWW auf dem Datenbank-Record behält die Doppelung. Nach jedem
// Remote-Merge: die älteste Zeile (createdAt, dann ID) behält ihre Nummer, jede weitere bekommt die nächste freie,
// `nextUniqueID` steigt über das Maximum. Alle Geräte kommen zum selben Ergebnis; Zeilen im Papierkorb zählen mit.

const uniqueNumber = (v: PropertyValue | undefined): number | undefined => {
  const n = (v as { uniqueID?: { _0?: unknown } } | undefined)?.uniqueID?._0;
  return typeof n === "number" && Number.isInteger(n) ? n : undefined;
};

/** Datenbanken mit ID-Property, die `records` berühren (ihre Zeilen oder der Datenbank-Record selbst). */
export function databasesNeedingIDCheck(store: WorkspaceStore, records: readonly WireRecord[]): Set<string> {
  const out = new Set<string>();
  for (const r of records) {
    const id = r.kind === "block" ? (r.data.parent.startsWith("d:") ? r.data.parent.slice(2) : undefined) : r.kind === "database" ? r.data.id : undefined;
    if (id && store.databases.get(id)?.properties.some((p) => p.type === "uniqueID")) out.add(id);
  }
  return out;
}

/** Neue Nummern für Zeilen, deren ID die einer älteren doppelt, und das nötige `nextUniqueID` (rein, liest nur). */
export function uniqueIDRepair(store: WorkspaceStore, databaseID: string): { property: string; renumber: Map<string, number>; next: number | undefined } | undefined {
  const db = store.databases.get(databaseID);
  const uid = db?.properties.find((p) => p.type === "uniqueID");
  if (!db || !uid) return undefined;
  const numbered = allRows(store, databaseID)
    .map((r) => [r, uniqueNumber(r.values?.[uid.id])] as const)
    .filter((x): x is readonly [Block, number] => x[1] !== undefined)
    .sort((a, b) => (a[0].createdAt !== b[0].createdAt ? a[0].createdAt - b[0].createdAt : a[0].id < b[0].id ? -1 : a[0].id > b[0].id ? 1 : 0));
  let max = numbered.reduce((m, [, n]) => Math.max(m, n), 0);
  const seen = new Set<number>();
  const renumber = new Map<string, number>();
  for (const [row, n] of numbered) {
    if (!seen.has(n)) {
      seen.add(n);
      continue;
    }
    max += 1;
    renumber.set(row.id, max);
    seen.add(max);
  }
  const next = (db.nextUniqueID ?? 1) <= max ? max + 1 : undefined;
  if (renumber.size === 0 && next === undefined) return undefined;
  return { property: uid.id, renumber, next };
}

/** Doppelte IDs in `databaseIDs` als eine lokale, nicht rückgängig machbare Änderung reparieren (synct wie jede). */
export function repairUniqueIDs(store: WorkspaceStore, databaseIDs: Iterable<string>) {
  const fixes = [...databaseIDs].sort().map((id) => [id, uniqueIDRepair(store, id)] as const).filter((x) => x[1] !== undefined);
  if (fixes.length === 0 || store.isReadOnly) return;
  store.transact("Repair IDs", (tx) => {
    for (const [dbID, fix] of fixes) {
      for (const [row, n] of fix!.renumber) tx.setCell(row, fix!.property, pv("uniqueID", n));
      if (fix!.next !== undefined) updDB(tx, store, dbID, (d) => { d.nextUniqueID = fix!.next; });
    }
  }, { undoable: false });
}

afterRemoteMerge.push((store, records) => {
  const ids = databasesNeedingIDCheck(store, records);
  if (ids.size > 0) repairUniqueIDs(store, ids);
});

// MARK: BSD-122 – Werte einer Zeile, die aus dem Papierkorb zurückkommt

const VALUE_KIND: Record<string, string> = {
  title: "text", text: "text", number: "number", date: "date", person: "person", files: "files", checkbox: "checkbox", url: "url",
  email: "email", phone: "phone", relation: "relation", uniqueID: "uniqueID", place: "place", select: "select", status: "status", multiSelect: "multiSelect",
};

/**
 * `values` ohne das, was nicht mehr zum Schema passt: ein Wert, dessen Art nicht zum Property-Typ passt, und
 * Option-IDs, die die Property nicht mehr hat. Unbekannte Properties/Werte und berechnete Typen bleiben (Swift
 * `valuesMatchingSchema`).
 */
export function valuesMatchingSchema(values: Record<string, PropertyValue>, db: Database): Record<string, PropertyValue> {
  const out = { ...values };
  for (const [pid, v] of Object.entries(values)) {
    const p = db.properties.find((x) => x.id === pid);
    const kind = v && typeof v === "object" ? Object.keys(v)[0] : undefined;
    if (!p || !kind || !(kind in VALUE_KIND_SET)) continue; // unbekannte Property oder unbekannte Wert-Art
    const want = VALUE_KIND[p.type];
    if (want === undefined) continue; // berechnete oder unbekannte Typen
    if (kind !== want) {
      delete out[pid];
      continue;
    }
    const options = new Set((p.options ?? []).map((o) => o.id));
    const raw = (v as Record<string, { _0?: unknown }>)[kind]?._0;
    if (kind === "select" || kind === "status") {
      if (typeof raw !== "string" || !options.has(raw)) delete out[pid];
    } else if (kind === "multiSelect" && Array.isArray(raw)) {
      const rest = raw.filter((x): x is string => typeof x === "string" && options.has(x));
      if (rest.length !== raw.length) {
        if (rest.length === 0) delete out[pid];
        else out[pid] = pv("multiSelect", rest);
      }
    }
  }
  return out;
}
const VALUE_KIND_SET: Record<string, true> = Object.fromEntries(Object.values(VALUE_KIND).map((k) => [k, true]));

function assignUniqueID(store: WorkspaceStore, tx: Tx, databaseID: string, rowID: string) {
  const db = store.databases.get(databaseID);
  const uid = db?.properties.find((p) => p.type === "uniqueID");
  if (!db || !uid) return;
  const next = db.nextUniqueID ?? 1;
  tx.setCell(rowID, uid.id, pv("uniqueID", next));
  updDB(tx, store, databaseID, (d) => { d.nextUniqueID = next + 1; });
}

/** Kopie eines Blocks mit allen Nachfahren (neue IDs); gibt die neue ID zurück. */
function copySubtree(store: WorkspaceStore, tx: Tx, src: Block, parent: string, sk: string, id?: string): string {
  const copy = withoutOrigin(structuredClone(src));
  copy.id = id ?? newID();
  copy.parent = parent;
  copy.sk = sk;
  copy.createdAt = store.now();
  if (store.userID != null) copy.createdBy = store.userID;
  else delete copy.createdBy;
  delete copy.trashedAt;
  tx.put({ kind: "block", data: copy });
  for (const kid of store.children("b:" + src.id)) {
    const k = store.blocks.get(kid);
    if (k) copySubtree(store, tx, k, "b:" + copy.id, k.sk);
  }
  return copy.id;
}

export interface AddRowOptions {
  title?: RichText;
  values?: Record<string, PropertyValue>;
  position?: InsertPosition;
  /** Vorlage (sonst die Standardvorlage der Datenbank, falls gesetzt). */
  template?: string;
  /**
   * Kennung der neuen Zeile, vorher vergeben (wiederholbare Schreiber wie der Ausführer des Hauptagenten: läuft er
   * nach einem Neustart noch einmal, entsteht keine zweite Zeile). Gibt es den Block schon, wird nichts angelegt.
   */
  id?: string;
  /** Wer die Zeile geschrieben hat, wenn nicht der Mensch am Gerät (Antwort über einen Formular-Link). */
  createdBy?: string;
  /** `false`: kein Undo-Schritt (Zeilen, die Based selbst führt, z. B. die Läufe der Agenten). */
  undoable?: boolean;
}

/** Neue Zeile; vergibt die nächste ID-Nummer und verlinkt two-way-Relationen. Ein Undo-Schritt. */
export function addRow(store: WorkspaceStore, databaseID: string, opts: AddRowOptions = {}): string | undefined {
  const db = store.databases.get(databaseID);
  if (!db || (opts.id !== undefined && store.blocks.has(opts.id))) return undefined;
  const parent = "d:" + databaseID;
  const tplID = opts.template ?? db.defaultTemplateID;
  const tpl = tplID ? store.blocks.get(tplID) : undefined;
  return store.transact("New row", (tx) => {
    const sk = sortKeyIn(store, parent, opts.position);
    let id: string;
    if (tpl) {
      id = copySubtree(store, tx, tpl, parent, sk, opts.id);
      tx.update(id, (b) => {
        if (b.props) {
          delete b.props.isTemplate;
          if (Object.keys(b.props).length === 0) delete b.props;
        }
        if (opts.createdBy !== undefined) b.createdBy = opts.createdBy;
        if (opts.title !== undefined && richPlain(opts.title) !== "") b.text = opts.title;
        for (const [k, v] of Object.entries(opts.values ?? {})) setRowValue(b, k, v);
      });
    } else {
      const b = newBlock(store, { type: "page", parent, sk, ...(opts.createdBy !== undefined ? { createdBy: opts.createdBy } : {}) });
      if (opts.id !== undefined) b.id = opts.id;
      if (opts.title !== undefined && richPlain(opts.title) !== "") b.text = opts.title;
      if (opts.values && Object.keys(opts.values).length) b.values = structuredClone(opts.values);
      // Aufgaben-Tracker: eine neue Aufgabe ist „Not started“ (erste Stufe), solange nichts anderes vorgegeben ist.
      if (isTaskTracker(store.blocks.get(db.blockID))) {
        for (const p of db.properties) {
          const first = p.type === "status" ? p.options?.[0]?.id : undefined;
          if (first && b.values?.[p.id] === undefined) b.values = { ...(b.values ?? {}), [p.id]: pv("status", first) };
        }
      }
      tx.put({ kind: "block", data: b });
      id = b.id;
    }
    assignUniqueID(store, tx, databaseID, id);
    linkMirrors(store, id, tx);
    return id;
  }, opts.undoable === false ? { undoable: false } : {});
}

/** Vorlage (Zeile mit `isTemplate`); erscheint nie in Ansichten. */
export function addTemplate(store: WorkspaceStore, databaseID: string, title: RichText = "New template"): string | undefined {
  if (!store.databases.has(databaseID)) return undefined;
  return store.transact("New template", (tx) => {
    const b = newBlock(store, { type: "page", parent: "d:" + databaseID, sk: sortKeyIn(store, "d:" + databaseID), text: title, props: { isTemplate: true } });
    tx.put({ kind: "block", data: b });
    updDB(tx, store, databaseID, (d) => { d.templateIDs = [...(d.templateIDs ?? []), b.id]; });
    return b.id;
  });
}

/** Vorlagen einer Datenbank in der gespeicherten Reihenfolge (ohne Papierkorb und fremde IDs). */
export function templatesOf(store: WorkspaceStore, databaseID: string): Block[] {
  const db = store.databases.get(databaseID);
  if (!db) return [];
  const listed = (db.templateIDs ?? []).map((id) => store.blocks.get(id));
  const out = listed.filter((b): b is Block => !!b && b.parent === "d:" + databaseID && b.props?.isTemplate === true && b.trashedAt === undefined);
  // Vorlagen, die nur über das Flag bekannt sind (z. B. aus einem Import), hinten anhängen.
  for (const id of store.children("d:" + databaseID)) {
    const b = store.blocks.get(id);
    if (b?.props?.isTemplate === true && b.trashedAt === undefined && !out.includes(b)) out.push(b);
  }
  return out;
}

/** BSD-212: Standardvorlage für „New“ setzen (`undefined` = leere Seite). */
export function setDefaultTemplate(store: WorkspaceStore, databaseID: string, templateID: string | undefined) {
  if (!store.databases.has(databaseID)) return;
  store.transact("Default template", (tx) => updDB(tx, store, databaseID, (d) => {
    if (templateID) d.defaultTemplateID = templateID;
    else delete d.defaultTemplateID;
  }));
}

/** BSD-212: Vorlage löschen (in den Papierkorb wie eine Zeile); sie fällt aus der Liste und als Standard weg. */
export function deleteTemplate(store: WorkspaceStore, databaseID: string, templateID: string) {
  if (!store.databases.has(databaseID)) return;
  // Ein alter Eintrag in der Liste kann auf eine Seite zeigen, die keine Vorlage (mehr) ist: nur austragen.
  const own = (b: Block | undefined) => b?.parent === "d:" + databaseID && b.props?.isTemplate === true;
  store.transact("Delete template", (tx) => {
    updDB(tx, store, databaseID, (d) => {
      if (d.templateIDs) d.templateIDs = d.templateIDs.filter((x) => x !== templateID);
      if (d.defaultTemplateID === templateID) delete d.defaultTemplateID;
    });
    if (own(store.blocks.get(templateID))) tx.update(templateID, (b) => { b.trashedAt = store.now(); });
  });
}

const COALESCED_KINDS = new Set(["text", "number", "url", "email", "phone", "place"]);

/** Wert einer Zelle setzen (`null` = leeren). Titel gehen über `setText`; Tippen wird zusammengefasst. */
export function setValue(store: WorkspaceStore, rowID: string, propertyID: string, value: PropertyValue | null) {
  const b = store.blocks.get(rowID);
  if (!b) return;
  const db = databaseOfRow(store, rowID);
  if (propertyID === TITLE_PROPERTY_ID || db?.properties.find((p) => p.id === propertyID)?.type === "title") {
    const c = enumCase(value);
    store.setText(rowID, c?.[0] === "text" ? (c[1] as RichText) : "");
    return;
  }
  const old = b.values?.[propertyID];
  if (JSON.stringify(old ?? null) === JSON.stringify(value ?? null)) return;
  const kind = enumCase(value)?.[0];
  const coalesce = kind && COALESCED_KINDS.has(kind) ? `value:${rowID}:${propertyID}` : undefined;
  store.transact("Edit property", (tx) => tx.update(rowID, (x) => setRowValue(x, propertyID, value)), coalesce ? { coalesce } : {});
}

/** Mehrere Zellen in einem Schritt setzen (Einfügen/Leeren eines Zellbereichs, ein Undo-Schritt). */
export function setValues(store: WorkspaceStore, edits: readonly { rowID: string; propertyID: string; value: PropertyValue | null }[], name = "Edit cells") {
  const live = edits.filter((e) => {
    const b = store.blocks.get(e.rowID);
    if (!b) return false;
    const db = databaseOfRow(store, e.rowID);
    if (e.propertyID === TITLE_PROPERTY_ID || db?.properties.find((p) => p.id === e.propertyID)?.type === "title") {
      const c = enumCase(e.value);
      return JSON.stringify(b.text ?? "") !== JSON.stringify(c?.[0] === "text" ? (c[1] as RichText) : "");
    }
    return JSON.stringify(b.values?.[e.propertyID] ?? null) !== JSON.stringify(e.value ?? null);
  });
  if (!live.length) return;
  store.transact(name, (tx) => {
    for (const e of live) {
      const db = databaseOfRow(store, e.rowID);
      if (e.propertyID === TITLE_PROPERTY_ID || db?.properties.find((p) => p.id === e.propertyID)?.type === "title") {
        const c = enumCase(e.value);
        const text = c?.[0] === "text" ? (c[1] as RichText) : "";
        tx.update(e.rowID, (x) => { if (text === "" || (Array.isArray(text) && text.length === 0)) delete x.text; else x.text = text; });
      } else tx.update(e.rowID, (x) => setRowValue(x, e.propertyID, e.value));
    }
  });
}

/** Titel einer Zeile (wie `setText`, ein Undo-Schritt beim Tippen). */
export function setRowTitle(store: WorkspaceStore, rowID: string, title: string) {
  store.setText(rowID, title);
}

/** Zeilen in den Papierkorb. */
export function deleteRows(store: WorkspaceStore, ids: string[]) {
  store.deleteBlocks(ids);
}

/** Kopie einer Zeile direkt darunter (neue ID-Nummer, two-way-Relationen verlinkt). */
export function duplicateRow(store: WorkspaceStore, rowID: string): string | undefined {
  const row = store.blocks.get(rowID);
  if (!row || !row.parent.startsWith("d:")) return undefined;
  const databaseID = row.parent.slice(2);
  return store.transact("Duplicate", (tx) => {
    const id = copySubtree(store, tx, row, row.parent, sortKeyIn(store, row.parent, { after: rowID }));
    assignUniqueID(store, tx, databaseID, id);
    linkMirrors(store, id, tx);
    return id;
  });
}

/** BSD-213: mehrere Zeilen duplizieren (je Kopie direkt unter dem Original), ein Undo-Schritt. */
export function duplicateRows(store: WorkspaceStore, rowIDs: readonly string[]): string[] {
  const rows = rowIDs.map((id) => store.blocks.get(id)).filter((r): r is Block => !!r && r.parent.startsWith("d:"));
  if (!rows.length) return [];
  return store.transact(rows.length === 1 ? "Duplicate" : `Duplicate ${rows.length} pages`, (tx) => {
    const copies = new Map(rows.map((row) => {
      const id = copySubtree(store, tx, row, row.parent, sortKeyIn(store, row.parent, { after: row.id }));
      assignUniqueID(store, tx, row.parent.slice(2), id);
      return [row.id, id] as const;
    }));
    for (const id of copies.values()) linkCopies(store, id, copies, tx);
    for (const id of copies.values()) linkMirrors(store, id, tx);
    return [...copies.values()];
  });
}

/**
 * Zusammen kopierte Zeilen, die in beide Richtungen verbunden sind (Ober- und Unterzeile, Unteraufgaben): Die Kopie zeigt
 * auf die mitkopierte Zeile statt auf deren Original. Relationen in eine Richtung („Blocked by“) behalten ihr Ziel.
 */
function linkCopies(store: WorkspaceStore, rowID: string, copies: ReadonlyMap<string, string>, tx: Tx) {
  const db = databaseOfRow(store, rowID);
  for (const p of db?.properties ?? []) {
    if (p.type !== "relation" || p.relation?.databaseID !== db!.id || !mirrorOf(store, db!.id, p.id)) continue;
    const ids = relationIDs(tx.block(rowID)?.values?.[p.id]);
    if (ids.some((id) => copies.has(id))) tx.update(rowID, (b) => setRowValue(b, p.id, pv("relation", ids.map((id) => copies.get(id) ?? id))));
  }
}

/** Zeile umsortieren (Board-Karte, Tabellenzeile ohne Sortierung). */
export function moveRow(store: WorkspaceStore, rowID: string, position: InsertPosition) {
  const row = store.blocks.get(rowID);
  if (!row) return;
  store.transact("Move row", (tx) => applyMove(store, tx, row, position));
}
function applyMove(store: WorkspaceStore, tx: Tx, row: Block, position: InsertPosition) {
  if (typeof position === "object" && ("before" in position ? position.before : position.after) === row.id) return;
  const sk = sortKeyIn(store, row.parent, position);
  tx.update(row.id, (b) => { b.sk = sk; });
}

/**
 * Gespeicherter Wert, mit dem eine Zeile in Gruppe `groupID` landet (Board: Karte in andere Spalte ziehen).
 * `undefined`: Gruppe passt nicht zu dieser Property (z. B. Datumsgruppen, berechnete Properties).
 */
export function valueForGroup(row: Block, p: PropertySchema, fromGroup: string | undefined, toGroup: string): PropertyValue | null | undefined {
  switch (p.type) {
    case "select": case "status": return toGroup === "" ? null : pv(p.type, toGroup);
    case "multiSelect": {
      const ids = (() => { const c = enumCase(row.values?.[p.id]); return c?.[0] === "multiSelect" ? (c[1] as string[]) : []; })();
      const rest = ids.filter((x) => x !== fromGroup && x !== toGroup);
      const next = toGroup === "" ? rest : [...rest, toGroup];
      return next.length ? pv("multiSelect", next) : null;
    }
    case "checkbox": return pv("checkbox", toGroup === "true");
    case "person": {
      const ids = (() => { const c = enumCase(row.values?.[p.id]); return c?.[0] === "person" ? (c[1] as string[]) : []; })();
      const rest = ids.filter((x) => x !== fromGroup && x !== toGroup);
      const next = toGroup === "" ? rest : [...rest, toGroup];
      return next.length ? pv("person", next) : null;
    }
    case "text": case "url": case "email": case "phone": case "place": return toGroup === "" ? null : pv(p.type, toGroup);
    case "number": {
      if (toGroup === "") return null;
      const n = Number(toGroup.replaceAll(",", ""));
      return Number.isFinite(n) ? pv("number", n) : undefined;
    }
    default: return undefined;
  }
}

/** Lässt sich der Wert setzen, nach dem gruppiert ist? Bei Datum, Titel, Formel und Zeiten der App nicht. */
export const groupSettable = (p: PropertySchema): boolean => valueForGroup({ id: "", type: "page", parent: "", sk: "", createdAt: 0, updatedAt: 0 }, p, undefined, "0") !== undefined;

/** Karte in eine andere Gruppe (und an eine Stelle) ziehen: Wert und Position in einem Undo-Schritt. */
export function moveRowToGroup(store: WorkspaceStore, rowID: string, propertyID: string, fromGroup: string | undefined, toGroup: string, position?: InsertPosition): boolean {
  const row = store.blocks.get(rowID);
  const db = databaseOfRow(store, rowID);
  const p = db && propertyOf(db, propertyID);
  if (!row || !db || !p) return false;
  const value = fromGroup === toGroup ? undefined : valueForGroup(row, p, fromGroup, toGroup);
  if (fromGroup !== toGroup && value === undefined) return false;
  store.transact("Move card", (tx) => {
    if (value !== undefined) {
      if (p.type === "title") tx.update(rowID, (b) => { if (value === null) delete b.text; else b.text = enumCase(value)?.[1] as string; });
      else tx.update(rowID, (b) => setRowValue(b, propertyID, value));
    }
    if (position) applyMove(store, tx, store.blocks.get(rowID)!, position);
  });
  return true;
}

/**
 * Karte im Board mit Swimlanes in eine andere Zelle: Spalte und Bahn zugleich, ein Undo-Schritt. `lane` wie die
 * Spalte: Property, Gruppe vorher und nachher (Gruppenkennungen wie im Abfrageergebnis).
 */
export function moveRowToCell(store: WorkspaceStore, rowID: string, column: { propertyID: string; from: string | undefined; to: string }, lane: { propertyID: string; from: string | undefined; to: string }, position?: InsertPosition): boolean {
  const row = store.blocks.get(rowID);
  const db = databaseOfRow(store, rowID);
  if (!row || !db) return false;
  const writes: [string, PropertyValue | null][] = [];
  for (const m of [column, lane]) {
    const p = propertyOf(db, m.propertyID);
    if (!p || m.from === m.to) continue;
    const value = valueForGroup(row, p, m.from, m.to);
    if (value === undefined || p.type === "title") return false;
    writes.push([p.id, value]);
  }
  if (!writes.length && !position) return false;
  store.transact("Move card", (tx) => {
    for (const [id, value] of writes) tx.update(rowID, (b) => setRowValue(b, id, value));
    if (position) applyMove(store, tx, store.blocks.get(rowID)!, position);
  });
  return true;
}

export function setSwimlanes(store: WorkspaceStore, viewID: string, propertyID: string | undefined) {
  updateView(store, viewID, (v) => { if (propertyID) v.swimlanePropertyID = propertyID; else delete v.swimlanePropertyID; }, "Swimlanes");
}

// MARK: Properties

/** Neue Property; in `showIn` sichtbar direkt nach `after` (oder am Ende). Gibt die ID zurück. */
export function addProperty(store: WorkspaceStore, databaseID: string, name: string, type: string, opts: { after?: string; showIn?: string } = {}): string | undefined {
  const db = store.databases.get(databaseID);
  if (!db) return undefined;
  const prop = makeProperty(uniquePropertyName(name, db), type);
  const rowsToNumber = type === "uniqueID" ? allRows(store, databaseID).sort((a, b) => a.createdAt - b.createdAt) : [];
  return store.transact("Add property", (tx) => {
    updDB(tx, store, databaseID, (d) => {
      const i = opts.after ? d.properties.findIndex((p) => p.id === opts.after) : -1;
      if (i >= 0) d.properties.splice(i + 1, 0, prop);
      else d.properties.push(prop);
      if (type === "uniqueID") d.nextUniqueID = rowsToNumber.length + 1;
    });
    rowsToNumber.forEach((r, i) => tx.setCell(r.id, prop.id, pv("uniqueID", i + 1)));
    const v = opts.showIn ? store.views.get(opts.showIn) : undefined;
    if (v) {
      updView(tx, store, v.id, (view) => {
        const list: ViewProperty[] = view.properties ?? visiblePropertyIDs(v, db).map((id) => ({ id, visible: true }));
        const rest = list.filter((x) => x.id !== prop.id);
        const i = opts.after ? rest.findIndex((x) => x.id === opts.after) : -1;
        if (i >= 0) rest.splice(i + 1, 0, { id: prop.id, visible: true });
        else rest.push({ id: prop.id, visible: true });
        view.properties = rest;
      });
    }
    return prop.id;
  });
}

/** Schema einer Property ändern (Optionen, Zahlformat, Formel, Rollup, Datumsformat, Präfix …). */
export function updateProperty(store: WorkspaceStore, databaseID: string, propertyID: string, f: (p: PropertySchema) => void, name = "Edit property") {
  if (!store.databases.get(databaseID)?.properties.some((p) => p.id === propertyID)) return;
  store.transact(name, (tx) => updProp(tx, store, databaseID, propertyID, f));
}

/** KI-Spalte (14.12.2026): neue Zeilen selbst füllen an/aus, mit Anweisung. Beim Einschalten zählt die Zeit als `since`
 *  (nur danach angelegte Zeilen); `null` schaltet aus und vergisst die Anweisung nicht (bleibt für den Dialog). */
export function setPropertyAutofill(store: WorkspaceStore, databaseID: string, propertyID: string, cfg: { auto: boolean; instruction?: string } | null) {
  updateProperty(store, databaseID, propertyID, (p) => {
    const prev = p.autofill ?? {};
    const on = cfg?.auto === true;
    const next: NonNullable<PropertySchema["autofill"]> = { ...prev, auto: on };
    if (cfg?.instruction !== undefined) {
      if (cfg.instruction.trim()) next.instruction = cfg.instruction.trim();
      else delete next.instruction;
    }
    if (on && !prev.auto) next.since = store.now();
    p.autofill = next;
  }, cfg?.auto ? "Fill new rows with AI" : "Stop filling new rows");
}

const unescapeFormula = (s: string) => s.replace(/\\(.)/g, "$1");
const escapeFormula = (s: string) => s.replaceAll("\\", "\\\\").replaceAll('"', '\\"');

/** `prop("alt")` → `prop("neu")` (nicht `x.prop("alt")`, das liest eine verknüpfte Seite). Swift `renamingFormulaReferences`. */
export function renamingFormulaReferences(src: string, from: string, to: string): string {
  return src.replace(/(?<![.\w])prop\(\s*"((?:[^"\\]|\\.)*)"\s*\)/g, (m, raw: string) => (unescapeFormula(raw) === from ? `prop("${escapeFormula(to)}")` : m));
}

/** Property-Namen, die eine Formel mit `prop("…")` liest (Näherung für Zyklus-Warnungen). */
export function formulaPropertyReferences(src: string): string[] {
  return [...src.matchAll(/prop\(\s*"((?:[^"\\]|\\.)*)"\s*\)/g)].map((m) => unescapeFormula(m[1]!));
}

/**
 * `current.prop("alt")` in Lambdas über eine Relation (`prop("Rel").map(current.prop("alt"))`) – vereinfachte
 * Portierung von Swift `renamingRelatedReferences`: nur direkt in `map/filter/…`-Argumenten von `prop("Rel")`.
 */
export function renamingRelatedReferences(src: string, relations: Set<string>, from: string, to: string): string {
  if (relations.size === 0) return src;
  const re = /(?<![.\w])prop\(\s*"((?:[^"\\]|\\.)*)"\s*\)((?:\s*\.\s*(?:map|filter|find|findIndex|some|every|count|sortBy)\s*\((?:[^()"]|"(?:[^"\\]|\\.)*"|\((?:[^()"]|"(?:[^"\\]|\\.)*")*\))*\))+)/g;
  return src.replace(re, (m, raw: string, chain: string) => {
    if (!relations.has(unescapeFormula(raw))) return m;
    const next = chain.replace(/(?<![.\w])current\s*\.\s*prop\(\s*"((?:[^"\\]|\\.)*)"\s*\)/g, (cm, name: string) =>
      unescapeFormula(name) === from ? `current.prop("${escapeFormula(to)}")` : cm);
    return m.slice(0, m.length - chain.length) + next;
  });
}

function rewriteFormulaReferences(store: WorkspaceStore, tx: Tx, databaseID: string, from: string, to: string) {
  if (from === to) return;
  const db = store.databases.get(databaseID);
  if (!db) return;
  if (db.properties.some((p) => p.formula && renamingFormulaReferences(p.formula, from, to) !== p.formula)) {
    updDB(tx, store, databaseID, (d) => {
      for (const p of d.properties) if (p.formula) p.formula = renamingFormulaReferences(p.formula, from, to);
    });
  }
  for (const other of [...store.databases.values()].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const rels = new Set(other.properties.filter((p) => p.type === "relation" && p.relation?.databaseID === databaseID).map((p) => p.name));
    if (rels.size === 0) continue;
    if (!other.properties.some((p) => p.formula && renamingRelatedReferences(p.formula, rels, from, to) !== p.formula)) continue;
    updDB(tx, store, other.id, (d) => {
      for (const p of d.properties) if (p.formula) p.formula = renamingRelatedReferences(p.formula, rels, from, to);
    });
  }
}

/** Umbenennen und `prop("alt")` in den Formeln mitziehen (ein Undo-Schritt, BSD-31). */
export function renameProperty(store: WorkspaceStore, databaseID: string, propertyID: string, name: string) {
  const old = store.databases.get(databaseID)?.properties.find((p) => p.id === propertyID)?.name;
  const trimmed = name.trim();
  if (old === undefined || old === trimmed || !trimmed) return;
  store.transact("Rename property", (tx) => {
    updProp(tx, store, databaseID, propertyID, (p) => { p.name = trimmed; });
    rewriteFormulaReferences(store, tx, databaseID, old, trimmed);
  });
}

// MARK: Ansichten aufräumen (Swift forgetProperty/forgetOption, FilterGroup.removing…)

export function filterRemovingProperty(g: FilterGroup, propertyID: string): FilterGroup {
  const items: FilterItem[] = [];
  for (const item of g.items) {
    const c = enumCase(item);
    if (c?.[0] === "condition") {
      if ((c[1] as { propertyID: string }).propertyID !== propertyID) items.push(item);
    } else if (c?.[0] === "group") {
      const sub = filterRemovingProperty(c[1] as FilterGroup, propertyID);
      if (sub.items.length) items.push({ group: { ...(item as { group: object }).group, _0: sub } } as FilterItem);
    } else items.push(item);
  }
  return { ...g, items };
}

export function filterRemovingOption(g: FilterGroup, optionID: string, propertyID: string): FilterGroup {
  return {
    ...g,
    items: g.items.map((item) => {
      const c = enumCase(item);
      if (c?.[0] === "group") return { group: { ...(item as { group: object }).group, _0: filterRemovingOption(c[1] as FilterGroup, optionID, propertyID) } } as FilterItem;
      if (c?.[0] !== "condition") return item;
      const cond = c[1] as { propertyID: string; value?: unknown };
      const opts = enumCase(cond.value);
      if (cond.propertyID !== propertyID || opts?.[0] !== "options" || !(opts[1] as string[]).includes(optionID)) return item;
      const rest = (opts[1] as string[]).filter((x) => x !== optionID);
      const next = { ...cond } as Record<string, unknown>;
      if (rest.length) next.value = { options: { _0: rest } };
      else delete next.value;
      return { condition: { ...(item as { condition: object }).condition, _0: next } } as FilterItem;
    }),
  };
}

/** Alle Einstellungen einer Ansicht, die auf eine gelöschte Property zeigen, entfernen. */
export function forgetProperty(view: DatabaseView, propertyID: string) {
  if (view.properties) view.properties = view.properties.filter((p) => p.id !== propertyID);
  if (view.sorts) view.sorts = view.sorts.filter((s) => s.propertyID !== propertyID);
  if (view.groupBy?.propertyID === propertyID) delete view.groupBy;
  if (view.datePropertyID === propertyID) delete view.datePropertyID;
  if (view.endDatePropertyID === propertyID) delete view.endDatePropertyID;
  if (view.mapPropertyID === propertyID) delete view.mapPropertyID;
  if (view.subItemsPropertyID === propertyID) delete view.subItemsPropertyID;
  if (view.calculations) delete view.calculations[propertyID];
  if (view.filter) view.filter = filterRemovingProperty(view.filter, propertyID);
  if (view.chart?.xPropertyID === propertyID) delete view.chart.xPropertyID;
  if (view.chart?.yPropertyID === propertyID) delete view.chart.yPropertyID;
  const cover = enumCase(view.cardCover);
  if (cover?.[0] === "property" && cover[1] === propertyID) delete view.cardCover;
}

export function forgetOption(view: DatabaseView, optionID: string, propertyID: string) {
  if (view.filter) view.filter = filterRemovingOption(view.filter, optionID, propertyID);
  if (view.groupBy?.propertyID === propertyID) {
    if (view.groupBy.hiddenGroups) view.groupBy.hiddenGroups = view.groupBy.hiddenGroups.filter((x) => x !== optionID);
    if (view.groupBy.groupOrder) view.groupBy.groupOrder = view.groupBy.groupOrder.filter((x) => x !== optionID);
  }
}

// MARK: Relationen-Integrität (BSD-31)

// ref 32a660374663
/**
 * BSD-248 (Swift `unlinkRemovedRows`): bevor `ids` endgültig verschwinden, verlieren Relationswerte anderswo die
 * entfernten Zeilen, und Relationen in eine entfernte Datenbank werden one-way (ihr Spiegel ist weg).
 */
export function unlinkRemovedRows(store: WorkspaceStore, ids: ReadonlySet<string>, tx: Tx) {
  const rowDBs = new Set<string>(), removedDBs = new Set<string>();
  for (const id of ids) {
    const b = store.blocks.get(id);
    if (!b) continue;
    if (b.parent.startsWith("d:")) rowDBs.add(b.parent.slice(2));
    const d = b.props?.databaseID;
    if (d && store.databases.get(d)?.blockID === id) removedDBs.add(d);
  }
  if (rowDBs.size === 0 && removedDBs.size === 0) return;
  for (const db of [...store.databases.values()]) {
    if (removedDBs.has(db.id)) continue;
    const rels = db.properties.filter((p) => p.type === "relation" && p.relation && rowDBs.has(p.relation.databaseID));
    if (rels.length > 0) {
      for (const r of allRows(store, db.id)) {
        if (ids.has(r.id)) continue;
        for (const p of rels) {
          const raw = r.values?.[p.id] as { relation?: { _0?: unknown } } | undefined;
          const targets = raw?.relation?._0;
          if (!Array.isArray(targets) || !targets.some((t) => ids.has(t as string))) continue;
          const rest = (targets as string[]).filter((t) => !ids.has(t));
          tx.update(r.id, (b) => setRowValue(b, p.id, rest.length === 0 ? null : ({ relation: { _0: rest } } as PropertyValue)));
        }
      }
    }
    const orphaned = db.properties.filter((p) => p.relation && removedDBs.has(p.relation.databaseID) && p.relation.syncedPropertyID !== undefined).map((p) => p.id);
    if (orphaned.length > 0) updDB(tx, store, db.id, (d) => { for (const p of d.properties) if (orphaned.includes(p.id) && p.relation) delete p.relation.syncedPropertyID; });
  }
}

function detachMirror(store: WorkspaceStore, tx: Tx, databaseID: string, propertyID: string) {
  const rel = store.databases.get(databaseID)?.properties.find((p) => p.id === propertyID)?.relation;
  const mirror = rel?.syncedPropertyID;
  if (!rel || !mirror) return;
  // Ohne Gegenseite ist die Spalte eine gewöhnliche Relation: Tabellen zeigen sie wieder von selbst.
  const release = (p: PropertySchema) => { if (p.relation) delete p.relation.syncedPropertyID; delete p.hideByDefault; };
  updProp(tx, store, databaseID, propertyID, release);
  const target = store.databases.get(rel.databaseID);
  if (target?.properties.find((p) => p.id === mirror)?.relation?.syncedPropertyID !== propertyID) return;
  updProp(tx, store, target.id, mirror, release);
}

function disableRollups(store: WorkspaceStore, tx: Tx, databaseID: string, relationPropertyID: string) {
  const db = store.databases.get(databaseID);
  if (!db?.properties.some((p) => p.rollup?.relationPropertyID === relationPropertyID)) return;
  updDB(tx, store, databaseID, (d) => {
    for (const p of d.properties) if (p.rollup?.relationPropertyID === relationPropertyID) delete p.rollup;
  });
}

function dropRelationLinks(store: WorkspaceStore, tx: Tx, databaseID: string, propertyID: string) {
  const rel = store.databases.get(databaseID)?.properties.find((p) => p.id === propertyID)?.relation;
  // Vor dem Lösen bestimmen: Nur eine Gegenseite, die wirklich hierher zeigt, fällt mit ihren Werten weg.
  const mirror = mirrorOf(store, databaseID, propertyID)?.id;
  detachMirror(store, tx, databaseID, propertyID);
  if (rel && mirror && !(rel.databaseID === databaseID && mirror === propertyID)) purgeProperty(store, tx, rel.databaseID, mirror);
  disableRollups(store, tx, databaseID, propertyID);
}

/** Property mit allem, was auf sie zeigt, entfernen (Werte, Ansichten, Rollups hier und anderswo, Spiegel). */
function purgeProperty(store: WorkspaceStore, tx: Tx, databaseID: string, propertyID: string) {
  if (!store.databases.get(databaseID)?.properties.some((p) => p.id === propertyID)) return;
  detachMirror(store, tx, databaseID, propertyID);
  updDB(tx, store, databaseID, (d) => { d.properties = d.properties.filter((p) => p.id !== propertyID); });
  for (const v of [...store.views.values()]) if (v.databaseID === databaseID) updView(tx, store, v.id, (view) => forgetProperty(view, propertyID));
  disableRollups(store, tx, databaseID, propertyID);
  for (const other of [...store.databases.values()]) {
    const here = new Set(other.properties.filter((p) => p.relation?.databaseID === databaseID).map((p) => p.id));
    if (here.size === 0) continue;
    const broken = other.properties.filter((p) => p.rollup && here.has(p.rollup.relationPropertyID) && p.rollup.targetPropertyID === propertyID).map((p) => p.id);
    if (broken.length === 0) continue;
    updDB(tx, store, other.id, (d) => { for (const p of d.properties) if (broken.includes(p.id)) delete p.rollup; });
  }
  for (const r of allRows(store, databaseID)) if (r.values?.[propertyID] !== undefined) tx.update(r.id, (b) => setRowValue(b, propertyID, null));
}

/** Property löschen (nicht den Titel); Partner einer two-way-Relation wird one-way und behält seine Werte. */
export function deleteProperty(store: WorkspaceStore, databaseID: string, propertyID: string) {
  const p = store.databases.get(databaseID)?.properties.find((x) => x.id === propertyID);
  if (!p || p.type === "title") return;
  store.transact("Delete property", (tx) => purgeProperty(store, tx, databaseID, propertyID));
}

/** Kopie einer Property mit ihren Werten (eine kopierte Relation ist one-way). */
export function duplicateProperty(store: WorkspaceStore, databaseID: string, propertyID: string): string | undefined {
  const db = store.databases.get(databaseID);
  const p = db?.properties.find((x) => x.id === propertyID);
  if (!db || !p || p.type === "title") return undefined;
  const copy = structuredClone(p);
  copy.id = newID();
  copy.name = uniquePropertyName(p.name, db);
  if (copy.relation) delete copy.relation.syncedPropertyID;
  delete copy.hideByDefault;
  return store.transact("Duplicate property", (tx) => {
    updDB(tx, store, databaseID, (d) => {
      const i = d.properties.findIndex((x) => x.id === propertyID);
      d.properties.splice(i < 0 ? d.properties.length : i + 1, 0, copy);
    });
    for (const r of allRows(store, databaseID)) {
      const v = r.values?.[propertyID];
      if (v !== undefined) tx.update(r.id, (b) => setRowValue(b, copy.id, structuredClone(v)));
    }
    return copy.id;
  });
}

/** Typ wechseln und Werte wie Notion umwandeln; die UI fragt vorher mit `conversionLoss`. Ein Undo-Schritt. */
export function changePropertyType(store: WorkspaceStore, databaseID: string, propertyID: string, type: string) {
  const plan = propertyConversion(store, databaseID, propertyID, type);
  if (!plan) return;
  const wasRelation = store.databases.get(databaseID)?.properties.find((p) => p.id === propertyID)?.type === "relation";
  store.transact("Change property type", (tx) => {
    if (wasRelation) dropRelationLinks(store, tx, databaseID, propertyID);
    const schema = plan.schema;
    delete schema.hideByDefault;
    if (wasRelation && type !== "relation") delete schema.relation;
    if (type === "rollup" && schema.rollup === undefined) delete schema.rollup;
    updDB(tx, store, databaseID, (d) => {
      const i = d.properties.findIndex((p) => p.id === propertyID);
      if (i >= 0) d.properties[i] = schema;
      if (type === "uniqueID" && d.nextUniqueID === undefined) d.nextUniqueID = 1;
    });
    for (const [id, v] of plan.values) tx.update(id, (b) => setRowValue(b, propertyID, v));
  });
}

/** Zeilen mit nicht-leerem Wert (Frage vor dem Löschen einer Property). */
export function filledCellCount(store: WorkspaceStore, databaseID: string, propertyID: string): number {
  const p = store.databases.get(databaseID)?.properties.find((x) => x.id === propertyID);
  let n = 0;
  for (const id of store.children("d:" + databaseID)) {
    const r = store.blocks.get(id);
    const v = r?.values?.[propertyID];
    if (!r || r.trashedAt !== undefined || v === undefined) continue;
    if (enumCase(v)?.[0] === "checkbox" || plainString(v, p) !== "") n += 1;
  }
  return n;
}

/** Relation auf eine andere Datenbank richten: alte Links und Gegenseite entfallen (wie Notion). */
export function setRelationTarget(store: WorkspaceStore, databaseID: string, propertyID: string, target: string | undefined) {
  const p = store.databases.get(databaseID)?.properties.find((x) => x.id === propertyID);
  if (!p || p.type !== "relation" || p.relation?.databaseID === target) return;
  store.transact("Relation", (tx) => {
    dropRelationLinks(store, tx, databaseID, propertyID);
    for (const r of allRows(store, databaseID)) if (r.values?.[propertyID] !== undefined) tx.update(r.id, (b) => setRowValue(b, propertyID, null));
    updProp(tx, store, databaseID, propertyID, (q) => {
      if (target === undefined) delete q.relation;
      else q.relation = { databaseID: target, ...(p.relation?.limitOne ? { limitOne: true } : {}) };
    });
  });
}

/** „Limit to 1 page“ an/aus (bestehende Mehrfach-Links bleiben, siehe `relationLimitViolations`). */
export function setRelationLimitOne(store: WorkspaceStore, databaseID: string, propertyID: string, on: boolean) {
  updateProperty(store, databaseID, propertyID, (p) => {
    if (!p.relation) return;
    if (on) p.relation.limitOne = true;
    else delete p.relation.limitOne;
  }, "Limit relation");
}

/** Two-way: legt die gespiegelte Property auf der Zieldatenbank an und füllt sie. */
export function makeRelationTwoWay(store: WorkspaceStore, databaseID: string, propertyID: string, name?: string): string | undefined {
  const db = store.databases.get(databaseID);
  const p = db?.properties.find((x) => x.id === propertyID);
  const rel = p?.relation;
  const target = rel ? store.databases.get(rel.databaseID) : undefined;
  if (!db || !rel || rel.rowMatch || rel.syncedPropertyID !== undefined || !target) return undefined;
  const dbTitle = richPlain(db.title) || "Untitled";
  const mirror: PropertySchema = { id: newID(), name: name ?? uniquePropertyName(`Related to ${dbTitle}`, target), type: "relation", relation: { databaseID, syncedPropertyID: propertyID } };
  const source = allRows(store, databaseID);
  return store.transact("Two-way relation", (tx) => {
    updDB(tx, store, target.id, (d) => { d.properties.push(mirror); });
    updProp(tx, store, databaseID, propertyID, (q) => { if (q.relation) q.relation.syncedPropertyID = mirror.id; });
    const back = new Map<string, string[]>();
    for (const r of source) for (const t of relationIDs(r.values?.[propertyID])) back.set(t, [...(back.get(t) ?? []), r.id]);
    for (const [t, ids] of back) if (tx.block(t)) tx.update(t, (b) => setRowValue(b, mirror.id, pv("relation", ids)));
    return mirror.id;
  });
}

/** Rollup konfigurieren (Relation, Ziel-Property, Funktion). */
export function setRollup(store: WorkspaceStore, databaseID: string, propertyID: string, cfg: { relationPropertyID: string; targetPropertyID: string; function: string }) {
  updateProperty(store, databaseID, propertyID, (p) => { p.rollup = { ...cfg }; }, "Edit rollup");
}

/** Würde das Rollup von sich selbst abhängen (z. B. über eine two-way-Relation)? Swift `wouldCreateRollupCycle`. */
export function wouldCreateRollupCycle(store: WorkspaceStore, databaseID: string, propertyID: string, relationPropertyID: string, targetPropertyID: string): boolean {
  const db = store.databases.get(databaseID);
  const targetDB = db?.properties.find((p) => p.id === relationPropertyID)?.relation?.databaseID;
  if (!db || !targetDB) return false;
  const visited = new Set<string>();
  const todo: [string, string][] = [[targetDB, targetPropertyID]];
  while (todo.length) {
    const [dbID, pid] = todo.pop()!;
    if (dbID === databaseID && pid === propertyID) return true;
    const key = dbID + "\u0001" + pid;
    const d = store.databases.get(dbID);
    const p = d?.properties.find((x) => x.id === pid);
    if (visited.has(key) || !d || !p) continue;
    visited.add(key);
    if (p.type === "rollup" && p.rollup) {
      const next = d.properties.find((x) => x.id === p.rollup!.relationPropertyID)?.relation?.databaseID;
      if (next) todo.push([next, p.rollup.targetPropertyID]);
    } else if (p.type === "formula") {
      for (const name of formulaPropertyReferences(p.formula ?? "")) {
        const q = propertyNamed(d, name);
        if (q) todo.push([dbID, q.id]);
      }
    }
  }
  return false;
}

// MARK: Optionen

/** Neue Option (Farbe zyklisch); gibt es den Namen schon, dessen ID. */
export function addOption(store: WorkspaceStore, databaseID: string, propertyID: string, name: string, color?: string, statusGroup?: string): string | undefined {
  const p = store.databases.get(databaseID)?.properties.find((x) => x.id === propertyID);
  const trimmed = name.trim();
  if (!p || !trimmed) return undefined;
  const existing = p.options?.find((o) => o.name.toLocaleLowerCase() === trimmed.toLocaleLowerCase());
  if (existing) return existing.id;
  const palette = TEXT_COLORS.filter((c) => c !== "default");
  const option: SelectOption = { id: newID(), name: trimmed, color: color ?? palette[(p.options?.length ?? 0) % palette.length]! };
  updateProperty(store, databaseID, propertyID, (s) => {
    s.options = [...(s.options ?? []), option];
    if (s.type === "status" && s.statusGroups?.length) {
      const gi = Math.max(0, s.statusGroups.findIndex((g) => g.id === statusGroup));
      s.statusGroups[gi]!.optionIDs.push(option.id);
    }
  }, "Add option");
  return option.id;
}

export function updateOption(store: WorkspaceStore, databaseID: string, propertyID: string, optionID: string, f: (o: SelectOption) => void) {
  updateProperty(store, databaseID, propertyID, (s) => {
    const o = s.options?.find((x) => x.id === optionID);
    if (o) f(o);
  }, "Edit option");
}

/** Option löschen: Werte, Filter und Gruppen-Einstellungen, die sie nutzen, werden bereinigt. */
export function deleteOption(store: WorkspaceStore, databaseID: string, propertyID: string, optionID: string) {
  if (!store.databases.has(databaseID)) return;
  store.transact("Delete option", (tx) => {
    for (const v of [...store.views.values()]) {
      if (v.databaseID !== databaseID) continue;
      const nv = structuredClone(v);
      forgetOption(nv, optionID, propertyID);
      if (JSON.stringify(nv) !== JSON.stringify(v)) tx.put({ kind: "view", data: nv });
    }
    updProp(tx, store, databaseID, propertyID, (p) => {
      if (p.options) p.options = p.options.filter((o) => o.id !== optionID);
      for (const g of p.statusGroups ?? []) g.optionIDs = g.optionIDs.filter((x) => x !== optionID);
    });
    for (const r of allRows(store, databaseID)) {
      const c = enumCase(r.values?.[propertyID]);
      if ((c?.[0] === "select" || c?.[0] === "status") && c[1] === optionID) tx.update(r.id, (b) => setRowValue(b, propertyID, null));
      else if (c?.[0] === "multiSelect" && (c[1] as string[]).includes(optionID)) {
        const rest = (c[1] as string[]).filter((x) => x !== optionID);
        tx.update(r.id, (b) => setRowValue(b, propertyID, rest.length ? pv("multiSelect", rest) : null));
      }
    }
  });
}

// MARK: Ansichten

/** Felder, die eine neue Liste, ein Board oder eine Galerie neben dem Namen zeigt: was man beim Durchsehen braucht. */
const GLANCE_TYPES = ["status", "select", "person", "date", "multiSelect"];
const GLANCE_FIELDS = 3;

/**
 * 22. 12. 2026: Eine neue Liste, ein Board und eine Galerie zeigten nur Namen – alles andere musste man erst in den
 * Einstellungen einschalten. Jetzt stehen die ersten Felder gleich da (ohne das Feld, nach dem gruppiert ist).
 * Wird beim Anlegen gespeichert; vorhandene Ansichten bleiben, wie sie sind.
 */
function glanceProperties(v: DatabaseView, db: Database): DatabaseView["properties"] {
  if (!["board", "list", "gallery"].includes(v.type)) return undefined;
  // Wichtigste Arten zuerst auswählen, dann in der Reihenfolge der Datenbank zeigen.
  const picked = new Set(GLANCE_TYPES.flatMap((t) => db.properties.filter((p) => p.type === t && p.id !== v.groupBy?.propertyID)).slice(0, GLANCE_FIELDS));
  const shown = db.properties.filter((p) => picked.has(p));
  return shown.length ? [titleProperty(db), ...shown].map((p) => ({ id: p.id, visible: true })) : undefined;
}

function viewDefaults(v: DatabaseView, db: Database) {
  const statusOrSelect = db.properties.find((p) => p.type === "status") ?? db.properties.find((p) => p.type === "select");
  switch (v.type) {
    case "board": if (statusOrSelect) v.groupBy = { propertyID: statusOrSelect.id }; break;
    case "calendar": case "timeline": { const d = db.properties.find((p) => p.type === "date"); if (d) v.datePropertyID = d.id; break; }
    case "gallery": v.cardCover = { pageContent: {} }; break;
    case "map": { const p = db.properties.find((x) => x.type === "place"); if (p) v.mapPropertyID = p.id; break; }
    case "chart": {
      const x = statusOrSelect ?? db.properties.find((p) => ["multiSelect", "checkbox", "date"].includes(p.type));
      v.chart = { kind: x ? "bar" : "number", aggregate: "count", dateBucket: "month", showLegend: true, showValues: true, sortByValue: false, ...(x ? { xPropertyID: x.id } : {}) };
      if (!x && v.widgetOf) v.name = "Total";
      break;
    }
  }
  const fields = v.properties ? undefined : glanceProperties(v, db);
  if (fields) v.properties = fields;
}

/** Neue Ansicht (Tab) eines Datenbank-Blocks; legt fehlende Status-/Datums-/Ort-Properties an wie Notion. */
export function addView(store: WorkspaceStore, blockID: string, type: string, name?: string): string | undefined {
  const b = store.blocks.get(blockID);
  const dbID = b?.props?.databaseID;
  const db = dbID ? store.databases.get(dbID) : undefined;
  if (!b || !db) return undefined;
  if (type === "dashboard") return addDashboard(store, blockID, db, name);
  const existing = viewsForBlock(store, blockID);
  const v = newView(store, db.id, blockID, name ?? defaultViewName(type), type, keyBetween(existing[existing.length - 1]?.sortKey, undefined));
  viewDefaults(v, db);
  return store.transact("Add view", (tx) => {
    if (type === "map" && !v.mapPropertyID) {
      const p = newProperty(uniquePropertyName("Place", db), "place");
      updDB(tx, store, db.id, (d) => { d.properties.push(p); });
      v.mapPropertyID = p.id;
    }
    if ((type === "calendar" || type === "timeline") && !v.datePropertyID) {
      const p = newProperty(uniquePropertyName("Date", db), "date");
      updDB(tx, store, db.id, (d) => { d.properties.push(p); });
      v.datePropertyID = p.id;
    }
    if (type === "board" && !v.groupBy?.propertyID) {
      const p = makeProperty(uniquePropertyName("Status", db), "status");
      updDB(tx, store, db.id, (d) => { d.properties.push(p); });
      v.groupBy = { propertyID: p.id };
    }
    tx.put({ kind: "view", data: v });
    tx.update(blockID, (x) => { x.props = { ...(x.props ?? {}), viewIDs: [...(x.props?.viewIDs ?? []), v.id] }; });
    return v.id;
  });
}

/** Widget-Ansicht eines Dashboards (kein Tab) mit Vorgaben je Typ. */
export function makeWidgetView(store: WorkspaceStore, dashboard: DatabaseView, type: string, db: Database, name?: string): DatabaseView {
  const v = newView(store, db.id, dashboard.blockID, name ?? defaultViewName(type), type, "a0");
  v.widgetOf = dashboard.id;
  viewDefaults(v, db);
  return v;
}

function addDashboard(store: WorkspaceStore, blockID: string, db: Database, name?: string): string {
  const existing = viewsForBlock(store, blockID);
  const dash = newView(store, db.id, blockID, name ?? "Dashboard", "dashboard", keyBetween(existing[existing.length - 1]?.sortKey, undefined));
  const total = makeWidgetView(store, dash, "chart", db, "Total");
  total.chart = { kind: "number", aggregate: "count", dateBucket: "month", showLegend: true, showValues: true, sortByValue: false };
  const groupName = db.properties.find((p) => p.type === "status" || p.type === "select")?.name ?? "group";
  const chart = makeWidgetView(store, dash, "chart", db, "By " + groupName);
  const table = makeWidgetView(store, dash, "table", db, richPlain(db.title) || "Table");
  let config: DashboardConfig = { rows: [] };
  config = dashboardInsert(config, total.id, undefined, true);
  const withChart = chart.chart?.kind !== "number";
  if (withChart) config = dashboardInsert(config, chart.id, 0, false);
  config = dashboardInsert(config, table.id, undefined, true);
  dash.dashboard = config;
  const widgets = withChart ? [total, chart, table] : [total, table];
  return store.transact("Add dashboard", (tx) => {
    for (const w of widgets) tx.put({ kind: "view", data: w });
    tx.put({ kind: "view", data: dash });
    tx.update(blockID, (x) => { x.props = { ...(x.props ?? {}), viewIDs: [...(x.props?.viewIDs ?? []), dash.id] }; });
    return dash.id;
  });
}

/** Ansicht ändern (ein Undo-Schritt). */
export function updateView(store: WorkspaceStore, viewID: string, f: (v: DatabaseView) => void, name = "Edit view", coalesce?: string) {
  if (!store.views.has(viewID)) return;
  store.transact(name, (tx) => updView(tx, store, viewID, f), coalesce ? { coalesce } : {});
}

export function renameView(store: WorkspaceStore, viewID: string, name: string) {
  const t = name.trim();
  if (!t) return;
  updateView(store, viewID, (v) => { v.name = t; }, "Rename view");
}

/** Layout wechseln (Table → Board …); ergänzt fehlende Vorgaben des neuen Typs. */
export function setViewType(store: WorkspaceStore, viewID: string, type: string) {
  const v = store.views.get(viewID);
  const db = v && store.databases.get(v.databaseID);
  if (!v || !db || v.type === type || type === "dashboard" || v.type === "dashboard") return;
  updateView(store, viewID, (x) => {
    x.type = type;
    const probe = structuredClone(x);
    viewDefaults(probe, db);
    if (type === "board" && !x.groupBy?.propertyID && probe.groupBy) x.groupBy = probe.groupBy;
    if ((type === "calendar" || type === "timeline") && !x.datePropertyID && probe.datePropertyID) x.datePropertyID = probe.datePropertyID;
    if (type === "gallery" && !x.cardCover && probe.cardCover) x.cardCover = probe.cardCover;
    if (type === "chart" && !x.chart && probe.chart) x.chart = probe.chart;
    if (type === "map" && !x.mapPropertyID && probe.mapPropertyID) x.mapPropertyID = probe.mapPropertyID;
    if (!x.properties && probe.properties) x.properties = probe.properties;
  }, "Change layout");
}

/** Ansicht löschen (die letzte eines Blocks bleibt); ein Dashboard nimmt seine Widgets mit. */
export function deleteView(store: WorkspaceStore, viewID: string) {
  const v = store.views.get(viewID);
  if (!v) return;
  if (v.widgetOf) return removeDashboardWidget(store, v.widgetOf, viewID);
  if (viewsForBlock(store, v.blockID).length <= 1) return;
  const widgets = dashboardWidgetIDs(v.dashboard);
  store.transact("Delete view", (tx) => {
    tx.remove(keyOf("view", viewID));
    for (const w of widgets) if (store.views.get(w)?.widgetOf === viewID) tx.remove(keyOf("view", w));
    tx.update(v.blockID, (b) => { if (b.props?.viewIDs) b.props.viewIDs = b.props.viewIDs.filter((x) => x !== viewID); });
  });
}

/** Kopie direkt hinter dem Original („Name (1)“). */
export function duplicateView(store: WorkspaceStore, viewID: string): string | undefined {
  const v = store.views.get(viewID);
  if (!v) return undefined;
  const list = viewsForBlock(store, v.blockID);
  const i = list.findIndex((x) => x.id === viewID);
  const copy = structuredClone(v);
  copy.id = newID();
  copy.name = v.name + " (1)";
  copy.sortKey = keyBetween(v.sortKey, list[i + 1]?.sortKey);
  copy.stamp = { ...ZERO_STAMP };
  const widgets: DatabaseView[] = [];
  if (copy.dashboard) {
    // Widgets gehören genau einem Dashboard: die Kopie bekommt eigene.
    const map = new Map<string, string>();
    for (const w of dashboardWidgetIDs(copy.dashboard)) {
      const src = store.views.get(w);
      if (!src) continue;
      const nw = structuredClone(src);
      nw.id = newID();
      nw.widgetOf = copy.id;
      map.set(w, nw.id);
      widgets.push(nw);
    }
    for (const row of copy.dashboard.rows) for (const w of row.widgets) w.viewID = map.get(w.viewID) ?? w.viewID;
  }
  return store.transact("Duplicate view", (tx) => {
    for (const w of widgets) tx.put({ kind: "view", data: w });
    tx.put({ kind: "view", data: copy });
    tx.update(v.blockID, (b) => { b.props = { ...(b.props ?? {}), viewIDs: [...(b.props?.viewIDs ?? []), copy.id] }; });
    return copy.id;
  });
}

/** Tab umsortieren: vor `before` (oder ans Ende). */
export function moveView(store: WorkspaceStore, viewID: string, before?: string) {
  const v = store.views.get(viewID);
  if (!v) return;
  const list = viewsForBlock(store, v.blockID).filter((x) => x.id !== viewID);
  let i = before ? list.findIndex((x) => x.id === before) : list.length;
  if (i < 0) i = list.length;
  const sk = keyBetween(list[i - 1]?.sortKey, list[i]?.sortKey);
  updateView(store, viewID, (x) => { x.sortKey = sk; }, "Move view");
}

function fullPropertyList(v: DatabaseView, db: Database): ViewProperty[] {
  const visible = new Set(visiblePropertyIDs(v, db));
  const list: ViewProperty[] = v.properties ? structuredClone(v.properties) : db.properties.map((p) => ({ id: p.id, visible: visible.has(p.id) }));
  for (const p of db.properties) if (!list.some((x) => x.id === p.id)) list.push({ id: p.id, visible: visible.has(p.id) });
  return list;
}

/** Property in einer Ansicht zeigen/verstecken (der Titel bleibt immer sichtbar). */
export function setPropertyVisible(store: WorkspaceStore, viewID: string, propertyID: string, visible: boolean) {
  const v = store.views.get(viewID);
  const db = v && store.databases.get(v.databaseID);
  if (!v || !db) return;
  updateView(store, viewID, (view) => {
    const list = fullPropertyList(v, db);
    const item = list.find((x) => x.id === propertyID);
    if (item) item.visible = visible;
    view.properties = list;
  }, visible ? "Show property" : "Hide property");
}

/** Alle Properties einer Ansicht zeigen oder (bis auf den Titel) verstecken. */
export function setAllPropertiesVisible(store: WorkspaceStore, viewID: string, visible: boolean) {
  const v = store.views.get(viewID);
  const db = v && store.databases.get(v.databaseID);
  if (!v || !db) return;
  const title = titleProperty(db).id;
  updateView(store, viewID, (view) => {
    view.properties = fullPropertyList(v, db).map((x) => ({ ...x, visible: x.id === title ? true : visible }));
  }, visible ? "Show all" : "Hide all");
}

/** Property in der Reihenfolge der Ansicht an `index` verschieben. */
export function movePropertyInView(store: WorkspaceStore, viewID: string, propertyID: string, index: number) {
  const v = store.views.get(viewID);
  const db = v && store.databases.get(v.databaseID);
  if (!v || !db) return;
  updateView(store, viewID, (view) => {
    const list = fullPropertyList(v, db);
    const from = list.findIndex((x) => x.id === propertyID);
    if (from < 0) return;
    const [item] = list.splice(from, 1);
    list.splice(Math.max(0, Math.min(index, list.length)), 0, item!);
    view.properties = list;
  }, "Move property");
}

/**
 * Spalte neben eine andere stellen (Ziehen im Tabellenkopf, „Move left/right“). `shown` ist die Ansicht, wie sie gerade
 * zu sehen ist; ihre Reihenfolge gilt, auch wenn der Bereich Tasks Spalten anders zeigt als gespeichert.
 */
export function placeProperty(store: WorkspaceStore, shown: DatabaseView, propertyID: string, target: { before: string } | { after: string }): boolean {
  const db = store.databases.get(shown.databaseID);
  if (!db || !store.views.get(shown.id)) return false;
  // Sichtbare Spalten in gezeigter Reihenfolge, ausgeblendete dahinter an ihrem Platz untereinander.
  const visible = visiblePropertyIDs(shown, db);
  const list = fullPropertyList(shown, db);
  const byID = new Map(list.map((x) => [x.id, x]));
  const order = visible.filter((id) => id !== propertyID);
  const at = order.indexOf("before" in target ? target.before : target.after);
  if (at < 0 || !visible.includes(propertyID)) return false;
  order.splice("before" in target ? at : at + 1, 0, propertyID);
  if (order.every((id, i) => id === visible[i])) return false;
  updateView(store, shown.id, (view) => {
    view.properties = [...order.map((id) => ({ ...(byID.get(id) ?? { id }), visible: true })), ...list.filter((x) => !order.includes(x.id))];
  }, "Move property");
  return true;
}

/** Spaltenbreite (beim Ziehen zu einem Undo-Schritt zusammengefasst). */
export function setColumnWidth(store: WorkspaceStore, viewID: string, propertyID: string, width: number) {
  const v = store.views.get(viewID);
  const db = v && store.databases.get(v.databaseID);
  if (!v || !db) return;
  updateView(store, viewID, (view) => {
    const list = view.properties ? structuredClone(view.properties) : fullPropertyList(v, db);
    const item = list.find((x) => x.id === propertyID);
    if (item) item.width = width;
    else list.push({ id: propertyID, visible: true, width });
    view.properties = list;
  }, "Resize column", `width:${viewID}:${propertyID}`);
}

/** Mehrere Spaltenbreiten in einem Schritt (ein Rückgängig-Schritt) – z. B. wenn eine Tabelle, die die Breite füllt, ihre gezeigten Breiten festhält. */
export function setColumnWidths(store: WorkspaceStore, viewID: string, widths: Readonly<Record<string, number>>) {
  const v = store.views.get(viewID);
  const db = v && store.databases.get(v.databaseID);
  if (!v || !db) return;
  updateView(store, viewID, (view) => {
    const list = view.properties ? structuredClone(view.properties) : fullPropertyList(v, db);
    for (const [propertyID, width] of Object.entries(widths)) {
      const item = list.find((x) => x.id === propertyID);
      if (item) item.width = width;
      else list.push({ id: propertyID, visible: true, width });
    }
    view.properties = list;
  }, "Resize column", `widths:${viewID}`);
}

export function setSorts(store: WorkspaceStore, viewID: string, sorts: SortRule[]) {
  updateView(store, viewID, (v) => { if (sorts.length) v.sorts = sorts; else delete v.sorts; }, "Sort");
}

export function setFilter(store: WorkspaceStore, viewID: string, filter: FilterGroup | undefined) {
  updateView(store, viewID, (v) => { if (filter && filter.items.length) v.filter = filter; else delete v.filter; }, "Filter");
}

export function setGroupBy(store: WorkspaceStore, viewID: string, rule: GroupRule | undefined) {
  updateView(store, viewID, (v) => {
    if (rule) v.groupBy = rule;
    // „All tasks“ ist ohne eigene Regel nach Status gruppiert (`taskListGroup`): „None“ steht dort als leere Regel.
    else if (viewID === WORKSPACE_TASKS_LIST_ID) v.groupBy = { propertyID: "" };
    else delete v.groupBy;
  }, "Group");
}

/** Reihenfolge der Gruppen nach Farbe des Status: was auf dich wartet, was läuft, was offen ist, zuletzt Fertiges. */
const STATUS_ORDER: Record<string, number> = { purple: 0, pink: 0, red: 1, orange: 2, yellow: 2, blue: 2 };

/**
 * „All tasks“ im Bereich Tasks ist nach Status gruppiert, solange niemand etwas anderes wählt (22. 12. 2026, v13). Nur
 * Anzeige: vorhandene Workspaces werden dafür nicht umgeschrieben, und eine gespeicherte Regel geht immer vor.
 */
export function taskListGroup(view: DatabaseView, db: Database): GroupRule | undefined {
  if (view.id !== WORKSPACE_TASKS_LIST_ID || view.type !== "table" || view.groupBy) return undefined;
  const status = db.properties.find((p) => p.type === "status");
  if (!status) return undefined;
  const done = new Set(status.statusGroups?.at(-1)?.optionIDs ?? []);
  const rank = (o: { id: string; color: string }) => (done.has(o.id) ? 4 : STATUS_ORDER[o.color] ?? 3);
  const groupOrder = (status.options ?? []).map((o, i) => [rank(o), i, o.id] as const).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(([, , id]) => id);
  return { propertyID: status.id, hideEmptyGroups: true, groupOrder: [...groupOrder, ""] };
}

/** Gruppe ein-/ausblenden. */
export function setGroupHidden(store: WorkspaceStore, viewID: string, groupID: string, hidden: boolean) {
  updateView(store, viewID, (v) => {
    if (!v.groupBy) return;
    const rest = (v.groupBy.hiddenGroups ?? []).filter((x) => x !== groupID);
    if (hidden) rest.push(groupID);
    if (rest.length) v.groupBy.hiddenGroups = rest;
    else delete v.groupBy.hiddenGroups;
  }, hidden ? "Hide group" : "Show group");
}

export function setCalculation(store: WorkspaceStore, viewID: string, propertyID: string, fn: string) {
  updateView(store, viewID, (v) => {
    const calc = { ...(v.calculations ?? {}) };
    if (fn === "none") delete calc[propertyID];
    else calc[propertyID] = fn;
    if (Object.keys(calc).length) v.calculations = calc;
    else delete v.calculations;
  }, "Calculate");
}

export function updateChart(store: WorkspaceStore, viewID: string, f: (c: ChartConfig) => void) {
  updateView(store, viewID, (v) => {
    const c: ChartConfig = v.chart ? v.chart : { kind: "bar", aggregate: "count", dateBucket: "month", showLegend: true, showValues: true, sortByValue: false };
    f(c);
    v.chart = c;
  }, "Edit chart");
}

// MARK: Dashboard (Swift DashboardConfig, rein)

export function dashboardWidgetIDs(c: DashboardConfig | undefined): string[] {
  return c ? c.rows.flatMap((r) => r.widgets.map((w) => w.viewID)) : [];
}

/** 12 Spalten gleichmäßig verteilen (Rest an die ersten Widgets). */
export function evenWidths(n: number): number[] {
  if (n <= 0) return [];
  const base = Math.floor(DASHBOARD_COLUMNS / n), extra = DASHBOARD_COLUMNS % n;
  return Array.from({ length: n }, (_, i) => base + (i < extra ? 1 : 0));
}
const widget = (viewID: string, width = DASHBOARD_COLUMNS) => ({ id: newID(), viewID, width });
const spread = (row: DashboardConfig["rows"][number]) => { const w = evenWidths(row.widgets.length); row.widgets.forEach((x, i) => { x.width = w[i]!; }); };

/** Widget in neue Zeile (`rowIndex` fehlt/voll) oder neben die Widgets von Zeile `rowIndex`. */
export function dashboardInsert(config: DashboardConfig, viewID: string, rowIndex: number | undefined, newRow: boolean): DashboardConfig {
  const c = structuredClone(config);
  const r = rowIndex !== undefined ? c.rows[rowIndex] : undefined;
  if (!newRow && r && r.widgets.length < DASHBOARD_MAX_WIDGETS_PER_ROW) {
    r.widgets.push(widget(viewID));
    spread(r);
  } else {
    const row = { id: newID(), widgets: [widget(viewID)] };
    const at = rowIndex === undefined ? undefined : newRow ? rowIndex : rowIndex + 1;
    if (at !== undefined && at >= 0 && at <= c.rows.length) c.rows.splice(at, 0, row);
    else c.rows.push(row);
  }
  return c;
}

export function dashboardRemove(config: DashboardConfig, viewID: string): DashboardConfig {
  const c = structuredClone(config);
  for (let r = c.rows.length - 1; r >= 0; r--) {
    const row = c.rows[r]!;
    const i = row.widgets.findIndex((w) => w.viewID === viewID);
    if (i < 0) continue;
    row.widgets.splice(i, 1);
    if (row.widgets.length === 0) c.rows.splice(r, 1);
    else spread(row);
  }
  return c;
}

/** Breite 1…12; der Nachbar rechts (sonst links) gleicht aus, die Zeile bleibt bei 12 Spalten. */
export function dashboardSetWidth(config: DashboardConfig, viewID: string, width: number): DashboardConfig {
  const c = structuredClone(config);
  for (const row of c.rows) {
    const i = row.widgets.findIndex((w) => w.viewID === viewID);
    if (i < 0) continue;
    const n = row.widgets.length;
    if (n === 1) { row.widgets[i]!.width = DASHBOARD_COLUMNS; break; }
    const j = i + 1 < n ? i + 1 : i - 1;
    const pair = row.widgets[i]!.width + row.widgets[j]!.width;
    const w = Math.min(Math.max(1, width), pair - 1);
    row.widgets[i]!.width = w;
    row.widgets[j]!.width = pair - w;
    break;
  }
  return c;
}

/** Widget in Zeile `toRow` an `index` (oder als neue Zeile bei `toRow`) verschieben. */
export function dashboardMove(config: DashboardConfig, viewID: string, toRow: number, index?: number, newRow = false): DashboardConfig {
  let c = structuredClone(config);
  const from = c.rows.findIndex((r) => r.widgets.some((w) => w.viewID === viewID));
  if (from < 0) return c;
  const sourceID = c.rows[from]!.id;
  const destID = c.rows[toRow]?.id;
  if (!newRow && destID === sourceID && index !== undefined) {
    const ws = c.rows[from]!.widgets;
    const cur = ws.findIndex((w) => w.viewID === viewID);
    const [w] = ws.splice(cur, 1);
    ws.splice(Math.min(Math.max(0, index > cur ? index - 1 : index), ws.length), 0, w!);
    return c;
  }
  if (!newRow && destID !== undefined && c.rows.find((r) => r.id === destID)!.widgets.length >= DASHBOARD_MAX_WIDGETS_PER_ROW) return c;
  c = dashboardRemove(c, viewID);
  if (newRow || destID === undefined) {
    c.rows.splice(Math.min(Math.max(0, toRow), c.rows.length), 0, { id: newID(), widgets: [widget(viewID)] });
  } else {
    const dest = c.rows.find((r) => r.id === destID);
    if (dest) {
      dest.widgets.splice(Math.min(Math.max(0, index ?? dest.widgets.length), dest.widgets.length), 0, widget(viewID));
      spread(dest);
    }
  }
  return c;
}

/** Widget hinzufügen (Standard: Datenbank des Dashboards); neue Zeile oder neben `rowIndex`. */
export function addDashboardWidget(store: WorkspaceStore, dashboardID: string, type: string, opts: { databaseID?: string; rowIndex?: number; newRow?: boolean } = {}): string | undefined {
  const dash = store.views.get(dashboardID);
  const db = dash && store.databases.get(opts.databaseID ?? dash.databaseID);
  if (!dash || dash.type !== "dashboard" || !WIDGET_TYPES.includes(type) || !db) return undefined;
  const w = makeWidgetView(store, dash, type, db);
  return store.transact("Add widget", (tx) => {
    tx.put({ kind: "view", data: w });
    updView(tx, store, dashboardID, (v) => { v.dashboard = dashboardInsert(v.dashboard ?? { rows: [] }, w.id, opts.rowIndex, opts.newRow ?? true); });
    return w.id;
  });
}

export function removeDashboardWidget(store: WorkspaceStore, dashboardID: string, viewID: string) {
  if (!store.views.has(dashboardID)) return;
  store.transact("Remove widget", (tx) => {
    updView(tx, store, dashboardID, (v) => { if (v.dashboard) v.dashboard = dashboardRemove(v.dashboard, viewID); });
    // Nur ein eigenes Widget verschwindet ganz; eine Ansicht, die woanders steht, verliert bloß ihren Platz hier.
    if (store.views.get(viewID)?.widgetOf === dashboardID) tx.remove(keyOf("view", viewID));
  });
}

export function setDashboardWidgetWidth(store: WorkspaceStore, dashboardID: string, viewID: string, width: number) {
  updateView(store, dashboardID, (v) => { if (v.dashboard) v.dashboard = dashboardSetWidth(v.dashboard, viewID, width); }, "Resize widget");
}

export function moveDashboardWidget(store: WorkspaceStore, dashboardID: string, viewID: string, toRow: number, index?: number, newRow = false) {
  updateView(store, dashboardID, (v) => { if (v.dashboard) v.dashboard = dashboardMove(v.dashboard, viewID, toRow, index, newRow); }, "Move widget");
}

export function setDashboardRowHeight(store: WorkspaceStore, dashboardID: string, rowID: string, height: number | undefined) {
  updateView(store, dashboardID, (v) => {
    const r = v.dashboard?.rows.find((x) => x.id === rowID);
    if (!r) return;
    if (height === undefined) delete r.height;
    else r.height = height;
  }, "Resize row");
}
