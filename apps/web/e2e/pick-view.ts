// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, type Locator, type Page } from "@playwright/test";

/** Ansicht einer Datenbank wählen: als Reiter oder, wenn die Schrift breiter ist als der Platz, aus „More views“. */
export async function pickView(scope: Page | Locator, name: string) {
  const page = "goto" in scope ? scope : scope.page();
  const tab = scope.getByRole("tab", { name, exact: true }), more = scope.getByRole("button", { name: /^More views/ });
  // Beim Wechsel der Ansicht ändern sich auch die Werkzeuge daneben, und mit ihnen der Platz für Reiter: „More views“ kann
  // zwischen Hinsehen und Klick verschwinden. Dann noch einmal hinsehen.
  await expect(async () => {
    await expect(tab.or(more).first()).toBeVisible({ timeout: 2000 });
    if (await tab.isVisible()) return await tab.click({ timeout: 2000 });
    await more.click({ timeout: 2000 });
    await page.getByRole("menu", { name: "More views" }).getByRole("menuitem", { name, exact: true }).click({ timeout: 2000 });
  }).toPass({ timeout: 20_000 });
  await expect(tab).toHaveAttribute("aria-selected", "true");
}

/** Alle Ansichten einer Datenbank in Reihenfolge der Reiter, dahinter die aus „More views“. */
export async function viewNames(scope: Page | Locator): Promise<string[]> {
  const page = "goto" in scope ? scope : scope.page();
  const more = scope.getByRole("button", { name: /^More views/ });
  await expect(scope.getByRole("tab").first()).toBeVisible();
  const names = await scope.getByRole("tab").allInnerTexts();
  if (await more.isVisible()) {
    await more.click();
    const menu = page.getByRole("menu", { name: "More views" });
    await expect(menu).toBeVisible();
    names.push(...await menu.getByRole("menuitem").allInnerTexts());
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
  }
  return names.map((n) => n.trim());
}
