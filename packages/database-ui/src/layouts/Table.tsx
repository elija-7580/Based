// BSD-155: Tabelle – virtualisierte Zeilen (@tanstack/react-virtual), klebender Kopf mit Property-Menüs,
// Spaltenbreite ziehen, Gruppen, „+ New“, Berechnungen in der Fußzeile, Tastatur (Pfeile, Enter, Tippen,
// Entf), Agent-Strich für von Agenten geänderte Zeilen.
import { memo, useImperativeHandle, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import { dbops, withRowContents, deleteRows, isCompleted, isTaskTracker, personLabel, plainText,
  CALCULATION_LABELS, calculationOptions, calculationText, propertyOf, pv, setCalculation, setColumnWidth, setColumnWidths, setValue, valueCase,
  setValues, subItemsOf, visiblePropertyIDs, type Block, type Database, type DatabaseView, type PropertySchema, type QueryResult, type WorkspaceStore,
} from "@based/core";
import { cellRow, cellString, decodeTSV, encodeTSV, isMulti, pasteable, planPaste, rangeRect, type CellPos, type CellRange } from "../logic/cellRange.js";
import { dropDraft, noteDraft } from "../logic/draftRow.js";
import { rowTitle } from "../logic/rowTitle.js";
import { justDeleted, undoThis, type Deleted } from "../logic/undoNote.js";
import { useScrollEdges } from "../scrollEdges.js";
import { TableHistoryContext } from "../tableVisit.js";
import { CellEditor } from "../cells/CellEditor.js";
import { canEdit, checkable, hasAppRows, isAppProperty } from "../logic/appRows.js";
import { CellView } from "../cells/CellView.js";
import { cellOf, laneProperty, subGroups } from "../logic/lanes.js";
import { ClearSearch, InlineView, RowNoun, ShellSlots, TypeToEdit, useDB } from "../context.js";
import { visibleKeys, BasedTableGrid, BasedTableRow, BasedTableCell, BasedButton, BasedIconButton, BasedKeys, BasedMenu, BasedRowEntry, BasedRowToggle, type BasedMenuItem } from "@based/ui/astryx";
import { StatusCircle } from "@based/ui";
import { columnWidth, fillWidths, fitColumns, flatten, hasStoredWidths, lazyIndex, limitRows, MIN_COLUMN_WIDTH, nextRowIndex, subKey, taskWidths, type FlatItem } from "../logic/layout.js";
import { AddPropertyMenu, PropertyMenu } from "../menus/PropertyMenu.js";
import { AutofillDialog } from "../menus/AutofillDialog.js";
import { circleOfOption, Icon, isDoneOption, MenuItem, Popover, type Anchor } from "../ui.js";
import { useColumnDrag, type ColumnDrag } from "./columnDrag.js";
import { spotsBetween, type RowSpot } from "./rowPick.js";
import { useItemKeys } from "./itemKeys.js";
import { useGlide } from "./glide.js";
import { RowTools } from "./RowTools.js";
import { GestureNote, GroupHeader, groupProperty, type NoteAction, NoRows, RowMenu, StatusMenu, useAddRow } from "./shared.js";

// Zeile in Bedienhöhe `md` (32 px, 14.12.2026: dichter, wie Notion/Linear); vorher 36.
export const ROW_HEIGHT = 32;
const GROUP_HEIGHT = 44;
const GUTTER = 48; // Auswahl-Kästchen + Zeilen-Menü (BSD-213)
/** Rechts frei: „+“ im Kopf und in den Zeilen Duplizieren/Löschen, damit sie keinen Wert der letzten Spalte verdecken. */
const TAIL = 64;

/** Ab dieser Breite trägt „Open“ in der Namensspalte sein Wort. */
const OPEN_LABEL_WIDTH = 320;
/** Tiefer rückt eine Unterzeile nicht mehr ein, damit vom Namen etwas zu sehen bleibt. */
const MAX_INDENT = 6;

type Active = CellPos;
/** Bearbeitet wird eine Property, nicht eine Spalte: sortiert jemand die Spalten um, bleibt das Feld bei seiner. */
interface Editing { rowID: string; group?: string | null | undefined; propID: string; anchor: Anchor; initialText?: string }

interface RowProps {
  row: Block;
  /** Sichtbare Spalten [from, to) – Spalten werden horizontal virtualisiert. */
  from: number;
  to: number;
  lead: number;
  props: PropertySchema[];
  widths: number[];
  activeCol: number;
  /** Spalten des Zellbereichs in dieser Zeile („c0:c1“), sonst leer. Als Text, damit `memo` greift. */
  range: string;
  agent: boolean;
  wrap: boolean;
  onCell: (row: Block, col: number, el: HTMLElement) => void;
  onMenu: (row: Block, el: HTMLElement) => void;
  onOpen: ((id: string) => void) | undefined;
  onToggle: (row: Block, p: PropertySchema) => void;
  /** Werkzeuge am Ende der Zeile (14.12.2026): Duplizieren, Löschen (das Menü bleibt am Griff links). Fehlt: gesperrt, keine Werkzeuge. */
  onTool: ((row: Block, tool: RowTool) => void) | undefined;
  /** Zeilen der App (Runs) legt nur ein Lauf an: dort fehlt „Duplicate“. */
  canDuplicate: boolean;
  /** BSD-213: Zeile ausgewählt (Kästchen); `onSelect(row, shift, group)`. Fehlt: keine Auswahl (gesperrt). */
  selected: boolean;
  onSelect: ((row: Block, shift: boolean, group: string | null) => void) | undefined;
  /** Aufgaben nach Status gruppiert: der Kreis steht vor dem Namen, die Spalte „Status“ entfällt. */
  status: PropertySchema | undefined;
  onStatus: ((row: Block, el: HTMLElement) => void) | undefined;
  /** Unterzeilen: Tiefe (fehlt: die Ansicht ist flach), Zahl der direkten Unterzeilen und ob sie eingeklappt sind. */
  depth: number | undefined;
  kids: number;
  folded: boolean;
  onFold: (rowID: string) => void;
}

/** Gruppe, in der eine Zelle steht (`null` ohne Gruppen). */
const groupOfEl = (el: Element): string | null => el.closest<HTMLElement>("[data-row-id]")?.dataset.groupId ?? null;
/** BSD-544: ID der aktiven Zelle für aria-activedescendant – der Fokus bleibt am Raster, Screenreader und der
 *  Tab-Durchlauf sehen die Zelle mit dem einen Fokusrahmen (docs/design/elements.md, Abschnitt 3). */
const activeCellID = (rowID: string, col: number) => `dbui-active-${rowID}-${col}`;

/** Gerät ohne schwebenden Zeiger (iPhone, iPad ohne Maus). Ohne `matchMedia` (Tests): nein. */
export const touchOnly = (): boolean => globalThis.matchMedia?.("(hover: none)")?.matches ?? false;

export type RowTool = "duplicate" | "delete";

const TableRow = memo(function TableRow({ row, from, to, lead, props, widths, activeCol, range, agent, wrap, onCell, onMenu, onOpen, onToggle, onTool, canDuplicate, selected, onSelect, status, onStatus, depth, kids, folded, onFold }: RowProps) {
  const stage = status?.options?.find((o) => o.id === valueCase(row.values?.[status.id])?.[1]);
  const [c0, c1] = range ? range.split(":").map(Number) as [number, number] : [-1, -2];
  return (
    <>
      {/* BSD-444: Rand mit Kästchen und Zeilenmenü ist eine eigene Zelle – Knöpfe liegen nie direkt in role=row */}
      <div className="dbui-gutter" role="gridcell" aria-label="Row controls">
        {agent && <span className="dbui-agent-bar" role="img" aria-label="Changed by Based" />}
        {onSelect && (
          <input type="checkbox" className="dbui-row-check" tabIndex={-1} checked={selected} data-tip={`Select row (${visibleKeys("Shift+Space")})`} aria-label={`Select ${rowTitle(row)}`}
            // BSD-359: kein preventDefault – sonst setzt der Browser das Häkchen nach dem Klick zurück und die gewählte Zeile
            // zeigt ein leeres Kästchen; der Zustand kommt ohnehin aus `selected`.
            onClick={(e) => { if (e.shiftKey) globalThis.getSelection?.()?.removeAllRanges(); onSelect(row, e.shiftKey, groupOfEl(e.currentTarget)); }} onChange={() => undefined} />
        )}
        <button type="button" className="dbui-row-handle" aria-label="Row actions" tabIndex={-1} onClick={(e) => onMenu(row, e.currentTarget)}><Icon name="more" size={14} /></button>
      </div>
      {(from ? [props[0]!, ...props.slice(from, to)] : props.slice(0, to)).map((p, i) => {
        const col = from && i ? from + i - 1 : i;
        return (
        <BasedTableCell key={p.id} className={"dbui-cell" + (col === activeCol ? " active" : "") + (col >= c0 && col <= c1 ? " in-range" : "") + (p.type === "title" ? " title" : "") + (p.type === "title" && isDoneOption(status, stage?.id) ? " done" : "")} style={{ width: widths[col], paddingInline: p.type === "date" && widths[col]! < 96 ? "var(--space-1)" : undefined, marginInlineStart: i === 1 && from ? lead : undefined }}
          data-cell={`${row.id}:${col}`} id={col === activeCol ? activeCellID(row.id, col) : undefined} selected={col === activeCol || (col >= c0 && col <= c1)}
          // Touch (kein schwebender Zeiger, also auch kein „Open“ beim Überfahren): ein Tipp auf den Titel öffnet die Zeile.
          onClick={(e) => { if (p.type === "title" && onOpen && touchOnly()) onOpen(row.id); else onCell(row, col, e.currentTarget); }}>
          {depth !== undefined && p.type === "title" && (
            <span className="dbui-sub" style={{ marginInlineStart: `calc(var(--space-5) * ${Math.min(depth, MAX_INDENT)})` }}>
              {kids > 0 && (
                <BasedRowToggle className="dbui-sub-toggle" open={!folded} label={`${folded ? "Expand" : "Collapse"} ${rowTitle(row)}`}
                  tooltip={`${folded ? "Show" : "Hide"} ${kids} ${kids === 1 ? "sub-item" : "sub-items"} (${visibleKeys(folded ? "Alt+ArrowRight" : "Alt+ArrowLeft")})`}
                  icon={<Icon name={folded ? "chevronRight" : "chevronDown"} size={14} />} onToggle={() => onFold(row.id)} />
              )}
            </span>
          )}
          {status && p.type === "title" && (
            <button type="button" className="dbui-row-status" tabIndex={-1} disabled={!onStatus} aria-label={`${status.name}: ${stage?.name ?? "None"}`} data-tip={`${stage?.name ?? "No status"} (S)`}
              onClick={(e) => { e.stopPropagation(); onStatus?.(row, e.currentTarget); }}>
              <StatusCircle state={circleOfOption(status, stage)} size={16} />
            </button>
          )}
          <CellView row={row} prop={p} wrap={wrap} blankEmptyTitle onToggleCheckbox={() => onToggle(row, p)} />
          {p.type === "title" && onOpen && (
            // Der Name endet vor dem Knopf (styles.css), statt unter ihm zu verschwinden; in einer schmalen Spalte bleibt nur das Zeichen.
            <button type="button" className="dbui-open-btn" style={widths[col]! >= OPEN_LABEL_WIDTH ? { paddingInline: "var(--space-1)" } : undefined} data-tip="Open" data-wide={widths[col]! < OPEN_LABEL_WIDTH ? undefined : ""} tabIndex={-1} onClick={(e) => { e.stopPropagation(); onOpen(row.id); }} aria-label={`Open ${rowTitle(row)}`}>
              <Icon name="open" size={12} />{widths[col]! < OPEN_LABEL_WIDTH ? null : "Open"}
            </button>
          )}
        </BasedTableCell>
      ); })}
      {/* Aktionen direkt an der Zeile (14.12.2026): rechts im sichtbaren Bereich, blendet beim Überfahren und in der
          Zeile mit der aktiven Zelle ein; nimmt keinen Platz in der Zeile ein (elements.md, Abschnitt 5). */}
      {onTool && (
        <div className="dbui-row-tools" role="gridcell" aria-label="Row tools">
          <span className="dbui-row-tools-in" onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
            <RowTools tools={[
              ...(canDuplicate ? [{ label: `Duplicate ${rowTitle(row)}`, tooltip: range ? "Duplicate" : `Duplicate (${visibleKeys("Mod+D")})`, icon: "copy", run: () => onTool(row, "duplicate") }] : []),
              { label: `Delete ${rowTitle(row)}`, tooltip: `Delete (${visibleKeys("Mod+Backspace")})`, icon: "trash", run: () => onTool(row, "delete") },
            ]} />
          </span>
        </div>
      )}
    </>
  );
});

/** BSD-213: Leiste über der Tabelle, solange Zeilen ausgewählt sind. Duplizieren/Löschen je ein Undo-Schritt.
 * Sammelaktionen (Elija 11.12.2026, Tasks wie bei Macro): Status, Auswahl- und Personen-Felder für alle gewählten Zeilen
 * auf einmal setzen (ein Undo-Schritt); nach dem Löschen bleibt „Undo“ stehen, bis die nächste Auswahl beginnt. */
/** Alle Zeilen auf einmal erledigen (ein Undo-Schritt). Schon Erledigtes bleibt, wie es ist („Cancelled“). Antwort: wie viele. */
export function completeRows(store: WorkspaceStore, db: Database, ids: readonly string[]): number {
  const c = checkable(store, db);
  const open = c ? ids.filter((id) => { const row = store.blocks.get(id); return row && !isCompleted(row, c); }) : [];
  if (c && open.length) setValues(store, open.map((rowID) => ({ rowID, propertyID: c.property.id, value: pv("status", c.done) })), "Mark done");
  return open.length;
}
export const completedNote = (n: number) => `${n} marked done`;

export function SelectionBar({ ids, onClear, onDeleted, onDone }: { ids: string[]; onClear: () => void; onDeleted: (d: Deleted) => void; onDone?: ((ids: string[]) => void) | undefined }) {
  const { store, db, locked, rowActions } = useDB();
  const { people, assignees } = useContext(ShellSlots);
  const [known, setKnown] = useState<string[]>([]);
  useEffect(() => {
    if (!people) return;
    let live = true;
    people().then((n) => { if (live) setKnown(n); }, () => undefined);
    return () => { live = false; };
  }, [people]);
  const n = ids.length;
  const setAll = (propertyID: string, value: ReturnType<typeof pv> | null, name: string) =>
    setValues(store, ids.map((rowID) => ({ rowID, propertyID, value })), name);
  const bulk = locked ? [] : db.properties.filter((p) => p.type === "status" || p.type === "select" || p.type === "person" || p.type === "checkbox").filter((p) => canEdit(store, db, p));
  const itemsFor = (p: PropertySchema): BasedMenuItem[] => {
    if (p.type === "person") {
      const opts = [...(assignees?.() ?? []).map((a) => ({ value: a.value, name: a.name })), ...known.filter((k) => k).map((k) => ({ value: k, name: personLabel(k) }))];
      return [...opts.map((o) => ({ label: o.name, onSelect: () => setAll(p.id, pv("person", [o.value]), `Set ${p.name}`) })), {}, { label: "Clear", onSelect: () => setAll(p.id, null, `Clear ${p.name}`) }];
    }
    if (p.type === "checkbox") return [true, false].map((on) => ({ label: on ? "Checked" : "Unchecked", onSelect: () => setAll(p.id, pv("checkbox", on), `Set ${p.name}`) }));
    const kind = p.type === "status" ? "status" : "select";
    return [...(p.options ?? []).map((o) => ({ label: o.name, onSelect: () => setAll(p.id, pv(kind, o.id), `Set ${p.name}`) })), {}, { label: "Clear", onSelect: () => setAll(p.id, null, `Clear ${p.name}`) }];
  };
  return (
    <div className="dbui-selection-bar" role="toolbar" aria-label="Selected pages" data-testid="selection-bar">
      <span className="dbui-data" role="status">{n} selected</span>
      {!locked && onDone && checkable(store, db) ? <span data-mark-done=""><BasedButton label="Mark done" size="sm" keys="E" onClick={() => onDone(ids)} /></span> : null}
      {bulk.map((p) => <span key={p.id} className="dbui-bulk-field" data-tip={p.name}>
        <BasedMenu label={p.name} title={<span className="dbui-clip">{p.name}</span>} size="sm" variant="ghost" items={itemsFor(p)} />
      </span>)}
      {rowActions?.openInTabs && <button type="button" className="dbui-chip" onClick={() => rowActions.openInTabs!(ids)}>Open in new tabs</button>}
      {rowActions?.copyLinks && <button type="button" className="dbui-chip" onClick={() => rowActions.copyLinks!(ids)}>Copy links</button>}
      {!locked && !hasAppRows(store, db) && <button type="button" className="dbui-chip" onClick={() => { withRowContents(store, ids, () => dbops.duplicateRows(store, ids)); onClear(); }}>Duplicate</button>}
      {!locked && <button type="button" className="dbui-chip danger" onClick={() => { deleteRows(store, ids); const gone = justDeleted(store, n); onClear(); onDeleted(gone); }}>Delete</button>}
      <BasedKeys keys="Esc" />
      <BasedIconButton label="Clear selection" size="sm" icon={<Icon name="close" size={14} />} onClick={onClear} />
    </div>
  );
}

/** Nach dem Löschen: Hinweis mit „Undo“ für genau dieses Löschen (⌘Z wirkt ohnehin). */
export function DeletedBar({ deleted: { n, undo }, onDone }: { deleted: Deleted; onDone: () => void }) {
  return (
    <div className="dbui-selection-bar" role="status" data-testid="deleted-bar">
      <span className="dbui-data">Deleted {n} {n === 1 ? "page" : "pages"}</span>
      <BasedButton label="Undo" size="sm" variant="ghost" keys="Mod+Z" onClick={() => { undo(); onDone(); }} />
    </div>
  );
}

function HeaderCell({ p, width, view, onResize, drag }: { p: PropertySchema; width: number; view: DatabaseView; onResize: (w: number, done: boolean) => void; drag: ColumnDrag }) {
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const [autofill, setAutofill] = useState(false);
  const { store, db, locked } = useDB();
  const { ai } = useContext(ShellSlots);
  const task = useContext(RowNoun)?.[0] === "task";
  // In der schmalsten Aufgabenansicht den freien Platz um die Überschrift verteilen.
  // So bleiben benachbarte Namen getrennt, ohne die Titelspalte zu verkürzen.
  const compact = width <= MIN_COLUMN_WIDTH && !touchOnly();
  const start = useRef<{ x: number; w: number } | null>(null);
  const original = useRef<number | null>(null);
  const resizeKey = (e: KeyboardEvent<HTMLSpanElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === "Escape" && original.current !== null) {
      onResize(original.current, true);
      original.current = null;
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      original.current ??= width;
      const delta = (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 32 : 8);
      onResize(Math.max(MIN_COLUMN_WIDTH, width + delta), true);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const down = (e: RPointerEvent<HTMLSpanElement>) => {
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current = { x: e.clientX, w: width };
  };
  const move = (e: RPointerEvent) => { if (start.current) onResize(Math.max(MIN_COLUMN_WIDTH, start.current.w + e.clientX - start.current.x), false); };
  const up = (e: RPointerEvent) => { if (start.current) { onResize(Math.max(MIN_COLUMN_WIDTH, start.current.w + e.clientX - start.current.x), true); start.current = null; } };
  return (
    <div role="columnheader" className="dbui-th" style={{ width }} data-column={p.id} data-drop={drag.marker(p.id)}
      {...drag.column(p.id, p.type !== "title", () => start.current !== null)}>
      <button type="button" className="dbui-th-btn" style={compact ? { paddingInline: "var(--space-1)", justifyContent: task ? "center" : undefined } : undefined}
        onClick={(e) => setAnchor(e.currentTarget)} aria-description={p.description} data-tip={p.description ? `${p.name} · ${p.description}` : p.name}>
        <span className="dbui-clip">{p.name}</span>
        {p.autofill?.auto ? <span className="dbui-th-auto" title="AI fills new rows" data-testid="column-autofill">Auto</span> : null}
      </button>
      {!locked && <span className="dbui-resize" role="separator" tabIndex={0} aria-valuemin={MIN_COLUMN_WIDTH} aria-valuenow={Math.round(width)}
        aria-valuetext={`${Math.round(width)} pixels`} onKeyDown={resizeKey} onBlur={() => { original.current = null; }}
        title="Left / Right to resize, Shift for larger steps, Escape to reset" aria-orientation="vertical" aria-label={`Resize ${p.name}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} />}
      {anchor && <LivePropertyMenu id={p.id} view={view} anchor={anchor} onClose={() => setAnchor(null)} onAutofill={() => setAutofill(true)} />}
      {autofill && ai ? <AutofillDialog store={store} db={db} p={p} ai={ai} onClose={() => setAutofill(false)} /> : null}
    </div>
  );
}

function LivePropertyMenu({ id, view, anchor, onClose, onAutofill }: { id: string; view: DatabaseView; anchor: Anchor; onClose: () => void; onAutofill: () => void }) {
  const { db, store } = useDB();
  const p = propertyOf(db, id);
  const v = store.views.get(view.id) ?? view;
  useEffect(() => { if (!p) onClose(); }, [p, onClose]);
  return p ? <PropertyMenu p={p} view={v} anchor={anchor} onClose={onClose} onAutofill={onAutofill} /> : null;
}

function CalcCell({ p, width, view, rows }: { p: PropertySchema; width: number; view: DatabaseView; rows: Block[] }) {
  const { engine, db, store, locked } = useDB();
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const fn = view.calculations?.[p.id] ?? "none";
  const text = fn !== "none" ? calculationText(engine, fn, p, rows, db) : undefined;
  return (
    <div className="dbui-calc" style={{ width }}>
      <button type="button" className={"dbui-calc-btn" + (text === undefined ? " idle" : "")} onClick={(e) => !locked && setAnchor(e.currentTarget)} aria-label={`Calculate ${p.name}`}>
        {text !== undefined ? <><span className="dbui-calc-label">{CALCULATION_LABELS[fn]}</span><span className="dbui-data">{text}</span></> : "Calculate"}
      </button>
      {anchor && (
        <Popover anchor={anchor} onClose={() => setAnchor(null)} role="menu" label={`Calculate ${p.name}`}>
          {calculationOptions(p.type).map((c) => <MenuItem key={c} selected={c === fn} onClick={() => { setCalculation(store, view.id, p.id, c); setAnchor(null); }}>{CALCULATION_LABELS[c]}</MenuItem>)}
        </Popover>
      )}
    </div>
  );
}

export function TableLayout({ view, result, search, requestEdit }: { view: DatabaseView; search: string; result: QueryResult; requestEdit?: { rowID: string } | undefined }) {
  const { store, db, engine, version, scope, locked, onOpenPage, isAgentEdit } = useDB();
  const scrollRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  // Die Zeile unter dem Zeiger (24.12.2026): genau eine trägt `data-hot`, daran hängen Kästchen, Griff, „Open“ und
  // Werkzeuge (styles.css). `:hover` blieb in der Mac-App an jeder überfahrenen Zeile stehen. Direkt am DOM gesetzt,
  // damit eine Zeigerbewegung die Tabelle nicht neu rendert; beim Rollen ohne Bewegung wird neu gemessen.
  const hot = useRef<{ row: HTMLElement | null; x: number; y: number }>({ row: null, x: 0, y: 0 });
  const setHot = useCallback((row: HTMLElement | null) => {
    const h = hot.current;
    if (h.row === row) return;
    h.row?.removeAttribute("data-hot");
    h.row = row;
    row?.setAttribute("data-hot", "");
  }, []);
  // Ein Finger schwebt nicht: Seine Zeile ist erst nach dem Tipp die heiße (`onClickCapture`). Erschienen Knöpfe schon beim
  // Berühren, hielte iOS den Tipp für ein Überfahren, und die Zelle öffnete sich erst beim zweiten (Jonas, 28.12.2026).
  const onHotMove = useCallback((e: { target: EventTarget; clientX: number; clientY: number; pointerType?: string }) => {
    if (e.pointerType === "touch") return;
    hot.current.x = e.clientX;
    hot.current.y = e.clientY;
    setHot((e.target as Element).closest<HTMLElement>(".dbui-vrow"));
  }, [setHot]);
  useEffect(() => {
    const grid = gridRef.current;
    const view = grid?.ownerDocument.defaultView;
    if (!grid || !view) return;
    // Erst im Bild danach messen, einmal für alle Rollereignisse: dann stehen die neuen Zeilen schon, und die Messung
    // rechnet das Layout nicht zwischen zwei Änderungen ein weiteres Mal (25.12.2026).
    let frame = 0;
    const measure = () => {
      frame = 0;
      const h = hot.current;
      if (!h.row) return;
      const under = grid.ownerDocument.elementFromPoint(h.x, h.y);
      setHot(under && grid.contains(under) ? under.closest<HTMLElement>(".dbui-vrow") : null);
    };
    const onScroll = () => { if (hot.current.row && !frame) frame = view.requestAnimationFrame(measure); };
    view.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => { view.cancelAnimationFrame(frame); view.removeEventListener("scroll", onScroll, { capture: true }); setHot(null); };
  }, [setHot]);
  const history = useContext(TableHistoryContext);
  const [visit] = useState(() => history?.restore);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => visit?.collapsed ?? new Set());
  const [active, setActive] = useState<Active | null>(visit?.cell ?? null);
  const [editing, setEditing] = useState<Editing | null>(null);
  // Für Handler mit festen Abhängigkeiten (onCell): welche Zelle gerade bearbeitet wird.
  const editingNow = useRef<Editing | null>(null);
  editingNow.current = editing;
  // Zellbereich (⇧-Pfeile, Ziehen, ⇧-Klick): Kopieren, Einfügen, Leeren wie in Notion.
  const [range, setRange] = useState<CellRange | null>(visit?.range ?? null);
  const [menu, setMenu] = useState<{ row: Block; anchor: Anchor; group: string | null } | null>(null);
  const [stage, setStage] = useState<{ row: Block; anchor: Anchor } | null>(null);
  const [addProp, setAddProp] = useState<Anchor | null>(null);
  const [liveWidths, setLiveWidths] = useState<Record<string, number>>({});
  const [pendingEdit, setPendingEdit] = useState<string | null>(null);
  // BSD-213: Zeilen-Mehrfachauswahl (Kästchen, ⇧-Klick = Bereich, alle wählen) mit Sammelaktionen.
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => visit?.selected ?? new Set());
  const [deleted, setDeleted] = useState<Deleted | null>(null);
  const [note, setNote] = useState<NoteAction | null>(null);
  useEffect(() => { if (selected.size) { setDeleted(null); setNote(null); } }, [selected]);
  const markDone = (ids: string[]) => {
    const n = completeRows(store, db, ids);
    setSelected(new Set());
    setDeleted(null);
    if (n) setNote({ text: completedNote(n), label: "Undo", run: undoThis(store) });
    gridRef.current?.focus({ preventScroll: true });
  };
  /** Wo eine ⇧-Auswahl beginnt, mit Gruppe: nach Tags gruppiert steht eine Zeile mehrmals da. Ohne Auswahl gibt es keinen Anfang. */
  const selectAnchor = useRef<RowSpot | null>(null);
  useEffect(() => { if (!selected.size) selectAnchor.current = null; }, [selected]);
  const addRow = useAddRow(view);
  const nested = subItemsOf(db, view)?.parent.id;
  const subProp = laneProperty(db, view);
  const subs = useMemo(() => (subProp && result.groups ? subGroups(engine, view, scope, subProp, result.groups) : undefined), [subProp, result, engine, version, view, scope]);
  const appRows = hasAppRows(store, db);
  const wrap = view.wrapCells === true;

  const propIDs = visiblePropertyIDs(view, db).join("\u0001");
  const noun = useContext(RowNoun);
  const gp = groupProperty(db, view);
  const status = noun?.[0] === "task" && gp?.type === "status" ? gp : undefined;
  const props = useMemo(() => propIDs.split("\u0001").flatMap((id) => (id === status?.id ? [] : propertyOf(db, id) ?? [])), [propIDs, db, status?.id]);
  // Platz für die Spalten (ohne Rand, Kästchen-Spalte und „+“): die Tabelle füllt die Seite, solange niemand eine Breite
  // festgelegt hat (logic/layout.ts fitColumns). 0 = noch nicht gemessen.
  const [rowHeight, setRowHeight] = useState(ROW_HEIGHT);
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => {
      const cs = gridRef.current ? getComputedStyle(gridRef.current) : null;
      const margin = cs ? (parseFloat(cs.marginLeft) || 0) + (parseFloat(cs.marginRight) || 0) : 0;
      const height = gridRef.current?.firstElementChild?.clientHeight;
      if (height) setRowHeight(height);
      setRoom(Math.max(0, Math.floor(el.clientWidth - margin)));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    const head = gridRef.current?.firstElementChild;
    if (head) ro.observe(head);
    return () => ro.disconnect();
  }, []);
  const stored = hasStoredWidths(view);
  const saved = useMemo(() => props.map((p) => columnWidth(view, db, p.id)), [view, db, props]);
  // Aufgaben: der Name bekommt den Platz, den die übrigen Spalten nicht brauchen. Ganz schmal bleibt neben ihm der
  // Zuständige sichtbar; sein Kreis nimmt den Platz der entfallenen Spalte „Status“ nur zum Teil ein.
  const unused = useMemo(() => props.slice(-4).map((p) => !result.rows.some((r) => r.values?.[p.id] !== undefined)), [props, result.rows]);
  const available = room - GUTTER - TAIL;
  const tasks = noun?.[0] === "task" && !touchOnly() && room && props[status ? 1 : 2]?.type === "person"
    ? taskWidths(saved, available, status ? 192 : Math.min(260, Math.max(160, room - GUTTER - 280)), unused, true) : undefined;
  // Am Handy rollt sie zur Seite, am iPad ist Platz: Dort rücken die Spalten zusammen, damit „+“ ganz zu sehen ist.
  const defaults = useMemo(() => touchOnly() && room < 480 ? fillWidths(saved, available, stored)
    : fitColumns(saved, props.map(p => p.type), available, stored), [saved, room, available, stored, props]);
  const filledWidths = tasks ?? defaults;
  const widthKey = props.map((p, i) => liveWidths[p.id] ?? filledWidths[i]).join(",");
  const widths = useMemo(() => widthKey.split(",").map(Number), [widthKey]);
  const shown = useRef<Record<string, number>>({});
  shown.current = Object.fromEntries(props.map((p, i) => [p.id, widths[i]!]));
  // Linien laufen immer über die ganze Breite, auch wenn die Spalten schmaler sind.
  const total = Math.max(GUTTER + widths.reduce((a, b) => a + b, 0) + TAIL, room);
  // Horizontale Virtualisierung: nur Spalten im sichtbaren Bereich (plus Puffer) rendern.
  const offsets = useMemo(() => { const o = [GUTTER]; for (const w of widths) o.push(o[o.length - 1]! + w); return o; }, [widths]);
  const [view_, setView_] = useState({ left: 0, width: 1600 });
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let width = el.clientWidth;
    const update = () => {
      const left = el.scrollLeft;
      setView_((v) => (Math.abs(v.left - left) < 40 && v.width === width ? v : { left, width }));
    };
    update();
    // `capture`: vor dem Virtualisierer lesen. Der tauscht beim Rollen die Zeilen aus, danach kostete jedes Lesen ein
    // ganzes Layout. Die Breite ändert sich beim Rollen nicht, sie kommt vom ResizeObserver.
    el.addEventListener("scroll", update, { passive: true, capture: true });
    const ro = new ResizeObserver(() => { width = el.clientWidth; update(); });
    ro.observe(el);
    return () => { el.removeEventListener("scroll", update, { capture: true }); ro.disconnect(); };
  }, []);
  const overscanPx = 400;
  let from = 0;
  while (from < widths.length - 1 && offsets[from + 1]! < view_.left - overscanPx) from++;
  let to = from;
  while (to < widths.length && offsets[to]! < view_.left + view_.width + overscanPx) to++;
  const lead = from ? offsets[from]! - offsets[1]! : 0;
  const freeze = !touchOnly() && widths.length > 1 && room - widths[0]! >= MIN_COLUMN_WIDTH * 2;
  // BSD-255: inline in einer Seite nur die ersten Zeilen, „Load more“ holt die nächsten (kein eigener Scroller).
  const inline = useContext(InlineView);
  const edges = useScrollEdges(scrollRef, 1, !!inline);
  const typeToEdit = useContext(TypeToEdit);
  const [limit, setLimit] = useState(inline?.pageSize ?? Infinity);
  // Aufgaben nach Status: „New“ steht einmal, bei dem Stand, mit dem eine Aufgabe beginnt. Die anderen Köpfe haben ihr „+“.
  const start = status && (status.statusGroups?.[0]?.optionIDs[0] ?? status.options?.[0]?.id);
  const flat = useRef<FlatItem[]>([]);
  const all = useMemo(() => (flat.current = flatten(result, { collapsed, parentProperty: nested, subGroups: subs, newRow: locked || appRows ? false : start ? { in: start } : true }, flat.current)), [result, collapsed, nested, subs, locked, appRows, start]);
  const { items, hidden } = useMemo(() => (inline ? limitRows(all, limit) : { items: all, hidden: 0 }), [all, inline, limit]);

  // Nur fortsetzen, wenn die nächste Zeile tatsächlich am sichtbaren Ende landet.
  const canAppend = !locked && !appRows && typeToEdit && !isTaskTracker(store.blocks.get(db.blockID)) && !scope
    && !search && !view.sorts?.length && !view.filter?.items.length && !result.groups
    && props[0]?.type === "title" && !inline;
  const [entering, setEntering] = useState(false);
  const entry = useRef<HTMLInputElement>(null);
  const appending = entering && canAppend;
  const startEntry = canAppend && !result.rows.length;
  const lastAdded = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (!grid || !startEntry) return;
    const start = (e: Event) => { e.preventDefault(); setEntering(true); };
    grid.addEventListener("dbui:enter", start);
    return () => grid.removeEventListener("dbui:enter", start);
  }, [startEntry]);
  // Ein offener Entwurf darf auch beim Wegscrollen nicht aus dem DOM fallen.
  const rangeExtractor = useCallback((range: Parameters<typeof defaultRangeExtractor>[0]) => {
    const indices = defaultRangeExtractor(range);
    if (appending && indices.at(-1) !== range.count - 1) indices.push(range.count - 1);
    return indices;
  }, [appending]);
  const getItemKey = useItemKeys(items);
  const glide = useGlide(getItemKey);
  const virtualizer = useVirtualizer({
    rangeExtractor,
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => (items[i]?.kind === "group" ? GROUP_HEIGHT : rowHeight),
    getItemKey,
    overscan: 8,
    initialOffset: visit?.top ?? 0,
    paddingStart: rowHeight,
    scrollPaddingStart: rowHeight,
    scrollPaddingEnd: rowHeight,
  });

  useLayoutEffect(() => { virtualizer.measure(); }, [virtualizer, rowHeight]);
  useImperativeHandle(history?.save, () => (rowID: string) => {
    const el = scrollRef.current;
    if (!el) return undefined;
    const cell = active ?? { rowID, col: 0 };
    return { top: el.scrollTop, left: el.scrollLeft, cell, selected, range: cell === active ? range : null, collapsed };
  });
  useLayoutEffect(() => {
    if (!visit || !scrollRef.current) return;
    if (rowIndex(visit.cell) < 0 || !props[visit.cell.col]) {
      setActive(null);
      setRange(null);
    }
    scrollRef.current.scrollLeft = visit.left;
    gridRef.current?.focus({ preventScroll: true });
  }, [visit]);
  useLayoutEffect(() => {
    if (!appending) { lastAdded.current = undefined; if (entering) setEntering(false); return; }
    entry.current?.focus({ preventScroll: true });
    entry.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [appending, entering, result.rows.length]);

  // `getItemKey` wechselt genau dann, wenn andere Zeilen da sind oder anders stehen.
  const indexOfItem = useMemo(() => lazyIndex(items, (it) => (it.kind === "row" ? it.row.id : undefined)), [getItemKey]);
  const rowIndex = useCallback((c: { rowID: string; group?: string | null | undefined }) => {
    // Nach Tags gruppiert steht eine Zeile mehrmals da: gemeint ist die in `group`, sonst die erste.
    const first = indexOfItem(c.rowID);
    if (first < 0 || c.group === undefined) return first;
    for (let i = first; i < items.length; i++) { const it = items[i]!; if (it.kind === "row" && it.row.id === c.rowID && it.groupID === c.group) return i; }
    return first;
  }, [indexOfItem]);

  const cellEl = (rowID: string, col: number, group?: string | null) => {
    const found = [...(gridRef.current?.querySelectorAll<HTMLElement>(`[data-cell="${CSS.escape(rowID)}:${col}"]`) ?? [])];
    return (group === undefined ? undefined : found.find((el) => groupOfEl(el) === group)) ?? found[0] ?? null;
  };

  const revealCol = useCallback((col: number) => {
    const el = scrollRef.current;
    const a = offsets[col], b = offsets[col + 1];
    if (!el || a === undefined || b === undefined) return;
    if (freeze && col === 0) return;
    const start = freeze ? widths[0]! : GUTTER;
    if (a - start < el.scrollLeft) el.scrollLeft = a - start;
    else if (b > el.scrollLeft + el.clientWidth) el.scrollLeft = b - el.clientWidth + GUTTER;
  }, [offsets, freeze, widths]);
  // Die aktive Zelle kann beim Verlassen bewusst aus dem sichtbaren Bereich gerollt sein.
  useEffect(() => { if (active && active !== visit?.cell) revealCol(active.col); }, [active, revealCol, visit]);

  // BSD-536: Zwischen dem ersten getippten Zeichen und dem Fokus des Zelleneditors kommen weitere Tasten noch bei der
  // Tabelle an. Sie werden hier gesammelt und vom Editor beim Öffnen übernommen (null = nichts offen).
  const typeAhead = useRef<string | null>(null);
  /** Neue Zeile, deren Namensfeld noch nicht offen ist (sofort gesetzt, nicht erst nach dem Zeichnen). */
  const opening = useRef<string | null>(null);
  /** Das Feld ist bestellt, aber noch nicht gezeichnet: `editing` aus dem letzten Bild weiß davon nichts. */
  const coming = useRef(false);
  useEffect(() => { coming.current = false; if (!editing) typeAhead.current = null; }, [editing]);
  const beginEdit = useCallback((rowID: string, col: number, initialText?: string, group?: string | null) => {
    const row = store.blocks.get(rowID);
    const p = props[col];
    typeAhead.current = null;
    opening.current = null;
    coming.current = false;
    if (!row || !p || locked || isAppProperty(store, db, p.id)) return;
    if (initialText !== undefined && p.type !== "place") typeAhead.current = initialText;
    if (p.type === "checkbox") {
      const c = valueCase(row.values?.[p.id]);
      setValue(store, row.id, p.id, pv("checkbox", !(c?.[0] === "checkbox" && c[1] === true)));
      return;
    }
    if (!canEdit(store, db, p)) return;
    let el = cellEl(rowID, col, group);
    if (!el) {
      // Zeile oder Spalte (noch) nicht gerendert: hinscrollen und öffnen, sobald die Zelle da ist.
      const at = rowIndex({ rowID, group });
      if (at >= 0) virtualizer.scrollToIndex(at, { align: "auto" });
      revealCol(col);
      coming.current = true;
      const wait = (frames: number) => requestAnimationFrame(() => {
        el = cellEl(rowID, col, group);
        if (el) setEditing({ rowID, group, propID: p.id, anchor: el, ...(initialText !== undefined ? { initialText } : {}) });
        else if (frames > 0) wait(frames - 1);
        // Die Zelle kommt nicht: Tasten gehören wieder der Tabelle, statt im Puffer zu verschwinden.
        else { coming.current = false; typeAhead.current = null; }
      });
      wait(10);
      return;
    }
    coming.current = true;
    setEditing({ rowID, group, propID: p.id, anchor: el, ...(initialText !== undefined ? { initialText } : {}) });
  }, [store, db, props, locked, revealCol, rowIndex, virtualizer]);

  // BSD-372: Ein Klick auf eine Zelle fokussiert die Tabelle selbst. Der Fokus-Handler darf dann nicht „erste Zelle“
  // setzen – sein `active` ist noch der alte Stand (nach Escape leer), und die Auswahl sprang an den Anfang statt auf
  // die Zeile unter der Maus.
  const focusByPointer = useRef(false);
  const suppressClick = useRef(false);
  const onCell = useCallback((row: Block, col: number, el: HTMLElement) => {
    if (suppressClick.current) { suppressClick.current = false; return; }
    // Zweiter Klick eines Doppelklicks auf die Zelle, deren Editor schon offen ist: nichts tun. Der Fokus an die
    // Tabelle (unten) nähme ihn dem Feld des Editors weg, und was danach getippt wird, ginge verloren (22.12.2026).
    const open = editingNow.current;
    if (open && open.rowID === row.id && open.propID === props[col]?.id) return;
    setRange(null);
    const group = groupOfEl(el);
    setActive({ rowID: row.id, col, group });
    focusByPointer.current = true;
    gridRef.current?.focus({ preventScroll: true });
    focusByPointer.current = false;
    const p = props[col];
    if (p && p.type !== "checkbox" && canEdit(store, db, p) && !locked) setEditing({ rowID: row.id, group, propID: p.id, anchor: el });
  }, [store, db, props, locked]);
  const onMenu = useCallback((row: Block, el: HTMLElement) => setMenu({ row, anchor: el, group: groupOfEl(el) }), []);
  const fold = useCallback((key: string, close?: boolean) => setCollapsed((s) => {
    const n = new Set(s);
    if (close ?? !s.has(key)) n.add(key); else n.delete(key);
    return n;
  }), []);
  const onFold = useCallback((rowID: string) => fold(subKey(rowID)), [fold]);
  const onStatus = useCallback((row: Block, el: HTMLElement) => { setActive({ rowID: row.id, col: 0, group: groupOfEl(el) }); setStage({ row, anchor: el }); }, []);
  /** Zeile duplizieren oder löschen – aus den Werkzeugen der Zeile und per ⌘D / ⌘⌫. Gewählte Zeilen zählen mit. */
  const rowAction = useRef<(rowID: string, tool: "duplicate" | "delete", byKey?: boolean) => void>(() => undefined);
  rowAction.current = (rowID, tool, byKey) => {
    if (locked) return;
    // Tasten gelten der Auswahl, auch wenn die aktive Zelle daneben steht; das Werkzeug einer Zeile gilt dieser Zeile.
    const ids = selected.has(rowID) || (byKey && selected.size) ? [...selected] : [rowID];
    if (tool === "duplicate") { if (appRows) return; withRowContents(store, ids, () => dbops.duplicateRows(store, ids)); return; }
    // Nach dem Löschen steht die aktive Zelle auf der nächsten Zeile (sonst auf der vorigen).
    if (active && ids.includes(active.rowID)) {
      const deleting = new Set(ids);
      const order = visibleOrder.filter((id) => !deleting.has(id) || id === active.rowID);
      const k = order.indexOf(active.rowID);
      const next = order[k + 1] ?? order[k - 1];
      setActive(next && next !== active.rowID ? { rowID: next, col: active.col } : null);
    }
    deleteRows(store, ids);
    setSelected(new Set());
    setNote(null);
    setDeleted(justDeleted(store, ids.length));
  };
  const onTool = useCallback((row: Block, tool: RowTool) => rowAction.current(row.id, tool), []);
  const onToggle = useCallback((row: Block, p: PropertySchema) => {
    const c = valueCase(row.values?.[p.id]);
    setValue(store, row.id, p.id, pv("checkbox", !(c?.[0] === "checkbox" && c[1] === true)));
  }, [store]);

  // Eine neue, unberührte Aufgabe geht mit, sobald man ihre Zeile verlässt (logic/draftRow.ts).
  const activeRow = active?.rowID;
  useEffect(() => (activeRow ? () => { dropDraft(store, activeRow); } : undefined), [activeRow, store]);

  const clearSearch = useContext(ClearSearch);
  const uncovered = useRef<string | null>(null);
  // Neue Zeile: hinscrollen und den Titel bearbeiten, sobald sie gerendert ist.
  useEffect(() => {
    if (!pendingEdit) return;
    const i = rowIndex({ rowID: pendingEdit });
    if (i < 0) {
      // Die neue Zeile gibt es, sie steht nur nicht da: Gruppe eingeklappt, hinter „Load more“ oder nicht in der Suche.
      const groups = result.groups?.filter((g) => g.rows.some((r) => r.id === pendingEdit)) ?? [];
      const there = groups.length > 0 || result.rows.some((r) => r.id === pendingEdit);
      // Je Stelle die Gruppe und, falls geteilt, ihre Untergruppe: Ist überall etwas zu, geht die erste Stelle auf.
      const spots = groups.flatMap((g) => subs?.get(g.id)?.filter((s) => s.rows.some((r) => r.id === pendingEdit)).map((s) => [g.id, s.id]) ?? [[g.id]]);
      if (spots.length && spots.every((ids) => ids.some((id) => collapsed.has(id)))) { setCollapsed((s) => new Set([...s].filter((id) => !spots[0]!.includes(id)))); return; }
      const at = there && inline ? all.filter((it) => it.kind === "row").findIndex((it) => it.kind === "row" && it.row.id === pendingEdit) : -1;
      if (at >= limit) { setLimit(at + 1); return; }
      if (!there && search && clearSearch && uncovered.current !== pendingEdit) { uncovered.current = pendingEdit; clearSearch(); return; }
      typeAhead.current = null;
      opening.current = null;
      setPendingEdit(null);
      return;
    }
    virtualizer.scrollToIndex(i, { align: "auto" });
    const id = requestAnimationFrame(() => {
      const titleCol = props.findIndex((p) => p.type === "title");
      setActive({ rowID: pendingEdit, col: Math.max(0, titleCol) });
      // Getipptes nur in einen leeren Namen übernehmen; der Name aus einer Vorlage bleibt.
      const blank = !plainText(store.blocks.get(pendingEdit)?.text);
      beginEdit(pendingEdit, Math.max(0, titleCol), blank && typeAhead.current !== null ? typeAhead.current : undefined);
      setPendingEdit(null);
    });
    return () => cancelAnimationFrame(id);
  }, [pendingEdit, rowIndex, virtualizer, props, beginEdit, store, result, subs, collapsed, inline, all, limit, search, clearSearch]);

  useLayoutEffect(() => {
    if (!requestEdit) return;
    const { rowID } = requestEdit;
    setRange(null);
    // A visible task title can accept native keystrokes immediately. Only wait for
    // the virtualizer when the new cell actually needs to scroll into the DOM.
    const col = props.findIndex(p => p.type === "title");
    if (col >= 0 && isTaskTracker(store.blocks.get(db.blockID)) && cellEl(rowID, col)) {
      setPendingEdit(null);
      setActive({ rowID, col });
      beginEdit(rowID, col);
    } else { typeAhead.current = ""; opening.current = rowID; setPendingEdit(rowID); }
  }, [requestEdit]);

  const newRow = (groupID: string | null, under?: string) => {
    const id = addRow(groupID, undefined, under && nested ? { [nested]: pv("relation", [under]) } : undefined);
    if (!id) return;
    if (under) fold(subKey(under), false);
    noteDraft(store, db, id);
    // Bis der Editor offen ist, vergehen ein paar Bilder. Der Fokus lag so lange auf „New“: wer gleich lostippte,
    // verlor den ersten Buchstaben. Die Tabelle nimmt ihn und sammelt (BSD-536).
    typeAhead.current = "";
    opening.current = id;
    setRange(null);
    focusByPointer.current = true;
    gridRef.current?.focus({ preventScroll: true });
    focusByPointer.current = false;
    setPendingEdit(id);
  };

  /** `data-rest` (TaskTracker): der Bereich hat die Tabelle beim Öffnen selbst fokussiert. Bis zur ersten Taste oder zum ersten Klick bleibt sie ruhig. */
  const wake = (e: { currentTarget: HTMLElement }) => e.currentTarget.removeAttribute("data-rest");

  /** BSD-238: erste Zelle, wenn das Raster per Tastatur den Fokus bekommt und noch keine Zelle aktiv ist. */
  const firstCell = (): Active | null => {
    const n = nextRowIndex(items, -1, 1);
    const it = n >= 0 ? items[n] : undefined;
    return it?.kind === "row" ? { rowID: it.row.id, col: 0, group: it.groupID } : null;
  };

  /** Zeilen-IDs in Anzeigereihenfolge (ohne Gruppenköpfe und „+ New“) – Grundlage für Bereiche. */
  const { visibleOrder, visibleGroups } = useMemo(() => {
    const visibleOrder: string[] = [], visibleGroups: (string | null)[] = [];
    for (const it of items) if (it.kind === "row") { visibleOrder.push(it.row.id); visibleGroups.push(it.groupID); }
    return { visibleOrder, visibleGroups };
  }, [getItemKey]);

  /** Nächste Zelle für Tab/⇧Tab: am Rand weiter in die nächste/vorige Zeile; `null` am Ende des Rasters. */
  const tabFrom = (cell: Active, dir: 1 | -1): { cell: Active; index: number } | null => {
    const col = cell.col + dir;
    const i = rowIndex(cell);
    if (col >= 0 && col < props.length) return { cell: { ...cell, col }, index: i };
    const n = nextRowIndex(items, i, dir);
    const it = n >= 0 ? items[n] : undefined;
    return it?.kind === "row" ? { cell: { rowID: it.row.id, col: dir > 0 ? 0 : props.length - 1, group: it.groupID }, index: n } : null;
  };

  const goTo = (cell: Active, extend: boolean) => {
    const idx = rowIndex(cell);
    if (idx >= 0) virtualizer.scrollToIndex(idx, { align: "auto" });
    revealCol(cell.col);
    if (extend && active) setRange((r) => ({ anchor: r?.anchor ?? active, head: cell }));
    else { setRange(null); setActive(cell); }
  };

  /** Zellen im Bereich leeren (ein Undo-Schritt); Spalten ohne Eingabe (Formel, Rollup …) bleiben. */
  const clearRange = (r: CellRange) => {
    // über `clip` lesen: wird auch aus dem Ausschneiden-Handler (einmal gebunden) aufgerufen
    const { visibleOrder: order, visibleGroups: groups, props: ps, locked: ro } = clip.current;
    const rect = rangeRect(r, order, groups);
    if (!rect || ro) return;
    const edits = [];
    for (let i = rect.r0; i <= rect.r1; i++) for (let j = rect.c0; j <= rect.c1; j++) {
      const p = ps[j];
      if (p && pasteable(p) && !isAppProperty(store, db, p.id)) edits.push({ rowID: order[i]!, propertyID: p.id, value: p.type === "checkbox" ? pv("checkbox", false) : null });
    }
    setValues(store, edits, "Clear cells");
  };

  const finishEntry = (returnFocus: boolean) => {
    setEntering(false);
    const id = lastAdded.current;
    lastAdded.current = undefined;
    if (!returnFocus) return;
    const last = (id && result.rows.find((row) => row.id === id)) || result.rows.at(-1);
    gridRef.current?.focus({ preventScroll: true });
    if (last) goTo({ rowID: last.id, col: 0 }, false);
    else gridRef.current?.querySelector<HTMLButtonElement>(".dbui-th-btn")?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // Nach einem Klick liegt der Fokus auf dem Kästchen der Zeile: Löschen und Duplizieren gelten auch von dort der Auswahl.
    if (selected.size && !locked && (e.target as HTMLElement).matches(".dbui-row-check") && !e.altKey && !e.shiftKey
      && (["Delete", "Backspace"].includes(e.key) || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "d"))) {
      e.preventDefault();
      if (!e.repeat) rowAction.current("", e.key.toLowerCase() === "d" ? "duplicate" : "delete", true);
      // Das Kästchen geht mit seiner Zeile: weiter in der Tabelle, ohne dass eine Zelle aktiv wird.
      focusByPointer.current = true;
      e.currentTarget.focus({ preventScroll: true });
      focusByPointer.current = false;
      return;
    }
    if (e.target !== e.currentTarget) return;
    if (startEntry && e.key === "Enter" && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      setEntering(true);
      return;
    }
    // BSD-536: Der Editor öffnet gerade – Zeichen, die noch an der Tabelle selbst ankommen, gehören ins Feld.
    if (typeAhead.current !== null && e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      if (!typeAhead.current.endsWith("\n")) typeAhead.current += e.key;
      return;
    }
    // Enter vor dem Öffnen: der Name der neuen Zeile ist fertig. Sonst ginge das Enter verloren, und das Feld bliebe offen.
    const fresh = opening.current;
    if (fresh && typeAhead.current && e.key === "Enter" && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      const titleCol = Math.max(0, props.findIndex((p) => p.type === "title"));
      if (!plainText(store.blocks.get(fresh)?.text)) store.setText(fresh, typeAhead.current);
      typeAhead.current = null;
      opening.current = null;
      setActive({ rowID: fresh, col: titleCol });
      setRange(null);
      setPendingEdit(null);
      return;
    }
    // Bis das bestellte Feld offen ist, steht die aktive Zelle noch auf der alten Zeile: Keine Taste darf sie treffen
    // (⌫ nach einem Tippfehler leerte sie). ⌫ nimmt das letzte gesammelte Zeichen zurück.
    if ((e.key === "Backspace" || e.key === "Delete") && (fresh || coming.current || editing)) {
      e.preventDefault();
      if (e.key === "Backspace" && typeAhead.current && !typeAhead.current.endsWith("\n")) typeAhead.current = e.metaKey || e.ctrlKey ? "" : [...typeAhead.current].slice(0, -1).join("");
      return;
    }
    if (fresh) {
      if (e.key === "Escape") {
        typeAhead.current = null;
        opening.current = null;
        setActive({ rowID: fresh, col: Math.max(0, props.findIndex((p) => p.type === "title")) });
        setPendingEdit(null);
      } else if ((e.metaKey || e.ctrlKey) && !["a", "d", "e"].includes(e.key.toLowerCase())) return;
      e.preventDefault();
      return;
    }
    // Das Feld ist schon da, hat den Fokus aber noch nicht, oder es ist bestellt und noch nicht gezeichnet: Das Enter
    // wartet mit dem Getippten auf es. Sonst ginge es verloren, und der Name bliebe im offenen Feld liegen.
    if ((editing || coming.current) && typeAhead.current && e.key === "Enter" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      if (!typeAhead.current.endsWith("\n")) typeAhead.current += "\n";
      return;
    }
    if (editing) return;
    if (!locked && e.altKey && !e.shiftKey && !e.metaKey && !e.ctrlKey && e.code === "KeyC") {
      e.preventDefault();
      const anchor = cellEl(active?.rowID ?? "", active?.col ?? 0, active?.group);
      setAddProp(anchor ?? e.currentTarget.querySelector<HTMLElement>(".dbui-th") ?? e.currentTarget);
      return;
    }
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "a" && !locked) {
      // ⌘A: alle Zeilen wählen (wie Notion), für Sammelaktionen; auch ohne aktive Zelle
      e.preventDefault();
      // Ein Feld geht gerade auf: Gemeint ist sein Text.
      if (coming.current) return;
      setSelected(new Set(rowOrder));
      return;
    }
    if (selected.size && e.key.toLowerCase() === "e" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && !locked && checkable(store, db)) {
      e.preventDefault();
      if (!e.repeat) markDone([...selected]);
      return;
    }
    // ⌘D und ⌘⌫ gelten der Auswahl auch ohne aktive Zelle (Esc, dann ⌘A).
    if (selected.size && !locked && (!active || rowIndex(active) < 0) && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && (e.key === "Backspace" || e.key.toLowerCase() === "d")) {
      e.preventDefault();
      if (!e.repeat) rowAction.current("", e.key === "Backspace" ? "delete" : "duplicate", true);
      return;
    }
    // Eine Zeile, die der Filter oder eine zugeklappte Gruppe verbirgt, trifft keine Taste: ⌘⌫ löschte sie sonst ungesehen.
    if (!active || rowIndex(active) < 0) {
      if (["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(e.key)) {
        e.preventDefault();
        setActive(firstCell());
      }
      return;
    }
    const mod = e.metaKey || e.ctrlKey;
    // Bei ⇧ bewegt sich das freie Ende des Bereichs, sonst die aktive Zelle.
    const from = e.shiftKey && range ? range.head : active;
    const fi = rowIndex(from);
    const firstRow = nextRowIndex(items, -1, 1), lastRow = nextRowIndex(items, items.length, -1);
    const rowAt = (idx: number) => { const it = items[idx]; return it?.kind === "row" ? { rowID: it.row.id, group: it.groupID } : undefined; };
    const vertical = (target: number) => { const at = target >= 0 ? rowAt(target) : undefined; if (at) goTo({ ...at, col: from.col }, e.shiftKey); };
    // ⌥→ zeigt die Unterzeilen, ⌥← verbirgt sie und geht von einer Zeile ohne sichtbare Unterzeilen zu ihrer Oberzeile.
    if (nested && e.altKey && !mod && !e.shiftKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      e.preventDefault();
      const at = rowIndex(active), it = items[at];
      if (it?.kind !== "row") return;
      const closed = collapsed.has(subKey(it.row.id)), open = !!it.kids && !closed;
      if (e.key === "ArrowRight") { if (it.kids && closed) onFold(it.row.id); return; }
      if (open) { onFold(it.row.id); return; }
      for (let i = at - 1; it.depth && i >= 0; i--) {
        const above = items[i]!;
        if (above.kind === "row" && above.depth === it.depth - 1) { goTo({ rowID: above.row.id, col: active.col, group: above.groupID }, false); return; }
      }
      return;
    }
    switch (e.key) {
      case "ArrowDown": e.preventDefault(); vertical(mod ? lastRow : nextRowIndex(items, fi, 1)); break;
      case "ArrowUp": e.preventDefault(); vertical(mod ? firstRow : nextRowIndex(items, fi, -1)); break;
      case "ArrowRight": e.preventDefault(); goTo({ ...from, col: mod ? props.length - 1 : Math.min(props.length - 1, from.col + 1) }, e.shiftKey); break;
      case "ArrowLeft": e.preventDefault(); goTo({ ...from, col: mod ? 0 : Math.max(0, from.col - 1) }, e.shiftKey); break;
      case "Home": e.preventDefault(); if (mod) vertical(firstRow); else goTo({ ...from, col: 0 }, e.shiftKey); break;
      case "End": e.preventDefault(); if (mod) vertical(lastRow); else goTo({ ...from, col: props.length - 1 }, e.shiftKey); break;
      case "PageDown": case "PageUp": {
        e.preventDefault();
        const dir = e.key === "PageDown" ? 1 : -1;
        let n = fi;
        for (let k = 0; k < 10; k++) { const m = nextRowIndex(items, n, dir); if (m < 0) break; n = m; }
        vertical(n);
        break;
      }
      // F2 öffnet das Feld wie Enter (Tabellenkalkulation); in Tasks der Weg zum Namen, weil Enter dort die Aufgabe öffnet.
      case "Enter": case "F2": e.preventDefault(); setRange(null); beginEdit(active.rowID, active.col, undefined, active.group); break;
      // BSD-238: Tab/⇧Tab wandern durch die Zellen (am Rand weiter in die nächste Zeile, am Ende raus aus dem Raster).
      case "Tab": {
        if (mod || e.altKey) break;
        const next = tabFrom(active, e.shiftKey ? -1 : 1);
        if (next) { e.preventDefault(); goTo(next.cell, false); } else { setRange(null); setActive(null); }
        break;
      }
      // Leertaste öffnet die Zeile (Peek bzw. Seite), wie in Notion.
      case " ":
        if (mod || e.altKey) break;
        e.preventDefault();
        if (e.shiftKey && !locked) {
          const ids = rect ? visibleOrder.slice(rect.r0, rect.r1 + 1) : [active.rowID];
          setSelected(prev => {
            const next = new Set(prev);
            const remove = ids.every(id => prev.has(id));
            for (const id of ids) { if (remove) next.delete(id); else next.add(id); }
            return next;
          });
          selectAnchor.current = { id: active.rowID, group: active.group ?? null };
        } else if (!e.shiftKey) onOpenPage?.(active.rowID);
        break;
      case "Escape": if (isMulti(range)) setRange(null); else if (!selected.size) setActive(null); break;
      // BSD-238: ⇧F10 / Menütaste öffnet das Zeilenmenü der aktiven Zeile.
      case "F10": case "ContextMenu": {
        if (e.key === "F10" && !e.shiftKey) break;
        const handle = gridRef.current?.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(active.rowID)}"] .dbui-row-handle`);
        if (handle) { e.preventDefault(); handle.click(); }
        break;
      }
      case "Backspace": case "Delete": {
        e.preventDefault();
        // ⌘⌫: die Zeile (bzw. die gewählten Zeilen) löschen, mit „Undo“ in der Leiste darüber.
        // Gehalten nur einmal: Danach ist die Auswahl leer, und die nächste Wiederholung träfe die Zeile daneben.
        if (e.repeat) break;
        // Mit gewählten Zeilen gilt auch die Taste allein der Auswahl: sonst verlor nur die aktive Zelle still ihren Wert.
        if (!locked && (mod || (selected.size && !isMulti(range)))) { rowAction.current(active.rowID, "delete", true); break; }
        if (isMulti(range)) { clearRange(range); break; }
        const p = props[active.col];
        if (p && !locked && canEdit(store, db, p)) setValue(store, active.rowID, p.id, null);
        break;
      }
      default: {
        if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "d" && !locked) {
          e.preventDefault();
          // Ein Rechteck füllt spaltenweise aus der ersten sichtbaren Zeile.
          // Rohe Werte erhalten Format, Optionen und Uhrzeit. Kein TSV-Rundweg.
          if (rect) {
            const source = store.blocks.get(visibleOrder[rect.r0]!);
            if (!source || rect.r0 === rect.r1) break;
            const edits = [];
            for (let c = rect.c0; c <= rect.c1; c++) {
              const p = props[c];
              if (!p || !pasteable(p) || isAppProperty(store, db, p.id)) continue;
              const value = p.type === "title" ? pv("text", source.text ?? "") : source.values?.[p.id] ?? null;
              for (let i = rect.r0 + 1; i <= rect.r1; i++) {
                edits.push({ rowID: visibleOrder[i]!, propertyID: p.id, value });
              }
            }
            setValues(store, edits, "Fill down");
            break;
          }
          // Ohne Zellbereich bleibt ⌘D wie bisher „Zeile duplizieren“.
          if (!e.repeat) rowAction.current(active.rowID, "duplicate", true);
          break;
        }
        const p = props[active.col];
        // Ohne `typeToEdit` (Tasks) schreibt ein Zeichen nur in einen noch leeren Namen: dort kann nichts überschrieben
        // werden, und nach „New“ getippter Text kommt an, auch wenn das Feld noch nicht offen war (WebKit).
        const cur = items[rowIndex(active)];
        const blankTitle = p?.type === "title" && cur?.kind === "row" && !plainText(cur.row.text).trim();
        if ((typeToEdit || blankTitle) && e.key.length === 1 && !mod && !e.altKey && p && ["title", "text", "number", "url", "email", "phone", "place"].includes(p.type)) {
          e.preventDefault();
          setRange(null);
          beginEdit(active.rowID, active.col, e.key, active.group);
        }
      }
    }
  };

  // ⌘C/⌘X/⌘V auf dem Raster: Kopieren/Einfügen von Zellen als TSV (verträgt sich mit Excel, Numbers, Sheets, Notion).
  // Das Raster hat keine Textauswahl – das Ereignis geht an body, also auf dem Dokument hören und den Fokus prüfen.
  const clip = useRef({ active, range, visibleOrder, visibleGroups, props, locked });
  clip.current = { active, range, visibleOrder, visibleGroups, props, locked };
  useEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    const doc = grid.ownerDocument;
    const rectNow = () => {
      const { active: a, range: r, visibleOrder: order, visibleGroups: groups } = clip.current;
      if (r && isMulti(r)) return rangeRect(r, order, groups);
      if (!a) return undefined;
      const k = cellRow(a, order, groups);
      return k < 0 ? undefined : { r0: k, r1: k, c0: a.col, c1: a.col };
    };
    /** Ein Feld öffnet gerade: Kopieren, Ausschneiden und Einfügen dürfen nicht mehr die alte Zelle treffen. */
    const busy = () => !!opening.current || coming.current || !!editingNow.current;
    const copy = (e: ClipboardEvent, cut: boolean) => {
      if (doc.activeElement !== grid || !e.clipboardData || busy()) return;
      const rect = rectNow();
      if (!rect) return;
      const { visibleOrder: order, visibleGroups: groups, props: ps } = clip.current;
      const table: string[][] = [];
      for (let r = rect.r0; r <= rect.r1; r++) {
        const row = store.blocks.get(order[r]!);
        if (!row) continue;
        const line: string[] = [];
        for (let c = rect.c0; c <= rect.c1; c++) { const p = ps[c]; line.push(p ? cellString(store, engine, db, row, p) : ""); }
        table.push(line);
      }
      e.preventDefault();
      e.clipboardData.setData("text/plain", encodeTSV(table));
      if (cut && !clip.current.locked) {
        const a = { rowID: order[rect.r0]!, col: rect.c0, group: groups[rect.r0] }, b = { rowID: order[rect.r1]!, col: rect.c1, group: groups[rect.r1] };
        clearRange({ anchor: a, head: b });
      }
    };
    const onCopy = (e: ClipboardEvent) => copy(e, false);
    const onCut = (e: ClipboardEvent) => copy(e, true);
    const onPaste = (e: ClipboardEvent) => {
      if (doc.activeElement !== grid || clip.current.locked) return;
      const text = e.clipboardData?.getData("text/plain");
      if (busy()) {
        e.preventDefault();
        const typed = typeAhead.current;
        if (text && typed !== null && !typed.endsWith("\n")) typeAhead.current = typed + text.trim().replace(/\s*[\r\n]+\s*/g, " ");
        return;
      }
      const rect = rectNow();
      if (!text || !rect) return;
      e.preventDefault();
      const grid_ = decodeTSV(text);
      const kept: string[] = [];
      const changes = planPaste(grid_, rect, clip.current.visibleOrder, clip.current.props, (p, raw) => { if (raw.trim() && pasteable(p)) kept.push(p.name); }).filter((e) => !isAppProperty(store, db, e.propertyID));
      setValues(store, changes, "Paste");
      // Was nicht passt, ändert nichts. Das steht dann auch da: Sonst sähe es aus, als wäre alles angekommen.
      if (kept.length) setNote({ text: `${kept.length === 1 ? "1 cell" : `${kept.length} cells`} kept ${kept.length === 1 ? "its value" : "their values"}: the text doesn’t fit ${new Set(kept).size === 1 ? `“${kept[0]}”` : "these columns"}`, ...(changes.length ? { label: "Undo", run: undoThis(store) } : { label: "Dismiss", run: () => undefined }) });
      // Eingefügten Bereich markieren (wie Tabellenprogramme)
      const single = grid_.length === 1 && grid_[0]!.length === 1;
      if (!single) {
        const order = clip.current.visibleOrder, groups = clip.current.visibleGroups, ps = clip.current.props;
        const r1 = Math.min(order.length - 1, rect.r0 + grid_.length - 1);
        const c1 = Math.min(ps.length - 1, rect.c0 + Math.max(...grid_.map((r) => r.length)) - 1);
        if (r1 > rect.r0 || c1 > rect.c0) setRange({ anchor: { rowID: order[rect.r0]!, col: rect.c0, group: groups[rect.r0] }, head: { rowID: order[r1]!, col: c1, group: groups[r1] } });
      }
    };
    doc.addEventListener("copy", onCopy);
    doc.addEventListener("cut", onCut);
    doc.addEventListener("paste", onPaste);
    return () => { doc.removeEventListener("copy", onCopy); doc.removeEventListener("cut", onCut); doc.removeEventListener("paste", onPaste); };
  // clearRange liest nur Store/Props über `clip`; neu binden, wenn sich Datenbank oder Store ändern
  }, [store, engine, db]);

  // Mit der Maus über Zellen ziehen wählt einen Bereich; ⇧-Klick erweitert vom aktiven Feld aus.
  const cellAt = (x: number, y: number): Active | null => {
    const el = gridRef.current?.ownerDocument.elementFromPoint(x, y)?.closest<HTMLElement>("[data-cell]");
    if (!el || !gridRef.current?.contains(el)) return null;
    const v = el.dataset.cell!, k = v.lastIndexOf(":");
    return { rowID: v.slice(0, k), col: Number(v.slice(k + 1)), group: groupOfEl(el) };
  };
  const onGridPointerDown = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || editing) return;
    const t = e.target as HTMLElement;
    if (t.closest("input, textarea, select, button, a, [contenteditable]")) return;
    const start = cellAt(e.clientX, e.clientY);
    if (!start) return;
    if (e.shiftKey && active) {
      e.preventDefault();
      suppressClick.current = true;
      setRange({ anchor: active, head: start });
      return;
    }
    const doc = e.currentTarget.ownerDocument;
    const scroller = scrollRef.current;
    let moved = false;
    let last = { x: e.clientX, y: e.clientY };
    let frame = 0;
    const update = () => {
      frame = 0;
      const c = cellAt(last.x, last.y);
      if (c && (moved || c.rowID !== start.rowID || c.col !== start.col || c.group !== start.group)) {
        if (!moved) { moved = true; setActive(start); }
        setRange((r) => (r && r.head.rowID === c.rowID && r.head.col === c.col && r.head.group === c.group && r.anchor === start ? r : { anchor: start, head: c }));
      }
      // Am Rand des eigenen Scrollbereichs weiterrollen
      if (moved && scroller) {
        const b = scroller.getBoundingClientRect(), edge = 40;
        const dx = last.x > b.right - edge ? 12 : last.x < b.left + edge ? -12 : 0;
        const dy = last.y > b.bottom - edge && scroller.scrollHeight > scroller.clientHeight ? 12 : last.y < b.top + edge + rowHeight && scroller.scrollTop > 0 ? -12 : 0;
        if (dx || dy) { scroller.scrollBy(dx, dy); frame = requestAnimationFrame(update); }
      }
    };
    const onMove = (ev: PointerEvent) => { last = { x: ev.clientX, y: ev.clientY }; if (!frame) frame = requestAnimationFrame(update); };
    const onUp = (ev: PointerEvent) => {
      doc.removeEventListener("pointermove", onMove);
      doc.removeEventListener("pointerup", onUp);
      doc.removeEventListener("pointercancel", onUp);
      if (frame) cancelAnimationFrame(frame);
      // letzte Position sicher auswerten (schnelle Bewegung, rAF noch nicht gelaufen)
      last = { x: ev.clientX, y: ev.clientY };
      update();
      if (frame) cancelAnimationFrame(frame);
      if (moved) {
        // Der folgende Klick (falls er auf einer Zelle landet) öffnet keinen Editor.
        suppressClick.current = true;
        setTimeout(() => { suppressClick.current = false; }, 0);
      }
    };
    doc.addEventListener("pointermove", onMove);
    doc.addEventListener("pointerup", onUp);
    doc.addEventListener("pointercancel", onUp);
  };

  const resize = useCallback((id: string) => (w: number, done: boolean) => {
    // Füllt die Tabelle noch die Breite, hält das erste Ziehen alle gezeigten Breiten fest – sonst sprängen die anderen
    // Spalten auf ihre Standardbreite zurück.
    if (locked) { setLiveWidths({}); return; }
    if (done) {
      if (stored) setColumnWidth(store, view.id, id, Math.round(w));
      else setColumnWidths(store, view.id, { ...Object.fromEntries(Object.entries(shown.current).map(([k, v]) => [k, Math.round(v)])), [id]: Math.round(w) });
      setLiveWidths({});
    } else setLiveWidths((m) => ({ ...(stored ? m : shown.current), ...m, [id]: w }));
  }, [store, view.id, stored, locked]);

  // In der Reihenfolge, in der die Zeilen dastehen: gruppiert also Gruppe für Gruppe. Sonst wählte ⇧-Klick andere Zeilen
  // als die dazwischen.
  // Eingeklapptes fehlt; was nur hinter „Load more“ steht, zählt mit.
  const rowOrder = useMemo(() => [...new Set(all.flatMap((it) => (it.kind === "row" ? it.row.id : [])))], [all]);
  // Gelöschte, herausgefilterte und eingeklappte Zeilen fallen aus der Auswahl: Eine Aktion trifft nur, was dasteht.
  // Vor dem Zeichnen, damit die Leiste nie eine Anzahl nennt, die nicht mehr stimmt.
  useLayoutEffect(() => {
    if (!selected.size) return;
    const live = rowOrder.filter((id) => selected.has(id));
    if (live.length !== selected.size) setSelected(new Set(live));
  }, [rowOrder, selected]);
  const onSelect = useCallback((row: Block, shift: boolean, group: string | null) => {
    const from = selectAnchor.current, to = { id: row.id, group };
    // Gewählt wird, was zwischen den beiden Kästchen zu sehen ist: ohne zugeklappte Gruppen.
    const { visibleOrder: order, visibleGroups: groups } = clip.current;
    const between = shift && from && (from.id !== to.id || from.group !== to.group) ? spotsBetween(order.map((id, i) => ({ id, group: groups[i] ?? null })), from, to) : undefined;
    selectAnchor.current = to;
    setSelected((prev) => {
      const next = new Set(prev);
      if (between) for (const id of between) next.add(id);
      else if (!next.delete(row.id)) next.add(row.id);
      return next;
    });
  }, []);
  const allSelected = rowOrder.length > 0 && selected.size === rowOrder.length;

  const columnDrag = useColumnDrag({ store, view, locked: locked || touchOnly(), first: props[0]?.type === "title" ? props[0].id : undefined });

  const editingRow = editing ? store.blocks.get(editing.rowID) : undefined;
  const editingCol = editing ? props.findIndex((p) => p.id === editing.propID) : -1;
  const editingProp = props[editingCol];
  // Zeile oder Spalte ist weg (gelöscht, ausgeblendet): das Feld ist zu, die Tabelle nimmt wieder Tasten an.
  const editingGone = !!editing && !(editingRow && editingProp);
  useEffect(() => { if (editingGone) setEditing(null); }, [editingGone]);
  const menuRow = menu ? store.blocks.get(menu.row.id) : undefined;
  const stageRow = stage ? store.blocks.get(stage.row.id) : undefined;
  // Baumraster: Köpfe der Gruppen sind Ebene 1, Untergruppen 2, ihre Zeilen beginnen darunter.
  const tree = nested !== undefined || subs !== undefined;
  const topLevel = (groupID: string | null) => (groupID === null ? 1 : subs && cellOf(groupID) ? 3 : 2);
  const vItems = virtualizer.getVirtualItems();
  const rect = isMulti(range) ? rangeRect(range, visibleOrder, visibleGroups) : undefined;
  const activeItem = active ? rowIndex(active) : -1;
  const rangeOf = (rowID: string, group: string | null) => {
    if (!rect) return "";
    const k = cellRow({ rowID, col: 0, group }, visibleOrder, visibleGroups);
    return k >= rect.r0 && k <= rect.r1 ? `${rect.c0}:${rect.c1}` : "";
  };

  // Beim ersten Häkchen nimmt die Leiste dem Raster etwas Höhe. Die betroffene Zeile bleibt
  // vor dem Fuß sichtbar, ohne die horizontale Position oder ein eingebettetes Dokument zu bewegen.
  const selecting = selected.size > 0;
  useLayoutEffect(() => {
    const spot = selectAnchor.current, scroll = scrollRef.current;
    if (!selecting || !spot || inline || !scroll) return;
    const cell = cellEl(spot.id, 0, spot.group);
    if (!cell) return;
    const below = cell.getBoundingClientRect().bottom - scroll.getBoundingClientRect().bottom + rowHeight;
    if (below > 0) scroll.scrollTop += below;
  }, [selecting]);

  const clearSelection = () => {
    setSelected(new Set());
    gridRef.current?.focus({ preventScroll: true });
  };
  return (
    <div className="dbui-table-wrap" onKeyDown={(e) => { if (e.key === "Escape" && selected.size && !editing) clearSelection(); }}>
      {selected.size > 0 ? <SelectionBar ids={[...selected]} onClear={clearSelection} onDeleted={setDeleted} onDone={markDone} /> : note ? <GestureNote note={note} onDone={() => setNote(null)} /> : deleted ? <DeletedBar deleted={deleted} onDone={() => setDeleted(null)} /> : null}
      <div className="dbui-scroll" ref={scrollRef} data-testid="table-scroll" data-more-right={inline && edges.right ? "" : undefined} data-freeze={freeze ? "" : undefined}>
      <BasedTableGrid className="dbui-table" tree={tree} aria-label={view.name} aria-rowcount={result.rows.length + 1} aria-colcount={props.length}
        aria-activedescendant={active && !editing ? activeCellID(active.rowID, active.col) : undefined}
        data-glide={glide} data-editing={editing ? "" : undefined} data-row-entry-start={startEntry ? "" : undefined}
        tabIndex={0} ref={gridRef} onKeyDownCapture={wake} onPointerDownCapture={wake} onKeyDown={onKeyDown} onPointerDown={onGridPointerDown} onPointerMove={onHotMove} onPointerOver={onHotMove} onClickCapture={onHotMove} onPointerLeave={(e) => { if (e.pointerType !== "touch") setHot(null); }} data-range={rect ? "" : undefined} onFocus={(e) => {
          if (e.target !== e.currentTarget || focusByPointer.current || editing || appending) return;
          setActive((a) => a ?? firstCell());
        }}
        data-jump-ready={!active && !editing && !appending && !selected.size ? "" : undefined}
        onMouseDown={(e) => {
          // BSD-372: Nativer Fokus beim Drücken würde die (sehr hohe) Tabelle „in Sicht“ rollen – WebKit verschiebt
          // dabei den Inhalt zwischen mousedown und click, der Klick traf die Zeile darüber. Fokus ohne Rollen.
          const t = e.target as HTMLElement;
          if (e.button !== 0 || t.closest("input, textarea, select, button, a, [contenteditable]")) return;
          e.preventDefault();
          // Drücken auf die Zelle, die gerade bearbeitet wird (zweiter Klick eines Doppelklicks): Fokus bleibt im Editor.
          if (editing && editing.anchor instanceof HTMLElement && editing.anchor.contains(t)) return;
          if (document.activeElement !== e.currentTarget) { focusByPointer.current = true; e.currentTarget.focus({ preventScroll: true }); focusByPointer.current = false; }
        }} style={{ width: total, height: virtualizer.getTotalSize() + (inline ? 0 : rowHeight) }}>
        <div className="dbui-thead" role="row" style={{ width: total }} {...columnDrag.container}>
          <div className="dbui-gutter" role="columnheader">
            {!locked && rowOrder.length > 0 && (
              <input type="checkbox" className={"dbui-row-check" + (selected.size ? " shown" : "")} tabIndex={-1} aria-label="Select all"
                checked={allSelected} ref={(el) => { if (el) el.indeterminate = selected.size > 0 && !allSelected; }}
                onChange={() => setSelected(allSelected ? new Set() : new Set(rowOrder))} />
            )}
          </div>
          {props.map((p, i) => <HeaderCell key={p.id} p={p} width={widths[i]!} view={view} onResize={resize(p.id)} drag={columnDrag} />)}
          {!locked && <div className="dbui-contents" role="columnheader"><button type="button" className="dbui-th-add" aria-label="Add property" data-tip={`Add property (${visibleKeys("Alt+C")})`} aria-keyshortcuts="Alt+C" onClick={(e) => setAddProp(e.currentTarget)}><Icon name="plus" size={14} /></button></div>}
        </div>
        {vItems.map((vi) => {
          const it = items[vi.index] as FlatItem;
          const style = { transform: `translateY(${vi.start}px)`, width: total };
          if (it.kind === "group") {
            return (
              <div key={vi.key} className="dbui-vrow group" style={style} data-index={vi.index} ref={wrap ? virtualizer.measureElement : undefined}>
                <GroupHeader level={tree ? (it.within ? 2 : 1) : undefined} group={it.group} prop={it.within ? subProp : gp} within={it.within} collapsed={it.collapsed} onToggle={() => setCollapsed((s) => { const n = new Set(s); if (n.has(it.group.id)) n.delete(it.group.id); else n.add(it.group.id); return n; })} onAdd={status && !locked && !appRows ? () => newRow(it.group.id) : undefined} />
              </div>
            );
          }
          if (it.kind === "new") {
            return (
              <div key={vi.key} className="dbui-vrow new" role="row" aria-level={tree ? topLevel(it.groupID) : undefined} style={style} data-index={vi.index}>
                {appending ? (
                  <div className="dbui-entry" role="gridcell" style={{ width: Math.min(total, room || total) }}>
                    <BasedRowEntry inputRef={entry} onAdd={(title) => { lastAdded.current = addRow(null, { title }); }} onFinish={finishEntry} />
                  </div>
                ) : <div className="dbui-contents" role="gridcell">
                  <button type="button" className="dbui-new-row" onClick={() => newRow(it.groupID)}><Icon name="plus" size={14} />New</button>
                </div>}
              </div>
            );
          }
          if (it.kind !== "row") return null;
          return (
            <BasedTableRow key={vi.key} className={"dbui-vrow" + (wrap ? " wrap" : "") + (selected.has(it.row.id) ? " selected" : "")} selected={selected.has(it.row.id) || undefined} style={style} data-index={vi.index} data-row-id={it.row.id} data-group-id={it.groupID ?? undefined} data-depth={it.depth} data-active={activeItem === vi.index ? "" : undefined}
              // Rechtsklick auf die Zeile = Zeilenmenü wie in Liste, Board und Kalender (15.12.2026); im offenen
              // Zelleneditor bleibt das Menü für Text (Kopieren, Einsetzen).
              onContextMenu={(e) => { if ((e.target as Element).closest("input, textarea, [contenteditable='true']")) return; e.preventDefault(); setMenu({ row: it.row, anchor: { x: e.clientX, y: e.clientY }, group: it.groupID }); }}
              aria-level={tree ? topLevel(it.groupID) + (it.depth ?? 0) : undefined} aria-expanded={it.kids ? !collapsed.has(subKey(it.row.id)) : undefined}
              aria-rowindex={vi.index + 2} ref={wrap ? virtualizer.measureElement : undefined}>
              <TableRow row={it.row} from={from} to={to} lead={lead} props={props} widths={widths} activeCol={active && activeItem === vi.index ? active.col : -1} range={rangeOf(it.row.id, it.groupID)} agent={isAgentEdit(it.row)} wrap={wrap}
                onCell={onCell} onMenu={onMenu} onOpen={onOpenPage} onToggle={onToggle} onTool={locked || touchOnly() ? undefined : onTool} canDuplicate={!appRows} selected={selected.has(it.row.id)} onSelect={locked ? undefined : onSelect} status={status} onStatus={locked ? undefined : onStatus}
                depth={it.depth} kids={it.kids ?? 0} folded={!!it.kids && collapsed.has(subKey(it.row.id))} onFold={onFold} />
            </BasedTableRow>
          );
        })}
      </BasedTableGrid>
      {hidden > 0 && inline && (
        <button type="button" className="dbui-load-more" onClick={() => setLimit((l) => l + inline.pageSize)}>
          Load more <span className="dbui-count">{Math.min(hidden, inline.pageSize)} of {hidden}</span>
        </button>
      )}
      {/* Auf einer Seite sagt „+ New“ schon alles; der Text darunter schob nur den Scrollbalken ins Leere (22.12.2026). */}
      {result.rows.length === 0 && !(inline && !view.filter?.items.length && items.some((it) => it.kind === "new")) && <NoRows search={search} filtered={!!view.filter?.items.length} />}
      {/* BSD-444: Fuß liegt außerhalb des Grids – also keine Zeile, sondern eine benannte Gruppe.
          22.12.2026: ohne Zeilen gibt es nichts zu rechnen; der leere, unsichtbare Fuß öffnete trotzdem sein Menü. */}
      {(result.rows.length > 0 || props.some((p) => (view.calculations?.[p.id] ?? "none") !== "none")) && (
        <div className="dbui-tfoot" style={{ width: total }} role="group" aria-label="Calculations">
          <div className="dbui-gutter" />
          {props.map((p, i) => <CalcCell key={p.id} p={p} width={widths[i]!} view={view} rows={result.rows} />)}
        </div>
      )}
      {editing && editingRow && editingProp && (
        <CellEditor row={editingRow} prop={editingProp} anchor={editing.anchor} initialText={editing.initialText} typeAhead={typeAhead}
          onClose={() => { typeAhead.current = null; setEditing(null); gridRef.current?.focus({ preventScroll: true }); }}
          onTab={(dir) => {
            const next = tabFrom({ rowID: editing.rowID, col: editingCol, group: editing.group }, dir);
            if (next) goTo(next.cell, false);
          }}
          onCommitNext={() => {
            setRange(null);
            const n = nextRowIndex(items, rowIndex(editing), 1);
            const it = n >= 0 ? items[n] : undefined;
            if (it?.kind === "row") { setActive({ rowID: it.row.id, col: editingCol, group: it.groupID }); virtualizer.scrollToIndex(n, { align: "auto" }); }
            else if (canAppend && editingProp.type === "title") { setActive(null); setEntering(true); }
          }} />
      )}
      {stage && stageRow && status && <StatusMenu row={stageRow} prop={status} anchor={stage.anchor} onClose={() => { setStage(null); gridRef.current?.focus({ preventScroll: true }); }} />}
      {menu && menuRow && <RowMenu row={menuRow} anchor={menu.anchor} onClose={() => setMenu(null)} onAddSubItem={nested && !locked && !appRows ? () => newRow(menu.group, menuRow.id) : undefined} />}
      {addProp && <AddPropertyMenu view={view} anchor={addProp} onClose={() => { setAddProp(null); gridRef.current?.focus({ preventScroll: true }); }} />}
      </div>
    </div>
  );
}
