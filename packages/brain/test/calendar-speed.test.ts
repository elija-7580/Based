// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zeitzonen und Kalender-Text zügig rechnen (ics.ts): gleiche Ergebnisse wie die genaue Rechnung, aber gezählt weniger.
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { changeWorkspaceEvent, eventsInWindow, fromWall, openCalendar, parseLine, wallAt, workspaceEventIndex, workspaceEvents } from "../src/calendar/index.js";

const DAY = 86_400_000, zone = "Europe/Vienna";
afterEach(() => { vi.restoreAllMocks(); });

/** Wandzeit ohne Based: das, was `Intl` für genau diesen Zeitpunkt sagt. */
function exact(ms: number, timeZone: string) {
  const f = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
  const p = Object.fromEntries(f.formatToParts(ms).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour! % 24, p.minute!, p.second!);
}

describe("Zeitzonen", () => {
  it("rund um jede Umstellung gleich wie Intl, auch bei krummen Zeiten und einem ausgelassenen Tag", () => {
    const around: [string, number][] = [
      [zone, Date.UTC(2026, 2, 29, 1)], [zone, Date.UTC(2026, 9, 25, 1)], ["America/New_York", Date.UTC(2026, 10, 1, 6)],
      ["Australia/Lord_Howe", Date.UTC(2026, 3, 4, 15)], ["America/St_Johns", Date.UTC(2006, 3, 2, 3, 31)], ["Pacific/Apia", Date.UTC(2011, 11, 30, 10)],
      ["Asia/Kolkata", Date.UTC(2026, 5, 1)], ["Africa/Monrovia", Date.UTC(1972, 0, 7, 0, 44, 30)], [zone, Date.UTC(1893, 2, 31, 23)],
    ];
    for (const [z, at] of around) for (let m = -36 * 60; m <= 36 * 60; m += 17) {
      const ms = at + m * 60_000;
      expect(wallAt(ms, z), `${z} ${ms}`).toBe(exact(ms, z));
    }
  });

  it("eine tägliche Reihe über vier Monate fragt Intl je Tag, nicht je Vorkommen", () => {
    const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() });
    const start = fromWall(Date.UTC(2031, 0, 6, 9), zone);
    for (let i = 0; i < 40; i++) changeWorkspaceEvent(store, { kind: "create", fields: { title: `S${i}`, startMs: start + i * 900_000, endMs: start + i * 900_000 + 1, allDay: false, zone, recurrence: { frequency: "daily" } } });
    const parts = vi.spyOn(Intl.DateTimeFormat.prototype, "formatToParts");
    const events = workspaceEvents(store, { fromMs: start, toMs: start + 120 * DAY, zone });
    expect(events.length).toBeGreaterThan(4700);
    expect(parts.mock.calls.length).toBeLessThan(400);
    // Dieselbe Uhrzeit vor und nach der Umstellung im März.
    expect(new Set(events.filter((e) => e.title === "S0").map((e) => exact(e.startMs, zone) % DAY))).toEqual(new Set([9 * 3_600_000]));
    parts.mockClear();
    expect(workspaceEventIndex(store, start + 50 * DAY)[0]!.startMs).toBeGreaterThanOrEqual(start + 50 * DAY);
    expect(parts.mock.calls.length).toBeLessThan(400);
  });

  it("die nächste und die letzte Wiederholung stimmen auch, wenn sie weit weg liegt", () => {
    const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() });
    const start = fromWall(Date.UTC(2026, 0, 5, 9), zone), one = (title: string, recurrence: { frequency: "yearly" | "weekly"; until?: string }) =>
      changeWorkspaceEvent(store, { kind: "create", fields: { title, startMs: start, endMs: start + 3_600_000, allDay: false, zone, recurrence } });
    one("yearly", { frequency: "yearly" });
    one("over", { frequency: "weekly", until: "2026-02-02" });
    const at = Object.fromEntries(workspaceEventIndex(store, Date.UTC(2026, 5, 1)).map((e) => [e.title, new Date(e.startMs).toISOString().slice(0, 10)]));
    expect(at).toEqual({ yearly: "2027-01-05", over: "2026-02-02" });
  });
});

describe("Kalender-Text", () => {
  it("einmal gelesen ergibt jedes Fenster dasselbe wie frisch gelesen", () => {
    const text = ["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:a", "SUMMARY:Daily", "DTSTART;TZID=Europe/Vienna:20260301T090000", "DTEND;TZID=Europe/Vienna:20260301T100000", "RRULE:FREQ=DAILY", "EXDATE;TZID=Europe/Vienna:20260330T090000", "END:VEVENT",
      "BEGIN:VEVENT", "UID:a", "RECURRENCE-ID;TZID=Europe/Vienna:20260331T090000", "SUMMARY:Moved", "DTSTART;TZID=Europe/Vienna:20260331T150000", "DTEND;TZID=Europe/Vienna:20260331T160000", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
    const calendar = openCalendar(text);
    for (const week of [0, 1, 2, 3, 4, 5, 0]) {
      const window = { fromMs: Date.UTC(2026, 2, 1 + week * 7), toMs: Date.UTC(2026, 2, 8 + week * 7), zone };
      expect(calendar.events(window)).toEqual(eventsInWindow(text, window));
      expect(calendar.events(window).length).toBeGreaterThan(4);
    }
  });

  it("Zeilen mit und ohne Anführungszeichen", () => {
    expect(parseLine("dtstart;tzid=Europe/Vienna;value=DATE-TIME:20260301T090000")).toEqual({ name: "DTSTART", params: { TZID: "Europe/Vienna", VALUE: "DATE-TIME" }, value: "20260301T090000" });
    expect(parseLine('ATTENDEE;CN="Doe: Jane; B";ROLE=X:mailto:j@x.test')).toEqual({ name: "ATTENDEE", params: { CN: "Doe: Jane; B", ROLE: "X" }, value: "mailto:j@x.test" });
    expect(parseLine('SUMMARY:He said "hi: you"; ok')).toEqual({ name: "SUMMARY", params: {}, value: 'He said "hi: you"; ok' });
    expect(parseLine("no colon")).toBeUndefined();
    expect(parseLine(":x")).toBeUndefined();
  });
});
