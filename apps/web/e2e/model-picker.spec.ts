// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

async function subscriptions(page: Page) {
  await page.addInitScript(() => {
    if (!localStorage.getItem("based.ai")) localStorage.setItem("based.ai", JSON.stringify({
      model: "chatgpt/auto", pinnedPlan: true, permission: "plan",
      providers: { ollama: { baseURL: "http://localhost:11434/v1", models: ["Mock Local"] } },
    }));
  });
  let paid = false;
  await page.context().route("https://home.example/**", async route => {
    const path = new URL(route.request().url()).pathname;
    const json = path.endsWith("/providers") ? {
      providers: ["chatgpt", "claude"].map(id => ({ id, ready: true, summary: "Test" })),
      model: paid ? { ready: true, ref: "openai/Mock", source: "server" } : { ready: true, ref: "claude/auto", source: "plan" },
    } : path.endsWith("/pull") ? { records: [], deletions: [], next: 0, more: false }
      : path.endsWith("/push") ? { newer: [], deleted: [], seq: 0 } : path.endsWith("/accounts") ? { accounts: [] } : { seq: 0, oldestSeq: 0 };
    await route.fulfill({ json, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" } });
  });
  await page.goto("/#prefs-sync");
  await page.getByLabel("Server URL").fill("https://home.example");
  await page.getByLabel("Token", { exact: true }).fill("token-for-test");
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("sync-settings-status")).toContainText(/synced/i);
  await page.goto("/#chat");
  await expect(page.getByTestId("chat-model")).toContainText("ChatGPT · Standard");
  return async () => {
    paid = true;
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  };
}

test("Quick picker keeps the draft, confirmation mode and favorites across model changes", async ({ playwright, browserName, baseURL }, testInfo) => {
  test.setTimeout(60_000);
  // WebKit needs a persistent profile to retain the local vault across reloads.
  const context = await playwright[browserName].launchPersistentContext(testInfo.outputPath("profile"), { baseURL: baseURL!, serviceWorkers: "block" });
  try {
    const page = context.pages()[0] ?? await context.newPage();
    await exercisePicker(page);
  } finally {
    await context.close();
  }
});

async function exercisePicker(page: Page) {
  const paid = await subscriptions(page);
  const picker = page.getByTestId("chat-model");
  const trigger = picker.getByRole("button", { name: /^Model:/ });
  const input = page.locator(".composer-field textarea").last();
  const search = picker.getByRole("combobox");
  await input.fill("A draft");
  await input.press("ControlOrMeta+Shift+m");
  await expect(search).toBeFocused();
  await picker.getByRole("button", { name: "Pin Claude", exact: true }).click();
  await picker.getByRole("option", { name: /^Claude/ }).click();
  await expect(trigger).toContainText("Claude · Subscription");
  await trigger.click();
  await search.fill("balanced");
  await expect(picker.getByRole("option", { name: /ChatGPT · Standard/ })).toBeVisible();
  await search.fill("deep");
  await expect(picker.getByRole("option", { name: /ChatGPT · High/ })).toBeVisible();
  await search.fill("high");
  await search.press("Alt+Enter");
  await search.press("Enter");
  await expect(trigger).toBeFocused();
  await expect(trigger).toContainText("ChatGPT · High · Subscription");
  // Schmal bleibt der Name in einer Zeile und wird hinten gekürzt; vorher brach er mitten im Wort um (22.12.2026).
  const wide = page.viewportSize()!;
  await page.setViewportSize({ width: 380, height: wide.height });
  await expect.poll(() => trigger.locator("span").evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)))).toBe(1);
  await page.setViewportSize(wide);
  await expect(input).toHaveValue("A draft");
  await expect(page.locator(".composer-bar")).toContainText("Plan first");
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 20_000 });
  await expect(trigger).toContainText("ChatGPT · High", { timeout: 15_000 });
  await trigger.click();
  await expect(picker.getByRole("option").first()).toContainText("Claude");
  await expect(picker.getByRole("option").nth(1)).toHaveAttribute("aria-selected", "true");
  await search.fill("missing");
  await expect(picker.getByText("No matches")).toBeVisible();
  await search.press("Escape");
  await expect(trigger).toBeFocused();
  await trigger.click();
  await picker.getByRole("option", { name: /^Mock Local/ }).click();
  await expect(trigger).toContainText("Mock Local · Local");
  await trigger.click();
  await picker.getByRole("option", { name: /Server default/ }).click();
  await expect(trigger).toContainText("Claude · Subscription · Default");
  await paid();
  await page.getByRole("button", { name: "Review model" }).click();
  await picker.getByRole("option", { name: /Server default/ }).click();
  await page.getByRole("button", { name: "Use this option" }).click();
  await expect(page.getByRole("button", { name: "Review model" })).toHaveCount(0);
  await expect(trigger).toContainText("Mock · OpenAI API · Default");
}

test("Agent model is a dialog draft and leaves the chat unchanged", async ({ page }) => {
  await subscriptions(page);
  await page.goto("/#team");
  await page.getByRole("button", { name: "New agent" }).click();
  const picker = page.getByTestId("team-agent-model");
  await picker.getByRole("button", { name: /^Model:/ }).click();
  await picker.getByRole("option", { name: /^Claude/ }).click();
  await expect(picker).toContainText("Claude · Subscription");
  await page.keyboard.press("Escape");
  await page.goto("/#chat");
  await expect(page.getByTestId("chat-model")).toContainText("ChatGPT · Standard");
});
