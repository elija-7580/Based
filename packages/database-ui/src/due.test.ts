// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import type { DateValue } from "@based/core";
import { dueLabel } from "./logic/due.js";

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
