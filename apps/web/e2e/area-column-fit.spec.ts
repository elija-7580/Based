// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "@playwright/test";
import { ready } from "./crawl-tools.js";

// 24.12.2026: Neben der Seitenleiste steht die Spalte des Bereichs. Bei 1280 px bleibt der Fläche dann gut die Hälfte;
// Aufgabenliste und Kalenderwoche passen trotzdem hinein, auch mit sichtbarer Laufleiste wie in der Mac-App.
test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } });

test("Tasks and the calendar week fit beside the area column at 1280 px", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "die Laufleisten macht nur diese Startoption sichtbar");
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#calendar");
  await ready(page);
  const wide = (selector: string) => page.locator(selector).first().evaluate((el) => el.scrollWidth - el.clientWidth);
  await expect(page.locator(".cal-layout[data-days='7']")).toBeVisible();
  expect(await wide(".cal-scroll")).toBeLessThanOrEqual(1);
  await page.evaluate(() => { location.hash = "#tasks"; });
  const tracker = page.getByTestId("tasks-tracker");
  await expect(tracker).toBeVisible();
  await expect.poll(() => wide("[data-testid=tasks-tracker] .dbui-scroll")).toBeLessThanOrEqual(1);
});
