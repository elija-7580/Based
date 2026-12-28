// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { HABIT_DAYS, HABIT_POINTS, habitsFor, readPicks, recordPick } from "./searchHabits.js";

const DAY = 86_400_000, now = 1_800_000_000_000;
const top = (q: string, at = now) => habitsFor(q, readPicks(at), at).top;
beforeEach(() => localStorage.clear());

describe("⌘K lernt, was man öffnet", () => {
  it("hält je Eingabe den Eintrag oben, den man dazu öffnet – auch wenn ein anderer insgesamt öfter drankommt", () => {
    recordPick("c", "page:calc", now);
    for (let i = 0; i < 5; i++) recordPick("cal", "page:calendar", now);
    expect(top("c")).toEqual({ id: "page:calc", exact: true });
    expect(top(" CAL ")).toEqual({ id: "page:calendar", exact: true });
    expect(top("ca")).toEqual({ id: "page:calendar", exact: false });
    expect(top("calx")).toBeUndefined();
  });
  it("lernt um: die häufigere Wahl gewinnt, bei Gleichstand die neuere", () => {
    recordPick("b", "page:old", now);
    recordPick("b", "page:new", now);
    expect(top("b")?.id).toBe("page:new");
    recordPick("b", "page:old", now);
    expect(top("b")?.id).toBe("page:old");
  });
  it("vergisst nach vier Wochen und begrenzt die Punkte", () => {
    for (let i = 0; i < 20; i++) recordPick("b", "page:x", now);
    expect(habitsFor("other", readPicks(now), now).points.get("page:x")).toBe(HABIT_POINTS);
    expect(top("b", now + HABIT_DAYS * DAY)).toBeUndefined();
  });
  it("merkt sich nichts, was Arbeit startet, und übersteht kaputten Speicher", () => {
    recordPick("do it", "command:team.hand:do it", now);
    recordPick("x", "command:open-link:based://page/1", now);
    recordPick("  ", "page:a", now);
    expect(readPicks(now)).toEqual([]);
    localStorage.setItem("based.searchHabits", "{kaputt");
    expect(readPicks(now)).toEqual([]);
  });
});
