// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mehrere Personen oder Firmen auf einmal (28.12.2026): archivieren, zurückholen, löschen, in eine Pipeline aufnehmen,
// zusammenführen. Je Aufruf ein Undo-Schritt, damit ⌘Z alles zusammen zurücknimmt. Was nicht geht, zählt als
// `skipped` und wird genannt, statt den Rest aufzuhalten.
import { trashPages, type WorkspaceStore } from "@based/core";
import { COMPANIES_DB_ID, PEOPLE_DB_ID, addEntry, isRow, listPipelines, updateRecord } from "./customers.js";
import { isSourceRow, peopleSource } from "./peopleSource.js";
import { merge } from "./relations.js";

export interface BulkResult { done: number; skipped: number }

const inCRM = (store: WorkspaceStore, id: string): boolean => {
  const b = store.blocks.get(id);
  return isRow(b) && (b.parent === "d:" + PEOPLE_DB_ID || b.parent === "d:" + COMPANIES_DB_ID);
};
const result = (ids: readonly string[], done: number): BulkResult => ({ done, skipped: ids.length - done });

/** Archivieren oder zurückholen. Zeilen der eigenen Personen-Datenbank kennen kein Archiv und bleiben, wie sie sind. */
export function archiveRecords(store: WorkspaceStore, wanted: readonly string[], archived: boolean): BulkResult {
  const ids = [...new Set(wanted)], known = ids.filter((id) => inCRM(store, id));
  if (known.length) store.atomic(archived ? "Archive" : "Restore", () => { for (const id of known) updateRecord(store, id, { archived }); });
  return result(ids, known.length);
}

/** In den Papierkorb, auch Zeilen der eigenen Personen-Datenbank. */
export function removeRecords(store: WorkspaceStore, wanted: readonly string[]): BulkResult {
  const ids = [...new Set(wanted)], src = peopleSource(store);
  const known = ids.filter((id) => inCRM(store, id) || (src !== undefined && isSourceRow(store.blocks.get(id), src)));
  if (known.length) trashPages(store, known);
  return result(ids, known.length);
}

/** In eine Pipeline aufnehmen. Wer schon drin ist (Personen) oder nicht hineingehört, zählt als übersprungen. */
export function addEntries(store: WorkspaceStore, pipelineID: string, wanted: readonly string[]): BulkResult {
  const ids = [...new Set(wanted)];
  if (!listPipelines(store).some((p) => p.id === pipelineID)) return result(ids, 0);
  return store.atomic("Add to pipeline", () => result(ids, ids.filter((id) => "rowID" in addEntry(store, pipelineID, id)).length));
}

/** Mehrere Dubletten nacheinander in einen Record; die Reihenfolge entscheidet, woher Leeres zuerst gefüllt wird. */
export function mergeRecords(store: WorkspaceStore, keepID: string, dropIDs: readonly string[]): BulkResult {
  const ids = [...new Set(dropIDs)];
  return store.atomic("Merge", () => result(ids, ids.filter((id) => merge(store, keepID, id)).length));
}
