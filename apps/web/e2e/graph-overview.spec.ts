// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "@playwright/test";
import type { GraphResult } from "../src/worker/protocol.js";
import { openMoreArea } from "./more-areas.js";

test("Large graph keeps the controls clear, groups leaves and reveals search hits", async ({ page, browserName }) => {
  await page.goto("/#library");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  // Exercise the actual renderer and worker without writing 20,000 pages into a workspace.
  await page.evaluate(() => {
    const client = (globalThis as unknown as { __based: { client: { graph: () => Promise<GraphResult> } } }).__based.client;
    client.graph = async () => {
      const hubs = ["Studio", "Projects", "People", "Field notes", "Books", "Design reviews", "Research", "Product", "Support", "Inventory", "Expenses", "Calendar", "Meetings", "Suppliers", "Roadmap", "Proposals", "Quotes", "Invoices", "Payments", "Travel"];
      const graph: GraphResult["graph"] = { nodes: [], edges: [] };
      for (let i = 0; i < 20000; i++) {
        const hub = i < hubs.length;
        graph.nodes.push({ id: String(i), title: hubs[i] ?? "Note " + i, kind: hub ? "database" : "row", top: hub, section: "private", edited: 0 });
        if (i && i < 17000) graph.edges.push({ s: String(hub ? Math.floor((i - 1) / 3) : i % hubs.length), t: String(i), k: hub ? "mention" : "child" });
      }
      return { graph, totalNodes: graph.nodes.length, totalEdges: graph.edges.length, took: 0 };
    };
  });
  await openMoreArea(page, "graph");
  const graph = page.getByTestId("graph");
  const canvas = page.getByTestId("graph-canvas");
  await expect(canvas).toHaveAttribute("data-nodes", "20000");
  await expect(canvas).toHaveAttribute("data-visible-nodes", "20");
  await expect(canvas).toHaveAttribute("data-settled", "");
  await expect(page.getByTestId("graph-grouped")).toContainText("3,000 unlinked pages");
  for (const theme of ["light", "dark"]) {
    if (theme === "dark") await page.keyboard.press("ControlOrMeta+Shift+l");
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    for (const [width, height] of [[1280, 820], [900, 600], [1728, 1000], [390, 844]] as const) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(450);
      const box = (await canvas.boundingBox())!;
      const head = (await graph.locator(".gx-title").boundingBox())!;
      const controls = (await graph.getByRole("group", { name: "Zoom" }).boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(head.y + head.height - 1);
      expect(controls.y).toBeGreaterThanOrEqual(box.y + box.height - 1);
      expect(box.height).toBeGreaterThan(145);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      if (browserName === "chromium" && process.env.BASED_SCREENSHOTS === "1") {
        await page.mouse.move(0, 0);
        await page.screenshot({ path: `test-results/screens/web-graph-overview-${theme}-${width}.png` });
      }
    }
  }
  await page.setViewportSize({ width: 1280, height: 820 });
  const search = graph.getByRole("searchbox", { name: "Find a page" });
  for (const id of ["15998", "19999"]) {
    await search.fill("Note " + id);
    await search.press("Enter");
    await expect(page.getByTestId("graph-selected")).toContainText("Note " + id);
    await expect(canvas).toHaveAttribute("data-visible-nodes", "21");
    await expect.poll(() => canvas.evaluate((node, key) => {
      const point = (node as unknown as { __basedGraph: { position: (id: string) => { x: number; y: number } | undefined } }).__basedGraph.position(key);
      return !!point && Math.abs(point.x - node.clientWidth / 2) < 2 && Math.abs(point.y - node.clientHeight / 2) < 2;
    }, id)).toBe(true);
  }
  const detail = graph.getByRole("radiogroup", { name: "Graph detail" });
  await detail.getByRole("radio", { name: "All pages" }).click();
  await expect(canvas).toHaveAttribute("data-visible-nodes", "20000");
  await detail.getByRole("radio", { name: "Overview" }).click();
  await expect(canvas).toHaveAttribute("data-visible-nodes", "21");
  await expect(page.getByTestId("graph-selected")).toContainText("Note 19999");
});

test("E14-035: search hits stay lit on their own pages when the graph changes underneath", async ({ page }) => {
  await page.goto("/#library");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.evaluate(() => {
    const w = globalThis as unknown as { __based: { client: { graph: () => Promise<GraphResult> } }; graphTitles: string[] };
    w.graphTitles = ["Alpha", "Plan", "Beta"];
    w.__based.client.graph = async () => {
      const nodes = w.graphTitles.map((title) => ({ id: title, title, kind: "page" as const, top: true, section: "private", edited: 0 }));
      return { graph: { nodes, edges: [] }, totalNodes: nodes.length, totalEdges: 0, took: 0 };
    };
  });
  await openMoreArea(page, "graph");
  const canvas = page.getByTestId("graph-canvas");
  await expect(canvas).toHaveAttribute("data-nodes", "3");
  await page.getByLabel("Find a page").fill("Plan");
  const lit = () => canvas.evaluate((el) => (el as unknown as { __basedGraph: { lit(): string[] } }).__basedGraph.lit());
  await expect.poll(lit).toEqual(["Plan"]);
  // A new page in front moves every place in the list.
  await page.evaluate(() => { (globalThis as unknown as { graphTitles: string[] }).graphTitles = ["New", "Zero", "Alpha", "Plan", "Beta"]; });
  await page.getByRole("switch", { name: "Only connected pages" }).click();
  await expect(canvas).toHaveAttribute("data-nodes", "5");
  await expect.poll(lit).toEqual(["Plan"]);
  await page.getByRole("button", { name: "Re-layout" }).click();
  await expect.poll(lit).toEqual(["Plan"]);
});
