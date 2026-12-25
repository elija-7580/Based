// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Letzter Stand der Library je Workspace: beim Zurückkommen steht die Liste sofort da, während der Worker die neue
// schickt. Hat sich nichts geändert, bleibt dieselbe Liste stehen, und Suche, Sortierung und Zeilen rechnen nicht neu.
import { sameJSON, type LibraryItem } from "@based/core";

/** Mehr hält Based nicht im Speicher, wenn der Bereich zu ist. */
const KEEP_MAX = 20_000;
const last = new WeakMap<object, LibraryItem[]>();

export const lastItems = (workspace: object): LibraryItem[] | undefined => last.get(workspace);

/** Ohne Umweg über Schlüssellisten: bei 15 000 Einträgen zählt das. Verschachtelt sind nur Typ und Quelle. */
function same(a: LibraryItem, b: LibraryItem): boolean {
  for (const k in b) if (a[k as keyof LibraryItem] !== b[k as keyof LibraryItem] && !sameJSON(a[k as keyof LibraryItem], b[k as keyof LibraryItem])) return false;
  for (const k in a) if (!(k in b)) return false;
  return true;
}

/** Neuer Stand vom Worker; gibt die bisherige Liste zurück, wenn sie noch stimmt. */
export function keepItems(workspace: object, next: LibraryItem[]): LibraryItem[] {
  const before = last.get(workspace);
  const list = before?.length === next.length && next.every((item, i) => same(before[i]!, item)) ? before : next;
  if (list.length <= KEEP_MAX) last.set(workspace, list); else last.delete(workspace);
  return list;
}
