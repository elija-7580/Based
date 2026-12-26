// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "@playwright/test";
import { reviewShots } from "./reviewShots.js";

for (const theme of ["light", "dark"]) test(`Chat search across transcripts and Quick Find (${theme})`, async ({ page }) => {
  await page.addInitScript(t => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
  await page.goto("/#chat");
  await page.waitForFunction(() => "__basedChat" in globalThis);
  await page.evaluate(() => {
    const chat = (globalThis as unknown as { __basedChat: { useScript(s: unknown): void; controller: { send(t: string): void } } }).__basedChat;
    chat.useScript([{ text: "Earlier answer Übung@📝" }]);
    chat.controller.send("First question");
  });
  await expect(page.getByTestId("answer-text").first()).toContainText("Übung");
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  await page.getByTestId("chat-side").getByRole("button", { name: "Search chats", exact: true }).click();
  const field = page.getByRole("searchbox", { name: "Search chats", exact: true });
  await field.fill("Übung@📝");
  await expect(page.locator(".chat-side mark").first()).toBeVisible();
  await expect(page.locator(".chat-side [data-object]").first()).toHaveAttribute("data-object", /^based:\/\/chat\//);
  await field.press("Enter");
  await expect(page.getByTestId("assistant-message")).toBeFocused();
  await reviewShots(page, "chat-search", theme);
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.insertText("Übung@📝");
  const hit = page.getByTestId("qf-object").filter({ hasText: "Übung" });
  await hit.click();
  await expect(page.getByTestId("assistant-message")).toBeFocused();
});
