// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

// Logos der KI-Anbieter neben jedem Modell (Elijá, 26.12.2026): Modellwahl, Läufe, Runtimes, Analytics, Verbindungen.
// Fotos (BASED_SCREENSHOTS=1): docs/design/screens/web-ai-logos-<ort>-<theme>-<breite>.png.

async function shots(page: Page, name: string, theme: string, browserName: string) {
  if (process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium") return;
  for (const size of [{ width: 900, height: 600 }, { width: 1728, height: 1000 }, { width: 1280, height: 820 }]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `../../docs/design/screens/web-ai-logos-${name}-${theme}-${size.width}.png` });
  }
}

for (const theme of ["light", "dark"] as const) {
  test(`Logo des Anbieters neben jedem Modell (${theme})`, async ({ page, browserName }) => {
    await page.addInitScript((t) => {
      localStorage.setItem("based.appearance", JSON.stringify({ theme: t }));
      if (!localStorage.getItem("based.ai")) localStorage.setItem("based.ai", JSON.stringify({
        model: "compatible/gpt-5-mini",
        providers: { ollama: { baseURL: "http://localhost:11434/v1", models: ["llama3.2"] }, compatible: { baseURL: "http://localhost:1234/v1", models: ["gpt-5-mini", "claude-haiku-5-5", "google/gemini-flash", "house-model"] } },
      }));
    }, theme);
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.goto("/#chat");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    const picker = page.getByTestId("chat-model"), trigger = picker.getByRole("button", { name: /^Model:/ });
    await expect(trigger.locator('[data-logo="openai"]')).toBeVisible();
    await trigger.click();
    for (const [name, logo] of [["gpt-5-mini", "openai"], ["claude-haiku-5-5", "claude"], ["google/gemini-flash", "gemini"], ["llama3.2", "ollama"]] as const)
      await expect(picker.getByRole("option", { name: new RegExp("^" + name) }).locator(`[data-logo="${logo}"]`)).toBeVisible();
    // Unbekanntes behält das allgemeine Symbol.
    const own = picker.getByRole("option", { name: /^house-model/ });
    await expect(own.locator("[data-logo]")).toHaveCount(0);
    await expect(own.locator("svg[data-icon]")).toBeVisible();
    await shots(page, "picker", theme, browserName);
    await page.keyboard.press("Escape");

    await page.goto("/#team");
    await page.waitForFunction(() => "__basedTasks" in globalThis);
    const ids = await page.evaluate(async () => {
      type Client = { agents: (a: unknown) => Promise<{ id: string }> };
      const c = (globalThis as unknown as { __basedTasks: { runtime: { client: Client } } }).__basedTasks.runtime.client;
      const out: string[] = [];
      for (const [model, title] of [["claude/opus", "Summarize the week"], ["chatgpt/auto", "Sort the inbox"], ["openrouter/google/gemini-pro", "Compare three offers"], ["ollama/llama3.2", "Tag new ideas"]])
        out.push((await c.agents({ op: "createRun", data: { kind: "subagent", status: "done", agentID: "00000000-0000-4000-8000-0000000a6e17", title, instructions: title, result: "Done.", model } })).id);
      return out;
    });
    await page.goto(`/#agentlog-${ids[0]}`);
    await expect(page.locator('.detail-tags [data-logo="claude"]')).toBeVisible();
    await shots(page, "run", theme, browserName);

    await page.goto("/#team-analytics");
    const models = page.getByTestId("team-by-model");
    for (const logo of ["claude", "openai", "gemini", "ollama"]) await expect(models.locator(`[data-logo="${logo}"]`)).toHaveCount(1);
    // Logo und Name stehen in einer Zeile.
    for (const row of await models.locator(".model-name").all()) expect((await row.boundingBox())!.height).toBeLessThan(28);
    await models.scrollIntoViewIfNeeded();
    await shots(page, "analytics", theme, browserName);

    await page.goto("/#team-runtimes");
    await expect(page.getByRole("listitem", { name: "ChatGPT" }).locator('[data-logo="openai"]')).toBeVisible();
    await expect(page.getByRole("listitem", { name: "Claude plan" }).locator('[data-logo="claude"]')).toBeVisible();
    await shots(page, "runtimes", theme, browserName);

    await page.goto("/#prefs-agents");
    for (const [name, logo] of [["ChatGPT", "openai"], ["Claude subscription", "claude"], ["OpenRouter", "openrouter"], ["Ollama", "ollama"]] as const)
      await expect(page.getByRole("group", { name: "Quick setup" }).getByRole("button", { name }).locator(`[data-logo="${logo}"]`)).toBeVisible();
    await shots(page, "settings", theme, browserName);
    await page.goto("/#prefs-connections");
    await expect(page.locator('.conn-card [data-logo="openai"]').first()).toBeVisible();
    await page.locator('.conn-card [data-logo="openai"]').first().scrollIntoViewIfNeeded();
    await shots(page, "connections", theme, browserName);
  });
}
