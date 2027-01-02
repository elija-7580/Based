// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mac und iPhone aus einem Guss (docs/design/elements.md): leere Bereiche zeigen ihre Figur, alle in derselben Höhe;
// eine Suche ohne Treffer zeigt keine; „Jump back in“ und die Inbox sehen überall gleich aus.
import { expect, test, type Page } from "@playwright/test";
import { goHash, ready } from "./crawl-tools.js";
import { classicHome } from "./classic-home.js";

const figure = (page: Page) => page.locator(".based-empty-desk").locator("visible=true");

for (const theme of ["light", "dark"] as const) test(`Leere Bereiche: eine Figur auf ihrem Tisch, nie am Kopf klebend (${theme})`, async ({ page }) => {
  await classicHome(page);
  await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
  await page.goto("/");
  await ready(page);
  for (const hash of ["#notifications", "#team-projects", "#team-squads", "#team-plans", "#customers", "#meetings", "#drive", "#mail"]) {
    await goHash(page, hash);
    await expect(figure(page), hash).toHaveCount(1);
    for (const [width, height] of [[900, 600], [1280, 820]] as const) {
      await page.setViewportSize({ width, height });
      const box = (await figure(page).boundingBox())!;
      const title = (await page.locator(".based-empty h1, .based-empty h2, .based-empty h3, .based-empty h4").locator("visible=true").first().boundingBox())!;
      expect(box.y, hash).toBeGreaterThan(60);
      expect(title.y, hash).toBeGreaterThanOrEqual(box.y + box.height);
      expect(title.y + title.height, hash).toBeLessThan(height);
      // Frei auf ihrem Boden, nicht in einem Kasten (Elijá, 28.12.2026)
      expect(await figure(page).evaluate((el) => getComputedStyle(el).backgroundColor), hash).toBe("rgba(0, 0, 0, 0)");
      expect(await figure(page).evaluate((el) => getComputedStyle(el, "::before").backgroundColor), hash).not.toBe("rgba(0, 0, 0, 0)");
    }
  }
  // Auf Home steht keine: dort liegt das Eingabefeld darüber
  await goHash(page, "#home");
  await expect(page.getByTestId("home-flow")).toContainText("No projects yet");
  await expect(figure(page)).toHaveCount(0);
});

test("Suche ohne Treffer zeigt keine Figur", async ({ page }) => {
  await page.goto("/");
  await ready(page);
  await goHash(page, "#library");
  await page.getByRole("searchbox", { name: "Search the library" }).fill("zzqq");
  await expect(page.locator(".based-empty")).toBeVisible();
  await expect(figure(page)).toHaveCount(0);
});
