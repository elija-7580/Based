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

test("Assignee und Priority bleiben in der Aufgabenliste deutlich getrennt", async ({ page }) => {
  await page.goto("/#tasks");
  await ready(page);
  await fillWorkspace(page);
  const table = page.getByTestId("table-scroll");
  await expect(table.getByText(/Paint the kitchen shelf/).first()).toBeVisible();
  const headers = table.locator(".dbui-th .dbui-clip").filter({ hasText: /^(Assignee|Priority)$/ });
  await expect(headers).toHaveText(["Assignee", "Priority"]);
  for (const [width, height] of [[1280, 820], [900, 600]] as const) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => table.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    // Die Zellen grenzen direkt aneinander. Entscheidend ist der freie Platz zwischen den Wörtern.
    await expect.poll(() => headers.evaluateAll(els => {
      const [left, right] = els.map(el => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return range.getBoundingClientRect();
      });
      return right!.left - left!.right;
    }), { message: String(width) }).toBeGreaterThanOrEqual(16);
    for (const header of await headers.all()) {
      await expect(header).toBeInViewport({ ratio: 1 });
      expect(await header.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    }
  }
});
