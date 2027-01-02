// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Einfache Tabelle, bedient wie in Notion: Text mit Formatierung in den Zellen (Schreiben: tableCells.ts), Griffe an Zeilen
// und Spalten (Klick: Menü, Ziehen: verschieben), Breiten ziehen, „+“ an den Rändern, Bereiche mit Maus und Tastatur wählen.
// Was über der Tabelle liegt, zeichnet `TableChrome` und misst dafür die Zellen; der Tabellenkörper zeichnet beim Überfahren
// nicht neu. Alle Änderungen sind Befehle aus dem Kern (table-edit.ts), dieselben wie für Agenten.
import { blockCommands as cmd, plainText, type Block, type RichText, type WorkspaceStore } from "@based/core";
import { MenuGlyph } from "@based/ui/native";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import type { PageEditorProps } from "../ui/props.js";
import type { DateMentionValue, FormatMark, MentionState } from "./BlockEditor.js";
import { inComposition, masked, typedAt, watchHand, type Caret, type EditorController } from "./controller.js";
import { caretOnEdgeLine, dateRunAt, followLink, linkIn, menuAnchor, offsetOf, setSelectionIn, textLength, typedLink, type AtomRenderer } from "./dom.js";
import { findMentions, mentionAnswer, mentionOf, mentionRows, mentionStep, type MentionItem } from "./mentions.js";
import { BLOCK_COLORS, keyHint, MenuRow } from "./menuRow.js";
import { startDrag } from "./pointer.js";
import { TableIcon } from "./icons.js";
import { cellAt, CellWriter, type CellCaret, type CellSpot } from "./tableCells.js";
import "./table.css";

type Rect = cmd.TableRect;
type Axis = "row" | "col";

/** Bausteine des Block-Editors, die auch in Zellen arbeiten. */
export interface CellTools {
  formatBar: (p: { x: number; y: number; caret: Caret; text?: RichText | undefined; onMark: (m: FormatMark) => void; onColor: (color: string | undefined) => void; onLink: () => void; onEquation: () => void }) => ReactNode;
  link: (p: { x: number; y: number; value: string; onDone: (v: string | undefined) => void }) => ReactNode;
  equation: (p: { x: number; y: number; initial: string; onDone: (v: string | undefined) => void }) => ReactNode;
  mentions: (p: { state: MentionState; onChoose: (r: MentionItem) => void; onRetry: () => void; onHover: (i: number) => void }) => ReactNode;
  date: (p: { state: { id: string; from: number; x: number; y: number }; text?: RichText | undefined; onChange: (v: DateMentionValue) => void; onClose: () => void }) => ReactNode;
}

/** Gewählte Zellen. Eine Zeile wird über ihren Record gemerkt: Kommt von anderswo eine davor dazu, bleibt es dieselbe. */
interface Corner { id: string | undefined; row: number; col: number }
interface Selection { kind: "cells" | "row" | "col"; from: Corner; to: Corner; cols: number }
type Popup =
  | { kind: "link"; at: CellSpot; x: number; y: number; value: string }
  | { kind: "equation"; at: CellSpot; x: number; y: number; value: string }
  | { kind: "date"; at: CellSpot; x: number; y: number };

const widthsOf = (b: Block, cols: number): number[] | undefined => {
  const w = b.props?.tableColumnWidths;
  return w?.length === cols && w.every((x) => typeof x === "number" && x > 0) ? w : undefined;
};
/** Zelle unter dem Zeiger, auch neben ihrem Text. */
const cellUnder = (target: EventTarget | Element | null) => cellAt((target as Element | null)?.closest?.("td, th")?.querySelector("[data-cell]") ?? null);
const span = (r: Rect, kind: Axis) => (kind === "row" ? { at: r.top, count: r.bottom - r.top + 1 } : { at: r.left, count: r.right - r.left + 1 });

/** Zeilen im Blockmenü einer Tabelle: was die ganze Tabelle betrifft. */
export function tableOptions(store: WorkspaceStore, id: string, root: HTMLElement | null | undefined): { label: string; icon: ReactNode; on?: boolean; run: () => void }[] {
  const b = store.blocks.get(id), m = cmd.tableModel(store, id);
  if (!b || !m) return [];
  const row = b.props?.tableHeaderRow === true, col = b.props?.tableHeaderColumn === true;
  const room = root?.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(id)}"] .bx2-table-scroll`)?.clientWidth ?? 0;
  return [
    { label: "Header row", icon: <TableIcon name="headerRow" />, on: row, run: () => cmd.setTableHeader(store, id, "row", !row) },
    { label: "Header column", icon: <TableIcon name="headerColumn" />, on: col, run: () => cmd.setTableHeader(store, id, "column", !col) },
    ...(room > 0 ? [{ label: "Fit to page width", icon: <MenuGlyph name="width" />, run: () => fitTable(store, id, room) }] : []),
    ...(widthsOf(b, m.cols) ? [{ label: "Reset column widths", icon: <TableIcon name="reset" />, run: () => cmd.setTableWidths(store, id, undefined) }] : []),
  ];
}
/** Alle Spalten gleich breit, zusammen so breit wie die Seite. */
function fitTable(store: WorkspaceStore, id: string, room: number) {
  const cols = cmd.tableModel(store, id)?.cols ?? 1, each = Math.floor((room - 1) / cols);
  cmd.setTableWidths(store, id, Array.from({ length: cols }, () => each));
}

// MARK: Zelle

/** Eine Zelle. Ihr DOM schreibt nur `paint`, damit die Schreibmarke stehen bleibt. */
const Cell = memo(function Cell({ text, row, col, editable, paint }: { text: RichText | undefined; row: number; col: number; editable: boolean; paint: CellWriter["paint"]; atoms: AtomRenderer }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => paint(ref.current!, text));
  return (
    <div ref={ref} className="bx2-cell" dir="auto" data-cell={`${row}:${col}`} {...(editable
      ? { contentEditable: true, suppressContentEditableWarning: true, role: "textbox", "aria-multiline": true, "aria-label": `Row ${row + 1}, column ${col + 1}`, writingsuggestions: "false" as const } : {})} />
  );
});

// MARK: Tabelle

export function TableBlock({ block: b, store, ctrl, props, editable, notify, atoms, tools }: {
  block: Block; store: WorkspaceStore; ctrl: EditorController; props: PageEditorProps; editable: boolean; notify: (message: string) => void; atoms: AtomRenderer; tools: CellTools;
}) {
  const m = cmd.tableModel(store, b.id) ?? { cols: 1, rows: [], header: false };
  const rows: { id?: string | undefined; cells: RichText[] }[] = m.rows.length ? m.rows : [{ cells: Array.from({ length: m.cols }, () => "") }];
  const wrap = useRef<HTMLDivElement>(null), table = useRef<HTMLTableElement>(null), scroll = useRef<HTMLDivElement>(null);
  const [sel, setSel] = useState<Selection>();
  const [active, setActive] = useState<Corner>();
  const [near, setNear] = useState(false);
  /** Solange etwas gezogen wird, bleibt die Schicht stehen, auch wenn der Zeiger die Tabelle verlässt. */
  const [held, setHeld] = useState(false);
  const over = useRef<{ row: number; col: number } | undefined>(undefined);
  const [menu, setMenu] = useState<{ x: number; y: number }>();
  const [bar, setBar] = useState<{ x: number; y: number; caret: CellCaret }>();
  const [popup, setPopup] = useState<Popup>();
  const [mention, setMentionState] = useState<MentionState & { cell: CellCaret; rowId: string | undefined; line: readonly string[] }>();
  const mentionRef = useRef(mention);
  const search = useRef<{ seq: number; result: ReturnType<typeof findMentions> }>(undefined);
  const setMention = (s: typeof mention) => { mentionRef.current = s; setMentionState(s); };
  const lineAt = (row: number): string[] => cmd.tableModel(store, b.id)?.rows[row]?.cells.map((c) => plainText(c)) ?? [];
  /**
   * Die Zelle des Menüs, wie sie jetzt steht: Andere können darüber Zeilen einfügen, verschieben oder löschen. Spalten haben
   * keine Kennung: Sind es mehr oder weniger, oder steht hier der Text einer anderen, ist die Zelle nicht mehr sicher dieselbe.
   */
  const mentionCell = (s: NonNullable<typeof mention>): CellCaret | undefined => {
    const row = s.rowId === undefined ? s.cell.row : cmd.tableModel(store, b.id)?.rows.findIndex((r) => r.id === s.rowId) ?? -1;
    const now = lineAt(row), here = now[s.cell.col];
    if (here === undefined || now.length !== s.line.length || (here !== s.line[s.cell.col] && s.line.includes(here))) return undefined;
    return { ...s.cell, row };
  };
  /** Das Menü gehört zu einer Zelle: In jeder anderen geht es zu. */
  const keepMentionIn = (row: number | undefined, col: number | undefined) => {
    const s = mentionRef.current, at = s && mentionCell(s);
    if (s && (!at || at.row !== row || at.col !== col)) setMention(undefined);
  };
  const mayEdit = useRef(editable);
  mayEdit.current = editable;
  const [dragWidths, setDragWidths] = useState<number[]>();
  const field = "cell:" + b.id;

  // Nach einer Änderung (neue Zeile, verschobene Spalte) weitermachen, sobald sie gezeichnet ist
  const later = useRef<(() => void) | undefined>(undefined);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const after = (f: () => void) => { later.current = f; redraw(); };
  useLayoutEffect(() => { const f = later.current; later.current = undefined; f?.(); });

  // MARK: Auswahl

  const corner = (row: number, col: number): Corner => ({ id: rows[row]?.id, row, col });
  const rowOf = (c: Corner) => (c.id ? m.rows.findIndex((r) => r.id === c.id) : c.row);
  const rect = ((): Rect | undefined => {
    if (!sel || sel.cols !== m.cols) return undefined;
    const a = rowOf(sel.from), z = rowOf(sel.to), last = rows.length - 1;
    if (sel.kind !== "col" && (a < 0 || z < 0 || a > last || z > last)) return undefined;
    const r = { top: Math.min(a, z), bottom: Math.max(a, z), left: Math.min(sel.from.col, sel.to.col), right: Math.max(sel.from.col, sel.to.col) };
    return sel.kind === "row" ? { ...r, left: 0, right: m.cols - 1 } : sel.kind === "col" ? { ...r, top: 0, bottom: last } : r;
  })();
  const activeRow = active ? rowOf(active) : -1;
  const at = active && activeRow >= 0 && activeRow < rows.length && active.col < m.cols ? { row: activeRow, col: active.col } : undefined;
  // Spalten haben keine Kennung: Ist eine weg, gehört das Feld unter der Schreibmarke jetzt womöglich einer anderen. Das
  // nächste Zeichen darf dort nicht hinein.
  const cols = useRef(m.cols);
  useLayoutEffect(() => {
    if (m.cols < cols.current) {
      const el = table.current?.ownerDocument.activeElement;
      if (el instanceof HTMLElement && el.dataset.cell && table.current!.contains(el)) el.blur();
      setActive(undefined);
    }
    cols.current = m.cols;
  }, [m.cols]);
  useEffect(() => { if (sel && !rect) { setSel(undefined); setMenu(undefined); } });
  useLayoutEffect(() => { const s = mentionRef.current; if (s && !mentionCell(s)) setMention(undefined); });
  // Eine alte flache Tabelle bekommt ihre Zeilen beim ersten Bearbeiten: Die Zeile unter der Schreibmarke bleibt dasselbe Element.
  const keys = useRef(new Map<string, string>());
  const unnamed = useRef(0);
  rows.forEach((r, i) => { if (r.id && i < unnamed.current && !keys.current.has(r.id)) keys.current.set(r.id, "r" + i); });
  useLayoutEffect(() => { unnamed.current = rows[0]?.id ? 0 : rows.length; });

  const doc = () => wrap.current!.ownerDocument;
  const choose = (kind: Selection["kind"], from: Corner, to: Corner = from, wide = cmd.tableModel(store, b.id)?.cols ?? m.cols) => {
    setSel({ kind, from, to, cols: wide });
    setBar(undefined);
    doc().getSelection()?.removeAllRanges();
    wrap.current!.focus({ preventScroll: true });
  };
  /** Zeilen oder Spalten wählen; nach einem Befehl, also mit den neuen Zeilen. */
  const chooseLines = (kind: Axis, from: number, count: number) => {
    const now = cmd.tableModel(store, b.id);
    const c = (row: number, col: number): Corner => ({ id: now?.rows[row]?.id, row, col });
    choose(kind, kind === "row" ? c(from, 0) : c(0, from), kind === "row" ? c(from + count - 1, 0) : c(0, from + count - 1));
  };
  const cellEl = (row: number, col: number) => table.current?.querySelector<HTMLElement>(`[data-cell="${row}:${col}"]`);
  const focusCell = (row: number, col: number, where: "start" | "end" | "all" = "end") => {
    const el = cellEl(row, col);
    if (!el) return;
    el.focus({ preventScroll: true });
    el.closest("td, th")!.scrollIntoView({ block: "nearest", inline: "nearest" });
    const end = textLength(el);
    setSelectionIn(el, where === "end" ? end : 0, where === "start" ? 0 : end);
  };

  // MARK: Schreiben in Zellen

  const writer = useRef<CellWriter>(undefined);
  const host = {
    store, tableId: b.id, props, editable, atoms, notify,
    typed: (el: HTMLElement, c: CellCaret, data: string) => {
      const text = writer.current!.runs(c.row, c.col).map((r) => r.t).join("");
      const starts = c.from === 1 || /[\s(]/.test(text[c.from - 2] ?? "");
      const trigger = data === "@" && starts ? "@" : data === "[" && text[c.from - 2] === "[" ? "[[" : undefined;
      if (trigger && props.pages) {
        ctrl.register(field, el);
        seek({ id: field, at: c.from - trigger.length, trigger, query: "", index: 0, items: [], ...menuAnchor(el), cell: c, rowId: w.spot(c).id, line: lineAt(c.row) });
        return;
      }
      const s = mentionRef.current;
      if (!s) return;
      const begin = s.at + s.trigger.length, query = text.slice(begin, c.from).replace(/\]\]$/, "");
      if (c.from < begin || text.slice(s.at, begin) !== s.trigger || /\s\s|\n/.test(query) || query.length > 40) setMention(undefined);
      else seek({ ...s, query, cell: c, line: lineAt(c.row) });
    },
    pasteGrid: (c: CellCaret, grid: RichText[][]) => paste({ top: c.row, bottom: c.row, left: c.col, right: c.col }, grid),
  };
  writer.current ??= new CellWriter(host);
  writer.current.update(host);
  const w = writer.current;
  useEffect(() => w.attach(table.current!), [w]);
  useEffect(() => () => ctrl.register(field, null), [ctrl, field]);

  const seek = (s: NonNullable<typeof mention>, retried = false) => {
    setMention(retried ? { ...s, index: s.items.length } : s);
    const seq = (search.current?.seq ?? 0) + 1;
    const result = findMentions(store, props.pageID, s.query, { pages: props.pages, objects: props.objects, wiki: s.trigger === "[[", mayCreate: editable });
    search.current = { seq, result };
    void result.then((answer) => {
      const now = mentionRef.current;
      if (now && search.current?.seq === seq) setMention({ ...now, ...mentionAnswer(now, answer, retried), found: s.query });
    });
  };
  const chooseMention = (item: MentionItem) => {
    const s = mentionRef.current;
    setMention(undefined);
    if (s) insertMention(s, item);
  };
  const insertMention = (s: NonNullable<typeof mention>, item: MentionItem) => {
    // Die Antwort kann kommen, wenn die Seite inzwischen gesperrt oder die Zeile weg ist.
    const here = mayEdit.current ? mentionCell(s) : undefined;
    if (!here) return;
    const typed = s.trigger + s.query, text = masked(w.runs(here.row, here.col));
    const from = typedAt(text, s.at, typed, here.from);
    const found = from === undefined ? undefined : mentionOf(store, props.pageID, item);
    if (from === undefined || !found) return;
    const to = from + typed.length + (s.trigger === "[[" && text.startsWith("]]", from + typed.length) ? 2 : 0);
    const el = cellEl(here.row, here.col), caret = el && w.caret(el);
    const onward = !!caret && (caret.from !== here.from || caret.to !== here.to);
    const end = w.replace({ ...here, from, to }, [{ t: found.label, m: {}, mention: found.mention }, ...(/^\s/.test(text.slice(to)) ? [] : [{ t: " ", m: {} }])], { preserveSelection: onward });
    // Nach einem frühen Enter kann hinter dieser Stelle schon das nächste @-Menü offen sein.
    const next = mentionRef.current, by = end.from - to;
    if (by && next && mentionCell(next)?.row === here.row && next.cell.col === here.col && next.at >= to) {
      const cell = next.cell;
      setMention({ ...next, at: next.at + by, cell: { ...cell, from: cell.from + by, to: cell.to + by } });
    }
  };
  /** Wohin Enter und Tab aus einer Zelle führen, mit den Zeilen von jetzt: Die Antwort auf ein frühes Enter kommt später. */
  const onwards = useRef<(key: string, at: CellCaret) => void>(undefined);
  // Wie im Fließtext gilt ein frühes Enter der letzten Eingabe. Inzwischen darf man weiterschreiben. Findet die Suche nichts,
  // gilt die Taste der Zelle, aber nur, wo die Schreibmarke noch wartet und die Hand seitdem nichts getan hat.
  const settleMention = async (s: NonNullable<typeof mention>, key: string) => {
    const pending = search.current, here = mentionCell(s);
    setMention(undefined);
    if (!pending || !here) return;
    const spot = w.spot({ ...here, from: s.at });
    const release = props.keepOpen?.(), hand = watchHand(doc().defaultView!);
    try {
      const { items: [first], failed } = await pending.result;
      if (failed && !first) { notify("Couldn’t look up the page. Your text stays as it is."); return; }
      const cell = mentionCell(s) && w.find(spot);
      if (first && cell) insertMention({ ...s, at: cell.from, cell: { ...cell, from: cell.to } }, first);
      if (first || !cell || !mayEdit.current || mentionRef.current || hand.moved()) return;
      const el = cellEl(cell.row, cell.col), caret = el && doc().activeElement === el ? w.caret(el) : undefined;
      if (caret && caret.from === here.from && caret.to === here.to && w.spot(caret).whole === spot.whole) onwards.current?.(key, caret);
    } finally { hand.stop(); release?.(); }
  };

  // Leiste über markiertem Text; das Menü hinter „@“ geht zu, wenn die Zelle verlassen wird
  useEffect(() => {
    const d = doc();
    const on = () => {
      const el = d.activeElement, cell = el instanceof HTMLElement && table.current?.contains(el) ? cellAt(el) : undefined;
      keepMentionIn(cell?.row, cell?.col);
      const c = cell && editable ? w.caret(cell.el) : undefined;
      if (!c || c.from === c.to) { setBar(undefined); return; }
      const r = d.getSelection()!.getRangeAt(0).getBoundingClientRect();
      setBar({ x: r.left + r.width / 2, y: r.top, caret: c });
    };
    d.addEventListener("selectionchange", on);
    return () => d.removeEventListener("selectionchange", on);
  }, [w, editable]);

  const spotBox = (el: Element | undefined) => {
    const s = doc().getSelection(), r = el?.getBoundingClientRect() ?? (s?.rangeCount ? s.getRangeAt(0).getBoundingClientRect() : wrap.current!.getBoundingClientRect());
    return { x: r.left, y: r.bottom + 6 };
  };
  const openLink = (c: CellCaret) => {
    const text = cmd.toRichText(w.runs(c.row, c.col));
    setPopup({ kind: "link", at: w.spot(c), ...spotBox(undefined), value: linkIn(text, c.from, c.to) ?? "" });
  };
  const openEquation = (c: CellCaret, value: string, atom?: Element) => setPopup({ kind: "equation", at: w.spot(c), ...spotBox(atom), value });
  /** Zurück an die Stelle, von der ein Feld (Link, Formel) geöffnet wurde. */
  const back = (p: Popup, f: (c: CellCaret) => CellCaret | undefined) => {
    setPopup(undefined);
    const now = w.find(p.at);
    if (!now) { notify("This text changed in the meantime, so nothing was set."); return; }
    const c = f(now) ?? { ...now, from: now.to };
    after(() => {
      const el = cellEl(c.row, c.col);
      el?.focus({ preventScroll: true });
      if (el) setSelectionIn(el, c.from, c.to);
    });
  };

  // MARK: Befehle

  const paste = (r: Rect, grid: RichText[][]) => {
    const filled = cmd.pasteTableCells(store, b.id, r, grid);
    if (!filled) return;
    if (grid.length > cmd.TABLE_PASTE_MAX.rows || grid.some((x) => x.length > cmd.TABLE_PASTE_MAX.cols)) notify(`A table takes up to ${cmd.TABLE_PASTE_MAX.rows} rows and ${cmd.TABLE_PASTE_MAX.cols} columns, so the rest was left out.`);
    after(() => {
      const now = cmd.tableModel(store, b.id)!;
      choose("cells", { id: now.rows[filled.top]?.id, row: filled.top, col: filled.left }, { id: now.rows[filled.bottom]?.id, row: filled.bottom, col: filled.right });
    });
  };
  const insert = (axis: Axis, where: number, count = 1) => {
    (axis === "row" ? cmd.insertTableRows : cmd.insertTableColumns)(store, b.id, where, count);
    setSel(undefined);
    after(() => { if (axis === "row") focusCell(where, 0); else focusCell(0, where); });
  };
  const move = (axis: Axis, from: number, count: number, to: number) => {
    if ((axis === "row" ? cmd.moveTableRows : cmd.moveTableColumns)(store, b.id, from, count, to)) after(() => chooseLines(axis, to > from ? to - count : to, count));
  };
  const duplicate = (axis: Axis, from: number, count: number) => {
    (axis === "row" ? cmd.duplicateTableRows : cmd.duplicateTableColumns)(store, b.id, from, count);
    after(() => chooseLines(axis, from + count, count));
  };
  const remove = (axis: Axis, from: number, count: number) => {
    const all = axis === "row" ? rows.length : m.cols;
    if (count >= all) {
      const next = cmd.deleteBlocks(store, [b.id]);
      setSel(undefined);
      ctrl.apply(next);
      return;
    }
    (axis === "row" ? cmd.deleteTableRows : cmd.deleteTableColumns)(store, b.id, from, count);
    after(() => chooseLines(axis, Math.min(from, all - count - 1), 1));
  };
  const history = (redo: boolean) => {
    if (redo) store.redo(); else store.undo();
    if (!store.blocks.has(b.id) || store.blocks.get(b.id)!.trashedAt !== undefined) ctrl.root?.focus({ preventScroll: true });
  };
  const selectBlock = () => {
    setSel(undefined);
    ctrl.select([b.id]);
    ctrl.root?.focus({ preventScroll: true });
  };

  // MARK: Tastatur

  /** Über den Rand der Tabelle hinaus in den Text davor oder dahinter. */
  const leave = (dir: -1 | 1): boolean => {
    const next = ctrl.neighbourText(b.id, dir);
    const end = next && dir < 0 ? plainText(store.blocks.get(next)?.text).length : 0;
    if (next) ctrl.setCaret({ id: next, from: end, to: end });
    return !!next;
  };
  const tab = (row: number, col: number, dir: 1 | -1) => {
    const flat = row * m.cols + col + dir;
    if (flat < 0) return;
    if (flat >= rows.length * m.cols) { insert("row", rows.length); return; }
    setSel(undefined);
    focusCell(Math.floor(flat / m.cols), flat % m.cols);
  };
  const down = (row: number, col: number) => {
    if (row < rows.length - 1) focusCell(row + 1, col);
    else if (!leave(1)) ctrl.apply(cmd.insertBlock(store, { after: b.id }, "text"));
  };
  onwards.current = (key, at) => {
    if (key === "Tab") tab(at.row, at.col, 1);
    else if (key === "Enter") down(at.row, at.col);
    else w.replace(at, "\n");
  };

  /** Tasten im Text einer Zelle; `true`: erledigt. */
  const cellKey = (e: React.KeyboardEvent, el: HTMLElement, row: number, col: number): boolean => {
    const mod = e.metaKey || e.ctrlKey, key = e.key.toLowerCase(), last = rows.length - 1;
    // Der erste Tastendruck kann vor dem selectionchange der neuen Zelle eintreffen.
    keepMentionIn(row, col);
    const s = mentionRef.current;
    // ⇧Tab führt zurück zur vorigen Zelle, es bestätigt nichts.
    const confirms = e.key === "Enter" || (e.key === "Tab" && !e.shiftKey);
    if (s && (s.query || s.found) && s.found !== s.query && confirms) {
      void settleMention(s, e.key === "Enter" && (e.shiftKey || e.altKey) ? "Break" : e.key);
      return true;
    }
    if (s && mentionRows(s)) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { setMention({ ...s, index: mentionStep(s, e.key) }); return true; }
      if (confirms) {
        // Nur der Hinweis steht da, und nichts ist gewählt: Die Taste gilt der Zelle, der Hinweis geht
        if (s.index < 0) setMention(undefined);
        else { const item = s.items[s.index]; if (item) chooseMention(item); else seek(s, true); return true; }
      }
    }
    if (s && e.key === "Escape") { setMention(undefined); return true; }
    const c = w.caret(el);
    if (e.key === "Tab" && !mod && !e.altKey) { setMention(undefined); tab(row, col, e.shiftKey ? -1 : 1); return true; }
    if (e.key === "Escape") { el.blur(); selectBlock(); return true; }
    if (e.key === "Enter" && !e.shiftKey && !e.altKey) { down(row, col); return true; }
    if (mod && !e.altKey) {
      if (key === "z" || (key === "y" && !e.metaKey)) { history(e.shiftKey || key === "y"); return true; }
      if (key === "a" && !e.shiftKey && c && c.from === 0 && c.to === textLength(el)) { choose("cells", corner(0, 0), corner(last, m.cols - 1)); return true; }
      if (e.code === "Slash" && !e.shiftKey) { openMenu(corner(row, col)); return true; }
      const mark = ({ b: "b", i: "i", u: "u", e: "c" } as const)[key];
      if (c && mark && !e.shiftKey) { w.mark(el, c, mark); return true; }
      if (c && key === "s" && e.shiftKey) { w.mark(el, c, "s"); return true; }
      if (c && key === "k" && !e.shiftKey && c.from !== c.to) { openLink(c); return true; }
      return false;
    }
    if (mod || e.altKey) return false;
    const up = e.key === "ArrowUp", dn = e.key === "ArrowDown", left = e.key === "ArrowLeft", right = e.key === "ArrowRight";
    if (!(up || dn || left || right)) return false;
    const len = textLength(el), edge = up ? caretOnEdgeLine(el, "first") : dn ? caretOnEdgeLine(el, "last") : left ? c?.from === 0 : c?.to === len;
    if (!edge) return false;
    if (e.shiftKey) {
      // Am Rand des Textes geht ⇧Pfeil in die Nachbarzelle weiter: Ab da sind es Zellen
      if ((left || right) && c && c.from !== c.to && !(c.from === 0 && c.to === len)) return false;
      const to = { row: Math.max(0, Math.min(last, row + (up ? -1 : dn ? 1 : 0))), col: Math.max(0, Math.min(m.cols - 1, col + (left ? -1 : right ? 1 : 0))) };
      choose("cells", corner(row, col), corner(to.row, to.col));
      return true;
    }
    if (up) { if (row > 0) { focusCell(row - 1, col); return true; } return leave(-1); }
    if (dn) { if (row < last) { focusCell(row + 1, col); return true; } return leave(1); }
    if (!c || c.from !== c.to) return false;
    const flat = row * m.cols + col + (left ? -1 : 1);
    if (flat < 0 || flat >= rows.length * m.cols) return false;
    focusCell(Math.floor(flat / m.cols), flat % m.cols, left ? "end" : "start");
    return true;
  };

  /** Tasten, solange Zellen gewählt sind; `true`: erledigt. */
  const selectionKey = (e: React.KeyboardEvent): boolean => {
    if (!sel || !rect) return false;
    const mod = e.metaKey || e.ctrlKey, key = e.key.toLowerCase(), last = rows.length - 1;
    const head = { row: Math.max(0, rowOf(sel.to)), col: sel.to.col };
    const axis = sel.kind === "cells" ? undefined : sel.kind, lines = axis && span(rect, axis);
    const step = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
    if (step) {
      const dir = axis === "row" ? step[0]! : step[1]!;
      if (mod && e.shiftKey) {
        if (editable && axis && lines && dir) { const to = dir < 0 ? lines.at - 1 : lines.at + lines.count + 1; if (to >= 0) move(axis, lines.at, lines.count, to); }
        return true;
      }
      if (mod || e.altKey) return false;
      const to = { row: Math.max(0, Math.min(last, head.row + step[0]!)), col: Math.max(0, Math.min(m.cols - 1, head.col + step[1]!)) };
      if (e.shiftKey) choose(sel.kind, sel.from, corner(to.row, to.col));
      else choose("cells", corner(to.row, to.col));
      cellEl(to.row, to.col)?.scrollIntoView({ block: "nearest", inline: "nearest" });
      return true;
    }
    if (e.key === "Escape") { selectBlock(); return true; }
    if (mod && !e.altKey) {
      if (key === "a") {
        if (rect.top === 0 && rect.left === 0 && rect.bottom === last && rect.right === m.cols - 1) selectBlock();
        else choose("cells", corner(0, 0), corner(last, m.cols - 1));
        return true;
      }
      if (!editable) return false;
      if (key === "z" || (key === "y" && !e.metaKey)) { history(e.shiftKey || key === "y"); return true; }
      if (e.code === "Slash" && !e.shiftKey) { openMenu(); return true; }
      if (key === "d" && !e.shiftKey) { if (axis && lines) duplicate(axis, lines.at, lines.count); return true; }
      if (axis && lines && (e.key === "Backspace" || e.key === "Delete")) { remove(axis, lines.at, lines.count); return true; }
      const mark = key === "s" && e.shiftKey ? "s" : e.shiftKey ? undefined : ({ b: "b", i: "i", u: "u", e: "c" } as const)[key];
      if (mark) { cmd.formatTableCells(store, b.id, rect, mark); return true; }
      return false;
    }
    if (!editable || e.altKey) return false;
    if (e.key === "Backspace" || e.key === "Delete") { cmd.clearTableCells(store, b.id, rect); return true; }
    if (e.key === "Tab") { tab(head.row, head.col, e.shiftKey ? -1 : 1); return true; }
    if (e.key === "Enter" || e.key === "F2") { setSel(undefined); focusCell(head.row, head.col); return true; }
    // Wie in jeder Tabelle: Wer auf gewählten Zellen tippt, ersetzt den Inhalt der Zelle. Das Zeichen selbst kommt gleich als Eingabe.
    if (e.key.length === 1 && e.key !== " ") { setSel(undefined); focusCell(head.row, head.col, "all"); }
    return false;
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (inComposition(e) || t.closest(".bx2-menu, .bx2-mention[role=link]")) return;
    const cell = cellAt(t);
    if (cell ? !editable || !cellKey(e, cell.el, cell.row, cell.col) : t !== wrap.current || !selectionKey(e)) return;
    e.preventDefault();
    e.stopPropagation();
  };

  // Kopieren, Ausschneiden und Einfügen mit gewählten Zellen
  const clip = useRef<(e: ClipboardEvent) => void>(undefined);
  clip.current = (e) => {
    if (!rect || !e.clipboardData || e.target !== wrap.current) return;
    if (e.type === "paste") {
      if (!editable) return;
      e.preventDefault();
      const content = w.content(e.clipboardData), grid = cmd.parseTableCells(content, w.options()) ?? (() => { const t = cmd.parseCellText(content, w.options()); return t.length ? [[cmd.toRichText(t)]] : undefined; })();
      if (grid) paste(rect, grid);
      return;
    }
    e.preventDefault();
    const out = cmd.copyTableCells(cmd.tableCells(store, b.id, rect), { header: m.header && rect.top === 0 });
    e.clipboardData.setData("text/plain", out.text);
    e.clipboardData.setData("text/html", out.html);
    e.clipboardData.setData(cmd.TABLE_CLIPBOARD_MIME, out.cells);
    if (e.type === "cut" && editable) cmd.clearTableCells(store, b.id, rect);
  };
  useEffect(() => {
    const el = wrap.current!, on = (e: ClipboardEvent) => clip.current?.(e);
    for (const k of ["copy", "cut", "paste"] as const) el.addEventListener(k, on);
    return () => { for (const k of ["copy", "cut", "paste"] as const) el.removeEventListener(k, on); };
  }, []);

  // MARK: Zeiger

  const onPointerDown = (e: React.PointerEvent) => {
    const t = e.target as HTMLElement;
    if (e.button !== 0 || t.closest(".bx2-menu, .bx2-table-chrome")) return;
    const box = t.closest<HTMLElement>("td, th"), cell = cellAt(box?.querySelector("[data-cell]") ?? null);
    if (!box || !cell) return;
    const { el, row, col } = cell;
    const page = t.closest<HTMLElement>(".bx2-mention[data-page]"), thing = t.closest<HTMLElement>(".bx2-mention[data-object]");
    if (page && !e.shiftKey && props.onOpenPage) { e.preventDefault(); if (page.dataset.missing !== "true") props.onOpenPage(page.dataset.page!); return; }
    if (thing && !e.shiftKey && props.objects) { e.preventDefault(); props.objects.open(thing.dataset.object!); return; }
    if (!editable) return;
    const atom = t.closest<HTMLElement>(".bx2-eq, .bx2-mention[data-date]");
    if (atom && !e.shiftKey) {
      e.preventDefault();
      const from = offsetOf(el, atom, 0), c = { row, col, from, to: from + (Number(atom.dataset.len) || 1) };
      if (atom.dataset.tex !== undefined) openEquation(c, atom.dataset.tex, atom);
      else setPopup({ kind: "date", at: w.spot(c), ...spotBox(atom) });
      return;
    }
    const from = sel && rect ? sel.from : at ? corner(at.row, at.col) : undefined;
    if (e.shiftKey && from && !(at?.row === row && at.col === col && !sel)) { e.preventDefault(); choose("cells", from, corner(row, col)); return; }
    setSel(undefined);
    // Neben dem Text (hohe Zeile, Rand der Zelle): Schreibmarke ans Ende
    if (!el.contains(t)) { e.preventDefault(); focusCell(row, col); }
    let cells = false;
    const mine = corner(row, col);
    // WebKit zieht seine Textauswahl beim Ziehen weiter und setzt damit die Schreibmarke zurück in eine Zelle, die Auswahl wäre
    // weg (preventDefault hält es nicht auf). Solange gewählt wird, sind die Zellen deshalb nicht beschreibbar.
    const picking = (on: boolean) => {
      wrap.current?.toggleAttribute("data-picking", on);
      table.current?.querySelectorAll<HTMLElement>("[data-cell]").forEach((c) => { c.contentEditable = String(!on); });
    };
    const pick = ({ x, y }: { x: number; y: number }) => {
      const over = cellUnder(doc().elementFromPoint(x, y));
      if (!over || !table.current!.contains(over.el) || (!cells && over.row === row && over.col === col)) return;
      if (!cells) picking(true);
      cells = true;
      choose("cells", mine, corner(over.row, over.col));
    };
    startDrag(e, { scroll: scroll.current, move: pick, end: () => { if (cells) picking(false); } });
  };
  // Links im Text: ⌘-Klick öffnet sie, ein einfacher Klick setzt beim Schreiben die Schreibmarke
  const onClick = (e: React.MouseEvent) => {
    const a = editable ? (e.target as Element).closest<HTMLAnchorElement>("[data-cell] a[href]") : null;
    if (!a) return;
    e.preventDefault();
    if (e.metaKey || e.ctrlKey) followLink(a.ownerDocument, a.getAttribute("href")!);
  };
  const onContextMenu = (e: React.MouseEvent) => {
    const cell = cellUnder(e.target);
    if (!editable || !cell || !rect || cell.row < rect.top || cell.row > rect.bottom || cell.col < rect.left || cell.col > rect.right) return;
    e.preventDefault();
    e.stopPropagation();
    setMenu({ x: e.clientX, y: e.clientY });
  };
  const onFocus = (e: React.FocusEvent) => {
    const cell = cellAt(e.target);
    if (!cell) return;
    setActive(corner(cell.row, cell.col));
    setSel(undefined);
    setMenu(undefined);
  };
  const onBlur = (e: React.FocusEvent) => {
    if (e.currentTarget.contains(e.relatedTarget)) { if (!cellAt(e.relatedTarget)) setActive(undefined); return; }
    // Nur das Fenster gewechselt: Beim Zurückkommen ist noch alles, wie es war
    if (!doc().hasFocus()) return;
    setActive(undefined);
    setSel(undefined);
    setMenu(undefined);
  };

  /** Menü der Auswahl, sonst der Zelle `on` (⌘/). */
  const openMenu = (on?: Corner) => {
    if (on) choose("cells", on);
    after(() => {
      const r = wrap.current?.querySelector(".bx2-table-selection")?.getBoundingClientRect() ?? wrap.current!.getBoundingClientRect();
      setMenu({ x: r.left, y: r.bottom + 4 });
    });
  };
  const closeMenu = useCallback((refocus: boolean) => {
    setMenu(undefined);
    if (refocus) wrap.current?.focus({ preventScroll: true });
  }, []);

  const widths = dragWidths?.length === m.cols ? dragWidths : widthsOf(b, m.cols);
  const live = editable && (near || held || at !== undefined || rect !== undefined || menu !== undefined || dragWidths !== undefined);
  const headerColumn = b.props?.tableHeaderColumn === true;
  const barRuns = bar && w.runs(bar.caret.row, bar.caret.col);
  const dateText = popup?.kind === "date" ? (() => { const c = w.find(popup.at); return c && cmd.toRichText(w.runs(c.row, c.col)); })() : undefined;
  const actions = useMemo(() => ({ paint: w.paint }), [w]);
  return (
    <div ref={wrap} className="bx2-embed bx2-table-wrap" data-embed="" contentEditable={false} tabIndex={-1} role="group" aria-label="Table" data-editable={editable ? "" : undefined}
      onPointerOver={(e) => { over.current = cellUnder(e.target); setNear(true); }} onPointerLeave={() => { over.current = undefined; setNear(false); }} onKeyDown={onKeyDown} onPointerDown={onPointerDown} onClick={onClick} onContextMenu={onContextMenu} onFocus={onFocus} onBlur={onBlur}>
      <div ref={scroll} className="bx2-table-scroll">
        <table className="bx2-table" ref={table} data-sized={widths ? "" : undefined} style={widths ? { width: widths.reduce((x, y) => x + y, 0) } : undefined}>
          {widths ? <colgroup>{widths.map((x, j) => <col key={j} style={{ width: x }} />)}</colgroup> : null}
          <tbody>
            {rows.map((r, i) => {
              const own = r.id ? store.blocks.get(r.id)?.props : undefined;
              return (
                <tr key={r.id ? keys.current.get(r.id) ?? r.id : "r" + i}>
                  {r.cells.map((c, j) => {
                    const color = cmd.tableCellColor(b.props, own, j), look = color ? { className: "bx2-color-" + color } : {};
                    const content = <Cell text={c} row={i} col={j} editable={editable} paint={actions.paint} atoms={atoms} />;
                    return m.header && i === 0 ? <th key={j} scope="col" {...look}>{content}</th> : headerColumn && j === 0 ? <th key={j} scope="row" {...look}>{content}</th> : <td key={j} {...look}>{content}</td>;
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {live ? (
        <TableChrome start={over.current} onHold={setHeld} wrap={wrap} scroll={scroll} table={table} rows={rows.length} cols={m.cols} rect={rect} kind={sel?.kind} at={at} menuOpen={menu !== undefined}
          onLines={(axis, from, to, box) => {
            choose(axis, axis === "row" ? corner(from, 0) : corner(0, from), axis === "row" ? corner(to, 0) : corner(0, to));
            setMenu(box);
          }}
          onMove={move}
          onWidths={(next, done) => {
            setDragWidths(done ? undefined : next);
            if (done && next) cmd.setTableWidths(store, b.id, next);
          }}
          onAdd={(axis, count) => {
            if (count > 0) (axis === "row" ? cmd.insertTableRows : cmd.insertTableColumns)(store, b.id, axis === "row" ? rows.length : m.cols, count);
            else if (count < 0) (axis === "row" ? cmd.deleteTableRows : cmd.deleteTableColumns)(store, b.id, (axis === "row" ? rows.length : m.cols) + count, -count);
          }}
          spare={(axis) => {
            // Wegziehen darf nur, was leer ist
            const lines = axis === "row" ? rows.map((r) => r.cells) : Array.from({ length: m.cols }, (_, j) => rows.map((r) => r.cells[j]));
            const full = lines.findLastIndex((l) => l.some((c) => plainText(c) !== ""));
            return lines.length - Math.max(1, full + 1);
          }} />
      ) : null}
      {menu && rect && sel ? (
        <TableMenu x={menu.x} y={menu.y} kind={sel.kind} rect={rect} rows={rows.length} cols={m.cols} headerRow={m.header} headerColumn={headerColumn}
          color={(() => { const r = m.rows[rect.top]?.id; return cmd.tableCellColor(b.props, r ? store.blocks.get(r)?.props : undefined, rect.left); })()} onClose={closeMenu}
          onHeader={(which, on) => cmd.setTableHeader(store, b.id, which, on)}
          onColor={(c) => cmd.colorTableCells(store, b.id, rect, c as Parameters<typeof cmd.colorTableCells>[3], { columns: sel.kind === "col" })}
          onInsert={insert} onDuplicate={duplicate} onMove={move} onDelete={remove} onClear={() => cmd.clearTableCells(store, b.id, rect)} />
      ) : null}
      {bar && barRuns && !popup ? tools.formatBar({
        x: bar.x, y: bar.y, caret: { id: field, from: bar.caret.from, to: bar.caret.to }, text: cmd.toRichText(barRuns),
        onMark: (k) => { const el = cellEl(bar.caret.row, bar.caret.col); if (el) w.mark(el, bar.caret, k); },
        onColor: (c) => { const el = cellEl(bar.caret.row, bar.caret.col); if (el) w.mark(el, bar.caret, "color", c); },
        onLink: () => openLink(bar.caret),
        onEquation: () => openEquation(bar.caret, barRuns.map((r) => r.t).join("").slice(bar.caret.from, bar.caret.to)),
      }) : null}
      {mention && mentionRows(mention) ? tools.mentions({ state: mention, onChoose: chooseMention, onRetry: () => seek(mentionRef.current ?? mention, true), onHover: (index) => setMention({ ...(mentionRef.current ?? mention), index }) }) : null}
      {popup?.kind === "link" ? tools.link({ x: popup.x, y: popup.y, value: popup.value, onDone: (v) => back(popup, (c) => {
        if (v === undefined) return c;
        w.set(cmd.setMark(w.runs(c.row, c.col), c.from, c.to, "link", typedLink(v) || undefined), c);
        return undefined;
      }) }) : null}
      {popup?.kind === "equation" ? tools.equation({ x: popup.x, y: popup.y, initial: popup.value, onDone: (v) => back(popup, (c) => (v === undefined ? undefined : w.replace(c, v.trim() ? [{ t: v.trim(), m: {}, eq: v.trim() }] : ""))) }) : null}
      {popup?.kind === "date" ? tools.date({ state: { id: b.id, from: popup.at.from, x: popup.x, y: popup.y }, text: dateText ?? "", onClose: () => setPopup(undefined), onChange: (value) => {
        const c = w.find(popup.at), run = c && dateRunAt(cmd.toRichText(w.runs(c.row, c.col)), c.from);
        if (c && run) w.replace({ ...c, to: c.from + run.t.length }, [{ ...run, mention: { date: { _0: value } } }], { coalesce: true });
      } }) : null}
    </div>
  );
}

// MARK: Was über der Tabelle liegt

interface Geometry { box: { left: number; top: number; width: number; height: number }; shift: number; cols: { at: number; size: number }[]; rows: { at: number; size: number }[] }

function TableChrome({ start, onHold, wrap, scroll, table, rows, cols, rect, kind, at, menuOpen, onLines, onMove, onWidths, onAdd, spare }: {
  /** Zelle unter dem Zeiger, als diese Schicht erschien. */
  start: { row: number; col: number } | undefined;
  onHold: (on: boolean) => void;
  wrap: { current: HTMLDivElement | null }; scroll: { current: HTMLDivElement | null }; table: { current: HTMLTableElement | null };
  rows: number; cols: number; rect: Rect | undefined; kind: Selection["kind"] | undefined; at: { row: number; col: number } | undefined; menuOpen: boolean;
  /** Zeilen oder Spalten wählen; mit `box` auch ihr Menü öffnen. */
  onLines: (axis: Axis, from: number, to: number, box: { x: number; y: number } | undefined) => void;
  onMove: (axis: Axis, from: number, count: number, to: number) => void;
  onWidths: (widths: number[] | undefined, done: boolean) => void;
  onAdd: (axis: Axis, count: number) => void;
  /** Wie viele leere Zeilen oder Spalten am Ende stehen. */
  spare: (axis: Axis) => number;
}) {
  const [geo, setGeo] = useState<Geometry>();
  const [hover, setHover] = useState(start);
  const [drop, setDrop] = useState<{ axis: Axis; to: number }>();
  const [grow, setGrow] = useState<{ axis: Axis; count: number }>();
  const [sizing, setSizing] = useState<number>();
  const measure = useCallback(() => {
    const w = wrap.current, s = scroll.current, t = table.current;
    if (!w || !s || !t) return;
    const o = w.getBoundingClientRect(), v = s.getBoundingClientRect(), tb = t.getBoundingClientRect();
    const line = (r: DOMRect, axis: Axis) => (axis === "col" ? { at: r.left - tb.left, size: r.width } : { at: r.top - tb.top, size: r.height });
    const next: Geometry = {
      box: { left: v.left - o.left, top: v.top - o.top, width: Math.min(v.width, tb.width), height: tb.height }, shift: tb.left - v.left,
      cols: [...(t.rows[0]?.cells ?? [])].map((c) => line(c.getBoundingClientRect(), "col")), rows: [...t.rows].map((r) => line(r.getBoundingClientRect(), "row")),
    };
    setGeo((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
  }, [wrap, scroll, table]);
  // Nach jedem Zeichnen der Tabelle: Text, Breiten und Reihenfolge ändern die Lage, ohne dass sich ihre Größe ändern muss
  useLayoutEffect(measure);
  useEffect(() => {
    const w = wrap.current!, s = scroll.current!, ro = new ResizeObserver(measure);
    for (const el of [w, s, table.current!]) ro.observe(el);
    const over = (e: PointerEvent) => {
      const c = cellUnder(e.target);
      if (c) setHover((h) => (h?.row === c.row && h.col === c.col ? h : { row: c.row, col: c.col }));
    };
    const out = () => setHover(undefined);
    s.addEventListener("scroll", measure);
    w.addEventListener("pointermove", over);
    w.addEventListener("pointerleave", out);
    return () => { ro.disconnect(); s.removeEventListener("scroll", measure); w.removeEventListener("pointermove", over); w.removeEventListener("pointerleave", out); };
  }, [wrap, scroll, table, measure]);
  if (!geo || geo.cols.length !== cols || geo.rows.length !== rows) return null;

  const { box, shift } = geo, lines = (a: Axis) => (a === "row" ? geo.rows : geo.cols), count = (a: Axis) => (a === "row" ? rows : cols);
  /** Sind ganze Zeilen (Spalten) gewählt, gehört ihr Griff ihnen allen. */
  const chosen = (a: Axis) => (rect && kind === a ? span(rect, a) : undefined);
  const shown = (a: Axis) => (menuOpen || drop ? chosen(a)?.at : (a === "row" ? hover?.row ?? at?.row : hover?.col ?? at?.col) ?? chosen(a)?.at);
  const place = (l: { at: number; size: number }, axis: Axis) => (axis === "col" ? l.at + shift : l.at) + l.size / 2;

  const grip = (axis: Axis) => {
    const i = shown(axis), l = i === undefined ? undefined : lines(axis)[i];
    if (i === undefined || !l || i >= count(axis)) return null;
    const mid = place(l, axis);
    if (axis === "col" && (mid < 0 || mid > box.width)) return null;
    const mine = chosen(axis), inside = mine !== undefined && i >= mine.at && i < mine.at + mine.count, block = inside ? mine : { at: i, count: 1 };
    const down = (e: React.PointerEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const grips = e.currentTarget as HTMLElement, extend = e.shiftKey && mine;
      let to = block.at;
      startDrag(e, {
        scroll: axis === "col" ? scroll.current : null,
        start: () => { onHold(true); onLines(axis, block.at, block.at + block.count - 1, undefined); grips.ownerDocument.documentElement.classList.add("bx2-is-dragging"); },
        move: (p) => {
          const tb = table.current!.getBoundingClientRect(), pos = axis === "col" ? p.x - tb.left : p.y - tb.top;
          const next = lines(axis).findIndex((x) => pos < x.at + x.size / 2);
          to = next < 0 ? count(axis) : next;
          setDrop({ axis, to });
        },
        end: (done) => {
          grips.ownerDocument.documentElement.classList.remove("bx2-is-dragging");
          setDrop(undefined);
          onHold(false);
          if (done) onMove(axis, block.at, block.count, to);
        },
        click: () => {
          const r = grips.getBoundingClientRect();
          if (extend) onLines(axis, i < mine.at ? mine.at + mine.count - 1 : mine.at, i, undefined);
          else onLines(axis, block.at, block.at + block.count - 1, axis === "col" ? { x: r.left, y: r.bottom + 4 } : { x: r.right + 4, y: r.top });
        },
      });
    };
    return (
      <span className="bx2-table-grip" data-axis={axis} data-on={inside ? "" : undefined} role="button" tabIndex={-1} aria-haspopup="menu" aria-label={axis === "col" ? `Column ${i + 1}: drag to move, click for options` : `Row ${i + 1}: drag to move, click for options`}
        style={axis === "col" ? { left: box.left + mid, top: box.top } : { left: box.left, top: box.top + mid }} onPointerDown={down}><span aria-hidden="true" /></span>
    );
  };

  const resize = (e: React.PointerEvent, j: number) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const start = geo.cols.map((c) => c.size), x0 = e.clientX, s0 = scroll.current!.scrollLeft;
    let next: number[] | undefined;
    startDrag(e, {
      scroll: scroll.current,
      start: () => { onHold(true); setSizing(j); (table.current!.ownerDocument.documentElement).classList.add("bx2-col-resizing"); },
      move: (p) => {
        next = start.map((s, k) => Math.round(k === j ? Math.max(cmd.TABLE_COLUMN_MIN, s + p.x - x0 + scroll.current!.scrollLeft - s0) : s));
        onWidths(next, false);
      },
      end: (done) => {
        table.current?.ownerDocument.documentElement.classList.remove("bx2-col-resizing");
        setSizing(undefined);
        onHold(false);
        onWidths(done ? next : undefined, true);
      },
    });
  };
  const add = (e: React.PointerEvent, axis: Axis) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const size = axis === "row" ? geo.rows.at(-1)!.size : geo.cols.at(-1)!.size, from = axis === "row" ? e.clientY : e.clientX, less = -spare(axis);
    let n = 0;
    startDrag(e, {
      start: () => onHold(true),
      move: (p) => { n = Math.max(less, Math.min(100, Math.round(((axis === "row" ? p.y : p.x) - from) / size))); setGrow({ axis, count: n }); },
      end: (done) => { setGrow(undefined); onHold(false); if (done && n) onAdd(axis, n); },
      click: () => onAdd(axis, 1),
    });
  };
  const plus = (axis: Axis) => (
    <span className="bx2-table-plus" data-axis={axis} role="button" tabIndex={-1} aria-label={axis === "row" ? "Add row" : "Add column"} title={axis === "row" ? "Click to add a row, drag to add several" : "Click to add a column, drag to add several"}
      style={axis === "row" ? { left: box.left, top: box.top + box.height, width: box.width } : { left: box.left + box.width, top: box.top, height: box.height }} onPointerDown={(e) => add(e, axis)}><span aria-hidden="true" /></span>
  );
  const area = (r: Rect) => {
    const a = geo.cols[r.left]!, z = geo.cols[r.right]!, t = geo.rows[r.top]!, u = geo.rows[r.bottom]!;
    return { left: a.at + shift, top: t.at, width: z.at + z.size - a.at, height: u.at + u.size - t.at };
  };
  const ghost = (() => {
    if (!grow?.count) return undefined;
    const row = grow.axis === "row", n = Math.abs(grow.count), l = lines(grow.axis), size = l.at(-1)!.size;
    const from = grow.count > 0 ? (row ? box.height : box.width) : l[l.length - n]!.at + (row ? 0 : shift), len = grow.count > 0 ? size * n : l.slice(-n).reduce((x, y) => x + y.size, 0);
    return row ? { left: 0, top: from, width: box.width, height: len } : { left: from, top: 0, width: len, height: box.height };
  })();
  const line = drop && (() => { const l = lines(drop.axis), pos = drop.to < l.length ? l[drop.to]!.at : l.at(-1)!.at + l.at(-1)!.size; return drop.axis === "row" ? { left: 0, top: pos, width: box.width } : { left: pos + shift, top: 0, height: box.height }; })();
  return (
    <div className="bx2-table-chrome">
      <div className="bx2-table-clip" style={box}>
        {rect && rect.bottom < rows && rect.right < cols ? <div className="bx2-table-selection" data-testid="table-selection" style={area(rect)} /> : null}
        {line ? <div className="bx2-table-drop" data-axis={drop!.axis} style={line} /> : null}
        {drop || grow ? null : geo.cols.map((c, j) => (
          <span key={j} className="bx2-table-resize" data-on={sizing === j ? "" : undefined} role="separator" aria-orientation="vertical" aria-label={`Resize column ${j + 1}`} style={{ left: c.at + c.size + shift, height: box.height }} onPointerDown={(e) => resize(e, j)} />
        ))}
      </div>
      {ghost ? <div className="bx2-table-ghost" data-less={grow!.count < 0 ? "" : undefined} style={{ ...ghost, left: ghost.left + box.left, top: ghost.top + box.top }} /> : null}
      {sizing === undefined && !grow ? <>{grip("col")}{grip("row")}</> : null}
      {drop || sizing !== undefined ? null : <>{plus("col")}{plus("row")}</>}
    </div>
  );
}

// MARK: Menü

function TableMenu({ x, y, kind, rect, rows, cols, headerRow, headerColumn, color, onClose, onHeader, onColor, onInsert, onDuplicate, onMove, onClear, onDelete }: {
  x: number; y: number; kind: Selection["kind"]; rect: Rect; rows: number; cols: number; headerRow: boolean; headerColumn: boolean; color: string | undefined;
  onClose: (refocus: boolean) => void; onHeader: (which: "row" | "column", on: boolean) => void; onColor: (c: string | undefined) => void; onInsert: (axis: Axis, at: number, count?: number) => void;
  onDuplicate: (axis: Axis, from: number, count: number) => void; onMove: (axis: Axis, from: number, count: number, to: number) => void; onClear: () => void; onDelete: (axis: Axis, from: number, count: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [colors, setColors] = useState(false);
  useEffect(() => {
    const doc = ref.current!.ownerDocument;
    const off = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(true); } };
    doc.addEventListener("pointerdown", off, true);
    doc.addEventListener("keydown", key, true);
    return () => { doc.removeEventListener("pointerdown", off, true); doc.removeEventListener("keydown", key, true); };
  }, [onClose]);
  useLayoutEffect(() => {
    // Ganz im Fenster; gemessen, denn eine verschobene Seitenansicht hat ihren eigenen Ursprung
    const el = ref.current!, pad = 8, view = el.ownerDocument.documentElement;
    el.style.left = el.style.top = "0";
    const r = el.getBoundingClientRect();
    el.style.left = `${Math.max(pad, Math.min(x, view.clientWidth - r.width - pad)) - r.left}px`;
    el.style.top = `${Math.max(pad, Math.min(y, view.clientHeight - r.height - pad)) - r.top}px`;
    el.querySelector<HTMLElement>("[role^=menuitem]")?.focus({ preventScroll: true });
  }, [x, y, colors]);
  const act = (f: () => void) => () => { onClose(true); f(); };
  const onKeyDown = (e: React.KeyboardEvent) => {
    const all = [...ref.current!.querySelectorAll<HTMLElement>("[role^=menuitem]")], i = all.indexOf(e.target as HTMLElement), row = all[i];
    const go = e.key === "ArrowDown" ? (i + 1) % all.length : e.key === "ArrowUp" ? (i + all.length - 1) % all.length : e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : undefined;
    e.stopPropagation();
    if (go !== undefined) all[go]?.focus();
    else if (e.key === "Enter" || e.key === " " || (e.key === "ArrowRight" && row?.hasAttribute("aria-haspopup"))) row?.click();
    else if (e.key === "ArrowLeft" && colors) setColors(false);
    else if (e.key === "Tab") onClose(true);
    else return;
    e.preventDefault();
  };
  const shell = (label: string, children: ReactNode) => <div ref={ref} className="bx2-menu" role="menu" aria-label={label} data-testid="table-menu" onKeyDown={onKeyDown}>{children}</div>;
  if (colors) {
    const item = (c: string, label: string) => (
      <MenuRow key={c} role="menuitemradio" checked={(color ?? "default") === c} label={label} icon={<span className={"bx2-swatch bx2-color-" + c}>A</span>} onSelect={act(() => onColor(c === "default" ? undefined : c))} />
    );
    const name = (c: string) => c[0]!.toUpperCase() + c.slice(1);
    return shell("Color", (
      <>
        <div className="bx2-menu-label">Text color</div>
        {BLOCK_COLORS.map((c) => item(c, name(c)))}
        <div className="bx2-menu-sep" role="separator" />
        <div className="bx2-menu-label">Background</div>
        {BLOCK_COLORS.filter((c) => c !== "default").map((c) => item(c + "Background", name(c) + " background"))}
      </>
    ));
  }
  const sep = <div className="bx2-menu-sep" role="separator" />;
  const tint = <MenuRow label="Color" sub icon={<MenuGlyph name="palette" />} onSelect={() => setColors(true)} />;
  const clear = <MenuRow label="Clear contents" icon={<MenuGlyph name="clearFormat" />} hint={keyHint("Backspace")} onSelect={act(onClear)} />;
  if (kind === "cells") {
    const r = span(rect, "row"), c = span(rect, "col");
    return shell("Cells", (
      <>
        {tint}
        {clear}
        {sep}
        <MenuRow label="Insert row above" icon={<TableIcon name="above" />} onSelect={act(() => onInsert("row", r.at))} />
        <MenuRow label="Insert row below" icon={<TableIcon name="below" />} onSelect={act(() => onInsert("row", r.at + r.count))} />
        <MenuRow label="Insert column left" icon={<TableIcon name="left" />} onSelect={act(() => onInsert("col", c.at))} />
        <MenuRow label="Insert column right" icon={<TableIcon name="right" />} onSelect={act(() => onInsert("col", c.at + c.count))} />
        {sep}
        <MenuRow label={r.count > 1 ? `Delete ${r.count} rows` : "Delete row"} danger icon={<MenuGlyph name="trash" />} onSelect={act(() => onDelete("row", r.at, r.count))} />
        <MenuRow label={c.count > 1 ? `Delete ${c.count} columns` : "Delete column"} danger icon={<MenuGlyph name="trash" />} onSelect={act(() => onDelete("col", c.at, c.count))} />
      </>
    ));
  }
  const { at, count } = span(rect, kind), row = kind === "row", all = row ? rows : cols, noun = row ? "row" : "column";
  return shell(row ? "Row" : "Column", (
    <>
      {at === 0 && count === 1 ? (
        <>
          <MenuRow role="menuitemcheckbox" checked={row ? headerRow : headerColumn} label={row ? "Header row" : "Header column"} icon={<TableIcon name={row ? "headerRow" : "headerColumn"} />} onSelect={act(() => onHeader(row ? "row" : "column", !(row ? headerRow : headerColumn)))} />
          {sep}
        </>
      ) : null}
      {tint}
      <MenuRow label={row ? "Insert above" : "Insert left"} icon={<TableIcon name={row ? "above" : "left"} />} onSelect={act(() => onInsert(kind, at))} />
      <MenuRow label={row ? "Insert below" : "Insert right"} icon={<TableIcon name={row ? "below" : "right"} />} onSelect={act(() => onInsert(kind, at + count))} />
      {sep}
      <MenuRow label="Duplicate" icon={<MenuGlyph name="duplicate" />} hint={keyHint("Mod+D")} onSelect={act(() => onDuplicate(kind, at, count))} />
      {at > 0 ? <MenuRow label={row ? "Move up" : "Move left"} icon={<TableIcon name={row ? "moveUp" : "moveLeft"} />} hint={keyHint(row ? "Mod+Shift+ArrowUp" : "Mod+Shift+ArrowLeft")} onSelect={act(() => onMove(kind, at, count, at - 1))} /> : null}
      {at + count < all ? <MenuRow label={row ? "Move down" : "Move right"} icon={<TableIcon name={row ? "moveDown" : "moveRight"} />} hint={keyHint(row ? "Mod+Shift+ArrowDown" : "Mod+Shift+ArrowRight")} onSelect={act(() => onMove(kind, at, count, at + count + 1))} /> : null}
      {sep}
      {clear}
      <MenuRow label={count >= all ? "Delete table" : count > 1 ? `Delete ${count} ${noun}s` : `Delete ${noun}`} danger icon={<MenuGlyph name="trash" />} hint={keyHint("Mod+Backspace")} onSelect={act(() => onDelete(kind, at, count))} />
    </>
  ));
}
