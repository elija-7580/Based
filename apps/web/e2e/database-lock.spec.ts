// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test, type Page } from "@playwright/test";
import { focusEditorEnd } from "./editor-helpers.js";
import { act, openShell, part, type Shell } from "./native-shell.js";

const command = (page: Page, c: unknown) => page.evaluate(q => (window as unknown as Shell).__based.client.command(q), c);
async function open(page: Page, inline = false) {
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const id = await command(page, inline ? { op: "createPage", title: "Notes" } : { op: "createDatabase", title: "Reading list", rows: 1 });
  await page.goto("/#page-" + id);
  if (inline) {
    await focusEditorEnd(page);
    await page.keyboard.type("/database");
    await page.getByRole("option", { name: "Database", exact: true }).click();
    await page.getByLabel("Database title").fill("Reading list");
  }
  await expect(page.getByTestId("database-view")).toBeVisible();
  return id;
}

async function toggleLock(page: Page, locked: boolean) {
  await page.getByRole("button", { name: "View settings" }).click();
  await page.getByRole("menuitem", { name: "Lock database" }).click();
  await expect(page.getByLabel("View name", { exact: true })).toBeEnabled({ enabled: !locked });
  await page.keyboard.press("Escape");
}

/** Ob der Seitenbaum dieses Fensters schon weiß, dass der Name gesperrt ist. */
const nameLocked = (page: Page, id: string) => page.evaluate((id) => {
  const { client } = (window as unknown as { __based: { client: { getState(): { outline?: { nodes: Record<string, { nameLocked?: true }> } } } } }).__based;
  return !!client.getState().outline?.nodes[id]?.nameLocked;
}, id);

test("Lock database schützt den Namen der Vollseite und lässt sich wieder ausschalten", async ({ page }) => {
  await open(page);
  const title = page.getByLabel("Page title");
  await expect(title).toBeEditable();
  await toggleLock(page, true);
  await expect(title).toBeVisible();
  await expect(title).not.toBeEditable();
  await toggleLock(page, false);
  await title.fill("Winter reading");
  await expect(page.getByRole("treeitem", { name: "Winter reading" })).toBeVisible();
});

test("Lock database schützt auch eingebettet denselben Namen beim Öffnen als Vollseite", async ({ page }) => {
  await open(page, true);
  await toggleLock(page, true);
  await expect(page.getByRole("heading", { name: "Reading list" })).toBeVisible();
  await expect(page.getByLabel("Database title")).toHaveCount(0);
  await page.getByRole("button", { name: "Open as full page" }).click();
  await expect(page.getByLabel("Page title")).toHaveValue("Reading list");
  await expect(page.getByLabel("Page title")).not.toBeEditable();
  await toggleLock(page, false);
  await expect(page.getByLabel("Page title")).toBeEditable();
});

test("Lock database entfernt Rename im Seitenbaum, Entsperren bringt es zurück", async ({ page }) => {
  await open(page);
  const row = page.getByRole("treeitem", { name: "Reading list" });
  const rename = page.getByRole("menuitem", { name: "Rename", exact: true });
  await toggleLock(page, true);
  await row.click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Copy link" })).toBeVisible();
  await expect(rename).toHaveCount(0);
  await page.keyboard.press("Escape");
  await toggleLock(page, false);
  await row.click({ button: "right" });
  await rename.click();
  await page.getByLabel("Page name").fill("Winter reading");
  await page.getByLabel("Page name").press("Enter");
  await expect(page.getByLabel("Page title")).toHaveValue("Winter reading");
});

test("Lock database in einem anderen Fenster nimmt beim Umbenennen im Seitenbaum nichts still weg", async ({ page }) => {
  const id = await open(page);
  const notes = await command(page, { op: "createPage", title: "Notes" });
  const other = await page.context().newPage();
  await other.goto("/#page-" + id);
  await expect(other.getByTestId("database-view")).toBeVisible();
  await page.goto("/#page-" + notes);
  const row = page.getByRole("treeitem", { name: "Reading list" }), field = page.getByLabel("Page name");
  await row.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
  await field.fill("Winter reading");
  await toggleLock(other, true);
  // Die Sperre ist in diesem Fenster angekommen, das offene Feld bleibt trotzdem stehen.
  await expect.poll(() => nameLocked(page, id as string)).toBe(true);
  await expect(field).toHaveValue("Winter reading");
  await expect(field).toBeFocused();
  await field.press("Enter");
  // Der Name bleibt länger stehen als ein gewöhnlicher Hinweis und steht der Seite dabei nicht im Weg.
  const note = page.getByTestId("kept-name");
  await expect(note).toContainText("Couldn’t rename to “Winter reading”");
  await expect(row).toBeVisible();
  // Entsperrt geht das Feld nicht von selbst wieder auf und fängt keine Eingaben ab.
  await toggleLock(other, false);
  const title = page.getByLabel("Page title");
  await title.click();
  await title.press("End");
  await expect.poll(() => nameLocked(page, id as string)).toBe(false);
  await page.keyboard.type(" abc");
  await expect(title).toHaveValue("Notes abc");
  await expect(field).toHaveCount(0);
  await expect(row).toBeVisible();
  await page.waitForTimeout(4500);
  await expect(note).toContainText("“Winter reading”");
  // Ein Hinweis mit „Undo“ geht vor, danach steht der Name wieder da.
  await page.getByRole("treeitem", { name: "Notes abc" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move to Trash" }).click();
  await expect(page.getByTestId("trash-toast").getByRole("button", { name: "Undo" })).toBeVisible();
  await expect(note).toBeHidden();
  await expect(page.getByTestId("trash-toast")).toHaveCount(0, { timeout: 15_000 });
  await expect(note).toBeVisible();
  // Auch eine Meldung von Based selbst (z. B. zum Speicher) steht nicht hinter dem Namen.
  await page.evaluate(() => (window as unknown as { __based: { client: { showNotice(text: string): void } } }).__based.client.showNotice("Version history is kept in memory only."));
  const notice = page.getByTestId("app-notice");
  await expect(notice).toBeVisible();
  await expect(note).toBeHidden();
  await notice.getByRole("button", { name: "Dismiss" }).click();
  await expect(note).toBeVisible();
  await note.getByRole("button", { name: "Dismiss" }).click();
  await expect(note).toHaveCount(0);
});

test("Lock database weist ein Umbenennen im Worker auch ohne erwarteten Namen ab", async ({ page }) => {
  const id = await open(page);
  await toggleLock(page, true);
  for (const extra of [{}, { expectedTitle: "Reading list" }]) {
    expect(await command(page, { op: "rename", id, title: "Winter reading", ...extra })).toBe(false);
  }
  await expect(page.getByLabel("Page title")).toHaveValue("Reading list");
});

test("Lock database sperrt das Umbenennen am Telefon, auch bei schon offenem Blatt", async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 874 });
  await openShell(page);
  const id = await command(page, { op: "createDatabase", title: "Reading list", rows: 1 });
  await page.goto("/#page-" + id);
  const canRename = async () => (await part(page, "list"))?.["renames"];
  const menu = () => page.evaluate(() => {
    const shell = window as unknown as Shell;
    const more = shell.bars?.actions.find(a => a.label === "Page menu");
    if (!more) return [];
    return (shell.basedBars!["menu"]!(more.id) as { label?: string }[]).map(item => item.label);
  });
  await expect.poll(canRename).toBe(true);
  await expect.poll(menu).toContain("Rename…");
  await act(page, "list", "rename");
  await expect.poll(async () => (await part(page, "form"))?.title).toBe("Rename database");
  await act(page, "form", "set", "name", "Winter reading");
  // Die Sperre kommt von einem anderen Fenster, während das Feld offen ist.
  const lock = (locked: boolean) => page.evaluate(async ({ id, locked }) => {
    type Store = { databases: Map<string, { blockID: string }>; transact(n: string, f: (tx: { put(r: unknown): void }) => void): void };
    const { store } = await (window as unknown as { __based: { client: { openPage(id: string): Promise<{ store: Store }> } } }).__based.client.openPage(id);
    const db = [...store.databases.values()].find(d => d.blockID === id)!;
    store.transact("Lock database", tx => tx.put({ kind: "database", data: { ...db, locked } }));
  }, { id, locked });
  await lock(true);
  await expect.poll(canRename).toBeUndefined();
  await act(page, "form", "save");
  await expect.poll(async () => (await part(page, "form"))?.["error"]).toContain("can’t be edited now");
  await act(page, "form", "close");
  await expect.poll(async () => (await part(page, "list"))?.title).toBe("Reading list");
  await expect.poll(menu).toContain("Copy link");
  await expect.poll(menu).not.toContain("Rename…");
  await lock(false);
  await expect.poll(menu).toContain("Rename…");
  await expect.poll(canRename).toBe(true);
});
