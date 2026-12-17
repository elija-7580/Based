// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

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
  await key("ControlOrMeta+d");
  const titles = grid.locator(".dbui-cell.title");
  await expect(titles.nth(2)).toContainText("Row 1");
  await key("ControlOrMeta+z");
  await expect(titles.nth(2)).toContainText("Row 3");
  await key("Shift+Space");
  await expect(page.getByTestId("selection-bar")).toContainText("3 selected");
  await key("Shift+Space");
  await expect(page.getByTestId("selection-bar")).toContainText("2 selected");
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
  await expect(page.getByLabel("Group by", { exact: true })).toBeFocused();
  await key("Escape");
  await key("Alt+s");
  await expect(page.getByLabel("Add sort", { exact: true })).toBeVisible();
  await key("Escape");
  await key("Alt+f");
  await page.getByText("Add filter rule", { exact: true }).click();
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
  await page.getByRole("button", { name: "Open as full page" }).click();
  await expect(page.getByTestId("row-peek")).toHaveCount(0);
  await expect(page.getByTestId("row-properties")).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(grid).toBeFocused();
  await expect(active).toHaveAttribute("data-cell", cell!);
  await expect.poll(offset).toEqual(pos);
  await expect(active).toBeInViewport();
  await page.keyboard.press("Alt+g");
  await page.getByLabel("Group by", { exact: true }).selectOption({ index: 1 });
  await page.keyboard.press("Escape");
  await scroll.evaluate(el => { el.scrollTop = 0; el.scrollLeft = el.scrollWidth; });
  await expect(grid.locator(".dbui-group-head").first()).toBeInViewport({ ratio: 0.95 });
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
