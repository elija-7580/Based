// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test as base, type Page } from "@playwright/test";

// Der Hauptagent meldet sich von selbst (28.12.2026): Er sieht alle paar Stunden nach und schreibt nur, wenn etwas
// jemanden braucht. Fotos: BASED_SCREENSHOTS=1.
const test = base.extend({
  page: async ({ playwright, browserName, baseURL }, use) => {
    const context = await playwright[browserName].launchPersistentContext("", { baseURL: baseURL! });
    try {
      await context.addInitScript(() => localStorage.setItem("based.ai", "true"));
      await use(context.pages()[0] ?? await context.newPage());
    } finally {
      await context.close();
    }
  },
});
const hook = (page: Page, fn: string, ...args: unknown[]) =>
  page.evaluate(([f, a]) => ((globalThis as unknown as { __basedTasks: Record<string, (...x: unknown[]) => unknown> }).__basedTasks[f as string]!)(...(a as unknown[])), [fn, args] as const);
const agents = <T>(page: Page, a: unknown) => page.evaluate((x) => (globalThis as unknown as { __basedTasks: { runtime: { client: { agents(a: unknown): Promise<unknown> } } } }).__basedTasks.runtime.client.agents(x), a) as Promise<T>;
const shot = async (page: Page, name: string, browserName: string) => {
  if (process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium") return;
  for (const [width, height] of [[900, 600], [1728, 1000], [1280, 820]] as const) {
    await page.setViewportSize({ width, height });
    await page.screenshot({ path: `test-results/screens/web-check-in-${name}-${width}.png` });
  }
};
async function open(page: Page, hash: string, theme: string) {
  await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#" + hash);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.waitForFunction(() => "__basedTasks" in globalThis);
}

for (const theme of ["light", "dark"]) {
  test(`Einschalten im Gespräch: Was er findet, steht dort, und der Reiter sagt es (${theme})`, async ({ page, browserName }) => {
    await open(page, "home", theme);
    // Ohne Modell gibt es das Angebot nicht.
    await hook(page, "useRules");
    await page.getByTestId("agent-button").click();
    const offer = page.getByTestId("check-in-offer");
    await expect(offer).toBeVisible();
    await shot(page, `offer-${theme}`, browserName);
    await hook(page, "useRunScript", [{ text: "The offer for the summer party needs an answer by noon. Shall I draft one?" }], 0);
    await offer.getByRole("button", { name: "Turn on" }).click();
    await expect(offer).toHaveCount(0);
    // Rund um die Uhr, damit der Test nicht von der Uhrzeit abhängt.
    await agents(page, { op: "setCheckIn", patch: { from: 0, to: 0 } });
    await page.keyboard.press("ControlOrMeta+j");
    await expect(page.getByTestId("chat-dock")).toHaveCount(0);
    await hook(page, "flushRoutines", 0);
    await expect.poll(async () => (await agents<{ data: { role?: string; status: string } }[]>(page, { op: "runs" })).find((r) => r.data.role === "watcher")?.data.status, { timeout: 20_000 }).toBe("done");
    await agents(page, { op: "inboxSync" });
    await expect(page.getByTestId("agent-button")).toHaveText("Main agent wrote to you");
    await shot(page, `new-${theme}`, browserName);
    await page.getByTestId("agent-button").click();
    await expect(page.getByTestId("main-conversation").getByText(/needs an answer by noon/)).toBeVisible();
    await shot(page, `wrote-${theme}`, browserName);
    // Gelesen: Der Reiter sagt wieder, worum es geht.
    await page.keyboard.press("ControlOrMeta+j");
    await expect(page.getByTestId("agent-button")).toHaveText("Ask your main agent");
    const briefing = page.getByTestId("daily-briefing-chat");
    await expect(briefing).toContainText("needs an answer by noon", { timeout: 12_000 });
    await shot(page, `home-${theme}`, browserName);
    await briefing.click();
    await expect(page.getByTestId("main-conversation").getByText(/needs an answer by noon/)).toBeVisible();
    const runs = await agents<{ data: { role?: string; chatID?: string } }[]>(page, { op: "runs" });
    expect(runs.filter(r => r.data.role === "watcher").map(r => r.data.chatID)).toEqual([undefined]);
  });
}

test("Einstellungen: Der Schalter zeigt Abstand und Stunden und gilt für alle Geräte", async ({ page, browserName }) => {
  await open(page, "prefs", "light");
  await page.getByRole("list", { name: "AI", exact: true }).getByRole("button", { name: "Agents", exact: true }).click();
  const toggle = page.getByRole("switch", { name: "Check in on its own" });
  await toggle.scrollIntoViewIfNeeded();
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect(page.getByRole("button", { name: /^How often/ })).toContainText("Every 3 hours");
  await page.getByRole("button", { name: /^How often/ }).click();
  await page.getByRole("menuitem", { name: "Every 6 hours" }).click();
  await expect(page.getByRole("button", { name: /^How often/ })).toContainText("Every 6 hours");
  await toggle.scrollIntoViewIfNeeded();
  await shot(page, "settings-light", browserName);
  const rec = (await agents<{ data: { checkIn?: unknown; enabled: boolean } }[]>(page, { op: "schedules" })).find((s) => s.data.checkIn);
  expect(rec?.data.enabled).toBe(true);
});
