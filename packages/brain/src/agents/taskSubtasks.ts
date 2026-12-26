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

/**
 * Neue Unteraufgabe mit Titel; gibt ihre Kennung zurück. Sie steht im Projekt ihrer Aufgabe (Astra, 26.12.2026,
 * Befund 10): ohne das fehlte sie, sobald man nach dem Projekt filterte.
 */
export function addSubtask(store: WorkspaceStore, rowID: string, title: string): string | undefined {
  const row = store.blocks.get(rowID);
  const db = taskRowDatabase(store, row);
  const sub = subtasksProperty(db);
  const parent = sub?.relation?.syncedPropertyID;
  if (!db || !parent) return undefined;
  const project = db.properties.find((p) => p.type === "select" && p.name === "Project");
  const of = project && valueCase(row?.values?.[project.id])?.[1];
  const known = typeof of === "string" && project!.options?.some((o) => o.id === of);
  return addRow(store, db.id, { title: title.trim(), values: { [parent]: pv("relation", [rowID]), ...(known ? { [project!.id]: pv("select", of) } : {}) } });
}
