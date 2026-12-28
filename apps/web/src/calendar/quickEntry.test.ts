// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it, vi } from "vitest";
import { matchCalendar, parseQuickEntry } from "./quickEntry.js";

// Dienstag, 22. Dezember 2026, 10:30 Ortszeit.
const now = new Date(2026, 11, 22, 10, 30).getTime();
const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const read = (text: string, fallback?: number) => parseQuickEntry(text, now, fallback);

describe("parseQuickEntry", () => {
  it("reads a weekday and a time, and guesses the afternoon for small hours", () => {
    expect(read("Staff meeting Thursday at 2:00")).toMatchObject({ kind: "event", title: "Staff meeting", allDay: false,
      startMs: at(2026, 12, 24, 14), endMs: at(2026, 12, 24, 15) });
    expect(read("Lunch with Joe next Tuesday at 12:00")).toMatchObject({ title: "Lunch with Joe", startMs: at(2026, 12, 29, 12) });
    expect(read("Review Tuesday 09:00")).toMatchObject({ title: "Review", startMs: at(2026, 12, 22, 9) });
  });

  it("is an all-day event without a time", () => {
    expect(read("Lunch with Joe next Tuesday")).toMatchObject({ title: "Lunch with Joe", allDay: true,
      startMs: at(2026, 12, 29), endMs: at(2026, 12, 30) });
    expect(read("Attend conference tomorrow allday 9:00")).toMatchObject({ title: "Attend conference 9:00", allDay: true, startMs: at(2026, 12, 23) });
  });

  it("reads dates with a month, and takes the next year when the date has passed", () => {
    expect(read("Meeting with Joe Nov 7 at 3:00")).toMatchObject({ title: "Meeting with Joe", startMs: at(2027, 11, 7, 15) });
    expect(read("Dinner 24.12. 19:30")).toMatchObject({ title: "Dinner", startMs: at(2026, 12, 24, 19, 30) });
    expect(read("Flug 3. Januar 2027 um 7 Uhr")).toMatchObject({ title: "Flug", startMs: at(2027, 1, 3, 7) });
    expect(read("Tax return 2027-03-31")).toMatchObject({ title: "Tax return", allDay: true, startMs: at(2027, 3, 31) });
    expect(read("Party 5/1")).toMatchObject({ startMs: at(2027, 1, 5) });
    expect(read("Party 1/25")).toMatchObject({ startMs: at(2027, 1, 25) });
  });

  it("reads durations, ranges and am/pm", () => {
    expect(read("Dentist at 2:00 Monday [45m]")).toMatchObject({ title: "Dentist", startMs: at(2026, 12, 28, 14), endMs: at(2026, 12, 28, 14, 45) });
    expect(read("Workshop tomorrow 9-5")).toMatchObject({ title: "Workshop", startMs: at(2026, 12, 23, 9), endMs: at(2026, 12, 23, 17) });
    expect(read("Lunch with Ana tomorrow 12-1 at Roma")).toMatchObject({ title: "Lunch with Ana", location: "Roma", startMs: at(2026, 12, 23, 12), endMs: at(2026, 12, 23, 13) });
    expect(read("Zahnarzt Freitag 9-10")).toMatchObject({ title: "Zahnarzt", startMs: at(2026, 12, 25, 9), endMs: at(2026, 12, 25, 10) });
    expect(read("Meeting Room 2-3 tomorrow")).toMatchObject({ title: "Meeting Room 2-3", allDay: true });
    expect(read("Workshop tomorrow 9:00-17:00")).toMatchObject({ title: "Workshop", startMs: at(2026, 12, 23, 9), endMs: at(2026, 12, 23, 17) });
    expect(read("Call 2-3pm")).toMatchObject({ title: "Call", startMs: at(2026, 12, 22, 14), endMs: at(2026, 12, 22, 15) });
    expect(read("Standup 9:30am [1h 30m]")).toMatchObject({ startMs: at(2026, 12, 22, 9, 30), endMs: at(2026, 12, 22, 11) });
    expect(read("Mittagessen morgen von 12 bis 13 Uhr")).toMatchObject({ title: "Mittagessen", startMs: at(2026, 12, 23, 12), endMs: at(2026, 12, 23, 13) });
    expect(read("Lunch noon")).toMatchObject({ title: "Lunch", startMs: at(2026, 12, 22, 12) });
  });

  it("reads place, calendar and link", () => {
    expect(read("Breakfast with Bob tomorrow at 8am at Streamliner")).toMatchObject({ title: "Breakfast with Bob", location: "Streamliner", startMs: at(2026, 12, 23, 8) });
    expect(read("Staff Meeting Wed 10am @ Conference Room /work")).toMatchObject({ title: "Staff Meeting", location: "Conference Room", calendar: "work" });
    expect(read("Study Hall 3pm in Library")).toMatchObject({ title: "Study Hall", location: "Library" });
    expect(read("Check in baggage 3pm")).toMatchObject({ title: "Check in baggage" });
    expect(read("Earnings call Tuesday at 2pm <investor.example.com>")).toMatchObject({ title: "Earnings call", url: "https://investor.example.com" });
  });

  it("uses the selected day when the sentence has no date", () => {
    expect(read("Gym 18:00", at(2027, 2, 3))).toMatchObject({ startMs: at(2027, 2, 3, 18) });
    expect(read("Gym tomorrow 18:00", at(2027, 2, 3))).toMatchObject({ startMs: at(2026, 12, 23, 18) });
  });

  it("reads repeats", () => {
    expect(read("Yoga every day at 7am")).toMatchObject({ title: "Yoga", recurrence: { frequency: "daily" }, startMs: at(2026, 12, 22, 7) });
    expect(read("Standup every weekday at 9:30")).toMatchObject({ title: "Standup", recurrence: { frequency: "weekly", weekdays: [1, 2, 3, 4, 5] } });
    expect(read("Water the plants every 3 days")).toMatchObject({ title: "Water the plants", recurrence: { frequency: "daily", interval: 3 } });
    expect(read("Game night every Friday and Saturday at 8pm")).toMatchObject({ title: "Game night",
      recurrence: { frequency: "weekly", weekdays: [5, 6] }, startMs: at(2026, 12, 25, 20) });
    expect(read("Inventory check every other Monday")).toMatchObject({ recurrence: { frequency: "weekly", interval: 2 }, startMs: at(2026, 12, 28) });
    expect(read("Lunch every Tuesday until 2.2.2027")).toMatchObject({ title: "Lunch", recurrence: { frequency: "weekly", until: "2027-02-02" }, startMs: at(2026, 12, 22) });
    expect(read("Pay rent monthly")).toMatchObject({ title: "Pay rent", recurrence: { frequency: "monthly" } });
  });

  it("keeps quoted words in the title", () => {
    expect(read('Read "every Tuesday" essay tomorrow')).toMatchObject({ title: "Read every Tuesday essay", startMs: at(2026, 12, 23) });
    expect(read('Read "every Tuesday" essay tomorrow').recurrence).toBeUndefined();
  });

  it("is a jump when only a date is given", () => {
    expect(read("next week")).toMatchObject({ kind: "jump", startMs: at(2026, 12, 29) });
    expect(read("3 days")).toMatchObject({ kind: "jump", startMs: at(2026, 12, 25) });
    expect(read("2m")).toMatchObject({ kind: "jump", startMs: at(2027, 2, 22) });
    expect(read("dec 2027")).toMatchObject({ kind: "jump", startMs: at(2027, 12, 1) });
    expect(read("3 jan 27")).toMatchObject({ kind: "event" });
    expect(read("3 jan 2027")).toMatchObject({ kind: "jump", startMs: at(2027, 1, 3) });
    expect(read("friday")).toMatchObject({ kind: "jump", startMs: at(2026, 12, 25) });
  });

  it("is empty without a title", () => {
    expect(read("  ").kind).toBe("empty");
    expect(read("at 3pm").kind).toBe("empty");
  });
});

describe("matchCalendar", () => {
  const calendars = [{ name: "Based" }, { name: "Work" }, { name: "Project Titan" }, { name: "Home Office" }];
  it("prefers the start of a name, then letters in order", () => {
    expect(matchCalendar("w", calendars)?.name).toBe("Work");
    expect(matchCalendar("office", calendars)?.name).toBe("Home Office");
    expect(matchCalendar("pjt", calendars)?.name).toBe("Project Titan");
    expect(matchCalendar("xyz", calendars)).toBeUndefined();
  });
});

describe("tasks in Quick Entry", () => {
  it("makes a task from “todo”, a dash or “task:”, with a day and a time", () => {
    expect(read("todo Rechnung schreiben morgen")).toMatchObject({ kind: "task", title: "Rechnung schreiben", dated: true, allDay: true, startMs: at(2026, 12, 23) });
    expect(read("- Buy milk")).toMatchObject({ kind: "task", title: "Buy milk", dated: false });
    expect(read("to-do: Call Anna Friday at 15:00")).toMatchObject({ kind: "task", title: "Call Anna", dated: true, allDay: false, startMs: at(2026, 12, 25, 15) });
    expect(read("Aufgabe: Miete zahlen 5.1.")).toMatchObject({ kind: "task", title: "Miete zahlen", startMs: at(2027, 1, 5) });
  });

  it("leaves places, calendars and quoted text in the title", () => {
    expect(read("todo Paint wall @ Studio /work")).toMatchObject({ kind: "task", title: "Paint wall @ Studio /work", dated: false });
    expect(read('todo Read "Tomorrow never dies"')).toMatchObject({ title: "Read Tomorrow never dies", dated: false });
  });

  it("does not take ordinary events for tasks", () => {
    expect(read("Task force Tuesday 10:00").kind).toBe("event");
    expect(read("Todos Santos tomorrow").kind).toBe("event");
    expect(read("todo").kind).not.toBe("task");
    expect(read("todo tomorrow").kind).toBe("empty");
  });
});

describe("Wiederholung am Sonntag", () => {
  it("„und“ in „Sunday“ trennt nicht: gültiger Termin am nächsten Sonntag", () => {
    expect(read("Lunch every Sunday")).toMatchObject({ kind: "event", title: "Lunch", recurrence: { frequency: "weekly" }, startMs: at(2026, 12, 27) });
    expect(read("Lunch every Sunday and Monday")).toMatchObject({ title: "Lunch", recurrence: { frequency: "weekly", weekdays: [0, 1] } });
    expect(read("Yoga jeden Sonntag und Montag")).toMatchObject({ title: "Yoga", recurrence: { frequency: "weekly", weekdays: [0, 1] } });
  });
});

describe("Durchsicht vom 26.12.2026", () => {
  it("„every weekday“ am Wochenende beginnt am Montag und bleibt Montag bis Freitag; ein genanntes Datum erweitert weiter", () => {
    const saturday = new Date(2026, 11, 26, 8).getTime();
    expect(parseQuickEntry("Standup every weekday 9:00", saturday)).toMatchObject({ title: "Standup", startMs: at(2026, 12, 28, 9), recurrence: { weekdays: [1, 2, 3, 4, 5] } });
    expect(parseQuickEntry("Standup every weekday tomorrow 9:00", saturday).recurrence?.weekdays).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it("eine Spanne über Mitternacht endet am nächsten Tag", () => {
    const night = { title: "Party", startMs: at(2026, 12, 22, 22), endMs: at(2026, 12, 23, 2) };
    expect(read("Party 22:00-02:00")).toMatchObject(night);
    expect(read("Party 22-2 Uhr")).toMatchObject(night);
    expect(read("Party 22:00-2")).toMatchObject(night);
    expect(read("Workshop tomorrow 9-5")).toMatchObject({ startMs: at(2026, 12, 23, 9), endMs: at(2026, 12, 23, 17) });
  });
});

it("„Uhr“ und „h“ gelten für beide Zahlen (E6-019)", () => {
  expect(read("Laufen morgen 6-7 Uhr")).toMatchObject({ startMs: at(2026, 12, 23, 6), endMs: at(2026, 12, 23, 7) });
  expect(read("Laufen morgen 6 Uhr - 7")).toMatchObject({ startMs: at(2026, 12, 23, 6), endMs: at(2026, 12, 23, 7) });
});

it("eine Dauer vergeht wirklich, auch in der Nacht der Zeitumstellung (E6-020)", () => {
  vi.stubEnv("TZ", "Europe/Vienna");
  for (const [m, day] of [[3, 28], [10, 31]] as const) {
    const e = read(`Nachtlauf 2027-${String(m).padStart(2, "0")}-${day} 01:30 [3h]`);
    expect(e.endMs - e.startMs).toBe(3 * 3_600_000);
  }
  vi.unstubAllEnvs();
});
