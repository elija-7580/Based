// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test } from "@playwright/test";
import { goHash, ready } from "./crawl-tools.js";
import { fillWorkspace } from "./full-workspace.js";

test("Vier Standardspalten und der Aufgabenplan passen ins kleine Fenster", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#tasks");
  await ready(page);
  const { database } = await fillWorkspace(page);
  const table = page.getByTestId("table-scroll");
  const title = table.locator(".dbui-cell.title").filter({ hasText: "Paint the kitchen shelf" }).first();
  await expect(title).toBeVisible();
  await expect.poll(() => title.locator(".dbui-clip, .dbui-title-text").first().evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 900, height: 600 });
  for (const hash of ["#tasks", "#page-" + database]) {
    if (hash !== "#tasks") await goHash(page, hash);
    await expect(table.locator(".dbui-th")).toHaveCount(hash === "#tasks" ? 5 : 4);
    await expect.poll(() => table.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await expect.poll(() => table.locator(".dbui-th .dbui-clip").evaluateAll(els => els.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.textContent))).toEqual([]);
  }
});
