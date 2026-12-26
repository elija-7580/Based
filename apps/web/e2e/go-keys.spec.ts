// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
import { openMoreArea } from "./more-areas.js";

// Elija 11.12.2026 („all das soll tastaturbasiert sein“): die Hülle ohne Maus. g + Buchstabe springt in einen
// Bereich, c öffnet Create, / die Suche, ⌥Enter öffnet daneben, s s wechselt die Hälfte, s c löst die Teilung auf.
// In Textfeldern gehören die Buchstaben dem Text.

type Client = { command: (c: Record<string, unknown>) => Promise<unknown> };
const command = (page: Page, c: Record<string, unknown>) => page.evaluate((cmd) => (globalThis as unknown as { __based: { client: Client } }).__based.client.command(cmd), c);
const rail = (page: Page) => page.getByTestId("rail");

async function ready(page: Page) {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#library");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.locator("body").click({ position: { x: 5, y: 400 } });
}

test("g + Buchstabe springt in jeden Bereich; c öffnet Create, / die Suche", { tag: "@smoke" }, async ({ page }) => {
  await ready(page);
  for (const [key, name, hash] of [["t", "Tasks", /#tasks$/], ["d", "Calendar", /#calendar$/], ["a", "Agents", /#team$/], ["l", "Library", /#library$/], ["x", "Trash", /#trash$/], ["c", "Chat", /#chat$/]] as const) {
    await page.keyboard.press("g");
    await page.keyboard.press(key);
    await expect(page, name).toHaveURL(hash);
    // Chat hat seit den sieben Bereichen (eb3aa4f) keinen Platz in der Leiste mehr; g c führt trotzdem hin
    // Der gleichnamige Reiter im Bereich Agents ist keine globale Navigation.
    if (name !== "Chat") await expect(page.getByRole("navigation", { name: "Workspace" }).getByRole("button", { name }).and(page.locator("[data-nav-id]")), name).toHaveAttribute("aria-current", "page");
    // im Chat hat das Eingabefeld den Fokus: dort heraus, bevor die nächste Taste kommt
    if (name === "Chat") await page.keyboard.press("Escape");
  }
  await page.goto("/#library");
  await page.locator("body").click({ position: { x: 5, y: 400 } });
  await page.keyboard.press("c");
  await expect(page.getByTestId("new-palette")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("new-palette")).toHaveCount(0);
  // Bereich mit eigener Suche: / geht dorthin, im Feld sind g, c und / Text
  await page.keyboard.press("/");
  const own = page.getByRole("searchbox", { name: "Search the library" });
  await expect(own).toBeFocused();
  await page.keyboard.type("g/c");
  await expect(own).toHaveValue("g/c");
  await expect(page).toHaveURL(/#library$/);
  // ohne eigene Suche öffnet / die Suche über alles
  await page.goto("/#home");
  await page.locator("body").click({ position: { x: 5, y: 400 } });
  await page.keyboard.press("/");
  await expect(page.getByLabel("Search pages")).toBeVisible();
});

test("in Titel und Text einer Seite bleiben die Buchstaben Text", async ({ page }) => {
  await ready(page);
  const id = await command(page, { op: "createPage", title: "Keys" });
  await page.goto(`/#page-${id}`);
  await page.getByLabel("Page title").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" gtcs/");
  await expect(page.getByLabel("Page title")).toHaveValue("Keys gtcs/");
  await expect(page).toHaveURL(new RegExp(`#page-${id}$`));
  await expect(page.getByTestId("new-palette")).toHaveCount(0);
});

test("geteilte Ansicht ohne Maus: ⌥Enter öffnet daneben, s s wechselt die Hälfte, s c löst auf", async ({ page }) => {
  await ready(page);
  await command(page, { op: "createPage", title: "Alpha" });
  await command(page, { op: "createPage", title: "Beta" });
  await page.getByRole("treeitem", { name: "Alpha" }).click();
  await expect(page.getByLabel("Page title")).toHaveValue("Alpha");
  await page.getByRole("treeitem", { name: "Beta" }).focus();
  await page.keyboard.press("Alt+Enter");
  await expect(page.getByTestId("split")).toBeVisible();
  await expect(page.locator(".panel[data-pane=right]").getByLabel("Page title")).toHaveValue("Beta");
  await expect(page.locator(".panel[data-pane=left]")).toHaveAttribute("data-active", "");
  await page.keyboard.press("s");
  await page.keyboard.press("s");
  await expect(page.locator(".panel[data-pane=right]")).toHaveAttribute("data-active", "");
  expect(await page.evaluate(() => document.activeElement?.getAttribute("data-pane"))).toBe("right");
  // die aktive Hälfte bekommt den Sprung
  await page.keyboard.press("g");
  await page.keyboard.press("d");
  await expect(page.locator(".panel[data-pane=right]").getByTestId("calendar-screen")).toBeVisible();
  await expect(page.locator(".panel[data-pane=left]").getByLabel("Page title")).toHaveValue("Alpha");
  await page.keyboard.press("s");
  await page.keyboard.press("c");
  await expect(page.getByTestId("split")).toHaveCount(0);
  await expect(page.getByTestId("calendar-screen")).toBeVisible();
});

test("⌥Enter gilt nur für sich: die Tasten danach öffnen nicht mehr daneben, auch wenn die App gerade beschäftigt ist", async ({ page }) => {
  await ready(page);
  await command(page, { op: "createPage", title: "Alpha" });
  await command(page, { op: "createPage", title: "Beta" });
  await page.getByRole("treeitem", { name: "Alpha" }).click();
  await expect(page.getByLabel("Page title")).toHaveValue("Alpha");
  await page.getByRole("treeitem", { name: "Beta" }).focus();
  // Alle Tasten in einem Zug: dazwischen kommt kein Timer an die Reihe, wie auf einem ausgelasteten Rechner
  await page.evaluate(() => {
    const press = (key: string, altKey = false) => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key, altKey, bubbles: true, cancelable: true, composed: true }));
    press("Enter", true);
    for (const key of ["s", "s", "g", "d"]) press(key);
  });
  await expect(page.locator(".panel[data-pane=right]").getByTestId("calendar-screen")).toBeVisible();
  await expect(page.locator(".panel[data-pane=left]").getByLabel("Page title")).toHaveValue("Alpha");
});

test("Übersicht aller Kürzel nennt die Sprünge, die geteilte Ansicht und die Listen-Tasten", async ({ page }) => {
  await ready(page);
  await page.keyboard.press("ControlOrMeta+Shift+/");
  const sheet = page.getByRole("dialog");
  await expect(sheet).toBeVisible();
  for (const title of ["Go to", "Split view", "Lists"]) await expect(sheet.getByText(title, { exact: true }).first()).toBeVisible();
});

test("Nach g erscheinen die Folgetasten, wenn man zögert; die zweite Taste schließt die Anzeige", async ({ page }) => {
  await ready(page);
  const hud = page.getByTestId("chord-hud");
  await page.keyboard.press("g");
  await expect(hud).toBeVisible();
  await expect(hud).toContainText("Go to");
  await expect(hud).toContainText("Calendar");
  // nur was auf g folgt: Create (C) und Search (/) stehen nicht dabei
  await expect(hud).not.toContainText("Create");
  const box = (await hud.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(1280);
  expect(box.y + box.height).toBeLessThanOrEqual(820);
  if (process.env.BASED_SCREENSHOTS) {
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await page.screenshot({ path: `../../docs/design/screens/web-chord-hud-${theme}-1280.png` });
    }
    // die Fotos dauern länger als die Folge offen bleibt: neu ansetzen
    await page.keyboard.press("Escape");
    await page.keyboard.press("g");
  }
  await page.keyboard.press("d");
  await expect(page).toHaveURL(/#calendar$/);
  await expect(hud).toHaveCount(0);
  // wer die Tasten kennt und zügig tippt, sieht die Anzeige nicht
  await page.keyboard.press("g");
  await page.keyboard.press("l");
  await expect(page).toHaveURL(/#library$/);
  await expect(hud).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) {
  test(`Area jump, search and sidebar lead to the same People list · ${theme}`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.addInitScript(t => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await ready(page);
    const jump = async (key: string, dest: string) => {
      await page.keyboard.press("g");
      await page.keyboard.press(key);
      await expect(page).toHaveURL(new RegExp("#" + dest + "$"));
    };
    const check = async () => {
      await expect(page.getByTestId("customers-nav-people")).toHaveAttribute("aria-current", "page");
      await expect(rail(page).locator(".rail-btn[aria-current=page]")).toHaveCount(1);
      // Der Bereich steht genau einmal da: als Kopf seiner Spalte, ohne Spalte im Pfad.
      const head = page.getByTestId("area-column-head"), path = page.getByTestId("area-topbar").getByRole("link", { name: "Library" });
      await expect(head.filter({ visible: true }).or(path)).toHaveCount(1);
      await expect(head.filter({ visible: true }).or(path)).toHaveText(/Library/);
    };
    for (const [width, height] of [[900, 600], [1280, 820], [1728, 1000]] as const) {
      await page.setViewportSize({ width, height });
      await page.keyboard.down("g");
      await page.keyboard.down("g");
      await page.keyboard.up("g");
      const hud = page.getByTestId("chord-hud");
      await expect(hud).toBeVisible();
      const box = await hud.boundingBox();
      await expect(hud).toContainText("Graph");
      await expect(hud).toContainText("Meetings");
      await expect(hud).toContainText("Coding");
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width);
      expect(box!.y + box!.height).toBeLessThanOrEqual(height);
      await page.keyboard.press("u");
      await check();
      await jump("l", "library");
      await openMoreArea(page, "people");
      await check();
      await jump("l", "library");
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByLabel("Search pages").pressSequentially("People");
      await expect(page.getByTestId("qf-command").first()).toContainText("People");
      await page.keyboard.press("Enter");
      await check();
      await jump("l", "library");
    }
    await jump("t", "tasks");
    const grid = page.getByTestId("tasks-tracker").getByRole("grid");
    await expect(grid).toBeFocused();
    const tracker = page.getByTestId("tasks-tracker");
    await tracker.getByRole("button", { name: "New", exact: true }).last().click();
    await page.waitForFunction(() => document.activeElement?.matches("input, textarea, [contenteditable=true]"));
    await page.keyboard.type("gu");
    await page.keyboard.press("Enter");
    await expect(tracker.getByRole("row").filter({ hasText: "gu" })).toBeVisible();
    await expect(page).toHaveURL(/#tasks$/);
    await expect(grid).toBeFocused();
    await expect(grid).not.toHaveAttribute("data-jump-ready", "");
    await page.keyboard.press("g");
    await expect(page.locator("html")).not.toHaveAttribute("data-chord", "g");
    await page.keyboard.press("Escape");
    await expect(grid).toBeFocused();
    await expect(grid).toHaveAttribute("data-jump-ready", "");
    await jump("d", "calendar");
    await jump("e", "meetings");
    await expect(page.getByTestId("calls-screen")).toBeVisible();
    // was zu einem Bereich gehört, markiert dessen Eintrag in der Leiste
    await expect(rail(page).getByRole("button", { name: "Calendar", exact: true })).toHaveAttribute("aria-current", "page");
    await jump("g", "graph");
    await expect(page.getByTestId("graph")).toBeVisible();
    await expect(rail(page).getByRole("button", { name: "Library", exact: true })).toHaveAttribute("aria-current", "page");
    await jump("k", "coding");
    await expect(rail(page).getByRole("button", { name: /^(Agents|Coding)$/ })).toHaveAttribute("aria-current", "page");
  });
  test(`People remains a two-tap destination · ${theme}`, async ({ browser, baseURL }) => {
    const page = await browser.newPage({ baseURL, isMobile: true, hasTouch: true });
    try {
      await page.addInitScript(t => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
      for (const [width, height] of [[390, 844], [430, 932]] as const) {
        await page.setViewportSize({ width, height });
        await page.goto("/#library");
        await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
        await page.getByTestId("phone-search").tap();
        const people = page.getByTestId("qf-command").filter({ hasText: "People" });
        await expect(people).toBeVisible();
        // Wait for the opening scale transition, then hit the target at its full size.
        await expect.poll(async () => (await people.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
        await expect(people).toBeInViewport();
        await people.tap();
        await expect(page.getByTestId("customers-screen")).toBeVisible();
        await expect(page).toHaveURL(/#customers/);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      }
    } finally { await page.close(); }
  });
}

test("the Library link remains usable in a narrow People header without a page overflow menu", async ({ page }) => {
  for (const width of [390, 865]) {
    await page.setViewportSize({ width, height: 600 });
    await page.goto("/#customers");
    const bar = page.getByTestId("area-topbar");
    await expect(bar.getByText("People", { exact: true })).toBeVisible();
    const library = bar.getByRole("link", { name: "Library" });
    await expect(library).toBeInViewport({ ratio: 1 });
    await library.click();
    await expect(page).toHaveURL(/#library$/);
  }
  // Am Telefon mit Verlauf ist neben Zurück nur für den Ort Platz: nach oben führt der Umschalter darunter.
  await page.setViewportSize({ width: 390, height: 600 });
  await page.goto("/#customers");
  await expect(page.getByRole("button", { name: "Back", exact: true })).toBeEnabled();
  await expect(page.getByTestId("area-topbar").getByRole("link", { name: "Library" })).toHaveCount(0);
  await page.getByRole("radio", { name: "Pages" }).or(page.getByRole("tab", { name: "Pages" })).click();
  await expect(page).toHaveURL(/#library$/);
});

test("the title cannot take input before the page replica is ready", async ({ page }) => {
  await ready(page);
  const id = await command(page, { op: "createPage", title: "Keys" });
  await page.evaluate(() => {
    const client = (globalThis as unknown as { __based: { client: { openPage(id: string): Promise<unknown> } } }).__based.client;
    const open = client.openPage.bind(client);
    const gate = new Promise<void>(resolve => window.addEventListener("test-open-page", () => resolve(), { once: true }));
    client.openPage = async id => { await gate; return open(id); };
  });
  await page.goto("/#page-" + id);
  const title = page.getByLabel("Page title");
  await expect(title).toBeDisabled();
  await page.getByRole("treeitem", { name: "Keys", exact: true }).focus();
  await page.keyboard.press("Escape");
  expect(await page.evaluate(() => !!document.activeElement?.closest(".panel"))).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new Event("test-open-page")));
  await expect(title).toBeEditable();
  await title.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" gtcs/");
  await expect(title).toHaveValue("Keys gtcs/");
  await expect(page).toHaveURL(new RegExp("#page-" + id + "$"));
});
