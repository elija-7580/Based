// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zeilen eines Exports den Zeilen in Based zuordnen (GitHub #622). Eine Zeile, die nur in der CSV-Datei steht, hat keine
// Notion-ID; ihre Kennung ist aus Titel oder Platz abgeleitet. Kommt später ihre Seite dazu, fehlt sie oder stehen die
// Zeilen anders, ist es trotzdem dieselbe Zeile: der Import nimmt dann die Kennung, unter der sie schon in Based steht.
import { canonicalEqual } from "../json.js";
import type { Block, PropertyValue } from "../model/records.js";
import { plainText } from "../richtext.js";
import type { WorkspaceStore } from "../store/store.js";
import type { ImportBuilderWire } from "./builder.js";
import { derivedID, IMPORT_SOURCE_KEY, importFingerprint, isDerivedID } from "./importids.js";
import { renameImport } from "./reimport-adopt.js";
import { blockChanged } from "./reimport-merge.js";

/** Notion-ID der Seite, deren Inhalt eine Zeile mit abgeleiteter Kennung bekommen hat. */
const sourceOf = (b: Block): string | undefined => { const v = (b as unknown as Record<string, unknown>)[IMPORT_SOURCE_KEY]; return typeof v === "string" ? v : undefined; };

/** Titel einer Zeile, wie ihn Seite und CSV-Datei gleich schreiben (ohne Auszeichnung, Satz- und Leerzeichen). */
function titleKey(text: Block["text"]): string {
  const t = plainText(text).trim(), key = t.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "") || t;
  return key === "untitled" ? "" : key;
}

const group = (rows: readonly Block[]): Map<string, Block[]> => {
  const out = new Map<string, Block[]>();
  for (const r of rows) { const k = titleKey(r.text), l = out.get(k); if (l) l.push(r); else out.set(k, [r]); }
  return out;
};

const equalValues = (a: Block, b: Block): number => Object.entries(a.values ?? {}).filter(([k, v]) => canonicalEqual(v ?? null, b.values?.[k] ?? null)).length;
const sameValues = (a: Block, b: Block): boolean => { const n = equalValues(a, b); return n === Object.keys(a.values ?? {}).length && n === Object.keys(b.values ?? {}).length; };

/** Paare gleichen Titels; bei mehreren zählen die übereinstimmenden Werte, danach die gleiche Kennung. */
function pairByTitle(rows: readonly Block[], stored: readonly Block[]): [Block, Block][] {
  const there = group(stored), out: [Block, Block][] = [];
  for (const [key, same] of group(rows)) {
    const scores = same.flatMap((row) => (there.get(key) ?? []).map((old) => ({ row, old, n: equalValues(row, old) * 2 + (row.id === old.id ? 1 : 0) }))).sort((a, b) => b.n - a.n);
    const done = new Set<Block>();
    for (const { row, old } of scores) if (!done.has(row) && !done.has(old)) { done.add(row).add(old); out.push([row, old]); }
  }
  return out;
}

interface Plan {
  ids: Map<string, string>;
  /** Zeile (alte Kennung) → ihr Record mit Ergänzungen aus dem Bestand. */
  rows: Map<string, Block>;
}

/** Nur aus der CSV bekannt, in Based aber mit Seite: was die CSV nicht weiß, bleibt. */
function overExisting(row: Block, old: Block): Block {
  const keep = Object.entries(old.values ?? {}).filter(([k, v]) => row.values?.[k] === undefined || "relation" in (v as object) || "files" in (v as object));
  const values: Record<string, PropertyValue> = { ...(row.values ?? {}), ...Object.fromEntries(keep) };
  const { text: _t, props: _p, ...rest } = row, source = sourceOf(old);
  return { ...rest, ...(old.text !== undefined ? { text: old.text } : {}), ...(old.props ? { props: old.props } : {}), values, ...(source !== undefined ? { [IMPORT_SOURCE_KEY]: source } : {}) };
}

function planRows(store: WorkspaceStore, dbID: string, origin: string, rows: readonly Block[], complete: ReadonlySet<string>, plan: Plan) {
  const stored = store.children("d:" + dbID).flatMap((id) => { const b = store.blocks.get(id); return b && b.trashedAt === undefined && b.props?.isTemplate !== true && importFingerprint(b) !== undefined ? [b] : []; });
  if (stored.length === 0) return;
  const open = new Map(stored.map((b) => [b.id, b]));
  const bySource = new Map(stored.flatMap((b) => { const s = sourceOf(b); return s === undefined ? [] : [[s, b] as const]; }));
  const hasPage = (b: Block) => complete.has("b:" + b.id);
  const join = (row: Block, old: Block) => {
    open.delete(old.id);
    const paged = !isDerivedID(old.id) || sourceOf(old) !== undefined || store.children("b:" + old.id).length > 0;
    if (hasPage(row)) { if (row.id !== old.id) plan.rows.set(row.id, { ...row, [IMPORT_SOURCE_KEY]: row.id }); }
    else if (paged) plan.rows.set(row.id, overExisting(row, old));
    if (row.id !== old.id) plan.ids.set(row.id, old.id);
  };

  // 1. Zeilen mit Seite: die Kennung zählt, auch die gemerkte.
  const paged = rows.filter(hasPage), looking: Block[] = [];
  for (const row of paged) {
    const old = bySource.get(row.id) ?? open.get(row.id);
    if (old && open.has(old.id)) join(row, old); else looking.push(row);
  }
  // 2. Zeilen nur aus der CSV: derselbe Titel. Umbenannt in Based: die Kennung, wenn sie aus dem Titel stammt oder alle Werte passen.
  const bare = rows.filter((r) => !hasPage(r)), left = new Set(bare);
  for (const [row, old] of pairByTitle(bare, [...open.values()])) { left.delete(row); join(row, old); }
  for (const row of left) {
    const old = open.get(row.id);
    if (!old || !blockChanged(old)) continue;
    const label = plainText(row.text);
    const named = bare.some((_, i) => [label, label || "Untitled"].some((t) => derivedID(origin, "row", t, String(i + 1)) === row.id));
    if (named || sameValues(row, old)) { left.delete(row); join(row, old); }
  }
  // 3. Eine Zeile bekommt erst jetzt ihre Seite. Steht die Seite schon woanders, zieht sie nur um, wenn sonst Geändertes verloren ginge.
  const pageless = (b: Block) => sourceOf(b) === undefined && (isDerivedID(b.id) || titleKey(b.text) !== "") && store.children("b:" + b.id).every((c) => importFingerprint(store.blocks.get(c)!) === undefined);
  for (const [row, old] of pairByTitle(looking, [...open.values()].filter(pageless))) {
    const page = store.blocks.get(row.id);
    if (page && page.trashedAt === undefined && (!blockChanged(old) || blockChanged(page))) continue;
    join(row, old);
  }
  // 4. Die übrigen behalten ihre Kennung, außer in Based steht darunter eine andere, geänderte Zeile.
  const used = new Set([...plan.ids.values()]);
  for (const row of left) {
    const old = store.blocks.get(row.id);
    if (used.has(row.id) || (old && open.has(old.id) && blockChanged(old))) plan.ids.set(row.id, derivedID(row.id, "row", titleKey(row.text)));
  }
}

/**
 * Schreibt die Zeilen eines Imports auf die Kennungen um, unter denen sie schon in Based stehen. `origins`: Kennungen der
 * Datenbanken (gleiche Reihenfolge), aus denen der Import die Kennungen seiner Zeilen abgeleitet hat.
 */
export function adoptRows(store: WorkspaceStore, w: ImportBuilderWire, origins: readonly string[]): ImportBuilderWire {
  const rows = new Map<string, Block[]>();
  for (const b of w.blocks) if (b.parent.startsWith("d:")) { const l = rows.get(b.parent.slice(2)); if (l) l.push(b); else rows.set(b.parent.slice(2), [b]); }
  const complete = new Set(w.complete), plan: Plan = { ids: new Map(), rows: new Map() };
  w.databases.forEach((d, i) => { if (store.databases.has(d.id)) planRows(store, d.id, origins[i] ?? d.id, rows.get(d.id) ?? [], complete, plan); });
  if (plan.ids.size === 0 && plan.rows.size === 0) return w;
  const sources = new Map([...plan.rows].flatMap(([id, b]) => { const s = sourceOf(b); return s === undefined ? [] : [[plan.ids.get(id) ?? id, s] as const]; }));
  const out = renameImport({ ...w, blocks: w.blocks.map((b) => plan.rows.get(b.id) ?? b) }, plan.ids);
  return { ...out, blocks: out.blocks.map((b) => { const s = sources.get(b.id); return s === undefined ? b : { ...b, [IMPORT_SOURCE_KEY]: s }; }) };
}
