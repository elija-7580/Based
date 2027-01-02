// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { SALES_PERIODS, isSalesPeriod, periodRange } from "./salesPeriod.js";

const at = (year: number, month: number, day = 1) => new Date(year, month - 1, day).getTime();
const JAN_15 = new Date(2027, 0, 15, 12).getTime();

it("keeps each period on local calendar days and crosses the year", () => {
  expect(periodRange("last-month", JAN_15)).toEqual({ fromMs: at(2026, 12), untilMs: at(2027, 1) });
  expect(periodRange("month", JAN_15)).toEqual({ fromMs: at(2027, 1), untilMs: at(2027, 2) });
  expect(periodRange("next-month", new Date(2026, 11, 31, 23, 59).getTime())).toEqual({ fromMs: at(2027, 1), untilMs: at(2027, 2) });
});

it("uses calendar quarters, including the last one of the year", () => {
  expect(periodRange("quarter", at(2027, 5, 31))).toEqual({ fromMs: at(2027, 4), untilMs: at(2027, 7) });
  expect(periodRange("quarter", at(2026, 12, 31))).toEqual({ fromMs: at(2026, 10), untilMs: at(2027, 1) });
});

it("has a range for every offered period and none for all dates or an unknown one", () => {
  for (const { id } of SALES_PERIODS) expect(periodRange(id, JAN_15) !== undefined, id).toBe(id !== "");
  expect(periodRange("year", JAN_15)).toBeUndefined();
  expect([isSalesPeriod(""), isSalesPeriod("quarter"), isSalesPeriod("year")]).toEqual([true, true, false]);
});
