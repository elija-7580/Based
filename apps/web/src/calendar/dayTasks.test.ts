// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import type { DueItem } from "@based/brain/home";
import type { CalendarEvent } from "@based/brain/calendar";
import { listStops, taskHint, tasksByDay } from "./dayTasks.js";
import { dueReminders, leadLabel, leadOf, reminderText } from "./reminders.js";
import { eventKey } from "./planner.js";

const at = (d: number, h = 0, m = 0) => new Date(2026, 11, d, h, m).getTime();
const item = (rowID: string, dueMs: number, extra: Partial<DueItem> = {}): DueItem => ({ rowID, title: "Task " + rowID, databaseID: "db", databaseTitle: "Tasks", dueMs, allDay: true, ...extra });

describe("fällige Aufgaben im Kalender", () => {
  it("stehen an ihrem Tag, Überfälliges wandert auf heute und steht dort zuerst", () => {
    const today = at(22);
    const map = tasksByDay([item("c", at(24)), item("b", at(22, 9), { allDay: false }), item("a", at(18)), item("old", at(3))], today);
    expect([...map.keys()].sort()).toEqual([today, at(24)]);
    expect(map.get(today)!.map((t) => [t.rowID, t.overdue])).toEqual([["old", true], ["a", true], ["b", false]]);
    expect(taskHint(map.get(today)![0]!)).toBe("Tasks · due 3 Dec");
    expect(taskHint(map.get(at(24))![0]!)).toBe("Tasks");
  });
  it("zählt eine Zeile einmal und lässt Kästchen aus Seiten und Aufgaben ohne Datum weg", () => {
    const map = tasksByDay([item("a", at(23)), item("a", at(23)), item("t", at(23), { todoID: "x" }), item("u", 0, { undated: true })], at(22));
    expect(map.get(at(23))!.map((t) => t.rowID)).toEqual(["a"]);
    expect(map.size).toBe(1);
  });
  it("in der Liste gehen die Tasten je Tag erst durch die Aufgaben, dann durch die Termine", () => {
    const tasks = tasksByDay([item("a", at(18)), item("b", at(23))], at(22));
    const events = [{ key: "early", startMs: at(20) }, { key: "today", startMs: at(22, 9) }, { key: "later", startMs: at(24, 9) }];
    expect(listStops([at(22), at(23), at(24)], tasks, events)).toEqual(["task:a", "early", "today", "task:b", "later"]);
  });
});

describe("Erinnerung vor Terminen", () => {
  const event = (id: string, startMs: number, extra: Partial<CalendarEvent> = {}): CalendarEvent => ({ id, title: id, startMs, endMs: startMs + 3_600_000, allDay: false, ...extra });
  const events = [event("standup", at(22, 9, 30), { location: "Room 2" }), event("lunch", at(22, 12)), event("day", at(22), { allDay: true })];
  it("meldet einen Termin genau einmal, wenn seine Vorlaufzeit erreicht ist", () => {
    const now = at(22, 9, 20);
    expect(dueReminders(events, 10, now - 20_000, now).map((e) => e.id)).toEqual(["standup"]);
    expect(dueReminders(events, 10, now, now + 20_000)).toEqual([]);
    expect(dueReminders(events, 10, now - 20_000, now, new Set([eventKey(events[0]!)]))).toEqual([]);
    expect(dueReminders(events, -1, 0, at(23))).toEqual([]);
  });
  it("holt nach dem Aufwachen nur nach, was noch nicht vorbei ist, und nie ganztägige Termine", () => {
    expect(dueReminders(events, 10, at(22, 8), at(22, 9, 29)).map((e) => e.id)).toEqual(["standup"]);
    expect(dueReminders(events, 10, at(22, 8), at(22, 9, 45))).toEqual([]);
    expect(dueReminders(events, 0, at(21), at(22)).map((e) => e.id)).toEqual([]);
  });
  it("nennt Titel, Uhrzeit, Abstand und Ort", () => {
    expect(reminderText(events[0]!, at(22, 9, 20))).toEqual({ title: "standup · 09:30", body: "In 10 minutes · Room 2" });
    expect(reminderText(events[1]!, at(22, 12)).body).toBe("Starts now");
  });
  it("nimmt die eigene Zeit des Termins vor der des Geräts", () => {
    const own = [event("far", at(22, 12), { remind: 60 }), event("none", at(22, 11, 10), { remind: -1 }), event("plain", at(22, 11, 10))];
    // Gerät 10 Minuten: um 11:00 fallen der Termin ohne eigenes Feld und der mit einer Stunde an, der stumme nicht
    expect(dueReminders(own, 10, at(22, 10, 59), at(22, 11)).map((e) => e.id).sort()).toEqual(["far", "plain"]);
    // Gerät aus: nur der Termin mit eigener Zeit
    expect(dueReminders(own, -1, at(22, 10, 59), at(22, 11)).map((e) => e.id)).toEqual(["far"]);
    expect([leadOf({}, 15), leadOf({ remind: 0 }, 15), leadOf({ remind: -1 }, 15)]).toEqual([15, 0, -1]);
  });
  it("benennt die Zeiten", () => {
    expect([-1, 0, 5, 60, 120, 1440, 2880].map(leadLabel)).toEqual(["None", "At the start", "5 minutes before", "1 hour before", "2 hours before", "1 day before", "2 days before"]);
    expect(reminderText(event("x", at(22, 12)), at(22, 10)).body).toBe("In 2 hours");
    expect(reminderText(event("x", at(23, 12)), at(22, 12)).body).toBe("In 1 day");
  });
});
