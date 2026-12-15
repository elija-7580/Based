// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Startseite: die Termine der nächsten Tage als Liste je Tag – rein, ohne DOM und ohne Uhr. Tage sind Kalendertage
// der Ortszeit des Geräts (wie brief.ts). Ein mehrtägiger Termin steht an jedem Tag, den er berührt.
import { dayStart } from "../home/brief.js";
import type { CalendarEvent } from "./ics.js";

/** So viele Tage schaut die Startseite voraus, heute eingeschlossen. */
export const AGENDA_DAYS = 7;
/** So viele Zeilen zeigt sie höchstens. */
export const AGENDA_MAX_ROWS = 8;

export interface AgendaEntry {
  /** Eindeutig je Zeile (Termin und Tag). */
  key: string;
  event: CalendarEvent;
  /** „09:00 – 10:30“, „All day“, „until 14:00“, „from 22:00“. */
  time: string;
  /** Schon vorbei (nur heute möglich). */
  past: boolean;
  /** Läuft gerade. */
  now: boolean;
}

export interface AgendaDay {
  startMs: number;
  /** „Today“, „Tomorrow“, „Mon 14 Dec“. */
  label: string;
  entries: AgendaEntry[];
}

export interface Agenda {
  /** Nur Tage mit Terminen, heute zuerst. */
  days: AgendaDay[];
  /** Termine heute, die noch nicht vorbei sind. */
  remainingToday: number;
  /** Der nächste Termin mit Uhrzeit, der noch nicht begonnen hat. */
  next?: CalendarEvent;
  /** Zeilen, die wegen der Obergrenze fehlen. */
  hidden: number;
  empty: boolean;
}

const clock = (ms: number) => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

/** Zeitfenster für das Laden: heute 0:00 bis Ende von Tag 7. */
export function agendaWindow(nowMs: number, days = AGENDA_DAYS): { fromMs: number; toMs: number } {
  return { fromMs: dayStart(nowMs), toMs: dayStart(nowMs, days) };
}

function timeLabel(e: CalendarEvent, dayFrom: number, dayTo: number): string {
  const startsBefore = e.startMs < dayFrom, endsAfter = e.endMs > dayTo;
  if (e.allDay || (startsBefore && endsAfter)) return "All day";
  if (startsBefore) return `until ${clock(e.endMs)}`;
  if (endsAfter) return `from ${clock(e.startMs)}`;
  return e.endMs > e.startMs ? `${clock(e.startMs)} – ${clock(e.endMs)}` : clock(e.startMs);
}

/**
 * `fromMs`: erster Tag eines anderen Fensters (andere Woche in der Kalender-Ansicht); dann heißen die Tage nach dem
 * Datum, nicht „Today“/„Tomorrow“, und „jetzt“ bleibt `nowMs`.
 */
export function agenda(events: readonly CalendarEvent[], nowMs: number, opts: { days?: number; maxRows?: number; fromMs?: number } = {}): Agenda {
  const count = opts.days ?? AGENDA_DAYS, max = opts.maxRows ?? AGENDA_MAX_ROWS;
  const out: Agenda = { days: [], remainingToday: 0, hidden: 0, empty: true };
  let rows = 0;
  const base = opts.fromMs ?? nowMs;
  const shifted = dayStart(base) !== dayStart(nowMs);
  for (let i = 0; i < count; i++) {
    const from = dayStart(base, i), to = dayStart(base, i + 1);
    const entries: AgendaEntry[] = [];
    for (const e of events) {
      // Berührt den Tag: beginnt vor dessen Ende und endet nach dessen Beginn (ein Termin ohne Dauer zählt am Beginn).
      const touches = e.startMs < to && (e.endMs > from || (e.endMs === e.startMs && e.startMs >= from));
      if (!touches) continue;
      const past = e.allDay ? false : e.endMs <= nowMs && e.startMs < nowMs;
      const now = !e.allDay && e.startMs <= nowMs && e.endMs > nowMs;
      if (i === 0 && !past && !shifted) out.remainingToday++;
      if (!e.allDay && e.startMs > nowMs && (!out.next || e.startMs < out.next.startMs)) out.next = e;
      if (rows >= max) { out.hidden++; continue; }
      rows++;
      entries.push({ key: `${e.id}:${from}`, event: e, time: timeLabel(e, from, to), past, now });
    }
    if (!entries.length) continue;
    entries.sort((a, b) => Number(b.event.allDay) - Number(a.event.allDay) || a.event.startMs - b.event.startMs);
    const label = !shifted && i === 0 ? "Today" : !shifted && i === 1 ? "Tomorrow" : new Date(from).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
    out.days.push({ startMs: from, label, entries });
  }
  out.empty = out.days.length === 0;
  return out;
}

/** „3 events left today“, „Nothing else today“ – die Zeile über der Liste. */
export function agendaSummary(a: Agenda, nowMs: number): string {
  if (a.empty) return "Nothing in your calendars for the next 7 days";
  const left = a.remainingToday === 0 ? "Nothing else today" : `${a.remainingToday} ${a.remainingToday === 1 ? "event" : "events"} left today`;
  if (!a.next) return left;
  const mins = Math.round((a.next.startMs - nowMs) / 60_000);
  if (mins > 0 && mins < 60) return `${left} · next in ${mins} min`;
  return left;
}
