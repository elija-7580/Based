// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { Page } from "@playwright/test";

export type MoreArea = "meetings" | "people" | "drive" | "graph";

/** Meetings, People, Drive und Graph stehen seit 22. 12. 2026 unter „More“ in der Seitenleiste. */
export async function openMoreArea(page: Page, area: MoreArea) {
  await page.getByTestId("rail-more").click();
  await page.getByTestId(`sidebar-${area}`).click();
}
