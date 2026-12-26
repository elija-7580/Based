// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "vitest";
import type { CalendarEvent } from "@based/brain/calendar";
import { openingHour } from "./NativeCalendar.js";

const day = new Date(2026, 11, 26).getTime(), at = (h: number, m = 0) => day + (h * 60 + m) * 60_000;
const event = (from: number, to: number) => ({ allDay: false, startMs: from, endMs: to }) as CalendarEvent;

test("Der Tag beginnt nicht mitten in einem kurzen Termin", () => {
  const now = at(13, 40);
  expect(openingHour(now, true, [], day)).toBe(600);
  expect(openingHour(now, true, [event(at(9, 30), at(10, 30))], day)).toBe(540);
  // Ein langer Termin schiebt den Tag nicht weg von jetzt.
  expect(openingHour(now, true, [event(at(6), at(12))], day)).toBe(600);
  // Einer, der genau dort endet, ist vorbei.
  expect(openingHour(now, true, [event(at(9), at(10))], day)).toBe(600);
});
