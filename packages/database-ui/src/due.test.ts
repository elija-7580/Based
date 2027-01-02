// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import type { DateValue, PropertySchema } from "@based/core";
import { dueLabel, formatDateNear } from "./logic/due.js";

const now = new Date(2026, 11, 22, 23, 30);
const due = (day: string) => dueLabel({ start: 0, day } as DateValue, undefined, now);

describe("dueLabel", () => {
  it("names the near days and marks only what presses", () => {
    expect(due("2026-12-22")).toEqual({ text: "Today", tone: "today" });
    expect(due("2026-12-23")).toEqual({ text: "Tomorrow", tone: undefined });
    expect(due("2026-12-21")).toEqual({ text: "Yesterday", tone: "late" });
    expect(due("2026-12-25")).toEqual({ text: "Fri", tone: undefined });
  });
  it("shows a date from a week on and for everything older", () => {
    expect(due("2026-12-29").text).toMatch(/29/);
    expect(due("2026-12-10")).toMatchObject({ text: expect.stringMatching(/10/), tone: "late" });
  });
});

describe("formatDateNear", () => {
  const near = (start: string, end?: string, prop?: PropertySchema) => {
    const at = (day: string) => new Date(day + "T12:00:00").getTime() / 1000 - 978_307_200;
    return formatDateNear({ start: at(start), ...(end ? { end: at(end) } : {}), includeTime: false } as DateValue, prop, new Date(2027, 0, 1, 9));
  };
  it("leaves out the year across New Year while the day is at most half a year away", () => {
    expect(near("2026-12-28")).toBe("Dec 28");
    expect(near("2027-01-02")).toBe("Jan 2");
    expect(near("2026-12-30", "2027-01-02")).toBe("Dec 30 → Jan 2");
    expect(near("2026-03-02")).toBe("Mar 2, 2026");
    expect(near("2026-03-02", "2026-12-30")).toBe("Mar 2, 2026 → Dec 30");
  });
  it("keeps a format chosen for the property", () => {
    expect(near("2026-12-28", undefined, { id: "d", name: "Due", type: "date", dateFormat: "MMM D, YYYY" } as PropertySchema)).toBe("Dec 28, 2026");
  });
});
