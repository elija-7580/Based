// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// „Ruhe“ (docs/design/elements.md, Punkt 15) in Library, Seite, Papierkorb und Graph: Der Normalzustand sagt nichts,
// seltene Knöpfe kommen mit dem Zeiger oder der Tastatur, und was weg ist, steht im Menü.
import { expect, test, type Page } from "@playwright/test";

type Hooks = { __based: { client: { command(c: unknown): Promise<unknown>; chatTool(name: string, input: unknown): Promise<unknown> } } };
const command = <T,>(page: Page, c: unknown) => page.evaluate((q) => (globalThis as unknown as Hooks).__based.client.command(q), c) as Promise<T>;
const opacity = (page: Page, css: string) => page.locator(css).first().evaluate((el) => getComputedStyle(el).opacity);

test.beforeEach(async ({ page }) => {
  await page.goto("/#library");
  await expect(page.getByTestId("library")).toHaveAttribute("data-loaded", "", { timeout: 20_000 });
});

test("Library: keine Gesamtzahl, keine Spalte „Location“; die Suche nennt ihre Treffer", async ({ page }) => {
  await command(page, { op: "createPage", title: "Water plants" });
  await expect(page.getByTestId("library-count")).toHaveText("");
  await expect(page.locator(".lib-columns")).not.toContainText(/Location|Created/);
  await page.getByRole("searchbox", { name: "Search the library" }).fill("Water");
  await expect(page.getByTestId("library-count")).toContainText(/^1 of \d+ items/);
});

test("Seite: Erstellt und bearbeitet stehen nur im Menü, „Backlinks“ kommt mit dem Zeiger und der Tastatur", async ({ page }) => {
  const id = await command<string>(page, { op: "createPage", title: "Water plants" });
  const list = await command<string>(page, { op: "createPage", title: "List" });
  // Eine Erwähnung, sonst gibt es nichts, wohin „Backlinks“ springen könnte.
  await page.evaluate((to) => (globalThis as unknown as Hooks).__based.client.chatTool("append_markdown", { id: to, markdown: "Ask Ada about Water plants" }), list);
  await page.evaluate((p) => { location.hash = "#page-" + p; }, id);
  await expect(page.getByLabel("Page title")).toHaveValue("Water plants");
  await expect(page.locator(".backlinks button").first()).toBeVisible();
  const head = page.locator(".page-head");
  await expect(head).not.toContainText(/Created|Edited|sub-page/);
  await page.mouse.move(2, 2);
  await expect.poll(() => opacity(page, ".page-links-jump")).toBe("0");
  await head.hover();
  await expect.poll(() => opacity(page, ".page-links-jump")).toBe("1");
  await page.mouse.move(2, 2);
  await head.getByRole("button", { name: "Backlinks" }).focus();
  await expect.poll(() => opacity(page, ".page-links-jump")).toBe("1");
  await page.getByRole("button", { name: "Page menu" }).click();
  await expect(page.getByTestId("page-menu-created")).toHaveText(/^Created /);
  await expect(page.getByTestId("page-menu-edited")).toHaveText(/^Edited /);
});

test("Papierkorb: eine Zeile je Seite, Knöpfe beim Zeigen, der Platz bleibt frei", async ({ page }) => {
  const id = await command<string>(page, { op: "createPage", title: "Old recipe" });
  await command(page, { op: "trash", ids: [id] });
  await page.evaluate(() => { location.hash = "#trash"; });
  const row = page.getByRole("list", { name: "Pages in Trash" }).getByRole("listitem").filter({ hasText: "Old recipe" });
  await expect(row).toBeVisible();
  await expect(page.getByTestId("trash-hint")).toHaveCount(0);
  await page.mouse.move(2, 2);
  await expect.poll(() => opacity(page, ".trash-rare")).toBe("0");
  const before = await row.boundingBox();
  await row.hover();
  await expect.poll(() => opacity(page, ".trash-rare")).toBe("1");
  expect(await row.boundingBox()).toEqual(before);
  await row.getByRole("button", { name: /^Restore/ }).click();
  await expect(row).toHaveCount(0);
});

test("Library schmal: überall dieselben Reiter an derselben Stelle, mit Drive", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  const tabs = page.getByRole("radiogroup", { name: "Library view" });
  const places: { x: number; y: number }[] = [];
  for (const [hash, label] of [["library", "Pages"], ["customers", "People"], ["drive", "Drive"], ["apps", "Apps"], ["templates", "Templates"], ["graph", "Graph"]] as const) {
    await page.evaluate((h) => { location.hash = "#" + h; }, hash);
    await expect(tabs.getByRole("radio", { name: label })).toBeChecked();
    await expect(tabs.getByRole("radio")).toHaveText(["Pages", "People", "Drive", "Apps", "Templates", "Graph"]);
    const box = (await tabs.boundingBox())!;
    places.push({ x: Math.round(box.x), y: Math.round(box.y) });
  }
  for (const place of places) {
    expect(Math.abs(place.x - places[0]!.x), JSON.stringify(places)).toBeLessThanOrEqual(1);
    expect(Math.abs(place.y - places[0]!.y), JSON.stringify(places)).toBeLessThanOrEqual(1);
  }
  await tabs.getByText("Drive", { exact: true }).click();
  await expect(page).toHaveURL(/#drive$/);
});

test("Library am Handy: der gewählte Reiter steht im Blick", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  for (const [route, name] of [["templates", "Templates"], ["graph", "Graph"]] as const) {
    await page.goto(`/#${route}`);
    const tab = page.getByRole("radiogroup", { name: "Library view" }).getByRole("radio", { name });
    await expect(tab).toBeChecked();
    // Gerollt wird in ganzen Pixeln, die Reiter sind Bruchteile breit: Am Ende der Leiste fehlt je nach Schrift bis zu ein Pixel.
    const { width } = (await tab.boundingBox())!;
    await expect(tab).toBeInViewport({ ratio: 1 - 1 / width });
  }
});

test("Graph: „Legend“ trägt den Winkel der App, nicht das Dreieck des Browsers", async ({ page }) => {
  await page.evaluate(() => { location.hash = "#graph"; });
  const fold = page.getByTestId("graph").locator("details").filter({ hasText: "Legend" }), head = fold.locator("summary");
  await expect(head.locator("svg")).toBeVisible();
  // `list-item` zeichnet das Dreieck; WebKit hat dafür zusätzlich ein eigenes Element.
  expect(await head.evaluate((el) => getComputedStyle(el).display)).toBe("flex");
  await expect(page.getByRole("list", { name: "Legend" })).toBeHidden();
  await head.click();
  await expect(page.getByRole("list", { name: "Legend" })).toBeVisible();
});
