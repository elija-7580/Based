// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test } from "@playwright/test";
import { installMailFake } from "./mail-fake.js";

for (const colorScheme of ["light", "dark"] as const) {
  test(`Mail markiert nur den Ordner mit einer Fläche, Tasks richtet die Ziele an den Symbolen aus (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.addInitScript(installMailFake, { accounts: 2 } as const);
    await page.goto("/#mail");
    const nav = page.getByTestId("area-column");
    const filled = () => nav.locator('.nav-row[aria-current="page"]').evaluateAll(rows => rows
      .filter(el => getComputedStyle(el).backgroundColor !== "rgba(0, 0, 0, 0)")
      .map(el => el.getAttribute("data-testid")));
    await expect(nav.getByTestId("mail-account-all")).toHaveAttribute("aria-current", "page");
    await expect.poll(filled).toEqual(["mail-view-inbox"]);
    const all = nav.getByTestId("mail-account-all");
    await all.hover();
    const selection = await nav.getByTestId("mail-view-inbox").evaluate(el => getComputedStyle(el).backgroundColor);
    await expect(all).not.toHaveCSS("background-color", selection);
    await nav.getByTestId("mail-account").first().click();
    await nav.getByTestId("mail-view-archive").click();
    await page.mouse.move(0, 0);
    await expect(nav.getByTestId("mail-account").first()).toHaveAttribute("aria-current", "page");
    await expect.poll(filled).toEqual(["mail-view-archive"]);
    await page.goto("/#tasks");
    for (const id of ["tasks-nav-tasks", "tasks-nav-requests"]) {
      const row = nav.getByTestId(id);
      await expect(row.locator(".nav-row-icon svg")).toBeVisible();
      expect((await row.locator(".nav-row-icon svg").boundingBox())!.width).toBe(16);
    }
  });
}
