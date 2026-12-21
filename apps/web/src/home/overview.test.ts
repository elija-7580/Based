// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import type { HomeItem, HomeList } from "@based/brain/home";
import { daySchedule, workCounts, workList } from "./overview.js";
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
it("keeps quick actions and the last meeting optional across layout upgrades", () => {
  expect(readLayout(null)).toMatchObject({ notes: false, lastMeeting: false });
  expect(readLayout({ actions: "large", notes: true })).toMatchObject({ actions: "large", notes: false });
  expect(readLayout({ notes: true, lastMeeting: false })).toMatchObject({ notes: true, lastMeeting: false });
});
