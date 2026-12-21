// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { previewSchedule, tomorrow, type Timing } from "./schedule.js";

const now = Date.parse("2026-12-18T14:00Z");
const preview = (patch: Partial<Timing>) => previewSchedule({ ...tomorrow(new Date(now)), ...patch }, now, "Europe/Zurich");

describe("Scheduling from chat", () => {
  it("defaults to a single local run, including across year boundaries", () => {
    expect(tomorrow(new Date(2026, 11, 31, 23))).toMatchObject({ date: "2027-01-01", repeat: "once", day: "fri" });
    expect(preview({ date: "2026-12-22" }).next).toBe(Date.parse("2026-12-22T08:00Z"));
  });
  it("skips weekends and resolves the same local clock after DST", () => {
    expect(preview({ repeat: "weekdays" }).next).toBe(Date.parse("2026-12-21T08:00Z"));
    expect(preview({ repeat: "weekly", day: "tue" }).when).toBe("weekly tue 09:00");
    expect(preview({ repeat: "monthly", monthDay: "5" }).next).toBe(Date.parse("2027-01-05T08:00Z"));
    expect(preview({ date: "2027-07-01" }).next).toBe(Date.parse("2027-07-01T07:00Z"));
  });
  it("rejects past and impossible times, malformed fields and clock gaps", () => {
    for (const patch of [{ date: "2026-12-01" }, { date: "2027-02-29" }, { date: "daily" },
      { date: "2027-03-28", time: "02:30" }, { time: "24:00" }, { time: "09:00 daily" }]) {
      expect(preview(patch).error).toBeTruthy();
    }
    expect(preview({ repeat: "monthly", monthDay: "32" }).error).toBeTruthy();
  });
});
