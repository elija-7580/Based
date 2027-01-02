// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// ⌘K findet jede Funktion (shell/quickCommands.ts): anlegen, Reiter öffnen, Einstellung aufschlagen.
import { expect, test, type Locator, type Page } from "@playwright/test";

async function find(page: Page, query: string) {
  await page.keyboard.press("ControlOrMeta+k");
  const dialog = page.getByRole("dialog", { name: "Quick Find" });
  await dialog.getByRole("combobox").fill(query);
  return dialog;
}

const results = (dialog: Locator) => dialog.getByRole("listbox", { name: "Results" });

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
});

test("„new task“ legt eine Aufgabe an", async ({ page }) => {
  const dialog = await find(page, "new task");
  await expect(results(dialog).getByRole("option").first()).toContainText("New task");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#tasks/);
  // Die neue Zeile steht zum Tippen bereit.
  await expect(page.locator("input[data-task-title-row]")).toBeFocused();
  await page.keyboard.type("Buy milk");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("gridcell", { name: "Buy milk" })).toBeVisible();
});

test("„routines“ öffnet den Reiter, „dark mode“ die Einstellung an ihrer Stelle", async ({ page }) => {
  const dialog = await find(page, "routines");
  await expect(results(dialog).getByRole("option").first()).toContainText("Routines");
  await expect(results(dialog).getByRole("option").first()).toContainText("Agents");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#team-routines/);

  await find(page, "backups");
  await expect(results(dialog).getByRole("option", { name: /Backup status/ })).toContainText("Setting");
  await results(dialog).getByRole("option", { name: /Backup status/ }).click();
  await expect(page).toHaveURL(/#prefs-sync/);
  await expect(page.getByTestId("settings-section-sync-server")).toBeFocused();
});

test("eine gefundene Seite bleibt vor den Funktionen, Enter öffnet sie", async ({ page }) => {
  await page.evaluate(async () => {
    const based = (globalThis as unknown as { __based: { client: { command(c: object): Promise<unknown> } } }).__based;
    await based.client.command({ op: "createPage", title: "Plans" });
  });
  const dialog = await find(page, "plans");
  await expect(results(dialog).getByRole("option").first()).toContainText("Page");
  await expect(results(dialog).getByRole("option", { name: /Plans.*Agents/ })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#page-/);
});
