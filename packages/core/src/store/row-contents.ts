// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Eine Datenbank zeigt von ihren Zeilen Titel und Felder, nicht was in ihnen steht. Der Store einer offenen Datenbank
// im Hauptthread führt deshalb die Zeilen ohne Inhalt (worker/host.ts, `ownBlocks`). Wer den Inhalt braucht
// (Duplizieren, Ausfüllen mit AI), holt ihn hierüber vorher – sonst entstünde eine Kopie ohne Text.
import type { DatabaseView } from "../model/records.js";
import type { WorkspaceStore } from "./store.js";

const loaders = new WeakMap<WorkspaceStore, (rowIDs: readonly string[]) => Promise<void>>();

/** Dieser Store kennt den Inhalt der Zeilen nicht; `load` holt ihn. */
export function setRowContentsLoader(store: WorkspaceStore, load: ((rowIDs: readonly string[]) => Promise<void>) | undefined): void {
  if (load) loaders.set(store, load);
  else loaders.delete(store);
}

/** Fehlt diesem Store der Inhalt der Zeilen? */
export const lacksRowContents = (store: WorkspaceStore): boolean => loaders.has(store);

/** Inhalt der Zeilen holen. `undefined`: der Store hat alles, nichts zu warten. */
export function loadRowContents(store: WorkspaceStore, rowIDs: readonly string[]): Promise<void> | undefined {
  return rowIDs.length ? loaders.get(store)?.(rowIDs) : undefined;
}

/** `run` ausführen, sobald der Store den Inhalt der Zeilen hat: sofort, wenn er ihn schon führt. Kommt er nicht, geschieht nichts. */
export function withRowContents(store: WorkspaceStore, rowIDs: readonly string[], run: () => void): void {
  const wait = loadRowContents(store, rowIDs);
  if (!wait) return run();
  // ⌘Z, bevor es so weit ist, meint diesen Schritt und nicht den davor.
  const step = store.expectStep();
  void wait.then(() => { if (step.arrived()) run(); }, () => { step.arrived(); });
}

/** Zeigt die Ansicht den Anfang des Seiteninhalts auf der Karte? (wie `cardCover` in database-ui) */
export function showsRowContents(view: Pick<DatabaseView, "type" | "cardCover">): boolean {
  const cover = view.cardCover as Record<string, unknown> | undefined;
  return cover ? "pageContent" in cover : view.type === "gallery";
}
