// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
import { ready } from "./crawl-tools.js";
import { fillWorkspace } from "./full-workspace.js";

// UX-Durchgang 01.01.2027 (Vergleich mit Linear, Notion, Superhuman, Amie): Bedienoberfläche lässt sich nicht
// versehentlich markieren, ein Klick auf den Trenngriff blendet die Leiste nicht aus, ganze Zeilen öffnen, „+“ am
// Blockrand öffnet gleich das Slash-Menü, und die Demo unter Diagnostics lädt mit allen sieben Modulen.

async function open(page: Page, hash: string, fill = false) {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#home");
  await ready(page);
  if (fill) await fillWorkspace(page);
  await page.evaluate((h) => { location.hash = h; }, hash);
}

const userSelect = (page: Page, selector: string) => page.locator(selector).first().evaluate((el) => {
  const s = getComputedStyle(el) as CSSStyleDeclaration & { webkitUserSelect?: string };
  return s.userSelect || s.webkitUserSelect || "";
});

test("Bedienelemente sind nicht markierbar, Inhalte und Eingabefelder schon", async ({ page }) => {
  await open(page, "home");
  expect(await userSelect(page, "body")).toBe("none");
  expect(await userSelect(page, "[data-testid=rail] button")).toBe("none");
  const id = await page.evaluate(() => (globalThis as unknown as { __based: { client: { command: (c: unknown) => Promise<string> } } }).__based.client.command({ op: "createPage", title: "Feel test" }));
  await page.evaluate((h) => { location.hash = h; }, `page-${id}`);
  await expect(page.getByTestId("block-editor")).toBeVisible();
  await page.getByTestId("block-editor-tail").click();
  await page.keyboard.type("Selectable text");
  expect(await userSelect(page, "[data-testid=block-editor] [contenteditable=true]")).toBe("text");
  expect(await userSelect(page, ".bx2-gutter")).toBe("none");
  // Doppelklick auf eine Leiste markiert kein Wort
  await page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: "Feel test" }).dblclick();
  expect(await page.evaluate(() => getSelection()?.toString() ?? "")).toBe("");
});

test("Seitenleiste: Klick auf den Griff blendet nicht aus, Doppelklick setzt die Breite zurück", async ({ page }) => {
  await open(page, "home");
  const sidebar = page.locator("nav.sidebar");
  const w0 = Math.round((await sidebar.boundingBox())!.width);
  const handle = page.getByTestId("sidebar-resize");
  const h = (await handle.boundingBox())!;
  await page.mouse.click(h.x + h.width / 2, h.y + 200);
  await expect(sidebar).toBeVisible();
  expect(Math.round((await sidebar.boundingBox())!.width)).toBe(w0);
  await page.mouse.move(h.x + h.width / 2, h.y + 200);
  await page.mouse.down();
  await expect(page.locator(":root[data-dragging]")).toHaveCount(1);
  await page.mouse.move(h.x + h.width / 2 + 80, h.y + 200, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator(":root[data-dragging]")).toHaveCount(0);
  await expect.poll(async () => Math.round((await sidebar.boundingBox())!.width)).toBe(w0 + 80);
  const moved = (await handle.boundingBox())!;
  await page.mouse.dblclick(moved.x + moved.width / 2, moved.y + 200);
  await expect.poll(async () => Math.round((await sidebar.boundingBox())!.width)).toBe(w0);
});

test("Library: Klick auf die Zeile öffnet, mit Auswahl wählt er weiter aus", async ({ page }) => {
  await open(page, "library", true);
  const rows = page.locator(".lib-list .lib-row[data-object]");
  await expect(rows.first()).toBeVisible();
  await rows.nth(1).getByRole("checkbox").check();
  await rows.nth(2).locator(".lib-kind").click();
  await expect(page.getByTestId("library-selected")).toContainText("2 selected");
  await rows.nth(1).getByRole("checkbox").uncheck();
  await rows.nth(2).getByRole("checkbox").uncheck();
  const id = await rows.first().getAttribute("data-id");
  await rows.first().locator(".lib-kind").click();
  await expect.poll(() => page.evaluate(() => location.hash)).toBe(`#page-${id}`);
});

test("„+“ am Blockrand legt eine Zeile an und öffnet das Slash-Menü", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("based.newEditor", "true"));
  await open(page, "home");
  const id = await page.evaluate(() => (globalThis as unknown as { __based: { client: { command: (c: unknown) => Promise<string> } } }).__based.client.command({ op: "createPage", title: "Plus test" }));
  await page.evaluate((h) => { location.hash = h; }, `page-${id}`);
  const editor = page.getByTestId("block-editor");
  await editor.getByTestId("block-editor-tail").click();
  await page.keyboard.type("First line");
  const block = editor.locator(".bx2-block").first();
  await block.locator(".bx2-row").first().hover();
  await block.locator(":scope > .bx2-gutter").getByRole("button", { name: "Add block below" }).click();
  const menu = page.getByTestId("slash-menu");
  await expect(menu).toBeVisible();
  await page.keyboard.type("heading 1");
  await page.keyboard.press("Enter");
  await expect(menu).toHaveCount(0);
  await expect(editor.locator('.bx2-block[data-type="heading1"]')).toHaveCount(1);
  await expect(editor.locator("[data-editable-id]").first()).toHaveText("First line");
});

test("UX-Demo: alle sieben Module laden ohne Fehler, die Bewertung ist per Tastatur erreichbar", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await open(page, "prefs-ux-demo");
  const demo = page.getByTestId("ux-upgrade-demo");
  await expect(demo).toBeVisible();
  const tabs = demo.getByRole("tablist", { name: "UX prototype modules" }).getByRole("tab");
  await expect(tabs).toHaveCount(7);
  for (let i = 0; i < 7; i++) {
    await tabs.nth(i).click();
    await expect(tabs.nth(i)).toHaveAttribute("aria-selected", "true");
    const panel = await tabs.nth(i).getAttribute("aria-controls");
    await expect(demo.locator(`[role="tabpanel"][id="${panel}"]`)).not.toBeEmpty();
    if (process.env.BASED_SCREENSHOTS) await page.screenshot({ path: `test-results/screens/ux-demo-${i + 1}.png` });
  }
  await demo.getByRole("button", { name: "Show scorecard" }).click();
  const card = demo.getByRole("button", { name: /Mail/ }).first();
  await card.focus();
  await page.keyboard.press("Enter");
  await expect(tabs.nth(3)).toHaveAttribute("aria-selected", "true");
  expect(errors).toEqual([]);
});
