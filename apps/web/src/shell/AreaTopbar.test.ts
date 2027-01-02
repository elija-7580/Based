// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { areaCrumbs } from "./AreaTopbar.js";
import { routeFromHash } from "./router.js";
import { navRoute } from "./sidebarNav.js";

it("keeps the project index and its details under Projects, separate from Agents", () => {
  const projects = navRoute("projects");
  expect(areaCrumbs(projects)).toEqual({ area: "Projects", root: projects });
  expect(areaCrumbs(routeFromHash("#project-garden"))).toMatchObject({ area: "Projects", root: projects });
  expect(areaCrumbs(navRoute("team"))).toMatchObject({ area: "Agents", root: { name: "team" } });
  expect(areaCrumbs(navRoute("tasks"))).toEqual({ area: "Tasks", root: { name: "tasks" } });
});

it.each([
  ["#notifications", "Notifications"],
  ["#foryou", "Notifications"],
  ["#foryou~today", "Suggestion lists"],
])("names %s after the screen it opens", (hash, place) => {
  expect(areaCrumbs(routeFromHash(hash))).toEqual({ area: "Inbox", root: navRoute("notifications"), place });
});

it("names a company page after companies, a person page after people", () => {
  expect(areaCrumbs({ name: "customer", kind: "company", id: "c" })).toMatchObject({ mid: { label: "Companies" }, place: "Company" });
  expect(areaCrumbs({ name: "customer", id: "p" })).toMatchObject({ mid: { label: "People" }, place: "Person" });
});
