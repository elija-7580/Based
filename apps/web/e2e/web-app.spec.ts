// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test } from "@playwright/test";
import { fullShell } from "./full-shell.js";

test("installed shell can reopen the same workspace offline", async ({ page, context }) => {
  await fullShell(context);
  await page.goto("/#prefs-account");
  await expect(page.getByTestId("web-app-status")).toHaveText("Ready", { timeout: 20_000 });
  const device = await page.getByTestId("device-id").innerText();
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("device-id")).toHaveText(device);
});
