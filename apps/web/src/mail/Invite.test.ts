// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { CalendarEvent } from "@based/brain/calendar";
import type { MailInvite } from "@based/brain/mail";
import { describe, expect, it } from "vitest";
import { around, inviteRange, inviteWhen } from "./Invite.js";

const local = (d: number, h: number, m = 0) => new Date(2027, 0, d, h, m).getTime();
const invite = (o: Partial<MailInvite> = {}): MailInvite => ({ method: "request", uid: "u", title: "Kick-off", startMs: local(12, 9), endMs: local(12, 10), allDay: false, people: [], canAnswer: true, ...o });
const event = (o: Partial<CalendarEvent>): CalendarEvent => ({ id: "e", title: "Dentist", startMs: local(12, 9, 30), endMs: local(12, 11), allDay: false, ...o });

describe("Termineinladung in der Mail", () => {
  it("Zeit: ein Tag, über Mitternacht, ganztägig als Wandzeit", () => {
    expect(inviteWhen(invite())).toBe("Tue, Jan 12, 2027, 09:00 – 10:00");
    expect(inviteWhen(invite({ endMs: local(13, 1) }))).toBe("Tue, Jan 12, 2027, 09:00 – Wed, Jan 13, 2027, 01:00");
    const day = { allDay: true, wall: true, startMs: Date.UTC(2027, 0, 12) };
    expect(inviteWhen(invite({ ...day, endMs: Date.UTC(2027, 0, 13) }))).toBe("Tue, Jan 12, 2027, all day");
    expect(inviteWhen(invite({ ...day, endMs: Date.UTC(2027, 0, 15) }))).toBe("Tue, Jan 12, 2027 – Thu, Jan 14, 2027");
    expect(inviteRange(invite({ ...day, endMs: Date.UTC(2027, 0, 13) }))).toEqual({ startMs: local(12, 0), endMs: local(13, 0) });
  });

  it("erkennt Überschneidungen und denselben Termin in einem anderen Kalender, nicht den eigenen", () => {
    expect(around(invite(), [event({})]).clash?.title).toBe("Dentist");
    expect(around(invite(), [event({ startMs: local(12, 10), endMs: local(12, 11) }), event({ free: true }), event({ allDay: true })])).toEqual({});
    const same = event({ id: "x", title: "kick-off ", startMs: local(12, 9), endMs: local(12, 10), calendar: "Work" });
    expect(around(invite(), [same])).toEqual({ twin: same });
    expect(around(invite({ eventId: "x" }), [same])).toEqual({});
    expect(around(invite({ eventId: "s" }), [{ ...same, id: "s@1", seriesID: "s" }])).toEqual({});
  });
});
