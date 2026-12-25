// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Mehrere Termine auf einmal (Mehrfachauswahl im Kalender) und Aufgaben mit Uhrzeit (Quick Entry).
import { describe, expect, it } from "vitest";
import { createTask } from "../src/index.js";
import { changeWorkspaceEvent, changeWorkspaceEvents, fromWall, workspaceEvents, type CalendarEvent } from "../src/calendar/index.js";
import { memoryStore } from "./helpers.js";

const hour = 3_600_000, zone = "Europe/Vienna";
const time = (date: string) => fromWall(Date.parse(date + "Z"), zone);
const window = { fromMs: time("2027-04-01T00:00"), toMs: time("2027-05-01T00:00"), zone };
const fields = (title: string, day: string) => ({ title, startMs: time(day + "T09:00"), endMs: time(day + "T10:00"), allDay: false, zone });
const later = (e: CalendarEvent, ms: number) => ({ kind: "update" as const, ref: e.ref!, ...(e.seriesID ? { scope: "occurrence" as const } : {}),
  fields: { title: e.title, allDay: false, zone, startMs: e.startMs + ms, endMs: e.endMs + ms } });

describe("changeWorkspaceEvents", () => {
  it("moves, copies and deletes several events together", () => {
    const store = memoryStore();
    for (const [t, d] of [["A", "2027-04-05"], ["B", "2027-04-06"], ["C", "2027-04-07"]] as const) changeWorkspaceEvent(store, { kind: "create", fields: fields(t, d) });
    const [a, b, c] = workspaceEvents(store, window);
    changeWorkspaceEvents(store, [later(a!, hour), { kind: "create", fields: fields("B", "2027-04-08") }, { kind: "delete", ref: c!.ref! }]);
    expect(workspaceEvents(store, window).map((e) => [e.title, e.startMs])).toEqual([["A", a!.startMs + hour], ["B", b!.startMs], ["B", time("2027-04-08T09:00")]]);
  });

  it("moves two occurrences of one series although the first change replaces the revision", () => {
    const store = memoryStore();
    changeWorkspaceEvent(store, { kind: "create", fields: { ...fields("Standup", "2027-04-05"), recurrence: { frequency: "daily", until: "2027-04-08" } } });
    const list = workspaceEvents(store, window);
    expect(list).toHaveLength(4);
    changeWorkspaceEvents(store, list.slice(1, 4).map((e) => later(e, hour)));
    expect(workspaceEvents(store, window).map((e) => e.startMs)).toEqual(list.map((e, i) => e.startMs + (i ? hour : 0)));
  });

  it("changes nothing when one of the events has changed since", () => {
    const store = memoryStore();
    for (const [t, d] of [["A", "2027-04-05"], ["B", "2027-04-06"]] as const) changeWorkspaceEvent(store, { kind: "create", fields: fields(t, d) });
    const [a, b] = workspaceEvents(store, window);
    changeWorkspaceEvent(store, later(b!, hour));
    const before = workspaceEvents(store, window).map((e) => e.startMs);
    expect(() => changeWorkspaceEvents(store, [later(a!, hour), later(b!, 2 * hour)])).toThrow(/changed/);
    expect(workspaceEvents(store, window).map((e) => e.startMs)).toEqual(before);
    expect(() => changeWorkspaceEvents(store, [])).toThrow();
  });
});

describe("createTask with a time", () => {
  it("keeps the local time of the due date, and a plain day without one", () => {
    const store = memoryStore();
    const due = (input: { due: string; dueTime?: string }) => {
      const made = createTask(store, { title: "Call Anna", ...input });
      if (!made.ok) throw new Error(made.message);
      const db = store.databases.get(made.databaseID)!;
      const value = store.blocks.get(made.rowID)!.values?.[db.properties.find((p) => p.name === "Due")!.id] as { date: { _0: { includeTime: boolean; day?: string } } } | undefined;
      return value?.date._0;
    };
    const timed = due({ due: "2027-04-05", dueTime: "15:30" });
    expect(timed?.includeTime).toBe(true);
    expect(JSON.stringify(timed)).not.toContain('"day"');
    expect(due({ due: "2027-04-05" })).toMatchObject({ includeTime: false, day: "2027-04-05" });
  });
});
