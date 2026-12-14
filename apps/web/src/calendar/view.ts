// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Audit A-R2/A-R3 (14.12.2026): Was der Kalender zeigt, was j/k wählt und was Enter öffnet, kommt aus einer Quelle –
// derselben Woche (nur, wenn ihre Antwort zur angefragten Woche passt) und demselben Kalender (per Kennung, nicht Name).
import type { CalendarEvent } from "@based/brain/calendar";

export interface CalendarPick { id: string; name: string }

/** Gehört der Termin zum gewählten Kalender? Ohne Kennung (älterer Server) bleibt nur der Name. */
export function inCalendar(e: CalendarEvent, only: CalendarPick | undefined): boolean {
  if (!only) return true;
  return e.calendarID !== undefined ? e.calendarID === only.id : e.calendar === only.name;
}

export interface ShownWeek { fromMs: number; events: CalendarEvent[]; loading: boolean }

/**
 * Die Woche, die gezeigt wird. Eine geladene Woche zählt nur, wenn sie zur angefragten passt (A05: sonst stünden die
 * Termine der vorigen Woche unter den neuen Tagen, solange die Antwort fehlt).
 */
export function shownWeek(wantFromMs: number, loaded: { fromMs: number; events: CalendarEvent[] } | undefined): ShownWeek {
  return loaded && loaded.fromMs === wantFromMs ? { ...loaded, loading: false } : { fromMs: wantFromMs, events: [], loading: true };
}

/** Termine, die j/k wählen und Enter öffnet: nur sichtbare, änderbare, in der Reihenfolge der Liste (A02). */
export function editableRows(events: readonly CalendarEvent[], only: CalendarPick | undefined, nowMs: number): CalendarEvent[] {
  return events.filter((e) => e.ref && !e.locked && e.endMs >= nowMs && inCalendar(e, only)).sort((a, b) => a.startMs - b.startMs || a.id.localeCompare(b.id));
}
