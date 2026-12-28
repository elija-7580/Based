// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Einfache Tabelle, Bedienung wie in Notion: ganze Zeilen und Spalten einfügen, verschieben, duplizieren, löschen; Bereiche
// leeren, färben, kopieren und einfügen; Breiten und Kopfzeilen. Das Format bleibt das von `table.ts` (nur vorhandene
// Felder). Jeder Befehl ist ein Undo-Schritt und gibt `false` zurück, wenn es nichts zu tun gab. Zählung ab 0.
import type { BlockProps, RichText } from "../../model/records.js";
import type { ImportedBlock } from "../../interop/clipboard.js";
import type { Tx, WorkspaceStore } from "../../store/store.js";
import { sortKeys } from "../../store/pages.js";
import { create } from "./blocks.js";
import { parsePaste, type PasteContent, type PasteOptions } from "./paste.js";
import { tableModel, type TableModel } from "./table.js";
import { blockText, hasMark, runsLength, runsOf, setMark, type MarkKey, type Run } from "./text.js";
import { liveChildren } from "./tree.js";

/** Bereich aus Zellen, beide Enden gehören dazu. */
export interface TableRect { top: number; left: number; bottom: number; right: number }
type Color = NonNullable<BlockProps["color"]>;

/** Schmaler wird keine Spalte (CSS-Pixel). */
export const TABLE_COLUMN_MIN = 48;
/** Mehr nimmt eine einfache Tabelle beim Einfügen nicht an; dafür gibt es Datenbanken. */
export const TABLE_PASTE_MAX = { rows: 1000, cols: 100 } as const;

const rowIDs = (store: WorkspaceStore, tableId: string) => liveChildren(store, tableId).filter((id) => store.blocks.get(id)?.type === "tableRow");
const emptyRow = (cols: number): RichText[] => Array.from({ length: cols }, () => "");
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Eine alte flache oder ganz leere Tabelle bekommt ihre Zeilen, sonst bleibt alles stehen. */
function withRows(store: WorkspaceStore, tx: Tx, tableId: string, m: TableModel): string[] {
  const ids = rowIDs(store, tableId);
  if (ids.length) return ids;
  const rows = m.rows.length ? m.rows.map((r) => r.cells) : [emptyRow(m.cols)];
  const keys = sortKeys(store, "b:" + tableId, { kind: "end" }, rows.length);
  const made = rows.map((cells, i) => create(store, tx, "tableRow", "b:" + tableId, keys[i]!, [], { cells }));
  tx.update(tableId, (x) => {
    const p: Record<string, unknown> = { ...(x.props ?? {}), tableColumns: m.cols };
    delete p.cells;
    x.props = p as BlockProps;
  });
  return made;
}

/** Ein Schritt an der Tabelle; `f` sagt, ob sich etwas geändert hat. */
function edit(store: WorkspaceStore, tableId: string, name: string, f: (tx: Tx, m: TableModel, rows: string[]) => void, may: (m: TableModel) => boolean = () => true, coalesce?: string): boolean {
  const m = tableModel(store, tableId);
  if (!m || !may(m)) return false;
  // Nicht an `store.revision` ablesen: in `atomic` (Agenten) steht sie bis zum Ende still
  return store.transact(name, (tx) => { f(tx, m, withRows(store, tx, tableId, m)); return tx.order.length > 0; }, coalesce ? { coalesce } : {});
}

const setProps = (tx: Tx, id: string, patch: Record<string, unknown>) => tx.update(id, (x) => {
  const p: Record<string, unknown> = { ...(x.props ?? {}), ...patch };
  for (const k of Object.keys(patch)) if (p[k] === undefined) delete p[k];
  x.props = p as BlockProps;
});

const inside = (n: number, at: number, count: number) => Number.isInteger(at) && Number.isInteger(count) && at >= 0 && count >= 1 && at + count <= n;
/** Reihenfolge nach dem Verschieben von `count` ab `from` vor die Stelle `to` (gezählt vor dem Verschieben). */
const moved = (n: number, from: number, count: number, to: number): number[] => {
  const all = Array.from({ length: n }, (_, i) => i), block = all.slice(from, from + count);
  return [...all.slice(0, to).filter((i) => !block.includes(i)), ...block, ...all.slice(to).filter((i) => !block.includes(i))];
};

/**
 * Spalten neu ordnen: `order` nennt je neuer Spalte ihre alte Nummer oder `null` für eine leere. Inhalt, Farben und Breiten
 * gehen mit.
 */
function columns(store: WorkspaceStore, tableId: string, name: string, order: (m: TableModel) => (number | null)[] | undefined): boolean {
  const m0 = tableModel(store, tableId), next = m0 && order(m0);
  if (!next?.length || (next.length === m0!.cols && next.every((c, i) => c === i))) return false;
  return edit(store, tableId, name, (tx, m, rows) => {
    const pick = <T,>(old: readonly T[] | undefined, none: T): T[] => next.map((c) => (c === null ? none : old?.[c] ?? none));
    const colored = (old: readonly (string | null)[] | undefined) => { const c = pick(old, null); return c.some((x) => x) ? c : undefined; };
    for (const id of rows) {
      const p = tx.block(id)!.props;
      setProps(tx, id, { cells: pick(p?.cells, ""), ...(p?.cellColors ? { cellColors: colored(p.cellColors) } : {}) });
    }
    const p = store.blocks.get(tableId)!.props;
    const old = p?.tableColumnWidths?.length === m.cols ? p.tableColumnWidths : undefined;
    // Eine neue Spalte ist so breit wie ihre Nachbarin
    const widths = old && next.map((c, i) => old[c ?? next.slice(0, i).findLast((x) => x !== null) ?? next.find((x) => x !== null) ?? 0]!);
    setProps(tx, tableId, {
      tableColumns: next.length,
      ...(p?.tableColumnWidths ? { tableColumnWidths: widths } : {}), ...(p?.tableColumnColors ? { tableColumnColors: colored(p.tableColumnColors) } : {}),
    });
  });
}

// MARK: Zeilen

/** `count` leere Zeilen vor Zeile `at` (am Ende: Zahl der Zeilen). */
export function insertTableRows(store: WorkspaceStore, tableId: string, at: number, count = 1): boolean {
  return edit(store, tableId, count === 1 ? "Add row" : "Add rows", (tx, m, rows) => {
    const next = rows[at], keys = sortKeys(store, "b:" + tableId, next ? { kind: "before", id: next } : { kind: "end" }, count);
    for (const sk of keys) create(store, tx, "tableRow", "b:" + tableId, sk, [], { cells: emptyRow(m.cols) });
  }, (m) => Number.isInteger(at) && at >= 0 && at <= Math.max(1, m.rows.length) && count >= 1);
}

/** Zeilen löschen; mindestens eine bleibt. */
export function deleteTableRows(store: WorkspaceStore, tableId: string, from: number, count = 1): boolean {
  return edit(store, tableId, count === 1 ? "Delete row" : "Delete rows", (tx, _m, rows) => store.deleteBlocksIn(tx, rows.slice(from, from + count)),
    (m) => inside(m.rows.length, from, count) && count < m.rows.length);
}

/** Zeilen vor die Zeile `to` setzen (gezählt vor dem Verschieben, am Ende: Zahl der Zeilen). Jede behält ihren Record. */
export function moveTableRows(store: WorkspaceStore, tableId: string, from: number, count: number, to: number): boolean {
  return edit(store, tableId, count === 1 ? "Move row" : "Move rows", (tx, _m, rows) => {
    const block = rows.slice(from, from + count), next = rows[to];
    const keys = sortKeys(store, "b:" + tableId, next ? { kind: "before", id: next } : { kind: "end" }, count, new Set(block));
    block.forEach((id, i) => tx.update(id, (x) => { x.sk = keys[i]!; }));
  }, (m) => inside(m.rows.length, from, count) && to >= 0 && to <= m.rows.length && (to < from || to > from + count));
}

/** Kopien direkt unter den Zeilen, mit Farben. */
export function duplicateTableRows(store: WorkspaceStore, tableId: string, from: number, count = 1): boolean {
  return edit(store, tableId, count === 1 ? "Duplicate row" : "Duplicate rows", (tx, _m, rows) => {
    const keys = sortKeys(store, "b:" + tableId, { kind: "after", id: rows[from + count - 1]! }, count);
    rows.slice(from, from + count).forEach((id, i) => {
      const { cells, cellColors } = tx.block(id)!.props ?? {};
      create(store, tx, "tableRow", "b:" + tableId, keys[i]!, [], { cells: structuredClone(cells ?? []), ...(cellColors ? { cellColors: [...cellColors] } : {}) });
    });
  }, (m) => inside(m.rows.length, from, count));
}

// MARK: Spalten

/** `count` leere Spalten vor Spalte `at` (am Ende: Zahl der Spalten). */
export function insertTableColumns(store: WorkspaceStore, tableId: string, at: number, count = 1): boolean {
  return columns(store, tableId, count === 1 ? "Add column" : "Add columns", (m) => (Number.isInteger(at) && at >= 0 && at <= m.cols && count >= 1
    ? Array.from({ length: m.cols }, (_, i): number | null => i).toSpliced(at, 0, ...Array.from({ length: count }, () => null)) : undefined));
}

/** Spalten löschen; mindestens eine bleibt. */
export function deleteTableColumns(store: WorkspaceStore, tableId: string, from: number, count = 1): boolean {
  return columns(store, tableId, count === 1 ? "Delete column" : "Delete columns", (m) => (inside(m.cols, from, count) && count < m.cols
    ? Array.from({ length: m.cols }, (_, i) => i).toSpliced(from, count) : undefined));
}

/** Spalten vor die Spalte `to` setzen (gezählt vor dem Verschieben, am Ende: Zahl der Spalten). */
export function moveTableColumns(store: WorkspaceStore, tableId: string, from: number, count: number, to: number): boolean {
  return columns(store, tableId, count === 1 ? "Move column" : "Move columns", (m) => (inside(m.cols, from, count) && to >= 0 && to <= m.cols ? moved(m.cols, from, count, to) : undefined));
}

/** Kopien rechts daneben, mit Farben und Breite. */
export function duplicateTableColumns(store: WorkspaceStore, tableId: string, from: number, count = 1): boolean {
  return columns(store, tableId, count === 1 ? "Duplicate column" : "Duplicate columns", (m) => {
    if (!inside(m.cols, from, count)) return undefined;
    const all = Array.from({ length: m.cols }, (_, i) => i);
    return all.toSpliced(from + count, 0, ...all.slice(from, from + count));
  });
}

/**
 * Breite je Spalte in CSS-Pixeln; `undefined`: wieder nach Inhalt. Gilt immer für alle Spalten zugleich, eine unvollständige
 * Liste lehnen auch die Apps ab.
 */
export function setTableWidths(store: WorkspaceStore, tableId: string, widths: readonly number[] | undefined): boolean {
  const m = tableModel(store, tableId);
  if (!m || (widths && (widths.length !== m.cols || widths.some((w) => !Number.isFinite(w))))) return false;
  const next = widths?.map((w) => Math.max(TABLE_COLUMN_MIN, Math.round(w)));
  if (same(next, store.blocks.get(tableId)!.props?.tableColumnWidths)) return false;
  store.transact("Column width", (tx) => setProps(tx, tableId, { tableColumnWidths: next }));
  return true;
}

/** Kopfzeile oder Kopfspalte ein- und ausschalten. */
export function setTableHeader(store: WorkspaceStore, tableId: string, which: "row" | "column", on: boolean): boolean {
  const t = store.blocks.get(tableId), key = which === "row" ? "tableHeaderRow" : "tableHeaderColumn";
  if (t?.type !== "table" || (t.props?.[key] === true) === on) return false;
  store.transact(which === "row" ? "Header row" : "Header column", (tx) => setProps(tx, tableId, { [key]: on ? true : which === "row" ? false : undefined }));
  return true;
}

// MARK: Zellen

/** Bereich auf die Tabelle begrenzt, Ecken geordnet. */
export function clampTableRect(m: Pick<TableModel, "cols" | "rows">, r: TableRect): TableRect {
  const row = (n: number) => Math.max(0, Math.min(Math.max(0, m.rows.length - 1), n)), col = (n: number) => Math.max(0, Math.min(m.cols - 1, n));
  return { top: Math.min(row(r.top), row(r.bottom)), bottom: Math.max(row(r.top), row(r.bottom)), left: Math.min(col(r.left), col(r.right)), right: Math.max(col(r.left), col(r.right)) };
}

const writeCells = (tx: Tx, id: string, cols: number, at: (col: number, old: RichText) => RichText) => {
  const old = tx.block(id)!.props?.cells ?? [], next = Array.from({ length: cols }, (_, j) => at(j, old[j] ?? ""));
  if (!same(old, next)) setProps(tx, id, { cells: next });
};

/** Inhalt einer Zelle mit Formatierung setzen. Mit `coalesce` ist Tippen in einer Zelle ein Undo-Schritt. */
export function setTableCellRuns(store: WorkspaceStore, tableId: string, row: number, col: number, runs: readonly Run[], opts: { coalesce?: boolean } = {}): boolean {
  const m = tableModel(store, tableId), next = blockText(runs) ?? "";
  if (!m || col < 0 || col >= m.cols || row < 0 || row >= Math.max(1, m.rows.length)) return false;
  if (same(blockText(runsOf(m.rows[row]?.cells[col])) ?? "", next)) return false;
  return edit(store, tableId, "Edit table", (tx, _m, rows) => writeCells(tx, rows[row]!, m.cols, (j, old) => (j === col ? next : old)), undefined, opts.coalesce ? `cell:${tableId}:${row}:${col}` : undefined);
}

/** Inhalt eines Bereichs, Zeile für Zeile. */
export function tableCells(store: WorkspaceStore, tableId: string, rect: TableRect): RichText[][] {
  const m = tableModel(store, tableId);
  if (!m) return [];
  const r = clampTableRect(m, rect);
  return m.rows.slice(r.top, r.bottom + 1).map((x) => x.cells.slice(r.left, r.right + 1));
}

/** Inhalt eines Bereichs leeren; Farben bleiben. */
export function clearTableCells(store: WorkspaceStore, tableId: string, rect: TableRect): boolean {
  return edit(store, tableId, "Clear contents", (tx, m, rows) => {
    const r = clampTableRect(m, rect);
    for (const id of rows.slice(r.top, r.bottom + 1)) writeCells(tx, id, m.cols, (j, old) => (j >= r.left && j <= r.right ? "" : old));
  }, (m) => m.rows.length > 0);
}

/**
 * Bereich färben, ohne Farbe wieder wie das Papier. Reicht er über alle Zeilen, steht die Farbe an den Spalten (dann gilt sie
 * auch für Zeilen, die später dazukommen), sonst an den Zellen.
 */
export function colorTableCells(store: WorkspaceStore, tableId: string, rect: TableRect, color: Color | undefined, opts: { columns?: boolean } = {}): boolean {
  const own = color === "default" ? undefined : color;
  return edit(store, tableId, "Table color", (tx, m, rows) => {
    const r = clampTableRect({ cols: m.cols, rows: rows as unknown as TableModel["rows"] }, rect), hit = (j: number) => j >= r.left && j <= r.right;
    const paint = (id: string, key: "cellColors" | "tableColumnColors", at: (j: number, old: string | null) => string | null) => {
      const old = tx.block(id)!.props?.[key], next = Array.from({ length: m.cols }, (_, j) => at(j, old?.[j] ?? null)), some = next.some((c) => c !== null);
      if (some ? !same(old, next) : old?.some((c) => c !== null)) setProps(tx, id, { [key]: next });
    };
    if (opts.columns) {
      paint(tableId, "tableColumnColors", (j, old) => (hit(j) ? own ?? null : old));
      for (const id of rows) paint(id, "cellColors", (j, old) => (hit(j) ? null : old));
      return;
    }
    const cols = store.blocks.get(tableId)!.props?.tableColumnColors;
    for (const id of rows.slice(r.top, r.bottom + 1)) paint(id, "cellColors", (j, old) => (hit(j) ? own ?? (cols?.[j] && cols[j] !== "default" ? "default" : null) : old));
  });
}

/**
 * Ein Raster ab der Zelle oben links von `rect` einsetzen. Ragt es hinaus, wächst die Tabelle. Ist der Bereich ein Vielfaches
 * des Rasters (eine Zelle auf viele), wird es wiederholt. Zurück kommt, was jetzt gefüllt ist.
 */
export function pasteTableCells(store: WorkspaceStore, tableId: string, rect: TableRect, grid: readonly (readonly RichText[])[]): TableRect | undefined {
  const m = tableModel(store, tableId), h = Math.min(grid.length, TABLE_PASTE_MAX.rows), w = Math.min(Math.max(0, ...grid.map((r) => r.length)), TABLE_PASTE_MAX.cols);
  if (!m || !h || !w) return undefined;
  const r = clampTableRect(m, rect), high = r.bottom - r.top + 1, wide = r.right - r.left + 1;
  const down = high > h && high % h === 0 ? high : h, across = wide > w && wide % w === 0 ? wide : w;
  const out = { top: r.top, left: r.left, bottom: r.top + down - 1, right: r.left + across - 1 };
  store.atomic("Paste into table", () => {
    const rows = Math.max(1, m.rows.length);
    if (out.right >= m.cols) insertTableColumns(store, tableId, m.cols, out.right + 1 - m.cols);
    if (out.bottom >= rows) insertTableRows(store, tableId, m.rows.length, out.bottom + 1 - rows);
    edit(store, tableId, "Paste into table", (tx, now, ids) => {
      for (let i = out.top; i <= out.bottom; i++) writeCells(tx, ids[i]!, now.cols, (j, old) => (j >= out.left && j <= out.right ? grid[(i - out.top) % h]![(j - out.left) % w] ?? "" : old));
    });
  });
  return out;
}

// MARK: Zwischenablage

/** Zellen für andere Tabellen in Based (neben text/html und text/plain): Erwähnungen und Farben im Text bleiben. */
export const TABLE_CLIPBOARD_MIME = "application/x-based-cells";
const isRichText = (v: unknown): v is RichText => typeof v === "string" || (Array.isArray(v) && v.every((r) => typeof (r as { t?: unknown } | null)?.t === "string"));

/** Einziger Inhalt eine Tabelle? Text darum herum (eine ganze Seite) ist kein Raster. */
function onlyTable(blocks: readonly ImportedBlock[]): RichText[][] | undefined {
  const full = blocks.filter((b) => b.type !== "text" || b.text.some((r) => r.t.trim()) || b.children.length);
  return full.length === 1 && full[0]!.type === "table" ? full[0]!.children.map((r) => [...(r.props.cells ?? [])]) : undefined;
}

/** Text mit Tabs, wie Excel und Google Sheets ihn schreiben: Nur ein Feld, das mit `"` anfängt, ist eingefasst. */
function tabbed(text: string): string[][] {
  const rows: string[][] = [[]];
  let i = 0;
  for (;;) {
    let field = "";
    const quoted = text[i] === '"' && /^"(?:[^"]|"")*"(?=[\t\n]|$)/.exec(text.slice(i))?.[0];
    if (quoted) { field = quoted.slice(1, -1).replaceAll('""', '"'); i += quoted.length; }
    else while (i < text.length && text[i] !== "\t" && text[i] !== "\n") field += text[i++];
    rows[rows.length - 1]!.push(field);
    if (i >= text.length) return rows;
    if (text[i++] === "\n") rows.push([]);
  }
}

/** Steht in der Zwischenablage ein Raster (Based, Excel, Google Sheets, Notion, Markdown-Tabelle)? Sonst `undefined`. */
export function parseTableCells(content: PasteContent & { cells?: string | undefined }, opts: PasteOptions = {}): RichText[][] | undefined {
  if (content.plainOnly) return undefined;
  if (content.cells) {
    try {
      const v: unknown = JSON.parse(content.cells);
      if (Array.isArray(v) && v.length && v.every((r) => Array.isArray(r) && r.every(isRichText))) return v as RichText[][];
    } catch { /* nicht unsere: dann das, was sonst noch da ist */ }
  }
  const text = (content.text ?? "").replace(/\r\n?/g, "\n");
  if (content.html || /^\s*\|.*\|\s*\n\s*\|[\s:|-]+\|/.test(text)) {
    const grid = onlyTable(parsePaste(content, opts));
    if (grid) return grid;
  }
  return text.includes("\t") ? tabbed(text.replace(/\n$/, "")) : undefined;
}

const escapeHTML = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/\n/g, "<br>");
function runHTML(r: Run): string {
  let s = escapeHTML(r.t);
  if (r.m.c) s = `<code>${s}</code>`;
  if (r.m.s) s = `<s>${s}</s>`;
  if (r.m.u) s = `<u>${s}</u>`;
  if (r.m.i) s = `<em>${s}</em>`;
  if (r.m.b) s = `<strong>${s}</strong>`;
  return typeof r.m.link === "string" ? `<a href="${escapeHTML(r.m.link)}">${s}</a>` : s;
}

/** Text einer Zelle (oder ein Stück davon) als HTML für die Zwischenablage. */
export const inlineHTML = (text: RichText | undefined): string => runsOf(text).map(runHTML).join("");

/** Zwischenablage als Text für eine Zelle: Formatierung und Links bleiben, Absätze und Listenpunkte werden Zeilen. */
export function parseCellText(content: PasteContent, opts: PasteOptions = {}): Run[] {
  const plain = (content.text ?? "").replace(/\r\n?/g, "\n");
  if (content.plainOnly || !content.html) return content.text ? [{ t: plain, m: {} }] : [];
  const lines: Run[][] = [];
  const walk = (blocks: readonly ImportedBlock[]) => {
    for (const b of blocks) {
      if (b.type === "tableRow") lines.push((b.props.cells ?? []).flatMap((c, i): Run[] => (i ? [{ t: "  ", m: {} }, ...runsOf(c)] : runsOf(c))));
      else if (b.text.length || !b.children.length) lines.push([...b.text]);
      walk(b.children);
    }
  };
  walk(parsePaste({ html: content.html }, opts));
  const runs = lines.flatMap((l, i): Run[] => (i ? [{ t: "\n", m: {} }, ...l] : l));
  return runs.some((r) => r.t.trim()) ? runs : plain ? [{ t: plain, m: {} }] : [];
}

/** Zellen für die Zwischenablage: Text mit Tabs (Excel, Sheets), HTML-Tabelle und die eigene Form. */
export function copyTableCells(grid: readonly (readonly RichText[])[], opts: { header?: boolean } = {}): { text: string; html: string; cells: string } {
  const plain = (c: RichText) => runsOf(c).map((r) => r.t).join("");
  const quoted = (s: string) => (/[\t\n"]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);
  const alone = grid.length === 1 && grid[0]!.length === 1;
  const row = (r: readonly RichText[], tag: string) => `<tr>${r.map((c) => `<${tag}>${inlineHTML(c)}</${tag}>`).join("")}</tr>`;
  return {
    text: alone ? plain(grid[0]![0]!) : grid.map((r) => r.map((c) => quoted(plain(c))).join("\t")).join("\n"),
    html: `<table><tbody>${grid.map((r, i) => row(r, opts.header && i === 0 ? "th" : "td")).join("")}</tbody></table>`,
    cells: JSON.stringify(grid),
  };
}

/** Fett, Kursiv & Co. für einen Bereich umschalten: Ist alles schon so, fällt es weg, sonst gilt es überall. */
export function formatTableCells(store: WorkspaceStore, tableId: string, rect: TableRect, mark: Exclude<MarkKey, "color" | "link">): boolean {
  const cells = tableCells(store, tableId, rect).flat().map((c) => runsOf(c)).filter((r) => r.length);
  const on = !cells.every((r) => hasMark(r, 0, runsLength(r), mark));
  return edit(store, tableId, "Format", (tx, m, rows) => {
    const r = clampTableRect(m, rect);
    for (const id of rows.slice(r.top, r.bottom + 1)) writeCells(tx, id, m.cols, (j, old) => (j >= r.left && j <= r.right ? blockText(setMark(runsOf(old), 0, runsLength(runsOf(old)), mark, on || undefined)) ?? "" : old));
  }, () => cells.length > 0);
}
