// BSD-407 Teil 3: einfache Tabelle im Block-Editor auf dem gemeinsamen Format (wie Swift, BlockNote-Mapping und alle
// Importer): Block `table` mit `tableColumns`, `tableHeaderRow`, `tableHeaderColumn`, `tableColumnWidths`; jede Zeile ein
// Kind-Block `tableRow` mit `cells` (RichText je Spalte) und `cellColors`. Bis Teil 2 schrieb der Block-Editor die Zellen
// flach in `table.props.cells`; solche Tabellen werden gelesen und beim ersten Bearbeiten in Zeilen-Records überführt
// (nichts geht verloren). Zellen werden als Klartext bearbeitet, Formatierung außerhalb der Änderung bleibt.
import type { Block, BlockProps, RichText } from "../../model/records.js";
import type { Tx, WorkspaceStore } from "../../store/store.js";
import { sortKeys } from "../../store/pages.js";
import { create, type Focus } from "./blocks.js";
import { blockText, editPlainText, runsOf } from "./text.js";
import { liveChildren } from "./tree.js";

export interface TableModel {
  cols: number;
  /** Zeilen; `id` fehlt bei einer alten flachen Tabelle (noch ohne Zeilen-Records). */
  rows: { id?: string; cells: RichText[] }[];
  header: boolean;
}

const rowIDs = (store: WorkspaceStore, tableId: string) => liveChildren(store, tableId).filter((id) => store.blocks.get(id)?.type === "tableRow");

/** Tabelle lesen: Zeilen-Records, sonst die alte flache Form `props.cells`. */
export function tableModel(store: WorkspaceStore, tableId: string): TableModel | undefined {
  const t = store.blocks.get(tableId);
  if (t?.type !== "table") return undefined;
  const p = t.props ?? {};
  const ids = rowIDs(store, tableId);
  let rows: TableModel["rows"];
  if (ids.length > 0) rows = ids.map((id) => ({ id, cells: [...(store.blocks.get(id)!.props?.cells ?? [])] }));
  else if (Array.isArray(p.cells) && p.cells.length > 0) {
    const n = Math.max(1, p.tableColumns ?? 1);
    rows = [];
    for (let i = 0; i < p.cells.length; i += n) rows.push({ cells: p.cells.slice(i, i + n) });
  } else rows = [];
  const cols = Math.max(p.tableColumns ?? 0, ...rows.map((r) => r.cells.length), 1);
  for (const r of rows) while (r.cells.length < cols) r.cells.push("");
  return { cols, rows, header: p.tableHeaderRow === true };
}

/** Neue einfache Tabelle (Slash „Simple table“): 2 × 2 mit Kopfzeile. */
export function tableProps(cols = 2): BlockProps {
  return { tableColumns: cols, tableHeaderRow: true };
}

/** Eine Spalte kommt an Stelle `at` dazu (`add`) oder fällt weg. */
interface Shift { at: number; add: boolean }

/** Breiten und Farben zählen nach Spalten: Sie rücken mit, sonst gehörten sie danach zur Nachbarin. */
function shifted(props: BlockProps | undefined, keys: readonly ("cellColors" | "tableColumnWidths" | "tableColumnColors")[], shift: Shift | undefined): Partial<BlockProps> {
  const out: Record<string, unknown> = {};
  if (shift) for (const k of keys) {
    const old = props?.[k] as unknown[] | undefined;
    if (!old || (shift.add ? shift.at > old.length : shift.at >= old.length)) continue;
    // Eine Breite für jede: Die neue Spalte bekommt die ihrer Nachbarin.
    out[k] = old.toSpliced(shift.at, shift.add ? 0 : 1, ...(shift.add ? [k === "tableColumnWidths" ? old[Math.max(0, shift.at - 1)] : null] : []));
  }
  return out;
}

/** Zeilen-Records für eine Tabelle schreiben (Inhalt `rows`), alte flache Zellen und überzählige Zeilen entfernen. */
function writeRows(store: WorkspaceStore, tx: Tx, tableId: string, rows: RichText[][], cols: number, shift?: Shift) {
  const parent = "b:" + tableId;
  const existing = rowIDs(store, tableId);
  const extra = rows.length > existing.length ? sortKeys(store, parent, { kind: "end" }, rows.length - existing.length) : [];
  rows.forEach((cells, i) => {
    const norm = Array.from({ length: cols }, (_, k) => cells[k] ?? "");
    const id = existing[i];
    if (id) {
      const cur = store.blocks.get(id)!.props?.cells ?? [];
      if (JSON.stringify(cur) === JSON.stringify(norm)) return;
      tx.update(id, (x) => { x.props = { ...(x.props ?? {}), ...shifted(x.props, ["cellColors"], shift), cells: norm } as BlockProps; });
    } else create(store, tx, "tableRow", parent, extra[i - existing.length]!, [], { cells: norm });
  });
  if (existing.length > rows.length) store.deleteBlocksIn(tx, existing.slice(rows.length));
  tx.update(tableId, (x) => {
    const p: Record<string, unknown> = { ...(x.props ?? {}), ...shifted(x.props, ["tableColumnWidths", "tableColumnColors"], shift) };
    delete p.cells;
    p.tableColumns = cols;
    x.props = p as BlockProps;
  });
}

function change(store: WorkspaceStore, tableId: string, name: string, f: (m: TableModel) => { rows: RichText[][]; cols: number; shift?: Shift } | undefined, coalesce?: string): boolean {
  const m = tableModel(store, tableId);
  if (!m) return false;
  const next = f(m);
  if (!next) return false;
  store.transact(name, (tx) => writeRows(store, tx, tableId, next.rows, next.cols, next.shift), coalesce ? { coalesce } : {});
  return true;
}

/** Zelle (Zeile, Spalte) als Klartext setzen; Formatierung außerhalb der Änderung bleibt. Tippen in einer Zelle ist ein Undo-Schritt. */
export function setTableCell(store: WorkspaceStore, tableId: string, row: number, col: number, text: string): boolean {
  return change(store, tableId, "Edit table", (m) => {
    const r = m.rows[row];
    if (!r || col < 0 || col >= m.cols) return undefined;
    const old = runsOf(r.cells[col]);
    if (old.map((x) => x.t).join("") === text) return undefined;
    const rows = m.rows.map((x) => [...x.cells]);
    rows[row]![col] = blockText(editPlainText(old, text)) ?? "";
    return { rows, cols: m.cols };
  }, `cell:${tableId}:${row}:${col}`);
}

/** Zeile anlegen: am Ende, mit `after` hinter dieser Zeile. */
export function addTableRow(store: WorkspaceStore, tableId: string, after?: number): boolean {
  const m = after === undefined ? undefined : tableModel(store, tableId), above = m?.rows[after!]?.id;
  if (m && above && after! < m.rows.length - 1) {
    // Dazwischen kommt ein eigener Record; die Zeilen darunter behalten ihren.
    store.transact("Add row", (tx) => create(store, tx, "tableRow", "b:" + tableId, sortKeys(store, "b:" + tableId, { kind: "after", id: above }, 1)[0]!, [], { cells: Array.from({ length: m.cols }, () => "") }));
    return true;
  }
  return change(store, tableId, "Add row", (m) => ({ rows: m.rows.map((r) => r.cells).toSpliced(after === undefined ? m.rows.length : after + 1, 0, Array.from({ length: m.cols }, () => "")), cols: m.cols }));
}

/** Spalte anlegen: am Ende, mit `after` rechts von dieser. */
export function addTableColumn(store: WorkspaceStore, tableId: string, after?: number): boolean {
  return change(store, tableId, "Add column", (m) => {
    const at = after === undefined ? m.cols : Math.min(m.cols, after + 1);
    return { rows: (m.rows.length ? m.rows.map((r) => r.cells) : [Array.from({ length: m.cols }, () => "")]).map((c) => c.toSpliced(at, 0, "")), cols: m.cols + 1, shift: { at, add: true } };
  });
}

/** Zeile löschen (die letzte bleibt). */
export function deleteTableRow(store: WorkspaceStore, tableId: string, row: number): boolean {
  const m = tableModel(store, tableId);
  const id = m && m.rows.length > 1 ? m.rows[row]?.id : undefined;
  if (id) {
    // Zeilen-Record selbst löschen (die anderen behalten ihre ID)
    store.transact("Delete row", (tx) => store.deleteBlocksIn(tx, [id]));
    return true;
  }
  return change(store, tableId, "Delete row", (m) => (m.rows.length <= 1 || !m.rows[row] ? undefined : { rows: m.rows.filter((_, i) => i !== row).map((r) => r.cells), cols: m.cols }));
}

/** Spalte löschen (die letzte bleibt). */
export function deleteTableColumn(store: WorkspaceStore, tableId: string, col: number): boolean {
  return change(store, tableId, "Delete column", (m) => (m.cols <= 1 || col < 0 || col >= m.cols ? undefined : { rows: m.rows.map((r) => r.cells.filter((_, j) => j !== col)), cols: m.cols - 1, shift: { at: col, add: false } }));
}

/** Leeren Textblock in eine 2 × 2-Tabelle verwandeln oder dahinter einfügen (Slash „Simple table“). */
export function insertTable(store: WorkspaceStore, after: string, replace: boolean, cols = 2, rows = 2): Focus | undefined {
  const a = store.blocks.get(after);
  if (!a) return undefined;
  return store.transact("New table", (tx) => {
    let id: string;
    if (replace) {
      id = a.id;
      tx.update(id, (x) => { x.type = "table" as Block["type"]; delete x.text; x.props = tableProps(cols); });
    } else id = create(store, tx, "table", a.parent, sortKeys(store, a.parent, { kind: "after", id: a.id }, 1)[0]!, [], tableProps(cols));
    const keys = sortKeys(store, "b:" + id, { kind: "end" }, rows);
    for (let i = 0; i < rows; i++) create(store, tx, "tableRow", "b:" + id, keys[i]!, [], { cells: Array.from({ length: cols }, () => "") });
    return { blockId: id, selected: true } as Focus;
  });
}

/** Farbe einer Zelle: ihre eigene, sonst die ihrer Spalte. „default“ heißt ausdrücklich keine, auch in einer farbigen Spalte. */
export function tableCellColor(table: BlockProps | undefined, row: BlockProps | undefined, col: number): NonNullable<BlockProps["color"]> | undefined {
  const color = row?.cellColors?.[col] ?? table?.tableColumnColors?.[col];
  return color && color !== "default" ? color : undefined;
}

/**
 * Eine Zelle, ihre ganze Zeile oder ihre ganze Spalte färben; ohne Farbe wieder wie das Papier. Die Farbe einer Spalte
 * steht an der Tabelle und gilt auch für Zeilen, die später dazukommen; einzelne Farben darin fallen dabei weg.
 */
export function setTableColor(store: WorkspaceStore, tableId: string, row: number, col: number, color: NonNullable<BlockProps["color"]> | undefined, whole?: "row" | "column"): boolean {
  const m = tableModel(store, tableId);
  if (!m || col < 0 || col >= m.cols || (whole !== "column" && !m.rows[row])) return false;
  const own = color === "default" ? undefined : color, before = store.revision;
  const paint = (tx: Tx, id: string, key: "cellColors" | "tableColumnColors", at: (old: string | null, i: number) => string | null) => {
    const old = store.blocks.get(id)!.props?.[key], next = Array.from({ length: m.cols }, (_, i) => at(old?.[i] ?? null, i)), some = next.some((c) => c !== null);
    if (some ? JSON.stringify(next) === JSON.stringify(old) : !old?.some((c) => c !== null)) return;
    tx.update(id, (x) => { x.props = { ...(x.props ?? {}), [key]: next } as BlockProps; });
  };
  store.atomic("Table color", () => {
    // Eine alte flache Tabelle hat noch keine Zeilen, an denen eine Farbe stehen könnte.
    if (m.rows.length && !m.rows[0]!.id) change(store, tableId, "Table color", (old) => ({ rows: old.rows.map((r) => r.cells), cols: old.cols }));
    const ids = rowIDs(store, tableId);
    store.transact("Table color", (tx) => {
      if (whole === "column") {
        paint(tx, tableId, "tableColumnColors", (old, i) => (i === col ? own ?? null : old));
        for (const id of ids) paint(tx, id, "cellColors", (old, i) => (i === col ? null : old));
      } else {
        const columns = store.blocks.get(tableId)!.props?.tableColumnColors;
        paint(tx, ids[row]!, "cellColors", (old, i) => (whole === "row" || i === col ? own ?? (columns?.[i] && columns[i] !== "default" ? "default" : null) : old));
      }
    });
  });
  return store.revision !== before;
}
