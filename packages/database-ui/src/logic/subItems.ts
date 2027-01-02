// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Unterzeilen unter ihre Oberzeile stellen (rein, ohne React).
import { valueCase, type Block } from "@based/core";

export interface NestedRow { row: Block; depth: number; /** Direkte Unterzeilen, auch wenn sie gerade eingeklappt sind. */ kids: number }

/** Eintrag einer eingeklappten Oberzeile neben den eingeklappten Gruppen. */
export const subKey = (rowID: string): string => "sub:" + rowID;

function parentIDs(row: Block, property: string): readonly string[] {
  const c = valueCase(row.values?.[property]);
  return c?.[0] === "relation" && Array.isArray(c[1]) ? (c[1] as string[]) : [];
}

/**
 * Zeilen in ihrer Reihenfolge, Unterzeilen direkt unter der Oberzeile. Eine Zeile, deren Oberzeile hier fehlt (Filter,
 * Papierkorb, andere Gruppe), steht oben. Mit mehreren Oberzeilen gilt die erste vorhandene. Kreise brechen an der ersten
 * Zeile auf: Keine Zeile verschwindet, keine steht doppelt da.
 */
export function nestRows(rows: readonly Block[], property: string, collapsed?: ReadonlySet<string>): NestedRow[] {
  const here = new Set(rows.map((r) => r.id));
  const kids = new Map<string, Block[]>();
  const roots: Block[] = [];
  for (const r of rows) {
    const up = parentIDs(r, property).find((id) => id !== r.id && here.has(id));
    const list = up === undefined ? roots : kids.get(up) ?? [];
    if (up !== undefined) kids.set(up, list);
    list.push(r);
  }
  const out: NestedRow[] = [], seen = new Set<string>();
  // Eigener Stapel statt Rekursion: Die Tiefe bestimmen die Daten.
  const walk = (root: Block) => {
    const stack = [{ row: root, depth: 0, hidden: false }];
    while (stack.length) {
      const { row, depth, hidden } = stack.pop()!;
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      const below = (kids.get(row.id) ?? []).filter((r) => !seen.has(r.id));
      if (!hidden) out.push({ row, depth, kids: below.length });
      const closed = hidden || !!collapsed?.has(subKey(row.id));
      for (let i = below.length - 1; i >= 0; i--) stack.push({ row: below[i]!, depth: depth + 1, hidden: closed });
    }
  };
  for (const r of roots) walk(r);
  for (const r of rows) if (!seen.has(r.id)) walk(r);
  return out;
}
