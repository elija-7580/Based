// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
import { ready } from "./crawl-tools.js";

// Funde des Durchlaufs vom 24. 12. 2026 (sweep.spec.ts), die er selbst nicht jedes Mal trifft.

const open = async (page: Page, hash: string) => { await page.goto("/" + hash); await ready(page); };

test("Kein „to navigate“ von Astryx: Tastenhinweise zeigt Based nur beim Halten von ⌘", async ({ page }) => {
  await open(page, "#library");
  const type = page.getByRole("button", { name: /^Type:/ });
  await type.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(type).toBeFocused();
  await expect(page.getByText("to navigate").filter({ visible: true })).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "Databases" }).or(page.getByRole("menuitemradio", { name: "Databases" })).first()).toBeVisible();
  await expect(page.getByText("to navigate").filter({ visible: true })).toHaveCount(0);
});

test("900 px mit Seitenleiste: Titel des Bereichs ist neben den Reitern ganz zu lesen", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  for (const [hash, title] of [["#meetings", "Meetings"], ["#calendar", "Calendar"], ["#tasks", "Tasks"]] as const) {
    await open(page, hash);
    const here = page.getByTestId("area-topbar").locator(".crumb-destination");
    await expect(here).toHaveText(title);
    // Steht der Umschalter des Bereichs in der Zeile, nennt sein gewähltes Feld den Ort (Astra, 26.12.2026, Befund 55).
    const place = page.getByTestId("area-topbar").locator(".time-navigation");
    if (await place.count()) {
      const on = place.getByRole("radio", { checked: true });
      await expect(on).toHaveText(title);
      await expect.poll(() => on.evaluate((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && el.scrollWidth <= el.clientWidth + 1 && r.right <= innerWidth; }), { message: title }).toBe(true);
      continue;
    }
    // Beim Wechsel des Bereichs steht der Kopf einen Moment ohne Maße da: messen, bis er sitzt.
    await expect.poll(() => here.evaluate((el) => {
      const text = document.createRange();
      text.selectNodeContents(el);
      const cut = el.closest(".breadcrumb")!.getBoundingClientRect(), r = text.getBoundingClientRect();
      return r.width > 0 && r.right <= cut.right + 1 && el.scrollWidth <= el.clientWidth + 1;
    }), { message: title }).toBe(true);
  }
});

test("Voice notes: eigener Leerzustand statt „No meetings yet“", async ({ page }) => {
  await open(page, "#voice-notes");
  await expect(page.getByTestId("calls-empty")).toContainText("No voice notes yet");
});
