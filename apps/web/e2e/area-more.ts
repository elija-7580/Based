// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { Page } from "@playwright/test";

/** „More“ ganz rechts im Kopf eines Bereichs (elements.md „Ordnung der Knöpfe“); mit `item` gleich der Eintrag darin. */
export async function areaMore(page: Page, item?: RegExp): Promise<void> {
  await page.getByTestId("area-topbar").getByRole("button", { name: "More", exact: true }).click();
  if (item) await page.getByRole("menuitem", { name: item }).click();
}

/** Der eine Textknopf im Kopf (Taste N, bei „New idea“ Q). */
export const areaMain = (page: Page, name: string) => page.getByTestId("area-topbar").getByRole("button", { name: new RegExp(`^${name}`) });
