// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Abnahme „Datenbanken und Seiten“ (22.12.2026, Punkte F1–F5, G-1 bis G-3): was beim Durchspielen wie ein Nutzer
// auffiel und behoben wurde, hier einmal im Browser.
//  - Notion-Export (Markdown & CSV und HTML, ZIP im ZIP): verknüpfte Ansichten zeigen die Zeilen der Quelle statt
//    leerer oder doppelter Datenbanken, die leeren Datenbanken einer Vorlagenseite heißen wie in Notion.
//  - Inline-Datenbank über „/database“: der Titel hat den Fokus, Enter beginnt die erste Zeile.
//  - Blockmenü einer Datenbank ohne „Color“, Zeilen- und Seitenmenü ohne „Update rows…“ (JSON-Feld).
//  - E-Mail-Zelle öffnet ohne Fehler.
//  - Eine Erwähnung eines Mail-Gesprächs steht dort unter „Connected“.
import { expect, test, type Page } from "@playwright/test";
import { installMailFake } from "./mail-fake.js";
import { htmlExport, labWorld, markdownExport, nestedZip } from "../../../packages/core/test/fixtures/notion-real-export.js";

type Based = { client: { command(c: unknown): Promise<string>; customers(q: unknown): Promise<{ id: string }>; openPage(id: string): Promise<{ store: Store }> } };
interface Tx { put(r: unknown): void }
interface Store { blocks: Map<string, { props?: { databaseID?: string } }>; databases: Map<string, { properties: unknown[] }>; transact(n: string, f: (tx: Tx) => void): void }

async function ready(page: Page, hash = "") {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/" + hash);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30_000 });
}

async function importExport(page: Page, zip: Uint8Array) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "General", exact: true }).click();
  await page.getByRole("button", { name: "Import…" }).click();
  const dialog = page.getByRole("dialog", { name: "Import" });
  await dialog.getByLabel("Choose files to import").setInputFiles({ name: "Export-0a1b2c3d-1111-4222-8333-444455556666.zip", mimeType: "application/zip", buffer: Buffer.from(zip) });
  await expect(dialog.getByTestId("import-summary")).toContainText("7 databases, 20 rows", { timeout: 60_000 });
  // Was der Export nicht hergibt, steht im Bericht statt zu überraschen.
  await expect(dialog).toContainText("linked database views show all rows of the source database");
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("tree", { name: "Pages" })).toBeVisible();
}

/** Inline-Datenbanken der offenen Seite: Titel und Zahl der Zeilen. */
async function inlineDatabases(page: Page): Promise<Record<string, string>> {
  const dbs = page.locator(".shell-database.inline");
  const out: Record<string, string> = {};
  for (let i = 0; i < await dbs.count(); i++) {
    const db = dbs.nth(i);
    out[await db.getByLabel("Database title").inputValue()] = (await db.getByLabel("Pages in view").innerText()).trim();
  }
  return out;
}

for (const format of ["Markdown & CSV", "HTML"] as const) {
  test(`Notion-Export (${format}): verknüpfte Ansichten zeigen die Quelle, Vorlagen-Datenbanken bleiben leer und benannt`, async ({ page }) => {
    test.setTimeout(120_000);
    await ready(page);
    const style = { folderIDs: true, viewCSV: true };
    await importExport(page, nestedZip(format === "HTML" ? htmlExport(labWorld(), style) : markdownExport(labWorld(), style)));
    const tree = page.getByRole("tree", { name: "Pages" });
    // Keine Datenbank doppelt, keine nach ihrer Datei benannt („Untitled 2f46…“).
    await expect(tree.getByRole("treeitem", { name: "Projects", exact: true })).toHaveCount(1);
    await expect(tree.getByRole("treeitem", { name: /Untitled|[0-9a-f]{32}/ })).toHaveCount(0);

    // Vorlagenseite: die verknüpfte Ansicht zeigt die sechs Projekte, die beiden eigenen Datenbanken sind leer.
    await tree.getByRole("treeitem", { name: "_Project Name_", exact: true }).click();
    await expect(page.locator(".shell-database.inline")).toHaveCount(3);
    await expect.poll(() => inlineDatabases(page)).toEqual({ Projects: "6", Experiments: "0", "Lab Journal": "0" });
    const linked = page.locator(".shell-database.inline").first();
    await expect(linked.locator("[data-row-id]")).toHaveCount(6);

    // Startseite: Aufgaben mit Relation auf ein Projekt, verknüpfte Ansicht der Projekte.
    await tree.getByRole("treeitem", { name: "Lab HQ", exact: true }).click();
    await expect.poll(() => inlineDatabases(page)).toEqual({ Tasks: "5", Projects: "6" });

    // Quelle: Zeileninhalt, Relationen in beide Richtungen, Status, Datei.
    await tree.getByRole("treeitem", { name: "Projects", exact: true }).click();
    const view = page.locator(".shell-database.full");
    await expect(view.getByLabel("Pages in view")).toHaveText("6");
    // HTML kennt Personen: der Name steht ohne den Anfangsbuchstaben des Bildchens da (nicht „EElija Friedrich“).
    if (format === "HTML") expect(await view.locator(".dbui-person").first().evaluate((el) => el.lastChild?.textContent)).toBe("Elija Friedrich");
    await view.getByText("Alpha", { exact: true }).first().hover();
    await page.getByRole("button", { name: "Open Alpha" }).first().click();
    const peek = page.getByTestId("row-peek");
    await expect(peek).toContainText("Alpha row body: measure the baseline before the grant deadline.");
    for (const task of ["Buy reagents", "Compare suppliers", "Place order"]) await expect(peek).toContainText(task);
    await expect(peek).toContainText("PCR run 1");
    await expect(peek).toContainText("protocol.pdf");
    // Unterseite und Datenbank in der Zeile
    await expect(peek).toContainText("Alpha budget notes");
    await expect(peek).toContainText("Baseline");
  });
}

/** Neue Seite mit einer Zeile Text und einer Inline-Datenbank über „/database“. */
async function pageWithDatabase(page: Page) {
  const id = await page.evaluate(() => (globalThis as unknown as { __based: Based }).__based.client.command({ op: "createPage", title: "Project page" }));
  await page.goto("/#page-" + id);
  await page.getByTestId("block-editor").getByTestId("block-editor-tail").click();
  await page.keyboard.type("Notes before the table.");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/database");
  await page.getByRole("option", { name: "Database", exact: true }).click();
  const db = page.locator(".shell-database.inline");
  await expect(db.getByRole("columnheader", { name: /Name/ }).first()).toBeVisible();
  return db;
}

test("Inline-Datenbank: nach „/database“ gleich benennen, Enter beginnt die erste Zeile", async ({ page }) => {
  await ready(page);
  const db = await pageWithDatabase(page);
  const title = db.getByLabel("Database title");
  await expect(title).toBeFocused();
  await page.keyboard.type("Shopping");
  await expect(title).toHaveValue("Shopping");
  await page.keyboard.press("Enter");
  // Die erste Zeile ist angelegt und ihr Name wird bearbeitet: Tippen landet nicht im Leeren.
  await expect(page.getByRole("dialog", { name: "Edit Name" })).toBeVisible();
  await page.keyboard.type("Milk");
  await page.keyboard.press("Enter");
  await expect(db.locator("[data-row-id]")).toHaveCount(1);
  await expect(db.locator("[data-row-id]").first()).toContainText("Milk");
  // Mit Zeilen legt Enter im Titel keine weitere an.
  await title.click();
  await page.keyboard.press("Enter");
  await expect(title).not.toBeFocused();
  await expect(db.locator("[data-row-id]")).toHaveCount(1);
});

test("Blockmenü einer Datenbank: keine Textfarbe; Zeilen- und Seitenmenü ohne „Update rows…“", async ({ page }) => {
  await ready(page);
  const db = await pageWithDatabase(page);
  await page.getByText("Notes before the table.").click();
  const grips = page.getByRole("button", { name: "Drag to move, click for options" });
  // Textblock: Farbe gibt es weiter.
  await page.getByText("Notes before the table.").hover();
  await grips.first().click();
  const menu = page.getByTestId("block-menu");
  await expect(menu.getByRole("menuitem", { name: "Color" })).toBeVisible();
  await page.keyboard.press("Escape");
  // Datenbank: was dort steht, tut etwas – keine Farbe hinter Tabelle und Werkzeugen.
  await db.hover({ position: { x: 5, y: 20 } });
  await grips.nth(1).click();
  await expect(menu.getByRole("menuitem", { name: "Open as full page" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Duplicate" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Color" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Volle Datenbank: Seitenmenü und Zeilenmenü bieten kein JSON-Feld an.
  const full = await page.evaluate(() => (globalThis as unknown as { __based: Based }).__based.client.command({ op: "createDatabase", rows: 2, title: "Trips" }));
  await page.goto("/#page-" + full);
  const view = page.locator(".shell-database.full");
  await expect(view.getByRole("columnheader", { name: /Name/ }).first()).toBeVisible();
  await page.getByRole("button", { name: "Page menu", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: /Export/ })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: /Update rows/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await view.locator("[data-row-id]").first().click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: /Duplicate/ }).first()).toBeVisible();
  await expect(page.getByRole("menuitem", { name: /Update rows/ })).toHaveCount(0);
});

test("E-Mail-Zelle: der Editor öffnet ohne Fehler und übernimmt die Adresse", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await ready(page);
  const id = await page.evaluate(async () => {
    const b = (globalThis as unknown as { __based: Based }).__based;
    const blockID = await b.client.command({ op: "createDatabase", rows: 1, title: "Contacts" });
    const { store } = await b.client.openPage(blockID);
    const dbID = store.blocks.get(blockID)!.props!.databaseID!;
    const db = store.databases.get(dbID)!;
    store.transact("Seed", (tx) => tx.put({ kind: "database", data: { ...db, properties: [{ id: "title", name: "Name", type: "title" }, { id: "mail", name: "Email", type: "email" }] } }));
    return blockID;
  });
  await page.goto("/#page-" + id);
  const view = page.locator(".shell-database.full");
  // Zellen einer Zeile: Auswahl, Name, Email, Werkzeuge.
  const cell = view.locator("[data-row-id]").first().getByRole("gridcell").nth(2);
  await cell.click();
  const field = page.getByRole("dialog", { name: "Edit Email" }).getByRole("textbox");
  await expect(field).toBeFocused();
  await page.keyboard.type("ada@example.org");
  await page.keyboard.press("Enter");
  await expect(cell).toContainText("ada@example.org");
  expect(errors).toEqual([]);
});

test("Erwähnung eines Mail-Gesprächs steht am Gespräch unter „Connected“", async ({ page }) => {
  await page.addInitScript(installMailFake, { accounts: 1 as const });
  await ready(page, "#mail");
  const id = await page.evaluate(() => (globalThis as unknown as { __based: Based }).__based.client.command({ op: "createPage", title: "Trip notes" }));
  await page.goto("/#page-" + id);
  await page.getByTestId("block-editor").getByTestId("block-editor-tail").click();
  await page.keyboard.type("@Quarterly numbers");
  const option = page.getByTestId("mention-menu").getByRole("option", { name: /Quarterly numbers are in/ });
  await expect(option).toBeVisible({ timeout: 15_000 });
  await option.click();
  await expect(page.getByTestId("block-editor").locator('.bx2-mention[data-object^="based://mail/"]')).toHaveCount(1);

  await page.goto("/#mail");
  await page.getByText("Quarterly numbers are in").first().click({ button: "right" });
  await page.getByRole("menuitem", { name: "Connected…" }).click();
  const dialog = page.getByRole("dialog").filter({ hasText: "Connected" });
  await expect(dialog).toContainText("Trip notes");
  await expect(dialog).toContainText("Mentions this");
});
