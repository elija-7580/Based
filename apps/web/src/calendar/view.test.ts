// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import type { CalendarEvent } from "@based/brain/calendar";
import { editableRows, inCalendar, shownWeek } from "./view.js";

const ev = (id: string, startMs: number, more: Partial<CalendarEvent> = {}): CalendarEvent => ({ id, title: id, startMs, endMs: startMs + 3600_000, allDay: false, ref: `/${id}.ics`, ...more });

describe("Kalender: eine Quelle für Liste und Tasten", () => {
  it("A06: zwei Kalender mit gleichem Namen bleiben getrennt", () => {
    const a = ev("a", 10, { calendar: "Work", calendarID: "one" });
    const b = ev("b", 20, { calendar: "Work", calendarID: "two" });
    expect([a, b].filter((e) => inCalendar(e, { id: "one", name: "Work" })).map((e) => e.id)).toEqual(["a"]);
    // älterer Server ohne Kennung: Name als Rückfall
    expect(inCalendar(ev("c", 0, { calendar: "Work" }), { id: "one", name: "Work" })).toBe(true);
  });

  it("A05: eine Antwort für eine andere Woche wird nicht gezeigt", () => {
    const old = { fromMs: 1000, events: [ev("x", 1100)] };
    expect(shownWeek(2000, old)).toEqual({ fromMs: 2000, events: [], loading: true });
    expect(shownWeek(1000, old).events).toHaveLength(1);
  });

  it("A02: j/k läuft nur über sichtbare, änderbare Termine in Listenreihenfolge", () => {
    const rows = editableRows([ev("late", 300), ev("locked", 100, { locked: true }), ev("early", 200), ev("past", -10_000_000), ev("other", 250, { calendarID: "two" })], { id: "one", name: "Work" }, 0)
      .map((e) => e.id);
    expect(rows).toEqual([]);
    expect(editableRows([ev("late", 300, { calendarID: "one" }), ev("early", 200, { calendarID: "one" }), ev("other", 250, { calendarID: "two" })], { id: "one", name: "Work" }, 0).map((e) => e.id)).toEqual(["early", "late"]);
  });
});
