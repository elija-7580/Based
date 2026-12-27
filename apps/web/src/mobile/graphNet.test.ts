// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import type { PageGraph } from "@based/core";
import { marksIn, neighborsOf, netOf } from "./graphNet.js";

const graph: PageGraph = {
  nodes: [
    { id: "a", title: "", kind: "row", top: false, section: "private", edited: 0 },
    { id: "b", title: "Plan", kind: "database", top: true, section: "private", edited: 0 },
    { id: "c", title: "Notes", kind: "page", top: false, section: "private", edited: 0 },
  ],
  edges: [{ s: "b", t: "a", k: "child" }, { s: "b", t: "c", k: "child" }, { s: "c", t: "b", k: "mention" }],
};
const sent = netOf({ graph, counts: new Map([["c", 14]]), links: [[1, 0], [1, 2]], radius: [2.64, 5, 3], byDegree: [1, 0, 2], layout: { x: [0.04, 10.26, -3], y: [1, -0.01, 4] } }, 7);

it("das Netz steht in der Reihenfolge der Beschriftung, Verbindungen zeigen auf die neuen Plätze", () => {
  expect(sent.net).toEqual({ rev: 7, ids: ["b", "a", "c"], titles: ["Plan", "Untitled", "Notes"], kinds: [2, 0, 1], sizes: [5, 2.6, 3], more: [0, 0, 14], at: [10.3, 0, 0, 1, -3, 4], links: [0, 1, 0, 2], databases: [0] });
});

it("Treffer in einer Gruppe zeigen auf ihren Knoten, unbekannte fallen weg", () => {
  expect(marksIn(sent, ["a", "x", "y"], new Map([["x", "c"]]))).toEqual({ rev: 7, at: [1, 2] });
  expect(marksIn(undefined, ["a"])).toEqual({ rev: 0, at: [] });
});

it("Nachbarn zählen einmal, Verbindungen nach Richtung", () => {
  expect(neighborsOf(graph, "b")).toEqual({ ids: ["c", "a"], in: 1, out: 2 });
});
