// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import type { PageGraph } from "@based/core";
import { fitGraph, overviewOf, placeLabel, projectOverview } from "./graphOverview.js";

it("only folds simple children and keeps original links and unrelated records searchable", () => {
  const graph: PageGraph = {
    nodes: Array.from({ length: 20000 }, (_, i) => ({ id: String(i), kind: i === 0 ? "database" : "row", title: String(i), top: !i, section: "A", edited: 0 })),
    edges: Array.from({ length: 17000 }, (_, i) => ({ s: "0", t: String(i + 1), k: "child" })),
  };
  graph.edges.push({ s: "1", t: "2", k: "relation" }, { s: "0", t: "3", k: "mention" });
  const plan = overviewOf(graph)!;
  const overview = projectOverview(graph, plan);
  expect(overview.graph.nodes.map(n => n.id)).toEqual(["0", "1", "2", "3"]);
  expect(overview.graph.edges).toHaveLength(5);
  expect(overview.counts.get("0")).toBe(16997);
  expect(overview.isolated).toBe(2999);
  const revealed = projectOverview(graph, plan, "15500");
  expect(revealed.graph.nodes.at(-1)?.id).toBe("15500");
  expect(revealed.counts.get("0")).toBe(16996);
  expect(revealed.graph.edges).toContainEqual({ s: "0", t: "15500", k: "child" });
  expect(projectOverview(graph, plan, "19000").isolated).toBe(2998);
  expect(graph.nodes).toHaveLength(20000);
  expect(graph.edges).toHaveLength(17002);
  expect(overviewOf(overview.graph)).toBeUndefined();
});

it("fits large layouts into a small viewport without cropping extreme nodes", () => {
  const v = fitGraph({ minX: -22000, minY: -30, maxX: 3000, maxY: 23000 }, 390, 245);
  expect(v.k).toBeLessThan(0.02);
  expect(v.x - 22000 * v.k).toBeGreaterThan(0);
  expect(v.y + 23000 * v.k).toBeLessThan(245);
  expect(fitGraph({ minX: 1, minY: -2, maxX: 1, maxY: -2 }, 10, 1).k).toBeGreaterThan(0);
});

it("keeps labels inside the canvas and skips collisions on either side", () => {
  const used: Parameters<typeof placeLabel>[0] = [];
  const add = () => placeLabel(used, 160, 120, 4, 50, 10, 70, 20);
  expect(add()).toMatchObject({ x: 0, y: 60 });
  expect(add()).toMatchObject({ x: 0, y: 20 });
  expect(add()).toMatchObject({ x: 14, y: 40 });
  expect(add()).toBeUndefined();
  expect(placeLabel(used, 160, 120, 156, 118, 10, 70, 20)).toMatchObject({ x: 90, y: 88 });
  expect(placeLabel(used, 160, 120, 156, 118, 10, 170, 20)).toBeUndefined();
  expect(placeLabel([], 100, 100, 50, 50, 8, 76, 22, [{ x: 45, y: 66, w: 10, h: 10 }])).toMatchObject({ y: 20 });
});
