// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Dieselbe App am iPad: Dort gibt es keine Leisten und damit keinen Platz für die Schirme von SwiftUI. Based zeigt seine eigenen,
// und nichts geht an die Hülle, das dort niemand zeichnet.
import { expect, test, type Page } from "@playwright/test";
import { bars, openShell, part, type Shell } from "./native-shell.js";

test.use({ viewport: { width: 1024, height: 1366 }, hasTouch: true, timezoneId: "Europe/Vienna" });

const sent = (page: Page) => page.evaluate(() => Object.entries((window as unknown as Shell).parts).filter(([, model]) => model !== null).map(([name]) => name));
const go = (page: Page, hash: string) => page.evaluate((to) => { location.hash = to; }, hash);

test("Am iPad zeichnet Based Kalender, Graph, Suche und Einstellungen selbst", async ({ page }) => {
  await openShell(page);
  for (const [hash, shown] of [["calendar", "calendar-screen"], ["graph", "graph"], ["settings", "settings-page"]] as const) {
    await go(page, hash);
    await expect(page.getByTestId(shown).first(), hash).toBeVisible({ timeout: 20000 });
    await page.waitForTimeout(300);
    if (process.env["SHOTS"]) await page.screenshot({ path: `${process.env["SHOTS"]}/${hash}.png` });
    expect(await sent(page), hash).toEqual([]);
  }
  await go(page, "home");
  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.getByRole("dialog").getByRole("combobox").first()).toBeVisible();
  expect(await sent(page)).toEqual([]);
  expect((await bars(page))?.tab).toBeUndefined();
});

test("Wird das Fenster am iPad schmal wie ein iPhone, übernimmt die Hülle, und breit gibt sie wieder ab", async ({ page }) => {
  await openShell(page);
  await go(page, "calendar");
  await expect(page.getByTestId("calendar-screen")).toBeVisible({ timeout: 20000 });
  await page.setViewportSize({ width: 402, height: 1366 });
  await expect.poll(async () => !!(await part(page, "calendar"))).toBe(true);
  await page.setViewportSize({ width: 1024, height: 1366 });
  await expect.poll(() => sent(page)).toEqual([]);
});

// Astra F160: Unter Uhrzeit und Batterie nimmt iOS die Tipps weg. Dort steht nichts, was man antippen kann.
test("Am breiten iPad beginnt alles unter der Statuszeile", async ({ page }) => {
  await openShell(page);
  const safe = 24;
  await page.addStyleTag({ content: `:root { --safe-top: ${safe}px !important; }` });
  const high = () => page.evaluate((top) => [...document.querySelectorAll<HTMLElement>("button, a, input, [role=button], [role=tab], [role=radio]")]
    .filter((x) => { const r = x.getBoundingClientRect(); return x.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && r.width > 1 && r.height > 1 && r.bottom > 0 && r.top < top; })
    .map((x) => x.getAttribute("aria-label") ?? x.textContent), safe);
  for (const [width, height] of [[1024, 1366], [1180, 820]] as const) {
    await page.setViewportSize({ width, height });
    for (const [hash, shown] of [["home", "home"], ["calendar", "calendar-screen"], ["tasks", "tasks-screen"], ["mail", "mail-screen"], ["settings", "settings-page"]] as const) {
      await go(page, hash);
      await expect(page.getByTestId(shown).first(), hash).toBeVisible({ timeout: 20000 });
      await expect.poll(high, { message: `${hash} ${width}×${height}` }).toEqual([]);
      // Der Platz geht vom Fenster ab, nicht unten hinaus.
      expect(await page.evaluate(() => { const s = document.querySelector(".shell")!; return s.scrollHeight - s.clientHeight; })).toBeLessThanOrEqual(0);
      if (process.env["SHOTS"]) await page.screenshot({ path: `${process.env["SHOTS"]}/safe-${hash}-${width}.png` });
    }
  }
});
