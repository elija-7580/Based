// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Rückfragen an der Stelle eines Knopfes beantwortet kein zweiter Druck derselben Bewegung (`BasedAsk`), Wiederherstellen
// trifft genau eine Zeile, und Löschen in der Tabelle löscht, was gewählt ist.
import { expect, test, type Page } from "@playwright/test";
import { test as stored } from "./replay/fixture.js";

const command = <T,>(page: Page, c: object) => page.evaluate((m) => (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<unknown> } } }).__based.client.command(m), c) as Promise<T>;
const ready = (page: Page) => expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30_000 });

async function trashed(page: Page, ...titles: string[]) {
  await page.goto("/");
  await ready(page);
  const ids: string[] = [];
  for (const title of titles) ids.push(await command<string>(page, { op: "createPage", title }));
  await command(page, { op: "trash", ids });
  await page.goto("/#trash");
  await expect(page.getByRole("listitem", { name: titles[0]! })).toBeVisible();
  return ids;
}

test("Papierkorb: Enter zweimal oder gehalten löscht nicht, Cancel hat den Fokus", async ({ page }) => {
  await trashed(page, "Garden plan");
  const row = page.getByRole("listitem", { name: "Garden plan" });
  await row.getByRole("button", { name: "Delete forever" }).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(600);
  await expect(row).toBeVisible();
  // Der zweite Druck lag in der Schonfrist: Die Frage steht noch, die sichere Antwort hat den Fokus.
  await expect(row.getByRole("button", { name: "Cancel" })).toBeFocused();
  await row.getByRole("button", { name: "Delete “Garden plan” forever" }).click();
  await expect(row).toHaveCount(0);
});

test("Seite im Papierkorb: Enter zweimal im Hinweis löscht nicht", async ({ page }) => {
  const [id] = await trashed(page, "Garden plan");
  await page.goto("/#page-" + id);
  const banner = page.locator(".trash-banner");
  await banner.getByRole("button", { name: "Delete forever" }).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(600);
  await expect(banner).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(banner.getByRole("button", { name: "Restore" })).toBeVisible();
});

test.describe("am Telefon", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
  test("Papierkorb: ein doppelter Tipp auf Restore holt nur diese Seite zurück", async ({ page }) => {
    await trashed(page, "One", "Two", "Three", "Four", "Five");
    const list = page.getByRole("listitem").filter({ has: page.getByRole("button", { name: "Restore" }) });
    await expect(list).toHaveCount(5);
    const spot = (await list.nth(1).getByRole("button", { name: "Restore" }).boundingBox())!;
    const at = [spot.x + spot.width / 2, spot.y + spot.height / 2] as const;
    await page.touchscreen.tap(...at);
    await page.waitForTimeout(150);
    await page.touchscreen.tap(...at);
    await page.waitForTimeout(800);
    await expect(list).toHaveCount(4);
    // Danach geht es wie gewohnt.
    await list.first().getByRole("button", { name: "Restore" }).tap();
    await expect(list).toHaveCount(3);
    // Gehaltenes Enter läuft nicht durch die Liste.
    await list.first().getByRole("button", { name: "Restore" }).focus();
    for (let i = 0; i < 12; i++) { await page.keyboard.down("Enter"); await page.waitForTimeout(60); }
    await page.keyboard.up("Enter");
    await page.waitForTimeout(600);
    await expect(list).toHaveCount(2);
  });
});

test("Tabelle: Delete löscht die gewählten Zeilen, ein doppelter Klick auf New legt eine an", async ({ page }) => {
  await page.goto("/");
  await ready(page);
  const id = await command<string>(page, { op: "createDatabase", rows: 3, title: "Plants" });
  await page.goto("/#page-" + id);
  const rows = page.locator("[data-row-id]");
  await expect(rows.first()).toBeVisible();
  const total = await rows.count();
  await page.getByRole("button", { name: "New", exact: true }).first().dblclick();
  await expect(rows).toHaveCount(total + 1);
  await page.waitForTimeout(400);
  await expect(rows).toHaveCount(total + 1);
  // Zeilen wählen, dann Delete: Die Zeilen gehen, nicht nur der Text in der Zelle.
  await page.keyboard.press("Escape");
  await page.locator(".dbui-cell.title").first().click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+a");
  await expect(page.getByTestId("selection-bar")).toContainText(`${total + 1} selected`);
  await page.keyboard.press("Delete");
  await expect(rows).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(rows).toHaveCount(total + 1);
});

test("Galerie: ein doppelter Klick auf New unter den Karten legt eine an", async ({ page }) => {
  await page.goto("/");
  await ready(page);
  const id = await command<string>(page, { op: "createDatabase", rows: 1, title: "Garden club" });
  await page.goto("/#page-" + id);
  await page.getByRole("button", { name: "Add view" }).click();
  await page.getByTestId("add-view-gallery").click();
  const cards = page.locator(".dbui-card[data-row-id]");
  await expect(cards).toHaveCount(1);
  await page.locator(".dbui-gallery-wrap .dbui-new-row").dblclick({ delay: 40 });
  await page.keyboard.type("Water the roses");
  await page.keyboard.press("Enter");
  await expect(cards.filter({ hasText: "Water the roses" })).toHaveCount(1);
  await expect(cards).toHaveCount(2);
});

stored("Aufgaben: Neuladen direkt nach New task lässt keine leere Aufgabe stehen, eine getippte bleibt", async ({ page }) => {
  await page.goto("/#tasks");
  await ready(page);
  const rows = page.locator("[data-row-id]");
  const add = page.getByRole("button", { name: "New task", exact: true }).first();
  await add.click();
  await expect(rows).toHaveCount(1);
  await page.waitForTimeout(400);
  await page.reload();
  await ready(page);
  await expect(add).toBeVisible();
  await page.waitForTimeout(1200);
  await expect(rows).toHaveCount(0);
  await add.click();
  await expect(rows).toHaveCount(1);
  await page.waitForTimeout(400);
  await page.keyboard.type("Water the beans");
  await page.reload();
  await ready(page);
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Water the beans");
});

/** Datenbank mit 60 Zeilen als Liste, Galerie oder Board, auf Wunsch in eine Seite eingebettet. */
async function beds(page: Page, type: "list" | "gallery" | "board", inline = false) {
  await page.goto("/");
  await ready(page);
  const host = await page.evaluate(async ([type, inline]) => {
    interface Store { blocks: Map<string, { props: { databaseID: string } }>; databases: Map<string, { properties: object[] }>; views: Map<string, { id: string; databaseID: string }>; transact(label: string, f: (tx: { put(r: object): void }) => void): void }
    const c = (globalThis as unknown as { __based: { client: { command(c: object): Promise<string>; openPage(id: string): Promise<{ store: Store }> } } }).__based.client;
    const id = await c.command({ op: "createDatabase", rows: 0, title: "Beds" }), { store } = await c.openPage(id);
    const databaseID = store.blocks.get(id)!.props.databaseID, db = store.databases.get(databaseID)!, view = [...store.views.values()].find((v) => v.databaseID === databaseID)!;
    const shape = { ...view, type, ...(type === "board" ? { groupBy: { propertyID: "stage" } } : {}) };
    store.transact("Seed", (tx) => {
      tx.put({ kind: "database", data: { ...db, properties: [...db.properties, { id: "stage", name: "Stage", type: "select", options: [{ id: "a", name: "Open", color: "blue" }] }] } });
      tx.put({ kind: "view", data: shape });
      for (let i = 0; i < 60; i++) tx.put({ kind: "block", data: { id: crypto.randomUUID(), type: "page", parent: "d:" + databaseID, sk: "z" + String(i).padStart(4, "0"), text: "Row " + String(i + 1).padStart(3, "0"), values: { stage: { select: { _0: "a" } } }, createdAt: 1, updatedAt: 1 } });
    });
    if (!inline) return id;
    const page = await c.command({ op: "createPage", title: "Garden" }), { store: s } = await c.openPage(page), blockID = crypto.randomUUID();
    s.transact("Embed", (tx) => {
      tx.put({ kind: "view", data: { ...shape, id: crypto.randomUUID(), blockID } });
      tx.put({ kind: "block", data: { id: blockID, type: "databaseInline", parent: "b:" + page, sk: "m", props: { databaseID }, createdAt: 1, updatedAt: 1 } });
    });
    return page;
  }, [type, inline] as const);
  await page.goto("/#page-" + host);
  const area = inline ? page.locator(".shell-database.inline") : page.getByTestId("database-view");
  await expect(area.locator("[data-row-id]").first()).toBeVisible();
  return area;
}

for (const type of ["list", "gallery", "board"] as const) test(`${type}: New bei offener Suche schließt die Suche und öffnet den Namen der neuen Zeile`, async ({ page }) => {
  const area = await beds(page, type), rows = area.locator("[data-row-id]");
  await area.getByRole("button", { name: "Search", exact: true }).click();
  await page.keyboard.type("Row 00");
  await expect(rows).toHaveCount(9);
  await area.locator(".dbui-new-row").first().click();
  await expect(page.locator(".dbui-popover :is(input, textarea)")).toBeFocused();
  await page.keyboard.type("Water the roses");
  await page.keyboard.press("Enter");
  await expect(rows.filter({ hasText: "Water the roses" })).toHaveCount(1);
  await expect(rows.filter({ hasText: "Untitled" })).toHaveCount(0);
});

for (const [type, inline] of [["list", true], ["gallery", true], ["gallery", false]] as const) test(`${type}${inline ? " in einer Seite" : ""}: ein doppelter Klick auf New bei vielen Zeilen trifft nur New`, async ({ page }) => {
  const area = await beds(page, type, inline), rows = area.locator("[data-row-id]"), add = area.locator(".dbui-new-row").last();
  // Ans Ende rollen: „New“ steht unter der letzten Zeile.
  await rows.first().hover();
  await expect(async () => { if (!inline) await page.mouse.wheel(0, 3000); await expect(add).toBeVisible({ timeout: 100 }); }).toPass();
  await add.scrollIntoViewIfNeeded();
  const url = page.url();
  await add.dblclick({ delay: 40 });
  await expect(page.locator(".dbui-popover :is(input, textarea)")).toBeFocused();
  await page.waitForTimeout(600);
  await page.keyboard.type("Water the roses");
  await page.keyboard.press("Enter");
  await expect(rows.filter({ hasText: "Water the roses" })).toHaveCount(1);
  await expect(rows.filter({ hasText: "Untitled" })).toHaveCount(0);
  expect(page.url()).toBe(url);
  await expect(page.getByTestId("row-peek")).toHaveCount(0);
});
