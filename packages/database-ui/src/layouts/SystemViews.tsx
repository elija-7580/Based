// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Diagramm, Karte, Formular und Dashboard, wenn das System sie zeichnet (iPhone-App, SwiftUI). Wie bei der Liste
// (SystemList.tsx) entsteht hier eine Beschreibung ohne Aussehen: Punkte, Pins, Fragen und Ausschnitte kommen aus
// denselben Funktionen wie im Browser (logic/chart.ts, map/pins.ts, useFormFill.ts). Zur Hülle geht nur, was zu sehen
// ist, nie eine Angabe je Zeile. Gezeichnet wird das in apps/mobile/ios/App/Screens/View*.swift.
import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  calendarDateProperty, isCompleted, plainText, QueryEngine, watchDatabase,
  type Block, type Database, type DatabaseView, type QueryResult,
} from "@based/core";
import { CellEditor } from "../cells/CellEditor.js";
import { DBContext, RowNoun, ShellSlots, useDatabaseContext, useDB, useIncluded, type DBContextValue } from "../context.js";
import { checkable, checkRow, hasAppRows, sourceLocked } from "../logic/appRows.js";
import { chartData, describeChart, type SystemChart } from "../logic/chart.js";
import { dueLabel } from "../logic/due.js";
import { countConditions, scoped } from "../logic/filters.js";
import { formDescription, formTitle, type FormAnswer, type PlaceAnswer } from "../logic/form.js";
import { rowTitle } from "../logic/rowTitle.js";
import { storedDate } from "../logic/values.js";
import { fitBounds, project, type Size, type Viewport } from "../map/geo.js";
import { centerOf, clustersIn, openPins, projectRows, regionOf, viewportOf, type Region } from "../map/pins.js";
import { mapRows } from "../map/rows.js";
import { FilterEditor } from "../menus/FilterEditor.js";
import { SortEditor } from "../menus/SortEditor.js";
import { ViewSettings } from "../menus/ViewSettings.js";
import type { Anchor } from "../ui.js";
import { useFormFill } from "../useFormFill.js";
import { useQuery } from "../ViewBody.js";
import { mapProperty } from "./Map.js";
import { cardProperties, useAddRow } from "./shared.js";
import { fieldText, SystemList, type SystemChoice, type SystemListProps, type SystemRow } from "./SystemList.js";

export type SystemChartView = SystemChart & {
  /** Der angetippte Wert und seine Zeilen. */
  picked?: { id: string; title: string; rows: SystemRow[] };
  /** Noch einmal derselbe Wert schließt ihn. */
  onPick: (markID: string) => void;
};
export interface SystemPin { id: string; lat: number; lon: number; title: string; /** So viele Zeilen liegen hier zusammen. */ count?: number; on?: true }
export type SystemPlaceRow = Pick<SystemRow, "id" | "title" | "icon" | "detail">;
export interface SystemMap {
  /** Wechselt `rev`, fährt die Karte dorthin. */
  fit: { region: Region; rev: number }; pins: SystemPin[]; /** So viele Zeilen haben einen Ort, auch außerhalb des Bilds. */ placed: number;
  /** Was unten auf der Karte steht: die Zeile des Pins, die `index`-te von `count` an dieser Stelle. */
  picked?: { index: number; count: number; row: SystemRow };
  none: { count: number; rows: SystemPlaceRow[]; more: boolean; /** Der Ort lässt sich eintragen. */ add: boolean };
  /** Die Karte steht woanders; `size` in Punkten. */
  onRegion: (region: Region, size: Size) => void;
  onPin: (id: string) => void; onTurn: (by: number) => void; onCenter: () => void; onAll: () => void; onClose: () => void;
  onLocate: (rowID: string) => void; onMore: () => void;
}
export interface SystemQuestion {
  id: string; label: string; type: string; required: boolean; help?: string; error?: string;
  text?: string; on?: boolean; choices?: SystemChoice[]; /** Ort: seine Felder; ihre Kennung steht in `onSet` hinter der Frage. */ parts?: { id: string; label: string; text: string; hint?: string }[];
}
export interface SystemForm {
  title: string; description?: string; questions: SystemQuestion[]; error?: string; responses: number; submitted: number; /** So oft wurde das Absenden abgelehnt. */ refused: number;
  onSet: (id: string, value: string | boolean, on?: boolean) => void; onSubmit: () => boolean; onAgain: () => void;
}
export interface SystemWidget { id: string; title: string; type: string; /** Name der anderen Datenbank, aus der es kommt. */ source?: string; count?: number; chart?: SystemChart; rows?: SystemRow[]; /** Statt des Inhalts. */ note?: string; /** Hat eine eigene ganze Ansicht. */ opens: boolean }
export interface SystemDashboard { widgets: SystemWidget[]; onWidget: (id: string) => void }
/** Diese Ansicht steht in einer anderen (Widget eines Dashboards): eigener Schirm, eigener Weg zurück. */
export interface SystemWithin { id: string; title: string; back: string; onBack: () => void }

/** Wo man in einer dieser Ansichten ist. Es überlebt den Weg zu einer Zeile und zurück. */
export interface SystemPlace { widget?: string; mark?: string; pins?: string[]; index?: number; map?: { vp: Viewport; size: Size; fit: SystemMap["fit"] } }
export interface SystemViewProps extends Pick<SystemListProps, "views" | "onView" | "tools"> {
  view: DatabaseView; search: string; onSearch: (text: string) => void; entry: number;
  place: SystemPlace; onPlace: (next: SystemPlace) => void; within?: SystemWithin;
}

/** Eigene Schirme dieser Datei; alles andere ist eine Liste. */
const OWN = new Set(["chart", "map", "form", "dashboard"]);
export const systemDraws = (type: string) => OWN.has(type);

/** So viele Zeilen eines Wertes oder ohne Ort stehen auf einmal da. */
const PAGE = 150;
/** Zeilen in der Karte eines Widgets. */
const EXTRACT = 5;
/** Höhe eines Diagramms im Widget, wie im Browser (`compact`). */
const WIDGET_CHART = 240;
/** Bis die Hülle ihre Größe nennt, rechnet die Karte mit der eines kleinen iPhones. */
const PHONE: Size = { width: 360, height: 480 };
const nothing = () => undefined;
/** Zählt jeden Weg einer Karte. Zwei Karten nacheinander dürfen nie dieselbe Zahl nennen, sonst bliebe die Hülle, wo die erste stand; auch nicht nach einem Neuladen. Android liest sie als `Int`. */
let moves = Date.now() % 1_000_000_000;

/** Eine Zeile unter einem Diagramm, an einem Pin oder in einem Widget: der Name und was die Ansicht zuerst zeigt. */
function brief(engine: QueryEngine, db: Database, view: DatabaseView, row: Block, locked: boolean, date = cardProperties(view, db).find((p) => p.type === "date"), fields = 2): SystemRow {
  const completion = checkable(engine.store, db), done = completion ? isCompleted(row, completion) : undefined, when = date && storedDate(row, date);
  const detail = cardProperties(view, db).filter((p) => !(p.id === date?.id && when) && !(completion && p.id === completion.property.id)).map((p) => fieldText(engine, db, row, p)).filter(Boolean).slice(0, fields).join(" · ");
  const icon = row.props?.icon, emoji = typeof icon === "string" ? icon : icon?.emoji;
  return { id: row.id, title: rowTitle(row), ...(emoji ? { icon: emoji } : {}), ...(detail ? { detail } : {}), ...(when ? { due: completion ? dueLabel(when, date) : { ...dueLabel(when, date), tone: undefined } } : {}), ...(done === undefined ? {} : { done, ...(locked ? { fixed: true as const } : {}) }), commands: [] };
}

/** Was jeder dieser Schirme mit der Liste gemeinsam hat. */
function useFrame(p: SystemViewProps, layout: SystemListProps["layout"], count: number): SystemListProps {
  const { store, locked, onOpenPage } = useDB();
  const noun = useContext(RowNoun) ?? ["page", "pages"];
  const addRow = useAddRow(p.view);
  return {
    noun, layout, views: p.views, onView: p.onView, tools: p.tools, entry: p.entry, groups: [], more: false, sortable: false, note: undefined, count, locked, searching: p.search !== "",
    ...(p.within ? { within: p.within } : {}),
    onSearch: p.onSearch, onOpen: (id) => onOpenPage?.(id), onCheck: (id, done) => { if (!locked) checkRow(store, id, done); }, onAdd: (title) => !!addRow(null, { title }), onToggle: nothing, onMove: nothing, onMore: nothing, onCell: nothing,
  };
}

function ChartScreen(p: SystemViewProps): ReactNode {
  const { engine, db, locked, version } = useDB();
  const { renderSystemList } = useContext(ShellSlots);
  const result = useQuery(p.view, p.search);
  const frame = useFrame(p, "chart", result.rows.length);
  const [limit, setLimit] = useState(PAGE);
  const data = useMemo(() => chartData(engine, result.rows, db, p.view), [engine, result, db, p.view, version]);
  const chart = useMemo(() => describeChart(data), [data]);
  const byID = useMemo(() => new Map(result.rows.map((r) => [r.id, r])), [result]);
  const point = p.place.mark === undefined ? undefined : data.points.find((x) => x.key === p.place.mark);
  const all = point ? (point.rowIDs ?? []).flatMap((id) => byID.get(id) ?? []) : [];
  const blank = chart.number === undefined && !chart.marks.length;
  return renderSystemList?.({
    ...frame, more: all.length > limit, onMore: () => setLimit((n) => n + PAGE),
    ...(blank ? { empty: p.search ? { title: "No results", text: `No ${frame.noun[0]} matches your search.` } : { title: "Nothing to show", text: "No data to chart." } } : {
      count: Math.max(1, frame.count),
      chart: { ...chart, ...(point ? { picked: { id: point.key, title: `${point.label} · ${all.length === 1 ? "1 row" : `${all.length.toLocaleString("en-US")} rows`}`, rows: all.slice(0, limit).map((r) => brief(engine, db, p.view, r, locked)) } } : {}),
        onPick: (id) => { setLimit(PAGE); const { mark, ...rest } = p.place; p.onPlace(id === mark ? rest : { ...rest, mark: id }); } },
    }),
  }) ?? null;
}

function MapScreen(p: SystemViewProps): ReactNode {
  const { engine, db, locked, version, onOpenPage } = useDB();
  const { renderSystemList } = useContext(ShellSlots);
  const result = useQuery(p.view, p.search);
  const frame = useFrame(p, "map", result.rows.length);
  const prop = mapProperty(db, p.view);
  const { located, unlocated } = useMemo(() => mapRows(result.rows, prop?.id), [result.rows, prop?.id]);
  const projected = useMemo(() => projectRows(located), [located]);
  const byID = useMemo(() => new Map(located.map((l) => [l.row.id, l])), [located]);
  const [limit, setLimit] = useState(PAGE);
  const [editing, setEditing] = useState<Block>();
  const anchor = useRef<HTMLSpanElement>(null);
  // Wie im Browser: Beim Öffnen passen alle Pins ins Bild, danach bleibt der Ausschnitt, auch wenn Zeilen dazukommen.
  const [first] = useState(() => { const vp = fitBounds(located.map((l) => l.place), PHONE, { singleZoom: 11 }); return { vp, size: PHONE, fit: { region: regionOf(vp, PHONE), rev: ++moves } }; });
  const at = p.place.map ?? first, pins = p.place.pins?.flatMap((id) => byID.get(id) ?? []) ?? [], index = Math.min(p.place.index ?? 0, Math.max(0, pins.length - 1)), shown = pins[index];
  const go = (vp: Viewport, rest: Partial<SystemPlace> = {}) => p.onPlace({ ...p.place, ...rest, map: { vp, size: at.size, fit: { region: regionOf(vp, at.size), rev: ++moves } } });
  const groups = useMemo(() => clustersIn(projected, at.vp, at.size), [projected, at]);
  const idOf = (c: (typeof groups)[number]) => (c.items.length === 1 ? "" : "c:") + c.items[0]!.row.id;
  const row = useMemo(() => shown && brief(engine, db, p.view, shown.row, locked, undefined, 4), [engine, db, p.view, shown, locked, version]);
  const { pins: _, index: __, ...rest } = p.place;
  const map: SystemMap | undefined = prop && {
    fit: at.fit, placed: located.length,
    pins: groups.map((c) => {
      const one = c.items.length === 1 ? c.items[0]! : undefined;
      return { id: idOf(c), ...centerOf(c.items), title: one ? rowTitle(one.row) : `${c.items.length} ${frame.noun[1]} here`, ...(one ? {} : { count: c.items.length }), ...(shown && c.items.some((x) => x.row.id === shown.row.id) ? { on: true as const } : {}) };
    }),
    ...(shown && row ? { picked: { index, count: pins.length, row } } : {}),
    none: { count: unlocated.length, rows: unlocated.slice(0, limit).map(({ row, label }) => { const { id, title, icon } = brief(engine, db, p.view, row, locked); return { id, title, ...(icon ? { icon } : {}), ...(label ? { detail: label } : {}) }; }), more: unlocated.length > limit, add: !locked },
    onRegion: (region, size) => { const vp = viewportOf(region, size); if (vp) p.onPlace({ ...p.place, map: { vp, size, fit: at.fit } }); },
    onPin: (id) => {
      const hit = groups.find((c) => idOf(c) === id);
      if (!hit) return;
      if (hit.items.length === 1 && hit.items[0]!.row.id === shown?.row.id) { onOpenPage?.(shown.row.id); return; }
      const to = openPins(hit.items, at.vp, at.size);
      if ("rows" in to) p.onPlace({ ...rest, map: at, pins: to.rows, index: 0 }); else go(to.vp);
    },
    onTurn: (by) => p.onPlace({ ...p.place, index: Math.max(0, Math.min(pins.length - 1, index + by)) }),
    onCenter: () => { if (shown) { const c = project(shown.place); go({ cx: c.x, cy: c.y, zoom: Math.max(at.vp.zoom, 12) }); } },
    onAll: () => go(fitBounds(located.map((l) => l.place), at.size, { singleZoom: 11 })),
    onClose: () => p.onPlace({ ...rest, map: at }),
    onLocate: (id) => setEditing(unlocated.find((u) => u.row.id === id)?.row), onMore: () => setLimit((n) => n + PAGE),
  };
  return <>
    {renderSystemList?.({ ...frame, count: Math.max(1, frame.count), ...(map ? { map } : { empty: { title: "No places yet", text: "Add a Place property to show pages on a map." } }) })}
    <span ref={anchor} />
    {editing && prop && anchor.current && <CellEditor row={editing} prop={prop} anchor={anchor.current} onClose={() => setEditing(undefined)} />}
  </>;
}

const PLACE: { id: keyof PlaceAnswer; label: string; hint?: string }[] = [{ id: "name", label: "Name" }, { id: "address", label: "Address" }, { id: "lat", label: "Latitude", hint: "48.2082" }, { id: "lon", label: "Longitude", hint: "16.3738" }];
const placeOf = (a: FormAnswer | undefined): PlaceAnswer => (typeof a === "object" && !Array.isArray(a) ? a : {});

function FormScreen(p: SystemViewProps): ReactNode {
  const { store, db } = useDB();
  const { renderSystemList } = useContext(ShellSlots);
  const responses = useQuery(p.view, "").rows.length;
  const frame = useFrame(p, "form", 1);
  const { questions, answers, errors, submitted, refused, set, submit, dismiss } = useFormFill(store, db, p.view);
  const description = formDescription(p.view, db);
  const form: SystemForm = {
    title: formTitle(p.view), ...(description ? { description } : {}), responses, submitted, refused, ...(errors[""] ? { error: errors[""] } : {}),
    questions: questions.map(({ prop, required, description: help }): SystemQuestion => {
      const a = answers[prop.id], error = errors[prop.id], base = { id: prop.id, label: prop.name, type: prop.type, required, ...(help ? { help } : {}), ...(error ? { error } : {}) };
      if (prop.type === "checkbox") return { ...base, on: a === true };
      if (prop.type === "place") return { ...base, parts: PLACE.map((x) => ({ ...x, text: placeOf(a)[x.id] ?? "" })) };
      if (["select", "status", "multiSelect"].includes(prop.type)) return { ...base, choices: (prop.options ?? []).map((o) => ({ id: o.id, label: o.name, on: Array.isArray(a) ? a.includes(o.id) : a === o.id })) };
      return { ...base, text: typeof a === "string" ? a : "" };
    }),
    onSet: (id, value, on) => {
      const [propID, part] = id.split("\n"), q = questions.find((x) => x.prop.id === propID);
      if (!q) return;
      if (part) set(q, (now) => ({ ...placeOf(now), [part]: String(value) }));
      else if (q.prop.type === "multiSelect") set(q, (now) => { const ids = (Array.isArray(now) ? now : []).filter((x) => x !== value); return on ? [...ids, String(value)] : ids; });
      else set(q, q.prop.type === "checkbox" ? value === true : String(value));
    },
    onSubmit: submit, onAgain: dismiss,
  };
  return renderSystemList?.({ ...frame, locked: frame.locked || hasAppRows(store, db), form }) ?? null;
}

interface Shown { id: string; view: DatabaseView | undefined; db: Database | undefined }

/** Alle Widgets eines Dashboards, auch aus anderen Datenbanken: eine Abfrage, neu bei jeder Änderung einer von ihnen. */
function useWidgets(view: DatabaseView): { engine: QueryEngine; widgets: Shown[]; version: number } {
  const { store, db, version } = useDB();
  const [others, bump] = useState(0);
  const widgets = (view.dashboard?.rows ?? []).flatMap((r) => r.widgets).map((w): Shown => { const v = store.views.get(w.viewID); return { id: w.viewID, view: v, db: v && store.databases.get(v.databaseID) }; });
  const ids = [...new Set(widgets.flatMap((w) => (w.view && w.view.databaseID !== db.id ? [w.view.databaseID] : [])))].sort().join("\n");
  useEffect(() => {
    if (!ids) return;
    const stops = ids.split("\n").map((id) => watchDatabase(store, id, () => bump((n) => n + 1)));
    return () => { for (const stop of stops) stop(); };
  }, [store, ids]);
  const all = version + others, engine = useMemo(() => new QueryEngine(store), [store]);
  useMemo(() => engine.reset(), [engine, all]);
  return { engine, widgets, version: all };
}

/** Kalender und Zeitleiste zeigen im Widget, was als Nächstes kommt; ist nichts mehr offen, das Letzte. */
function nextUp(db: Database, view: DatabaseView, result: QueryResult, today = Date.now() / 1000 - 978_307_200 - 86_400): Block[] {
  const date = view.type === "calendar" || view.type === "timeline" ? calendarDateProperty(db, view) : undefined;
  if (!date) return result.rows;
  const dated = result.rows.flatMap((row) => { const d = storedDate(row, date); return d ? [{ row, at: d.end ?? d.start }] : []; }).sort((a, b) => a.at - b.at);
  const ahead = dated.filter((x) => x.at >= today);
  return (ahead.length ? ahead : dated.reverse()).map((x) => x.row);
}

function DashboardScreen(p: SystemViewProps): ReactNode {
  const { store, db, scope, locked } = useDB();
  const { renderSystemList } = useContext(ShellSlots);
  const { engine, widgets, version } = useWidgets(p.view);
  const frame = useFrame(p, "dashboard", 1);
  const { state: fetched } = useIncluded(store, [...new Set(widgets.flatMap((w) => (w.view && !w.db ? [w.view.databaseID] : [])))].sort().join("\n"));
  const described = useMemo(() => widgets.map(({ id, view, db: from }): SystemWidget => {
    if (!view) return { id, title: "Widget", type: "", note: "This widget's view was deleted.", opens: false };
    const base = { id, title: view.name, type: view.type, ...(from && from.id !== db.id ? { source: plainText(from.title) || "Untitled" } : {}) };
    if (!from) return { ...base, note: fetched === "loading" ? "Loading…" : fetched === "failed" ? "Couldn’t load this database." : "The database of this widget is gone.", opens: false };
    const seen = from.id === db.id ? scoped(view, scope) : view, result = engine.run(seen, "");
    if (view.type === "chart") {
      const chart = { ...describeChart(chartData(engine, result.rows, from, view)), height: WIDGET_CHART };
      return { ...base, opens: true, ...(chart.number || chart.marks.length ? { chart } : { note: "No data to chart." }) };
    }
    const date = view.type === "calendar" || view.type === "timeline" ? calendarDateProperty(from, view) : undefined, place = view.type === "map" ? mapProperty(from, view) : undefined;
    const rows = view.type === "map" ? mapRows(result.rows, place?.id).located.map((l) => l.row) : nextUp(from, view, result);
    return { ...base, opens: true, count: result.rows.length, rows: rows.slice(0, EXTRACT).map((r) => brief(engine, from, view, r, locked || sourceLocked(store, from), date)), ...(rows.length ? {} : { note: result.rows.length ? place || view.type !== "map" ? "Nothing with a date or place yet." : "Add a Place property to show pages on a map." : "No pages yet." }) };
  }), [engine, version, p.view, db, scope, store, locked, fetched]);
  const open = widgets.find((w) => w.id === p.place.widget);
  if (open?.view && open.db) {
    const { widget: _, ...inside } = p.place, title = open.view.name;
    const inner: Omit<InsideProps, "ctx"> = { view: open.view, place: inside, onPlace: (next) => p.onPlace({ ...next, widget: open.id }), within: { id: open.id, title, back: p.view.name, onBack: () => p.onPlace({}) } };
    return open.db.id === db.id ? <Inside key={open.id} {...inner} /> : <Foreign key={open.id} {...inner} />;
  }
  return renderSystemList?.({
    ...frame, dashboard: { widgets: described, onWidget: (id) => p.onPlace({ widget: id }) },
    ...(described.length ? {} : { empty: { title: "Nothing here yet", text: frame.locked ? "This dashboard has no widgets." : "Add a widget to start this dashboard." } }),
  }) ?? null;
}

interface InsideProps { view: DatabaseView; place: SystemPlace; onPlace: (next: SystemPlace) => void; within: SystemWithin }

/** Widget aus einer anderen Datenbank, als eigener Schirm: eigener Kontext wie im Browser (Dashboard.tsx). */
function Foreign(p: InsideProps): ReactNode {
  const outer = useDB(), source = outer.store.databases.get(p.view.databaseID);
  const ctx: DBContextValue | undefined = useDatabaseContext(outer.store, p.view.databaseID, { readOnly: outer.locked || !!source && sourceLocked(outer.store, source), onOpenPage: outer.onOpenPage, isAgentEdit: outer.isAgentEdit, weekStart: outer.weekStart });
  return ctx ? <DBContext.Provider value={ctx}><RowNoun.Provider value={undefined}><Inside {...p} /></RowNoun.Provider></DBContext.Provider> : null;
}

const LAYOUTS: Record<string, string> = { table: "List", board: "Board", list: "List", gallery: "Gallery", chart: "Chart", calendar: "Calendar", timeline: "Timeline", map: "Map" };

/** Das ganze Widget: dieselbe Ansicht, die es sonst als eigene wäre, mit Suche, Filter, Sortierung und Einstellungen. */
function Inside({ view, place, onPlace, within }: InsideProps): ReactNode {
  const { db } = useDB();
  const [search, setSearch] = useState("");
  const [menu, setMenu] = useState<{ kind: "filter" | "sort" | "settings"; anchor: Anchor }>();
  const mark = useRef<HTMLSpanElement>(null);
  const ask = (kind: "filter" | "sort" | "settings") => () => { if (mark.current) setMenu({ kind, anchor: mark.current }); };
  const close = () => setMenu(undefined);
  // Fehlt einem Kalender sein Datum, bleiben die Zeilen als Liste. Eine Tabelle steht am Telefon immer als Liste da.
  const shown = view.type === "table" || (view.type === "calendar" || view.type === "timeline") && !calendarDateProperty(db, view) ? { ...view, type: "list" } : view;
  return <>
    <SystemView view={shown} search={search} onSearch={setSearch} entry={0} place={place} onPlace={onPlace} within={within}
      views={[{ id: view.id, name: LAYOUTS[view.type] ?? "View", type: shown.type, on: true }]} onView={nothing}
      tools={[
        { id: "filter", label: "Filter", icon: "filter", on: countConditions(view.filter) > 0, run: ask("filter") },
        { id: "sort", label: "Sort", icon: "sort", on: !!view.sorts?.length, run: ask("sort") },
        { id: "settings", label: "View settings", icon: "settings", on: false, run: ask("settings") },
      ]} />
    <span ref={mark} />
    {menu?.kind === "filter" && <FilterEditor view={view} anchor={menu.anchor} onClose={close} />}
    {menu?.kind === "sort" && <SortEditor view={view} anchor={menu.anchor} onClose={close} />}
    {menu?.kind === "settings" && <ViewSettings view={view} anchor={menu.anchor} onClose={close} groups={[]} />}
  </>;
}

export function SystemView(p: SystemViewProps): ReactNode {
  switch (p.view.type) {
    case "chart": return <ChartScreen {...p} />;
    case "map": return <MapScreen {...p} />;
    case "form": return <FormScreen {...p} />;
    case "dashboard": return <DashboardScreen {...p} />;
    default: return <SystemList view={p.view} search={p.search} onSearch={p.onSearch} entry={p.entry} views={p.views} onView={p.onView} tools={p.tools} {...(p.within ? { within: p.within } : {})} />;
  }
}
