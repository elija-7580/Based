// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test, type Page } from "@playwright/test";

const longName = "InternationalDistribution".repeat(7);

async function renameField(page: Page) {
  await page.evaluate((name) => {
    const store = window.__store;
    const db = structuredClone(store.databases.get("tasks")!);
    db.properties.find(p => p.id === "prio")!.name = name;
    db.properties.find(p => p.id === "status")!.options![0]!.name = name;
    store.transact("Test", tx => tx.put({ kind: "database", data: db }));
  }, longName);
}

test("Auch nach 10 000 Zeilen bleibt die Auswahl erreichbar und Esc bringt den Fokus ins Raster", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await page.goto("/?view=v-table&rows=10000");
  const scroll = page.getByTestId("table-scroll");
  await expect(page.locator('[data-row-id="row-0"]')).toBeVisible();
  await renameField(page);
  await scroll.evaluate(el => { el.scrollTop = el.scrollHeight; });
  const last = page.locator('[data-row-id="row-9999"]');
  await last.locator(".dbui-row-check").click();
  const bar = page.getByTestId("selection-bar");
  await expect(bar.getByRole("status")).toHaveText("1 selected");
  await expect(bar).toBeInViewport({ ratio: 0.99 });
  await expect(bar.getByRole("button", { name: longName })).toBeVisible();
  expect(await bar.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await expect(last).toBeInViewport();
  await bar.getByRole("button", { name: "Clear selection" }).press("Escape");
  await expect(page.getByRole("grid")).toBeFocused();
  await expect(bar).toHaveCount(0);
  await expect(last).toBeInViewport();
});

test("Auf 375 Pixeln bleiben lange Filter und Sortierung bedienbar", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  for (const action of ["Filter", "Sort"]) {
    await page.goto("/?view=v-table&rows=4&theme=dark");
    await expect(page.locator('[data-row-id="row-0"]')).toBeVisible();
    await renameField(page);
    await page.getByRole("button", { name: action, exact: true }).click();
    const search = page.getByRole("searchbox", { name: "Search properties" });
    await search.fill(longName);
    await search.press("Enter");
    const dialog = page.getByRole("dialog", { name: action + "s" });
    const row = dialog.getByTestId(action === "Filter" ? "filter-condition" : "sort-rule");
    await expect(row).toBeVisible();
    const remove = row.getByRole("button", { name: "Remove " + action.toLowerCase() });
    await expect(remove).toBeInViewport({ ratio: 0.99 });
    expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    expect(await row.locator("select").first().evaluate(el => el.clientWidth)).toBeGreaterThan(120);
    await remove.click();
    await expect(search).toBeVisible();
  }
});

test("Bei langem Gruppennamen verdecken die Werkzeuge die Anzahl nicht", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/?view=v-board&rows=200");
  const head = page.locator(".dbui-board-head").first();
  await expect(head).toBeVisible();
  await renameField(page);
  await expect(head).toContainText(longName);
  await head.hover();
  const count = (await head.locator(".dbui-count").boundingBox())!;
  const hide = (await head.getByRole("button", { name: "Hide " + longName }).boundingBox())!;
  expect(count.x + count.width).toBeLessThanOrEqual(hide.x);
});
