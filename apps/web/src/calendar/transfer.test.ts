// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, it } from "vitest";
import { appointmentsICS, importPreview } from "./transfer.js";
import { availableSlots } from "./availability.js";

const day = (n: number, hour = 0, minutes = 0) => new Date(2026, 11, n, hour, minutes).getTime();

it("round trips local dates and strips guest lists, task IDs and injected ICS fields", () => {
  const event = { id: "id", title: "Eröffnung, Café; Zürich", startMs: day(16), endMs: day(17), allDay: true, taskID: "do-not-export", calendarID: "https://private/",
    people: [{ email: "secret@example.org" }], location: "Austria\rATTENDEE:invalid" };
  const raw = appointmentsICS([event], day(10));
  expect(raw).not.toMatch(/secret|do-not-export|https:|\r?\nATTENDEE/);
  expect(importPreview(raw, 2026)).toMatchObject([{ title: event.title, allDay: true, startMs: day(16), endMs: day(17) }]);
  expect(importPreview(raw, 2027)).toEqual([]);
});

it("excludes a partially busy slot, overlapping meetings, past time, weekends and all-day events", () => {
  const meetings = [{ startMs: day(16,9,28), endMs: day(16,9,40) }, { startMs: day(16,9,31), endMs: day(16,10) },
    { startMs: day(17), endMs: day(18) }];
  const result = availableSlots(meetings, day(16), 30, 9, 11, 5, day(16,9));
  expect(result.map((x) => x.startMs)).toEqual([day(16,10), day(16,10,30), day(18,9), day(18,9,30), day(18,10), day(18,10,30)]);
  expect(availableSlots([], day(16), 0)).toEqual([]);
});
