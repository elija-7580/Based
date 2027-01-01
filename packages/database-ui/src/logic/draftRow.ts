// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Angefangene Aufgaben (Astra, 26.12.2026, Befund 9): „New task“ und gleich wieder Escape ließ eine leere Aufgabe
// stehen, und die offene Zahl stieg. Eine Zeile, die „New“ angelegt hat, gilt als Entwurf, bis jemand etwas hineinschreibt.
// Verlässt man sie unberührt, wird ihr Anlegen zurückgenommen – ohne Papierkorb und ohne Schritt für ⌘Z. Nur im
// Aufgaben-Tracker: in anderen Tabellen sind leere Zeilen üblich.
import { discardRow, isTaskTracker, plainText, pointedAt, WorkspaceStore, type Block, type Database } from "@based/core";

interface Draft { step: number; made: Block }
const drafts = new WeakMap<WorkspaceStore, Map<string, Draft>>();

/** Direkt nach dem Anlegen aufrufen: der oberste Undo-Schritt ist dann das Anlegen dieser Zeile. */
export function noteDraft(store: WorkspaceStore, db: Database, rowID: string): void {
  const step = store.lastUndoStep, made = store.blocks.get(rowID);
  if (step === undefined || !made || !isTaskTracker(store.blocks.get(db.blockID)) || plainText(made.text)) return;
  let of = drafts.get(store);
  if (!of) drafts.set(store, of = new Map());
  of.set(rowID, { step, made: structuredClone(made) });
}

/** Kein Entwurf mehr: die Zeile ist als eigene Seite offen. */
export function keepDraft(store: WorkspaceStore, rowID: string): void { drafts.get(store)?.delete(rowID); }

/** Steht die Zeile noch genau so da, wie sie angelegt wurde (Name, Felder, Symbol, Ort), ohne Text darin? */
function untouched(store: WorkspaceStore, rowID: string, draft: Draft): boolean {
  const row = store.blocks.get(rowID);
  return !!row && row.trashedAt === undefined && WorkspaceStore.sameContent({ kind: "block", data: row }, { kind: "block", data: draft.made })
    && store.children("b:" + rowID).every((id) => {
      const b = store.blocks.get(id);
      return !b || (b.type === "text" && !plainText(b.text).trim() && !store.children("b:" + id).length);
    });
}

/**
 * Zeile verlassen: ein unberührter Entwurf verschwindet (`true`), alles andere bleibt. Zeigt etwas auf ihn, das dieser
 * Store nicht geladen hat, holt der Worker ihn zurück.
 */
export function dropDraft(store: WorkspaceStore, rowID: string): boolean {
  const draft = drafts.get(store)?.get(rowID);
  if (!draft) return false;
  const empty = untouched(store, rowID, draft);
  // Berührt heißt fertig angelegt: später gelöschter Text macht daraus keinen Entwurf mehr.
  keepDraft(store, rowID);
  if (!empty || store.isReadOnly || pointedAt(store, rowID)) return false;
  // Erst das Anlegen, dann die leeren Absätze: Gibt es den Schritt nicht mehr, bleibt die Zeile ganz.
  const body = [...store.children("b:" + rowID)];
  discardRow(store, rowID, () => {
    store.undoStep(draft.step);
    if (!store.blocks.has(rowID) && body.length) store.transact("Discard empty task", (tx) => store.deleteBlocksIn(tx, body), { undoable: false });
  });
  return !store.blocks.has(rowID);
}
