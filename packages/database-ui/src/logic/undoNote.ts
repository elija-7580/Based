// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// „Undo“ in einem Hinweis („Deleted 2 pages · Undo“) gehört zu genau dem Schritt, den er nennt. `store.undo()` nähme
// zurück, was inzwischen als Letztes geschah, auch wenn das etwas ganz anderes ist.
import type { WorkspaceStore } from "@based/core";

/** Direkt nach der Änderung aufrufen. Die Antwort nimmt nur diesen Schritt zurück; gibt es ihn nicht mehr (⌘Z), tut sie nichts. */
export function undoThis(store: WorkspaceStore): () => void {
  const step = store.lastUndoStep;
  return () => { if (step !== undefined) store.undoStep(step); };
}

/** Eben gelöschte Zeilen, für `DeletedBar`. */
export interface Deleted { n: number; undo: () => void }
export const justDeleted = (store: WorkspaceStore, n: number): Deleted => ({ n, undo: undoThis(store) });
