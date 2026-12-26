// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Locator, type Page } from "@playwright/test";
import { pickView } from "./pick-view.js";

async function openTable(page: Page, count = 120) {
  await page.setViewportSize({ width: 900, height: 600 });
  await page.goto("/#home");
  await page.locator("[data-testid=based-root][data-ready]").waitFor();
  const id = await page.evaluate(n => (globalThis as unknown as { __based: {
    client: { command(c: unknown): Promise<string> };
  } }).__based.client.command({ op: "seedDatabase", count: n }), count);
  const start = Date.now();
  await page.goto("/#page-" + id);
  await expect(page.getByLabel("Pages in view")).toHaveText(count.toLocaleString("en-US"), { timeout: 60_000 });
  const grid = page.getByRole("grid");
  await expect(grid.locator(".dbui-cell.title").first()).toBeVisible();
  await grid.focus();
  return { start, grid, scroll: page.getByTestId("table-scroll") };
}

test("Bereich ausfüllen, zurücknehmen und ganze Zeilen markieren", async ({ page }) => {
  const { grid } = await openTable(page);
  const key = (k: string) => page.keyboard.press(k);
  await key("Shift+ArrowDown");
  await key("Shift+ArrowDown");
  await expect(grid.locator(".in-range")).toHaveCount(3);
  await expect.poll(() => grid.locator(".in-range").last().evaluate(el => getComputedStyle(el, "::before").borderStyle)).toBe("dashed");
  await key("ControlOrMeta+d");
  const titles = grid.locator(".dbui-cell.title");
  await expect(titles.nth(2)).toContainText("Row 1");
  await key("ControlOrMeta+z");
  await expect(titles.nth(2)).toContainText("Row 3");
  await key("Shift+Space");
  await expect(page.getByTestId("selection-bar")).toContainText("3 selected");
  await key("ControlOrMeta+d");
  await expect(titles.nth(2)).toContainText("Row 1");
  await expect(page.getByLabel("Pages in view")).toHaveText("120");
  await key("ControlOrMeta+z");
  await expect(titles.nth(2)).toContainText("Row 3");
  await key("Shift+Space");
  await expect(page.getByTestId("selection-bar")).toHaveCount(0);
  await key("Escape");
  await expect(page.getByTestId("selection-bar")).toHaveCount(0);
});

test("Werkzeuge, Direktzugriff und Auswahl bei 900", async ({ page }) => {
  const { grid } = await openTable(page);
  const tools = page.getByRole("group", { name: "Database tools" });
  const key = (k: string) => page.keyboard.press(k);
  await key("Alt+c");
  await expect(page.getByTestId("type-date")).toBeVisible();
  await key("Escape");
  await expect(grid).toBeFocused();
  await key("Alt+g");
  await expect(page.getByRole("menu", { name: "Group by" }).getByRole("menuitem", { name: "None" })).toBeFocused();
  await key("Escape");
  await key("Alt+s");
  await page.getByRole("menu", { name: "Sort by" }).getByRole("menuitem").first().click();
  await key("Escape");
  await expect(tools.locator(".dbui-sorted")).toHaveAttribute("data-tip", /Sort .+ ↑/);
  await expect.poll(() => tools.locator(".dbui-sorted").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await key("Alt+f");
  await page.getByRole("menu", { name: "Filter by" }).getByRole("menuitem").first().click();
  await key("Escape");
  await expect(tools.getByTestId("filter-chip")).toBeInViewport();
  await expect(tools).toHaveCSS("height", "40px");
  await key("Alt+v");
  await expect(tools.getByRole("tab", { selected: true })).toBeFocused();
  await key("Alt+l");
  await expect(page.getByLabel("Search this view")).toBeFocused();
  await page.keyboard.type("Row 11");
  await expect(page.getByLabel("Search this view")).toHaveValue("Row 11");
  await expect(tools).toHaveCSS("height", "40px");
});

test("Spalten und Rückweg aus der geöffneten Zeile", async ({ page }) => {
  const { grid, scroll } = await openTable(page);
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press("Alt+c");
    await page.getByTestId("type-text").click();
    await page.keyboard.press("Enter"); // der Name steht zum Tippen bereit, Enter übernimmt ihn
    await expect(grid).toBeFocused();
  }
  await page.keyboard.press("Meta+ArrowDown");
  await page.keyboard.press("End");
  const active = grid.locator(".dbui-cell.active");
  await expect(active).toBeInViewport();
  await expect.poll(() => scroll.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
  await expect(grid.locator("[data-active] .dbui-cell.title")).toBeInViewport();
  await expect(grid.locator(".dbui-th").first()).toBeInViewport();
  const offset = () => scroll.evaluate(el => [el.scrollTop, el.scrollLeft]);
  const pos = await offset();
  const cell = await active.getAttribute("data-cell");
  await page.keyboard.press("Space");
  await page.getByRole("button", { name: "Previous page" }).click();
  await page.getByRole("button", { name: "Open as full page" }).click();
  await expect(page.getByTestId("row-peek")).toHaveCount(0);
  await expect(page.getByTestId("row-properties")).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(grid).toBeFocused();
  await expect(active).toHaveAttribute("data-cell", cell!);
  await expect.poll(offset).toEqual(pos);
  await expect(active).toBeInViewport();
  await page.getByRole("button", { name: "Forward", exact: true }).click();
  await expect(page.getByTestId("row-properties")).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(grid).toBeFocused();
  await expect(active).toHaveAttribute("data-cell", cell!);
  await expect.poll(offset).toEqual(pos);
  await page.keyboard.press("Alt+g");
  await page.getByRole("menu", { name: "Group by" }).getByRole("menuitem").nth(1).click();
  await page.keyboard.press("Escape");
  await scroll.evaluate(el => { el.scrollTop = 0; el.scrollLeft = el.scrollWidth; });
  await expect(grid.locator(".dbui-group-head").first()).toBeInViewport({ ratio: 0.95 });
});

test("Zurück nach manuellem Scrollen und Herausfiltern der geöffneten Zeile", async ({ page }) => {
  const { grid, scroll } = await openTable(page);
  const key = (k: string) => page.keyboard.press(k);
  for (let i = 0; i < 3; i++) {
    await key("Alt+c");
    await page.getByTestId("type-text").click();
    await page.keyboard.press("Enter"); // der Name steht zum Tippen bereit, Enter übernimmt ihn
    await expect(grid).toBeFocused();
  }
  await key("Alt+l");
  await page.getByLabel("Search this view").fill("Row 1");
  await expect(page.getByLabel("Pages in view")).toHaveText("32");
  await grid.focus();
  await key("Home");
  await key("ArrowRight");
  const left = () => scroll.evaluate(el => el.scrollLeft);
  await scroll.evaluate(el => { el.scrollLeft = el.scrollWidth; });
  const x = await left();
  expect(x).toBeGreaterThan(0);
  for (const rename of [false, true]) {
    await key("Space");
    await page.getByRole("button", { name: "Open as full page" }).click();
    const title = page.getByLabel("Page title").last();
    await expect(title).toHaveValue(/^Row 1/);
    if (rename) {
      await title.fill("Other");
      await title.press("Tab");
    }
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(grid).toBeFocused();
    await expect.poll(left).toBe(x);
    await expect(page.getByLabel("Pages in view")).toHaveText(rename ? "31" : "32");
  }
});

test("10.000 Zeilen innerhalb der Grenzen von BSD-215", async ({ page, browserName }) => {
  test.setTimeout(180_000);
  const { start, grid, scroll } = await openTable(page, 10_000);
  const loaded = Date.now();
  await scroll.evaluate(el => { el.scrollTop = el.scrollHeight; });
  const title = grid.getByText("Row 10000", { exact: true });
  await expect(title).toBeVisible({ timeout: 30_000 });
  const moved = Date.now();
  await title.dblclick();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Last row");
  await page.keyboard.press("Enter");
  await expect(grid.getByText("Last row", { exact: true })).toBeVisible({ timeout: 30_000 });
  const edited = Date.now();
  console.info(browserName, "10.000 öffnen, scrollen, ändern (ms)", loaded - start, moved - loaded, edited - moved);
  expect(loaded - start).toBeLessThan(60_000);
  expect(moved - loaded).toBeLessThan(10_000);
  expect(edited - moved).toBeLessThan(10_000);
});

test("20 Titel mit drei Spalten, Filter, Gruppe und Sichtwechsel", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#home");
  await page.locator("[data-testid=based-root][data-ready]").waitFor();
  await page.evaluate(async () => {
    const { client } = (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<string> } } }).__based;
    await client.command({ op: "createDatabase", title: "Projekte", rows: 5 });
  });
  const key = (k: string) => page.keyboard.press(k);
  await key("Meta+n");
  await page.getByTestId("new-palette").waitFor();
  await page.keyboard.type("datab");
  await key("Enter");
  await expect.poll(() => page.getByLabel("Page title").evaluate((el: HTMLTextAreaElement) => el.selectionEnd - el.selectionStart)).toBe(17);
  await page.keyboard.type("Aufgaben");
  await key("Enter");
  await expect(page.getByLabel("New row name")).toBeFocused();
  for (let i = 1; i <= 20; i++) {
    await page.keyboard.type("Plan " + String(i).padStart(2, "0"));
    await key("Enter");
  }
  await expect(page.getByLabel("New row name")).toBeFocused();
  await key("Escape");
  await expect(page.getByLabel("Pages in view")).toHaveText("20");
  for (const type of ["select", "date", "relation"]) {
    await expect(page.getByRole("grid")).toBeFocused();
    await key("Alt+c");
    await page.getByTestId("type-" + type).click();
    if (type !== "relation") await key("Enter");
  }
  await page.getByLabel("Related database").selectOption({ label: "Projekte" });
  await key("Escape");
  await key("Alt+f");
  await page.getByRole("menu", { name: "Filter by" }).getByRole("menuitem").first().click();
  await page.getByLabel("Operator", { exact: true }).selectOption("startsWith");
  await page.getByLabel("Value", { exact: true }).click();
  await page.keyboard.type("Plan 1");
  await key("Escape");
  await key("Alt+g");
  await page.getByRole("menu", { name: "Group by" }).getByRole("menuitem", { name: "Select", exact: true }).click();
  await key("Escape");
  await expect(page.getByLabel("Pages in view")).toHaveText("10");
  await expect(page.locator(".dbui-group-head")).toContainText("No Select");
  await page.setViewportSize({ width: 900, height: 600 });
  await expect(page.getByTestId("filter-chip")).toHaveText("Name starts with Plan 1", { useInnerText: true });
  await expect.poll(() => page.getByTestId("filter-chip").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await expect(page.getByRole("tab", { selected: true })).toBeInViewport({ ratio: 0.99 });
  await expect(page.getByRole("group", { name: "Database tools" })).toHaveCSS("height", "40px");
  await page.getByRole("button", { name: "Add view", exact: true }).click();
  await page.getByTestId("add-view-list").click();
  await page.locator("[data-view-type=list]").waitFor();
  await pickView(page, "Table");
  await expect(page.getByLabel("Pages in view")).toHaveText("10");
  await expect(page.locator(".dbui-group-head")).toContainText("No Select");
});

test("Aktive Ansicht bleibt beim Verkleinern sichtbar", async ({ page }) => {
  await openTable(page);
  const key = (k: string) => page.keyboard.press(k);
  for (const type of ["board", "list", "calendar", "gallery", "timeline"]) {
    await page.getByRole("button", { name: "Add view", exact: true }).click();
    await page.getByTestId("add-view-" + type).click();
    await page.locator("[data-view-type=" + type + "]").waitFor();
    await expect(page.getByRole("tab", { selected: true })).toBeInViewport({ ratio: 0.95 });
  }
  await page.setViewportSize({ width: 1728, height: 1000 });
  await page.setViewportSize({ width: 900, height: 600 });
  await key("Alt+v");
  const current = page.getByRole("tab", { selected: true });
  await expect(current).toBeInViewport({ ratio: 0.95 });
  await current.focus();
  await key("Home");
  await expect(page.getByRole("grid")).toBeVisible();
  await expect(page.getByLabel("Pages in view")).toHaveText("120");
});

test("Zeilenwerkzeuge: einfach, bis Zeiger oder Tabulator sie erreichen; Name, Maße und Aussehen bleiben", async ({ page }) => {
  const { grid, scroll } = await openTable(page);
  const row = (n: number) => grid.locator(".dbui-vrow[data-row-id]", { has: page.getByRole("button", { name: `Delete Row ${n}`, exact: true, includeHidden: true }) });
  const buttons = (r: Locator) => r.locator(".dbui-row-tools-in button");
  const facts = (r: Locator) => buttons(r).evaluateAll(els => els.map(el => { const b = el.getBoundingClientRect(); return [el.getAttribute("aria-label"), ...[b.x, b.y, b.width, b.height].map(Math.round)]; }));
  const rest = grid.locator(".dbui-tool-rest"), rows = grid.locator(".dbui-vrow[data-row-id]");
  const allRest = async () => await rest.count() === 2 * await rows.count();
  // Zeile überfahren, Pfeiltasten, Rollen: kein Knopf wird getauscht.
  await row(5).hover();
  await expect(row(5)).toHaveAttribute("data-hot", "");
  expect(await allRest()).toBe(true);
  await page.mouse.move(2, 2);
  await grid.focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowDown");
  const active = grid.locator(".dbui-vrow[data-active]"), tools = active.locator(".dbui-row-tools-in");
  await expect(tools).toHaveCSS("opacity", "1");
  expect(await allRest()).toBe(true);
  // Auf dem Werkzeug: der eigentliche Knopf an derselben Stelle, mit Tooltip.
  const before = await facts(active), shot = await tools.screenshot();
  await buttons(active).last().hover();
  await expect(active.locator(".dbui-tool-rest")).toHaveCount(0);
  await expect(page.getByRole("tooltip").filter({ hasText: "Delete" })).toBeVisible();
  expect(await facts(active)).toEqual(before);
  await page.mouse.move(2, 2);
  await expect.poll(async () => shot.equals(await tools.screenshot())).toBe(true);
  // Tastatur: derselbe Knopf der eigentlichen Werkzeuge hat danach den Fokus.
  await scroll.evaluate(el => { el.scrollTop = 1500; });
  await expect(row(50).locator(".dbui-tool-rest")).toHaveCount(2);
  await row(50).locator(".dbui-tool-rest").last().focus();
  await expect(row(50).locator(".dbui-tool-rest")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Delete Row 50", exact: true })).toBeFocused();
  // Ein Klick wirkt beim ersten Mal.
  await row(48).hover();
  await buttons(row(48)).last().click();
  await expect(page.getByLabel("Pages in view")).toHaveText("119");
});
