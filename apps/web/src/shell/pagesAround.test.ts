// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { sectionKey } from "@based/core";
import { expect, it } from "vitest";
import { hasPagesAround, pagesAround } from "./sidebarModel.js";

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
it("sehr viele Nachbarn: die um die Seite herum, nicht die ersten der Liste", () => {
  const ids = Array.from({ length: 500 }, (_, i) => "p" + i), many = { nodes: Object.fromEntries(ids.map((id) => [id, { section: "s" }])), children: { [sectionKey("s")]: ids } } as unknown as Outline;
  const beside = (id: string, max?: number) => pagesAround(many, id, max)[0]!.ids;
  expect(beside("p499")).toHaveLength(499);
  expect(beside("p250", 10)).toEqual(["p245", "p246", "p247", "p248", "p249", "p251", "p252", "p253", "p254", "p255"]);
  expect(beside("p499", 3)).toEqual(["p497", "p498"]);
  expect(beside("p0", 3)).toEqual(["p1", "p2", "p3"]);
});
it("jede Seite steht einmal da, nie sie selbst und nie eine, die es nicht gibt", () => {
  const odd = { nodes: { a: { section: "s", parent: "b" }, b: { section: "s", parent: "a" }, c: { section: "s", parent: "b" } }, children: { a: ["b", "a", "gone"], b: ["a", "c", "c", "gone"] } } as unknown as Outline;
  expect(pagesAround(odd, "a")).toEqual([{ title: "Above", ids: ["b"] }, { title: "Next to it", ids: ["c"] }]);
});
it("ob es etwas gibt, sagt es ohne die Liste", () => {
  for (const id of ["home", "trip", "hotel", "alone", "gone"]) expect(hasPagesAround(outline, id), id).toBe(pagesAround(outline, id).length > 0);
});
