// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test, type Page } from "@playwright/test";
import { inWorkspace } from "./persistent-workspace.js";
import { ready } from "./replay/fixture.js";

test("Team guide keeps explicit progress when hiding and restoring a sidebar area", async ({ playwright, browserName, baseURL }) => {
  test.setTimeout(60_000);
  await inWorkspace(playwright[browserName], baseURL!, checkGuide);
});

async function checkGuide(page: Page) {
  await page.context().route("https://basednotes.app/**", route => route.abort());
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.addInitScript(() => {
    Object.assign(globalThis, { __basedWelcome: true, __basedFirstDays: true });
    localStorage.setItem("based.ai.enabled", "true");
  });
  await page.addLocatorHandler(page.getByTestId("workspace-start"), async () => {
    await page.getByRole("button", { name: "Start on this device" }).click();
  });
  await ready(page);
  await page.getByTestId("welcome").getByRole("button", { name: "Skip" }).click();
  await page.getByRole("button", { name: /^Start empty/ }).click();
  const guide = page.getByTestId("first-days");
  const choose = async (label: string) => {
    await guide.getByRole("button", { name: /^Guide/ }).click();
    await page.getByRole("menuitem", { name: new RegExp("^" + label) }).click();
  };
  await choose("Team");
  const members = guide.getByRole("checkbox", { name: "Completed: Invite members and choose roles" });
  const sidebar = guide.getByRole("checkbox", { name: "Completed: Show or hide areas" });
  await members.click();
  await expect(members).toBeChecked();
  const mail = page.getByTestId("settings-section-areas").getByRole("switch", { name: /^Mail/ });
  const railMail = page.getByTestId("rail").getByRole("button", { name: /^Mail/ });
  for (const visible of [false, true]) {
    await guide.getByText("Show or hide areas", { exact: true }).click();
    await expect(mail).toBeChecked({ checked: !visible });
    await mail.click();
    await expect(mail).toBeChecked({ checked: visible });
    await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Back", exact: true }).click();
    await page.reload();
    await expect(members).toBeChecked();
    await expect(sidebar).not.toBeChecked();
    await expect(railMail).toHaveCount(visible ? 1 : 0);
  }
  await choose("Personal");
  await expect(members).toHaveCount(0);
  await choose("Team");
  await expect(members).toBeChecked();
  await members.click();
  await expect(members).not.toBeChecked();
}
