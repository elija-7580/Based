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
  await expect(page.getByTestId("home-source-mail")).toBeVisible();
  await expect(page.getByTestId("home-source-calendar")).toBeVisible();
  await expect(agenda).toHaveAttribute("data-agenda-view", "day");
  await agenda.getByRole("button", { name: "All work", exact: true }).click();
  await expect(agenda).toHaveAttribute("data-agenda-view", "work");
  await agenda.getByRole("button", { name: "Today", exact: true }).click();
  await expect(agenda).toHaveAttribute("data-agenda-view", "day");
  const options = page.getByTestId("overview-layout");
  const first = options.locator("li[data-section]").first();
  const done = page.getByTestId("overview-customize").getByRole("button", { name: "Done", exact: true });
  await areaMore(page, /Customize this page/);
  await options.getByRole("button", { name: "Move Active projects down" }).click();
  await expect(first).toHaveAttribute("data-section", "undated");
  await options.getByText("Work progress", { exact: true }).click();
  await done.click();
  await expect(page.getByTestId("work-progress")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("home")).toHaveAttribute("data-daily", "");
  await expect(page.getByTestId("work-progress")).toBeVisible();
  await areaMore(page, /Customize this page/);
  await expect(first).toHaveAttribute("data-section", "undated");
  await options.getByRole("button", { name: "Restore defaults" }).click();
  await expect(first).toHaveAttribute("data-section", "projects");
  await done.click();
  await expect(page.getByTestId("work-progress")).toHaveCount(0);
  await areaMore(page, /Use classic Home/);
  await expect(page.getByTestId("home")).not.toHaveAttribute("data-daily", "");
  await expect(page.getByTestId("home-sources")).toHaveCount(0);
});
