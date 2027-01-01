// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { areaMore } from "./area-more.js";
import { expect, test, type Page } from "@playwright/test";

async function capture(page: Page, screen: string, theme: string) {
  if (process.env.BASED_SCREENSHOTS !== "1") return;
  for (const [width, height] of [[900, 600], [1728, 1000], [390, 844], [1280, 820]] as const) {
    await page.setViewportSize({ width, height });
    await page.mouse.move(0, 0);
    await page.waitForTimeout(350);
    await page.screenshot({ path: `test-results/screens/web-crm-native-${screen}-${theme}-${width}.png` });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
}

for (const theme of ["light", "dark"]) {
  test(`Companies: create, star, edit as database and embed (${theme})`, async ({ page }) => {
    await page.addInitScript(theme => localStorage.setItem("based.appearance", JSON.stringify({ theme })), theme);
    await page.goto("/#customers-companies");
    const screen = page.getByTestId("customers-screen");
    await expect(screen).toHaveAttribute("data-loaded", "");
    // Ohne Firmen steht der Knopf in der leeren Liste statt im Kopf.
    await page.getByTestId("customers-empty").getByRole("button", { name: /^New company/ }).click();
    const form = page.getByTestId("customers-new-company");
    await form.getByLabel("Domain").fill("https://www.acme.com/pricing");
    await expect(form.getByLabel("Company name")).toHaveAttribute("placeholder", "Acme");
    await capture(page, "create", theme);
    await form.getByRole("button", { name: "Create company" }).click();
    await expect(page.getByTestId("customer-name")).toHaveText("Acme");
    await page.goto("/#customers-companies");
    await areaMore(page, /^Add to Favorites/);
    await areaMore(page);
    await expect(page.getByRole("menuitem", { name: "Remove from Favorites" })).toBeVisible();
    await page.getByRole("menuitem", { name: /^Open as database/ }).click();
    await expect(page).toHaveURL(/#page-/);
    await expect(page.getByText("Acme", { exact: true }).first()).toBeVisible();
    await page.getByLabel("Page title", { exact: true }).fill("Partners");
    await page.getByLabel("Page title", { exact: true }).press("Enter");
    await capture(page, "database", theme);
    await page.evaluate(() => {
      type Client = { command: (q: unknown) => Promise<unknown> };
      return (globalThis as unknown as { __based: { client: Client } }).__based.client.command({ op: "createPage", title: "Daily notes" });
    });
    await page.goto("/#customers-companies");
    await expect(page.getByTestId("customers-nav-companies")).toHaveText("Partners");
    await areaMore(page, /^Remove from Favorites/);
    await areaMore(page, /^Embed in page/);
    await page.getByTestId("page-picker").getByText("Daily notes").click();
    await expect(page).toHaveURL(/#page-/);
    await expect(page.getByText("Acme", { exact: true }).first()).toBeVisible();
    await capture(page, "embedded", theme);
  });
}
