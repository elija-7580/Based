// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Liste einer Datenbank, die das System zeichnet (iPhone-App, SwiftUI). Abfrage, Gruppen, neue Zeilen und jede Änderung
// laufen wie in der gezeichneten Liste (List.tsx); hier entsteht daraus eine Beschreibung ohne Aussehen. Die Shell
// schickt sie an die Hülle (`renderSystemList`, apps/web/src/mobile/NativeList.tsx).
import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  addMonths, addRow as addRowTo, addRowOnDay, cellText, deleteRows, duplicateRow, withRowContents, formatDateShort, formatDay, formatValue, isCompleted, moveRow, moveRowToCell, moveRowToGroup, pv, setCompleted, setGroupBy, setTaskRepeat, setValue,
  spanLabel, startOfMonth, TASK_REPEATS, TIMELINE_SCALES, timelineRange, timelineTicks, updateView, valueCase, values, ymdOf,
  type Block, type Database, type DatabaseView, type DateValue, type PropertySchema, type QueryEngine, type QueryResult, type RowGroup, type RowSpan, type TaskRepeat, type TimelineScale,
} from "@based/core";
import { canEdit, checkable, checkRow, hasAppRows, isAppProperty } from "../logic/appRows.js";
import type { CircleState } from "@based/ui";
import { RowNoun, ShellSlots, useDB } from "../context.js";
import { circleOfOption } from "../ui.js";
import { cardCover } from "../logic/cover.js";
import { dueLabel } from "../logic/due.js";
import { scoped } from "../logic/filters.js";
import { boardLanes, cellOf, laneProperty, withLane } from "../logic/lanes.js";
import { pickOption, rowCommands, stopWaiting } from "../logic/rowCommands.js";
import { undoThis } from "../logic/undoNote.js";
import { rowTitle } from "../logic/rowTitle.js";
import { fromInputValue, storedDate, storedFiles, toInputValue, withDate } from "../logic/values.js";
import { useQuery } from "../ViewBody.js";
import { cardProperties, groupable, groupProperty, hasValue, newRowValues, useAddRow, type NoteAction } from "./shared.js";
import { useToday, useViewSpans } from "./spans.js";
import { CELL, CELL_MORE, describeLanes, shutLanes, toggleLane, type SystemLane } from "./SystemLanes.js";
import { tableCell, tableColumns, type SystemCell, type SystemColumn } from "./SystemTable.js";
import type { SystemChartView, SystemDashboard, SystemForm, SystemMap, SystemWithin } from "./SystemViews.js";

export interface SystemChoice { id: string; label: string; on: boolean }
export interface SystemCommand {
  id: string; label: string;
  /** Unterpunkte; `run` bekommt den gewählten. */
  choices?: SystemChoice[];
  /** Ein Tag wird gewählt („2026-12-25“, leer: noch keiner); `run` bekommt ihn, leer löscht ihn. */
  day?: string;
  /** Woran man sie erkennt, wenn die Kennung es nicht sagt. */
  kind?: "status" | "priority";
  danger?: true;
  /** Seite, auf der die Handlung auch gewischt wird; `leaves`: danach ist die Zeile nicht mehr in dieser Liste. */
  edge?: "leading" | "trailing"; leaves?: true;
  run: (value: string) => void;
}
export interface SystemRow {
  id: string; title: string; icon?: string; detail?: string; due?: { text: string; tone: "late" | "today" | undefined };
  /** Gesetzt bei Aufgaben: das Kästchen vor dem Namen. */
  done?: boolean;
  /** Den Stand sieht man, ändern lässt er sich hier nicht (gesperrt, Papierkorb, nur Lesen): ein Zeichen statt eines Kästchens. */
  fixed?: true;
  /** Galerie: was oben auf der Karte steht. */
  cover?: { image: string } | { text: string } | { emoji: string } | { color: string };
  /** Zeitleiste: erster und letzter Tag (Tage seit 1970). */
  span?: [from: number, to: number];
  /** Tabelle: was in den Spalten nach dem Namen steht. */
  cells?: SystemCell[];
  commands: SystemCommand[];
}
export interface SystemGroup { id: string; title: string | undefined; /** Stand einer Statusgruppe, wie ihn der Kreis davor zeigt. */ state?: CircleState; count: number; open: boolean; rows: SystemRow[] }
export interface SystemListProps {
  noun: readonly [string, string];
  /** Untereinander, als Spalten nebeneinander, als Karten, unter einem Monat oder an einer Zeitachse, als Tabelle. */
  layout: "list" | "board" | "gallery" | "calendar" | "timeline" | "chart" | "map" | "form" | "dashboard" | "table";
  /** Je Darstellung eines davon (SystemViews.tsx). */
  chart?: SystemChartView; map?: SystemMap; form?: SystemForm; dashboard?: SystemDashboard;
  /** Steht in einer anderen Ansicht: eigener Name, eigener Weg zurück. */
  within?: SystemWithin;
  /** Was statt des Üblichen dasteht, wenn es nichts zu zeigen gibt. */
  empty?: { title: string; text: string };
  /** Kalender: die Zeilen gehören zu `day`, `marks` sagt, an welchem Tag wie viele liegen. Tage zählen seit 1970. */
  month?: { day: number; today: number; weekStart: number; marks: Record<number, number>; onDay: (day: number) => void; onMonth: (day: number) => void };
  /** Zeitleiste: von wann bis wann sie reicht, und was über ihr steht. */
  axis?: { from: number; to: number; today: number; scale: TimelineScale; major: [day: number, label: string][]; minor: [day: number, label: string][] };
  /** Karten der Galerie: klein, mittel, groß. */
  cards?: "small" | "medium" | "large";
  views: { id: string; name: string; type: string; on: boolean }[];
  /** Werkzeuge der Ansicht (Filter, Sort …): Sie öffnen die Blätter, die es auch im Browser gibt. */
  tools: { id: string; label: string; icon: string; on: boolean; /** Wenige Antworten stehen gleich im Menü; `run` bekommt die gewählte. */ choices?: SystemChoice[]; run: (value: string) => void }[];
  groups: SystemGroup[];
  /** Board mit Bahnen: `groups` sind dann nur die Köpfe der Spalten, die Karten stehen hier. */
  lanes?: SystemLane[];
  /** Tabelle: der Name und die übrigen Spalten; `onCell` schaltet ein Kästchen. */
  columns?: SystemColumn[];
  onCell: (rowID: string, propertyID: string, on: boolean) => void;
  /** Ein Board ohne Gruppe hat keine Spalten: wonach es sich ordnen lässt. */
  choose?: { options: { id: string; label: string; type: string }[]; run: (propertyID: string) => void };
  /** Es gibt mehr Zeilen, als hier stehen. */
  more: boolean;
  count: number;
  locked: boolean;
  /** Zeilen lassen sich an eine andere Stelle ziehen (keine Sortierung). */
  sortable: boolean;
  searching: boolean;
  note: NoteAction | undefined;
  /** Steigt, wenn ein Knopf außerhalb der Liste („New task“) das Feld für eine neue Zeile öffnen will. */
  entry: number;
  onView: (id: string) => void;
  onSearch: (text: string) => void;
  onOpen: (rowID: string) => void;
  onCheck: (rowID: string, done: boolean) => void;
  onToggle: (groupID: string) => void;
  /** `top`: aus dem Feld über der Liste. Dort landet die Zeile auch, die nächste gleich darunter. `false`: Es entstand keine. */
  onAdd: (title: string, groupID: string | null, top: boolean) => boolean;
  /** `from`: die Gruppe oder Zelle, aus der eine Karte kommt. Mit mehreren Optionen steht sie in mehreren Spalten. */
  onMove: (rowID: string, to: { before: string } | { after: string } | undefined, groupID: string | null, from?: string) => void;
  /** Mit einer Zelle (Bahnen) kommen nur dort weitere Karten dazu. */
  onMore: (cellID?: string) => void;
}

/** So viele Zeilen gehen auf einmal an die Hülle; am Ende der Liste kommen die nächsten. */
const PAGE = 150;
const SHORT = { month: "short", day: "numeric" } as const;
const timeOf = (at: number) => values.toJSDate(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
const NOTE_MS = 6000;
/** Die beiden Gruppen des Kalenders. */
const DAY = "@day", UNDATED = "@undated";
/** So weit reicht die Zeitleiste höchstens, damit ein Ausreißer (Jahr 1) sie nicht sprengt; rund 20.000 Punkte je Maßstab. */
const REACH: Record<TimelineScale, number> = { day: 250, week: 550, month: 2000, quarter: 4500 };
const NO_ROWS: QueryResult = { rows: [] };
const SCALE_LABELS: Record<TimelineScale, string> = { day: "Days", week: "Weeks", month: "Months", quarter: "Quarters" };

/** Wert eines Feldes als kurzer Text, wie ihn eine Zeile unter dem Namen zeigt; leer, wenn es nichts zu sagen gibt. */
export function fieldText(engine: QueryEngine, db: Database, row: Block, p: PropertySchema): string {
  if (p.type === "button" || !hasValue(row, p)) return "";
  if (p.type === "files") return storedFiles(row, p).map((f) => f.name).join(", ");
  const v = engine.value(row, p, db);
  if (v.t === "empty") return "";
  if (v.t === "bool") return v.v ? p.name : "";
  if (v.t === "date") return formatDateShort(v.v, p);
  if (v.t === "list") return v.v.map((x) => cellText(engine.store, x)).filter(Boolean).join(", ");
  return formatValue(engine, v, p);
}

/** Die Gruppe, aus der eine Zeile kommt. Mit mehreren Optionen steht sie in mehreren, dann zählt, wo sie gegriffen wurde. */
export function sourceOf(groups: readonly RowGroup[] | undefined, rowID: string, from: string | undefined): string | undefined {
  const holding = groups?.filter((g) => g.rows.some((r) => r.id === rowID));
  return (holding?.find((g) => g.id === from) ?? holding?.[0])?.id;
}

/** Ein anderer Tag, sonst dasselbe Datum: Uhrzeit und Dauer bleiben. */
export function onDay(d: DateValue | undefined, day: string): DateValue | undefined {
  const start = fromInputValue(d?.includeTime ? `${day}T${toInputValue(d.start, true).slice(11)}` : day);
  if (start === undefined) return undefined;
  if (d?.end === undefined) return withDate(d, { start });
  if (d.includeTime) return withDate(d, { start, end: d.end + start - d.start });
  // Ganze Tage zählen als Tage: Über die Umstellung der Uhr hinweg wären es sonst eine Stunde zu viel oder zu wenig.
  const noon = (s: number) => Date.parse(toInputValue(s, false) + "T12:00:00Z") / 86_400_000;
  const end = new Date(Date.parse(day + "T12:00:00Z") + (noon(d.end) - noon(d.start)) * 86_400_000).toISOString().slice(0, 10);
  return withDate(d, { start, end: fromInputValue(end)! });
}

export function SystemList({ view, search, onSearch, views, onView, tools, entry, within }: {
  view: DatabaseView; search: string; onSearch: (text: string) => void; entry: number;
} & Pick<SystemListProps, "views" | "onView" | "tools" | "within">): ReactNode {
  const { store, db, engine, version, locked, scope, onOpenPage, rowActions, weekStart } = useDB();
  const { renderSystemList } = useContext(ShellSlots);
  const noun = useContext(RowNoun) ?? ["page", "pages"];
  const result = useQuery(view, search);
  const addRow = useAddRow(view);
  const appRows = hasAppRows(store, db);
  // Wer sucht, will alle Treffer sehen und nicht die eines Tages.
  const layout: SystemListProps["layout"] = view.type === "board" || view.type === "gallery" || view.type === "timeline" || view.type === "table" ? view.type as "board" | "gallery" | "timeline" | "table" : view.type === "calendar" && !search ? "calendar" : "list";
  const dated = layout === "calendar" || layout === "timeline";
  const spans = useViewSpans(view, dated ? result : NO_ROWS);
  const today = useToday();
  const [picked, setPicked] = useState<number>();
  const day = picked ?? today;
  const [month, setMonth] = useState<number>();
  const [zoom, setZoom] = useState<TimelineScale>();
  const scale = zoom ?? TIMELINE_SCALES.find((s) => s === view.timelineScale) ?? "week";
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set([UNDATED]));
  const [limit, setLimit] = useState(PAGE);
  const [shut, setShut] = useState(() => shutLanes(view));
  const [cells, setCells] = useState<ReadonlyMap<string, number>>(new Map());
  const [note, setNote] = useState<NoteAction>();
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(undefined), NOTE_MS);
    return () => clearTimeout(t);
  }, [note]);
  const above = useRef<{ entry: number; id: string }>(undefined);
  const undoable = (text: string) => { const undo = undoThis(store); setNote({ text, label: "Undo", run: () => { undo(); setNote(undefined); } }); };

  const props = useMemo(() => cardProperties(view, db), [view, db]);
  const completion = useMemo(() => checkable(store, db), [store, db]);
  const group = groupProperty(db, view);
  const lane = layout === "board" && group ? laneProperty(db, view) : undefined;
  const laned = useMemo(() => (lane && result.groups ? boardLanes(engine, view, scope, lane, result.groups) : undefined), [engine, version, view, scope, lane, result]);
  // Aufgaben, nach Status gruppiert: Die Überschrift sagt den Status schon, wie in der gezeichneten Tabelle.
  const fields = useMemo(() => (layout === "table" ? props.filter((p) => p.type !== "button" && !(noun[0] === "task" && p.type === "status" && p.id === group?.id)) : []), [layout, props, group, noun[0]]);
  const date = dated ? spans.dateProp : props.find((p) => p.type === "date");
  const filtered = !!scoped(view, scope).filter?.items.length || !!view.groupBy;

  const check = (rowID: string, done: boolean, stay: boolean) => {
    // Gehört die Zeile inzwischen in eine andere Datenbank, gilt deren Status.
    if (store.blocks.get(rowID)?.parent !== "d:" + db.id) { checkRow(store, rowID, done); return; }
    if (locked || !completion) return;
    // Abgehakt bleibt die Zeile stehen, auch wenn die Ansicht Erledigtes ausblendet (wie in der gezeichneten Liste).
    if (stay) engine.keep(scoped(view, scope), rowID);
    setCompleted(store, rowID, completion, done);
    if (done) undoable("Completed"); else setNote(undefined);
  };

  const describe = (row: Block): SystemRow => {
    const done = completion ? isCompleted(row, completion) : undefined;
    const status = completion ? valueCase(row.values?.[completion.property.id])?.[1] : undefined;
    // Das Kästchen sagt offen oder erledigt; der Status steht nur da, wenn er mehr sagt („In review“).
    const told = (p: PropertySchema) => p.id === date?.id && (dated || !!completion) || dated && p.id === spans.endProp?.id || completion !== undefined && p.id === completion.property.id && (done || status === completion.open);
    const detail = layout === "table" ? "" : props.filter((p) => !told(p)).map((p) => fieldText(engine, db, row, p)).filter(Boolean).slice(0, 2).join(" · ");
    const when = date && !dated && layout !== "table" ? storedDate(row, date) : undefined;
    const span = dated ? spans.byID.get(row.id) : undefined, cover = layout === "gallery" ? cardCover(store, db, view, row) : undefined;
    const icon = row.props?.icon, emoji = typeof icon === "string" ? icon : icon?.emoji;
    const can = rowCommands(store, db, row, locked);
    const dates = locked ? [] : db.properties.filter((p) => p.type === "date" && canEdit(store, db, p)).sort((a, b) => Number(b.id === date?.id) - Number(a.id === date?.id)).slice(0, 2);
    const commands: SystemCommand[] = locked ? [] : [
      ...(completion ? [{ id: "check", label: done ? "Reopen" : "Complete", edge: "trailing" as const, ...(filtered ? { leaves: true as const } : {}), run: () => check(row.id, !done, false) }] : []),
      ...dates.map((p, i): SystemCommand => {
        const d = storedDate(row, p);
        return { id: "day:" + p.id, label: p.name, day: d ? toInputValue(d.start, false) : "", ...(i === 0 ? { edge: "leading" as const } : {}), run: (day) => {
          const next = day ? onDay(storedDate(store.blocks.get(row.id) ?? row, p), day) : null;
          if (next !== undefined) setValue(store, row.id, p.id, next && pv("date", next));
        } };
      }),
      ...can.picks.map((pick): SystemCommand => ({ id: "pick:" + pick.prop.id, label: pick.prop.name, ...(pick.prop.type === "status" ? { kind: "status" as const } : pick.prop.name === "Priority" ? { kind: "priority" as const } : {}), choices: (pick.prop.options ?? []).map((o) => ({ id: o.id, label: o.name, on: o.id === pick.current })), run: (id) => pickOption(store, row.id, pick, id) })),
      ...(can.repeat ? [{ id: "repeat", label: "Repeat", choices: [{ id: "", label: "Never", on: !can.repeat.current }, ...TASK_REPEATS.map((r) => ({ id: r, label: r, on: r === can.repeat!.current }))], run: (rule: string) => setTaskRepeat(store, row.id, (rule || undefined) as TaskRepeat | undefined) }] : []),
      ...(can.waits?.ids.slice(0, 4).map((id): SystemCommand => ({ id: "wait:" + id, label: `Stop waiting for “${rowTitle(store.blocks.get(id)!)}”`, run: () => stopWaiting(store, row.id, can.waits!, id) })) ?? []),
    ];
    const shared = rowActions?.menu?.(row.id) ?? [];
    // Was jedes Objekt kann (verknüpfen, Link kopieren …), steht gesammelt: Das Menü bleibt kurz, „Delete“ in Sicht.
    if (shared.length > 2) commands.push({ id: "more", label: "More", choices: shared.map((a, i) => ({ id: String(i), label: a.label, on: false })), run: (i) => shared[Number(i)]?.run() });
    else commands.push(...shared.map((a, i): SystemCommand => ({ id: "shared:" + i, label: a.label, run: a.run })));
    if (!locked) commands.push(...(appRows ? [] : [{ id: "duplicate", label: "Duplicate", run: () => { withRowContents(store, [row.id], () => duplicateRow(store, row.id)); } }]),
      { id: "delete", label: "Delete", danger: true, leaves: true, ...(completion ? {} : { edge: "trailing" as const }), run: () => { deleteRows(store, [row.id]); undoable("Deleted"); } });
    return { id: row.id, title: rowTitle(row), ...(emoji ? { icon: emoji } : {}), ...(detail ? { detail } : {}), ...(when && completion ? { due: dueLabel(when, date) } : {}), ...(span ? spanned(span) : {}),
      ...(cover && !("asset" in cover) && Object.values(cover)[0] ? { cover: cover as NonNullable<SystemRow["cover"]> } : {}), ...(done === undefined ? {} : { done, ...(locked ? { fixed: true as const } : {}) }),
      ...(layout === "table" ? { cells: fields.map((p) => tableCell(engine, db, row, p, locked || isAppProperty(store, db, p.id))) } : {}), commands };
  };

  // Der Kalender sagt den Tag schon; dort steht nur, was darüber hinausgeht: die Uhrzeit oder dass es länger dauert.
  const spanned = (s: RowSpan): Pick<SystemRow, "due" | "span"> => {
    const text = layout === "timeline" ? spanLabel(s) : s.start !== s.end ? `${formatDay(s.start, SHORT)} – ${formatDay(s.end, SHORT)}` : s.includeTime ? timeOf(s.startAt) : "";
    return { ...(text ? { due: { text, tone: undefined } } : {}), ...(layout === "timeline" ? { span: [s.start, s.end] } : {}) };
  };

  // `version`: Texte aus Formeln und Relationen ändern sich, ohne dass sich das Ergebnis der Abfrage ändert.
  const { groups, more, lanes } = useMemo((): { groups: SystemGroup[]; more: boolean; lanes?: SystemLane[] } => {
    const board = layout === "board";
    const stateIn = (p: PropertySchema | undefined) => (id: string) => { const o = p?.type === "status" ? p.options?.find((x) => x.id === id) : undefined; return o && circleOfOption(p!, o); };
    if (laned) {
      const state = stateIn(group), found = describeLanes(laned, { closed: shut, limit, cells, laneState: stateIn(lane), state, row: describe });
      return { ...found, groups: (result.groups ?? []).filter((g) => g.id !== "" || g.rows.length > 0).map((g) => { const mark = state(g.id); return { id: g.id, title: g.title, ...(mark ? { state: mark } : {}), count: g.rows.length, open: true, rows: [] }; }) };
    }
    if (board && !group) return { groups: [], more: false };
    let left = limit;
    // Auf dem Board hat jede Spalte ihre eigene Grenze, sonst bliebe die letzte leer.
    const take = (rows: Block[]) => { const some = rows.slice(0, left); if (!board) left -= some.length; return some.map(describe); };
    // Auf dem Board steht die Spalte „No …“ nur da, wenn etwas drin liegt, und jede Spalte ist offen.
    if (layout === "calendar") {
      const here = spans.index.query(day, day).sort((a, b) => Number(a.includeTime) - Number(b.includeTime) || a.startAt - b.startAt).map((s) => s.row);
      const part = (id: string, title: string, rows: Block[]): SystemGroup => { const open = !closed.has(id); return { id, title, count: rows.length, open, rows: open ? take(rows) : [] }; };
      const list = [part(DAY, formatDay(day, { weekday: "long", month: "long", day: "numeric", ...(ymdOf(day).year === ymdOf(today).year ? {} : { year: "numeric" }) }), here), ...(spans.undated.length ? [part(UNDATED, "No date", spans.undated)] : [])];
      return { groups: list, more: list.some((g) => g.open && g.count > g.rows.length) };
    }
    const list: SystemGroup[] = result.groups
      ? result.groups.filter((g) => !board || g.id !== "" || g.rows.length > 0).map((g) => {
        const open = board || !closed.has(g.id), mark = stateIn(group)(g.id);
        return { id: g.id, title: g.title, ...(mark ? { state: mark } : {}), count: g.rows.length, open, rows: open ? take(g.rows) : [] };
      })
      : [{ id: "", title: undefined, count: result.rows.length, open: true, rows: take(result.rows) }];
    return { groups: list, more: list.some((g) => g.open && g.count > g.rows.length) };
  }, [result, version, view, group, closed, limit, props, completion, locked, rowActions, layout, spans, day, today, laned, lane, shut, cells, fields]);
  const columns = useMemo(() => (layout === "table" ? tableColumns(engine, db, view, fields, result.rows) : undefined), [layout, engine, version, db, view, fields, result]);

  const marks = useMemo(() => {
    const out: Record<number, number> = {};
    if (layout !== "calendar") return out;
    // Ein Monat davor und danach mit, damit die Punkte beim Blättern schon da sind.
    const first = addMonths(startOfMonth(month ?? day), -1) - 7, last = addMonths(first, 3) + 14;
    for (const s of spans.index.query(first, last)) for (let d = Math.max(first, s.start); d <= Math.min(last, s.end); d++) out[d] = (out[d] ?? 0) + 1;
    return out;
  }, [layout, spans, month, day]);
  const axis = useMemo((): SystemListProps["axis"] => {
    if (layout !== "timeline") return undefined;
    const near = (d: number | undefined) => (d === undefined ? undefined : Math.min(today + REACH[scale], Math.max(today - REACH[scale], d)));
    const { from, to } = timelineRange({ min: near(spans.index.min), max: near(spans.index.max) }, today, scale, weekStart);
    const { major, minor } = timelineTicks(scale, from, to, weekStart);
    return { from, to, today, scale, major: major.map((t) => [t.day, t.label]), minor: minor.map((t) => [t.day, t.label]) };
  }, [layout, spans, today, scale, weekStart]);
  const rescale = (next: string) => {
    setZoom(next as TimelineScale);
    if (!locked && view.timelineScale !== next) updateView(store, view.id, (x) => { x.timelineScale = next; }, "Timeline zoom");
  };

  if (!renderSystemList) return null;
  return renderSystemList({
    noun, layout, views, onView, groups, ...(within ? { within } : {}),
    tools: layout === "timeline" ? [{ id: "scale", label: "Zoom", icon: "timeline", on: false, choices: TIMELINE_SCALES.map((s) => ({ id: s, label: SCALE_LABELS[s], on: s === scale })), run: rescale }, ...tools] : tools,
    ...(layout === "calendar" ? { month: { day, today, weekStart, marks, onDay: setPicked, onMonth: setMonth } } : {}), ...(axis ? { axis } : {}),
    ...(layout === "gallery" ? { cards: view.cardSize === "small" || view.cardSize === "large" ? view.cardSize : "medium" } : {}),
    ...(lanes ? { lanes } : {}), ...(columns ? { columns } : {}),
    ...(layout === "board" && !group ? { choose: { options: locked ? [] : groupable(db).map((p) => ({ id: p.id, label: p.name, type: p.type })), run: (id: string) => setGroupBy(store, view.id, { propertyID: id }) } } : {}),
    onCell: (id, propertyID, on) => {
      if (locked || db.properties.find((p) => p.id === propertyID)?.type !== "checkbox" || isAppProperty(store, db, propertyID)) return;
      engine.keep(scoped(view, scope), id);
      setValue(store, id, propertyID, pv("checkbox", on));
    },
    more, locked: locked || appRows, note, entry, count: result.rows.length, searching: search !== "",
    sortable: !locked && !dated && !view.sorts?.length && !search,
    onSearch, onOpen: (id) => onOpenPage?.(id), onCheck: (id, done) => check(id, done, true),
    onToggle: (id) => laned ? setShut(toggleLane(view, id)) : setClosed((s) => { const next = new Set(s); if (!next.delete(id)) next.add(id); return next; }),
    onAdd: (title, groupID, top) => {
      // Wie im Browser: Im Kalender gehört die neue Zeile zum gezeigten Tag, an der Zeitleiste zu heute.
      if (dated && spans.props && spans.writable && groupID !== UNDATED) {
        const id = addRowOnDay(store, db.id, spans.props, layout === "calendar" ? day : today, { title, values: newRowValues(db, scoped(view, scope), group, layout === "timeline" && result.groups ? groupID : null) });
        if (id) engine.keep(scoped(view, scope), id);
        return !!id;
      }
      if (lane && laned) {
        // Aus dem Feld über den Bahnen gehört die Karte noch zu keiner; „+“ in einer Zelle setzt beide Werte.
        const cell = groupID === null ? undefined : cellOf(groupID), shown = scoped(view, scope), values = newRowValues(db, shown, group, cell?.group ?? groupID);
        const id = addRowTo(store, db.id, { title, values: cell ? withLane(values, lane, cell.lane) : values });
        if (id) engine.keep(shown, id);
        // Sie steht am Ende ihrer Zelle: Der Platz dort wächst mit, sonst wäre sie gleich hinter „n more“ verschwunden.
        const full = cell && laned.find((l) => l.group.id === cell.lane)?.columns.find((c) => c.id === cell.group)?.rows.length;
        if (full !== undefined) setCells((now) => new Map(now).set(groupID!, Math.max(now.get(groupID!) ?? CELL, full + 1)));
        return !!id;
      }
      const after = above.current?.entry === entry ? above.current.id : undefined;
      const id = addRow(result.groups ? groupID : null, { title, ...(top ? { position: after && store.blocks.has(after) ? { after } : "start" as const } : {}) });
      if (top && id) above.current = { entry, id };
      return !!id;
    },
    onMove: (rowID, to, groupID, from) => {
      const target = groupID === null ? undefined : cellOf(groupID);
      if (lane && laned && group && target) {
        const home = laned.find((l) => l.columns.some((c) => c.rows.some((r) => r.id === rowID)));
        const source = (from === undefined ? undefined : cellOf(from)) ?? (home && { lane: home.group.id, group: home.columns.find((c) => c.rows.some((r) => r.id === rowID))!.id });
        if (isAppProperty(store, db, group.id) || isAppProperty(store, db, lane.id)) return;
        if (source) moveRowToCell(store, rowID, { propertyID: group.id, from: source.group, to: target.group }, { propertyID: lane.id, from: source.lane, to: target.lane }, view.sorts?.length ? undefined : to);
        return;
      }
      const old = sourceOf(result.groups, rowID, from);
      const across = group && groupID !== null && old !== undefined && old !== groupID;
      if (across && isAppProperty(store, db, group.id)) return;
      if (across) moveRowToGroup(store, rowID, group.id, old, groupID, view.sorts?.length ? undefined : to);
      else if (to && !view.sorts?.length) moveRow(store, rowID, to);
    },
    onMore: (cell) => cell === undefined ? setLimit((n) => n + PAGE) : setCells((now) => new Map(now).set(cell, (now.get(cell) ?? CELL) + CELL_MORE)),
  });
}
