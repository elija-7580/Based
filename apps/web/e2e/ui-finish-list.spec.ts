// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test } from "@playwright/test";
import { goHash, ready } from "./crawl-tools.js";
import { fillWorkspace } from "./full-workspace.js";

for (const colorScheme of ["light", "dark"] as const) {
  test(`Laufliste zeigt die Entscheidung unter dem Titel und hält die Agenten bündig (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width: 900, height: 600 });
    await page.goto("/");
    await ready(page);
    await fillWorkspace(page);
    await goHash(page, "#team-runs");
    const list = page.getByTestId("list-scroll");
    const row = (name: string) => list.locator(".dbui-list-row").filter({ hasText: name }).first();
    const working = row("Paint the kitchen shelf before the weekend");
    const pending = row("Water the plants on the balcony 2");
    await expect(working).toContainText("Main agent");
    const action = pending.getByText("Wants to move a page to the Trash", { exact: true });
    await expect(action).toBeVisible();
    expect(await action.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await expect(working.locator(".dbui-list-title .dbui-clip")).toHaveText("Paint the kitchen shelf before the weekend");
    const fits = () => working.locator(".dbui-list-title .dbui-clip").evaluate(el => el.scrollWidth <= el.clientWidth + 1);
    await expect.poll(fits).toBe(true);
    const left = (name: string) => row(name).locator(".dbui-list-prop").first().evaluate(el => el.getBoundingClientRect().left);
    expect(await left("Paint the kitchen shelf")).toBe(await left("Ask the neighbours"));
    expect(await left("Paint the kitchen shelf")).toBe(await left("Water the plants on the balcony 2"));
    await page.setViewportSize({ width: 1280, height: 820 });
    await expect(page.locator(".dbui-board-col").first()).toBeVisible();
    await page.setViewportSize({ width: 900, height: 600 });
    await expect.poll(fits).toBe(true);
    const title = working.locator(".dbui-list-title");
    await title.focus();
    await title.press("Enter");
    const detail = page.getByRole("dialog", { name: "Runs: page" });
    await expect(detail.getByRole("heading", { name: "Paint the kitchen shelf before the weekend" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(detail).toBeHidden();
    await expect(title).toBeFocused();
    await action.click();
    await expect(detail.getByRole("heading", { name: "Water the plants on the balcony 2" })).toBeVisible();
  });
}
