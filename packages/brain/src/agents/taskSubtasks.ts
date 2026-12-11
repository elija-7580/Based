// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Unteraufgaben einer Aufgabe (Elija 11.12.2026, Tasks wie bei Macro): die Zeilen, die in der zweiseitigen Relation
// „Sub-tasks“ stehen (`subtasksProperty`), mit Titel und ob sie abgeschlossen sind; neue Unteraufgaben bekommen die
// Aufgabe als „Parent task“ (die Gegenseite pflegt `addRow`).
import { addRow, plainText, pv, subtasksProperty, valueCase, type WorkspaceStore } from "@based/core";
import { statusGroup, statusProperty, taskRowDatabase } from "./taskRows.js";

export interface SubtaskItem { id: string; title: string; done: boolean }

/** Unteraufgaben der Zeile in der Reihenfolge der Relation; `undefined`, wenn die Zeile keine Aufgabe mit Unteraufgaben-Spalte ist. */
export function taskSubtasks(store: WorkspaceStore, rowID: string): SubtaskItem[] | undefined {
  const row = store.blocks.get(rowID);
  const db = taskRowDatabase(store, row);
  const sub = subtasksProperty(db);
  if (!row || !db || !sub) return undefined;
  const c = valueCase(row.values?.[sub.id]);
  const ids = c?.[0] === "relation" && Array.isArray(c[1]) ? (c[1] as unknown[]).filter((v): v is string => typeof v === "string") : [];
  const status = statusProperty(db);
  const out: SubtaskItem[] = [];
  for (const id of ids) {
    const b = store.blocks.get(id);
    if (!b || b.trashedAt !== undefined) continue;
    const g = status ? statusGroup(b, status) : undefined;
    out.push({ id, title: plainText(b.text).trim(), done: !!status && g !== undefined && g === (status.statusGroups?.length ?? 0) - 1 });
  }
  return out;
}

/** Neue Unteraufgabe mit Titel; gibt ihre Kennung zurück. */
export function addSubtask(store: WorkspaceStore, rowID: string, title: string): string | undefined {
  const db = taskRowDatabase(store, store.blocks.get(rowID));
  const sub = subtasksProperty(db);
  const parent = sub?.relation?.syncedPropertyID;
  if (!db || !parent) return undefined;
  return addRow(store, db.id, { title: title.trim(), values: { [parent]: pv("relation", [rowID]) } });
}
