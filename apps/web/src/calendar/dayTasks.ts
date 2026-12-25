// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Fällige Aufgaben im Kalender, wie in BusyCal: jede steht an ihrem Fälligkeitstag, und was überfällig und noch offen
// ist, wandert auf heute. Rein, ohne DOM. Die Zeilen kommen aus `dueItems` (@based/brain/home).
import type { DueItem } from "@based/brain/home";
import { startOfDay } from "./planner.js";

export interface DayTask { rowID: string; title: string; list: string; dueMs: number; allDay: boolean; overdue: boolean }

/** Aufgaben je Tag (lokale Mitternacht). Überfälliges liegt auf `today`, zuerst und nach Alter. Doppelte Zeilen zählen einmal. */
export function tasksByDay(items: readonly DueItem[], today: number): Map<number, DayTask[]> {
  const out = new Map<number, DayTask[]>();
  const seen = new Set<string>();
  for (const item of [...items].sort((a, b) => a.dueMs - b.dueMs || (a.rowID < b.rowID ? -1 : 1))) {
    if (item.undated || item.todoID || seen.has(item.rowID)) continue;
    seen.add(item.rowID);
    const due = startOfDay(item.dueMs);
    const overdue = due < today;
    const day = overdue ? today : due;
    const list = out.get(day) ?? [];
    list.push({ rowID: item.rowID, title: item.title, list: item.databaseTitle, dueMs: item.dueMs, allDay: item.allDay, overdue });
    out.set(day, list);
  }
  for (const list of out.values()) list.sort((a, b) => Number(b.overdue) - Number(a.overdue) || a.dueMs - b.dueMs);
  return out;
}

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
/** Zeile unter dem Titel: „Tasks · due 3 Dec“ bei Überfälligem, sonst der Name der Liste. */
/** „3 Dec“: wann eine überfällige Aufgabe fällig war. */
export const dueDate = (t: DayTask) => day.format(t.dueMs);
export const taskHint = (t: DayTask) => t.overdue ? t.list + " · due " + day.format(t.dueMs) : t.list;
