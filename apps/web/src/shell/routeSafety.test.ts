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
