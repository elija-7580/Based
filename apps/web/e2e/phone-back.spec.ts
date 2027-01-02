// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zurück des Browsers am Telefon (phone/phoneBack.ts): erst Menü, dann Blatt, dann die Seite. Am Rechner bleibt es, wie es war.
import { expect, test, type Page } from "@playwright/test";
import { createNew } from "./phone-helpers.js";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
const ready = (page: Page) => expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30_000 });
const hash = (page: Page) => page.evaluate(() => location.hash);

async function wayTo(page: Page, ...places: string[]) {
  await page.goto("/#home");
  await ready(page);
  await expect(page.getByTestId("phone-today")).toBeVisible();
  for (const place of places) {
    await page.evaluate((h) => { location.hash = h; }, place);
    await expect.poll(() => hash(page)).toBe("#" + place);
  }
}

test("Search, Ask, Menü und Quick note: Zurück schließt sie, die Seite bleibt", async ({ page }) => {
  await wayTo(page, "tasks", "home");
  const home = async () => { await expect.poll(() => hash(page)).toBe("#home"); await expect(page.getByTestId("phone-today")).toBeVisible(); };

  await page.getByTestId("phone-search").tap();
  const search = page.getByRole("combobox", { name: "Search pages" });
  await expect(search).toBeVisible();
  await page.goBack();
  await expect(search).toHaveCount(0);
  await home();

  await page.getByTestId("phone-ask").tap();
  await expect(page.getByTestId("phone-ask-sheet")).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId("phone-ask-sheet")).toBeHidden();
  await home();

  await page.getByTestId("phone-head-create").tap();
  const menu = page.getByRole("menu", { name: "New", exact: true });
  await expect(menu).toBeVisible();
  await page.goBack();
  await expect(menu).toBeHidden();
  await home();

  const note = page.getByTestId("phone-note");
  // CI diagnostics for WebKit. Only positions and DOM state, never draft text.
  const steps = await page.evaluateHandle(() => {
    const log: object[] = [];
    window.addEventListener("popstate", () => {
      const dialog = document.querySelector('[data-testid="phone-note"]');
      log.push({ position: history.state?.b, note: !!dialog, open: dialog?.hasAttribute("open"),
        dialogs: document.querySelectorAll("dialog[open]").length, focus: document.activeElement?.tagName,
        empty: dialog?.querySelector("textarea")?.value === "" });
    }, true);
    return log;
  });
  for (let attempt = 0; attempt < 3; attempt++) {
    await createNew(page, "Quick note");
    await expect(note).toBeVisible();
    await page.goBack();
    try {
      await expect(note).toBeHidden();
    } catch (error) {
      console.log("Quick note Back attempt", attempt + 1, JSON.stringify(await steps.jsonValue()));
      throw error;
    }
    await home();
  }

  // Nichts mehr offen: Zurück geht wie immer eine Ansicht zurück.
  await page.goBack();
  await expect.poll(() => hash(page)).toBe("#tasks");
});

test("Ask: Zurück schließt zuerst die Erwähnungen, ein Ortswechsel schließt das Blatt", async ({ page }) => {
  await wayTo(page, "tasks", "home");
  await page.getByTestId("phone-ask").tap();
  const sheet = page.getByTestId("phone-ask-sheet");
  await expect(sheet).toBeVisible();
  const field = sheet.locator("#phone-ask-input");
  await field.fill("Unsent question");
  await sheet.getByRole("button", { name: /^Mention/ }).tap();
  const list = sheet.locator(".composer [role=listbox]");
  await expect(list).toBeVisible();
  await page.goBack();
  await expect(list).toHaveCount(0);
  await expect.poll(() => hash(page)).toBe("#home");
  await expect(sheet).toBeVisible();
  await expect(field).toHaveValue("Unsent question");

  // A real navigation, unlike the temporary traversal for Back, leaves the sheet.
  await page.evaluate(() => { location.hash = "tasks"; });
  await expect.poll(() => hash(page)).toBe("#tasks");
  await expect(sheet).toBeHidden();
  await page.goBack();
  await expect.poll(() => hash(page)).toBe("#home");
  await expect(sheet).toBeHidden();
});

test("Chat: Zurück schließt die Listen am Schreibfeld, der Chat bleibt", async ({ page }) => {
  await wayTo(page, "home", "chat");
  // „Mention…“ steht unter „+“ und öffnet eine Liste am Feld; „+“ und „Permission“ sind Menüs wie überall.
  for (const [name, list, then] of [
    [/^Add$/, page.getByRole("menu", { name: "Add", exact: true })],
    [/^Permission/, page.getByRole("menu", { name: /^Permission/ })],
    [/^Add$/, page.locator(".composer [role=listbox]"), "Mention…"],
  ] as const) {
    await page.getByRole("button", { name }).filter({ visible: true }).first().tap();
    if (then) await page.getByRole("menuitem", { name: then }).tap();
    await expect(list).toBeVisible();
    await page.goBack();
    await expect(list).toHaveCount(0);
    expect(await hash(page)).toBe("#chat");
  }
  await page.goBack();
  await expect.poll(() => hash(page)).toBe("#home");
});

test("Seite: Zurück schließt das Menü zu „/“, die Seite und ihr Text bleiben", async ({ page }) => {
  await wayTo(page, "home");
  await page.evaluate(async () => { location.hash = "page-" + await (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<string> } } }).__based.client.command({ op: "createPage", title: "Garden plan" }); });
  await page.getByTestId("block-editor-tail").first().tap();
  await page.keyboard.type("Buy /");
  const blocks = page.getByRole("listbox", { name: "Blocks" });
  await expect(blocks).toBeVisible();
  await page.goBack();
  await expect(blocks).toHaveCount(0);
  expect(await hash(page)).toMatch(/^#page-/);
  await expect(page.getByTestId("block-editor").first()).toContainText("Buy /");
  await page.goBack();
  await expect.poll(() => hash(page)).toBe("#home");
});

test("Quick note mit Text: Zurück wirft ihn nicht weg", async ({ page }) => {
  await wayTo(page, "tasks", "home");
  await createNew(page, "Quick note");
  const note = page.getByTestId("phone-note");
  await note.getByRole("textbox").first().fill("Half a thought");
  await page.goBack();
  await expect.poll(() => hash(page)).toBe("#home");
  await expect(note).toBeHidden();
  await createNew(page, "Quick note");
  await expect(note.getByRole("textbox").first()).toHaveValue("Half a thought");
});

test("Home als erste Ansicht: Zurück schließt das Blatt, statt Based zu verlassen; danach geht es hinaus", async ({ page }) => {
  await page.goto("about:blank");
  await wayTo(page);
  await page.getByTestId("phone-search").tap();
  const search = page.getByRole("combobox", { name: "Search pages" });
  await expect(search).toBeVisible();
  await page.goBack();
  await expect(search).toHaveCount(0);
  expect(await hash(page)).toBe("#home");
  await page.goBack().catch(() => undefined);
  await expect.poll(() => page.url()).toBe("about:blank");
});

test("Kein Ort hält Zurück fest, solange nichts offen ist", async ({ page }) => {
  test.setTimeout(90_000);
  await wayTo(page);
  // Rückfragen stehen dort auch geschlossen im DOM (Library, Drive, Connections, Chat …).
  for (const place of ["library", "drive", "connections", "chat", "team", "mail", "calendar", "tasks", "customers", "calls", "foryou", "notifications", "graph", "trash", "prefs"]) {
    await page.evaluate((h) => { location.hash = h; }, place);
    const there = () => hash(page).then((h) => h.startsWith("#" + place));
    await expect.poll(there, { message: place }).toBe(true);
    await expect(page.locator(".panel").first()).toBeVisible();
    await page.waitForTimeout(400);
    await page.goBack();
    await expect.poll(() => hash(page), { message: place }).toBe("#home");
  }
});

test.describe("am Rechner", () => {
  test.use({ viewport: { width: 1280, height: 820 }, hasTouch: false });
  test("Zurück des Browsers wechselt die Ansicht wie bisher", async ({ page }) => {
    await page.goto("/#home");
    await ready(page);
    for (const place of ["tasks", "calendar"]) { await page.evaluate((h) => { location.hash = h; }, place); await expect.poll(() => hash(page)).toBe("#" + place); }
    await page.goBack();
    await expect.poll(() => hash(page)).toBe("#tasks");
    expect(await page.evaluate(() => (history.state as { b: number }).b)).toBe(1);
  });
});
