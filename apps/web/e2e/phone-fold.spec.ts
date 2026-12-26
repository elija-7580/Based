// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Falt-Telefon: Beim Auf- und Zuklappen wechselt das Layout mitten in der Arbeit. Was man gerade schreibt, bleibt offen.
import { expect, test, type Page } from "@playwright/test";
import { openAsk } from "./phone-helpers.js";

const FOLDED = { width: 344, height: 882 }, OPEN = { width: 1024, height: 768 };
test.use({ viewport: FOLDED, hasTouch: true });

const start = async (page: Page, hash = "") => {
  await page.goto("/" + hash);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
};

test("Aufklappen lässt „Ask Based“ offen, mit Text und Schreibmarke", async ({ page }) => {
  await start(page);
  const { sheet, ask } = await openAsk(page);
  await ask.fill("What is open for the garden?");
  await page.setViewportSize(OPEN);
  await expect(page.getByTestId("phone-tabs")).toHaveCount(0);
  await expect(sheet).toBeVisible();
  await expect(ask).toHaveValue("What is open for the garden?");
  await expect(ask).toBeFocused();
  await page.keyboard.type(" And the house?");
  await page.setViewportSize(FOLDED);
  await expect(page.getByTestId("phone-tabs")).toBeAttached();
  await expect(ask).toHaveValue("What is open for the garden? And the house?");
  // Genau ein Blatt, und es lässt sich im breiten Layout schließen
  await expect(sheet).toHaveCount(1);
  await page.setViewportSize(OPEN);
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toHaveCount(0);
});

for (const width of [320, 344, 360, 390]) {
  for (const view of ["Day", "Month"]) {
    test(`Kalender: Schritte und Werkzeuge stehen nebeneinander, nichts überdeckt sich (${width}, ${view})`, async ({ page }) => {
      await page.setViewportSize({ width, height: 882 });
      await start(page, "#calendar");
      const step = page.locator(".cal-step"), picker = page.locator(".cal-actions .based-picker");
      await expect(step).toBeVisible();
      if (view !== "Day") {
        await picker.getByRole("button").click();
        await page.getByRole("menuitem", { name: view, exact: true }).click();
        await expect(picker).toContainText(view);
      }
      const boxes = await page.locator(".cal-step button, .cal-actions > :not(.based-picker), .cal-actions .based-picker, .cal-heading h2").evaluateAll((els) => els.map((e) => {
        let r = e.getBoundingClientRect();
        if (e.tagName === "H2") { const range = document.createRange(); range.selectNodeContents(e); r = range.getBoundingClientRect(); }
        return { tag: e.tagName, top: r.top, bottom: r.bottom, left: r.left, right: r.right };
      }).filter((r) => r.right > r.left)); // ohne geschlossene Menüs und Hinweise
      expect(boxes.length).toBeGreaterThanOrEqual(7);
      for (const [i, a] of boxes.entries()) {
        expect(a.right).toBeLessThanOrEqual(width);
        if (a.tag !== "H2") expect(a.right - a.left).toBeGreaterThanOrEqual(43.9);
        for (const b of boxes.slice(i + 1)) expect(Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1, `${a.tag} über ${b.tag}`).toBe(false);
      }
      const steps = await step.getByRole("button").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
      expect(new Set(steps).size).toBe(1);
    });
  }
}
