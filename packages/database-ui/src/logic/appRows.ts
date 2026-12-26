// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zeilen, die die App selbst schreibt (Datenbank „Runs“): Stand, Agent, Beginn, Dauer, Kosten und Herkunft gehören dem
// Lauf. Von Hand gesetzt, stünde dort etwas, das nicht stimmt („Done“, obwohl die Freigabe noch wartet), und der
// nächste Schritt des Laufs überschriebe es. Auch neue Zeilen legt nur ein Lauf an. Eigene Felder, Name, Ansichten,
// Sortierung und Filter bleiben frei; Löschen legt die Zeile wie überall in den Papierkorb.
import { completionOf, importPendingSource, isRunsDatabase, pageFormat, RUN_ROW_PROPERTIES, setCompleted, type Completion, type Database, type PropertySchema, type WorkspaceStore } from "@based/core";
import { isEditable } from "../cells/editable.js";

const WRITTEN = new Set<string>(Object.values(RUN_ROW_PROPERTIES));

/** Legt nur die App Zeilen in dieser Datenbank an? */
export const hasAppRows = (store: WorkspaceStore, db: Database): boolean => isRunsDatabase(store.blocks.get(db.blockID));

/** Schreibt die App dieses Feld selbst? */
export const isAppProperty = (store: WorkspaceStore, db: Database, propertyID: string): boolean => WRITTEN.has(propertyID) && hasAppRows(store, db);

/** Lässt sich das Feld von Hand ändern (Checkboxen eingeschlossen)? Ob die Datenbank gesperrt ist, prüft der Aufrufer. */
export const canEdit = (store: WorkspaceStore, db: Database, p: PropertySchema): boolean =>
  (p.type === "checkbox" || isEditable(p.type)) && !isAppProperty(store, db, p.id);

/** Wie `completionOf`, aber nur, wenn man selbst abhaken darf. */
export function checkable(store: WorkspaceStore, db: Database): Completion | undefined {
  const c = completionOf(db);
  return c && !isAppProperty(store, db, c.property.id) ? c : undefined;
}

/**
 * Darf man in dieser Datenbank nichts ändern? Gefragt wird für Zeilen, die in einer anderen zu sehen sind (Widget eines
 * Dashboards): Dort gilt, was für die Seite der Quelle gilt, nicht nur die Sperre des Dashboards.
 */
export function sourceLocked(store: WorkspaceStore, db: Database): boolean {
  const home = store.blocks.get(db.blockID);
  return db.locked === true || home?.trashedAt !== undefined || importPendingSource(home) !== undefined || pageFormat(store, db.blockID).locked;
}

/** Eine Zeile abhaken, wo immer sie gerade zu sehen ist: Es gilt der Status ihrer eigenen Datenbank. */
export function checkRow(store: WorkspaceStore, rowID: string, done: boolean): void {
  const row = store.blocks.get(rowID), db = row && store.databases.get(row.parent.slice(2)), completion = db && checkable(store, db);
  if (completion && row.trashedAt === undefined && !sourceLocked(store, db)) setCompleted(store, rowID, completion, done);
}
