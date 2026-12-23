// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Erinnerung vor Terminen (BusyCal: Standard-Alarm). Eine Einstellung je Gerät; ein Based-Termin kann zusätzlich seine
// eigene Zeit tragen (`remind`, optional, docs/data-format.md). Fremde Kalender werden nicht verändert. Rein, ohne DOM.
import type { CalendarEvent } from "@based/brain/calendar";
import { clock, eventKey } from "./planner.js";

/** Termine mit Uhrzeit, deren Erinnerung in (sinceMs, nowMs] fällt und die noch nicht begonnen haben oder gerade beginnen. */
/** Die Minuten, die für diesen Termin gelten: seine eigenen, sonst die des Geräts. Unter 0 heißt keine Erinnerung. */
export function leadOf(e: Pick<CalendarEvent, "remind">, deviceMinutes: number): number {
  return typeof e.remind === "number" ? e.remind : deviceMinutes;
}

/** Auswahl im Termin; „default“ lässt das Feld weg. Mit „Default“ acht Zeilen: so viele zeigt das Menü ganz, ohne zu rollen. */
export const REMIND_CHOICES = [-1, 0, 5, 10, 30, 60, 1440] as const;
export const LONGEST_REMIND_MINUTES = 1440;

export function leadLabel(minutes: number): string {
  if (minutes < 0) return "None";
  if (minutes === 0) return "At the start";
  if (minutes % 1440 === 0) return minutes === 1440 ? "1 day before" : minutes / 1440 + " days before";
  if (minutes % 60 === 0) return minutes === 60 ? "1 hour before" : minutes / 60 + " hours before";
  return minutes + " minutes before";
}

export function dueReminders(events: readonly CalendarEvent[], leadMinutes: number, sinceMs: number, nowMs: number, fired: ReadonlySet<string> = new Set()): CalendarEvent[] {
  const seen = new Set<string>();
  return events.filter((e) => {
    const key = eventKey(e);
    const minutes = leadOf(e, leadMinutes);
    if (minutes < 0) return false;
    const at = e.startMs - minutes * 60_000;
    if (e.allDay || fired.has(key) || seen.has(key) || at <= sinceMs || at > nowMs || e.startMs < nowMs - 60_000) return false;
    seen.add(key);
    return true;
  }).sort((a, b) => a.startMs - b.startMs);
}

/** „Standup · 09:30“ und darunter „In 10 minutes · Room 2“. */
export function reminderText(e: CalendarEvent, nowMs: number): { title: string; body: string } {
  const minutes = Math.max(0, Math.round((e.startMs - nowMs) / 60_000));
  const hours = Math.round(minutes / 60);
  const when = minutes === 0 ? "Starts now" : minutes === 1 ? "In 1 minute" : minutes < 90 ? "In " + minutes + " minutes"
    : hours < 24 ? "In " + hours + " hours" : hours < 36 ? "In 1 day" : "In " + Math.round(hours / 24) + " days";
  return { title: e.title + " · " + clock(e.startMs), body: [when, e.location].filter(Boolean).join(" · ") };
}
