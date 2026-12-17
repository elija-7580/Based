// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test, type Locator, type Page } from "@playwright/test";
import { installMailFake, type MailFakeControl } from "./mail-fake.js";

async function start(page: Page, area: string, title = "Weekend plan") {
  await page.goto("/#" + area);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  return page.evaluate((title) => (globalThis as unknown as { __based: { client: { command(q: unknown): Promise<string> } } }).__based.client.command({ op: "createPage", title }), title);
}

async function insert(page: Page, field: Locator, touch = false, mod = false) {
  const picker = page.getByRole("dialog", { name: "Mention", exact: true });
  await field.fill("ann@example.org !");
  await field.press("ArrowLeft");
  await page.keyboard.type("@");
  const input = picker.getByRole("searchbox");
  await expect(input).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("ann@example.org @!");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("@");
  await expect(input).toBeFocused();
  await page.keyboard.type("Weekend");
  const hit = picker.getByTestId("object-picker-hit").filter({ hasText: "Weekend" }).first();
  await expect(hit).toBeVisible();
  if (touch) await hit.tap();
  else await input.press(mod ? "ControlOrMeta+Enter" : "Enter");
  await expect(field).toBeFocused();
  await page.keyboard.type("x");
  await expect(field).toHaveValue(/^ann@example.org \[Weekend .*\]\(based:\/\/page\/[^)]+\)x!$/);
}

for (const [width, height] of [[900, 600], [1280, 820], [1728, 1000], [390, 844], [430, 932]] as const) {
  const phone = width < 600;
  test.describe("Mention from mail " + width, () => {
    test.use({ viewport: { width, height }, hasTouch: phone, isMobile: phone });
    for (const theme of ["light", "dark"]) test("preserves the draft and never sends · " + theme, async ({ page }) => {
      await page.addInitScript(t => { try { localStorage.setItem("based.appearance", JSON.stringify({ theme: t })); } catch { /* mail frame */ } }, theme);
      await page.addInitScript(installMailFake, { accounts: 1 });
      const id = await start(page, "mail");
      await expect(page.getByTestId("mail-row").first()).toBeVisible();
      await page.keyboard.press("c");
      const form = page.getByTestId("mail-composer");
      await form.getByLabel("To").pressSequentially("test@example.org");
      await expect(page.getByRole("dialog", { name: "Mention" })).toHaveCount(0);
      await form.getByLabel("Subject").fill("Test");
      const body = form.getByLabel("Message");
      await insert(page, body, phone, true);
      const text = await body.inputValue();
      const link = form.getByRole("link", { name: "Weekend plan" });
      await expect(link).toHaveAttribute("href", "#page-" + id);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      if (phone) await link.tap();
      else { await page.keyboard.press("Tab"); await expect(link).toBeFocused(); await page.keyboard.press("Enter"); }
      await expect(page.getByTestId("block-editor")).toBeVisible();
      await page.goBack();
      await expect(page.getByTestId("mail-row").first()).toBeVisible();
      await page.keyboard.press("c");
      await expect(body).toHaveValue(text);
      expect(await page.evaluate(() => (globalThis as unknown as { __mailFake: MailFakeControl }).__mailFake.sent.length)).toBe(0);
    });
  });
}

test("a linked title in a comment opens the page without asking an agent", async ({ page }) => {
  const id = await start(page, "tasks", "Weekend with @Main agent");
  const tracker = page.getByTestId("tasks-tracker");
  await tracker.getByRole("button", { name: "New", exact: true }).last().click();
  await page.waitForFunction(() => { const el = document.activeElement as HTMLElement; return el && (el.isContentEditable || /^(INPUT|TEXTAREA)$/.test(el.tagName)); });
  await page.keyboard.type("Pack bags");
  await page.keyboard.press("Enter");
  const labels = await tracker.getByRole("columnheader").allInnerTexts();
  await tracker.getByRole("row").filter({ hasText: "Pack bags" }).getByRole("gridcell").nth(labels.findIndex(n => n.trim() === "Name")).hover();
  await tracker.getByRole("button", { name: "Open Pack bags" }).click();
  const activity = page.getByTestId("task-activity");
  const field = activity.getByRole("textbox", { name: /^Comment/ });
  await insert(page, field, false, true);
  await expect(activity.getByTestId("task-comment")).toHaveCount(0);
  await field.press("ControlOrMeta+Enter");
  const link = activity.getByTestId("task-comment").getByRole("link", { name: "Weekend with @Main agent" });
  await expect(link).toHaveAttribute("href", "#page-" + id);
  await expect(activity.getByTestId("task-run")).toHaveCount(0);
  await link.press("Enter");
  await expect(page).toHaveURL(new RegExp("#page-" + id + "$"));
});

test("a submitted chat reference opens its target", async ({ page }) => {
  const id = await start(page, "chat");
  await page.waitForFunction(() => "__basedChat" in globalThis);
  await page.evaluate(() => (globalThis as unknown as { __basedChat: { useScript(steps: unknown[], ms: number): void } }).__basedChat.useScript([{ text: "Done." }], 0));
  const field = page.getByLabel("Ask Based", { exact: true }).first();
  await insert(page, field);
  await page.keyboard.press("Enter");
  const link = page.getByTestId("user-message").getByRole("link", { name: "Weekend plan" });
  await expect(link).toHaveAttribute("href", "#page-" + id);
  await link.click();
  await expect(page).toHaveURL(new RegExp("#page-" + id + "$"));
});
