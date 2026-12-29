// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { describe, expect, it } from "vitest";
import { type HomeItem, type HomeList } from "@based/brain/home";
import { calendarNotice, workList } from "./overview.js";
import { agendaWindow, onAgendaDay } from "./agendaWindow.js";

const day = +new Date(2026, 2, 29);
const next = +new Date(2026, 2, 30);
const event: HomeItem = { kind: "event", key: "meeting", group: "today", atMs: day, canDone: true, title: "News" };
const task: HomeItem = { ...event, key: "t", kind: "due", due: {
  title: "Prepare", databaseID: "db", databaseTitle: "Tasks", rowID: "t", dueMs: next - 1, allDay: false,
} };

describe("Agenda by local date", () => {
  it("includes ongoing meetings up to their exclusive end", () => {
    expect(onAgendaDay({ ...event, atMs: day - 5, endMs: day }, day)).toBe(false);
    expect(onAgendaDay({ ...event, atMs: day - 5, endMs: day + 1 }, day)).toBe(true);
    expect(onAgendaDay({ ...event, atMs: next }, day)).toBe(false);
    expect(onAgendaDay(event, day)).toBe(true);
  });
  it("uses local midnight across the daylight saving change and ignores undated work", () => {
    expect(onAgendaDay(task, day)).toBe(true);
    expect(onAgendaDay(task, next)).toBe(false);
    expect(onAgendaDay({ ...task, group: "open" }, day)).toBe(false);
  });
  it("keeps undated inbox reviews in All days, without repeating them on every date", () => {
    const review: HomeItem = { ...event, kind: "notification", group: "review", key: "idea", title: "A link" };
    const all: HomeList = { items: [review, event], waiting: 0, groups: [review, event].map(i => ({ id: i.group, label: i.group, items: [i] })) };
    for (const filter of [agendaWindow, (list: HomeList, date?: number) => workList(list, "all", date)]) {
      expect(filter(all, undefined).items).toEqual([review, event]);
      expect(filter(all, day).items).toEqual([event]);
      expect(filter(all, next).groups).toEqual([]);
    }
  });
  it("keeps decisions and overdue work regardless of the filter, preserving original groups", () => {
    const items: HomeItem[] = [{ ...event, kind: "question", group: "needs", key: "q" },
      { ...task, group: "overdue", key: "late" }, event, task];
    const all: HomeList = { items, waiting: 2, groups: items.map((i) => ({ id: i.group, label: i.group, items: [i] })) };
    expect(agendaWindow(all, undefined)).toBe(all);
    const visible = agendaWindow(all, next);
    expect(visible.items.map((i) => i.key)).toEqual(["q", "late"]);
    expect(visible.waiting).toBe(2);
    expect(visible.groups).toHaveLength(2);
    expect(all.items).toHaveLength(4);
  });
});

it("distinguishes an empty day from loading, paused, disconnected and partial calendar data", () => {
  const links = { loaded: true, loading: false, calendars: [] };
  const dav = { loaded: true, accounts: [], problems: [] };
  expect(calendarNotice(links, dav)).toBe("No calendar connected");
  expect(calendarNotice({ ...links, calendars: [{ paused: true }] }, dav)).toBe("Calendars paused");
  expect(calendarNotice({ ...links, loaded: false }, dav)).toBe("Loading calendars…");
  expect(calendarNotice(links, { ...dav, syncing: true, accounts: [{}] })).toBe("Loading calendars…");
  expect(calendarNotice(links, { ...dav, problems: [{ pending: true }] })).toBe("Loading calendars…");
  expect(calendarNotice(links, { ...dav, failed: true })).toBe("Calendar sync incomplete");
  expect(calendarNotice({ ...links, calendars: [{ error: "private link" }, {}] }, dav)).toBe("Calendar sync incomplete");
  expect(calendarNotice({ ...links, calendars: [{}] }, dav)).toBeUndefined();
  expect(calendarNotice(links, { ...dav, accounts: [{}] })).toBeUndefined();
});
