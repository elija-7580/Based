// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { PendingRoutineEvent, RoutineJournal } from "@based/brain";
import type { SqlDatabase } from "@based/sync";

/** Only candidate events during settling. A run is the durable source of truth once a rule matches. */
export function routineJournal(db: SqlDatabase): RoutineJournal {
  db.exec("CREATE TABLE IF NOT EXISTS server_routine_pending (id TEXT PRIMARY KEY, event TEXT NOT NULL)");
  db.exec("CREATE TABLE IF NOT EXISTS server_routine_calendar (id TEXT PRIMARY KEY, through_ms INTEGER NOT NULL)");
  return {
    calendarThrough(id) {
      const row = db.all("SELECT through_ms FROM server_routine_calendar WHERE id = ?", [id])[0];
      return row ? Number(row.through_ms) : undefined;
    },
    markCalendar: (id, through) => db.run("INSERT OR REPLACE INTO server_routine_calendar VALUES (?, ?)", [id, through]),
    load: () => db.all("SELECT id, event FROM server_routine_pending").map((row) =>
      [String(row.id), JSON.parse(String(row.event)) as PendingRoutineEvent]),
    put: (key, event) => db.run("INSERT OR REPLACE INTO server_routine_pending VALUES (?, ?)", [key, JSON.stringify(event)]),
    remove: (key) => db.run("DELETE FROM server_routine_pending WHERE id = ?", [key]),
  };
}
