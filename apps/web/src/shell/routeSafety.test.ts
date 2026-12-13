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
      { name: "drive", file: "f@3/x" },
      { name: "drive", file: "f@3", page: 4 },
      { name: "drive", folder: "a/b" },
      { name: "agent", id: "run/1" },
      { name: "project", id: "p%1" },
      { name: "call", id: "c/1" },
      { name: "customer", id: "c%2F" },
      { name: "customer", id: "co/1", kind: "company" },
      { name: "mail", thread: "<id@host>/x" },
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
