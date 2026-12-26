// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

// Codex-Review F17 (13.12.2026): einen Plan ohne Vorlage bauen – „Blank“, dann „Edit steps“ (E): Schritte anlegen,
// Agent wählen, sagen, worauf ein Schritt wartet. Der Graph zeigt danach die Wellen.
test("Plan frei bauen: Blank, E, zwei Schritte parallel, einer wartet auf beide", async ({ page }) => {
  await page.goto("/#team-plans");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("team-plans-empty")).toBeVisible();
  await page.locator("body").press("n");
  const dialog = page.getByTestId("team-plan-form");
  await dialog.getByRole("radio", { name: "Blank" }).click();
  await expect(page.getByTestId("team-plan-template-desc")).toContainText("Your own steps");
  await dialog.getByLabel("Goal").fill("Plan the offsite");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("team-plan-graph").locator(".plan-tile")).toHaveCount(1);

  await page.keyboard.press("F2");
  const steps = page.getByTestId("team-plan-steps-form");
  await expect(steps).toBeVisible();
  const step = (i: number) => steps.getByTestId("team-plan-step").nth(i);
  await step(0).getByLabel("Title").fill("Find a venue");
  await steps.getByRole("button", { name: "Add step" }).click();
  await step(1).getByLabel("Title").fill("Draft the agenda");
  // der neue Schritt wartet zuerst auf den vorigen; hier sollen beide parallel laufen
  await step(1).getByRole("checkbox", { name: "Find a venue" }).uncheck();
  await steps.getByRole("button", { name: "Add step" }).click();
  await step(2).getByLabel("Title").fill("Send the invite");
  await step(2).getByRole("checkbox", { name: "Find a venue" }).check();
  await expect(step(2).getByRole("checkbox", { name: "Draft the agenda" })).toBeChecked();
  await shots(page, "team-plan-steps");
  // ⌘↵ speichert auch direkt nach dem Ankreuzen (das Kästchen hat den Fokus)
  await expect(step(2).getByRole("checkbox", { name: "Find a venue" })).toBeFocused();
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(steps).toHaveCount(0);

  const graph = page.getByTestId("team-plan-graph");
  await expect(graph.locator(".plan-tile")).toHaveCount(3);
  await expect(page.getByTestId("team-plan-status")).toContainText("0 of 3 done");
  // zwei Wellen: erst Venue und Agenda, dann die Einladung
  await expect(graph.locator(".plan-wave-title")).toHaveText(["Wave 1", "Wave 2"]);
});

/** Fotos (BASED_SCREENSHOTS=1, Chromium): test-results/screens/web-<name>-<theme>-<breite>.png, drei Größen, hell und dunkel. */
async function shots(page: Page, name: string) {
  if (process.env.BASED_SCREENSHOTS !== "1" || test.info().project.name !== "chromium") return;
  const back = page.viewportSize();
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; document.documentElement.style.colorScheme = t; }, theme);
    for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
      await page.setViewportSize(size);
      await page.waitForTimeout(250);
      await page.screenshot({ path: `test-results/screens/web-${name}-${theme}-${size.width}.png` });
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; document.documentElement.style.colorScheme = "light"; });
  if (back) await page.setViewportSize(back);
}

test("Schritt ohne Titel, aber mit Anweisung: wird genannt statt still weggelassen; Verlassen fragt", async ({ page }) => {
  await page.goto("/#team-plans");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("team-plans-empty")).toBeVisible();
  await page.locator("body").press("n");
  const dialog = page.getByTestId("team-plan-form");
  await dialog.getByRole("radio", { name: "Blank" }).click();
  await dialog.getByLabel("Goal").fill("Plan the offsite");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press("F2");
  const steps = page.getByTestId("team-plan-steps-form");
  await steps.getByRole("button", { name: "Add step" }).click();
  await steps.getByLabel("Instructions").nth(1).fill("Ask three hotels for a quote");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(steps.getByRole("alert")).toHaveText("Step 2 needs a title.");
  await page.evaluate(() => { location.hash = "library"; });
  const ask = page.getByRole("dialog", { name: "Unsaved changes" });
  await expect(ask).toBeVisible();
  await ask.getByRole("button", { name: "Keep editing" }).click();
  await expect(steps.getByLabel("Instructions").nth(1)).toHaveValue("Ask three hotels for a quote");
});
