// BSD-155: Layout-Logik der virtualisierten Ansichten (rein, ohne React): flache Elementlisten für Tabelle,
// Liste und Galerie, Spaltenzahl der Galerie, Spaltenbreiten der Tabelle.
import type { Block, Database, DatabaseView, PropertySchema, QueryResult, RowGroup } from "@based/core";
import { nestRows } from "./subItems.js";

export { subKey } from "./subItems.js";

export type FlatItem =
  /** `within`: Die Gruppe, in der diese Untergruppe steht. */
  | { kind: "group"; key: string; group: RowGroup; collapsed: boolean; within?: RowGroup }
  /** `depth`, `kids`: Tiefe und Zahl der direkten Unterzeilen; fehlen beide, ist die Zeile flach. */
  | { kind: "row"; key: string; row: Block; groupID: string | null; depth?: number; kids?: number }
  | { kind: "cards"; key: string; rows: Block[]; groupID: string | null }
  | { kind: "new"; key: string; groupID: string | null };

export interface FlattenOptions {
  /** Eingeklappte Gruppen (IDs) und Oberzeilen (`subKey`). */
  collapsed?: ReadonlySet<string>;
  /** „+ New“ am Ende jeder Gruppe bzw. der Liste; mit `in` nur einmal, in dieser Gruppe (fehlt sie, am Ende). */
  newRow?: boolean | { in: string };
  /** Galerie: Karten je Zeile (sonst eine Zeile pro Element). */
  columns?: number;
  /** Unterzeilen: Relation zur Oberzeile. Je Gruppe steht jede Zeile unter ihrer Oberzeile. */
  parentProperty?: string | undefined;
  /** Untergruppen je Gruppe (`subGroups`). Eine Gruppe ohne Eintrag zeigt ihre Zeilen direkt. */
  subGroups?: ReadonlyMap<string, RowGroup[]> | undefined;
}

function chunk<T>(xs: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}

/**
 * Flache Liste für einen Virtualisierer: Gruppenköpfe, Zeilen (oder Kartenreihen), „+ New“. `before`: die vorige Liste.
 * Was an seiner Stelle gleich geblieben ist, wird übernommen – nach einer geänderten Zelle ist das fast alles.
 */
export function flatten(result: QueryResult, opts: FlattenOptions = {}, before: readonly FlatItem[] = []): FlatItem[] {
  const out: FlatItem[] = [];
  const only = typeof opts.newRow === "object" ? opts.newRow.in : undefined;
  const push = (rows: Block[], groupID: string | null) => {
    if (opts.columns && opts.columns > 0) {
      chunk(rows, opts.columns).forEach((rs, i) => out.push({ kind: "cards", key: `c:${groupID ?? ""}:${i}`, rows: rs, groupID }));
    } else if (opts.parentProperty !== undefined) {
      for (const { row: r, depth, kids } of nestRows(rows, opts.parentProperty, opts.collapsed)) {
        const old = before[out.length];
        if (old?.kind === "row" && old.groupID === groupID && old.row === r && old.depth === depth && old.kids === kids) out.push(old);
        else out.push({ kind: "row", key: (groupID === null ? "r:" : `r:${groupID}:`) + r.id, row: r, groupID, depth, kids });
      }
    } else for (const r of rows) {
      const old = before[out.length];
      if (old?.kind === "row" && old.groupID === groupID && old.row.id === r.id && old.depth === undefined) out.push(old.row === r ? old : { ...old, row: r });
      else out.push({ kind: "row", key: (groupID === null ? "r:" : `r:${groupID}:`) + r.id, row: r, groupID });
    }
    if (opts.newRow === true || (only !== undefined && only === groupID)) out.push({ kind: "new", key: `n:${groupID ?? ""}`, groupID });
  };
  if (!result.groups) {
    push(result.rows, null);
    return out;
  }
  for (const g of result.groups) {
    const collapsed = opts.collapsed?.has(g.id) ?? false;
    out.push({ kind: "group", key: "g:" + g.id, group: g, collapsed });
    if (collapsed) continue;
    const subs = opts.subGroups?.get(g.id);
    if (!subs) { push(g.rows, g.id); continue; }
    for (const s of subs) {
      const closed = opts.collapsed?.has(s.id) ?? false;
      out.push({ kind: "group", key: "g:" + s.id, group: s, collapsed: closed, within: g });
      if (!closed) push(s.rows, s.id);
    }
    // „New“ nur in dieser Gruppe: einmal an ihrem Ende, ohne Wert für die Untergruppe.
    if (only === g.id) out.push({ kind: "new", key: "n:" + g.id, groupID: g.id });
  }
  if (only !== undefined && !result.groups.some((g) => g.id === only)) out.push({ kind: "new", key: "n:" + only, groupID: only });
  return out;
}

export const CARD_MIN_WIDTH: Record<string, number> = { small: 180, medium: 240, large: 320 };

/** Karten je Galerie-Zeile für eine Breite (mindestens 1). */
export function galleryColumns(width: number, cardSize: string | undefined, gap = 16): number {
  const min = CARD_MIN_WIDTH[cardSize ?? "medium"] ?? 240;
  return Math.max(1, Math.floor((width + gap) / (min + gap)));
}

export const TITLE_WIDTH = 280;
export const COLUMN_WIDTH = 180;
export const MIN_COLUMN_WIDTH = 72;

/** Breite einer Tabellenspalte (gespeichert oder Standard). */
export function columnWidth(view: DatabaseView, db: Database, propertyID: string): number {
  const w = view.properties?.find((p) => p.id === propertyID)?.width;
  if (w !== undefined && w > 0) return Math.max(MIN_COLUMN_WIDTH, w);
  return db.properties.find((p) => p.id === propertyID)?.type === "title" || propertyID === "title" ? TITLE_WIDTH : COLUMN_WIDTH;
}

/** Bis zu diesem Faktor wachsen Spalten ohne gespeicherte Breite, damit die Tabelle die Seite füllt. */
export const MAX_FILL = 2;

/**
 * Tabelle füllt die Breite: Solange in der Ansicht keine Spalte eine gespeicherte Breite hat, wachsen alle Spalten im
 * gleichen Verhältnis bis `available` (höchstens ×`MAX_FILL`). Nur Anzeige – gespeichert wird erst, wenn jemand eine
 * Spalte zieht (dann alle sichtbaren Breiten, damit nichts springt). Schmaler als die Standardbreiten wird nichts.
 */
export function fillWidths(widths: readonly number[], available: number, stored: boolean): number[] {
  const sum = widths.reduce((a, b) => a + b, 0);
  if (stored || sum <= 0 || available <= sum) return [...widths];
  const f = Math.min(MAX_FILL, available / sum);
  return widths.map((w) => Math.floor(w * f));
}

/** In einer schmalen Tabelle zuerst Felder mit kurzen Werten zusammenrücken. Eine gezogene
 * Breite bleibt verbindlich. Reicht selbst das Mindestmaß nicht, bleibt die Tabelle scrollbar. */
export function fitColumns(widths: readonly number[], types: readonly PropertySchema["type"][], available: number, stored: boolean): number[] {
  const title = types.indexOf("title");
  if (stored || available <= 0 || title < 0) return fillWidths(widths, available, stored);
  const minima = types.map(type => {
    switch (type) {
      case "title": return 172;
      case "checkbox": case "number": return MIN_COLUMN_WIDTH;
      case "date": return 104;
      case "status": case "select": return 112;
      default: return 136;
    }
  });
  const total = widths.reduce((a, b) => a + b, 0);
  // Bei Platz zuerst den Namen verlängern. Bei Platzmangel schrumpft er erst, wenn die anderen Felder
  // ihre Mindestbreite erreicht haben. Vom Benutzer gesetzte Breiten gehen nie in diese Rechnung ein.
  const rest = total - widths[title]!;
  const floor = minima.reduce((a, b) => a + b, 0) - minima[title]!;
  const name = Math.max(minima[title]!, Math.min(available - floor,
    Math.min(widths[title]! * MAX_FILL, widths[title]! + Math.max(0, available - total))));
  const left = available - name;
  const fraction = Math.max(0, (left - floor) / Math.max(1, rest - floor));
  return widths.map((w, i) => {
    if (i === title) return name;
    if (left >= rest) return Math.floor(w * Math.min(MAX_FILL, left / rest));
    return minima[i]! + Math.floor((w - minima[i]!) * fraction);
  });
}

/** Spalten der Aufgabenliste nach dem Namen: Breite, die ihr Inhalt braucht, und die angelegte Breite. */
const TASK_STATUS = [104, 120] as const;
const TASK_REST = [[120, 160], [96, 110], [112, 120], [112, 130]] as const;

/** Breite, solange in der Spalte noch nichts steht: Platz für ihren Namen. Fällig behält seinen Platz. */
const TASK_EMPTY = [88, 80, 112, 80] as const;
/** Dasselbe mit schmalen Kopfabständen. „Assignee“ ist das längste Wort und braucht mehr als die beiden anderen. */
const TASK_EMPTY_COMPACT = [84, 66, 104, 66] as const;

/**
 * Aufgabenliste, solange niemand ihre Breiten geändert hat: der Name bekommt den freien Platz (bis 560), die übrigen
 * Spalten (Status, Zuständig, Priorität, Fällig, Projekt) werden dafür so schmal, wie ihr Inhalt es zulässt. Erst wenn
 * auch das nicht reicht, kürzt der Name, höchstens bis `min`; darunter rollt die Tabelle. `undefined` = andere Breiten
 * als die angelegten, die gelten dann genau. `empty` (Zuständig, Priorität, Fällig, Projekt): eine Spalte ohne einen
 * einzigen Wert gibt zuerst nach, ihr Platz gehört dem Namen (Astra, 26.12.2026, Befund 48).
 */
export function taskWidths(widths: readonly number[], available: number, min: number, empty: readonly boolean[] = [], compactHeaders = false): number[] | undefined {
  // Nur im engsten Fall bleibt für das Datum die Breite eines kurzen Datums ohne Uhrzeit.
  const [person, priority, date, project] = TASK_EMPTY_COMPACT;
  const due = Math.min(date, Math.max(84, available - min - person - priority - project));
  const named = TASK_REST.map(([small, wide], i) => {
    if (compactHeaders && empty.some(Boolean)) return [i === 2 ? due : empty[i] ? TASK_EMPTY_COMPACT[i]! : small, wide] as const;
    return [empty[i] ? TASK_EMPTY[i]! : small, wide] as const;
  });
  const rest = widths.length === 6 ? [TASK_STATUS, ...named] : named;
  if (widths.join() !== [260, ...rest.map(([, w]) => w)].join()) return undefined;
  const tight = rest.reduce((n, [w]) => n + w, 0), roomy = rest.reduce((n, [, w]) => n + w, 0);
  const name = Math.min(560, Math.max(min, available - tight));
  const grown = Math.min(1, Math.max(0, (available - name - tight) / (roomy - tight)));
  return [name, ...rest.map(([small, wide]) => Math.floor(small + (wide - small) * grown))];
}

/** Hat die Ansicht für eine ihrer Spalten eine gespeicherte Breite? */
export function hasStoredWidths(view: DatabaseView): boolean {
  return view.properties?.some((p) => p.width !== undefined && p.width > 0) ?? false;
}

/** Dieselben Elemente an denselben Stellen (Inhalt der Zeilen darf anders sein)? */
export const sameKeys = (a: readonly FlatItem[], b: readonly FlatItem[]): boolean =>
  a === b || (a.length === b.length && a.every((it, i) => it === b[i] || it.key === b[i]!.key));

/** Stelle eines Schlüssels in einer langen Liste (die erste, -1 = fehlt). Die Zuordnung entsteht erst bei der ersten Frage. */
export function lazyIndex<T>(list: readonly T[], keyOf: (item: T) => string | undefined): (key: string) => number {
  let at: Map<string, number> | undefined;
  return (key) => {
    if (!at) {
      at = new Map();
      for (let i = 0; i < list.length; i++) {
        const k = keyOf(list[i]!);
        if (k !== undefined && !at.has(k)) at.set(k, i);
      }
    }
    return at.get(key) ?? -1;
  };
}

/** Index des nächsten Elements der Art `row` in Richtung `dir` (für Pfeiltasten), oder -1. */
export function nextRowIndex(items: FlatItem[], from: number, dir: 1 | -1): number {
  for (let i = from + dir; i >= 0 && i < items.length; i += dir) if (items[i]!.kind === "row") return i;
  return -1;
}

/**
 * BSD-255: Inline-Tabellen zeigen nur die ersten `limit` Zeilen (über alle Gruppen); Gruppenköpfe ohne gezeigte Zeile
 * und die „New“-Zeilen verborgener Gruppen fallen weg. `hidden` = wie viele Zeilen „Load more“ noch bringt.
 */
export function limitRows(items: readonly FlatItem[], limit: number): { items: FlatItem[]; hidden: number } {
  // Galerie (Teil 2): eine Kartenreihe zählt mit ihren Karten; die letzte gezeigte Reihe wird ggf. gekürzt.
  const total = items.reduce((n, it) => n + (it.kind === "row" ? 1 : it.kind === "cards" ? it.rows.length : 0), 0);
  if (total <= limit) return { items: [...items], hidden: 0 };
  const out: FlatItem[] = [];
  let shown = 0;
  for (const it of items) {
    if (it.kind === "row") {
      if (shown >= limit) continue;
      shown++;
      out.push(it);
    } else if (it.kind === "cards") {
      if (shown >= limit) continue;
      const take = Math.min(it.rows.length, limit - shown);
      shown += take;
      out.push(take === it.rows.length ? it : { ...it, rows: it.rows.slice(0, take) });
    } else if (it.kind === "group") {
      if (shown < limit) out.push(it);
    } else if (shown < limit) out.push(it);
  }
  // Leere Gruppenköpfe am Ende (deren Zeilen alle verborgen sind) weglassen
  while (out.length && out[out.length - 1]!.kind === "group") out.pop();
  // „New“ der letzten gezeigten Gruppe bleibt, damit man auch bei langen Tabellen Zeilen anlegen kann.
  const last = out[out.length - 1];
  if (last && (last.kind === "row" || last.kind === "cards")) {
    const add = items.find((it) => it.kind === "new" && it.groupID === last.groupID);
    if (add) out.push(add);
  }
  return { items: out, hidden: total - shown };
}
