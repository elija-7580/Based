// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zwei Kontakte mit demselben Namen (Prüfung 26.12.2026): vorher bekam still der erste den Vorgang.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CompanyItem, PersonItem } from "../worker/customers.js";

const now = Date.now(), DAY = 86_400_000;
const event = (id: string, atMs: number) => ({ id, calendarID: "c", title: id, startMs: atMs, endMs: atMs + 1, people: [{ email: "Ann@Example.org" }] });
const asked = vi.hoisted(() => ({ windows: [] as [number, number][], fail: false }));
vi.mock("../calendar/store.js", () => ({ calendarStore: () => ({ refresh: async () => undefined, getState: () => ({ events: [event("soon", now + DAY)] }), eventsBetween: async () => [event("linked", now - 40 * DAY)] }) }));
vi.mock("../calendar/caldavStore.js", () => ({ caldavStore: () => ({ load: async () => undefined, getState: () => ({ accounts: [{ id: "a" }] }),
  eventsBetween: async (from: number, to: number) => { asked.windows.push([from, to]); if (asked.fail) throw new Error("offline"); const at = now - 200 * DAY; return from <= at && at < to ? [event("half a year ago", at)] : []; } }) }));
const { exactLabel, matchesOf } = await import("./parts.js");
const { calendarAdapter } = await import("./conversations.js");
afterEach(() => { asked.windows = []; asked.fail = false; });

describe("matchesOf", () => {
  const people = [{ id: "1", name: "Ann Lee", email: "ann@acme.com", archived: false }, { id: "2", name: "ann lee", email: "ann@globex.com", archived: false }, { id: "3", name: "Ann Lee", archived: true }] as PersonItem[];
  const companies = [{ id: "a", name: "Acme", domains: ["acme.com"], archived: false }, { id: "b", name: "Acme", domains: ["acme.io"], archived: false }] as CompanyItem[];
  it("nennt alle mit dem Namen, eine Adresse oder Domain dagegen genau einen", () => {
    expect(matchesOf(people, " Ann Lee ").map((p) => p.id)).toEqual(["1", "2"]);
    expect(matchesOf(people, "ann@globex.com").map((p) => p.id)).toEqual(["2"]);
    expect(matchesOf(companies, "acme").map((c) => c.id)).toEqual(["a", "b"]);
    expect(matchesOf(companies, "acme.io").map((c) => c.id)).toEqual(["b"]);
    expect(matchesOf(people, "")).toEqual([]);
    expect([exactLabel(people[0]!), exactLabel(companies[1]!)]).toEqual(["Ann Lee (ann@acme.com)", "Acme (acme.io)"]);
  });
});

describe("Kalender im Verlauf einer Person", () => {
  const who = { emails: ["ann@example.org"], names: [] };
  it("reicht ein Jahr zurück, nicht nur so weit wie die Agenda", async () => {
    const rows = await calendarAdapter.load(who);
    expect(rows.map((r) => r.title).sort()).toEqual(["half a year ago", "linked", "soon"]);
    expect(Math.min(...asked.windows.map(([from]) => from))).toBeLessThanOrEqual(now - 364 * DAY);
    // Der Server nimmt keine beliebig langen Zeiträume.
    expect(Math.max(...asked.windows.map(([from, to]) => to - from))).toBeLessThanOrEqual(92 * DAY);
  });
  it("ein Server, der nicht antwortet, nimmt den Rest nicht mit", async () => {
    asked.fail = true;
    expect((await calendarAdapter.load(who)).map((r) => r.title).sort()).toEqual(["linked", "soon"]);
  });
});
