// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, it } from "vitest";
import type { HomeItem, HomeList } from "@based/brain/home";
import { readLayout } from "../shell/layoutOptions.js";
import { continuingPages, dailySummary } from "./dailyHome.js";

it("keeps the existing overview and filters until Daily Home is chosen explicitly", () => {
  expect(readLayout({ stage: "timeline", view: "agents" })).toMatchObject({ daily: false, stage: "timeline", view: "agents" });
  expect(readLayout({ daily: "yes" }).daily).toBe(false);
  expect(readLayout({ daily: true, calendar: false })).toMatchObject({ daily: true, calendar: false });
});
it("resumes edited, accessible pages in edit order without filling space with incidental visits", () => {
  const history = ["draft", "read", "trash", "blank", "edited", "other", "old"].map((id, i) =>
    ({ id, at: 100 - i, editedAt: [3, 0, 9, 7, 5, 2, 1][i] }));
  const pages = continuingPages(history, id => id === "trash" ? undefined : id === "blank" ? " Untitled " : id);
  expect(pages.map(r => r.id)).toEqual(["edited", "draft", "other"]);
  expect(history[0]?.id).toBe("draft");
});
it("separates overdue tasks from today's count on a local clock-change day", () => {
  const now = +new Date(2026, 2, 29, 12);
  const items = [new Date(2026, 2, 28, 23), new Date(2026, 2, 29, 23), new Date(2026, 2, 30)]
    .map(d => ({ kind: "due", due: { dueMs: +d } }) as HomeItem);
  const list: HomeList = { items, waiting: 2, groups: [
    { id: "needs", label: "Needs you", items: [{ kind: "question" } as HomeItem] },
    { id: "overdue", label: "Overdue", items: [items[0]!] },
  ] };
  expect(dailySummary(list, now)).toBe("1 decision waiting · 1 task due today · 1 overdue");
  expect(dailySummary({ groups: [], items: [], waiting: 0 }, now)).toBe("");
});
