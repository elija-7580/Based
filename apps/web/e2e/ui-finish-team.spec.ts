// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test } from "@playwright/test";
import { goHash, ready } from "./crawl-tools.js";
import { fillWorkspace } from "./full-workspace.js";

for (const colorScheme of ["light", "dark"] as const) {
  test(`Kennzahlen und Vorlagen ohne Kacheln oder Rahmen (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto("/#home");
    await ready(page);
    await fillWorkspace(page);
    await goHash(page, "#team-analytics");
    const stats = page.getByTestId("team-analytics");
    await expect(stats).toBeVisible();
    // Runs, Done, Failed, Run time; Tokens und Cost stehen nur mit einem Wert da
    await expect(stats.locator("dt")).toHaveText(["Runs", "Done", "Failed", "Run time"]);
    await expect(stats.locator("dd").first()).toContainText("16");
    for (const width of [1280, 900, 1728]) {
      await page.setViewportSize({ width, height: 820 });
      const surfaces = stats.locator(".team-tile, .team-chart, .team-heat-wrap");
      expect(await surfaces.evaluateAll(els => els.filter(el => getComputedStyle(el).backgroundColor !== "rgba(0, 0, 0, 0)" || el.scrollWidth > el.clientWidth + 1).map(el => el.className))).toEqual([]);
    }
    await expect(stats.getByTestId("team-chart-head")).toContainText("Failed out of all runs");
    await expect(stats.getByTestId("team-failures").getByRole("listitem")).toHaveCount(1);
    await expect(stats.getByTestId("team-failures").getByRole("img")).toHaveCount(0);
    const bar = stats.getByTestId("team-by-agent").locator(".team-rank-bar").first();
    expect((await bar.boundingBox())!.width).toBeGreaterThan(0);
    // Ohne einen einzigen Wert steht eine Größe nicht zur Wahl.
    for (const name of ["Cost", "Tokens"]) await expect(stats.getByTestId("team-metric").getByRole("radio", { name })).toHaveCount(0);
    await page.setViewportSize({ width: 900, height: 600 });
    await goHash(page, "#team-routines");
    const presets = page.getByTestId("team-routine-presets");
    await expect(presets).toHaveCSS("border-top-width", "0px");
    await expect(presets.locator(".tile")).toHaveCount(0);
    const add = presets.getByRole("button", { name: "Add Morning briefing" });
    await add.focus();
    await add.press("Enter");
    const form = page.getByRole("form", { name: "New routine" });
    await expect(form.getByRole("textbox", { name: "Name Required", exact: true })).toHaveValue("Morning briefing");
    await form.getByRole("button", { name: "Create routine" }).click();
    const list = page.getByRole("list", { name: "Your routines" });
    await expect(list).toHaveCSS("border-top-width", "0px");
    await expect(list.getByRole("button", { name: "Pause Morning briefing" })).toBeVisible();
    for (const width of [900, 1280, 1728]) {
      await page.setViewportSize({ width, height: 820 });
      for (const rows of [list, presets]) {
        expect(await rows.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      }
    }
  });
}
