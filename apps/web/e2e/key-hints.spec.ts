import { expect, test, type Page } from "@playwright/test";

// BSD-270: Kürzel erscheinen erst beim langen Halten von ⌘ (Strg) – an den Stellen, die sie auslösen (Seitenleiste,
// Tabs). Kurze Kombinationen lassen nichts aufblitzen; Loslassen blendet aus. Screenshots (Mac-Beschriftung) hell/dunkel.

async function ready(page: Page, mac = false) {
  if (mac) await page.addInitScript(() => Object.defineProperty(navigator, "platform", { get: () => "MacIntel" }));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}
const shown = (page: Page) => page.evaluate(() => document.documentElement.hasAttribute("data-show-keys"));

test("⌘/Strg halten zeigt Plaketten, Loslassen blendet aus; ⌘/Strg+Taste lässt nichts aufblitzen", async ({ page }) => {
  await ready(page);
  // wie die App (shell/keyHints.ts): Playwright-WebKit meldet sich als Mac (User-Agent) → ⌘
  const apple = await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform) || /Mac OS X|iPhone|iPad/.test(navigator.userAgent));
  const mod = apple ? "Meta" : "Control";
  const searchKey = page.locator('[data-nav-id=search] [data-key-target="quickFind"]');
  await expect(searchKey).toBeHidden();
  await page.keyboard.down(mod);
  await expect.poll(() => shown(page), { timeout: 3000 }).toBe(true);
  await expect(searchKey).toBeVisible();
  await expect(searchKey).toHaveText(apple ? "⌘K" : "Ctrl+K");
  await expect(page.locator("[data-nav-id=create] [data-key-target=palette]")).toHaveText(apple ? "⌘N" : "Ctrl+N");
  await expect(page.getByTestId("shortcut-hud")).toHaveCount(0);
  const settings = page.locator("[data-nav-id=settings] [data-key-target=settings]");
  await expect(settings).toHaveText(apple ? "⌘," : "Ctrl+,");
  await expect(settings).toBeInViewport({ ratio: 1 });
  expect(await settings.evaluate((badge) => {
    const b = badge.getBoundingClientRect(), rail = badge.closest("button")!.getBoundingClientRect();
    return b.left >= rail.left && b.right <= rail.right && b.bottom <= rail.bottom;
  })).toBe(true);
  await page.keyboard.up(mod);
  await expect.poll(() => shown(page)).toBe(false);
  await expect(searchKey).toBeHidden();

  // schnelle Kombination: Quick Find öffnet, keine Plaketten
  await page.keyboard.press(`${mod}+k`);
  await expect(page.getByRole("dialog", { name: "Quick Find" })).toBeVisible();
  await page.waitForTimeout(700);
  expect(await shown(page)).toBe(false);
});

for (const theme of ["light", "dark"] as const) {
  test(`Screenshot Kürzel-Plaketten (${theme})`, async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "Screenshots nur einmal");
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await ready(page, true);
    await page.keyboard.press("ControlOrMeta+t"); // zweiter Tab, damit die Tab-Plaketten zu sehen sind
    await page.keyboard.down("Meta");
    await expect.poll(() => shown(page), { timeout: 3000 }).toBe(true);
    await expect(page.locator(".tabbar .key-badge")).toHaveText(["⌘1", "⌘2"]);
    await page.waitForTimeout(200);
    await page.screenshot({ path: `../../docs/design/screens/web-key-hints-${theme}.png` });
    await page.keyboard.up("Meta");
  });
}

test("List hints stay hidden unless pinned in Keyboard shortcuts", async ({ page }) => {
  await ready(page);
  await page.goto("/#library");
  const hints = page.getByTestId("library-keys");
  await expect(hints).toBeAttached();
  await expect(hints).toBeHidden();
  await page.keyboard.press("ControlOrMeta+Shift+/");
  const sheet = page.getByTestId("shortcut-sheet");
  await sheet.getByText("Always show keyboard hints below lists").click();
  await page.keyboard.press("Escape");
  await expect(hints).toBeVisible();
  await page.reload();
  await expect(hints).toBeVisible();
});
