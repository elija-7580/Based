// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

// Der Chat-Code kommt erst nach dem Start (BSD-595). Wer vorher ⌘J drückt oder „AI chat“ klickt, bekommt das Panel,
// sobald er da ist. Der Test hält das Modul zurück, statt auf eine langsame Maschine zu hoffen.
// Ohne Service Worker: Sonst käme das Modul aus dessen Ablage am Test vorbei.
test.use({ serviceWorkers: "block" });

const mod = process.platform === "darwin" ? "Meta" : "Control";
const dock = (page: Page) => page.getByTestId("chat-dock");

/** Eine neue Seite ist offen, der Chat-Code hängt noch. Gibt zurück, was ihn ankommen lässt. */
async function openBeforeChat(page: Page, width: number): Promise<() => Promise<void>> {
  let arrive = () => {};
  const arrived = new Promise<void>((resolve) => { arrive = resolve; });
  await page.route("**/assets/ChatDock-*.js", async (route) => { await arrived; await route.continue(); });
  const asked = page.waitForRequest("**/assets/ChatDock-*.js");
  await page.setViewportSize({ width, height: 600 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await asked;
  await page.keyboard.press("ControlOrMeta+Alt+n");
  await expect(page.getByLabel("Page title")).toBeFocused();
  await expect(page.getByTestId("agent-button")).toHaveCount(0);
  return async () => { arrive(); await expect(page.getByTestId("agent-button").or(dock(page))).toBeVisible(); };
}

for (const width of [900, 1280]) {
  test(`⌘J vor dem Laden des Chats öffnet das Panel (${width})`, async ({ page }) => {
    const arrive = await openBeforeChat(page, width);
    await page.keyboard.press(`${mod}+j`);
    await arrive();
    await expect(dock(page)).toBeVisible();
    await expect(dock(page).getByLabel("Ask Based")).toBeFocused();
    // Danach gilt die Taste wieder ganz normal.
    await page.keyboard.press(`${mod}+j`);
    await expect(dock(page)).toHaveCount(0);
  });
}

test("„AI chat“ vor dem Laden des Chats öffnet das Panel", async ({ page }) => {
  const arrive = await openBeforeChat(page, 1280);
  await page.getByTestId("topbar-ai").click();
  await arrive();
  await expect(dock(page)).toBeVisible();
  await expect(page.getByTestId("topbar-ai")).toHaveAttribute("aria-pressed", "true");
});

test("zweimal ⌘J vor dem Laden hebt sich auf", async ({ page }) => {
  const arrive = await openBeforeChat(page, 1280);
  await page.keyboard.press(`${mod}+j`);
  await page.keyboard.press(`${mod}+j`);
  await arrive();
  await expect(page.getByTestId("agent-button")).toBeVisible();
  await expect(dock(page)).toHaveCount(0);
});

test("eine vor dem Laden gehaltene ⌘J-Taste zählt einmal", async ({ page }) => {
  const arrive = await openBeforeChat(page, 1280);
  await page.keyboard.down(mod);
  for (let i = 0; i < 4; i++) await page.keyboard.down("j");
  await page.keyboard.up("j");
  await page.keyboard.up(mod);
  await arrive();
  await expect(dock(page)).toBeVisible();
});

for (const loading of [false, true]) {
  test(`⌘J sofort nach Esc in Settings öffnet den Chat (${loading ? "lädt noch" : "geladen"})`, async ({ page }) => {
    const arrive = await openBeforeChat(page, 1280);
    if (!loading) await arrive();
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const settings = page.getByRole("navigation", { name: "Settings pages" });
    await expect(settings).toBeVisible();
    await page.keyboard.press("Escape");
    await page.keyboard.press(`${mod}+j`);
    if (loading) await arrive();
    await expect(settings).toBeHidden();
    await expect(dock(page)).toBeVisible();
    await expect(dock(page).getByLabel("Ask Based")).toBeFocused();
  });
}

test("Escape wirkt, sobald die Einstellungen im Dokument stehen", async ({ page }) => {
  const arrive = await openBeforeChat(page, 1280);
  await arrive();
  // Den ersten Tastendruck unmittelbar beim Einfügen auslösen. Zwischen dem Zeichnen
  // und einem späteren Effekt liegt selbst auf einem schnellen Rechner ein Zeitfenster.
  const handled = page.evaluate(() => new Promise<boolean>((resolve) => {
    const observer = new MutationObserver(() => {
      const nav = document.querySelector('[role="navigation"][aria-label="Settings pages"]');
      if (!nav) return;
      observer.disconnect();
      const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      nav.dispatchEvent(escape);
      resolve(escape.defaultPrevented);
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }));
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  expect(await handled).toBe(true);
  await expect(page.getByLabel("Page title")).toBeVisible();
});
