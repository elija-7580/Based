// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "@playwright/test";

for (const theme of ["light", "dark"]) test("Computer folders · scoped AI access · " + theme, async ({ page, browserName }) => {
  test.setTimeout(100_000);
  await page.addInitScript(theme => localStorage.setItem("based.appearance", JSON.stringify({ theme })), theme);
  const roots = [{ id: "1".repeat(24), provider: "icloud", name: "Studio" }, { id: "2".repeat(24), provider: "google", name: "Team" }];
  const url = "https://folder-server.test";
  await page.route(url + "/**", route => new URL(route.request().url()).pathname === "/cloud/v1/roots"
    ? route.fulfill({ json: { roots } }) : route.fulfill({ status: 404 }));
  await page.goto("/#drive");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 45000 });
  await page.waitForFunction(() => !document.documentElement.dataset.studio || "studioPages" in window, null, { timeout: 45000 });
  await page.evaluate(url => {
    (globalThis as unknown as { __basedLocalServerTest: (patch: unknown) => void }).__basedLocalServerTest({ status: "running", url, token: "fixture" });
    location.hash = "drive-cloud-computer";
  }, url);
  const open = page.getByRole("button", { name: "AI access", exact: true });
  const dialog = page.getByRole("dialog", { name: "Folder access" });
  const read = dialog.getByRole("radio", { name: "Read", exact: true });
  const save = dialog.getByRole("button", { name: "Save access" });
  await open.click();
  await expect(dialog.getByRole("radio", { name: "Off" })).toHaveAttribute("aria-checked", "true");
  await read.click();
  await save.click();
  await open.click();
  await expect(read).toHaveAttribute("aria-checked", "true");
  await dialog.getByRole("button", { name: /Personal chat/ }).click();
  await page.getByRole("menuitem", { name: "Main agent" }).click();
  await expect(dialog.getByRole("radio", { name: "Off" })).toHaveAttribute("aria-checked", "true");
  await dialog.getByRole("radio", { name: "Create" }).click();
  for (const [width, height] of [[1280, 820], [900, 600], [1728, 1000], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await expect(save).toBeInViewport();
    const clipped = await dialog.getByRole("radio", { name: "Create" }).evaluate(el =>
      [el, ...el.querySelectorAll("*")].some(node => node.clientWidth > 0 && node.scrollWidth > node.clientWidth + 1));
    expect(clipped).toBe(false);
    expect(await dialog.evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBeTruthy();
    if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium")
      await page.screenshot({ path: `../../docs/design/screens/web-drive-computer-${theme}-${width}.png` });
  }
  await save.click();
  await open.click();
  await dialog.getByRole("button", { name: /iCloud Drive/ }).click();
  await page.getByRole("menuitem", { name: /Google Drive/ }).click();
  await expect(dialog.getByRole("radio", { name: "Off" })).toHaveAttribute("aria-checked", "true");
});
