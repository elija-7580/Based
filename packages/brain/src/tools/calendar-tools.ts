// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import type { CalendarEvent, EventRecurrence } from "../calendar/ics.js";
import { changeWorkspaceEvent, LOCAL_CALENDAR, workspaceEventAfterChange, workspaceEventByRef, workspaceEvents } from "../calendar/workspace.js";
import { needStr, obj, offsetSchema, optNum, optStr, str, ToolError, type Args, type ToolDef } from "./base.js";
import type { ToolCtx } from "./context.js";

const day = 86_400_000;
const ref = str("Current revision ref from workspace_calendar_find, not an event id or a CalDAV URL.");
const scope = { type: "string", enum: ["occurrence", "series"], description: "Required for recurring events. Set to occurrence to affect only the selected date. Use series only for an explicit whole-series request." };
const fields = {
  title: { type: "string", minLength: 1, maxLength: 1000, description: "Event title" },
  start: str("ISO time with offset (2026-12-17T09:00:00+01:00) or YYYY-MM-DD for all day in the host time zone."),
  end: str("Exclusive end in the same format. A one-day event ends on the next date."),
  location: { type: "string", maxLength: 2000, description: "Place or meeting link. Empty string clears it." },
  notes: { type: "string", maxLength: 16000, description: "Private notes. Empty string clears." },
  url: { type: "string", maxLength: 2048, description: "Meeting web link. Empty string clears." },
  free: { type: "boolean", description: "True marks this event as free for availability checks." },
  zone: str("IANA zone for the wall time of a timed series, for example Europe/Vienna. Clock changes follow this zone."),
  recurrence: obj({
    frequency: { type: "string", enum: ["daily", "weekly", "monthly", "yearly"] },
    interval: { type: "integer", minimum: 1, maximum: 999 },
    weekdays: { type: "array", items: { type: "integer", minimum: 0, maximum: 6 }, minItems: 1, maxItems: 7,
      description: "For weekly rules only. Sunday=0, Monday=1. Include the first weekday." },
    until: str("Last calendar date inclusive, YYYY-MM-DD"),
  }, ["frequency"]),
  taskID: { type: "string", maxLength: 200, description: "Row id in Based's Tasks database. Empty string unlinks it." },
  remind: { type: "integer", minimum: -1, maximum: 40320, description: "Reminder in minutes before the start of a timed event. 0 = at the start, -1 = no reminder." },
  remindDefault: { type: "boolean", description: "True removes the event's own reminder, so the device default applies again." },
};
const range = {
  from: str("Inclusive ISO time with offset or YYYY-MM-DD in the host time zone."),
  to: str("Exclusive ISO time with offset or YYYY-MM-DD in the host time zone."),
};

// Match the editor's local-midnight convention for all-day events. Timed events
// must carry an offset so a server in another time zone cannot shift a booking.
function when(value: string) {
  const date = value.slice(0, 10);
  const allDay = value.length === 10;
  const midnight = Date.parse(date + "T00:00:00Z");
  const ms = Date.parse(allDay ? date + "T00:00:00" : value);
  if (!/^\d{4}-\d\d-\d\d(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d))?$/.test(value)
    || !Number.isFinite(ms) || !Number.isFinite(midnight) || new Date(midnight).toISOString().slice(0, 10) !== date)
    throw new ToolError("Use a valid YYYY-MM-DD date or ISO timestamp with an explicit UTC offset.");
  return { ms, allDay };
}

function format(ms: number, allDay = false) {
  const d = new Date(ms);
  return allDay ? new Date(ms - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10) : d.toISOString();
}
function describe(e: CalendarEvent) {
  return { id: e.id, ref: e.ref, title: e.title, start: format(e.startMs, e.allDay), end: format(e.endMs, e.allDay),
    allDay: e.allDay, location: e.location, taskID: e.taskID, notes: e.notes, url: e.url, zone: e.zone,
    free: e.free === true, ...(e.outside ? { outside: true } : {}), recurrence: e.recurrence, seriesID: e.seriesID, ...(e.remind !== undefined ? { remind: e.remind } : {}),
    ...(e.seriesFields ? { seriesStart: format(e.seriesFields.startMs, e.seriesFields.allDay), seriesEnd: format(e.seriesFields.endMs, e.seriesFields.allDay) } : {}) };
}
function windowFor(a: Args) {
  const from = a.from === undefined ? new Date().setHours(0, 0, 0, 0) : when(needStr(a, "from")).ms;
  const week = new Date(from);
  const to = a.to === undefined ? week.setDate(week.getDate() + 7) : when(needStr(a, "to")).ms;
  if (to <= from || to - from > 367 * day) throw new ToolError("Use a positive calendar window of at most one year.");
  return { from, to };
}

export function workspaceCalendarTools({ store }: ToolCtx): ToolDef[] {
  const result = (data: object) => JSON.stringify({ calendar: LOCAL_CALENDAR.name, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, ...data });
  function current(a: Args) {
    const revision = needStr(a, "ref");
    const e = workspaceEventByRef(store, revision);
    if (!e) throw new ToolError("This event changed or was removed. Refresh with workspace_calendar_find before trying again.");
    if (e.seriesID && a.scope !== "occurrence" && a.scope !== "series") throw new ToolError("Specify scope occurrence or series before changing this recurring event.");
    if (!e.seriesID && a.scope) throw new ToolError("Use scope only on recurring events.");
    return e;
  }
  function save(a: Args, selected?: CalendarEvent) {
    const before = selected?.seriesFields && a.scope === "series" ? selected.seriesFields : selected;
    if (a.scope === "occurrence" && a.recurrence !== undefined) throw new ToolError("To change the repeat rule, edit the series.");
    if (before && !Object.keys(fields).some((k) => a[k] !== undefined)) throw new ToolError("Specify what to change.");
    const start = before && a.start === undefined ? { ms: before.startMs, allDay: before.allDay } : when(needStr(a, "start"));
    const end = before && a.end === undefined ? { ms: before.endMs, allDay: before.allDay } : when(needStr(a, "end"));
    if (start.allDay !== end.allDay || end.ms <= start.ms) throw new ToolError("Start and end must be the same kind, with end after start.");
    const title = (optStr(a, "title") ?? before?.title ?? "").trim();
    if (!title) throw new ToolError("Enter a title.");
    const taskID = optStr(a, "taskID")?.trim();
    if (start.allDay && a.zone !== undefined) throw new ToolError("Use YYYY-MM-DD dates without a time zone for all-day events.");
    if (a.recurrence && !start.allDay && !a.zone && !before?.zone) throw new ToolError("Specify an IANA zone for the recurring appointment.");
    const data = { title, startMs: start.ms, endMs: end.ms, allDay: start.allDay,
      ...(typeof a.notes === "string" ? { notes: a.notes } : {}),
      ...(typeof a.url === "string" ? { url: a.url } : {}),
      ...(typeof a.zone === "string" ? { zone: a.zone } : {}),
      ...(typeof a.free === "boolean" ? { free: a.free } : {}),
      ...(a.recurrence ? { recurrence: a.recurrence as unknown as EventRecurrence } : {}),
      ...(a.remindDefault === true ? { remind: null } : typeof a.remind === "number" ? { remind: a.remind } : {}),
      location: optStr(a, "location") ?? before?.location ?? "", ...(taskID !== undefined ? { taskID } : {}) };
    const id = changeWorkspaceEvent(store, before ? { kind: "update", ref: needStr(a, "ref"), fields: data, ...(a.scope === "occurrence" || a.scope === "series" ? { scope: a.scope } : {}) } : { kind: "create", fields: data });
    const saved = workspaceEventAfterChange(store, id, selected?.ref);
    if (!saved) return result({ saved: true, message: "Repeat rule saved. Use workspace_calendar_find to get the new dates." });
    return result({ event: describe(saved) });
  }
  return [
    {
      group: "pages", write: false,
      spec: { name: "workspace_calendar_find",
        description: "Find events in the Based workspace calendar, including their editable refs and linked tasks. Default range is the next seven days. Check calendar_events or calendar_find separately for connected calendars.",
        inputSchema: obj({ ...range, query: str("Part of the title or location"), taskID: str("Only this task's events"), offset: offsetSchema,
          limit: { type: "integer", minimum: 1, maximum: 50, description: "Maximum events (default 20)" } }) },
      run: (a) => {
        const { from, to } = windowFor(a);
        const query = optStr(a, "query")?.trim().toLowerCase();
        const matches = workspaceEvents(store, { fromMs: from, toMs: to }).filter((e) => (!a.taskID || a.taskID === e.taskID)
          && (!query || [e.title, e.location].some((s) => s?.toLowerCase().includes(query))));
        const offset = optNum(a, "offset", 0);
        const events = matches.slice(offset, offset + optNum(a, "limit", 20)).map(describe);
        const next = offset + events.length;
        return result({ from: format(from), to: format(to), events, nextOffset: next < matches.length ? next : undefined });
      },
    },
    {
      group: "pages", write: false,
      spec: { name: "workspace_calendar_free",
        description: "Suggest non-overlapping free slots in a specific working window, using only the Based workspace calendar. Use one window per workday. Cross-check connected calendars before booking. Returns UTC times.",
        inputSchema: obj({ ...range, durationMinutes: { type: "integer", minimum: 1, maximum: 1440, description: "Slot length in minutes (default 30)" },
          limit: { type: "integer", minimum: 1, maximum: 20, description: "Maximum suggestions (default 5)" } }, ["from", "to"]) },
      run: (a) => {
        const { from, to } = windowFor(a);
        const duration = optNum(a, "durationMinutes", 30) * 60_000, limit = optNum(a, "limit", 5);
        const slots: { start: string; end: string }[] = [];
        let cursor = from;
        const offerUntil = (until: number) => {
          while (cursor + duration <= until && slots.length < limit) {
            slots.push({ start: format(cursor), end: format(cursor + duration) });
            cursor += duration;
          }
        };
        for (const e of workspaceEvents(store, { fromMs: from, toMs: to })) {
          if (e.free) continue;
          if (e.startMs >= to || slots.length >= limit) break;
          if (e.endMs <= cursor) continue;
          offerUntil(e.startMs);
          cursor = Math.max(cursor, e.endMs);
        }
        offerUntil(to);
        return result({ scope: "Based workspace only. Connected calendars have not been checked.", slots });
      },
    },
    {
      group: "pages", write: true,
      spec: { name: "workspace_calendar_create_event", description: "Create an event in Based's own calendar, optionally linked to a task. No guests are notified. Check availability first.",
        inputSchema: obj(fields, ["title", "start", "end"]) },
      run: (a) => save(a),
    },
    {
      group: "pages", write: true,
      spec: { name: "workspace_calendar_update_event", description: "Update a Based calendar event by its current ref. Omitted fields stay unchanged. Supply both times when switching to or from all-day.",
        inputSchema: obj({ ref, scope, ...fields }, ["ref"]) },
      run: (a) => save(a, current(a)),
    },
    {
      group: "pages", write: true, destructive: true,
      spec: { name: "workspace_calendar_delete_event", description: "Request deletion of a Based calendar event. Only deleted after the user approves in Based. The linked task is kept.",
        inputSchema: obj({ ref, scope }, ["ref"]) },
      ask: (a) => {
        const e = current(a);
        if (a.scope === "series") return `Delete the entire “${e.seriesFields?.title}” series in Based Calendar, including edited occurrences?`;
        if (a.scope === "occurrence") return `Delete just “${e.title}” on ${format(e.startMs, e.allDay)} in Based Calendar?`;
        return `Delete “${e.title}” from Based Calendar (${format(e.startMs, e.allDay)})?`;
      },
      run: (a) => {
        const e = current(a);
        changeWorkspaceEvent(store, { kind: "delete", ref: needStr(a, "ref"), ...(a.scope === "occurrence" || a.scope === "series" ? { scope: a.scope } : {}) });
        return result({ deleted: describe(e) });
      },
    },
  ];
}
