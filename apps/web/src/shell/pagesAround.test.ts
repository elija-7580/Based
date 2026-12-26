// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { sectionKey } from "@based/core";
import { expect, it } from "vitest";
import { pagesAround } from "./sidebarModel.js";

type Outline = NonNullable<Parameters<typeof pagesAround>[0]>;
const outline = {
  nodes: { home: { section: "s1" }, trip: { section: "s1", parent: "home" }, hotel: { section: "s1", parent: "trip" }, food: { section: "s1", parent: "home" }, alone: { section: "s2" } },
  children: { [sectionKey("s1")]: ["home"], [sectionKey("s2")]: ["alone"], home: ["trip", "food"], trip: ["hotel"] },
} as unknown as Outline;

it("nennt den Weg nach oben, was in der Seite liegt und was neben ihr", () => {
  expect(pagesAround(outline, "trip")).toEqual([{ title: "Above", ids: ["home"] }, { title: "Inside", ids: ["hotel"] }, { title: "Next to it", ids: ["food"] }]);
  expect(pagesAround(outline, "hotel")).toEqual([{ title: "Above", ids: ["home", "trip"] }]);
});
it("eine Seite für sich allein und eine unbekannte haben nichts um sich", () => {
  expect(pagesAround(outline, "alone")).toEqual([]);
  expect(pagesAround(outline, "gone")).toEqual([]);
  expect(pagesAround(undefined, "trip")).toEqual([]);
});
