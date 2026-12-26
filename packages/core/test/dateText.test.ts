// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "vitest";
import { dateText } from "../src/index.js";

const OPTIONS: Omit<Intl.DateTimeFormatOptions, "timeZone" | "timeZoneName">[] = [
  { weekday: "short" }, { month: "short" }, { day: "numeric", month: "short" }, { day: "numeric", month: "short", year: "numeric" },
  { weekday: "short", day: "numeric", month: "short" }, { weekday: "long", day: "numeric", month: "long" },
  { hour: "2-digit", minute: "2-digit" }, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" },
];

test("gleicher Text wie toLocaleString, über Sommerzeit, Jahreswechsel und Mitternacht", () => {
  for (let ms = Date.UTC(2025, 11, 30); ms < Date.UTC(2027, 0, 3); ms += 7 * 3_600_000 + 1_234_567) {
    const d = new Date(ms);
    for (const o of OPTIONS) expect(dateText(d, o)).toBe(d.toLocaleString("en-GB", o));
  }
  expect(dateText(Date.UTC(2026, 5, 1, 12), { month: "short" })).toBe("Jun");
  expect(dateText(NaN, { month: "short" })).toBe("Invalid Date");
});

test("ein Format je Form, nicht je Aufruf", () => {
  const Format = Intl.DateTimeFormat;
  let made = 0;
  Intl.DateTimeFormat = class extends Format { constructor(...a: ConstructorParameters<typeof Format>) { super(...a); made += 1; } } as typeof Format;
  try { for (let i = 0; i < 50; i++) dateText(i * 86_400_000, { weekday: "narrow", day: "2-digit" }); } finally { Intl.DateTimeFormat = Format; }
  expect(made).toBe(1);
});
