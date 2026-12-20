// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { describe, expect, it } from "vitest";
import { applyDuration, caldavTimes, durationUnits, durationValue, eventURL, meetingLink, readRange, readTime, toggleAllDay, type TimeDraft } from "./eventTime.js";

const ny: TimeDraft = {
  day: "2026-03-08", from: "01:30", endDay: "2026-03-08", to: "03:30", zone: "America/New_York", allDay: false,
};

describe("Event editor dates", () => {
  it("takes DST into account when applying durations and rejects a nonexistent time", () => {
    expect(durationUnits(ny)).toBe(60);
    expect(applyDuration(ny, 90).to).toBe("04:00");
    expect(readRange({ ...ny, from: "02:30" })).toBeTypeOf("string");
    expect(readRange({ ...ny, endDay: "2026-04-31" })).toBeTypeOf("string");
  });

  it("retains both instants of the repeated 01:30 hour including seconds", () => {
    const range = { startMs: Date.parse("2026-11-01T01:30:30-04:00"), endMs: Date.parse("2026-11-01T01:30:30-05:00") };
    const time = readTime({ ...range, allDay: false, zone: ny.zone });
    expect([time.from, time.to]).toEqual(["01:30", "01:30"]);
    expect(readRange(time)).toEqual(range);
  });

  it("moves the end date for overnight meetings", () => {
    expect(applyDuration({ ...ny, from: "23:45" }, 45)).toMatchObject({ endDay: "2026-03-09", to: "00:30" });
    const midnight = applyDuration({ ...ny, from: "23:45" }, 15);
    expect(durationUnits(toggleAllDay(midnight))).toBe(1);
    expect(toggleAllDay(toggleAllDay(midnight))).toEqual(midnight);
  });

  it("keeps the last day inclusive on screen and for CalDAV, exclusive in Based", () => {
    const startMs = new Date(2026, 2, 28).getTime(), endMs = new Date(2026, 2, 31).getTime();
    const draft = readTime({ startMs, endMs, allDay: true });
    expect(durationUnits(draft)).toBe(3);
    expect(caldavTimes(draft, { startMs, endMs })).toEqual({ start: "2026-03-28", end: "2026-03-30" });
    expect(readRange(draft)).toEqual({ startMs, endMs });
    expect(applyDuration(draft, 1).endDay).toBe("2026-03-28");
  });

  it("accepts typed English and German durations with appropriate units", () => {
    expect(["45", "1h 30m", "2 Std. 20 Minuten"].map((v) => durationValue(v, false))).toEqual([45, 90, 140]);
    expect(["3 Tage", "1 week", "2 Wochen"].map((v) => durationValue(v, true))).toEqual([3, 7, 14]);
    for (const bad of ["", "0", "0h", "-1h", "1h 2 days", "NaN"]) expect(durationValue(bad, false)).toBeUndefined();
  });

  it("only offers to open credential-free web links", () => {
    expect(eventURL("https://example.org/meeting")?.hostname).toBe("example.org");
    for (const bad of ["javascript:void(0)", "https://me:pass@example.org", "https://example.org/\nfoo", "file:///foo"]) {
      expect(eventURL(bad)).toBeUndefined();
    }
  });
});

it("recognises conference links in invitations while rejecting credentials and lookalikes",()=>{
  expect(meetingLink(undefined, "Room 8", "Join (https://meet.google.com/abc-defg-uvw).")?.url.href).toBe("https://meet.google.com/abc-defg-uvw");
  expect(meetingLink("https://us02web.zoom.us/j/123?pwd=token")?.name).toBe("Zoom");
  expect(meetingLink("https://teams.microsoft.com/l/meetup-join/abc")?.name).toBe("Teams");
  expect(meetingLink("https://zoom.us.example.org/j/123", "https://user:pass@meet.google.com/aaa", "http://zoom.us/j/123")).toBeUndefined();
});
