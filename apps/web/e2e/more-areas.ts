// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { Page } from "@playwright/test";

export type MoreArea = "meetings" | "people" | "drive" | "graph";

/**
 * Meetings, People, Drive und Graph gehören seit 24. 12. 2026 (Elija: „Sieben Bereiche“) zu Calendar und Library und
 * stehen in deren Spalte neben der Leiste. Wo für die Spalte kein Platz ist, führt weiter „More“ dorthin.
 */
export async function openMoreArea(page: Page, area: MoreArea) {
  const more = page.getByTestId("rail-more");
  await more.or(page.getByTestId("rail").getByRole("button", { name: "Library", exact: true })).first().waitFor();
  if (await more.isVisible()) {
    await more.click();
    await page.getByTestId(`sidebar-${area}`).click();
    return;
  }
  const rail = page.getByTestId("rail");
  if (area === "meetings") {
    await rail.getByRole("button", { name: "Calendar", exact: true }).click();
    await page.getByTestId("calendar-nav-meetings").click();
    return;
  }
  await rail.getByRole("button", { name: "Library", exact: true }).click();
  await page.getByTestId(`family-${area === "people" ? "customers" : area}`).click();
}
