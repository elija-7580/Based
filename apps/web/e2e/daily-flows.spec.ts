// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Elijá 22.12.2026: „fühlt sich buggy an“, „Funktionen und Buttons oft sehr random“, „zurück mit Wischen geht immer in die
// zuletzt geöffnete Seite hinein“. Die Fehler aus dem Durchgang durch die täglichen Abläufe.
import { expect, test, type Page } from "@playwright/test";

const create = (page: Page, title: string) =>
  page.evaluate((t) => (globalThis as unknown as { __based: { client: { command: (c: unknown) => Promise<string> } } }).__based.client.command({ op: "createPage", title: t }), title);

async function start(page: Page) {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}
const go = (page: Page, hash: string) => page.evaluate((h) => { location.hash = h; }, hash);

test("Wer nach Home zurückkehrt, landet mit Zurück nicht wieder in der eben geöffneten Seite", async ({ page }) => {
  await start(page);
  const id = await create(page, "Opened last");
  await go(page, "#home");
  await expect(page.locator(".home")).toBeVisible();
  await go(page, "#page-" + id);
  await expect(page.getByLabel("Page title")).toHaveValue("Opened last");
  await page.getByRole("navigation", { name: "Workspace" }).getByRole("button", { name: /^Home/ }).first().click();
  await expect(page.locator(".home")).toBeVisible();
  await page.evaluate(() => { const h = (globalThis as unknown as { __based: { history: { canBack: boolean; back: () => void } } }).__based.history; if (h.canBack) h.back(); });
  await expect(page.getByLabel("Page title")).toHaveCount(0);
});

test("Tippen in einem offenen Dialog löst hinter ihm nichts aus, auch wenn kein Feld den Fokus hat", async ({ page }) => {
  await start(page);
  await go(page, "#calendar");
  await page.getByRole("button", { name: "New event" }).first().click();
  const dialog = page.getByTestId("event-dialog");
  await expect(dialog.getByLabel(/^Title/)).toBeFocused();
  await dialog.getByRole("heading", { name: "New event" }).evaluate((h: HTMLElement) => h.focus());
  await page.keyboard.type("cge");
  await expect(page).toHaveURL(/#calendar$/);
  await expect(page.locator("dialog[open], [role=dialog]")).toHaveCount(1);
});

test("„Copy link“ im Seitenmenü sagt, dass kopiert wurde, und gibt die based-Adresse", async ({ page }) => {
  await start(page);
  const id = await create(page, "Copy me");
  await page.evaluate(() => {
    const w = window as unknown as { __copied: string[] };
    w.__copied = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { w.__copied.push(t); } } });
  });
  await go(page, "#page-" + id);
  await page.getByRole("button", { name: "Page menu" }).click();
  await page.getByRole("menuitem", { name: "Copy link" }).click();
  await expect(page.getByTestId("copy-toast")).toHaveText("Link copied.");
  expect(await page.evaluate(() => (window as unknown as { __copied: string[] }).__copied)).toEqual([`based://page/${id}`]);
});

test("Ein falsches Token bleibt nicht als Verbindung stehen, und der Zustand zeigt keinen Protokolltext", async ({ page, context }) => {
  await start(page);
  let allow = false;
  const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" };
  await context.route(/^https:\/\/based\.example\//, async (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (!allow) return route.fulfill({ status: 401, json: { error: "unauthorized" }, headers });
    const path = new URL(route.request().url()).pathname;
    await route.fulfill({ headers, json: path.endsWith("/pull") ? { records: [], deletions: [], next: 0, more: false } : path.endsWith("/push") ? { newer: [], deleted: [], seq: 0 } : { seq: 0, oldestSeq: 0 } });
  });
  await go(page, "#prefs-sync");
  const section = page.getByTestId("settings-section-sync-server");
  const connect = async (token: string) => {
    await page.getByLabel("Server URL").fill("https://based.example");
    await section.getByLabel("Token", { exact: true }).fill(token);
    await section.getByRole("button", { name: "Connect", exact: true }).click();
  };
  await connect("wrong");
  await expect(section).toContainText("Access denied. Check your device token.");
  await expect(section.getByRole("button", { name: "Disconnect" })).toHaveCount(0);
  await expect(section).not.toContainText("HTTP 401");
  allow = true;
  await connect("right");
  await expect(page.getByTestId("sync-settings-status")).toHaveText(/^(Synced|Not saved.*)$/);
  await expect(section).not.toContainText("Saved in this browser.");
  await expect(section).not.toContainText("Sync resumes when the server is online.");
});

test("Ein angefangener Text zieht vom Chat-Panel auf die Vollseite und zurück mit", async ({ page }) => {
  await start(page);
  await page.keyboard.press("ControlOrMeta+j");
  await page.getByTestId("chat-panel").getByLabel("Ask Based").fill("Half a thought");
  await page.getByTestId("chat-panel").getByRole("button", { name: "Open as page" }).click();
  await expect(page.getByTestId("chat-page").getByLabel("Ask Based")).toHaveValue("Half a thought");
  await page.getByTestId("chat-page").getByRole("button", { name: "Open as side panel" }).click();
  await expect(page.getByTestId("chat-panel").getByLabel("Ask Based")).toHaveValue("Half a thought");
});

test("„Delete forever“ auf einer Seite im Papierkorb fragt nach, wie im Papierkorb selbst", async ({ page }) => {
  await start(page);
  const id = await create(page, "Old notes");
  await page.evaluate((i) => (globalThis as unknown as { __based: { client: { command: (c: unknown) => Promise<unknown> } } }).__based.client.command({ op: "trash", ids: [i] }), id);
  await go(page, "#page-" + id);
  const banner = page.locator(".trash-banner");
  await banner.getByRole("button", { name: "Delete forever" }).click();
  await expect(page.getByRole("button", { name: "Trash, 1 page", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(banner.getByRole("button", { name: "Restore" })).toBeVisible();
  await banner.getByRole("button", { name: "Delete forever" }).click();
  await banner.getByRole("button", { name: "Delete this page forever" }).click();
  await expect(page.getByTestId("trash-empty")).toBeVisible();
});
