// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { formatDay, parseDay } from "./milestoneDay.js";

it("parseDay: ISO und Tag.Monat.Jahr, nur echte Kalendertage", () => {
  expect(parseDay(" 2027-01-31 ")).toBe("2027-01-31");
  expect(parseDay("2027-1-5")).toBe("2027-01-05");
  expect(parseDay("31.1.2027")).toBe("2027-01-31");
  expect(parseDay("5. 2. 2027")).toBe("2027-02-05");
  expect(parseDay("2028-02-29")).toBe("2028-02-29");
  for (const bad of ["", "2027-02-30", "2027-13-01", "31.02.2027", "tomorrow", "27-01-31", "2027/01/31"]) expect(parseDay(bad)).toBeUndefined();
});

it("formatDay: ohne Zeitzone", () => {
  expect(formatDay("2027-01-31")).toBe("Jan 31, 2027");
  expect(formatDay("2027-12-01")).toBe("Dec 1, 2027");
  expect(formatDay("soon")).toBe("soon");
});
