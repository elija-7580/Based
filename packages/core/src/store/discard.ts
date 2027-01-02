// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine leere neue Aufgabe verschwindet beim Verlassen (database-ui, draftRow.ts), außer es zeigt etwas auf sie. Der Store
// eines Fensters hat nur die offene Seite und kann das nicht allein entscheiden. Die Löschung trägt deshalb, worum es
// geht, und der Worker mit dem ganzen Workspace prüft noch einmal (worker/host.ts).
import { plainText } from "../richtext.js";
import type { PropertyValue, WireRecord } from "../model/records.js";
import type { WorkspaceStore } from "./store.js";

const discarding = new WeakMap<WorkspaceStore, string>();

/** `run` nimmt die unberührte Zeile `rowID` zurück. */
export function discardRow(store: WorkspaceStore, rowID: string, run: () => void): void {
  discarding.set(store, rowID);
  try {
    run();
  } finally {
    discarding.delete(store);
  }
}

/** Welche unberührte Zeile dieser Store gerade zurücknimmt. */
export const discardedRow = (store: WorkspaceStore): string | undefined => discarding.get(store);

/** Stehen in der Zeile nur leere Absätze? */
export const emptyInside = (store: WorkspaceStore, rowID: string): boolean => store.children("b:" + rowID).every((id) => {
  const b = store.blocks.get(id);
  return !b || (b.type === "text" && !plainText(b.text).trim() && !store.children("b:" + id).length);
});

/** Zeigt etwas auf die Zeile (Erwähnung, Relation, Kommentar)? Die Gegenseite ihrer eigenen Vorgaben zählt nicht: sie geht mit dem Anlegen zurück. */
export function pointedAt(store: WorkspaceStore, rowID: string): boolean {
  const own = JSON.stringify(store.blocks.get(rowID)?.values ?? {}), inside = new Set([rowID, ...store.children("b:" + rowID)]);
  let found = false;
  store.scanBlocks([rowID], (b) => { if (!found && !inside.has(b.id) && JSON.stringify(own.includes(b.id) ? { ...b, values: undefined } : b).includes(rowID)) found = true; });
  return found;
}

/**
 * Die Gegenseiten der Zeile, wie sie ohne sie aussehen (neu gestempelt, noch nicht geschrieben). Das Fenster nimmt den
 * Verweis nur dort zurück, wo die andere Zeile seit dem Anlegen unverändert ist, und kennt nicht jeden Stand.
 */
export function withoutRow(store: WorkspaceStore, rowID: string): WireRecord[] {
  const ids = (v: PropertyValue | undefined): string[] => {
    const list = (v as { relation?: { _0?: unknown } } | undefined)?.relation?._0;
    return Array.isArray(list) ? (list as string[]) : [];
  };
  const targets = new Set(Object.values(store.blocks.get(rowID)?.values ?? {}).flatMap(ids));
  targets.delete(rowID);
  return [...targets].flatMap((id): WireRecord[] => {
    const b = store.blocks.get(id);
    if (!b || !Object.values(b.values ?? {}).some((v) => ids(v).includes(rowID))) return [];
    const { values, ...rest } = b;
    const left = Object.fromEntries(Object.entries(values ?? {}).flatMap(([p, v]): [string, PropertyValue][] => {
      if (!ids(v).includes(rowID)) return [[p, v]];
      const others = ids(v).filter((x) => x !== rowID);
      return others.length ? [[p, { relation: { _0: others } } as PropertyValue]] : [];
    }));
    return [{ kind: "block", data: { ...rest, ...(Object.keys(left).length ? { values: left } : {}), updatedAt: store.now(), stamp: store.clock.now() } }];
  });
}
