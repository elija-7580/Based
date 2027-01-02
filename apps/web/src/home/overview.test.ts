// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import type { HomeItem, HomeList } from "@based/brain/home";
import { agendaList, daySchedule, foldOverdue, MORE_LATE, workCounts, workList } from "./overview.js";
import { readLayout } from "../shell/layoutOptions.js";

const day = +new Date(2026, 2, 29);
const next = +new Date(2026, 2, 30);
it("shows the whole local day, including past, overlapping and all-day appointments", () => {
  const event = (id: string, startMs: number, endMs: number, allDay = false) => ({ id, title: id, startMs, endMs, allDay });
  const list = [event("later", next, next + 1), event("a", day, day + 10), event("previous", day - 2, day),
    event("b", day + 1, day + 5), event("all", day, next, true), event("overnight", day - 100, day + 20)];
  expect(daySchedule(list, day).map(e => e.id)).toEqual(["all", "overnight", "a", "b"]);
  expect(list[0]?.id).toBe("later");
});
it("keeps approvals visible even with a different work type or date selected", () => {
  const task: HomeItem = { kind: "due", key: "todo", title: "Prepare", group: "open", atMs: 0, canDone: true };
  const items: HomeItem[] = [{ ...task, kind: "approval", key: "ask", group: "needs" },
    { ...task, kind: "running", group: "running", key: "runner", agent: true }, task];
  const work: HomeList = { items, groups: items.map(i => ({ id: i.group, label: i.group, items: [i] })), waiting: 1 };
  expect(workList(work, "tasks").items.map(i => i.key)).toEqual(["ask", "todo"]);
  expect(workList(work, "agents").items.map(i => i.key)).toEqual(["ask", "runner"]);
  expect(workList(work, "events", day).items.map(i => i.key)).toEqual(["ask"]);
  expect(workCounts(work).map(i => i.value)).toEqual([1, 1, 0]);
  // Overdue tasks have their own count, and a failed run did not finish.
  const more: HomeItem[] = [{ ...task, key: "late", group: "overdue" }, { ...task, kind: "finished", key: "bad", group: "finished", card: { state: "failed" } as never }];
  expect(workCounts({ ...work, items: [...items, ...more] }).map(i => i.label + " " + i.value)).toEqual(["Needs you 1", "Overdue 1", "In progress 1", "Finished 0"]);
});
it("only accepts supported settings and preserves deliberate hidden sections", () => {
  expect(readLayout({ actions: "big", calendar: false, progress: "false", view: "events" }))
    .toEqual({ ...readLayout(null), calendar: false });
});
it("shows recent pages until they are switched off, whatever the old switch said", () => {
  expect(readLayout(null)).toMatchObject({ recent: true, lastMeeting: false });
  expect(readLayout({ notes: false, lastMeeting: false })).toMatchObject({ recent: true });
  expect(readLayout({ recent: false })).toMatchObject({ recent: false });
});
it("keeps the plus of a group that is only partly loaded, also when one day is picked", () => {
  const task = (key: string, atMs: number): HomeItem => ({ kind: "due", key, title: key, group: "week", atMs, canDone: true,
    due: { rowID: key, title: key, databaseID: "db", databaseTitle: "Tasks", dueMs: atMs, allDay: true } });
  const items = [task("a", day), task("b", next)];
  const work: HomeList = { items, groups: [{ id: "week", label: "This week", items, cut: [next] }], waiting: 0 };
  expect(workList(work, "all").groups[0]!.cut).toEqual([next]);
  expect(workList(work, "all", next).groups[0]!.cut).toEqual([next]);
  expect(workList(work, "all", day).groups[0]!.cut).toBeUndefined();
});


it("separates today's appointments and due tasks, carrying late tasks only on today's agenda", () => {
  const task = (key: string, group: HomeItem["group"], atMs: number): HomeItem => ({
    kind: "due", key, title: key, group, atMs, canDone: true,
    due: { rowID: key, title: key, databaseID: "db", databaseTitle: "Tasks", dueMs: atMs, allDay: true },
  });
  const meeting: HomeItem = { key: "meeting", kind: "event", group: "today", title: "Meeting", atMs: day + 1, canDone: true };
  const overnight: HomeItem = { ...meeting, key: "overnight", atMs: day - 10, endMs: next + 1 };
  const items: HomeItem[] = [
    { ...meeting, group: "needs", kind: "question", key: "answer" },
    { ...meeting, group: "review", kind: "notification", key: "mail" },
    { ...meeting, group: "finished", kind: "finished", key: "result" },
    task("late", "overdue", day - 10), task("today", "today", day), meeting, overnight,
    task("no date", "open", day), task("tomorrow", "tomorrow", next),
  ];
  const source: HomeList = { items, waiting: 2, groups: [...new Set(items.map(item => item.group))].map(id =>
    ({ id, label: id, items: items.filter(item => item.group === id), ...(id === "today" ? { cut: [day] } : {}) })) };
  const before = structuredClone(source);
  const agenda = agendaList(source, day + 10, day);
  expect(agenda.groups.map(g => g.label)).toEqual(["Schedule", "Due today", "overdue"]);
  expect(agenda.items.map(i => i.key)).toEqual(["overnight", "meeting", "today", "late"]);
  expect(agenda.items[1]).toBe(meeting);
  expect(agenda.waiting).toBe(1);
  expect(agenda.groups.map(g => g.cut)).toEqual([undefined, [day], undefined]);
  expect(agendaList(source, next, day).items.map(i => i.key)).toEqual(["overnight", "tomorrow"]);
  expect(agendaList(source, +new Date(2026, 2, 31), day)).toEqual({ items: [], groups: [], waiting: 0 });
  expect(source).toEqual(before);
});
it("folds a long overdue list behind one row and leaves a short one alone (#707)", () => {
  const late = (n: number): HomeList => {
    const items = Array.from({ length: n }, (_, i): HomeItem => ({ kind: "due", key: "late" + i, title: "Late", group: "overdue", atMs: i, canDone: true }));
    return { items, groups: [{ id: "overdue", label: "Overdue", items }], waiting: 0 };
  };
  expect(foldOverdue(late(6), false)).toEqual(late(6));
  const folded = foldOverdue(late(9), false);
  expect(folded.items.map(i => i.key)).toEqual(["late0", "late1", "late2", "late3", "late4", MORE_LATE]);
  expect(folded.items.at(-1)?.title).toBe("4 more");
  expect(foldOverdue(late(9), true).items).toHaveLength(10);
  expect(foldOverdue(late(9), true).items.at(-1)?.title).toBe("Show less");
});
