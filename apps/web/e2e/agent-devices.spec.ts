// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

async function checkLayout(page: Page, name: string) {
  const picker = page.getByTestId("agent-device").last();
  for (const [width, height] of [[1280, 820], [900, 600], [1728, 1000], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await picker.scrollIntoViewIfNeeded();
    await expect(picker).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    if (process.env.BASED_SCREENSHOTS === "1") {
      await page.screenshot({ path: `test-results/screens/web-device-${name}-${width}.png` });
    }
  }
  await page.setViewportSize({ width: 1280, height: 820 });
}

for (const theme of ["light", "dark"]) {
  test("Pin a task and a routine, keep an offline device, then clear the pin · " + theme, async ({ page, baseURL }) => {
    test.setTimeout(90_000);
    const child = fork("test/device-browser.ts", [baseURL!], {
      cwd: fileURLToPath(new URL("../../server", import.meta.url)), execArgv: ["--import", "tsx"],
    });
    try {
      const url = await new Promise<string>((resolve, reject) => {
        child.once("message", resolve);
        child.once("error", reject);
        child.once("exit", () => reject(new Error("Device fixture stopped")));
      });
      await page.addInitScript(t => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
      await page.goto("/#team");
      await expect(page.getByTestId("team-agents")).toBeVisible();
      await expect(page.getByTestId("agent-device")).toHaveCount(0);
      await page.getByRole("button", { name: "Settings", exact: true }).click();
      await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Sync & server" }).click();
      await page.getByLabel("Server URL").fill(url);
      await page.getByLabel("Token").fill("test-token-0123456789");
      await page.getByRole("button", { name: "Connect", exact: true }).click();
      await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
      await page.keyboard.press("Escape");
      await page.goto("/#team");
      await page.getByRole("button", { name: /^Assign task/ }).first().click();
      const picker = page.getByTestId("agent-device");
      const choose = async (name: string) => {
        await picker.getByRole("button").click();
        await page.getByRole("menuitem", { name: new RegExp(name) }).click();
        await expect(picker).toContainText(name);
      };
      await choose("office-pc");
      await checkLayout(page, "assignment-" + theme);
      const task = page.getByTestId("team-assignment").getByRole("textbox", { name: /^Task/ });
      await task.fill("Prepare on the office PC");
      await task.press("Enter");
      await expect(page.getByTestId("team-assigned-row")).toContainText("office-pc");
      await page.getByTestId("team-tab-routines").click();
      await page.getByRole("button", { name: "New routine" }).click();
      const dialog = page.getByTestId("team-routine-form");
      await dialog.getByRole("textbox", { name: /^Name/ }).fill("Local briefing");
      await dialog.getByLabel("What to do").fill("Summarise yesterday’s tasks");
      await choose("macbook");
      await checkLayout(page, "routine-" + theme);
      await dialog.getByRole("button", { name: "Create routine" }).click();
      const edit = page.getByRole("button", { name: "Edit Local briefing" });
      await edit.hover({ force: true });
      await edit.click();
      await expect(picker).toContainText("macbook");
      await choose("Automatic");
      await dialog.getByRole("button", { name: /^Save/ }).click();
      await edit.hover({ force: true });
      await edit.click();
      await expect(picker).toContainText("Automatic");
    } finally { child.kill(); }
  });
}
