// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { Page } from "@playwright/test";

/** The quick actions on Home are optional. Use the standard Create entry. */
export async function createFromMenu(page: Page, action: "New database" | "New page") {
  await page.getByTestId("rail-create").click();
  await page.getByTestId("new-palette").getByRole("option", { name: new RegExp("^" + action + "\\b") }).click();
}
