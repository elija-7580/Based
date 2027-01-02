// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

// Dem Hauptagenten schreiben (docs/main-agent.md „Per Mail“): die Adresse in den Einstellungen und die Mail im
// Gespräch. Den Weg der Mail prüft apps/server/test/agent-address.test.ts. Fotos: BASED_SCREENSHOTS=1.
const ADDRESS = "ann+agent@northwind.example";
const shot = async (page: Page, name: string, browserName: string) => {
  if (process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium") return;
  for (const [width, height] of [[900, 600], [1728, 1000], [1280, 820]] as const) {
    await page.setViewportSize({ width, height });
    await page.screenshot({ path: `test-results/screens/web-agent-mail-${name}-${width}.png` });
  }
};
async function open(page: Page, hash: string, theme: string, choices: string[] = [ADDRESS]) {
  let address: string | null = null;
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.route(/\/(mail|calendar)\/v1\//, (route) => route.fulfill({ status: 404, json: { error: "not found" } }));
  await page.route("**/agents/v1/providers", (route) => route.fulfill({ json: { providers: [], executes: false } }));
  await page.route("**/mail/v1/agent-address", (route) => {
    if (route.request().method() === "POST") ({ address } = route.request().postDataJSON() as { address: string | null });
    return route.fulfill({ json: { address, choices } });
  });
  await page.addInitScript((t) => {
    localStorage.setItem("based.appearance", JSON.stringify({ theme: t }));
    localStorage.setItem("based.ai", "true");
    localStorage.setItem("based.sync", JSON.stringify({ url: location.origin, token: "agent-mail-test" }));
  }, theme);
  await page.goto("/#" + hash);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}
const agentsPage = (page: Page) => page.getByRole("list", { name: "AI", exact: true }).getByRole("button", { name: "Agents", exact: true }).click();

for (const theme of ["light", "dark"]) {
  test(`Die Adresse wählen, kopieren und wieder ausschalten (${theme})`, async ({ page, browserName }) => {
    await open(page, "prefs", theme);
    await agentsPage(page);
    const picker = page.getByRole("button", { name: /^Address of the main agent/ });
    await picker.scrollIntoViewIfNeeded();
    await expect(picker).toContainText("Off");
    await expect(page.getByRole("button", { name: "Copy address" })).toHaveCount(0);
    await picker.click();
    await page.getByRole("menuitem", { name: ADDRESS }).click();
    await expect(picker).toContainText(ADDRESS);
    await expect(page.getByText("Send or forward mail here from an account you connected. It lands in your chat.")).toBeVisible();
    await shot(page, `settings-${theme}`, browserName);
    await page.evaluate(() => { Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { (globalThis as { copied?: string }).copied = t; } } }); });
    await page.getByRole("button", { name: "Copy address" }).click();
    expect(await page.evaluate(() => (globalThis as { copied?: string }).copied)).toBe(ADDRESS);
    await picker.click();
    await page.getByRole("menuitem", { name: "Off" }).click();
    await expect(picker).toContainText("Off");
  });

  test(`Eine Mail steht im Gespräch als „By mail“ (${theme})`, async ({ page, browserName }) => {
    await open(page, "chat/main", theme);
    await page.waitForFunction(() => "__basedTasks" in globalThis && "__based" in globalThis);
    await page.evaluate(async () => {
      const g = globalThis as unknown as { __basedTasks: { useRunScript(s: unknown): void }; __based: { client: { agents(a: unknown): Promise<unknown> } } };
      g.__basedTasks.useRunScript([{ text: "The offer is good until Friday. Shall I draft a yes?" }]);
      await g.__based.client.agents({ op: "say", id: crypto.randomUUID(), text: "Fwd: Summer party\n\nWhat do they need from us?", via: "mail" });
    });
    const talk = page.getByTestId("main-conversation");
    await expect(talk.getByText("By mail")).toBeVisible();
    await expect(talk.getByText("What do they need from us?")).toBeVisible();
    await expect(talk.getByText(/good until Friday/)).toBeVisible();
    await shot(page, `talk-${theme}`, browserName);
  });
}

test("Ohne Mailkonto gibt es die Zeile nicht", async ({ page }) => {
  await open(page, "prefs", "light", []);
  await agentsPage(page);
  await expect(page.getByRole("switch", { name: "Check in on its own" })).toBeVisible();
  await expect(page.getByText("Email your main agent")).toHaveCount(0);
});
