// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
import { areaMain, areaMore } from "./area-more.js";

/** Ausfüllen steht auf der Seite, nicht in einem Fenster darüber (docs/design/elements.md, „Fenster nur im Notfall“). */
async function open(page: Page, hash: string) {
  await page.goto("/" + hash);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}

const noWindow = (page: Page) => expect(page.locator("dialog[open], [role=dialog]")).toHaveCount(0);

const FORMS: [name: string, hash: string, start: (p: Page) => Promise<unknown>, form: string][] = [
  ["New agent", "#team", (p) => p.getByRole("button", { name: /New agent/ }).first().click(), "team-agent-form"],
  ["New event", "#calendar", (p) => areaMain(p, "New event").click(), "event-dialog"],
  ["New project", "#team-projects", (p) => areaMain(p, "New project").click(), "project-new"],
  ["Customize this page", "#home", (p) => areaMore(p, /^Customize this page/), "overview-customize"],
  ["Workflow", "#tasks", (p) => areaMore(p, /^Workflow/), "tasks-workflow-dialog"],
];

for (const [name, hash, start, id] of FORMS) {
  test(`${name}: auf der Seite, Fokus im Formular, Esc schließt, passt in jede Größe`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 820 });
    await open(page, hash);
    await start(page);
    const form = page.getByTestId(id);
    await expect(form).toBeVisible();
    await noWindow(page);
    await expect.poll(() => form.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    for (const size of [{ width: 900, height: 600 }, { width: 1728, height: 1000 }, { width: 1280, height: 820 }]) {
      await page.setViewportSize(size);
      const box = (await form.boundingBox())!;
      expect(box.x, `${size.width}`).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, `${size.width}`).toBeLessThanOrEqual(size.width + 1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${size.width}`).toBe(true);
    }
    await page.keyboard.press("Escape");
    await expect(form).toHaveCount(0);
    await noWindow(page);
  });
}

test("Umbenennen in der Zeile: Enter speichert, Esc verwirft", async ({ page }) => {
  await open(page, "#drive");
  await areaMore(page, /^New folder/);
  await page.getByRole("textbox", { name: "Folder name" }).fill("Contracts");
  await page.keyboard.press("Enter");
  const row = page.locator("[data-drive-row]");
  await expect(row).toHaveCount(1);
  for (const [text, key, after] of [["Nothing", "Escape", "Contracts"], ["Papers", "Enter", "Papers"]] as const) {
    await row.click({ button: "right" });
    await page.getByRole("menuitem", { name: /^Rename/ }).click();
    await noWindow(page);
    await page.getByRole("textbox", { name: "Name of" }).fill(text);
    await page.keyboard.press(key);
    await expect(page.getByTestId("drive-name")).toHaveCount(0);
    await expect(row).toHaveAttribute("data-name", after);
  }
});

test("Termin: Datum und Uhrzeit sind in jeder Fenstergröße ganz lesbar", async ({ page }) => {
  await open(page, "#calendar");
  await areaMain(page, "New event").click();
  const form = page.getByTestId("event-dialog");
  for (const [width, height] of [[1280, 820], [900, 600], [1728, 1000], [700, 700], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    for (const name of ["Date", "Start", "End date", "End", "Location", "Link"]) {
      const field = form.getByLabel(name, { exact: true });
      // Platz für „2026-12-23“ und „09:00“: der Wert läuft nicht über das Feld hinaus
      await expect.poll(() => field.evaluate((el) => el.clientWidth >= 64 && el.scrollWidth <= el.clientWidth + 1), `${name} bei ${width}`).toBe(true);
    }
  }
});
