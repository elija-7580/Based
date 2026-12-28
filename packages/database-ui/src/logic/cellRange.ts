// Zellbereich in der Tabelle (wie Notion): ⇧-Pfeile oder Ziehen mit der Maus wählen ein Rechteck aus Zellen;
// ⌘C kopiert es als TSV, ⌘V fügt TSV ein, Entf leert es. Hier nur die reine Logik (ohne DOM).
import { cellText, formatNumber, parseCSVValue, pv, values, type Database, type PropertySchema, type PropertyValue, type QueryEngine, type WorkspaceStore, type Block } from "@based/core";
import { parseTextInput } from "./values.js";

/** `group`: in welcher Gruppe die Zelle steht; nach Tags gruppiert kommt dieselbe Zeile mehrmals vor. */
export interface CellPos { rowID: string; col: number; group?: string | null | undefined }
export interface CellRange { anchor: CellPos; head: CellPos }

/** Platz einer Zelle in `order`: das Vorkommen in ihrer Gruppe, sonst das erste. */
export function cellRow(c: CellPos, order: readonly string[], groups?: readonly (string | null)[]): number {
  if (groups && c.group !== undefined) for (let i = order.indexOf(c.rowID); i >= 0; i = order.indexOf(c.rowID, i + 1)) if (groups[i] === c.group) return i;
  return order.indexOf(c.rowID);
}

/** Rechteck eines Bereichs als Zeilen-Positionen (in `order`) und Spalten, jeweils inklusive. */
export function rangeRect(r: CellRange, order: readonly string[], groups?: readonly (string | null)[]): { r0: number; r1: number; c0: number; c1: number } | undefined {
  const a = cellRow(r.anchor, order, groups), b = cellRow(r.head, order, groups);
  if (a < 0 || b < 0) return undefined;
  return { r0: Math.min(a, b), r1: Math.max(a, b), c0: Math.min(r.anchor.col, r.head.col), c1: Math.max(r.anchor.col, r.head.col) };
}

/** Ein Bereich aus nur einer Zelle zählt nicht als Bereich. */
export const isMulti = (r: CellRange | null | undefined): r is CellRange =>
  !!r && (r.anchor.rowID !== r.head.rowID || r.anchor.col !== r.head.col || (r.anchor.group ?? null) !== (r.head.group ?? null));

/** Zelle als Text (wie der CSV-Export: Ja/Nein, lange Daten, sonst angezeigter Text). */
export function cellString(store: WorkspaceStore, engine: QueryEngine, db: Database, row: Block, p: PropertySchema): string {
  const v = engine.value(row, p, db);
  if (v.t === "bool") return v.v ? "Yes" : "No";
  if (v.t === "date") return values.longDate(v.v);
  // BSD-564: Prozent so kopieren, wie es dasteht („25%“) – beim Einfügen in eine Prozent-Spalte wird daraus wieder 0.25
  if (v.t === "number" && p.type === "number" && p.numberFormat === "percent") return formatNumber(v.v, "percent");
  return cellText(store, v);
}

/** TSV schreiben (Felder mit Tab, Zeilenumbruch oder Anführungszeichen in Anführungszeichen, wie Tabellenprogramme).
 * Endet eine Spalte leer, schließt ein Umbruch sie ab (wie Excel): sonst läse sich „X, leer“ wie ein einzelnes „X“, und
 * das füllt beim Einfügen den ganzen Bereich. */
export function encodeTSV(table: readonly (readonly string[])[]): string {
  const field = (s: string) => (/[\t\n\r"]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);
  const last = table.length > 1 ? table[table.length - 1]! : undefined;
  return table.map((r) => r.map(field).join("\t")).join("\n") + (last?.length === 1 && last[0] === "" ? "\n" : "");
}

/** TSV lesen (Excel, Numbers, Google Sheets, Notion). Ein abschließender Zeilenumbruch erzeugt keine leere Zeile. */
export function decodeTSV(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cur = "", quoted = false, i = 0;
  const s = text.replace(/\r\n?/g, "\n");
  while (i < s.length) {
    const ch = s[i]!;
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') { cur += '"'; i += 2; continue; }
      if (ch === '"') { quoted = false; i++; continue; }
      cur += ch; i++; continue;
    }
    if (ch === '"' && cur === "") { quoted = true; i++; continue; }
    if (ch === "\t") { row.push(cur); cur = ""; i++; continue; }
    if (ch === "\n") { row.push(cur); rows.push(row); row = []; cur = ""; i++; continue; }
    cur += ch; i++;
  }
  if (cur !== "" || row.length) { row.push(cur); rows.push(row); }
  return rows;
}

const TEXT_TYPES = new Set(["title", "text", "number", "url", "email", "phone"]);
const PASTE_TYPES = new Set([...TEXT_TYPES, "checkbox", "select", "status", "multiSelect", "date"]);

/** Darf in die Spalte eingefügt bzw. darin geleert werden? (Formeln, Rollups, Relationen … nicht.) */
export const pasteable = (p: PropertySchema) => PASTE_TYPES.has(p.type);

/**
 * Eingefügter Text → Wert. `null` = leeren, `undefined` = Zelle unverändert lassen (unbekannte Option,
 * unlesbare Zahl/Datum, nicht beschreibbarer Typ).
 */
export function pasteValue(p: PropertySchema, raw: string): PropertyValue | null | undefined {
  if (!pasteable(p)) return undefined;
  if (TEXT_TYPES.has(p.type)) return parseTextInput(p.type, raw, p.numberFormat);
  const s = raw.trim();
  if (p.type === "checkbox") return /^(yes|y|true|1|✓|✔|☑|✅|x|checked|ja|wahr)$/i.test(s) ? pv("checkbox", true)
    : /^(|no|n|false|0|☐|✗|-|unchecked|nein|falsch)$/i.test(s) ? pv("checkbox", false) : undefined;
  if (s === "") return null;
  return parseCSVValue(s, p);
}

/**
 * Einfügen planen: Kopiertes Raster ab der linken oberen Zelle; ein einzelner Wert füllt einen gewählten Bereich ganz
 * (wie Notion). Liefert die Zellen-Änderungen; über das Ende der Zeilen/Spalten hinaus wird abgeschnitten. `skipped`
 * bekommt jede Zelle, die ihren Wert behält, weil der Text nicht passt.
 */
export function planPaste(
  grid: readonly (readonly string[])[], target: { r0: number; r1: number; c0: number; c1: number },
  order: readonly string[], props: readonly PropertySchema[], skipped?: (p: PropertySchema, raw: string) => void,
): { rowID: string; propertyID: string; value: PropertyValue | null }[] {
  if (!grid.length) return [];
  const single = grid.length === 1 && grid[0]!.length === 1;
  const h = single ? target.r1 - target.r0 + 1 : grid.length;
  const w = single ? target.c1 - target.c0 + 1 : Math.max(...grid.map((r) => r.length));
  const out: { rowID: string; propertyID: string; value: PropertyValue | null }[] = [];
  for (let i = 0; i < h; i++) {
    const rowID = order[target.r0 + i];
    if (rowID === undefined) break;
    for (let j = 0; j < w; j++) {
      const p = props[target.c0 + j];
      if (!p) break;
      const raw = single ? grid[0]![0]! : grid[i]?.[j];
      if (raw === undefined) continue;
      const value = pasteValue(p, raw);
      if (value !== undefined) out.push({ rowID, propertyID: p.id, value });
      else skipped?.(p, raw);
    }
  }
  return out;
}
