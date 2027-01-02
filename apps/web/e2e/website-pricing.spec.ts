// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "@playwright/test";
import { fileURLToPath } from "node:url";

test("Website pricing counts only selected tools and remembers their seats", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.route("**/*", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path !== "/pricing/" && !path.startsWith("/assets/")) return route.abort();
    const file = path === "/pricing/" ? "/pricing/index.html" : path;
    return route.fulfill({ path: fileURLToPath(new URL("../../website/public" + file, import.meta.url)) });
  });
  await page.goto("/pricing/#calculator");
  await page.getByRole("button", { name: "No thanks" }).click();
  const bill = page.locator("[data-bill]");
  const sum = bill.locator("[data-sum]");
  const notion = bill.getByLabel("Seats for Notion Business");
  const linear = bill.getByRole("checkbox", { name: /Linear Basic/ });
  await expect(bill.locator(":checked")).toHaveCount(2);
  await expect(linear).toBeChecked();
  await expect(notion).toBeEnabled();
  await expect(sum).toHaveText("$30");
  await bill.getByText("Power User").click();
  await expect(sum).toHaveText("$55");
  await bill.getByText("Open-Source Team").click();
  await expect(sum).toHaveText("$24");
  await expect(notion).toBeDisabled();
  await bill.getByText("Startup").click();
  await notion.fill("5");
  await bill.getByLabel("Seats for Linear Basic").fill("2");
  await expect(sum).toHaveText("$120");
  await expect(bill.locator("[data-year]")).toHaveText("$1,440 a year");
  await linear.press("Space");
  await expect(sum).toHaveText("$100");
  await expect(bill.locator('[aria-pressed="true"]')).toHaveCount(0);
  await bill.getByRole("checkbox", { name: /Notion Business/ }).uncheck();
  await expect(sum).toHaveText("$0");
  await bill.getByText("Startup").click();
  await expect(sum).toHaveText("$120");
  await notion.fill("");
  await notion.blur();
  await expect(notion).toHaveValue("1");
  await expect(sum).toHaveText("$40");
  await expect.poll(() => bill.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});
