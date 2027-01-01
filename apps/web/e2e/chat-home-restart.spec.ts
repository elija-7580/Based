// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test, type Page } from "@playwright/test";
import { areaMore } from "./area-more.js";
import { inWorkspace } from "./persistent-workspace.js";

type Hooks = {
  __based: { client: { command(action: unknown): Promise<string>; settled(): Promise<void>; chatList(): Promise<{ id: string }[]> } };
  __basedTasks: { useTalkScript(answer: unknown[], background: unknown[]): void };
};

test("Daily Home keeps its split and main draft across a browser restart", async ({ playwright, browserName, baseURL }) => {
  const ready = async (page: Page) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  };
  const sessions = (page: Page) => page.evaluate(async () =>
    (await (globalThis as unknown as Hooks).__based.client.chatList()).map(chat => chat.id));
  const split = async (page: Page) => {
    await expect(page.locator(".panel[data-pane=left]").getByTestId("home")).toHaveAttribute("data-daily", "");
    await expect(page.locator(".panel[data-pane=right]").getByLabel("Page title")).toHaveValue("Garden notes");
    await expect(page.getByTestId("chat-page")).toHaveCount(0);
    await expect(page.getByTestId("chat-panel")).toHaveCount(0);
    await expect(page.locator("#home-ask")).toHaveValue("Compare the plans");
  };
  let before: string[] = [];
  await inWorkspace(playwright[browserName], baseURL!, async page => {
    await page.addInitScript(() => localStorage.setItem("based.ai", "true"));
    await ready(page);
    await areaMore(page, /Use Daily Home/);
    await page.waitForFunction(() => "__basedTasks" in globalThis);
    await page.evaluate(async () => {
      const { __basedTasks, __based } = globalThis as unknown as Hooks;
      __basedTasks.useTalkScript([{ text: "Plant in April." }], []);
      await __based.client.command({ op: "createPage", title: "Garden notes" });
    });
    await page.locator("#home-ask").fill("When to plant?");
    await page.locator("#home-ask").press("Enter");
    await expect(page.getByTestId("main-conversation")).toContainText("Plant in April.");
    await page.getByRole("textbox", { name: "Message the main agent" }).fill("Compare the plans");
    const choose = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Attach", exact: true }).click();
    await (await choose).setFiles({ name: "garden.txt", mimeType: "text/plain", buffer: Buffer.from("Seed list") });
    await expect(page.getByRole("button", { name: "Preview garden.txt" })).toBeVisible();
    await page.getByRole("treeitem", { name: "Garden notes" }).click({ modifiers: ["Alt"] });
    await page.getByTestId("rail").getByRole("button", { name: "Home", exact: true }).click();
    await split(page);
    await expect(page.getByTestId("home")).toContainText("garden.txt");
    await page.evaluate(() => (globalThis as unknown as Hooks).__based.client.settled());
    before = await sessions(page);
  }, async page => {
    // No hash, session storage or startup script forces the route or draft.
    await ready(page);
    // The test provider is process-local. Reconnect it so Home addresses the main agent again.
    await page.waitForFunction(() => "__basedTasks" in globalThis);
    await page.evaluate(() => (globalThis as unknown as Hooks).__basedTasks.useTalkScript([], []));
    await split(page);
    await page.getByTestId("agent-button").click();
    const chat = page.getByTestId("main-conversation");
    await expect(chat).toContainText("Plant in April.");
    await expect(chat.getByTestId("user-message")).toHaveText(["When to plant?"]);
    await expect(page.getByTestId("chat-panel").getByRole("textbox", { name: "Message the main agent" })).toHaveValue("Compare the plans");
    // Files live only in the open window. A restored caption needs explicit review.
    const panel = page.getByTestId("chat-panel");
    await expect(panel).not.toContainText("garden.txt");
    await expect(panel).toContainText("Review the recipient of this draft.");
    await expect(panel.getByRole("button", { name: "Send", exact: true })).toBeDisabled();
    expect(await sessions(page)).toEqual(before);
  });
});
