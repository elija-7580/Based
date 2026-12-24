import { createFromMenu } from "./create-from-menu.js";
import { expect, test, type Page } from "@playwright/test";
import { expectEditable, focusEditorEnd, seedRows } from "./editor-helpers.js";

// BSD-255: Inline-Datenbanken ruhig wie in Notion – kein eigener senkrechter Scroller in der Tabelle, „Load more“,
// Werkzeuge erst beim Überfahren, „Open as full page“. Screenshots (hell/dunkel) nur mit BASED_SCREENSHOTS=1 in Chromium.

const SHOTS = process.env.BASED_SCREENSHOTS === "1";

async function ready(page: Page) {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}

/** Seite mit Text, Inline-Datenbank (40 Zeilen) und Text danach. */
async function setup(page: Page) {
  await page.getByRole("button", { name: "Home" }).click();
  await createFromMenu(page, "New page");
  await expectEditable(page);
  await focusEditorEnd(page);
  await page.keyboard.type("Notes before the table.");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/database");
  await page.getByRole("option", { name: "Database", exact: true }).click();
  const db = page.locator(".shell-database.inline");
  await expect(db.getByRole("columnheader", { name: /Name/ }).first()).toBeVisible();
  // Abnahme F4: die neue Datenbank ist gleich zu benennen – der Fokus steht im Titel, nicht im Leeren.
  await expect(db.getByLabel("Database title")).toBeFocused();
  await seedRows(page);
  return { db };
}

/** Zeilen direkt in die Seiten-Replik schreiben (wie es die Tabelle tut), schneller als 25 Klicks. */
async function addRows(page: Page, n: number) {
  await page.evaluate(async (count) => {
    interface Tx { put(r: unknown): void }
    interface Store { blocks: Map<string, { id: string; type: string; props?: { databaseID?: string } }>; children(p: string): string[]; transact(n: string, f: (tx: Tx) => void): void }
    const b = (globalThis as unknown as { __based: { client: { openPage(id: string): Promise<{ store: Store }> } } }).__based;
    const pageID = location.hash.replace(/^#page-/, "");
    const { store } = await b.client.openPage(pageID);
    const inline = [...store.blocks.values()].find((x) => x.type === "databaseInline")!;
    const dbID = inline.props!.databaseID!;
    const now = (Date.now() - 978_307_200_000) / 1000;
    store.transact("Seed", (tx) => {
      for (let i = 0; i < count; i++) tx.put({ kind: "block", data: { id: crypto.randomUUID(), type: "page", parent: "d:" + dbID, sk: "z" + String(i).padStart(4, "0"), text: "Row " + (i + 1), createdAt: now, updatedAt: now } });
    });
  }, n);
}

test("Inline-Tabelle: keine eigene Bildlaufleiste, Load more, Werkzeuge beim Überfahren, Open as full page", { tag: "@smoke" }, async ({ page, browserName }) => {
  await ready(page);
  const { db } = await setup(page);
  const rows = db.locator(".dbui-vrow[data-row-id]");
  await addRows(page, 25);
  // 3 Beispielzeilen + 25 neue = 28: 25 sichtbar, Load more für 3
  await expect(rows).toHaveCount(25);
  const more = db.getByRole("button", { name: /Load more/ });
  await expect(more).toContainText("3 of 3");
  // Kein senkrechter Scroller in der Tabelle: Inhalt so hoch wie sichtbar
  const scroll = db.getByTestId("table-scroll");
  const [sh, ch, oy] = await scroll.evaluate((el) => [el.scrollHeight, el.clientHeight, getComputedStyle(el).overflowY]);
  expect(oy).toBe("hidden");
  expect(sh - ch).toBeLessThan(4);
  await more.click();
  await expect(rows).toHaveCount(28);
  await expect(more).toHaveCount(0);
  // Werkzeuge gedimmt, beim Überfahren voll (Entscheidung 14. 11.). Der Fokus steht nach dem Einfügen im Titel der
  // Datenbank; mit Fokus bleiben die Werkzeuge voll, deshalb zuerst in den Text davor.
  await page.getByText("Notes before the table.").click();
  await page.locator(".page-title").hover();
  await expect(db.locator(".dbui-actions")).toHaveCSS("opacity", "0.45");
  await db.hover();
  await expect(db.locator(".dbui-actions")).toHaveCSS("opacity", "1");
  if (SHOTS && browserName === "chromium") {
    await page.locator(".page-title").scrollIntoViewIfNeeded();
    await db.hover();
    for (const theme of ["light", "dark"] as const) {
      // Über den Umschalter der App (⇧⌘L), damit auch das Astryx-Theme mitgeht.
      if ((await page.evaluate(() => document.documentElement.dataset.theme)) !== theme) await page.keyboard.press("ControlOrMeta+Shift+l");
      await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);
      await page.waitForTimeout(400);
      await page.screenshot({ path: `../../docs/design/screens/web-db-inline-table-${theme}.png` });
    }
    await page.keyboard.press("ControlOrMeta+Shift+l");
  }
  // Als ganze Seite öffnen
  await db.getByRole("button", { name: "Open as full page" }).click();
  await expect(page.locator(".shell-database.full")).toBeVisible();
  await expect(page.locator(".shell-database.full .dbui-vrow[data-row-id]").first()).toBeVisible();
  await expect(page.locator(".shell-database.full").getByRole("button", { name: /Load more/ })).toHaveCount(0);
});

// BSD-255 Teil 2: Liste, Galerie und Board inline wachsen mit der Seite (keine feste Höhe, kein eigener senkrechter
// Scroller), „Load more“ für die Liste/Galerie und je Board-Spalte.
for (const type of ["list", "gallery", "board"] as const) {
  test(`Inline-${type}: wächst mit der Seite, Load more`, async ({ page, browserName }) => {
    await ready(page);
    const { db } = await setup(page);
    await addRows(page, 30);
    await db.hover();
    await db.getByRole("button", { name: "Add view" }).click();
    // per Tastatur: in WebKit liegt das Menü unter dem Seitenende und ist nicht klickbar, ohne zu scrollen
    await page.getByTestId(`add-view-${type}`).focus();
    await page.keyboard.press("Enter");
    const body = db.locator(`.dbui-body[data-view-type="${type}"]`);
    await expect(body).toBeVisible();
    const items = type === "list" ? db.locator(".dbui-list-row") : db.locator(".dbui-card[data-row-id]");
    // 3 Beispielzeilen + 30 = 33: 25 sichtbar
    await expect(items).toHaveCount(25);
    // kein eigener senkrechter Scroller: der Inhalt passt in die Fläche
    const [sh, ch] = await body.evaluate((el) => [el.scrollHeight, el.clientHeight]);
    expect(sh - ch).toBeLessThan(4);
    const more = db.getByRole("button", { name: /Load more/ }).first();
    await expect(more).toContainText("8 of 8");
    if (SHOTS && browserName === "chromium") {
      // Schreibmarke zurück in den Text, damit der Datenbank-Block nicht als ausgewählt (blau) erscheint
      await page.getByText("Notes before the table.").click();
      await page.mouse.move(10, 450);
      for (const theme of ["light", "dark"] as const) {
        if ((await page.evaluate(() => document.documentElement.dataset.theme)) !== theme) await page.keyboard.press("ControlOrMeta+Shift+l");
        await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);
        await page.waitForTimeout(400);
        await page.screenshot({ path: `../../docs/design/screens/web-db-inline-${type}-${theme}.png` });
      }
      await page.keyboard.press("ControlOrMeta+Shift+l");
    }
    await more.click();
    await expect(items).toHaveCount(33);
  });
}

// Inline-Liste ohne Datenbank-Gerüst (14. 11.): Titel je Ansicht ausblendbar („Show database title“), Zeilen ohne
// Tabellenlinien mit Seiten-Icon, Werkzeugleiste ohne Linie und erst beim Überfahren sichtbar.
test("Inline-Liste: Titel ausblenden, keine Tabellenlinien", async ({ page, browserName }) => {
  await ready(page);
  const { db } = await setup(page);
  await db.hover();
  await db.getByRole("button", { name: "View settings" }).click();
  const settings = page.locator(".dbui-view-settings");
  await settings.getByRole("menuitem", { name: "Layout" }).click();
  await settings.getByRole("radio", { name: "List" }).click();
  await expect(db.locator('.dbui-body[data-view-type="list"]')).toBeVisible();
  await settings.getByText("Show database title").click();
  await page.keyboard.press("Escape");
  await expect(db.getByRole("textbox", { name: "Database title" })).toHaveCount(0);
  const row = db.locator(".dbui-list-row").first();
  await expect(row).toBeVisible();
  await expect(row).toHaveCSS("border-bottom-width", "0px");
  await expect(row.locator(".dbui-list-icon")).toBeVisible();
  await page.getByText("Notes before the table.").click();
  await page.mouse.move(10, 450);
  await expect(db.locator(".dbui-toolbar")).toHaveCSS("opacity", "0");
  await expect(db.locator(".dbui-toolbar")).toHaveCSS("border-bottom-width", "0px");
  if (SHOTS && browserName === "chromium") {
    for (const theme of ["light", "dark"] as const) {
      if ((await page.evaluate(() => document.documentElement.dataset.theme)) !== theme) await page.keyboard.press("ControlOrMeta+Shift+l");
      await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);
      await page.waitForTimeout(400);
      await page.screenshot({ path: `../../docs/design/screens/web-db-inline-list-untitled-${theme}.png` });
    }
    await page.keyboard.press("ControlOrMeta+Shift+l");
  }
  await db.hover();
  await expect(db.locator(".dbui-toolbar")).toHaveCSS("opacity", "1");
  // Wieder einschalten: Titel zurück
  await db.getByRole("button", { name: "View settings" }).click();
  await settings.getByRole("menuitem", { name: "Layout" }).click();
  await settings.getByText("Show database title").click();
  await page.keyboard.press("Escape");
  await expect(db.getByRole("textbox", { name: "Database title" })).toBeVisible();
});

// 24.12.2026 (Elijá, Mac-App): beim Überfahren zeigten alle Zeilen einer Tabelle zugleich Kästchen, Griff, „Open“ und
// Werkzeuge. Die Werkzeuge hängen an der einen Zeile unter dem Zeiger (`data-hot`), nie an mehreren.
test("nur die Zeile unter dem Zeiger zeigt Kästchen, Griff, „Open“ und Werkzeuge", async ({ page }) => {
  await ready(page);
  const { db } = await setup(page);
  const rows = db.locator(".dbui-vrow[data-row-id]");
  await expect(rows).toHaveCount(3);
  const shown = () => rows.evaluateAll((els) => els.map((row) => {
    const style = (q: string) => { const el = row.querySelector(q); return el ? getComputedStyle(el) : undefined; };
    return [style(".dbui-row-check")?.opacity === "1", style(".dbui-row-handle")?.opacity === "1", style(".dbui-open-btn")?.display !== "none", style(".dbui-row-tools-in")?.opacity === "1"].filter(Boolean).length;
  }));
  await page.mouse.move(5, 5);
  await expect.poll(shown).toEqual([0, 0, 0]);
  // Von Zeile zu Zeile: die vorige gibt alles wieder ab.
  for (const [i, want] of [[0, [4, 0, 0]], [1, [0, 4, 0]], [2, [0, 0, 4]], [1, [0, 4, 0]]] as const) {
    await rows.nth(i).hover();
    await expect(db.locator(".dbui-vrow[data-hot]")).toHaveCount(1);
    await expect.poll(shown).toEqual(want);
  }
  // Auch das Kästchen im Rand links gehört zur Zeile.
  await rows.nth(0).locator(".dbui-row-check").hover();
  await expect(rows.nth(0)).toHaveAttribute("data-hot", "");
  // Zeiger aus der Tabelle: keine Zeile zeigt mehr etwas (die mit der aktiven Zelle behielte nur ihre Werkzeuge).
  await page.mouse.move(5, 5);
  await expect(db.locator(".dbui-vrow[data-hot]")).toHaveCount(0);
  await expect.poll(shown).toEqual([0, 0, 0]);
});
