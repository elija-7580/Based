// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "@playwright/test";
import { fillWorkspace } from "./full-workspace.js";
import { classicHome } from "./classic-home.js";

// This spec is about the classic Home; Daily Home has its own (daily-home.spec.ts).
test.beforeEach(({ context }) => classicHome(context));

// Playwright blendet Laufleisten in Chromium aus; mit ihnen rückte ein voller Home-Inhalt 8 px gegen das Eingabefeld ein.
test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } });

test("Voller Home mit sichtbarer Laufleiste: Inhalt und Eingabefeld teilen beide Kanten", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.waitForFunction(() => "__based" in globalThis);
  await fillWorkspace(page);
  const head = page.locator(".home-section-head").last(), field = page.locator(".home-dock .composer-field"), column = page.locator(".home-side");
  await expect(head).toBeVisible();
  for (const view of ["Overview", "Timeline"]) {
    await head.getByRole("radio", { name: view }).click();
    for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }, { width: 760, height: 820 }]) {
      await page.setViewportSize(size);
      await expect.poll(async () => {
        const a = (await head.boundingBox())!, b = (await field.boundingBox())!;
        return Math.max(Math.abs(a.x - b.x), Math.abs(a.x + a.width - b.x - b.width));
      }, { message: `${view} ${size.width}` }).toBeLessThanOrEqual(1);
      expect(await column.evaluate((e) => [...e.querySelectorAll(".home-idle, .home-idle > *")].filter((x) => x.getBoundingClientRect().right > e.getBoundingClientRect().right).length), `${view} ${size.width}`).toBe(0);
    }
  }

  // Auch bei geöffneter Vorschau bleibt das Eingabefeld an den Kanten der Projektspalte.
  await page.setViewportSize({ width: 1728, height: 1000 });
  // Aus dem schmalen Fenster kommt die Icon-Leiste mit. Erst mit der ganzen Seitenleiste stehen die Kanten fest.
  await expect(page.locator("html")).not.toHaveAttribute("data-sidebar");
  const edges = () => field.evaluate(el => {
    const { left, right } = el.getBoundingClientRect();
    return [left, right];
  });
  const before = await edges();
  await page.getByTestId("home-row").first().click();
  await expect(page.getByTestId("home-preview")).toBeVisible();
  expect(await edges()).toEqual(before);
  await page.keyboard.press("Escape");
  await expect(head).toBeVisible();
  expect(await edges()).toEqual(before);
});
