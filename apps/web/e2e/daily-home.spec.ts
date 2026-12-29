// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test } from "@playwright/test";
import { areaMore } from "./area-more.js";

test("Daily Home keeps the full list reachable and remembers the desktop choice", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#home");
  await page.locator("[data-testid=based-root][data-ready]").waitFor();
  await areaMore(page, /Use Daily Home/);
  const agenda = page.getByTestId("home-agenda");
  await expect(agenda).toHaveAttribute("data-agenda-view", "day");
  await agenda.getByRole("button", { name: "All work", exact: true }).click();
  await expect(agenda).toHaveAttribute("data-agenda-view", "work");
  await agenda.getByRole("button", { name: "Today", exact: true }).click();
  await expect(agenda).toHaveAttribute("data-agenda-view", "day");
  await page.reload();
  await expect(page.getByTestId("home")).toHaveAttribute("data-daily", "");
  await areaMore(page, /Use classic Home/);
  await expect(page.getByTestId("home")).not.toHaveAttribute("data-daily", "");
});
