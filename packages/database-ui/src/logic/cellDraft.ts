// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Text einer Zelle, die beim Ende der App noch offen war (ShellSlots.cellDrafts), beim nächsten Start eintragen.
import { setValue, titleProperty, type WorkspaceStore } from "@based/core";
import { canEdit, sourceLocked } from "./appRows.js";
import { editedTitle, editText, parseTextInput, storedText } from "./values.js";

/** `false`: Dort steht inzwischen etwas anderes, oder Zeile, Feld oder Recht sind weg. Geschrieben ist dann nichts. */
export function restoreCell(store: WorkspaceStore, rowID: string, propID: string, opened: string, text: string): boolean {
  const row = store.blocks.get(rowID), db = row?.parent.startsWith("d:") ? store.databases.get(row.parent.slice(2)) : undefined;
  if (!row || !db || row.trashedAt !== undefined) return false;
  const title = titleProperty(db), prop = title.id === propID ? title : db.properties.find((p) => p.id === propID);
  if (!prop) return false;
  const now = editText(row, prop);
  if (now === text) return true;
  const value = parseTextInput(prop.type, text, prop.numberFormat, storedText(row, prop));
  if (value === undefined) return false;
  // Schon beim Schließen geschrieben: „1,5“ steht als 1.5 da, eine Adresse ohne ihr Leerzeichen.
  if (prop.type !== "title" && value !== null && JSON.stringify(value) === JSON.stringify(row.values?.[prop.id])) return true;
  if (now !== opened || sourceLocked(store, db) || !canEdit(store, db, prop)) return false;
  if (prop.type === "title") store.setText(rowID, editedTitle(row, text));
  else setValue(store, rowID, propID, value);
  return true;
}
