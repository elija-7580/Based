// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Locator, type Page, type PlaywrightTestArgs, type PlaywrightTestOptions, type PlaywrightWorkerArgs, type PlaywrightWorkerOptions } from "@playwright/test";
import { expectComposerRows } from "./composer-rows.js";

const PLAN_MODELS = {
  codex: { agent: "codex", current: "gpt-a", at: 1, models: [
    { id: "gpt-a", name: "GPT A", description: "Best for most tasks", effort: "medium", efforts: ["low", "medium", "high", "xhigh"].map(id => ({ id, name: id === "xhigh" ? "Extra high" : id[0]!.toUpperCase() + id.slice(1) })) },
    { id: "gpt-a-mini", name: "GPT A mini", description: "Fast and light", effort: "low", efforts: [{ id: "low", name: "Low" }, { id: "medium", name: "Medium" }] },
  ] },
  claude: { agent: "claude", current: "default", at: 1, models: [
    { id: "default", name: "Default (recommended)" },
    { id: "opus", name: "Opus", effort: "high", efforts: [{ id: "medium", name: "Medium" }, { id: "high", name: "High" }] },
  ] },
};

async function subscriptions(page: Page, planModels = false) {
  await page.addInitScript(() => {
    if (!localStorage.getItem("based.ai")) localStorage.setItem("based.ai", JSON.stringify({
      model: "chatgpt/auto", pinnedPlan: true, permission: "plan",
      providers: { ollama: { baseURL: "http://localhost:11434/v1", models: ["Mock Local"] } },
    }));
  });
  let paid = false;
  await page.context().route("https://home.example/**", async route => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    // Ohne `planModels` antwortet der Server wie eine ältere Version: keine Modellliste, die drei Stufen bleiben.
    if (path.endsWith("/coding/models") && !planModels) return route.fulfill({ status: 404, json: { error: "not found" }, headers: { "Access-Control-Allow-Origin": "*" } });
    const json = path.endsWith("/coding/models") ? PLAN_MODELS[url.searchParams.get("agent") as "codex" | "claude"] : path.endsWith("/providers") ? {
      providers: ["chatgpt", "claude"].map(id => ({ id, ready: true, summary: "Test", subscription: true })),
      model: paid ? { ready: true, ref: "openai/gpt-4.1", source: "server" } : { ready: true, ref: "claude/auto", source: "plan" },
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
  await expect(page.getByTestId("chat-model")).toContainText(planModels ? "ChatGPT · Subscription" : "ChatGPT · Standard");
  return async () => {
    paid = true;
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  };
}

// WebKit needs a persistent profile to retain the local vault across reloads.
async function withProfile({ playwright, browserName, baseURL }: Pick<PlaywrightTestArgs & PlaywrightTestOptions & PlaywrightWorkerArgs & PlaywrightWorkerOptions, "playwright" | "browserName" | "baseURL">, dir: string, run: (page: Page) => Promise<void>) {
  const context = await playwright[browserName].launchPersistentContext(dir, { baseURL: baseURL!, serviceWorkers: "block" });
  try {
    await run(context.pages()[0] ?? await context.newPage());
  } finally {
    await context.close();
  }
}

test("Quick picker keeps the draft, confirmation mode and favorites across model changes", async ({ playwright, browserName, baseURL }, testInfo) => {
  test.setTimeout(60_000);
  await withProfile({ playwright, browserName, baseURL }, testInfo.outputPath("profile"), exercisePicker);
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
  const preview = picker.getByRole("status").filter({ hasText: "Images:" });
  await search.fill("Mock Local");
  await expect(preview).toContainText("Images: unknown · Tools: unknown");
  await expect(preview).toContainText("Local");
  await search.fill("balanced");
  await expect(preview).toContainText("Subscription");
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
  await expect.poll(() => trigger.locator("span").first().evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)))).toBe(1);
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
  await expect(trigger).toContainText("Claude · Subscription · Server default");
  await paid();
  await page.getByRole("button", { name: "Review model" }).click();
  await search.fill("gpt-4.1");
  await expect(preview).toContainText("Images: yes · Tools: yes");
  await expect(preview).toContainText("2 USD input, 8 USD output, 0.5 USD cached input");
  await expect(preview).toContainText("OpenAI GPT-4.1 API model page");
  await picker.getByRole("option", { name: /Server default/ }).click();
  await page.getByRole("button", { name: "Use this option" }).click();
  await expect(page.getByRole("button", { name: "Review model" })).toHaveCount(0);
  await expect(trigger).toContainText("gpt-4.1 · OpenAI API · Server default");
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

test("Manage models opens the chat settings from the picker", async ({ page }) => {
  await subscriptions(page);
  const picker = page.getByTestId("chat-model");
  await picker.getByRole("button", { name: /^Model:/ }).click();
  await picker.getByRole("button", { name: "Manage models…" }).click();
  await expect(page.locator(".chat-title")).toHaveText("Chat settings");
  await expect(picker.getByRole("dialog")).toHaveCount(0);
});

test("Subscription models come from the CLI; model and thinking level are separate choices", async ({ playwright, browserName, baseURL }, testInfo) => {
  test.setTimeout(60_000);
  const context = await playwright[browserName].launchPersistentContext(testInfo.outputPath("profile"), { baseURL: baseURL!, serviceWorkers: "block" });
  try {
    const page = context.pages()[0] ?? await context.newPage();
    await subscriptions(page, true);
    const picker = page.getByTestId("chat-model");
    const trigger = picker.getByRole("button", { name: /^Model:/ });
    const thinking = page.getByTestId("chat-model-thinking");
    await expect(thinking).toContainText("Thinking: Medium");
    await trigger.click();
    await expect(picker.getByRole("option", { name: /ChatGPT · Default/ })).toContainText("Picked by Codex · now GPT A");
    await expect(picker.getByRole("option", { name: /Claude · Opus/ })).toBeVisible();
    // Der Name einer Zeile bleibt ganz lesbar; gekürzt wird die Beschreibung dahinter (24.12.2026).
    for (const row of await picker.getByRole("option").filter({ hasText: /^(ChatGPT|Claude) · / }).all())
      expect(await row.locator("span").first().evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    await expect(picker.getByRole("option", { name: /^Claude · Default/ })).toHaveCount(1);
    await picker.getByRole("combobox").fill("mini");
    await picker.getByRole("option", { name: /ChatGPT · GPT A mini/ }).click();
    await expect(trigger).toContainText("ChatGPT · GPT A mini · Subscription");
    await expect(thinking).toContainText("Thinking: Low");
    await thinking.getByRole("button").click();
    await expect(page.getByRole("menuitem")).toHaveText([/Default/, /Low/, /Medium/]);
    await page.getByRole("menuitem", { name: "Medium" }).click();
    await expect(thinking).toContainText("Thinking: Medium");
    await expect(thinking).toHaveAttribute("data-active", "");
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("based.ai.models")!).model)).toBe("chatgpt/gpt-a-mini@medium");
    // Anderes Modell: die Stufe bleibt, weil es sie kennt.
    await trigger.click();
    await picker.getByRole("option", { name: /ChatGPT · GPT A\b(?! mini)/ }).click();
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("based.ai.models")!).model)).toBe("chatgpt/gpt-a@medium");
    // Auch mit Modell, Stufe und Rechten bleibt es neben der Chatliste eine Zeile.
    await page.setViewportSize({ width: 1280, height: 820 });
    await expectComposerRows(page.locator(".composer-field").last());
    // Schmal bleibt alles in der Leiste: die Denkstufe ganz lesbar, der Modellname gekürzt, nichts ragt hinaus.
    const wide = page.viewportSize()!;
    await page.setViewportSize({ width: 900, height: 600 });
    const bar = page.locator(".composer-bar").last();
    await expect.poll(() => bar.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    expect(await thinking.getByRole("button").evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    // Der kurze Name steht ganz da und die Stufe, die jemand gewählt hat, als Wort; gekürzt wird nichts.
    const shown = (part: Locator) => part.getByRole("button").first().evaluate((button) => {
      const text = [...button.querySelectorAll<HTMLElement>(".based-picker-short")].find((el) => el.getClientRects().length);
      return { text: text?.textContent, cut: !!text && [text, button, ...button.querySelectorAll<HTMLElement>("span")].some((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow !== "visible") };
    });
    await expect.poll(() => shown(picker)).toEqual({ text: "GPT A", cut: false });
    await expect.poll(() => shown(thinking)).toEqual({ text: "Medium", cut: false });
    // Neben einer offenen Vorschau bliebe vom Modell sonst nur „Claud…“ (26.12.2026).
    await page.setViewportSize({ width: 1512, height: 900 });
    await page.locator(".chat-main").evaluate(el => { const pane = document.createElement("aside"); pane.className = "artifact-panel"; el.after(pane); });
    await expect.poll(() => trigger.locator("span").first().evaluate(el => el.scrollWidth - el.clientWidth), "Name des Modells ganz lesbar").toBeLessThanOrEqual(0);
    expect((await page.locator(".chat-main").boundingBox())!.width).toBeLessThan(544);
    await page.locator("aside.artifact-panel").evaluate(el => el.remove());
    // Im Seitenpanel ist die Leiste zu schmal für alles: Modell und Denkstufe stehen darüber, beide lesbar.
    await page.goto("/#home");
    await page.keyboard.press("ControlOrMeta+j");
    const panel = page.getByTestId("chat-panel");
    await expect(panel.getByTestId("chat-model-thinking")).toBeVisible();
    for (const size of [{ width: 900, height: 600 }, wide]) {
      await page.setViewportSize(size);
      await expect.poll(() => panel.getByRole("button", { name: /^Model:/ }).locator("span").first().evaluate(el => el.scrollWidth - el.clientWidth), "Name des Modells ganz lesbar").toBeLessThanOrEqual(0);
      expect(await panel.locator(".composer-bar").evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      await expect(panel.getByRole("button", { name: /^Permission: / })).toBeInViewport({ ratio: 1 });
    }
    await page.goto("/#chat");
    await page.reload();
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 20_000 });
    await expect(trigger).toContainText("ChatGPT · GPT A · Subscription", { timeout: 15_000 });
    await expect(thinking).toContainText("Thinking: Medium");
    // Im Agenten-Dialog dieselbe Wahl als Entwurf.
    await page.goto("/#team");
    await page.getByRole("button", { name: "New agent" }).click();
    const agent = page.getByTestId("team-agent-model");
    await agent.getByRole("button", { name: /^Model:/ }).click();
    await agent.getByRole("option", { name: /Claude · Opus/ }).click();
    const level = page.getByTestId("team-agent-model-thinking");
    await expect(level).toContainText("Thinking: High");
    await level.getByRole("button").click();
    await page.getByRole("menuitem", { name: "Medium" }).click();
    await expect(level).toContainText("Thinking: Medium");
  } finally {
    await context.close();
  }
});

test("Models are grouped by provider; a connected provider lists all its models, others lead to setup", async ({ page }) => {
  await page.context().route("http://localhost:11434/**", route => route.fulfill({ json: { data: [{ id: "Mock Local" }, { id: "llama-extra" }] }, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" } }));
  await subscriptions(page, true);
  const picker = page.getByTestId("chat-model");
  const trigger = picker.getByRole("button", { name: /^Model:/ });
  await trigger.click();
  // Jeder Abschnitt ist ein Anbieter, in fester Reihenfolge; was noch keinen Zugang hat, steht am Ende.
  await expect(picker.getByRole("option", { name: /^llama-extra/ })).toBeVisible();
  expect((await picker.locator(".based-quick-group").allTextContents()).map(t => t.split(" · ")[0])).toEqual(["ChatGPT subscription", "Claude subscription", "Ollama", "Not connected"]);
  await expect(picker.getByRole("option", { name: /, Not connected$/ })).toHaveText([/Anthropic.*Add an API key…/, /OpenAI.*Add an API key…/, /Google Gemini.*Add an API key…/, /Mistral.*Add an API key…/, /DeepSeek.*Add an API key…/, /OpenRouter.*Add an API key…/, /OpenAI-compatible server.*Add your own server…/]);
  await picker.getByRole("combobox").fill("ollama");
  await expect(picker.getByRole("option")).toHaveText([/Mock Local/, /llama-extra/]);
  // Wählen trägt das Modell ein, es bleibt nach dem Neuladen gewählt.
  await picker.getByRole("option", { name: /^llama-extra/ }).click();
  await expect(trigger).toContainText("llama-extra · Local");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("based.ai.models")!).providers.ollama.models)).toEqual(["Mock Local", "llama-extra"]);
  // Ein Anbieter ohne Zugang führt zu den Einstellungen.
  await trigger.click();
  await picker.getByRole("option", { name: /^Anthropic, Add an API key/ }).click();
  await expect(page.locator(".chat-title")).toHaveText("Chat settings");
});

test("Named subscription keeps the model readable across reload and explicit return to the original account", async ({ playwright, browserName, baseURL }, testInfo) => {
  test.setTimeout(60_000);
  await withProfile({ playwright, browserName, baseURL }, testInfo.outputPath("profile"), exerciseAccounts);
});

async function exerciseAccounts(page: Page) {
  const account = "11111111-2222-4333-8444-555555555555";
  await page.route("https://home.example/coding/accounts", route => route.fulfill({ json: { accounts: [
    { id: "codex", name: "Personal", provider: "codex", original: true },
    { id: account, name: "Work", provider: "codex" },
  ] } }));
  await page.route("https://home.example/coding/accounts/*/models", route => route.fulfill({ json: PLAN_MODELS.codex }));
  await subscriptions(page, true);
  const control = page.getByRole("button", { name: "Account: Personal" });
  await control.click();
  await page.getByRole("menuitem", { name: "Work", exact: true }).click();
  const work = page.getByRole("button", { name: "Account: Work" });
  await expect(work).toBeVisible();
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem("based.ai.models")!));
  expect(await saved()).toMatchObject({ model: "chatgpt/auto", account });
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 20_000 });
  await expect(work).toBeVisible();
  await work.click();
  await page.getByRole("menuitem", { name: "Personal", exact: true }).click();
  await expect(control).toBeVisible();
  expect((await saved()).account).toBeUndefined();
  expect((await saved()).model).toBe("chatgpt/auto");
}

for (const theme of ["light", "dark"]) test("One task can use a different account without changing chat · " + theme, async ({ page, browserName }) => {
  const account = "11111111-2222-4333-8444-555555555555";
  await page.addInitScript(t => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
  await page.route("https://home.example/coding/accounts", route => route.fulfill({ json: { accounts: [
    { id: "codex", name: "Personal", provider: "codex", original: true },
    { id: account, name: "Work", provider: "codex" },
  ] } }));
  await page.route("https://home.example/coding/accounts/*/models", route => route.fulfill({ json: PLAN_MODELS.codex }));
  await subscriptions(page, true);
  await page.goto("/#team");
  await page.getByTestId("team-agents").getByRole("button", { name: /^Main agent/ }).click();
  await page.locator(".area-topbar").getByRole("button", { name: /^Assign task/ }).click();
  const form = page.getByTestId("team-assignment");
  await form.getByRole("textbox", { name: /^Task/ }).fill("Check the greenhouse notes");
  const picker = form.getByTestId("assignment-model");
  await picker.getByRole("button", { name: /^Task model:/ }).click();
  await picker.getByRole("option", { name: /^ChatGPT · GPT A\b/ }).first().click();
  await form.getByRole("button", { name: "Account: Personal" }).click();
  await page.getByRole("menuitem", { name: "Work", exact: true }).click();
  await expect(form.getByRole("button", { name: "Account: Work" })).toBeVisible();
  for (const [width, height] of [[900, 600], [1280, 820], [1728, 1000]] as const) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => form.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await expect(form.getByRole("textbox", { name: /^Task/ })).toHaveValue("Check the greenhouse notes");
    if (browserName === "chromium" && process.env.BASED_SCREENSHOTS === "1") {
      await page.waitForTimeout(300);
      await page.screenshot({ path: "test-results/screens/task-account-" + theme + "-" + width + ".png" });
    }
  }
  await page.evaluate(() => (globalThis as unknown as { __basedTasks: { useAgentScript: (s: unknown[], ms: number) => void } }).__basedTasks.useAgentScript([{ text: "Checked." }], 100));
  await form.getByRole("button", { name: /^Assign task/ }).click();
  await expect.poll(() => page.evaluate(async () => {
    const client = (globalThis as unknown as { __based: { client: { agents(action: unknown): Promise<{ data: { account?: string } }[]> } } }).__based.client;
    return (await client.agents({ op: "runs" }))[0]?.data.account;
  })).toBe(account);
  await page.goto("/#chat");
  await expect(page.getByRole("button", { name: "Account: Personal" })).toBeVisible();
  await expect(page.getByTestId("chat-model")).toContainText("ChatGPT · Subscription");
});
