// BSD-8: Timeline – Zeitachse in Tagen, Wochen, Monaten oder Quartalen; Balken von Beginn bis Ende, verschieben
// und an beiden Enden ziehen (je eine Transaktion), Zeilen ohne Datum in einer Seitenleiste (auf die Achse ziehen
// gibt ihnen ein Datum), optional Tabellenspalten links, Gruppierung. Virtualisiert in beiden Richtungen: Zeilen
// über den Virtualisierer, Balken, Ticks und Gitterlinien nur im sichtbaren Zeitfenster.
import { cardKeys } from "../cardKeys.js";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  TIMELINE_SCALES, calendarDateProperty, dependencyProperty, formatDay, moveRowSpan, propertyOf, pv, resizeRowSpan, setRowSpan, setValue, spanLabel, timelineRange,
  timelineTicks, updateView, valueCase, visiblePropertyIDs,
  type Block, type DatabaseView, type PropertySchema, type QueryResult, type RowGroup, type RowSpan, type TimelineScale,
} from "@based/core";
import { CellView } from "../cells/CellView.js";
import { useDB } from "../context.js";
import { rowStatus } from "../logic/values.js";
import { columnWidth } from "../logic/layout.js";
import { circleOfOption, Icon, OptionPill } from "../ui.js";
import { StatusCircle } from "@based/ui";
import { BasedKeys } from "@based/ui/astryx";
import { useDateViewKeys } from "./dateViewKeys.js";
import { useDateDrag, type DateDrag, type DragKind } from "./dateDrag.js";
import { EmptyState, groupProperty, RowMenu, useRowMenu } from "./shared.js";
import { DependencyLinks, type DependencyLink } from "./DependencyLinks.js";
import { dependencyPath } from "./links.js";
import { previewSpan, rowTitle, useToday, useViewSpans } from "./spans.js";

/** Pixel je Tag pro Skala. */
export const SCALE_PX: Record<TimelineScale, number> = { day: 40, week: 20, month: 5, quarter: 2 };
const SCALE_LABELS: Record<TimelineScale, string> = { day: "Day", week: "Week", month: "Month", quarter: "Quarter" };
/** Neue Dauer (Tage), wenn eine Zeile ohne Datum auf die Achse gezogen wird. */
const PLACE_DAYS: Record<TimelineScale, number> = { day: 1, week: 3, month: 7, quarter: 14 };
const ROW_H = 36;
const GROUP_H = 40;
const HEAD_H = 52;
const NAME_W = 120;
const BAR_H = 24;
const SIDE_ITEM_H = 34;
const MIN_TITLE_W = 72;
/** Passt der Name nicht in einen kurzen Balken, steht er ganz daneben statt gekürzt darin (geschätzt, 7 px je Zeichen, 34 px für Kreis und Rand). */
const LONG_BAR_W = 180;
const titleBeside = (width: number, title: string) => width < MIN_TITLE_W || (width < LONG_BAR_W && width < title.length * 7 + 34);
/** Rand links/rechts des sichtbaren Fensters, in dem trotzdem gerendert wird (px). */
const X_OVERSCAN = 400;
const EDGE_STEP = 16;
const X_STEP = 160;

const isScale = (s: unknown): s is TimelineScale => typeof s === "string" && (TIMELINE_SCALES as readonly string[]).includes(s);

type Item = { kind: "group"; key: string; group: RowGroup; count: number; collapsed: boolean } | { kind: "row"; key: string; span: RowSpan };

interface BarActions {
  writable: boolean;
  /** Abhängigkeit ziehen: vom Punkt unter dem Balkenende auf einen anderen Balken (nur mit einer Relation auf sich selbst). */
  link?: ((e: ReactPointerEvent<HTMLElement>, rowID: string) => void) | undefined;
  /** Über diesem Balken würde die Abhängigkeit abgelegt. */
  linkTarget?: string | undefined;
  /** Gerade wird per Taste verknüpft: kein Tooltip, er läge über den Zeilen, aus denen man wählt. */
  picking?: boolean;
  begin: (e: ReactPointerEvent<HTMLElement>, rowID: string, kind: DragKind, originDay?: number) => void;
  open: (rowID: string) => void;
  nudge: (rowID: string, kind: "move" | "start" | "end", delta: number) => void;
  isAgentEdit: (row: Block) => boolean;
  onMenu: (row: Block, el: HTMLElement) => void;
  /** Taste L: von diesem Balken aus die wartende Aufgabe wählen. */
  startLink?: ((rowID: string) => void) | undefined;
}

/** `away`: der Balken liegt außerhalb des Fensters, dann nennt der Sprung-Knopf den Namen und kein halber ragt am Rand herein. */
const Bar = memo(function Bar({ span, left, width, dragging, away, a }: { span: RowSpan; left: number; width: number; dragging: boolean; away: boolean; a: BarActions }) {
  const title = rowTitle(span.row);
  const label = spanLabel(span);
  const status = rowStatus(useDB().db, span.row);
  const state = status && circleOfOption(status.prop, status.option);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); a.open(span.row.id); return; }
    if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
      e.preventDefault();
      e.stopPropagation();
      a.onMenu(span.row, e.currentTarget);
      return;
    }
    if (!a.writable || e.ctrlKey || e.metaKey) return;
    if (a.startLink && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "l") { e.preventDefault(); a.startLink(span.row.id); return; }
    if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      a.nudge(span.row.id, "start", e.key === "ArrowUp" ? -1 : 1);
      return;
    }
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    if (!e.altKey) return;
    e.preventDefault();
    a.nudge(span.row.id, e.shiftKey ? "end" : "move", e.key === "ArrowLeft" ? -1 : 1);
  };
  return (
    <div className={"dbui-tl-bar" + (dragging ? " dragging" : "") + (a.linkTarget === span.row.id ? " link-target" : "") + (a.writable ? " movable" : "") + (titleBeside(width, title) ? " narrow" : "") + (away ? " away" : "")}
      data-row-id={span.row.id} data-state={state} role="button" tabIndex={0} aria-label={`${title}, ${label}${status ? `, ${status.option.name}` : ""}`} aria-description={a.writable ? "Alt + Left or Right moves dates. Alt + Up or Down changes the start. Alt + Shift + Left or Right changes the end. Shift + F10 opens the menu." : undefined}
      title={a.picking ? "" : `${title} · ${label}${status ? ` · ${status.option.name}` : ""}${a.writable ? " · Alt ←/→ move · Alt ↑/↓ start · Alt Shift ←/→ end" : ""}`}
      style={{ left, width, top: (ROW_H - BAR_H) / 2, height: BAR_H }}
      onPointerDown={a.writable ? (e) => a.begin(e, span.row.id, "move") : undefined}
      onClick={() => a.open(span.row.id)} onKeyDown={onKey}
      onContextMenu={(e) => { e.preventDefault(); a.onMenu(span.row, e.currentTarget); }}>
      {a.isAgentEdit(span.row) && <span className="dbui-agent-bar" role="img" aria-label="Changed by Based" />}
      {a.writable && <span className="dbui-tl-handle start" data-testid="bar-start" aria-hidden onPointerDown={(e) => a.begin(e, span.row.id, "start")} />}
      <span className="dbui-tl-bar-title">{state && <StatusCircle state={state} size={14} />}{title}</span>
      {a.writable && <span className="dbui-tl-handle end" data-testid="bar-end" aria-hidden onPointerDown={(e) => a.begin(e, span.row.id, "end")} />}
      {a.writable && a.link && <span className="dbui-tl-connect" data-testid="bar-connect" aria-hidden title="Drag to the task that waits for this one" onPointerDown={(e) => a.link!(e, span.row.id)} onClick={(e) => e.stopPropagation()} />}
    </div>
  );
});

const TableCells = memo(function TableCells({ row, cols, widths, onOpen }: { row: Block; cols: PropertySchema[]; widths: number[]; onOpen: (id: string) => void }) {
  return (
    <div className="dbui-tl-cells" role="presentation">
      {cols.map((p, i) => (
        <div key={p.id} className={"dbui-tl-cell" + (p.type === "title" ? " title" : "")} style={{ width: widths[i] }} role="gridcell">
          {p.type === "title"
            ? <button type="button" className="dbui-tl-open" onClick={() => onOpen(row.id)}><CellView row={row} prop={p} /></button>
            : <CellView row={row} prop={p} compact />}
        </div>
      ))}
    </div>
  );
});

const Row = memo(function Row({ span, index, top, rowW, left, barW, visible, side, dragging, a, cols, widths, tableW, onJump }: {
  span: RowSpan; index: number; top: number; rowW: number; left: number; barW: number; visible: boolean; side: "before" | "after" | null; dragging: boolean;
  a: BarActions; cols: PropertySchema[]; widths: number[]; tableW: number; onJump: (day: number) => void;
}) {
  return (
    <div className="dbui-tl-row" style={{ transform: `translateY(${top}px)`, height: ROW_H, width: rowW, scrollMarginTop: HEAD_H }} role="row" data-tl-row={span.row.id} data-tl-index={index}>
      {visible && <Bar span={span} left={left} width={barW} dragging={dragging} away={side !== null && !dragging} a={a} />}
      {cols.length > 0 && <TableCells row={span.row} cols={cols} widths={widths} onOpen={a.open} />}
      {side && (
        <button type="button" className={"dbui-tl-jump " + side} style={side === "before" ? { left: tableW + 4 } : undefined} tabIndex={-1}
          aria-label={`Scroll to ${rowTitle(span.row)}`} onClick={() => onJump(span.start)}>
          {side === "before" && <Icon name="chevronLeft" size={12} />}<span>{rowTitle(span.row)}</span>{side === "after" && <Icon name="chevronRight" size={12} />}
        </button>
      )}
    </div>
  );
});

const focusSoonIn = (root: { current: HTMLElement | null }, selector: string) => requestAnimationFrame(() => focusSoon(root.current, selector));

/** Fokus auf ein Element, das nach dem Scrollen erst gezeichnet wird (Virtualisierer): bis zu zehn Bilder warten. */
function focusSoon(root: HTMLElement | null, selector: string, tries = 10) {
  const el = root?.querySelector<HTMLElement>(selector);
  // Senkrecht nach der ganzen Zeile (sie reicht über das Bild hinaus), damit sich das Zeitfenster nicht mitbewegt.
  if (el) { el.focus({ preventScroll: true }); (el.closest("[data-tl-index]") ?? el).scrollIntoView({ block: "nearest", inline: "nearest" }); }
  else if (root && tries > 0) requestAnimationFrame(() => focusSoon(root, selector, tries - 1));
}

function Sidebar({ rows, begin, open, writable, place, leave }: {
  rows: Block[]; begin: BarActions["begin"]; open: (id: string) => void; writable: boolean;
  /** ⌥← / ⌥→: auf heute legen; danach verschieben dieselben Tasten den Balken. */
  place: (id: string) => void;
  /** ← und Esc: zurück zu den Balken. */
  leave: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({ count: rows.length, getScrollElement: () => ref.current, estimateSize: () => SIDE_ITEM_H, overscan: 8 });
  return (
    <aside className="dbui-tl-side" aria-label="No date">
      <div className="dbui-tl-side-head"><span className="dbui-field-label">No date</span><span className="dbui-count">{rows.length.toLocaleString("en-US")}</span></div>
      {writable && rows.length > 0 && <p className="dbui-hint">Drag onto the timeline to schedule, or press <BasedKeys keys="Alt+ArrowLeft" /> to start today.</p>}
      <div className="dbui-tl-side-scroll" ref={ref} role="list" aria-label="Pages without a date">
        <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
          {virtualizer.getVirtualItems().map((vi) => {
            const row = rows[vi.index]!;
            return (
              <div key={row.id} role="listitem" className={"dbui-tl-side-item" + (writable ? " movable" : "")} data-undated-id={row.id} tabIndex={0}
                style={{ transform: `translateY(${vi.start}px)`, height: SIDE_ITEM_H }}
                onPointerDown={writable ? (e) => begin(e, row.id, "place", 0) : undefined} onClick={() => open(row.id)}
                onKeyDown={(e) => {
                  if (e.metaKey || e.ctrlKey) return;
                  const side = e.key === "ArrowLeft" || e.key === "ArrowRight";
                  if (e.altKey && side && writable) { e.preventDefault(); place(row.id); }
                  else if (e.altKey || e.shiftKey) return;
                  else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(row.id); }
                  else if (e.key === "ArrowLeft" || e.key === "Escape") { e.preventDefault(); e.stopPropagation(); leave(); }
                  else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                    // Auch über den gezeichneten Ausschnitt hinaus; am Rand bleibt der Fokus stehen.
                    e.preventDefault();
                    const to = rows[vi.index + (e.key === "ArrowDown" ? 1 : -1)];
                    if (!to) return;
                    virtualizer.scrollToIndex(vi.index + (e.key === "ArrowDown" ? 1 : -1), { align: "auto" });
                    focusSoon(ref.current, `[data-undated-id="${CSS.escape(to.id)}"]`);
                  }
                }}>
                <span className="dbui-tl-side-name">{rowTitle(row)}</span>
              </div>
            );
          })}
        </div>
      </div>
    </aside>
  );
}

/** Ein Pfeil vom Ende der Aufgabe, auf die gewartet wird, zum Anfang der wartenden. `late`: sie endet erst danach. */

function Timeline({ view, result }: { view: DatabaseView; result: QueryResult }) {
  const { store, db, locked, weekStart, onOpenPage, isAgentEdit } = useDB();
  const v = useViewSpans(view, result);
  const todayDay = useToday();
  const [scale, setScaleState] = useState<TimelineScale>(isScale(view.timelineScale) ? view.timelineScale : "week");
  useEffect(() => { if (isScale(view.timelineScale)) setScaleState(view.timelineScale); }, [view.timelineScale]);
  const showTable = view.timelineShowTable === true;
  // „No date“ steht nur von selbst offen, wenn es Seiten ohne Datum gibt – sonst nimmt die leere Spalte der Zeitleiste den Platz.
  const [sideChoice, setSideOpen] = useState<boolean | null>(null);
  const sideOpen = sideChoice ?? v.undated.length > 0;
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [menu, setMenu] = useRowMenu();
  const scrollRef = useRef<HTMLDivElement>(null);
  const px = SCALE_PX[scale];
  const range = useMemo(() => timelineRange(v.index, todayDay, scale, weekStart), [v.index, todayDay, scale, weekStart]);
  const width = (range.to - range.from + 1) * px;

  const cols = useMemo(() => (showTable ? visiblePropertyIDs(view, db).flatMap((id) => propertyOf(db, id) ?? []) : []), [showTable, view, db]);
  const widths = useMemo(() => cols.map((p) => columnWidth(view, db, p.id)), [cols, view, db]);
  const tableW = widths.reduce((a, b) => a + b, 0);

  const gp = groupProperty(db, view);
  const items = useMemo<Item[]>(() => {
    if (!result.groups) return v.dated.map((s) => ({ kind: "row", key: s.row.id, span: s }));
    const out: Item[] = [];
    for (const g of result.groups) {
      const spans = g.rows.flatMap((r) => v.byID.get(r.id) ?? []);
      const c = collapsed.has(g.id);
      out.push({ kind: "group", key: "g:" + g.id, group: g, count: spans.length, collapsed: c });
      if (!c) for (const s of spans) out.push({ kind: "row", key: g.id + ":" + s.row.id, span: s });
    }
    return out;
  }, [result.groups, v, collapsed]);

  // Feste Funktion je Liste: mit einer neuen je Rendern legt der Virtualisierer die Maße aller Zeilen neu an.
  const getItemKey = useCallback((i: number) => items[i]?.key ?? i, [items]);
  const virtualizer = useVirtualizer({
    count: items.length, getScrollElement: () => scrollRef.current, paddingStart: HEAD_H, scrollPaddingStart: HEAD_H, overscan: 6,
    estimateSize: (i) => (items[i]?.kind === "group" ? GROUP_H : ROW_H), getItemKey,
  });

  // Sichtbares Zeitfenster (in Schritten, damit nicht jedes Scroll-Ereignis neu rendert)
  const [win, setWin] = useState({ left: 0, w: 1200 });
  // Feiner als `win`: danach richtet sich, ob ein Balken im Bild ist oder die Zeile einen Pfeil dorthin zeigt.
  const [edge, setEdge] = useState(0);
  const center = useRef<number | null>(null);
  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const w = el.clientWidth - tableW;
    center.current = range.from + (el.scrollLeft + w / 2) / px;
    const left = Math.floor(el.scrollLeft / X_STEP) * X_STEP;
    setWin((o) => (o.left === left && o.w === el.clientWidth ? o : { left, w: el.clientWidth }));
    setEdge(Math.floor(el.scrollLeft / EDGE_STEP) * EDGE_STEP);
  }, [tableW, range.from, px]);
  // Beim Start heute ins Bild; beim Wechsel der Skala bleibt der Tag in der Mitte stehen.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const w = el.clientWidth - tableW;
    const c = center.current ?? todayDay + w / 6 / px;
    el.scrollLeft = (c - range.from) * px - w / 2;
    onScroll();
  }, [scale, range.from, tableW]);
  // Fenster oder Leiste ändern die Breite: ohne Scrollen neu messen, sonst zeigen Pfeile auf sichtbare Balken.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(onScroll);
    ro.observe(el);
    return () => ro.disconnect();
  }, [onScroll]);

  // Abhängigkeiten: Pfeile zwischen den Balken der Zeilen, die beide in der Ansicht stehen (auch außerhalb des
  // gezeichneten Fensters – die Lage ergibt sich aus der Reihenfolge, nicht aus dem DOM).
  const depProp = useMemo(() => dependencyProperty(db), [db]);
  const tops = useMemo(() => {
    const m = new Map<string, number>();
    let y = HEAD_H;
    for (const it of items) {
      if (it.kind === "row") { if (!m.has(it.span.row.id)) m.set(it.span.row.id, y + ROW_H / 2); y += ROW_H; } else y += GROUP_H;
    }
    return m;
  }, [items]);

  const visFrom = range.from + Math.floor((win.left - X_OVERSCAN) / px);
  const visTo = range.from + Math.ceil((win.left + win.w - tableW + X_OVERSCAN) / px);
  const ticks = useMemo(() => timelineTicks(scale, Math.max(range.from, visFrom), Math.min(range.to, visTo), weekStart), [scale, range, visFrom, visTo, weekStart]);
  // Genau sichtbares Fenster (ohne Rand): außerhalb zeigt die Zeile einen Pfeil zum Balken.
  const winFrom = range.from + Math.floor(edge / px);
  const winTo = range.from + Math.floor((edge + win.w - tableW) / px);
  const scrollToDay = useCallback((day: number) => {
    const el = scrollRef.current;
    if (el) el.scrollLeft = (day - range.from) * px - Math.min(80, (el.clientWidth - tableW) / 4);
  }, [range.from, px, tableW]);
  const x = (day: number) => tableW + (day - range.from) * px;

  const dayAt = useCallback((cx: number, cy: number) => {
    const el = scrollRef.current;
    if (!el) return undefined;
    const r = el.getBoundingClientRect();
    if (cx < r.left + tableW || cx > r.right || cy < r.top || cy > r.bottom) return undefined;
    return range.from + Math.floor((cx - r.left - tableW + el.scrollLeft) / px);
  }, [range.from, px, tableW]);
  const props = v.props;
  const { drag, begin } = useDateDrag({
    target: v.target, dayAt, scrollEl: () => scrollRef.current,
    onDrop: (d) => {
      if (!props) return;
      if (d.kind === "move") { if (d.delta !== 0) moveRowSpan(store, d.rowID, props, d.delta); }
      else if (d.kind === "start" || d.kind === "end") { if (d.day !== undefined) resizeRowSpan(store, d.rowID, props, d.kind, d.day); }
      else if (d.kind === "place" && d.day !== undefined) setRowSpan(store, d.rowID, props, d.day, d.day + PLACE_DAYS[scale] - 1);
    },
  });
  const links = useMemo<DependencyLink[]>(() => {
    if (!depProp) return [];
    const out: DependencyLink[] = [];
    const at = (day: number) => tableW + (day - range.from) * px;
    for (const [id, y2] of tops) {
      const raw = v.byID.get(id);
      const c = raw ? valueCase(raw.row.values?.[depProp.id]) : undefined;
      if (!raw || c?.[0] !== "relation" || !Array.isArray(c[1])) continue;
      const to = previewSpan(raw, drag);
      for (const other of c[1] as string[]) {
        const fromRaw = v.byID.get(other), y1 = tops.get(other);
        if (!fromRaw || y1 === undefined || other === id) continue;
        const from = previewSpan(fromRaw, drag);
        const x2 = at(to.start);
        out.push({ key: other + ">" + id, d: dependencyPath(at(from.end + 1), y1, x2, y2, BAR_H, ROW_H), head: `M${x2} ${y2}l-6 -4v8z`, late: from.end >= to.start });
      }
    }
    return out;
  }, [depProp, tops, v.byID, drag, range.from, px, tableW]);
  // Tastatur: Balken der Zeile `index` in den Blick holen und fokussieren – auch wenn sie außerhalb des gezeichneten
  // Fensters liegt (früher waren solche Zeilen mit ↑/↓ nicht erreichbar).
  const focusRow = useCallback((index: number, day?: number) => {
    const it = items[index];
    if (it?.kind !== "row") return;
    virtualizer.scrollToIndex(index, { align: "auto" });
    const at = day ?? it.span.start;
    const el = scrollRef.current;
    if (el) {
      const from = range.from + el.scrollLeft / px, seen = (el.clientWidth - tableW) / px;
      const to = from + seen - Math.min(NAME_W / px, seen / 3); // Platz für den Namen rechts neben einem kurzen Balken
      if (day !== undefined ? at < from || at + 1 > to : it.span.end < from || it.span.start + 1 > to) scrollToDay(at);
    }
    focusSoon(el, `[data-tl-index="${index}"] .dbui-tl-bar`);
  }, [items, virtualizer, range.from, px, tableW, scrollToDay]);
  /** Erste Zeile im Bild, sonst die erste überhaupt. */
  const enter = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const seen = [...el.querySelectorAll<HTMLElement>(".dbui-tl-bar")].find((b) => { const x = b.getBoundingClientRect(); return x.top >= r.top + HEAD_H && x.bottom <= r.bottom && x.right > r.left + tableW && x.left < r.right; });
    if (seen) seen.focus({ preventScroll: true });
    else if (items.some((i) => i.kind === "row")) focusRow(items.findIndex((i) => i.kind === "row"));
    // Kein einziger Balken: das Raster selbst, damit der Fokus nicht in „No date“ hängen bleibt.
    else el.focus({ preventScroll: true });
  }, [focusRow, items, tableW]);
  // Nach dem Verschieben bleibt der Balken im Bild und behält den Fokus, auch wenn die Ansicht neu sortiert.
  const follow = useRef<{ id: string; edge: "start" | "end" } | null>(null);
  useEffect(() => {
    const f = follow.current;
    const index = f ? items.findIndex((i) => i.kind === "row" && i.span.row.id === f.id) : -1;
    if (!f || index < 0) return;
    follow.current = null;
    const it = items[index]!;
    if (it.kind === "row") focusRow(index, it.span[f.edge]);
  }, [items, focusRow]);
  const followBar = useCallback((id: string, edge: "start" | "end") => {
    const mine = { id, edge };
    follow.current = mine;
    // Hat die Taste nichts geändert (Ende vor dem Anfang), holt eine spätere Änderung den Fokus nicht hierher.
    setTimeout(() => { if (follow.current === mine) follow.current = null; }, 500);
  }, []);
  // Läuft der Balken mit dem Fokus aus dem Bild (T, ⇧←/→), wird er nicht mehr gezeichnet: das Raster hält den Fokus,
  // sonst ginge die nächste Taste ins Leere.
  const held = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (!held.current || held.current.isConnected) return;
    held.current = null;
    if (document.activeElement === document.body) scrollRef.current?.focus({ preventScroll: true });
  });
  const [linkFrom, setLinkFrom] = useState<string>();
  const [linkTo, setLinkTo] = useState<string>();
  const openPage = useCallback((id: string) => onOpenPage?.(id), [onOpenPage]);
  const nudge = useCallback((id: string, kind: "move" | "start" | "end", delta: number) => {
    if (!props) return;
    followBar(id, kind === "end" ? "end" : "start");
    if (kind === "move") moveRowSpan(store, id, props, delta);
    else { const s = v.byID.get(id); if (s) resizeRowSpan(store, id, props, kind, (kind === "end" ? s.end : s.start) + delta); }
  }, [store, props, v.byID, followBar]);
  const onMenu = useCallback((row: Block, el: HTMLElement) => setMenu({ rowID: row.id, anchor: el }), [setMenu]);
  // Abhängigkeit ziehen: vom Punkt unter dem Balkenende zu dem Balken, der warten soll. Geschrieben wird beim
  // Loslassen über einem anderen Balken (eine Transaktion); Escape oder Loslassen daneben bricht ab.
  const [linking, setLinking] = useState<{ from: string; x: number; y: number; over?: string | undefined } | null>(null);
  const stopLink = useRef<(() => void) | null>(null);
  useEffect(() => () => stopLink.current?.(), []);
  const depID = depProp?.id;
  const addDependency = useCallback((from: string, to: string) => {
    // Während der Wahl kann eine Seite verschwinden oder die Datenbank gesperrt werden.
    if (!depID || !v.writable || from === to || !v.byID.has(from) || !v.byID.has(to)) return;
    const c = valueCase(store.blocks.get(to)?.values?.[depID]);
    const have = c?.[0] === "relation" && Array.isArray(c[1]) ? (c[1] as string[]) : [];
    if (!have.includes(from)) setValue(store, to, depID, pv("relation", [...have, from]));
  }, [depID, store, v]);
  // Der Zug hört auf Ereignisse des Fensters und fragt beim Loslassen den Stand von jetzt.
  const addNow = useRef(addDependency);
  addNow.current = addDependency;
  // Abhängigkeit per Taste: L auf dem Balken, mit ↑/↓ zur wartenden Zeile, Enter verknüpft, Esc bricht ab.
  const endLink = useCallback(() => { setLinkFrom(undefined); setLinkTo(undefined); }, []);
  // Verliert die gewählte Aufgabe ihr Datum oder wird gesperrt, ist auch die Wahl vorbei: Der nächste Klick öffnet wieder.
  const linkable = linkFrom !== undefined && !!depID && v.writable && v.byID.has(linkFrom);
  useEffect(() => { if (linkFrom !== undefined && !linkable) endLink(); }, [linkFrom, linkable, endLink]);
  const open = useCallback((id: string) => {
    if (!linkFrom || !linkable) return openPage(id);
    if (id === linkFrom) return;
    addDependency(linkFrom, id);
    endLink();
  }, [linkFrom, linkable, openPage, addDependency, endLink]);
  const link = useCallback((e: ReactPointerEvent<HTMLElement>, from: string) => {
    if (e.button !== 0 || !depID) return;
    e.stopPropagation();
    e.preventDefault();
    stopLink.current?.();
    const point = (ev: { clientX: number; clientY: number }) => {
      const el = scrollRef.current!, r = el.getBoundingClientRect();
      return { x: ev.clientX - r.left + el.scrollLeft, y: ev.clientY - r.top + el.scrollTop };
    };
    const barAt = (ev: PointerEvent) => {
      // Nur Balken dieser Zeitleiste: In einer anderen daneben gehören die Zeilen zu einer anderen Datenbank.
      const id = document.elementsFromPoint(ev.clientX, ev.clientY).filter((n) => scrollRef.current?.contains(n)).map((n) => (n as HTMLElement).closest?.<HTMLElement>(".dbui-tl-bar")?.dataset.rowId).find((x) => !!x);
      return id && id !== from ? id : undefined;
    };
    const move = (ev: PointerEvent) => { ev.preventDefault(); setLinking({ from, ...point(ev), over: barAt(ev) }); };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", stop);
      window.removeEventListener("keydown", key, true);
      document.body.classList.remove("dbui-dragging");
      stopLink.current = null;
      setLinking(null);
    };
    const up = (ev: PointerEvent) => {
      const to = barAt(ev);
      stop();
      if (to) addNow.current(from, to);
    };
    const key = (ev: globalThis.KeyboardEvent) => { if (ev.key === "Escape") { ev.preventDefault(); stop(); } };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", stop);
    window.addEventListener("keydown", key, true);
    document.body.classList.add("dbui-dragging");
    stopLink.current = stop;
    setLinking({ from, ...point(e) });
  }, [depID]);
  const pending = useMemo(() => {
    // Per Taste endet die Linie am Anfang des gewählten Balkens, beim Ziehen am Zeiger.
    const aim = linkTo && linkTo !== linkFrom ? v.byID.get(linkTo) : undefined, aimY = linkTo ? tops.get(linkTo) : undefined;
    const end = linking ?? (linkFrom && aim && aimY !== undefined ? { from: linkFrom, x: tableW + (aim.start - range.from) * px, y: aimY } : undefined);
    const s = end ? v.byID.get(end.from) : undefined, y1 = end ? tops.get(end.from) : undefined;
    if (!end || !s || y1 === undefined) return undefined;
    const sx = tableW + (s.end + 1 - range.from) * px - 8, sy = y1 + BAR_H / 2;
    return `M${sx} ${sy}L${end.x} ${end.y}`;
  }, [linking, linkFrom, linkTo, v.byID, tops, tableW, range.from, px]);
  const a: BarActions = useMemo(() => ({ writable: v.writable, begin, open, nudge, isAgentEdit, onMenu, link: depID ? link : undefined, linkTarget: linking?.over ?? (linkTo !== linkFrom ? linkTo : undefined), picking: linkFrom !== undefined,
    startLink: depID ? setLinkFrom : undefined }), [v.writable, begin, open, nudge, isAgentEdit, onMenu, depID, link, linking?.over, linkTo, linkFrom]);

  const setScale = (s: TimelineScale) => {
    setScaleState(s);
    if (!locked && view.timelineScale !== s) updateView(store, view.id, (x) => { x.timelineScale = s; }, "Timeline zoom");
  };
  const scrollByView = (dir: number) => {
    const el = scrollRef.current;
    if (el) el.scrollLeft += dir * Math.max(px, (el.clientWidth - tableW) * 0.75);
  };
  const goToday = () => {
    const el = scrollRef.current;
    if (el) el.scrollLeft = (todayDay - range.from) * px - (el.clientWidth - tableW) / 3;
  };

  const root = useRef<HTMLDivElement>(null);
  useDateViewKeys(root, (action) => {
    const at = TIMELINE_SCALES.indexOf(scale);
    if (action === "zoomIn" || action === "zoomOut") { const next = TIMELINE_SCALES[at + (action === "zoomIn" ? -1 : 1)]; if (next) setScale(next); }
    else if (action === "today") goToday();
    else if (action === "undated") {
      if (!v.undated.length) return;
      setSideOpen(true);
      focusSoonIn(root, "[data-undated-id]");
    } else if (action === "enter") enter();
    else scrollByView(action === "earlier" ? -1 : 1);
  });
  // ↑/↓ gehen Zeile für Zeile (auch zu Balken außerhalb des Bildes), ←/→ zum Nachbarn wie auf anderen Karten.
  const onGridKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape" && linkFrom) { e.preventDefault(); e.stopPropagation(); endLink(); return; }
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    const target = e.target as HTMLElement;
    if (step && !e.altKey && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
      if (target === e.currentTarget) { e.preventDefault(); enter(); return; }
      if (target.matches(".dbui-tl-bar")) {
        e.preventDefault();
        let i = Number(target.closest<HTMLElement>("[data-tl-index]")?.dataset.tlIndex) + step;
        while (items[i]?.kind === "group") i += step;
        focusRow(i);
        return;
      }
    }
    cardKeys(e);
  };
  const place = (id: string) => {
    if (!props) return;
    followBar(id, "start");
    setRowSpan(store, id, props, todayDay, todayDay + PLACE_DAYS[scale] - 1);
  };
  const scaleAt = TIMELINE_SCALES.indexOf(scale);
  const linkTitle = linkFrom ? v.byID.get(linkFrom)?.row : undefined;

  const total = virtualizer.getTotalSize();
  const menuRow = menu ? store.blocks.get(menu.rowID) : undefined;
  const dropDay = drag?.kind === "place" ? drag.day : undefined;
  return (
    <div className={"dbui-timeline" + (drag ? " dragging" : "")} data-testid="timeline" data-scale={scale} ref={root}>
      <div className="dbui-cal-bar">
        <span className="dbui-cal-spacer dbui-tl-status dbui-hint" role="status">{linkTitle ? <><span>Pick what waits for “{rowTitle(linkTitle)}”</span> <BasedKeys keys="Enter" /> <BasedKeys keys="Escape" /></> : null}</span>
        {!locked && <button type="button" className="dbui-chip ghost" aria-pressed={showTable} onClick={() => updateView(store, view.id, (x) => { if (showTable) delete x.timelineShowTable; else x.timelineShowTable = true; }, "Timeline table")}>
          <Icon name="table" size={14} />Table</button>}
        <button type="button" className="dbui-chip ghost" aria-pressed={sideOpen} data-key-hint="dates.undated" onClick={() => setSideOpen(!sideOpen)}>No date ({v.undated.length.toLocaleString("en-US")})</button>
        <div className="dbui-seg" role="radiogroup" aria-label="Zoom">
          {TIMELINE_SCALES.map((s, i) => (
            <button key={s} type="button" role="radio" aria-checked={scale === s} className="dbui-seg-item" data-key-hint={i === scaleAt - 1 ? "dates.zoom:0" : i === scaleAt + 1 ? "dates.zoom:1" : undefined} onClick={() => setScale(s)}>{SCALE_LABELS[s]}</button>
          ))}
        </div>
        <span className="dbui-cal-nav">
          <button type="button" className="dbui-icon-btn" aria-label="Earlier" data-key-hint="dates.step:0" onClick={() => scrollByView(-1)}><Icon name="chevronLeft" size={14} /></button>
          <button type="button" className="dbui-chip" data-key-hint="dates.today" onClick={goToday}>Today</button>
          <button type="button" className="dbui-icon-btn" aria-label="Later" data-key-hint="dates.step:1" onClick={() => scrollByView(1)}><Icon name="chevronRight" size={14} /></button>
        </span>
      </div>
      <div className="dbui-tl-main">
        <div className="dbui-tl-scroll" ref={scrollRef} onScroll={onScroll} data-testid="timeline-scroll" role="grid" aria-label={`Timeline by ${SCALE_LABELS[scale].toLowerCase()}`}
          aria-rowcount={items.length} tabIndex={items.length ? -1 : 0} data-list-keys="open" onKeyDown={onGridKey}
          onBlur={() => { held.current = null; }}
          onFocus={(e) => { held.current = e.target; const id = (e.target as HTMLElement).closest<HTMLElement>(".dbui-tl-bar")?.dataset.rowId; if (linkFrom && id) setLinkTo(id); }}>
          <div className="dbui-tl-inner" style={{ width: tableW + width, height: Math.max(total, HEAD_H) }}>
            {/* Gitter, heute, Ablage-Linie: nur im sichtbaren Fenster */}
            {ticks.minor.map((t) => <div key={"l" + t.day} className="dbui-tl-line" style={{ left: x(t.day), top: HEAD_H, height: Math.max(0, total - HEAD_H) }} aria-hidden />)}
            {todayDay >= range.from && todayDay <= range.to && <div className="dbui-tl-today" style={{ left: x(todayDay) + px / 2, top: HEAD_H - 6, height: Math.max(0, total - HEAD_H + 6) }} aria-hidden />}
            <DependencyLinks links={links} pending={pending} width={tableW + width} height={Math.max(total, HEAD_H)} />
            {dropDay !== undefined && <div className="dbui-tl-drop" style={{ left: x(dropDay), width: PLACE_DAYS[scale] * px, top: HEAD_H, height: Math.max(0, total - HEAD_H) }} aria-hidden />}
            <div className="dbui-tl-head" style={{ height: HEAD_H, width: tableW + width }} role="row">
              <div className="dbui-tl-axis" style={{ left: tableW, width }} aria-hidden>
                {ticks.major.map((t, i) => {
                  const l = Math.max(0, (t.day - range.from) * px);
                  const r = ((ticks.major[i + 1]?.day ?? range.to + 1) - range.from) * px;
                  return (
                    <div key={"M" + t.day} className="dbui-tl-major" style={{ left: l, width: Math.max(0, r - l) }}>
                      <span style={{ left: tableW }}>{t.label}</span>
                    </div>
                  );
                })}
                {ticks.minor.map((t) => (
                  <div key={"m" + t.day} className={"dbui-tl-minor" + (t.day === todayDay ? " today" : "")} style={{ left: (t.day - range.from) * px }}>
                    {(scale !== "day" || px >= 24) && t.label}
                  </div>
                ))}
              </div>
              {showTable && (
                <div className="dbui-tl-corner" style={{ width: tableW }}>
                  {cols.map((p, i) => <div key={p.id} className="dbui-tl-colhead" style={{ width: widths[i] }} role="columnheader">{p.name}</div>)}
                </div>
              )}
            </div>
            {virtualizer.getVirtualItems().map((vi) => {
              const it = items[vi.index]!;
              if (it.kind === "group") {
                const isOption = gp && ["select", "status", "multiSelect"].includes(gp.type) && it.group.id !== "";
                return (
                  <div key={vi.key} className="dbui-tl-group" style={{ transform: `translateY(${vi.start}px)`, height: GROUP_H, width: tableW + width }} role="row" aria-expanded={!it.collapsed}>
                    <div className="dbui-tl-group-label">
                      <button type="button" className="dbui-icon-btn" aria-label={`${it.collapsed ? "Expand" : "Collapse"} ${it.group.title}`}
                        onClick={() => setCollapsed((c) => { const n = new Set(c); if (n.has(it.group.id)) n.delete(it.group.id); else n.add(it.group.id); return n; })}>
                        <Icon name={it.collapsed ? "chevronRight" : "chevronDown"} size={14} />
                      </button>
                      {isOption ? <OptionPill name={it.group.title} color={it.group.color} of={gp} /> : <span className="dbui-group-title">{it.group.title}</span>}
                      <span className="dbui-count">{it.count}</span>
                    </div>
                  </div>
                );
              }
              const s = previewSpan(it.span, drag);
              return (
                <Row key={vi.key} span={s} index={vi.index} top={vi.start} rowW={tableW + width} left={x(s.start)} barW={(s.end - s.start + 1) * px}
                  visible={s.end >= visFrom && s.start <= visTo} side={s.end < winFrom ? "before" : s.start > winTo ? "after" : null}
                  dragging={drag?.rowID === s.row.id} a={a} cols={cols} widths={widths} tableW={tableW} onJump={scrollToDay} />
              );
            })}
          </div>
          {items.length === 0 && <div className="dbui-empty dbui-tl-empty">No pages with a date in this view.</div>}
        </div>
        {sideOpen && <Sidebar rows={v.undated} begin={begin} open={openPage} writable={v.writable} place={place} leave={enter} />}
      </div>
      {menu && menuRow && <RowMenu row={menuRow} anchor={menu.anchor} onClose={() => setMenu(null)} />}
      <span className="dbui-sr" aria-live="polite">{drag && drag.day !== undefined ? formatDay(drag.day, { month: "long", day: "numeric", year: "numeric" }) : ""}</span>
    </div>
  );
}

export function TimelineLayout({ view, result }: { view: DatabaseView; result: QueryResult }) {
  const { db } = useDB();
  if (!calendarDateProperty(db, view)) return <EmptyState>Add a date property to use the timeline layout.</EmptyState>;
  return <Timeline view={view} result={result} />;
}

export type { DateDrag };
