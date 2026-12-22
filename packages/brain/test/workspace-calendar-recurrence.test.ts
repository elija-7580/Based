// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { describe, expect, it } from "vitest";
import { WorkspaceTools } from "../src/index.js";
import {
  changeWorkspaceEvent, eventsInWindow, fromWall, wallAt, workspaceCalendarRevision, workspaceEventByID, workspaceEventByRef, workspaceEventIndex, workspaceEvents,
  type CalendarEventFields, type EventRecurrence,
} from "../src/calendar/index.js";
import { memoryStore } from "./helpers.js";

const hour = 3_600_000;
const day = 24 * hour;
const zone = "Europe/Vienna";
const time = (date: string) => fromWall(Date.parse(date + "Z"), zone);
const startMs = time("2027-03-24T09:00");
const window = { fromMs: time("2027-03-23T00:00"), toMs: time("2027-04-08T00:00"), zone };
const fields = { startMs, endMs: startMs + hour, title: "Weekly review", allDay: false, zone, location: "Vienna", notes: "A\nB", url: "https://example.org/meet" };
function weekly(rule: EventRecurrence = { frequency: "weekly", until: "2027-04-07" }, f: CalendarEventFields = fields) {
  const store = memoryStore();
  changeWorkspaceEvent(store, { kind: "create", fields: { ...f, recurrence: rule } });
  return { store, list: () => workspaceEvents(store, window) };
}

describe("Workspace recurrence", () => {
  it("projects wall time in Vienna across the DST change with an inclusive local last day", () => {
    const { list } = weekly();
    expect(list().map((e) => new Date(e.startMs).toISOString())).toEqual([
      "2027-03-24T08:00:00.000Z", "2027-03-31T07:00:00.000Z", "2027-04-07T07:00:00.000Z",
    ]);
    expect(list()[1]).toMatchObject({ notes: "A\nB", url: fields.url, seriesFields: fields });
    expect(new Set(list().map((e) => e.ref))).toHaveLength(3);
    const { list: repeat } = weekly({ frequency: "weekly", interval: 2, weekdays: [3, 5] });
    expect(repeat().map((e) => e.startMs)).toEqual([startMs, time("2027-03-26T09:00"), time("2027-04-07T09:00")]);
  });

  it("resolves missing wall times forward and retains milliseconds", () => {
    for (const [name, stamp] of [["America/New_York", "2027-03-14T02:30:00.123Z"], [zone, "2027-03-28T02:30:00.123Z"]] as const) {
      const gap = Date.parse(stamp);
      expect(wallAt(fromWall(gap, name), name)).toBe(gap + hour);
    }
  });

  it("rejects stale, malformed and ambiguous series changes", () => {
    const { store, list } = weekly();
    const ref = list()[1]!.ref!;
    expect(() => changeWorkspaceEvent(store, { kind: "delete", ref })).toThrow(/occurrence/);
    expect(() => changeWorkspaceEvent(store, { kind: "delete", ref: ref.replace("03-31", "03-30"), scope: "series" })).toThrow(/changed/);
    expect(() => changeWorkspaceEvent(store, { kind: "delete", ref: ref.split(":").slice(0, 3).join(":") })).toThrow(/changed/);
    const old = workspaceCalendarRevision(store);
    changeWorkspaceEvent(store, { kind: "delete", ref, scope: "occurrence" });
    expect(workspaceCalendarRevision(store)).not.toBe(old);
    expect(list().map((e) => e.startMs)).toEqual([startMs, time("2027-04-07T09:00")]);
    expect(() => changeWorkspaceEvent(store, { kind: "update", fields, ref, scope: "series" })).toThrow(/changed/);
    changeWorkspaceEvent(store, { kind: "delete", ref: list()[0]!.ref!, scope: "series" });
    expect(list()).toHaveLength(0);
  });

  it("moves a single instance across windows and preserves edited dates across sync and series edits", () => {
    const { store, list } = weekly();
    const original = list()[1]!;
    const future = time("2029-12-24T13:00");
    const changed = { ...fields, title: "Special", startMs: future, endMs: future + hour, free: true, url: "" };
    changeWorkspaceEvent(store, { kind: "update", ref: original.ref!, scope: "occurrence", fields: changed });
    expect(list()).toHaveLength(2);
    const peer = memoryStore("peer");
    peer.applyRemote(store.allRecords());
    const later = () => workspaceEvents(peer, { fromMs: future, toMs: future + hour, zone });
    expect(later()).toHaveLength(1);
    const moved = later()[0]!;
    expect(moved).toMatchObject({ title: "Special", free: true, seriesFields: fields, originalStartMs: original.startMs, id: original.id });
    expect(moved.url).toBeUndefined();
    expect(workspaceEventByRef(peer, moved.ref!)).toMatchObject({ id: original.id });
    expect(() => changeWorkspaceEvent(peer, { kind: "update", fields: { ...fields, recurrence: null }, scope: "series", ref: moved.ref! })).toThrow(/discard/);
    changeWorkspaceEvent(peer, { kind: "update", fields: { ...fields, title: "Updated" }, scope: "series", ref: moved.ref! });
    expect(workspaceEvents(peer, window).map((e) => e.title)).toEqual(["Updated", "Updated"]);
    expect(later()[0]).toMatchObject({ title: "Special", seriesFields: { title: "Updated" } });
  });

  it("supports far-future windows without scanning decades of daily history or returning unbounded results", () => {
    const { store } = weekly({ frequency: "daily" });
    const future = time("2130-02-01T09:00");
    expect(workspaceEvents(store, { fromMs: future, toMs: future + day, zone })).toMatchObject([{ startMs: future }]);
    expect(() => workspaceEvents(store, { fromMs: 0, toMs: future, zone })).toThrow(/range/);
    expect(workspaceEvents(store, { fromMs: future + hour, toMs: future + day, zone })).toHaveLength(0);
  });

  it("skips impossible calendar dates in monthly and yearly series", () => {
    const start = time("2027-01-31T12:00");
    const monthly = weekly({ frequency: "monthly" }, { ...fields, startMs: start, endMs: start + hour });
    expect(workspaceEvents(monthly.store, { fromMs: start, toMs: start + 90 * day, zone })).toHaveLength(2);
    const leap = time("2028-02-29T12:00");
    const yearly = weekly({ frequency: "yearly" }, { ...fields, startMs: leap, endMs: leap + hour });
    expect(workspaceEvents(yearly.store, { fromMs: leap, toMs: leap + 4 * 366 * day, zone })).toHaveLength(2);
  });

  it("shows all-day events on the same date on every device, with exclusive local midnight end", () => {
    const local = time("2027-03-28T00:00");
    const { store } = weekly({ frequency: "daily", until: "2027-03-29" }, { ...fields, allDay: true, startMs: local, endMs: time("2027-03-29T00:00") });
    expect(workspaceEvents(store, window)[0]!.endMs - local).toBe(23 * hour);
    for (const viewer of ["UTC", "America/Los_Angeles", "Asia/Tokyo"]) {
      const entries = workspaceEvents(store, { ...window, zone: viewer });
      expect(entries).toHaveLength(2);
      expect(wallAt(entries[0]!.startMs, viewer)).toBe(Date.UTC(2027, 2, 28));
      expect(wallAt(entries[1]!.endMs, viewer)).toBe(Date.UTC(2027, 2, 30));
      expect(entries[0]!.endMs).toBe(entries[1]!.startMs);
    }
  });

  it("validates links, weekdays, repeat duration and zone before committing", () => {
    const store = memoryStore();
    for (const extra of [{ zone: "Region/Foo" }, { url: "javascript:alert(1)" }, { url: "https://user:pwd@site.example" },
      { recurrence: { frequency: "weekly", interval: 0 } }, { recurrence: { frequency: "weekly", weekdays: [1] } },
      { recurrence: { frequency: "daily", until: "2027-02-30" } }] as const) {
      expect(() => changeWorkspaceEvent(store, { kind: "create", fields: { ...fields, ...extra } as typeof fields })).toThrow();
    }
    expect(workspaceEvents(store)).toHaveLength(0);
  });

  it("keeps an iCalendar URL, availability, multi-line notes and named zone", () => {
    const text = ["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:a", "DTSTART;TZID=Europe/Vienna:20270324T090000",
      "DTEND;TZID=Europe/Vienna:20270324T100000", "URL:https://example.org/meet", "DESCRIPTION:A\\nB",
      "TRANSP:TRANSPARENT", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
    expect(eventsInWindow(text, window)[0]).toMatchObject({ notes: "A\nB", url: fields.url, free: true, zone });
  });

  it("uses the actual elapsed time of a zoned event spanning a DST jump", () => {
    const text = ["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:b", "DTSTART;TZID=Europe/Vienna:20270328T013000",
      "DTEND;TZID=Europe/Vienna:20270328T033000", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
    const [event] = eventsInWindow(text, window);
    expect(event!.endMs - event!.startMs).toBe(hour);
  });

  it("lets an agent update a series whose original occurrence has been skipped", () => {
    const { store, list } = weekly();
    changeWorkspaceEvent(store, { kind: "delete", scope: "occurrence", ref: list()[0]!.ref! });
    const tools = new WorkspaceTools(store, { groups: ["pages"] });
    const updated = tools.callSync("workspace_calendar_update_event", { ref: list()[0]!.ref!, title: "New name", scope: "series" });
    expect(updated.isError, updated.text).toBe(false);
    expect(JSON.parse(updated.text).event).toMatchObject({ title: "New name", ref: list()[0]!.ref });
    expect(list().map((e) => e.title)).toEqual(["New name", "New name"]);
  });

  it("allows scoped agent edits and checks availability outside the default workspace snapshot", () => {
    const store = memoryStore();
    const tools = new WorkspaceTools(store, { groups: ["pages"] });
    const result = tools.callSync("workspace_calendar_create_event", {
      start: "2032-01-09T09:00+01:00", end: "2032-01-09T10:00+01:00", title: "Meeting", zone, recurrence: { frequency: "weekly" },
    });
    expect(result.isError, result.text).toBe(false);
    const range = { from: "2032-01-16T09:00+01:00", to: "2032-01-16T10:00+01:00" };
    const slots = () => JSON.parse(tools.callSync("workspace_calendar_free", range).text).slots;
    expect(slots()).toEqual([]);
    const ref = JSON.parse(tools.callSync("workspace_calendar_find", range).text).events[0].ref;
    expect(tools.callSync("workspace_calendar_update_event", { ref, free: true }).isError).toBe(true);
    expect(tools.callSync("workspace_calendar_update_event", { ref, free: true, scope: "occurrence" }).isError).toBe(false);
    expect(slots()).toHaveLength(2);
  });
});

describe("Finding a saved event", () => {
  it("lists a series once, by its next date, and opens it far outside the agenda", () => {
    const { store } = weekly();
    changeWorkspaceEvent(store, { kind: "create", fields: { title: "Long ago", startMs: time("2019-05-02T10:00"), endMs: time("2019-05-02T11:00"), allDay: false, zone } });
    const now = time("2027-03-25T12:00");
    const index = workspaceEventIndex(store, now);
    expect(index.map((e) => [e.title, e.startMs]).sort()).toEqual([["Long ago", time("2019-05-02T10:00")], ["Weekly review", time("2027-03-31T09:00")]]);
    for (const e of index) expect(workspaceEventByID(store, e.id, now)).toMatchObject({ title: e.title, startMs: e.startMs });
    // After the last date the series still opens, on its latest occurrence.
    expect(workspaceEventIndex(store, time("2027-09-01T09:00")).find((e) => e.title === "Weekly review")!.startMs).toBe(time("2027-04-07T09:00"));
  });

  it("opens exactly the occurrence an ID names, and nothing for a deleted event", () => {
    const { store, list } = weekly();
    const second = list()[1]!;
    expect(workspaceEventByID(store, second.id)).toEqual(second);
    changeWorkspaceEvent(store, { kind: "delete", ref: second.ref!, scope: "occurrence" });
    expect(workspaceEventByID(store, second.id)).toBeUndefined();
    expect(workspaceEventByID(store, "workspace:gone")).toBeUndefined();
    expect(workspaceEventByID(store, "someone@example.org")).toBeUndefined();
  });
});
