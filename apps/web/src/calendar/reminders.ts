// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Erinnerung vor Terminen (BusyCal: Standard-Alarm). Eine Einstellung je Gerät, nichts steht im Termin: so bleibt das
// Datenformat, wie es ist, und fremde Kalender werden nicht verändert. Rein, ohne DOM.
import type { CalendarEvent } from "@based/brain/calendar";
import { clock, eventKey } from "./planner.js";

/** Termine mit Uhrzeit, deren Erinnerung in (sinceMs, nowMs] fällt und die noch nicht begonnen haben oder gerade beginnen. */
export function dueReminders(events: readonly CalendarEvent[], leadMinutes: number, sinceMs: number, nowMs: number, fired: ReadonlySet<string> = new Set()): CalendarEvent[] {
  if (leadMinutes < 0) return [];
  const lead = leadMinutes * 60_000;
  const seen = new Set<string>();
  return events.filter((e) => {
    const key = eventKey(e);
    const at = e.startMs - lead;
    if (e.allDay || fired.has(key) || seen.has(key) || at <= sinceMs || at > nowMs || e.startMs < nowMs - 60_000) return false;
    seen.add(key);
    return true;
  }).sort((a, b) => a.startMs - b.startMs);
}

/** „Standup · 09:30“ und darunter „In 10 minutes · Room 2“. */
export function reminderText(e: CalendarEvent, nowMs: number): { title: string; body: string } {
  const minutes = Math.max(0, Math.round((e.startMs - nowMs) / 60_000));
  const when = minutes === 0 ? "Starts now" : minutes === 1 ? "In 1 minute" : "In " + minutes + " minutes";
  return { title: e.title + " · " + clock(e.startMs), body: [when, e.location].filter(Boolean).join(" · ") };
}
