// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { areaMore } from "./area-more.js";
import { test, expect } from "@playwright/test";

test("Library matching: preview, save and remove a derived link without rewriting either source", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/#library");
  const library = page.getByTestId("library");
  await expect(library).toHaveAttribute("data-loaded", "", { timeout: 60_000 });
  await page.evaluate(async () => {
    type Client = { command: (q: unknown) => Promise<unknown> };
    const { client } = (globalThis as unknown as { __based: { client: Client } }).__based;
    for (const title of ["Plants", "Soils"]) await client.command({ op: "createDatabase", title, rows: 0 });
  });
  await areaMore(page, /^Manage types/);
  const panel = page.getByTestId("library-types");
  const open = panel.getByRole("button", { name: "Match rows for Plants" });
  await open.click();
  if (await panel.getByRole("button", { name: "Choose database" }).count()) {
    await panel.getByRole("button", { name: "Choose database" }).click();
    await page.getByText("Soils", { exact: true }).last().click();
  }
  await expect(panel.getByText("0 matched", { exact: true })).toBeVisible();
  await panel.getByLabel("New relation").fill("Substrate");
  await panel.getByRole("button", { name: "Save matching" }).click();
  await expect(open).toHaveAttribute("aria-pressed", "true");
  await page.setViewportSize({ width: 390, height: 844 });
  await open.click();
  await expect(panel.getByText("Relation: Substrate", { exact: true })).toBeVisible();
  await panel.getByRole("button", { name: "Stop matching" }).click();
  await expect(open).toHaveAttribute("aria-pressed", "false");
  await expect(panel.getByText("Name · Tags · Substrate", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
