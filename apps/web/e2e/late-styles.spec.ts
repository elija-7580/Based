// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
import { expectEditable, focusEditorEnd } from "./editor-helpers.js";

// Nachgeladene Teile bringen ihre Stile mit. Reißt deren Laden einmal ab (die App holt Teile still vorab), fordert die App
// sie beim nächsten Gebrauch neu an (scripts/retry-styles.ts). Sonst stand der Teil bis zum Neuladen ohne Gestaltung da.
test.use({ serviceWorkers: "block" });
// Der stille Vorlauf fragt auch nach dem Ende eines Tests noch Stile an.
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

/** Lässt die erste Anfrage nach der Stildatei mit `rule` scheitern und zählt alle. */
async function failFirst(page: Page, rule: string) {
  const asked = { count: 0 };
  await page.route("**/assets/*.css", async (route) => {
    const response = await route.fetch();
    const css = await response.text();
    if (!css.includes(rule) || ++asked.count > 1) return route.fulfill({ response, body: css });
    return route.abort("connectionreset");
  });
  return asked;
}

test("Stildatei beim stillen Vorladen abgebrochen: der Meeting-Block steht trotzdem gestaltet da", async ({ page }) => {
  const asked = await failFirst(page, ".bx2-meet-doc{");
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect.poll(() => asked.count).toBeGreaterThan(0);
  await page.evaluate(() => (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<unknown> } } }).__based.client.command({ op: "createPage", title: "Weekly" }));
  await page.getByRole("treeitem", { name: "Weekly" }).click();
  await expect(page.getByLabel("Page title")).toHaveValue("Weekly");
  await expectEditable(page);
  await focusEditorEnd(page);
  await page.keyboard.type("/meet");
  await expect(page.getByTestId("slash-menu").getByRole("option", { name: /Meeting notes/ })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("meeting-block")).toBeVisible();
  await expect(page.locator(".bx2-meet-doc").first()).toHaveCSS("position", "relative");
  expect(asked.count).toBe(2);
});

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
