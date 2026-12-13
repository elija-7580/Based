// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

// „New…“ (⌘N) legt jede Objektart an, nicht nur Seiten (Elijá, 13.12.2026): Task, Person, Company, Event, File. Der
// Eintrag öffnet den Bereich, dem die Art gehört, und dort das Anlegen (shell/createIntent.ts) – auch wenn der Bereich
// schon offen ist.

async function ready(page: Page, hash = "") {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/" + hash);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}

async function create(page: Page, title: string) {
  await page.keyboard.press("ControlOrMeta+n");
  const palette = page.getByTestId("new-palette");
  await expect(palette).toBeVisible();
  await palette.getByRole("option", { name: title }).click();
  await expect(palette).toBeHidden();
}

test("⌘N zeigt jede Objektart nach den festen Ziffern 1–4", async ({ page }) => {
  await ready(page);
  await page.keyboard.press("ControlOrMeta+n");
  const options = page.getByTestId("new-palette").getByRole("option");
  await expect(options.nth(0)).toContainText("New page");
  await expect(options.nth(3)).toContainText("New database");
  for (const [i, name] of ["New task", "New person", "New company", "New event", "Upload a file"].entries()) await expect(options.nth(4 + i)).toContainText(name);
});

test("⌘N → New task: Tasks öffnet mit einer neuen Zeile zum Tippen", async ({ page }) => {
  await ready(page);
  await create(page, "New task");
  const tracker = page.getByTestId("tasks-tracker");
  await expect(tracker).toBeVisible();
  await expect(page.locator(":focus")).toBeEditable();
  await page.keyboard.type("Aus dem Plus");
  await page.keyboard.press("Enter");
  await expect(tracker.getByRole("row").filter({ hasText: "Aus dem Plus" })).toBeVisible();
});

test("⌘N → New person / New company: People öffnet mit dem Dialog, auch wenn People schon offen ist", async ({ page }) => {
  await ready(page);
  await create(page, "New person");
  await expect(page.getByTestId("customers-new-contact")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("customers-new-contact")).toBeHidden();
  await create(page, "New company");
  await expect(page.getByTestId("customers-new-company")).toBeVisible();
  await expect(page).toHaveURL(/#customers-companies$/);
});

test("⌘N → Upload a file: Drive öffnet die Dateiauswahl; New event öffnet den Kalender", async ({ page }) => {
  await ready(page);
  const chooser = page.waitForEvent("filechooser");
  await create(page, "Upload a file");
  await chooser;
  await expect(page.getByTestId("drive-screen")).toBeVisible();
  await create(page, "New event");
  await expect(page.getByTestId("calendar-screen")).toBeVisible();
});
