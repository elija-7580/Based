// BSD-155: Datenbank-Operationen des TS-Kerns, portiert aus BasedCore Store/DatabaseOps.swift,
// Store/RelationIntegrity.swift (BSD-31) und Model/Chart.swift (DashboardConfig). Jede Operation ist genau
// eine Store-Transaktion (ein Undo-Schritt); Reparaturen (Spiegel, Rollups, Ansichten) laufen in derselben.
import { ZERO_STAMP } from "../hlc.js";
import type { Block, Database, DatabaseView, FilterGroup, FilterItem, PropertySchema, PropertyValue, RichText, WireRecord } from "../model/records.js";
import { withoutOrigin } from "../interop/import-origin.js";
import { isTaskTracker } from "../model/task-tracker.js";
import { keyBetween, keysBetween } from "../sortkeys.js";
import { databaseOfRow, enumCase, propertyByName, richPlain, TITLE_PROPERTY_ID, titleProperty } from "../query/rows.js";
import { newID, plainString, propertyConversion } from "./conversion.js";
import { mirrorOf } from "./relations.js";
import { afterRemoteMerge, type Tx, type WorkspaceStore } from "./store.js";
import { updDB, updView, updProp, newView, newBlock, newProperty, makeProperty, type InsertPosition, sortKeyIn, relationIDs, setRowValue, allRows } from "./database-tx.js";
export { isTaskTracker, TASK_TRACKER_KIND } from "../model/task-tracker.js";
// Direkt weitergereicht (siehe dort): Was hier steht, lädt der Store-Worker schon beim Start.
export * from "./database-tasks.js";
export type { InsertPosition } from "./database-tx.js";
export * from "./database-views.js";

export type ViewType = DatabaseView["type"];
export type GroupRule = NonNullable<DatabaseView["groupBy"]>;
export type SortRule = NonNullable<DatabaseView["sorts"]>[number];
export type ChartConfig = NonNullable<DatabaseView["chart"]>;
export type DashboardConfig = NonNullable<DatabaseView["dashboard"]>;
type ViewProperty = NonNullable<DatabaseView["properties"]>[number];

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
export function uniquePropertyName(name: string, db: Database): string {
  let candidate = name;
  for (let n = 2; propertyNamed(db, candidate); n++) candidate = `${name} ${n}`;
  return candidate;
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
