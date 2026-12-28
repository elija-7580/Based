// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { parseShareFragment } from "./guest.js";
import { routeFromHash, routeToHash, type Route } from "./router.js";

// Codex-Review F01–F03 (13.12.2026): kaputte Adressen brechen den Start nicht ab, Kennungen mit „/“, „%“ und „@“
// kommen unverändert zurück.
describe("Adressen", () => {
  it("abgeschnittene Escapes werfen nicht, sie gelten wörtlich", () => {
    for (const h of ["#page-%E2%8", "#mail/%", "#call-%zz", "#drive-file-%E2", "#drive-folder-%", "#agent-%A", "#customer-%", "#prefs-%"]) {
      expect(() => routeFromHash(h)).not.toThrow();
    }
    expect(routeFromHash("#page-%E2%8")).toEqual({ name: "page", id: "%E2%8" });
  });

  it("IDs mit /, %, @ machen die Runde", () => {
    const routes: Route[] = [
      { name: "page", id: "a/b%2Fc", block: "x/y" },
      { name: "apps" },
      { name: "app", id: "a/b%2F" },
      { name: "app", id: "a", page: "p/1", row: "r%" },
      { name: "drive", file: "f@3/x" },
      { name: "drive", file: "f@3", page: 4 },
      { name: "drive", folder: "a/b" },
      { name: "agent", id: "run/1" },
      { name: "project", id: "p%1" },
      { name: "call", id: "c/1" },
      { name: "customer", id: "c%2F" },
      { name: "customer", id: "co/1", kind: "company" },
      { name: "mail", thread: "<id@host>/x" },
      { name: "templates", from: "a/b%2F" },
    ];
    for (const r of routes) expect(routeFromHash("#" + routeToHash(r))).toEqual(r);
  });

  it("kaputte Einladung im inneren Teil ist ungültig statt zu werfen", () => {
    const inner = encodeURIComponent("https://s.example/s/%E2%8");
    expect(() => parseShareFragment("#/share/" + inner)).not.toThrow();
    expect(parseShareFragment("#/share/" + inner)).toBeUndefined();
  });
});

describe("Firmen haben eine eigene Adresse (F14)", async () => {
  const { routeOfObject, objectOfRoute } = await import("./objects.js");
  it("Firma bleibt Firma, Person bleibt Person", () => {
    for (const ref of [{ type: "company", id: "co1" }, { type: "person", id: "pe1" }]) {
      expect(objectOfRoute(routeFromHash("#" + routeToHash(routeOfObject(ref)!)))).toEqual(ref);
    }
    expect(routeToHash(routeOfObject({ type: "company", id: "co1" })!)).toBe("company-co1");
  });
});

describe("Agenten, Squads, Routinen (F04–F06)", async () => {
  const { routeOfObject, objectOfRoute } = await import("./objects.js");
  it("der Link behält Art und ID, auch über die Adresse", () => {
    for (const ref of [{ type: "agent", id: "a/1" }, { type: "squad", id: "s1" }, { type: "routine", id: "r%1" }]) {
      const route = routeOfObject(ref)!;
      expect(route).toMatchObject({ name: "team", item: ref.id });
      expect(objectOfRoute(routeFromHash("#" + routeToHash(route)))).toEqual(ref);
    }
  });
});

describe("Meldung führt zum Ding, „Zurück“ zum offenen Reiter (22.12.2026)", async () => {
  const { routeOfObject, objectOfRoute } = await import("./objects.js");
  it("Auftrag, Termin und offener Reiter stehen in der Adresse", () => {
    for (const r of [
      { name: "tasks", request: "a/1" }, { name: "calendar", event: "workspace:x@2026-12-22" }, { name: "calendar", event: "a%b/c@1" },
      { name: "call", id: "c/1", view: "transcript" }, { name: "customer", id: "p/1", tab: "timeline" }, { name: "customer", id: "f1", kind: "company", tab: "people" },
    ] as const) expect(routeFromHash("#" + routeToHash(r))).toEqual(r);
    const event = { type: "event", id: "workspace:x" };
    expect(objectOfRoute(routeOfObject(event)!)).toEqual(event);
  });
  it("alte Adressen gelten weiter, auch mit einem unkodierten „/“ in der Kennung", () => {
    expect(routeFromHash("#tasks")).toEqual({ name: "tasks" });
    expect(routeFromHash("#calendar")).toEqual({ name: "calendar" });
    expect(routeFromHash("#customer-a/b")).toEqual({ name: "customer", id: "a/b" });
    expect(routeFromHash("#call-a/b")).toEqual({ name: "call", id: "a/b" });
  });
});
