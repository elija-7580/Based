// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import type { Route } from "./router.js";
import { spotKeeper } from "./sameSpot.js";

it("Astra E18-022: nach einem Wechsel von Tab oder Seite öffnet eine späte Antwort nichts mehr", () => {
  const at: { activeID: string; route: Route } = { activeID: "1", route: { name: "page", id: "A" } };
  const spot = spotKeeper(at);
  const here = spot.mark();
  expect(here()).toBe(true);
  at.route = { name: "page", id: "A" }; // derselbe Ort, neues Objekt
  expect(here()).toBe(true);
  at.activeID = "2";
  expect(here()).toBe(false);
  at.activeID = "1";
  at.route = { name: "page", id: "B" };
  expect(here()).toBe(false);
});

it("zweimal schnell anlegen: die zweite Seite öffnet auch, wenn die erste inzwischen offen ist", () => {
  const at: { activeID: string; route: Route } = { activeID: "1", route: { name: "home" } };
  const spot = spotKeeper(at);
  const second = spot.mark();
  spot.opening("first");
  at.route = { name: "page", id: "first" };
  expect(second()).toBe(true);
});
