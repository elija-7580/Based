// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Angefangene Aufgaben (Astra, 26.12.2026, Befund 9): „New task“ und gleich wieder Escape ließ eine leere Aufgabe
// stehen, und die offene Zahl stieg. Eine Zeile, die „New“ angelegt hat, gilt als Entwurf, bis jemand etwas hineinschreibt.
// Verlässt man sie unberührt, wird ihr Anlegen zurückgenommen – ohne Papierkorb und ohne Schritt für ⌘Z. Nur im
// Aufgaben-Tracker: in anderen Tabellen sind leere Zeilen üblich.
import { isTaskTracker, plainText, type Database, type WorkspaceStore } from "@based/core";

interface Draft { step: number; values: string }
const drafts = new WeakMap<WorkspaceStore, Map<string, Draft>>();

const valuesOf = (store: WorkspaceStore, rowID: string) => JSON.stringify(store.blocks.get(rowID)?.values ?? {});

/** Direkt nach dem Anlegen aufrufen: der oberste Undo-Schritt ist dann das Anlegen dieser Zeile. */
export function noteDraft(store: WorkspaceStore, db: Database, rowID: string): void {
  const step = store.lastUndoStep;
  if (step === undefined || !isTaskTracker(store.blocks.get(db.blockID)) || plainText(store.blocks.get(rowID)?.text)) return;
  let of = drafts.get(store);
  if (!of) drafts.set(store, of = new Map());
  of.set(rowID, { step, values: valuesOf(store, rowID) });
}

/** Kein Entwurf mehr: die Zeile ist als eigene Seite offen. */
export function keepDraft(store: WorkspaceStore, rowID: string): void { drafts.get(store)?.delete(rowID); }

/** Hat jemand Name, ein Feld oder Text geschrieben? */
function untouched(store: WorkspaceStore, rowID: string, draft: Draft): boolean {
  const row = store.blocks.get(rowID);
  return !!row && row.trashedAt === undefined && !plainText(row.text).trim() && valuesOf(store, rowID) === draft.values
    && store.children("b:" + rowID).every((id) => {
      const b = store.blocks.get(id);
      return !b || (b.type === "text" && !plainText(b.text).trim() && !store.children("b:" + id).length);
    });
}

/** Zeile verlassen: ein unberührter Entwurf verschwindet (`true`), alles andere bleibt. */
export function dropDraft(store: WorkspaceStore, rowID: string): boolean {
  const draft = drafts.get(store)?.get(rowID);
  if (!draft) return false;
  const empty = untouched(store, rowID, draft);
  // Berührt heißt fertig angelegt: später gelöschter Text macht daraus keinen Entwurf mehr.
  keepDraft(store, rowID);
  if (!empty || store.isReadOnly) return false;
  store.transact("Discard empty task", (tx) => store.deleteBlocksIn(tx, store.children("b:" + rowID)), { undoable: false });
  store.undoStep(draft.step);
  return !store.blocks.has(rowID);
}
