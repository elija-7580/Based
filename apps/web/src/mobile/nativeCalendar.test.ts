// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "vitest";
import type { CalendarEvent } from "@based/brain/calendar";
import { dayNumber, movedStart, openingHour } from "./NativeCalendar.js";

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

test("Am zweiten Tag gezogen, wandert ein Termin um den Weg des Fingers", () => {
  const night = event(at(23), at(25)), first = dayNumber(day);
  // Das Stück am zweiten Tag beginnt um 0 Uhr; eine Stunde weiter unten heißt 0 bis 2 Uhr.
  expect(movedStart(night, first + 1, first + 1, 60)).toBe(at(24));
  expect(movedStart(night, first + 1, first + 2, 0)).toBe(at(47));
  expect(movedStart(night, first, first, 22 * 60)).toBe(at(22));
  expect(movedStart(night, first, first + 1, 23 * 60 + 15)).toBe(at(47, 15));
});
