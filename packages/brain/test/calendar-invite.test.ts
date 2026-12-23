// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { eventRecurrence, invitationReply, readInvitation } from "../src/calendar/index.js";

const cal = (method: string, ...lines: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", `METHOD:${method}`, ...lines, "END:VCALENDAR", ""].join("\r\n");
const event = (...lines: string[]) => ["BEGIN:VEVENT", ...lines, "END:VEVENT"];
const BASE = ["UID:abc@example.org", "SUMMARY:Kick-off\\, Haus", "DTSTART:20270112T090000Z", "DTEND:20270112T100000Z", "ORGANIZER;CN=Jonas Weber:mailto:jonas@example.org"];

describe("Termineinladung lesen (iTIP)", () => {
  it("Titel, Zeit, Ort, Einladender und Eingeladene mit ihrer Antwort", () => {
    const i = readInvitation(cal("REQUEST", ...event(...BASE, "SEQUENCE:2", "LOCATION:Vienna", "ATTENDEE;CN=\"Lee, Ann\";PARTSTAT=NEEDS-ACTION:mailto:ann@example.org",
      "ATTENDEE;PARTSTAT=ACCEPTED:mailto:tom@example.org", "ATTENDEE;CUTYPE=ROOM:mailto:room@example.org", "BEGIN:VALARM", "TRIGGER:-PT10M", "DESCRIPTION:no", "END:VALARM")))!;
    expect(i).toMatchObject({ method: "request", uid: "abc@example.org", sequence: 2, title: "Kick-off, Haus", location: "Vienna", allDay: false, startMs: Date.parse("2027-01-12T09:00:00Z"), endMs: Date.parse("2027-01-12T10:00:00Z") });
    expect(i.wall).toBeUndefined();
    expect(i.organizer).toEqual({ address: "jonas@example.org", name: "Jonas Weber" });
    expect(i.people).toEqual([{ address: "ann@example.org", name: "Lee, Ann" }, { address: "tom@example.org", answer: "accepted" }]);
  });

  it("Zeitzone von Outlook, ganztägig und ohne Zone als Wandzeit", () => {
    const times = (...l: string[]) => { const i = readInvitation(cal("REQUEST", ...event("UID:a", "SUMMARY:x", ...l)))!; return [new Date(i.startMs).toISOString(), new Date(i.endMs).toISOString(), i.allDay, i.wall, i.zone]; };
    expect(times("DTSTART;TZID=W. Europe Standard Time:20270712T090000", "DTEND;TZID=W. Europe Standard Time:20270712T093000")).toEqual(["2027-07-12T07:00:00.000Z", "2027-07-12T07:30:00.000Z", false, undefined, "Europe/Berlin"]);
    expect(times("DTSTART;VALUE=DATE:20270712", "DTEND;VALUE=DATE:20270714")).toEqual(["2027-07-12T00:00:00.000Z", "2027-07-14T00:00:00.000Z", true, true, undefined]);
    expect(times("DTSTART;TZID=Nowhere:20270712T090000", "DURATION:PT45M")).toEqual(["2027-07-12T09:00:00.000Z", "2027-07-12T09:45:00.000Z", false, true, undefined]);
  });

  it("Absage trotz STATUS:CANCELLED, einzelnes Datum einer Reihe, der Termin geht vor seiner Ausnahme", () => {
    expect(readInvitation(cal("CANCEL", ...event(...BASE, "STATUS:CANCELLED")))).toMatchObject({ method: "cancel", title: "Kick-off, Haus" });
    const moved = event(...BASE, "RECURRENCE-ID:20270119T090000Z");
    expect(readInvitation(cal("REQUEST", ...moved))).toMatchObject({ occurrence: "20270119T090000Z" });
    expect(readInvitation(cal("REQUEST", ...moved, ...event(...BASE, "RRULE:FREQ=WEEKLY")))).toMatchObject({ repeats: true, recurrence: { frequency: "weekly" } });
  });

  it("nichts Fremdes: kein Kalender, keine Methode, kaputte Adresse, zu groß", () => {
    expect(readInvitation("<html>")).toBeUndefined();
    expect(readInvitation(["BEGIN:VCALENDAR", ...event(...BASE), "END:VCALENDAR"].join("\n"))).toBeUndefined();
    expect(readInvitation(cal("COUNTER", ...event(...BASE)))).toBeUndefined();
    expect(readInvitation(cal("REQUEST", ...event(...BASE.slice(0, 4), "ORGANIZER:mailto:a@b, c@d")))!.organizer).toBeUndefined();
    expect(readInvitation(cal("REQUEST", ...event(...BASE, "X-PAD:" + "x".repeat(300_000))))).toBeUndefined();
  });

  it("Wiederholungen nur, wenn der Based-Kalender sie genauso kennt", () => {
    const rule = (r: string, start = "DTSTART;TZID=Europe/Vienna:20270112T090000") => eventRecurrence(event("UID:a", start, "DURATION:PT1H", `RRULE:${r}`));
    expect(rule("FREQ=WEEKLY;BYDAY=TU,TH;INTERVAL=2")).toEqual({ frequency: "weekly", interval: 2, weekdays: [2, 4] });
    expect(rule("FREQ=DAILY;COUNT=3")).toEqual({ frequency: "daily", until: "2027-01-14" });
    // 23:30 UTC am 14. ist in Wien schon der 15., 9 Uhr am 15. liegt aber danach
    expect(rule("FREQ=DAILY;UNTIL=20270114T233000Z")).toEqual({ frequency: "daily", until: "2027-01-14" });
    expect(rule("FREQ=MONTHLY;BYMONTHDAY=12")).toEqual({ frequency: "monthly" });
    for (const r of ["FREQ=MONTHLY;BYDAY=2TU", "FREQ=WEEKLY;BYDAY=MO", "FREQ=HOURLY", "FREQ=MONTHLY;BYMONTHDAY=5"]) expect(rule(r)).toBeUndefined();
    expect(eventRecurrence(event("UID:a", "DTSTART:20270112T090000Z", "RRULE:FREQ=DAILY", "EXDATE:20270113T090000Z"))).toBeUndefined();
  });

  it("Antwort wiederholt den Termin samt Zeitzone, nur mit der eigenen Zeile", () => {
    const zone = ["BEGIN:VTIMEZONE", "TZID:Custom", "BEGIN:STANDARD", "DTSTART:19700101T000000", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0100", "END:STANDARD", "END:VTIMEZONE"];
    const i = readInvitation(cal("REQUEST", ...zone, ...event("UID:abc", "SEQUENCE:1", "SUMMARY:Lunch " + "ä".repeat(60), "DESCRIPTION:secret", "DTSTART;TZID=Custom:20270112T090000", "ORGANIZER:mailto:jonas@example.org", "ATTENDEE:mailto:ann@example.org", "ATTENDEE:mailto:tom@example.org")))!;
    const out = invitationReply(i, { address: "ann@example.org", name: "Ann \"A\" Lee" }, "tentative", Date.parse("2027-01-01T08:00:00Z"));
    expect(out.split("\r\n").every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
    const flat = out.replace(/\r\n /g, "");
    expect(flat).toContain("METHOD:REPLY\r\nBEGIN:VTIMEZONE\r\nTZID:Custom\r\n");
    expect(flat).toContain("DTSTART;TZID=Custom:20270112T090000\r\n");
    expect(flat).toContain("ATTENDEE;PARTSTAT=TENTATIVE;CN=\"Ann A Lee\":mailto:ann@example.org\r\nDTSTAMP:20270101T080000Z\r\nEND:VEVENT");
    expect(flat).not.toMatch(/tom@|secret/);
    expect(readInvitation(out)).toMatchObject({ method: "reply", people: [{ address: "ann@example.org", answer: "tentative" }] });
  });
});
