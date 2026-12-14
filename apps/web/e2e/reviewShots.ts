// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { Page } from "@playwright/test";

export async function reviewShots(page: Page, name: string, theme: string) {
  if (process.env.BASED_SCREENSHOTS !== "1") return;
  for (const [width, height] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
    await page.setViewportSize({ width, height });
    await page.screenshot({ animations: "disabled", path: `../../docs/design/screens/review-2026-12-14/${name}-${theme}-${width}.png` });
  }
}
