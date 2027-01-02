// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, describe, expect, it, vi } from "vitest";
import { dayText, type DayForm } from "../src/home/index.js";

const FORMS: Record<DayForm, Intl.DateTimeFormatOptions> = {
  weekday: { weekday: "short" }, day: { day: "numeric", month: "short" }, dayYear: { day: "numeric", month: "short", year: "numeric" },
  weekdayDay: { weekday: "short", day: "numeric", month: "short" }, long: { weekday: "long", day: "numeric", month: "long" },
};
const zone = process.env.TZ;
afterEach(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });

describe("dayText", () => {
  it("schreibt den Tag wie toLocaleDateString, auch nach einem Wechsel der Zeitzone", () => {
    for (const tz of ["Europe/Berlin", "Pacific/Auckland", "America/Los_Angeles", "UTC"]) {
      process.env.TZ = tz;
      for (const at of [Date.UTC(2026, 11, 25, 23, 30), Date.UTC(2026, 2, 29, 0, 30), Date.UTC(2024, 1, 29, 11), 0])
        for (const form of Object.keys(FORMS) as DayForm[])
          expect(dayText(at, form), `${tz} ${at} ${form}`).toBe(new Date(at).toLocaleDateString("en-US", FORMS[form]));
    }
    expect(dayText(NaN, "day")).toBe(new Date(NaN).toLocaleDateString("en-US"));
  });

  it("baut je Form nur einen Formatierer", () => {
    for (const form of Object.keys(FORMS) as DayForm[]) dayText(0, form);
    const built = vi.spyOn(Intl, "DateTimeFormat");
    for (let i = 0; i < 100; i++) dayText(i * 86_400_000, "weekdayDay");
    expect(built).not.toHaveBeenCalled();
    built.mockRestore();
  });
});
