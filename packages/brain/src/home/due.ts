// BSD-278: fällige Aufgaben aus den Datenbanken des Nutzers für den rechten Bogen der Startseite – rein, ohne DOM.
// Welche Datenbanken zählen (entschieden im Nachtlauf 11.11., Vorschlag aus dem Eintrag): jede mit einer Datums-
// Property und einer Status- oder Checkbox-Property. Eine Zeile ist fällig, wenn ihr Datum (erste Datums-Property,
// Beginn) im Fenster liegt und sie nicht erledigt ist (Status in der Gruppe „Complete“ bzw. Checkbox angehakt).
// Überfälliges von heute (Uhrzeit vorbei, ganztägig heute) liegt auf „now“, damit es rechts sichtbar bleibt.
import { containingPage, databaseOfRow, isRunsDatabase, isTrashed, liveScan, parseKey, plainText, resolveDate, rowsOf, titleOf, WORKSPACE_TASKS_DATABASE_ID, type Block, type Database, type PropertySchema, type RecordKeyString, type StoreChange, type WorkspaceStore } from "@based/core";
import { SWIFT_EPOCH_MS } from "../agents/basics.js";
import { CRM_BLOCK_ID } from "../crm/customers.js";
import { isDayTitle } from "./dayPage.js";

export interface DueItem {
  /** Derived for personal Home and the main conversation. Never stored on the row. */
  priority?: import("./priorities.js").TaskPriority;
  rowID: string;
  title: string;
  databaseID: string;
  databaseTitle: string;
  /** Fälligkeit (ms seit 1970); ganztägig = lokale Mitternacht des Tages. */
  dueMs: number;
  allDay: boolean;
  /** Offene Aufgabe ohne Datum (`openTasks`); `dueMs` ist dann 0. */
  undated?: boolean;
  /** Offenes Kästchen in einer Seite (`openTodos`): Kennung des To-do-Blocks; `rowID` ist dann die Seite, auf der es steht. */
  todoID?: string;
  /** Kästchen: zuletzt geändert (ms seit 1970). Home klappt damit ältere Kästchen ein. */
  changedMs?: number;
}

const toMs = (swift: number) => swift * 1000 + SWIFT_EPOCH_MS;

/** Erledigt-Gruppe eines Status: „Complete“/„Done“/„Erledigt“, sonst die letzte von mindestens drei Gruppen. */
function doneOptionIDs(p: PropertySchema): Set<string> {
  const groups = p.statusGroups ?? [];
  const g = groups.find((x) => /^(complete|completed|done|erledigt|fertig)$/i.test(x.name.trim())) ?? (groups.length >= 3 ? groups[groups.length - 1] : undefined);
  return new Set(g?.optionIDs ?? []);
}

interface Rule {
  date: PropertySchema;
  isDone: (row: Block) => boolean;
}

/** Zählt die Datenbank? Dann: welche Datums-Property und wann ist eine Zeile erledigt. */
export function dueRule(db: Database): Rule | undefined {
  // 11.12.2026: Hat die Datenbank mehrere Datums-Spalten (Tasks: Start und Due), zählt die Fälligkeit, nicht der Beginn.
  const dates = db.properties.filter((p) => p.type === "date");
  const date = dates.find((p) => /^(due|due date|deadline|fällig|fällig am|frist)$/i.test(p.name.trim())) ?? dates[0];
  if (!date) return undefined;
  const status = db.properties.find((p) => p.type === "status");
  if (status) {
    const done = doneOptionIDs(status);
    return { date, isDone: (row) => { const v = row.values?.[status.id] as { status?: { _0?: string } } | undefined; return v?.status?._0 !== undefined && done.has(v.status._0); } };
  }
  const box = db.properties.find((p) => p.type === "checkbox");
  if (box) return { date, isDone: (row) => (row.values?.[box.id] as { checkbox?: { _0?: boolean } } | undefined)?.checkbox?._0 === true };
  return undefined;
}

/** Elija 24.12.2026: je Datenbank abschaltbar, ob ihre Zeilen auf Home (und im Überblick der Agenten) als fällig zählen. */
export const hiddenOnHome = (store: WorkspaceStore, db: Database): boolean => store.blocks.get(db.blockID)?.props?.format?.hideOnHome === true;

/**
 * Fällige, offene Zeilen mit Datum in [fromMs, toMs], nach Fälligkeit sortiert. Alle, außer man gibt `limit` an: Ein
 * stiller Schnitt nimmt immer die spätesten Tage weg. `cuts` (aufsteigend) teilt das Fenster in Abschnitte; `limit`
 * gilt dann je Abschnitt, damit ein voller Tag die folgenden nicht verdrängt.
 */
export function dueItems(store: WorkspaceStore, fromMs: number, toMs_: number, limit = Infinity, cuts: readonly number[] = [], exclude?: ReadonlySet<string>,
  options?: { keepOlder: ReadonlySet<string>; compare: (a: string, b: string) => number }): DueItem[] {
  const found: { row: Block; dueMs: number; allDay: boolean; db: Database }[] = [];
  for (const db of store.databases.values()) {
    if (!store.blocks.has(db.blockID) || isTrashed(store, db.blockID)) continue;
    // Firmen, Personen und Pipelines (Customers) haben Datumsfelder wie „Last interacted“, aber nichts wird dort fällig.
    if (store.blocks.get(db.blockID)?.parent === "b:" + CRM_BLOCK_ID) continue;
    // Läufe der Agenten (24.12.2026): „Started“ ist ein Zeitpunkt, keine Fälligkeit; was dich braucht, meldet der Lauf selbst.
    if (isRunsDatabase(store.blocks.get(db.blockID))) continue;
    if (hiddenOnHome(store, db)) continue;
    const rule = dueRule(db);
    if (!rule) continue;
    // 24.12.2026 (Elija: „manche gehen weg, manche nicht … macht wenig Sinn“): Nur was sich erledigen lässt, ist eine
    // Aufgabe. Ein Status ohne Erledigt-Gruppe galt als „nie erledigt“: solche Zeilen standen mit Kästchen auf Home und
    // im Kalender, und das Abhaken ging nicht. `dueRule` bleibt, wie es ist (andere lesen daraus nur die Datums-Spalte).
    if (!doneValue(db)) continue;
    for (const row of rowsOf(store, db.id)) {
      if (exclude?.has(row.id) || row.props?.isTemplate) continue;
      const v = (row.values?.[rule.date.id] as { date?: { _0?: { start: number; includeTime: boolean } } } | undefined)?.date?._0;
      if (!v) continue;
      const at = toMs(resolveDate(v).start);
      if ((at < fromMs && !options?.keepOlder.has(row.id)) || at > toMs_ || rule.isDone(row)) continue;
      found.push({ row, dueMs: at, allDay: !v.includeTime, db });
    }
  }
  // Titel erst nach dem Sortieren, nur bis `limit` voll ist: ein großer Tracker hat tausende fällige Zeilen.
  found.sort((a, b) => a.dueMs - b.dueMs || options?.compare(a.row.id, b.row.id) || (a.row.id < b.row.id ? -1 : 1));
  const out: DueItem[] = [];
  let part = 0, taken = 0;
  for (const { row, dueMs, allDay, db } of found) {
    while (part < cuts.length && dueMs >= cuts[part]!) { part++; taken = 0; }
    if (taken >= limit) { if (part >= cuts.length) break; continue; }
    const title = titleOf(store, row.id) || "Untitled";
    if (isDayTitle(title)) continue;
    out.push({ rowID: row.id, title, databaseID: db.id, databaseTitle: plainText(db.title) || "Untitled", dueMs, allDay });
    taken++;
  }
  return out;
}

export const HOME_OPEN_LIMIT = 8;

/**
 * Polish 12.12.2026: Offene Aufgaben ohne Datum aus dem Tracker des Bereichs Tasks – sonst fehlte auf Home alles, was
 * man in Tasks ohne Fälligkeit anlegt. Nur dieser eine Tracker (andere Datenbanken ohne Datum würden Home fluten),
 * neueste zuerst, höchstens `limit`.
 */
export function openTasks(store: WorkspaceStore, limit = HOME_OPEN_LIMIT, exclude?: ReadonlySet<string>): DueItem[] {
  const db = store.databases.get(WORKSPACE_TASKS_DATABASE_ID);
  if (!db || !store.blocks.has(db.blockID) || isTrashed(store, db.blockID) || hiddenOnHome(store, db)) return [];
  const rule = dueRule(db);
  if (!rule) return [];
  const dbTitle = plainText(db.title) || "Tasks";
  const out: DueItem[] = [];
  for (const row of [...rowsOf(store, db.id)].reverse()) {
    if (out.length >= limit) break;
    if (exclude?.has(row.id) || row.props?.isTemplate || rule.isDone(row)) continue;
    if ((row.values?.[rule.date.id] as { date?: { _0?: unknown } } | undefined)?.date?._0) continue;
    out.push({ rowID: row.id, title: titleOf(store, row.id) || "Untitled", databaseID: db.id, databaseTitle: dbTitle, dueMs: 0, allDay: true, undated: true });
  }
  return out;
}

/**
 * Offene Aufgaben für eine eigene App (28.12.2026): ohne `ids` alle aus dem Tracker des Bereichs Tasks, sonst genau
 * diese Zeilen, soweit sie offen sind. Mit Datum zuerst (das früheste oben), danach die ohne, neueste zuerst.
 */
export function openTaskList(store: WorkspaceStore, ids?: readonly string[], limit = 200): DueItem[] {
  const rows = ids ? ids.map((id) => store.blocks.get(id)).filter((b): b is Block => b !== undefined && b.parent.startsWith("d:") && b.trashedAt === undefined)
    : [...rowsOf(store, WORKSPACE_TASKS_DATABASE_ID)].reverse();
  const rules = new Map<string, Rule | undefined>();
  const dated: DueItem[] = [], undated: DueItem[] = [];
  for (const row of rows) {
    const db = store.databases.get(row.parent.slice(2));
    if (!db || row.props?.isTemplate) continue;
    if (!rules.has(db.id)) rules.set(db.id, isTrashed(store, db.blockID) ? undefined : dueRule(db));
    const rule = rules.get(db.id);
    if (!rule || rule.isDone(row)) continue;
    const at = (row.values?.[rule.date.id] as { date?: { _0?: { start: number; includeTime: boolean } } } | undefined)?.date?._0;
    const item = { rowID: row.id, title: titleOf(store, row.id) || "Untitled", databaseID: db.id, databaseTitle: plainText(db.title) || "Tasks" };
    if (at) dated.push({ ...item, dueMs: toMs(resolveDate(at).start), allDay: !at.includeTime });
    else if (undated.length < limit) undated.push({ ...item, dueMs: 0, allDay: true, undated: true });
  }
  return [...dated.sort((a, b) => a.dueMs - b.dueMs), ...undated].slice(0, limit);
}

/** Titel der Seite, die ein neuer Workspace mitbringt (apps/web worker/host.ts `createWelcome`). */
const WELCOME_PAGE_TITLE = "Welcome to Based";

/** So viele offene Kästchen stehen höchstens auf Home (neueste zuerst). */
export const OPEN_TODOS_LIMIT = 30;

/** Was im JSON eines Blocks stehen muss, damit er ein Kästchen sein kann (Vorfilter für `scanBlocks`). */
const TODO_HINTS = ['"todo"'] as const;

/** Offenes Kästchen mit Text – ohne Blick auf Seite und Papierkorb der Eltern (die prüft `OpenTodoIndex.list`). */
const isOpenTodo = (b: Block): boolean => b.type === "todo" && b.props?.checked !== true && b.trashedAt === undefined && plainText(b.text).trim() !== "";

/** Wie `OpenTodoIndex`, folgt dem Store: einmal gesucht (mit `prepareScans` in Stücken), danach nachgeführt. */
export const heldTodos = liveScan(TODO_HINTS, () => {
  const index = new OpenTodoIndex();
  return { index, apply: (s: WorkspaceStore, change: StoreChange) => index.apply(s, change.keys) };
}, (s, b) => s.index.reindex(b.id, b));

/**
 * Die offenen Kästchen des Workspaces, einmal gesucht und danach mit den Änderungen des Stores nachgeführt (wie
 * `LinkIndex`). ADR 0017 Stufe B: Home fragt die Kästchen beim Start und bei jeder Änderung an Titeln oder Gliederung.
 * Ein Durchlauf über `store.blocks` holte dafür den ganzen Workspace in den Speicher (Fast start dahin) – deshalb
 * sucht `scanBlocks` sie in der Datei (Vorfilter nach dem Typ), und wer den Index behält, sucht nur einmal.
 */
export class OpenTodoIndex {
  private readonly todos = new Map<string, Block>();

  static fromStore(store: WorkspaceStore): OpenTodoIndex {
    const idx = new OpenTodoIndex();
    store.scanBlocks(TODO_HINTS, (b) => idx.reindex(b.id, b));
    return idx;
  }

  /** Einen Block neu einordnen (`undefined` = gelöscht). */
  reindex(id: string, b: Block | undefined): void {
    if (b && isOpenTodo(b)) this.todos.set(id, b);
    else this.todos.delete(id);
  }

  /** Geänderte Records nachführen (Schlüssel aus `StoreChange.keys`). */
  apply(store: WorkspaceStore, keys: Iterable<RecordKeyString>): void {
    for (const key of keys) {
      const { kind, id } = parseKey(key);
      if (kind === "block") this.reindex(id, store.blocks.get(id));
    }
  }

  /** Wie `openTodos`: Seite, Vorlage und Papierkorb gelten zum Zeitpunkt der Abfrage. */
  list(store: WorkspaceStore, limit = OPEN_TODOS_LIMIT): { items: DueItem[]; total: number } {
    const found: { block: Block; pageID: string }[] = [];
    for (const b of this.todos.values()) {
      // Seite und Papierkorb ab dem Elternteil: so wird das Kästchen selbst nicht nachgeladen, und Seiten liegen als
      // Gerüst ohnehin im Speicher (ein Kästchen ist nie selbst eine Seite, sein eigenes `trashedAt` prüft `isOpenTodo`).
      if (!b.parent.startsWith("b:")) continue;
      const parentID = b.parent.slice(2);
      const pageID = containingPage(store, parentID);
      const page = pageID ? store.blocks.get(pageID) : undefined;
      if (!pageID || !page || page.props?.isTemplate === true || isTrashed(store, parentID)) continue;
      // Die vier Kästchen der Willkommensseite sind eine Anleitung, keine Aufgaben: ein neuer Workspace beginnt leer.
      if (page.parent === "w" && plainText(page.text) === WELCOME_PAGE_TITLE) continue;
      found.push({ block: b, pageID });
    }
    found.sort((a, b) => b.block.updatedAt - a.block.updatedAt || (a.block.id < b.block.id ? -1 : 1));
    const items = found.slice(0, limit).map(({ block, pageID }): DueItem => ({
      rowID: pageID, title: plainText(block.text).trim(), databaseID: "", databaseTitle: titleOf(store, pageID) || "Untitled",
      dueMs: 0, allDay: true, undated: true, todoID: block.id, changedMs: toMs(block.updatedAt),
    }));
    return { items, total: found.length };
  }
}

/**
 * BSD-686 (Elija): jedes nicht abgehakte Kästchen aus allen Seiten steht auf Home, dort abhakbar oder in eine Aufgabe
 * umwandelbar. Liest alle To-do-Blöcke mit Text, die nicht abgehakt sind und nicht im Papierkorb, in einer Vorlage
 * oder auf der mitgelieferten Willkommensseite stehen; zuletzt geänderte zuerst. `total` zählt alle, auch die über `limit` hinaus.
 * Ohne `index` wird einmal gesucht (ohne den Workspace zu laden); die App gibt ihren nachgeführten Index mit.
 */
export function openTodos(store: WorkspaceStore, limit = OPEN_TODOS_LIMIT, index: OpenTodoIndex = OpenTodoIndex.fromStore(store)): { items: DueItem[]; total: number } {
  return index.list(store, limit);
}

/** Property und Wert, mit denen eine Zeile dieser Datenbank als erledigt gilt (Gegenstück zu `dueRule`). */
export function doneValue(db: Database): { propertyID: string; kind: "status" | "checkbox"; value: string | boolean } | undefined {
  if (!db.properties.some((p) => p.type === "date")) return undefined;
  const status = db.properties.find((p) => p.type === "status");
  if (status) {
    const id = [...doneOptionIDs(status)].find((o) => status.options?.some((x) => x.id === o));
    return id === undefined ? undefined : { propertyID: status.id, kind: "status", value: id };
  }
  const box = db.properties.find((p) => p.type === "checkbox");
  return box ? { propertyID: box.id, kind: "checkbox", value: true } : undefined;
}

/** Stand einer Aufgabe (`dueState`): erst ihr Titel, dann ob und wann sie erledigt wurde und für welchen Tag sie steht. */
export interface DueState {
  title: string;
  done: boolean;
  /** Zuletzt geändert (ms seit 1970); bei einer erledigten Zeile spätestens der Zeitpunkt des Abhakens. */
  changedMs: number;
  /** Fälligkeit (ms seit 1970); fehlt ohne Datum. */
  dueMs?: number;
  /** Ein vorbereiteter Entwurf steht in der Aufgabe (`taskDraft`, von `taskState` ergänzt). */
  draft?: true;
}

/** Eine einzelne Aufgabe, auch wenn sie erledigt ist (`dueItems` kennt nur offene). `null`: gelöscht, im Papierkorb oder keine Aufgabe. */
export function dueState(store: WorkspaceStore, rowID: string): DueState | null {
  const row = store.blocks.get(rowID), db = databaseOfRow(store, rowID), rule = db && dueRule(db);
  if (!row || !rule || isTrashed(store, rowID)) return null;
  const at = (row.values?.[rule.date.id] as { date?: { _0?: { start: number; includeTime: boolean } } } | undefined)?.date?._0;
  return { title: titleOf(store, rowID) || "Untitled", done: rule.isDone(row), changedMs: toMs(row.updatedAt), ...(at === undefined ? {} : { dueMs: toMs(resolveDate(at).start) }) };
}
