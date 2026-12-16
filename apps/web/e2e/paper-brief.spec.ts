// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("the Home briefing fits a phone and saves a local EPUB", async ({ playwright, browserName, baseURL }) => {
  // WebKit provides OPFS in a persistent context.
  const dir = mkdtempSync(join(tmpdir(), "based-paper-"));
  const context = await playwright[browserName].launchPersistentContext(dir, {
    baseURL, viewport: { width: 375, height: 720 }, reducedMotion: "reduce", colorScheme: "dark", acceptDownloads: true,
  });
  try {
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto("/");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await page.getByRole("button", { name: "Briefing", exact: true }).click();
    const sheet = page.getByTestId("paper-brief");
    const article = sheet.getByRole("article");
    await expect(article).toHaveAccessibleName("Home briefing");
    expect(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await sheet.getByText("Today & pending", { exact: true }).click();
    await expect(article).toHaveAccessibleName("Today & pending");
    const [download] = await Promise.all([
      page.waitForEvent("download"), sheet.getByRole("button", { name: "Save EPUB" }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^Based-Briefing-.*\.epub$/);
    expect(await download.failure()).toBeNull();
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
  } finally {
    await context.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
