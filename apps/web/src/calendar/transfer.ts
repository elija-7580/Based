// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { derivedID } from "@based/core";
import { eventsInWindow, eventICS, looksLikeICS, type CalendarEvent } from "@based/brain/calendar";

function utcDay(ms: number): number {
  const d = new Date(ms);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
}

/** Do not transmit provider credentials, task links, attendee addresses or alarms. */
export function appointmentsICS(events: CalendarEvent[], now = Date.now()) {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Based//Based Calendar//EN", "CALSCALE:GREGORIAN"];
  for (const e of events) {
    const uid = derivedID("calendar-export", e.calendarID ?? "", e.id) + "@based";
    const clean = (s: string) => s.replace(/\r\n?/g, "\n");
    const entry = eventICS(uid, { title: clean(e.title), allDay: e.allDay, location: clean(e.location ?? ""),
      startMs: e.allDay ? utcDay(e.startMs) : e.startMs, endMs: e.allDay ? utcDay(e.endMs) : e.endMs }, now);
    lines.push(entry.slice(entry.indexOf("BEGIN:VEVENT"), entry.lastIndexOf("END:VEVENT") + "END:VEVENT".length));
  }
  return [...lines, "END:VCALENDAR", ""].join("\r\n");
}

export function importPreview(raw: string, year: number) {
  if (!looksLikeICS(raw)) throw new Error("Choose an iCalendar file (.ics).");
  if (!Number.isInteger(year) || year < 1900 || year > 2200) throw new Error("Enter a year between 1900 and 2200.");
  const fromMs = new Date(year, 0, 1).getTime();
  const toMs = new Date(year + 1, 0, 1).getTime();
  return eventsInWindow(raw, { fromMs, toMs }).filter((e) => e.startMs >= fromMs && e.startMs < toMs && e.endMs > e.startMs)
    .map(({ title, startMs, endMs, allDay, location }) => ({ title: title.trim() || "Untitled", startMs, endMs, allDay, ...(location ? { location } : {}) }));
}
