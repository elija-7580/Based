// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "@playwright/test";

// Abnahme Runde 2 (22. 12. 2026): „Ideas in Inbox → Set up filing“ stand nur unter Settings → Connect AI apps.
// Der Dialog geht jetzt auch an der Idee im Eingang auf und über ⌘K.
// Fotos (BASED_SHOTS=<ordner>): r2-idea-filing-<theme>-<breite>.png.

const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }];

for (const theme of ["light", "dark"] as const) {
  test(`Ablage für Ideen: Einstieg an der Idee im Eingang und über ⌘K (${theme})`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize(SIZES[0]!);
    await page.goto("/#notifications");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await expect(page.getByTestId("notifications-empty")).toBeVisible();
    await page.keyboard.press("q");
    await expect(page.getByLabel("Note or link")).toBeFocused();
    await page.keyboard.type("A map of every routine and what it writes");
    await page.keyboard.press("ControlOrMeta+Enter");
    const detail = page.getByTestId("notifications-detail");
    await expect(detail).toContainText("Connect a server to file ideas automatically.");
    for (const size of SIZES) {
      await page.setViewportSize(size);
      await page.waitForTimeout(200);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      const button = detail.getByRole("button", { name: "Set up filing" });
      await button.scrollIntoViewIfNeeded();
      const box = (await button.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(size.width);
      expect(await button.evaluate((b) => b.scrollWidth <= b.clientWidth + 1)).toBe(true);
      if (process.env.BASED_SHOTS) await page.screenshot({ path: `${process.env.BASED_SHOTS}/r2-idea-filing-${theme}-${size.width}.png` });
    }
    await page.setViewportSize(SIZES[0]!);

    await detail.getByRole("button", { name: "Set up filing" }).click();
    const dialog = page.getByTestId("idea-filing");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    // Ohne Server führt der Dialog dorthin, wo man ihn verbindet.
    await detail.getByRole("button", { name: "Set up filing" }).click();
    await dialog.getByRole("button", { name: "Open Sync & server" }).click();
    await expect(dialog).toHaveCount(0);
    expect(new URL(page.url()).hash).toBe("#prefs-sync");

    // ⌘K findet den Dialog unter „idea“ und „filing“.
    for (const words of ["idea filing", "filing"]) {
      await page.keyboard.press("ControlOrMeta+k");
      await page.keyboard.type(words);
      const hit = page.getByRole("option", { name: /Set up idea filing/ });
      await expect(hit).toBeVisible();
      await hit.click();
      await expect(dialog).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
    }
  });
}
