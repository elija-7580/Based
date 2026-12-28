// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { databaseOfRow, isTrashed, makeRecordID, WORKSPACE_TASKS_DATABASE_ID, type WorkspaceStore } from "@based/core";
import { getRecord, listRecords, putRecord, removeRecord, updateRecord } from "../agents/records.js";
import { deviceZone, fromWall, wallAt, zoneKnown, type CalendarEvent, type CalendarEventFields, type EventRecurrence, type ICSWindow } from "./ics.js";

export const WORKSPACE_EVENT = "calendarEvent";
export const LOCAL_CALENDAR = { id: "based:workspace", name: "Based", readOnly: false };
/** `remind: null` clears the event's own reminder, so the device's setting applies again. */
type Fields = Omit<CalendarEventFields, "remind"> & { recurrence?: EventRecurrence | null; remind?: number | null | undefined };
/** Longest reminder an event may carry: four weeks, as in iCalendar practice. */
export const MAX_REMIND_MINUTES = 40_320;
type SavedFields = CalendarEventFields & { day?: string; endDay?: string };
type EventData = SavedFields & {
  v: 1; revision: string; recurrence?: EventRecurrence;
  /** Written by someone else (a booking, an imported calendar file). Set once when the event is created. */
  outside?: true;
  /** Keys are ORIGINAL calendar dates in the series' zone. A null exception skips that date. */
  exceptions?: Record<string, SavedFields | null>;
};
type Scope = { ref: string; scope?: "occurrence" | "series" };
export type EventChange = { kind: "create"; fields: Fields; outside?: true }
  | ({ kind: "update"; fields: Fields } & Scope) | ({ kind: "delete" } & Scope);

const DAY = 86_400_000;
const dayUTC = (ms: number) => Math.floor(ms / DAY) * DAY;
const iso = (wall: number) => new Date(wall).toISOString().slice(0, 10);
const dayMs = (text: string) => Date.parse(text + "T00:00:00Z");
const isDay = (v: string) => typeof v === "string" && /^\d{4}-\d\d-\d\d$/.test(v) && Number.isFinite(dayMs(v)) && iso(dayMs(v)) === v;
const overlaps = (e: CalendarEventFields, w: ICSWindow) => e.startMs < w.toMs && e.endMs > w.fromMs;

function valid(f: Omit<SavedFields, "remind"> & { remind?: number | null | undefined }) {
  const text = (v: unknown, length: number) => v === undefined || (typeof v === "string" && v.length <= length);
  return !!f && ((f.day === undefined && f.endDay === undefined) || (f.allDay && f.day !== undefined && f.endDay !== undefined
    && isDay(f.day) && isDay(f.endDay) && f.day < f.endDay))
    && text(f.taskID, 200) && text(f.location, 2000) && text(f.notes, 16_000)
    && text(f.url, 2048) && (!f.url || safeCalendarURL(f.url))
    && text(f.zone, 80) && (f.zone === undefined || zoneKnown(f.zone))
    && typeof f.title === "string" && f.title.trim().length > 0 && f.title.length <= 1000
    && (f.free === undefined || typeof f.free === "boolean")
    && (f.remind === undefined || f.remind === null || (Number.isInteger(f.remind) && f.remind >= -1 && f.remind <= MAX_REMIND_MINUTES))
    && typeof f.allDay === "boolean" && Number.isSafeInteger(f.startMs) && Number.isSafeInteger(f.endMs)
    && f.endMs > f.startMs && f.startMs >= Date.UTC(100, 0, 1) && f.endMs < Date.UTC(10000, 0, 1);
}

function safeCalendarURL(value: string) {
  try {
    const u = new URL(value);
    return /^https?:$/.test(u.protocol) && !u.username && !u.password && !/[\p{Cc}\p{Cf}]/u.test(value);
  } catch { return false; }
}

function firstWall(e: SavedFields) {
  return e.allDay && e.day ? dayMs(e.day) : wallAt(e.startMs, e.zone ?? deviceZone());
}

function validRule(rule: EventRecurrence, e: SavedFields) {
  const first = firstWall(e);
  return ["daily", "weekly", "monthly", "yearly"].includes(rule.frequency)
    && (rule.interval === undefined || (Number.isInteger(rule.interval) && rule.interval >= 1 && rule.interval <= 999))
    && (rule.until === undefined || (isDay(rule.until) && rule.until >= iso(first)))
    && (rule.weekdays === undefined || (Array.isArray(rule.weekdays) && rule.weekdays.length > 0
      && rule.weekdays.length <= 7 && rule.frequency === "weekly"
      && rule.weekdays.every((n) => Number.isInteger(n) && n >= 0 && n <= 6)))
    && e.endMs - e.startMs <= 366 * DAY;
}

/** Test a candidate in wall-clock days, jumping straight to the window even for decades-old series. */
function occurs(rule: EventRecurrence, first: number, day: number) {
  const elapsed = (day - dayUTC(first)) / DAY;
  if (elapsed < 0 || (rule.until && day > dayMs(rule.until))) return false;
  const n = rule.interval ?? 1;
  if (rule.frequency === "daily") return elapsed % n === 0;
  const a = new Date(first), b = new Date(day);
  if (rule.frequency === "weekly") {
    const weeks = Math.floor((elapsed + (a.getUTCDay() + 6) % 7) / 7);
    return weeks % n === 0 && (rule.weekdays ?? [a.getUTCDay()]).includes(b.getUTCDay());
  }
  if (a.getUTCDate() !== b.getUTCDate()) return false;
  const years = b.getUTCFullYear() - a.getUTCFullYear();
  const months = years * 12 + b.getUTCMonth() - a.getUTCMonth();
  return rule.frequency === "monthly" ? months % n === 0 : months % (12 * n) === 0;
}

/** Bookings from before the mark (26. 12. 2026) are recognised by their title: „… · Name (address)“. */
const fromOutside = (e: EventData) => e.outside === true || / · .+ \([^\s()]+@[^\s()]+\)$/.test(e.title);

/** Only expose display fields, never the full set of private exceptions in a calendar result. */
function project(e: SavedFields, viewer: string): CalendarEventFields {
  const date = e.allDay && !!e.day && !!e.endDay;
  return {
    title: e.title, allDay: e.allDay,
    startMs: date ? fromWall(dayMs(e.day!), viewer) : e.startMs,
    endMs: date ? fromWall(dayMs(e.endDay!), viewer) : e.endMs,
    ...(e.zone ? { zone: e.allDay ? viewer : e.zone } : {}),
    ...(e.notes ? { notes: e.notes } : {}), ...(e.url ? { url: e.url } : {}), ...(e.free ? { free: true } : {}),
    ...(typeof e.remind === "number" ? { remind: e.remind } : {}),
    ...(e.taskID ? { taskID: e.taskID } : {}), ...(e.location ? { location: e.location } : {}),
  };
}

function instance(id: string, data: EventData, viewer: string, day?: number): CalendarEvent | undefined {
  const seriesID = "workspace:" + id;
  const fields = project(data, viewer);
  const outside = fromOutside(data) ? { outside: true as const } : {};
  const base = { ...fields, ...outside, calendar: LOCAL_CALENDAR.name, calendarID: LOCAL_CALENDAR.id, id: seriesID, ref: seriesID + ":" + data.revision };
  if (!data.recurrence) return day === undefined ? base : undefined;
  const first = firstWall(data);
  if (day === undefined || !occurs(data.recurrence, first, day)) return;
  const date = iso(day);
  const replacement = data.exceptions?.[date];
  if (replacement === null || (replacement !== undefined && !valid(replacement))) return;
  const originalStartMs = data.allDay ? fromWall(day, viewer) : day === dayUTC(first) ? data.startMs
    : fromWall(day + first - dayUTC(first), data.zone ?? viewer);
  const endMs = data.allDay && data.endDay ? fromWall(day + dayMs(data.endDay) - first, viewer)
    : originalStartMs + data.endMs - data.startMs;
  const current = replacement ? project(replacement, viewer) : { ...fields, startMs: originalStartMs, endMs };
  return {
    ...current, ...outside, id: base.id + "@" + date, ref: base.ref + ":" + date,
    calendar: LOCAL_CALENDAR.name, calendarID: LOCAL_CALENDAR.id, recurrence: data.recurrence, seriesID,
    originalStartMs, seriesStartMs: fields.startMs, seriesEndMs: fields.endMs, seriesFields: fields,
  };
}

/** Include series outside the initial agenda. Range views use this to invalidate cached windows. */
export function workspaceCalendarRevision(store: WorkspaceStore): string {
  return listRecords<EventData>(store, WORKSPACE_EVENT).map(({ id, data }) => id + ":" + data.revision).sort().join(",");
}

export function workspaceEvents(store: WorkspaceStore, window?: ICSWindow): CalendarEvent[] {
  const viewer = window?.zone && zoneKnown(window.zone) ? window.zone : deviceZone();
  const now = Date.now();
  const range = window ?? { fromMs: now - 30 * DAY, toMs: now + 90 * DAY };
  if (!Number.isFinite(range.fromMs) || !Number.isFinite(range.toMs) || range.toMs <= range.fromMs) return [];
  if (range.toMs - range.fromMs > 5 * 366 * DAY) throw new Error("Choose a calendar range of at most five years.");
  const out: CalendarEvent[] = [];
  for (const { id, data } of listRecords<EventData>(store, WORKSPACE_EVENT)) {
    if (!valid(data) || typeof data.revision !== "string") continue;
    if (!data.recurrence) {
      const one = instance(id, data, viewer)!;
      if (!window || overlaps(one, range)) out.push(one);
      continue;
    }
    if (validRule(data.recurrence, data)) out.push(...occurrences(id, data, data.recurrence, viewer, range));
  }
  return out.sort(byStart);
}

const byStart = (a: CalendarEvent, b: CalendarEvent) => a.startMs - b.startMs || a.id.localeCompare(b.id);

function occurrences(id: string, data: EventData, rule: EventRecurrence, viewer: string, range: ICSWindow): CalendarEvent[] {
  const out: CalendarEvent[] = [];
  const first = firstWall(data);
  // Include ongoing events and allow for offsets and DST changes. Never scan from the start of a series.
  const start = Math.max(dayUTC(first), dayUTC(range.fromMs - (data.endMs - data.startMs)) - 2 * DAY);
  const end = range.toMs + 2 * DAY;
  const add = (day: number) => {
    const item = instance(id, data, viewer, day);
    if (item && overlaps(item, range)) out.push(item);
  };
  for (let d = start; d < end; d += DAY) if (occurs(rule, first, d)) add(d);
  // A moved exception can originate outside the requested window.
  for (const [date, moved] of Object.entries(data.exceptions ?? {})) {
    if (!moved || !isDay(date)) continue;
    const d = dayMs(date);
    if (d < start || d >= end) add(d);
  }
  return out;
}

/** The occurrence a series stands for: the running or next one, else the latest, else its first date. */
function representative(id: string, data: EventData, viewer: string, now: number): CalendarEvent | undefined {
  if (!data.recurrence) return instance(id, data, viewer);
  if (!validRule(data.recurrence, data)) return;
  // Erst ein kurzes Fenster: eine tägliche Reihe ergäbe sonst 370 Vorkommen, um das nächste zu finden.
  const rule = data.recurrence, spans = [32 * DAY, 370 * DAY];
  const near = (from: (span: number) => ICSWindow, at: 0 | -1) => {
    for (const span of spans) {
      const found = occurrences(id, data, rule, viewer, from(span));
      if (found.length) return found.sort(byStart).at(at);
    }
    return undefined;
  };
  return near((span) => ({ fromMs: now, toMs: now + span }), 0)
    ?? near((span) => ({ fromMs: now - span, toMs: now }), -1)
    ?? instance(id, data, viewer, dayUTC(firstWall(data)));
}

/** One entry per saved event or series, for finding it by name. The ID stays the same on every device. */
export function workspaceEventIndex(store: WorkspaceStore, now = Date.now()): { id: string; title: string; startMs: number }[] {
  const out: { id: string; title: string; startMs: number }[] = [];
  const viewer = deviceZone();
  for (const { id, data } of listRecords<EventData>(store, WORKSPACE_EVENT)) {
    if (!valid(data) || typeof data.revision !== "string") continue;
    const event = representative(id, data, viewer, now);
    if (event) out.push({ id: "workspace:" + id, title: data.title, startMs: event.startMs });
  }
  return out;
}

/** Every event or series planned for this task, by start. A series stands once, with its next date. */
export function workspaceEventsOfTask(store: WorkspaceStore, taskID: string, now = Date.now()): CalendarEvent[] {
  const out: CalendarEvent[] = [];
  const viewer = deviceZone();
  for (const { id, data } of listRecords<EventData>(store, WORKSPACE_EVENT)) {
    if (data?.taskID !== taskID || !valid(data) || typeof data.revision !== "string") continue;
    const event = representative(id, data, viewer, now);
    if (event) out.push({ ...event, id: "workspace:" + id });
  }
  return out.sort(byStart);
}

/** The event behind an ID from `workspaceEvents` (one occurrence) or `workspaceEventIndex` (event or series). */
export function workspaceEventByID(store: WorkspaceStore, eventID: string, now = Date.now()): CalendarEvent | undefined {
  const [type, id, extra] = eventID.split("@")[0]!.split(":");
  const date = eventID.split("@")[1];
  if (type !== "workspace" || !id || extra !== undefined || (date !== undefined && !isDay(date))) return;
  const data = getRecord<EventData>(store, WORKSPACE_EVENT, id)?.data;
  if (!data || !valid(data)) return;
  return date && data.recurrence ? instance(id, data, deviceZone(), dayMs(date)) : representative(id, data, deviceZone(), now);
}

function lookup(store: WorkspaceStore, ref: string) {
  const [type, id, revision, date, ...extra] = ref.split(":");
  if (type !== "workspace" || !id || !revision || extra.length || (date !== undefined && !isDay(date))) return;
  const data = getRecord<EventData>(store, WORKSPACE_EVENT, id)?.data;
  if (!data || !valid(data) || data.revision !== revision || (!!data.recurrence !== !!date)
    || (data.recurrence && !validRule(data.recurrence, data))) return;
  const event = instance(id, data, deviceZone(), date ? dayMs(date) : undefined);
  return event && { event, data, id, date };
}

/** Resolve a fresh revision, including moved and distant occurrences outside the agenda snapshot. */
export function workspaceEventByRef(store: WorkspaceStore, ref: string) {
  return lookup(store, ref)?.event;
}

/** Read back a saved event using the original recurrence day, regardless of its new date. */
export function workspaceEventAfterChange(store: WorkspaceStore, id: string, occurrenceRef?: string) {
  const data = getRecord<EventData>(store, WORKSPACE_EVENT, id)?.data;
  if (!data || !valid(data)) return;
  const day = occurrenceRef?.split(":")[3];
  if (data.recurrence && day && isDay(day)) {
    const selected = instance(id, data, deviceZone(), dayMs(day));
    if (selected) return selected;
  }
  return instance(id, data, deviceZone(), data.recurrence ? dayUTC(firstWall(data)) : undefined);
}

function normalized(store: WorkspaceStore, f: Fields, prior?: CalendarEventFields): SavedFields {
  if (!valid(f)) throw new Error("Check the event’s title, times, link and time zone.");
  if (f.taskID && f.taskID !== prior?.taskID && (databaseOfRow(store, f.taskID)?.id !== WORKSPACE_TASKS_DATABASE_ID || isTrashed(store, f.taskID))) {
    throw new Error("The task is no longer available. Choose an open task or clear the link.");
  }
  const zone = f.zone ?? (f.allDay ? deviceZone() : prior?.zone ?? deviceZone());
  const day = f.allDay ? iso(wallAt(f.startMs, zone)) : undefined;
  const endDay = f.allDay ? iso(wallAt(f.endMs, zone)) : undefined;
  if (day && endDay && (endDay <= day || !isDay(day) || !isDay(endDay))) throw new Error("All-day events need an exclusive end date.");
  // Only events that were given their own reminder carry the field; everything else stays as it was written.
  const remind = f.remind === undefined ? prior?.remind : f.remind;
  return {
    ...(typeof remind === "number" ? { remind } : {}),
    title: f.title.trim(), startMs: f.startMs, endMs: f.endMs, allDay: f.allDay, zone,
    ...(day && endDay ? { day, endDay } : {}), taskID: f.taskID ?? prior?.taskID ?? "",
    location: (f.location ?? prior?.location ?? "").trim(), notes: f.notes ?? prior?.notes ?? "",
    url: (f.url ?? prior?.url ?? "").trim(), free: f.free ?? prior?.free ?? false,
  };
}

function validateSeries(series: EventData) {
  if (series.recurrence && !validRule(series.recurrence, series)) throw new Error("Check the repeat interval, weekdays and last date.");
  const first = firstWall(series);
  if (series.recurrence?.weekdays && !series.recurrence.weekdays.includes(new Date(first).getUTCDay())) {
    throw new Error("Include the starting weekday or move the start date to a selected day.");
  }
  for (const [date, item] of Object.entries(series.exceptions ?? {})) {
    if (series.recurrence && occurs(series.recurrence, first, dayMs(date))) continue;
    if (item) throw new Error("This change would discard an edited occurrence. Keep its date in the series.");
    delete series.exceptions![date];
  }
}

/** A stale editor must not undo an edit already received from a different device. */
export function changeWorkspaceEvent(store: WorkspaceStore, change: EventChange) {
  if (store.isReadOnly) throw new Error("This workspace is read-only.");
  const revision = makeRecordID();
  if (change.kind === "create") {
    const fields = normalized(store, change.fields);
    const data: EventData = { ...fields, v: 1, revision, ...(change.outside ? { outside: true as const } : {}), ...(change.fields.recurrence ? { recurrence: structuredClone(change.fields.recurrence) } : {}) };
    validateSeries(data);
    const id = makeRecordID();
    store.transact("Create event", (tx) => putRecord(store, tx, WORKSPACE_EVENT, id, data.title, data));
    return id;
  }
  const prev = lookup(store, change.ref);
  if (!prev) throw new Error("The event has changed or was removed. Reopen it before saving.");
  const { id, data, event, date } = prev;
  if (date && change.scope !== "occurrence" && change.scope !== "series") throw new Error("Choose this occurrence or the whole series.");
  if (date && change.scope === "occurrence") {
    const item = change.kind === "delete" ? null : normalized(store, change.fields, event);
    store.transact(item ? "Change occurrence" : "Skip occurrence", (tx) => {
      updateRecord<EventData>(tx, WORKSPACE_EVENT, id, (next) => {
        next.revision = revision;
        next.exceptions ??= {};
        next.exceptions[date] = item;
      });
    });
  } else if (change.kind === "delete") {
    store.transact("Delete event", (tx) => removeRecord(tx, id));
  } else {
    const fields = normalized(store, change.fields, event.seriesFields ?? event);
    const updated: EventData = { ...structuredClone(data), ...fields, revision };
    if (!fields.allDay) { delete updated.day; delete updated.endDay; }
    if (fields.remind === undefined) delete updated.remind;
    if (change.fields.recurrence === null) delete updated.recurrence;
    else if (change.fields.recurrence) updated.recurrence = structuredClone(change.fields.recurrence);
    // Another device moved the series while a day was edited here: that day is already gone and must not block this edit.
    for (const day of Object.keys(updated.exceptions ?? {})) if (!data.recurrence || !occurs(data.recurrence, firstWall(data), dayMs(day))) delete updated.exceptions![day];
    validateSeries(updated);
    store.transact("Edit event", (tx) => {
      updateRecord<EventData>(tx, WORKSPACE_EVENT, id, (current) => {
        if (!updated.allDay) { delete current.day; delete current.endDay; }
        if (!updated.recurrence) delete current.recurrence;
        if (updated.remind === undefined) delete current.remind;
        Object.assign(current, updated);
      }, updated.title);
    });
  }
  return id;
}

/**
 * Several changes as one undo step: all or none. Occurrences of one series share a revision, and the first change
 * replaces it. References with the revision the caller saw follow along; anything older is still rejected.
 */
export function changeWorkspaceEvents(store: WorkspaceStore, changes: readonly EventChange[]): string[] {
  if (!Array.isArray(changes) || !changes.length || changes.length > 500) throw new Error("Select up to 500 events.");
  const seen = new Map<string, { from: string; to: string }>();
  return store.atomic("Change events", () => changes.map((change) => {
    if (change.kind === "create") return changeWorkspaceEvent(store, change);
    const [type, id = "", revision = "", ...date] = change.ref.split(":");
    const known = seen.get(id);
    const ref = known && known.from === revision ? [type, id, known.to, ...date].join(":") : change.ref;
    changeWorkspaceEvent(store, { ...change, ref });
    const now = getRecord<EventData>(store, WORKSPACE_EVENT, id)?.data.revision;
    if (now) seen.set(id, { from: revision, to: now });
    return id;
  }));
}

/** Import occurrences as independent local appointments without guests, alarms or external actions. */
export function importAppointments(store: WorkspaceStore, fields: Fields[]) {
  if (!Array.isArray(fields) || fields.length > 500 || !fields.every((f) => valid(f) && !f.taskID && !f.recurrence))
    throw new Error("Select up to 500 valid appointments.");
  const key = (f: Fields) => JSON.stringify([f.title.trim(), f.startMs, f.endMs, f.allDay, f.location?.trim() || ""]);
  const seen = new Set(workspaceEvents(store).map(key));
  let added = 0;
  store.atomic("Import calendar", () => {
    for (const entry of fields) {
      const k = key(entry);
      if (seen.has(k)) continue;
      changeWorkspaceEvent(store, { kind: "create", fields: entry, outside: true });
      seen.add(k);
      added++;
    }
  });
  return added;
}
