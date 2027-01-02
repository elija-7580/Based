// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Datenbank am iPad mit dem Finger (KI-Tester Jonas, 28.12.2026). iOS schluckt einen Tipp, wenn beim Überfahren davor etwas
// zum Drücken erscheint. Chromium tut das nicht, darum prüft der Test, dass bis zum Klick nichts erscheint.
import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { openShell } from "./native-shell.js";

test.use({ viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true });

type Based = { client: { command(c: unknown): Promise<string>; openPage(id: string): Promise<{ store: { blocks: Map<string, { props?: { databaseID?: string } }>; databases: Map<string, object>; transact(name: string, run: (tx: { put(r: unknown): void }) => void): void } }> } };

/** Drei Spalten und fünf Zeilen, wie sie Jonas angelegt hat. */
async function table(page: Page) {
  await openShell(page);
  const id = await page.evaluate(async () => {
    const { client } = (globalThis as unknown as { __based: Based }).__based;
    const block = await client.command({ op: "createDatabase", rows: 5, title: "Tools" });
    const { store } = await client.openPage(block);
    const db = store.databases.get(store.blocks.get(block)!.props!.databaseID!)!;
    store.transact("Seed", (tx) => tx.put({ kind: "database", data: { ...db, properties: [{ id: "title", name: "Name", type: "title" }, { id: "tags", name: "Tags", type: "multiSelect", options: [] }, { id: "price", name: "Price", type: "number" }] } }));
    return block;
  });
  await page.evaluate((to) => { location.hash = `page-${to}`; }, id);
  const view = page.locator(".shell-database.full");
  await expect(view.getByRole("columnheader", { name: /Price/ })).toBeVisible({ timeout: 20000 });
  return view;
}

/** Was zwischen Berühren und Klick neu erscheint und sich drücken lässt. Das ist, was iOS den Tipp kostet. */
const watch = (page: Page) => page.evaluate(() => {
  const w = window as unknown as { came: string[] }, shown = () => new Set([...document.querySelectorAll<HTMLElement>("button, a, input")].filter((x) => x.checkVisibility({ opacityProperty: true, visibilityProperty: true })));
  let before = new Set<HTMLElement>();
  w.came = [];
  document.addEventListener("pointerdown", () => { before = shown(); }, true);
  // Übergänge laufen noch: das Ziel zählt, nicht der Weg dorthin.
  document.addEventListener("mousedown", () => { for (const a of document.getAnimations()) a.finish(); for (const x of shown()) if (!before.has(x)) w.came.push(x.className || x.getAttribute("aria-label") || x.tagName); }, true);
});
const came = (page: Page) => page.evaluate(() => (window as unknown as { came: string[] }).came);

test("Ein Tipp öffnet die Zelle, und davor erscheint nichts zum Drücken", async ({ page }) => {
  const view = await table(page);
  await watch(page);
  const cell = view.locator("[data-row-id]").nth(3).getByRole("gridcell").nth(3);
  await cell.tap();
  const field = page.getByRole("dialog", { name: "Edit Price" }).getByRole("textbox");
  await expect(field).toBeFocused();
  expect(await came(page)).toEqual([]);
  // Nach dem Tipp stehen Kästchen und Menü dieser Zeile da.
  await expect(view.locator("[data-row-id]").nth(3)).toHaveAttribute("data-hot", "");

  // ⌘A im offenen Feld meint seinen Text, nicht die Zeilen.
  await page.keyboard.type("12.50");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("8");
  await page.keyboard.press("Enter");
  await expect(cell).toHaveText("8");
  await expect(view.locator(".dbui-vrow.selected")).toHaveCount(0);
});

test("Die Spalten rücken zusammen, das „+“ für eine neue steht ganz da", async ({ page }) => {
  const view = await table(page);
  const add = view.getByRole("button", { name: "Add property" });
  const edge = await view.getByTestId("table-scroll").evaluate((x) => x.getBoundingClientRect().right);
  await expect.poll(async () => { const b = (await add.boundingBox())!; return b.x + b.width; }).toBeLessThanOrEqual(edge);
  // Mit der größten Schrift des Systems hat dieselbe Seite nur noch 656 Punkte (BasedViewController.grow).
  await page.setViewportSize({ width: 656, height: 944 });
  const narrow = () => view.getByTestId("table-scroll").evaluate((x) => x.getBoundingClientRect().right);
  await expect.poll(async () => { const b = (await add.boundingBox())!; return b.x + b.width - await narrow(); }).toBeLessThanOrEqual(0);
});

test("Mit großer Schrift des Systems wächst die Seite als Ganzes und bleibt auf dem Bildschirm", async ({ page }) => {
  // Dasselbe Skript, das die App dem Web mitgibt (BasedViewController.viewport).
  const swift = readFileSync(new URL("../../mobile/ios/App/BasedApp.swift", import.meta.url), "utf8");
  const grow = (width: string, scale: string) => /private var viewport[\s\S]*?return """\n([\s\S]*?)\n\s+"""/.exec(swift)![1]!.replaceAll("\\(width)", width).replaceAll("\\(scale)", scale);
  const seen = () => page.evaluate(() => [innerWidth, Math.round(visualViewport!.scale * 100), document.documentElement.scrollWidth]);
  await page.addInitScript(grow("656", "1.2500"));
  await openShell(page);
  await expect.poll(seen).toEqual([656, 125, 656]);
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.evaluate(grow("944", "1.2500"));
  await expect.poll(seen).toEqual([944, 125, 944]);
  await page.evaluate(grow("device-width", "1"));
  await expect.poll(seen).toEqual([1180, 100, 1180]);
  // Zwei Finger dürfen danach wieder vergrößern.
  await expect(page.locator("meta[name=viewport]")).not.toHaveAttribute("content", /maximum-scale/);
});

test("Nach der Wahl eines Felds zum Sortieren klappt die Richtung nicht von selbst auf", async ({ page }) => {
  const view = await table(page);
  await view.getByRole("button", { name: /^Sort/ }).first().tap();
  await page.getByRole("menuitem", { name: "Name", exact: true }).tap();
  await expect(page.getByRole("combobox", { name: "Direction" })).toBeVisible();
  // iOS klappt eine Auswahl auf, sobald sie den Fokus hat.
  await expect(page.getByRole("combobox", { name: "Direction" })).not.toBeFocused();
  await expect(page.getByRole("dialog", { name: "Sorts" })).toBeFocused();
});

test("In der Seitenleiste und auf einer Seite erscheint vor dem Klick nichts zum Drücken", async ({ page }) => {
  await openShell(page);
  await page.evaluate(async () => { const { client } = (globalThis as unknown as { __based: Based }).__based; for (const title of ["First", "Second"]) location.hash = `page-${await client.command({ op: "createPage", title })}`; });
  const title = page.locator(".page-title textarea");
  await expect(title).toHaveValue("Second");
  // Ohne Maus stehen die Knöpfe über dem Titel alle da, nicht nur der letzte.
  for (const name of ["Add icon", "Add cover"]) await expect(page.getByRole("button", { name })).toHaveCSS("opacity", "1");
  await page.getByRole("button", { name: "Show sidebar" }).tap();
  const row = page.getByRole("treeitem", { name: /First/ }).first();
  await expect(row).toBeVisible();
  await watch(page);
  await row.tap();
  await expect(title).toHaveValue("First");
  expect(await came(page)).toEqual([]);
  await title.tap();
  await expect(title).toBeFocused();
  expect(await came(page)).toEqual([]);
});

test("Die Zeile am Rand beginnt unter der Uhr und endet über der Tastatur", async ({ page }) => {
  const view = await table(page);
  // Im Browser sind beide 0; am iPad setzen sie iOS und followOverlays.
  await page.addStyleTag({ content: ":root { --safe-top: 24px; }" });
  await view.locator("[data-row-id]").first().getByRole("gridcell").first().tap();
  await view.getByRole("button", { name: "Open Untitled" }).first().tap();
  const drawer = page.locator("dialog[data-row-peek]"), close = drawer.getByRole("button", { name: "Close" });
  await expect(close).toBeVisible();
  await expect.poll(async () => (await close.boundingBox())!.y).toBeGreaterThanOrEqual(24);
  await page.evaluate(() => { const s = document.documentElement.style; s.setProperty("--view-pan", "224px"); s.setProperty("--view-height", "563px"); });
  await expect.poll(async () => { const b = (await drawer.boundingBox())!; return [b.y, b.height]; }).toEqual([224, 563]);
  expect((await close.boundingBox())!.y).toBeGreaterThanOrEqual(248);
});
