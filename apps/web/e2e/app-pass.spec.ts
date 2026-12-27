// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

// Durchgang der ganzen App mit erfundenen Daten (26. 12. 2026): je Fehler, der dabei auffiel, ein Test.
// Fotos (BASED_SHOTS=<ordner>): app-pass-<zustand>-<theme>-<breite>.png.

const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }];
type Client = { command(c: unknown): Promise<string>; customers(q: unknown): Promise<unknown> };

async function ready(page: Page, hash = "") {
  await page.goto("/" + hash);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}
const command = (page: Page, c: unknown) =>
  page.evaluate((q) => (globalThis as unknown as { __based: { client: Client } }).__based.client.command(q), c);
const customers = (page: Page, c: unknown) =>
  page.evaluate((q) => (globalThis as unknown as { __based: { client: Client } }).__based.client.customers(q), c);

async function shots(page: Page, name: string) {
  if (!process.env.BASED_SHOTS) return;
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    for (const size of SIZES) {
      await page.setViewportSize(size);
      await page.waitForTimeout(250);
      await page.screenshot({ path: `${process.env.BASED_SHOTS}/app-pass-${name}-${theme}-${size.width}.png` });
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize(SIZES[0]!);
}

async function database(page: Page) {
  await ready(page);
  const id = await command(page, { op: "createDatabase", rows: 3, title: "Budget" });
  await page.goto("/#page-" + id);
  const db = page.locator(".shell-database.full");
  await expect(db.getByRole("columnheader", { name: /Name/ }).first()).toBeVisible();
  return db;
}
async function addColumn(page: Page, type: string, name: string) {
  const db = page.locator(".shell-database.full");
  await db.getByRole("button", { name: "Add property" }).click();
  await page.getByTestId("type-" + type).click();
  await expect(page.getByLabel("Property name")).toBeFocused();
  await page.keyboard.type(name);
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Property name")).toHaveCount(0);
  await expect(db.getByRole("columnheader", { name })).toBeVisible();
}
const cell = (page: Page, row: number, column: number) =>
  page.locator(".shell-database.full").getByRole("row").nth(row + 1).getByRole("gridcell").nth(column);

test("Neue Spalte: das Getippte wird ihr Name, nicht der Name der ersten Zeile", async ({ page }) => {
  const db = await database(page);
  await cell(page, 0, 1).dblclick();
  await page.keyboard.type("Chairs");
  await page.keyboard.press("Enter");
  await expect(cell(page, 0, 1)).toContainText("Chairs");
  await db.getByRole("button", { name: "Add property" }).click();
  await page.getByTestId("type-number").click();
  await expect(page.getByLabel("Property name")).toBeFocused();
  await shots(page, "new-column");
  await page.keyboard.type("Cost");
  await page.keyboard.press("Enter");
  await expect(db.getByRole("columnheader", { name: "Cost" })).toBeVisible();
  await expect(cell(page, 0, 1)).toContainText("Chairs");
});

test("Zahlen mit Komma bleiben, was sie sind", async ({ page }) => {
  const db = await database(page);
  await addColumn(page, "number", "Cost");
  const at = await db.getByRole("columnheader").evaluateAll((all) => all.findIndex((h) => h.textContent?.includes("Cost")));
  for (const [row, typed, shown] of [[0, "2,5", "2.5"], [1, "1.234,5", "1234.5"]] as const) {
    await cell(page, row, at).dblclick();
    await page.keyboard.type(typed);
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await cell(page, row, at).innerText()).replace(/,(?=\d{3}\b)/g, "").trim()).toBe(shown);
  }
});

test("Uhrzeit einer Datumszelle: die getippte Zeit gilt, nicht die halbe Stunde aus der Liste", async ({ page }) => {
  const db = await database(page);
  await addColumn(page, "date", "Due");
  const at = await db.getByRole("columnheader").evaluateAll((all) => all.findIndex((h) => h.textContent?.includes("Due")));
  await cell(page, 0, at).dblclick();
  await page.getByRole("button", { name: "Today", exact: true }).click();
  if (await page.getByLabel("Include time").count() === 0) await cell(page, 0, at).dblclick();
  await page.getByLabel("Include time").check();
  const time = page.locator('input[data-field="time"]').first();
  await time.click();
  await time.selectText();
  await page.keyboard.type("14:07");
  await page.keyboard.press("Enter");
  await expect(cell(page, 0, at)).toContainText(/14:07|2:07/);
});

test("Enter mitten im Titel ist ein Schritt: Rückgängig bringt den ganzen Titel zurück", async ({ page }) => {
  await ready(page);
  await page.keyboard.press("ControlOrMeta+Alt+n");
  const title = page.getByLabel("Page title", { exact: true });
  await expect(title).toBeFocused();
  await title.fill("Summer party in the garden");
  await title.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(12, 12));
  await title.press("Enter");
  await expect(title).toHaveValue("Summer party");
  const body = page.locator(".page-body .bx2-editor");
  await expect(body).toContainText("in the garden");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(title).toHaveValue("Summer party in the garden");
  await expect(body).not.toContainText("in the garden");
});

test("Doppelklick ins Wochenraster legt den Termin am angeklickten Tag an", async ({ page }) => {
  await ready(page, "#calendar");
  await expect(page.getByTestId("area-topbar").getByRole("button", { name: "New event" })).toBeEnabled();
  const columns = page.getByTestId("calendar-screen").locator(".cal-hours");
  await expect(columns.first()).toBeVisible();
  // Ein Tag in der Mitte: beim Schmalerwerden rückt dort ein anderer unter die Maus.
  await expect(columns).toHaveCount(7);
  const box = (await columns.nth(2).boundingBox())!, grid = (await page.locator(".cal-scroll").boundingBox())!;
  const x = box.x + box.width / 2, y = grid.y + grid.height * 0.6;
  await page.mouse.click(x, y);
  const date = page.getByTestId("event-dialog").getByLabel("Date", { exact: true });
  const picked = await date.inputValue();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("event-dialog")).toHaveCount(0);
  await page.waitForTimeout(600);
  await page.mouse.dblclick(x, y, { delay: 40 });
  await expect(date).toHaveValue(picked);
});

test("Idee ohne Regel am Server: „Move to…“ legt sie von Hand ab", async ({ page }) => {
  await ready(page, "#notifications");
  await expect(page.getByTestId("notifications-empty")).toBeVisible();
  await command(page, { op: "createPage", title: "Garden plans" });
  await page.keyboard.press("q");
  await expect(page.getByLabel("Note or link")).toBeFocused();
  await page.keyboard.type("Plant beans next to the fence");
  await page.keyboard.press("ControlOrMeta+Enter");
  const detail = page.getByTestId("notifications-detail");
  await shots(page, "idea-move");
  await detail.getByRole("button", { name: "Move to…" }).click();
  const dialog = page.getByRole("dialog").last();
  await dialog.getByRole("option", { name: /Garden plans/ }).or(dialog.getByRole("button", { name: /Garden plans/ })).first().click();
  await expect(page.getByTestId("notifications-empty")).toBeVisible();
});

test("Personenliste neben dem Chat: der Name bleibt lesbar", async ({ page }) => {
  await ready(page, "#customers");
  await customers(page, { op: "seed", companies: 5, long: true });
  await page.goto("/#customers-people");
  const list = page.getByTestId("customers-screen").locator(".cust-list").first();
  await expect(list.locator(".row strong").first()).toBeVisible();
  await page.keyboard.press("ControlOrMeta+j");
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await expect.poll(() => list.locator(".row strong").first().evaluate((el) => el.getBoundingClientRect().width)).toBeGreaterThan(80);
  }
  await shots(page, "people-chat");
});
