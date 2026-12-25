// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Letzter Stand der Library je Workspace: beim Zurückkommen steht die Liste sofort da, während der Worker die neue
// schickt. Hat sich nichts geändert, bleibt dieselbe Liste stehen, und Suche, Sortierung und Zeilen rechnen nicht neu.
import type { LibraryItem } from "@based/core";

/** Mehr hält Based nicht im Speicher, wenn der Bereich zu ist. */
const KEEP_MAX = 20_000;
const last = new WeakMap<object, LibraryItem[]>();

export const lastItems = (workspace: object): LibraryItem[] | undefined => last.get(workspace);

function same(a: LibraryItem, b: LibraryItem): boolean {
  const keys = Object.keys(b) as (keyof LibraryItem)[];
  return keys.length === Object.keys(a).length
    && keys.every((k) => a[k] === b[k] || (typeof a[k] === "object" && typeof b[k] === "object" && JSON.stringify(a[k]) === JSON.stringify(b[k])));
}

/** Neuer Stand vom Worker; gibt die bisherige Liste zurück, wenn sie noch stimmt. */
export function keepItems(workspace: object, next: LibraryItem[]): LibraryItem[] {
  const before = last.get(workspace);
  const list = before?.length === next.length && next.every((item, i) => same(before[i]!, item)) ? before : next;
  if (list.length <= KEEP_MAX) last.set(workspace, list); else last.delete(workspace);
  return list;
}
