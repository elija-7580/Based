// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "@playwright/test";

test.use({ serviceWorkers: "block" });
// Der stille Vorlauf fragt auch nach dem Ende eines Tests noch Stile an.
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

test("Zahlen in Marken stehen auch ohne Meeting-Block in Mono", async ({ page }) => {
  // Kein Teil mit den Stilen des Meeting-Blocks kommt an: Die Regel gehört zum Baustein und steht im Start-CSS.
  await page.route("**/assets/*.css", async (route) => {
    const response = await route.fetch();
    const css = await response.text();
    return css.includes(".bx2-meet-doc{") ? route.abort() : route.fulfill({ response, body: css });
  });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const [plain, token, mono] = await page.evaluate(() => {
    const fontOf = (change: (e: HTMLElement) => void) => {
      const e = document.body.appendChild(document.createElement("span"));
      change(e);
      const font = getComputedStyle(e).fontFamily;
      e.remove();
      return font;
    };
    return [fontOf(() => undefined), fontOf((e) => { e.className = "based-token-mono"; }), fontOf((e) => { e.style.fontFamily = "var(--font-mono)"; })];
  });
  expect(token).toBe(mono);
  expect(token).not.toBe(plain);
});
