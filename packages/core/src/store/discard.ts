// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine leere neue Aufgabe verschwindet beim Verlassen (database-ui, draftRow.ts), außer es zeigt etwas auf sie. Der Store
// eines Fensters hat nur die offene Seite und kann das nicht allein entscheiden. Die Löschung trägt deshalb, worum es
// geht, und der Worker mit dem ganzen Workspace prüft noch einmal (worker/host.ts).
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

/** Zeigt etwas auf die Zeile (Erwähnung, Relation, Kommentar)? Die Gegenseite ihrer eigenen Vorgaben zählt nicht: sie geht mit dem Anlegen zurück. */
export function pointedAt(store: WorkspaceStore, rowID: string): boolean {
  const own = JSON.stringify(store.blocks.get(rowID)?.values ?? {}), inside = new Set([rowID, ...store.children("b:" + rowID)]);
  let found = false;
  store.scanBlocks([rowID], (b) => { if (!found && !inside.has(b.id) && !own.includes(b.id) && JSON.stringify(b).includes(rowID)) found = true; });
  return found;
}
