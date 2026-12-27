// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Einfache Tabellen in einer Seite der iPhone-App (gezeichnet in App/Screens/PageTable.swift). Im Text ist eine Tabelle ein
// einziges Zeichen, ihr Inhalt läuft daneben: Beim Schreiben in eine Zelle geht nur deren Zeile zur Hülle, auch bei tausend
// Zellen. Geändert wird mit denselben Befehlen wie im Browser (packages/core, editor/commands/table.ts).
import { blockCommands as cmd, type Block, type EditorFocus, type RichText, type WorkspaceStore } from "@based/core";
import { nativeRuns, type NativeRun } from "./pageText.js";

/** Zeile einer Tabelle. Ohne `id` hat sie noch keinen eigenen Record; fehlende Zellen am Ende sind leer. */
export interface NativeTableRow { id?: string; cells: NativeRun[][]; /** Farbe je Zelle, sonst gilt die der Spalte; „default“ heißt keine. */ colors?: (string | null)[] }
/** Ab Zeile `at` fallen `gone` weg, `rows` kommen. Alles andere gilt für die ganze Tabelle. */
export interface TablePatch {
  id: string; first?: true; cols: number; headerRow?: true; headerColumn?: true; /** Breite je Spalte in Punkten. */ widths?: number[]; /** Farbe je Spalte. */ colors?: (string | null)[];
  at: number; gone: number; rows: NativeTableRow[];
}
/** Zelle, in der weitergeschrieben wird. */
export interface NativeCellPlace { id: string; row: number; col: number }
/**
 * `row` zählt, wie die Hülle die Tabelle gerade zeigt; `rid` ist die Kennung dieser Zeile und gilt zuerst. Alte Tabellen haben
 * keine: Dann sagt `was`, was in der Zeile stand, als die Hand dort war, und `rows`, wie viele es waren.
 */
type RowPlace = { row: number; rid?: string; was?: string[]; rows?: number };
export type TableEdit =
  | RowPlace & { op: "cell"; id: string; col: number; /** So viele Spalten hatte die Tabelle, als die Hand dort war. */ cols?: number; text: string }
  | RowPlace & { op: "table"; id: string; do: "row" | "column" | "deleteRow" | "deleteColumn" | "headerRow" | "headerColumn" | "delete" | "leave"; col: number; cols?: number; /** Die Tastatur steht in dieser Tabelle und soll dort bleiben. */ write?: true }
  | RowPlace & { op: "table"; id: string; do: "color"; /** Fehlt sie, kommt die Farbe weg. */ color?: string; /** Statt der einen Zelle. */ whole?: "row" | "column"; col: number; cols?: number; write?: true };

const rowBlocks = (store: WorkspaceStore, id: string) => store.children("b:" + id).map((c) => store.blocks.get(c)!).filter((b) => b.type === "tableRow" && b.trashedAt === undefined);
const cellsOf = (cells: readonly RichText[] | undefined) => (cells ?? []).map((c) => nativeRuns(c).map((r) => ({ ...r, t: r.t.replaceAll(cmd.FLAT_BREAK, "\n") })));
const some = (colors: readonly (string | null)[] | undefined) => (colors?.some((c) => c && c !== "default") ? { colors: colors.map((c) => (c === "default" ? null : c)) } : {});

interface Held { block: Block; from: Block[]; head: string; rows: NativeTableRow[] }

/** Was die Hülle von den Tabellen einer Seite schon hat. */
export class PageTables {
  private held = new Map<string, Held>();
  /** Zeilen, deren Record sich nicht geändert hat, werden nicht neu gelesen. */
  private made = new WeakMap<Block, NativeTableRow>();
  constructor(private readonly store: WorkspaceStore) {}

  /** `ids`: die Tabellen, die jetzt in der Seite stehen. */
  patches(ids: readonly string[], first = false): TablePatch[] {
    if (first) this.held.clear();
    else if (this.held.size) { const now = new Set(ids); for (const id of [...this.held.keys()]) if (!now.has(id)) this.held.delete(id); }
    return ids.flatMap((id) => this.patch(id) ?? []);
  }

  private patch(id: string): TablePatch | undefined {
    const block = this.store.blocks.get(id)!, from = rowBlocks(this.store, id), old = this.held.get(id);
    if (old && old.block === block && old.from.length === from.length && from.every((b, i) => b === old.from[i])) return undefined;
    const model = cmd.tableModel(this.store, id)!, p = block.props ?? {};
    // Alte Tabellen ohne eigene Zeilen, und die ganz leere: Eine Zeile zum Schreiben steht immer da.
    const rows = from.length ? from.map((b) => this.row(b)) : model.rows.length ? model.rows.map((r) => ({ cells: cellsOf(r.cells) })) : [{ cells: [] }];
    const widths = p.tableColumnWidths?.length === model.cols && p.tableColumnWidths.every((w) => w > 0) ? { widths: p.tableColumnWidths } : {};
    const head = { cols: model.cols, ...(model.header ? { headerRow: true as const } : {}), ...(p.tableHeaderColumn === true ? { headerColumn: true as const } : {}), ...widths, ...some(p.tableColumnColors) };
    const key = JSON.stringify(head), before = old?.rows ?? [];
    const same = (a: NativeTableRow, b: NativeTableRow) => a === b || JSON.stringify(a) === JSON.stringify(b);
    let at = 0, tail = 0;
    while (at < rows.length && at < before.length && same(rows[at]!, before[at]!)) at++;
    while (tail < rows.length - at && tail < before.length - at && same(rows[rows.length - 1 - tail]!, before[before.length - 1 - tail]!)) tail++;
    this.held.set(id, { block, from, head: key, rows });
    const gone = before.length - at - tail, come = rows.slice(at, rows.length - tail);
    if (old && old.head === key && !gone && !come.length) return undefined;
    return { id, ...(old ? {} : { first: true as const }), ...head, at, gone, rows: come };
  }

  private row(b: Block): NativeTableRow {
    let made = this.made.get(b);
    if (!made) this.made.set(b, made = { id: b.id, cells: cellsOf(b.props?.cells), ...(b.props?.cellColors?.some((c) => c) ? { colors: b.props.cellColors } : {}) });
    return made;
  }
}

/** Eine Zeile ohne Kennung: Steht dort noch, was die Hand sah? Sonst die einzige, in der es jetzt steht, oder keine (-1). Hat die Tabelle gar keine mehr, ist es ihre erste. */
export function unnamedRow(m: cmd.TableModel, e: RowPlace): number {
  const { was } = e;
  if (!m.rows.length) return 0;
  if (!was) return e.row;
  const same = (r: cmd.TableModel["rows"][number] | undefined) => !!r && Array.from({ length: Math.max(r.cells.length, was.length) }, (_, i) => cmd.runsOf(r.cells[i]).map((run) => run.t).join("") === (was[i] ?? "")).every(Boolean);
  if (m.rows.length === (e.rows ?? m.rows.length) && same(m.rows[e.row])) return e.row;
  const hits = m.rows.flatMap((r, i) => (same(r) ? [i] : []));
  return hits.length === 1 ? hits[0]! : -1;
}

/** Führt aus, was in der Tabelle geschah. Zurück kommt, wo es weitergeht: in einer Zelle oder im Text darunter. */
export function editTable(store: WorkspaceStore, e: TableEdit): { cell?: NativeCellPlace; focus?: EditorFocus | undefined } {
  const { id, col } = e, m = cmd.tableModel(store, id);
  if (!m) return {};
  const row = e.rid === undefined ? unnamedRow(m, e) : m.rows.findIndex((r) => r.id === e.rid);
  // Die Zeile gibt es nicht mehr, oder niemand weiß, welche es ist: Ein anderes Gerät hat die Tabelle geändert.
  if (row < 0 && !(e.op === "table" && /^(header|delete$|leave)/.test(e.do))) return {};
  // Spalten haben keine Kennung: Sind es andere geworden, stünde an dieser Stelle womöglich eine fremde Zelle.
  if (e.cols !== undefined && e.cols !== m.cols && !(e.op === "table" && /^(header|delete$|leave|row$|deleteRow)/.test(e.do))) return {};
  if (e.op === "cell") {
    store.atomic("Edit table", () => {
      if (!m.rows.length && e.text) cmd.addTableRow(store, id);
      cmd.setTableCell(store, id, row, col, e.text);
    });
    return {};
  }
  const stay = (r: number, c: number) => {
    const now = cmd.tableModel(store, id);
    return e.write && now ? { cell: { id, row: Math.max(0, Math.min(r, now.rows.length - 1)), col: Math.max(0, Math.min(c, now.cols - 1)) } } : {};
  };
  switch (e.do) {
    case "row": cmd.addTableRow(store, id, m.rows.length ? row : undefined); return stay(row + 1, col);
    case "column": cmd.addTableColumn(store, id, col); return stay(row, col + 1);
    case "deleteRow": cmd.deleteTableRow(store, id, row); return stay(row, col);
    case "deleteColumn": cmd.deleteTableColumn(store, id, col); return stay(row, col);
    case "headerRow": cmd.setBlockProps(store, [id], { tableHeaderRow: !m.header }, "Header row"); return stay(row, col);
    case "headerColumn": cmd.setBlockProps(store, [id], { tableHeaderColumn: store.blocks.get(id)!.props?.tableHeaderColumn !== true }, "Header column"); return stay(row, col);
    case "color": {
      if (!m.rows.length) cmd.addTableRow(store, id);
      cmd.setTableColor(store, id, row, col, e.color, e.whole);
      return stay(row, col);
    }
    case "delete": return { focus: cmd.deleteBlocks(store, [id]) };
    case "leave": {
      const next = cmd.nextVisible(store, id), text = next && cmd.isTextBlock(store.blocks.get(next)) ? next : undefined;
      return { focus: text ? { blockId: text, offset: 0 } : cmd.insertBlock(store, { after: id }, "text") };
    }
  }
}
