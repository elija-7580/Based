// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Optionen, Ansichten und Dashboards (Herkunft siehe database-ops.ts). Eigene Datei, weil der Store-Worker sie vor dem
// ersten Bild nicht braucht.
import { ZERO_STAMP } from "../hlc.js";
import type { Database, DatabaseView, FilterGroup, PropertySchema } from "../model/records.js";
import { keyBetween } from "../sortkeys.js";
import { enumCase, richPlain, titleProperty } from "../query/rows.js";
import { newID } from "./conversion.js";
import { keyOf, type WorkspaceStore } from "./store.js";
import { updDB, updView, updProp, newView, newBlock, newProperty, makeProperty, type InsertPosition, sortKeyIn, setRowValue, allRows } from "./database-tx.js";
import { WORKSPACE_TASKS_LIST_ID } from "./database-tasks.js";
import { type GroupRule, type SortRule, type ChartConfig, type DashboardConfig, DASHBOARD_COLUMNS, DASHBOARD_MAX_WIDGETS_PER_ROW, WIDGET_TYPES, defaultViewName, pv, viewsForBlock, visiblePropertyIDs, uniquePropertyName, updateProperty, forgetOption } from "./database-ops.js";

type ViewProperty = NonNullable<DatabaseView["properties"]>[number];
type SelectOption = NonNullable<PropertySchema["options"]>[number];

const TEXT_COLORS = ["default", "gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"] as const;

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

// MARK: Optionen

/**
 * Neue Option (Farbe zyklisch); gibt es den Namen schon, dessen ID. `id` legt die Kennung fest, damit dieselbe
 * Option auf zwei Geräten nur einmal entsteht; ist sie hier schon vergeben (Option umbenannt), zählt eine neue.
 */
export function addOption(store: WorkspaceStore, databaseID: string, propertyID: string, name: string, color?: string, statusGroup?: string, id?: string): string | undefined {
  const p = store.databases.get(databaseID)?.properties.find((x) => x.id === propertyID);
  const trimmed = name.trim();
  if (!p || !trimmed) return undefined;
  const existing = p.options?.find((o) => o.name.toLocaleLowerCase() === trimmed.toLocaleLowerCase());
  if (existing) return existing.id;
  const palette = TEXT_COLORS.filter((c) => c !== "default");
  const optionID = id !== undefined && !p.options?.some((o) => o.id === id) ? id : newID();
  const option: SelectOption = { id: optionID, name: trimmed, color: color ?? palette[(p.options?.length ?? 0) % palette.length]! };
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

export function setSwimlanes(store: WorkspaceStore, viewID: string, propertyID: string | undefined) {
  updateView(store, viewID, (v) => { if (propertyID) v.swimlanePropertyID = propertyID; else delete v.swimlanePropertyID; }, "Swimlanes");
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
