// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "vitest";
import type { CalendarEvent } from "@based/brain/calendar";
import { dayNumber, knownDays, movedStart, openingHour, waitingCalendar } from "./NativeCalendar.js";
import { eventDetails, eventForm, type EventSheet } from "./nativeEvent.js";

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

test("Beim Blättern gilt nur als frei, was geladen ist", () => {
  const at = (n: number) => new Date(2026, 11, 26 + n).getTime(), n = dayNumber(day);
  expect(knownDays(day, at(-7), at(14), { from: at(-7), to: at(14) })).toEqual([n - 7, n + 14]);
  // Eine Woche weiter: Noch sind es die Termine von davor.
  expect(knownDays(at(7), at(0), at(21), { from: at(-7), to: at(14) })).toEqual([n, n + 14]);
  expect(knownDays(at(60), at(53), at(74), { from: at(-7), to: at(14) })).toEqual([n + 60, n + 60]);
  expect(knownDays(day, at(-7), at(14), undefined)).toEqual([n, n]);
});

test("Während nachgeladen wird, lässt sich nichts ändern", () => {
  const row = { id: "1:a", title: "Dentist", moves: true as const, actions: [{ id: "delete", label: "Delete" }] };
  const last = { title: "December", layout: "day" as const, views: [], tools: [], day: 5, range: [1, 9] as [number, number], today: 5, weekStart: 1, columns: 3, zoom: 1, open: 480, create: true as const, marks: {}, days: [{ day: 5, label: "Today", whole: [], rows: [row] }] };
  const now = waitingCalendar(last, 6);
  expect(now).toMatchObject({ day: 6, range: [6, 6], days: [{ rows: [{ id: "1:a", title: "Dentist" }] }] });
  expect(now.create).toBeUndefined();
  expect(now.days[0]!.rows[0]).toEqual({ id: "1:a", title: "Dentist" });
});

test("Bei gleichen Namen steht auch beim Organisator die Adresse", () => {
  const people = [{ name: "Anna", email: "a@example.org", organizer: true }, { name: "Anna", email: "b@example.org" }, { email: "c@example.org", organizer: true }];
  const { form } = eventDetails({ ...event(at(9), at(10)), id: "e", title: "Call", calendar: "Work", people } as unknown as CalendarEvent, {});
  expect(form.sections.find((s) => s.id === "guests")!.items).toMatchObject([{ label: "Anna", detail: "a@example.org", value: "Organizer" }, { label: "Anna", detail: "b@example.org" }, { label: "c@example.org", value: "Organizer" }]);
});

test("Der Tag des Beginns lässt sich aus einer Serie nicht abwählen", () => {
  const form = eventForm({ id: "e", name: "Event", save: "Save", disabled: false, busy: false, dirty: false, error: "", title: "", location: "", url: "", notes: "", picks: [], where: "", canRepeat: true,
    time: { day: "2026-12-28", endDay: "2026-12-28", from: "09:00", to: "10:00", allDay: false, zone: "Europe/Vienna" }, repeat: { frequency: "weekly", interval: "1", additionalDays: [3], until: "" } } as unknown as EventSheet);
  const days = form.sections.flatMap((s) => s.items).find((x) => x.id === "weekdays") as { choices: { id: string; on?: boolean; disabled?: true }[] };
  expect(days.choices.filter((c) => c.on).map((c) => [c.id, c.disabled])).toEqual([["1", true], ["3", undefined]]);
});
