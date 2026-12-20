// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { deviceZone, fromWall, wallAt, zoneKnown, type CalendarEventFields } from "@based/brain/calendar";

const MINUTE = 60_000;
const DAY = 86_400_000;

export interface TimeDraft {
  day: string;
  endDay: string;
  from: string;
  to: string;
  zone: string;
  allDay: boolean;
  // Keep the original instants when the clock repeats at the end of daylight saving.
  sourceStart?: number;
  sourceEnd?: number;
}

export type Range = { startMs: number; endMs: number };

function wallDay(day: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day.trim())) return;
  const date = Date.parse(day.trim() + "T00:00:00Z");
  if (Number.isFinite(date) && new Date(date).toISOString().slice(0, 10) === day.trim()) return date;
}

export function weekday(day: string) {
  const start = wallDay(day);
  return start !== undefined ? new Date(start).getUTCDay() : undefined;
}

function at(day: string, time: string, zone: string, original?: number) {
  const date = wallDay(day);
  const t = /^(\d{1,2})[:.](\d{2})$/.exec(time.trim());
  if (date === undefined || !t || +t[1]! > 23 || +t[2]! > 59 || !zoneKnown(zone)) return;
  const target = date + (+t[1]! * 60 + +t[2]!) * MINUTE;
  if (original !== undefined && Math.floor(wallAt(original, zone) / MINUTE) === target / MINUTE) return original;
  const result = fromWall(target, zone);
  // Reject nonexistent times instead of moving a meeting to the wrong side of a DST gap.
  if (wallAt(result, zone) === target) return result;
}

export function localISO(day: string, time: string) {
  const ms = at(day, time, deviceZone());
  return ms === undefined ? undefined : new Date(ms).toISOString();
}

export function displayZone(zone: string) {
  return zone.replaceAll("_", " ").replaceAll("/", " / ");
}

export function readTime(event: Pick<CalendarEventFields, "startMs" | "endMs" | "allDay" | "zone">): TimeDraft {
  const { startMs, endMs, allDay } = event;
  const zone = !allDay && event.zone && zoneKnown(event.zone) ? event.zone : deviceZone();
  const start = new Date(wallAt(startMs, zone)).toISOString();
  const end = new Date(wallAt(endMs - (allDay ? 1 : 0), zone)).toISOString();
  return {
    day: start.slice(0, 10), endDay: end.slice(0, 10), from: allDay ? "09:00" : start.slice(11, 16),
    to: allDay ? "10:00" : end.slice(11, 16), zone, allDay, sourceStart: startMs, sourceEnd: endMs,
  };
}

/** All-day UI and CalDAV tools use inclusive dates. The workspace uses an exclusive local midnight. */
export function readRange(time: TimeDraft): Range | string {
  const first = wallDay(time.day);
  const last = wallDay(time.endDay);
  if (first === undefined || last === undefined) return "Enter valid dates in YYYY-MM-DD format.";
  if (last < first) return "The end date can’t be before the start date.";
  if (time.allDay) {
    const zone = deviceZone();
    return { startMs: fromWall(first, zone), endMs: fromWall(last + DAY, zone) };
  }
  const startMs = at(time.day, time.from, time.zone, time.sourceStart);
  const endMs = at(time.endDay, time.to, time.zone, time.sourceEnd);
  if (startMs === undefined || endMs === undefined) return "Enter valid times such as 14:30. Check the time zone and daylight saving.";
  if (endMs <= startMs) return "The end must be after the start. For overnight events, choose the next date.";
  return { startMs, endMs };
}

export function caldavTimes(time: TimeDraft, range: Range) {
  return time.allDay ? { start: time.day.trim(), end: time.endDay.trim() } :
    { start: new Date(range.startMs).toISOString(), end: new Date(range.endMs).toISOString() };
}

/** A meeting ending at midnight leaves the following date free. Preserve that on both toggles. */
export function toggleAllDay(time: TimeDraft): TimeDraft {
  const end = wallDay(time.endDay);
  const allDay = !time.allDay;
  const midnight = /^0{1,2}[:.]00$/.test(time.to.trim());
  if (!midnight || end === undefined || (allDay && time.day.trim() >= time.endDay.trim())) return { ...time, allDay };
  return { ...time, allDay, endDay: new Date(end + (allDay ? -DAY : DAY)).toISOString().slice(0, 10) };
}

/** Day counts must follow actual dates across the 23-hour and 25-hour weekends. */
export function durationUnits(time: TimeDraft) {
  const range = readRange(time);
  if (typeof range === "string") return;
  if (time.allDay) return (wallDay(time.endDay)! - wallDay(time.day)!) / DAY + 1;
  return Math.round((range.endMs - range.startMs) / MINUTE);
}

export function durationLabel(n: number, allDay: boolean) {
  if (allDay) return n + (n === 1 ? " day" : " days");
  const hours = Math.floor(n / 60), minutes = n % 60;
  return [hours ? hours + "h" : "", minutes ? minutes + "m" : ""].filter(Boolean).join(" ");
}

/** A bare number means minutes for timed events and dates for all-day events. */
export function durationValue(raw: string, allDay: boolean): number | undefined {
  const text = raw.trim().toLowerCase();
  const match = allDay ? /^(\d+)\s*(d|days?|tage?|w|weeks?|wochen?)?$/.exec(text) :
    /^(?:(\d+)\s*(?:h|hrs?|hours?|std\.?|stunden?))?\s*(?:(\d+)\s*(?:m|min|mins|minutes?|minuten?)?)?$/.exec(text);
  if (!match) return;
  const n = allDay ? Number(match[1]) * (match[2]?.startsWith("w") ? 7 : 1) :
    Number(match[1] ?? 0) * 60 + Number(match[2] ?? 0);
  if (n > 0 && n <= 3660 * (allDay ? 1 : 1440)) return n;
}

export function applyDuration(draft: TimeDraft, units: number): TimeDraft {
  if (draft.allDay) {
    const day = wallDay(draft.day);
    if (day === undefined) return draft;
    return { ...draft, endDay: new Date(day + (units - 1) * DAY).toISOString().slice(0, 10) };
  }
  const startMs = at(draft.day, draft.from, draft.zone, draft.sourceStart);
  if (startMs === undefined) return draft;
  const sourceEnd = startMs + units * MINUTE;
  const end = new Date(wallAt(sourceEnd, draft.zone)).toISOString();
  return { ...draft, to: end.slice(11, 16), endDay: end.slice(0, 10), sourceEnd };
}

export function eventURL(input: string) {
  try {
    const url = new URL(input);
    if ((url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password
      && input.length <= 2048 && !/[\p{Cc}\p{Cf}]/u.test(input)) return url;
  } catch { /* Plain text and unsupported schemes stay inert. */ }
  return undefined;
}

/** Only recognise conferencing hosts, never a lookalike or a URL with credentials. */
export function meetingLink(...fields: Array<string | undefined>) {
  for (const field of fields) {
    for (const match of field?.matchAll(/https:\/\/[^\s<>"']+/gi) ?? []) {
      const url = eventURL(match[0].replace(/[.,;)\]]+$/, ""));
      if (!url || url.protocol !== "https:" || url.port || url.pathname === "/") continue;
      const host = url.hostname;
      if (host === "meet.google.com") return { url, name: "Google Meet" };
      if (host === "teams.microsoft.com" || host === "teams.live.com") return { url, name: "Teams" };
      if (host === "zoom.us" || host.endsWith(".zoom.us")) return { url, name: "Zoom" };
      if (host.endsWith(".webex.com")) return { url, name: "Webex" };
      if (host === "facetime.apple.com") return { url, name: "FaceTime" };
    }
  }
}
