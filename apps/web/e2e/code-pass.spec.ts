// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
import { areaMain } from "./area-more.js";
import { createFromMenu } from "./create-from-menu.js";
import { editorFields, expectEditable, focusEditorEnd } from "./editor-helpers.js";

// Durchsicht des ganzen Codes (26. 12. 2026): je schwerem Fehler, den man nur im Browser sieht, ein Test.

type Win = { __based: { client: { command(c: unknown): Promise<string>; assetPut(...a: unknown[]): Promise<unknown>; openPage(id: string): Promise<{ store: Store; close(): void }> } } };
interface Rec { id: string; type: string; text?: unknown; props?: Record<string, unknown> }
interface Store { blocks: Map<string, Rec>; children(p: string): string[]; transact(n: string, f: (tx: { put(r: unknown): void }) => void): void }

async function ready(page: Page, hash = "") {
  await page.goto("/" + hash);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}
const command = (page: Page, c: unknown) => page.evaluate((q) => (globalThis as unknown as Win).__based.client.command(q), c);
/** Texte und Typen der Blöcke einer Seite, wie gespeichert. */
const blocks = (page: Page, id: string) => page.evaluate(async (pageID) => {
  const r = await (globalThis as unknown as Win).__based.client.openPage(pageID);
  try {
    const plain = (t: unknown): string => (typeof t === "string" ? t : Array.isArray(t) ? t.map((x) => (x as { t: string }).t).join("") : "");
    return r.store.children("b:" + pageID).map((b) => r.store.blocks.get(b)!).map((b) => ({ type: b.type, text: plain(b.text), asset: !!b.props?.asset }));
  } finally { r.close(); }
}, id);
const hash = (page: Page) => page.evaluate(() => location.hash.replace(/^#page-/, "").split("?")[0]!);

async function newPage(page: Page) {
  await ready(page);
  await page.getByRole("button", { name: "Home" }).click();
  await createFromMenu(page, "New page");
  await expectEditable(page);
  await focusEditorEnd(page);
  return hash(page);
}

test("„@“ und „/“ mitten im Wort sind Text; am Wortanfang öffnen sie ihr Menü", async ({ page }) => {
  const id = await newPage(page);
  await page.keyboard.type("Mail to ada@example.com");
  await page.keyboard.press("Enter");
  await page.keyboard.type("100 km/h");
  await page.keyboard.press("Enter");
  await page.keyboard.type("end");
  await expect.poll(() => blocks(page, id)).toEqual(["Mail to ada@example.com", "100 km/h", "end"].map((text) => ({ type: "text", text, asset: false })));
  await page.keyboard.type(" (@");
  await expect(page.getByTestId("mention-menu")).toBeVisible();
  await page.keyboard.press("Escape");
});

test("Link ohne „https“: bekommt es, und ⌘-Klick öffnet ihn außerhalb", async ({ page, context }) => {
  await context.route("https://example.com/**", (r) => r.fulfill({ body: "outside" }));
  await newPage(page);
  await page.keyboard.type("Example");
  await page.keyboard.press("Shift+Home");
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByTestId("link-popover").getByLabel("Link").fill("example.com");
  await page.keyboard.press("Enter");
  const link = editorFields(page).getByText("Example");
  await expect(link).toHaveAttribute("href", "https://example.com");
  const opened = context.waitForEvent("page");
  await link.click({ modifiers: ["ControlOrMeta"] });
  await expect.poll(async () => (await opened).url()).toContain("example.com");
  await expect(page.getByTestId("block-editor").first()).toBeVisible();
});

test("Datei hochladen und gleich weiterklicken: sie ist danach da", async ({ page }) => {
  const id = await newPage(page);
  await page.evaluate(() => {
    const c = (globalThis as unknown as Win).__based.client, put = c.assetPut.bind(c);
    c.assetPut = async (...a) => { await new Promise((r) => setTimeout(r, 1500)); return put(...a); };
  });
  await editorFields(page).last().evaluate((el) => {
    const data = new DataTransfer();
    data.items.add(new File(["hello"], "note.bin", { type: "application/octet-stream" }));
    el.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data }));
  });
  await expect(page.locator(".bx2-block[data-type=file]")).toBeVisible();
  await page.getByRole("button", { name: "Home" }).click();
  await expect(page.getByTestId("block-editor")).toHaveCount(0);
  await expect.poll(async () => (await blocks(page, id)).some((b) => b.asset), { timeout: 10_000 }).toBe(true);
});

test("Board: Doppelklick woanders nimmt dem Zettel den Text nicht", async ({ page }) => {
  await ready(page);
  await page.keyboard.press("ControlOrMeta+n");
  await page.keyboard.type("board");
  await page.getByTestId("new-palette").getByRole("option", { name: "New board" }).click();
  const board = page.getByTestId("board");
  await expect(board).toBeVisible();
  const box = (await board.boundingBox())!, x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.getByTestId("board-tool-note").click();
  await page.mouse.click(x - 200, y);
  const edit = page.getByTestId("board-edit");
  await expect(edit).toBeFocused();
  await page.keyboard.type("alpha");
  await page.mouse.dblclick(x + 250, y - 80);
  await expect(edit).toBeFocused();
  await page.keyboard.type("beta");
  // Verlassen, ohne vorher Esc zu drücken.
  const id = await hash(page);
  await page.getByRole("button", { name: "Home" }).click();
  await expect(board).toHaveCount(0);
  await ready(page, "#page-" + id);
  await expect(board).toHaveAttribute("data-objects", "2");
  await page.keyboard.press("Escape");
  await page.mouse.dblclick(x - 200, y);
  await expect(edit).toHaveValue("alpha");
  await page.mouse.click(x, y + 250);
  await expect(edit).toHaveCount(0);
  await page.mouse.dblclick(x + 260, y - 80);
  await expect(edit).toHaveValue("beta");
});

test("Seitenvorschau: der Titel wechselt mit der Zeile, auch wenn die Schreibmarke darin steht", async ({ page }) => {
  await ready(page);
  const id = await command(page, { op: "createDatabase", rows: 3, title: "Budget" });
  await page.evaluate(async (pageID) => {
    const { store } = await (globalThis as unknown as Win).__based.client.openPage(pageID);
    const rows = [...store.blocks.values()].filter((b) => (b as unknown as { parent: string }).parent.startsWith("d:"));
    store.transact("names", (tx) => rows.forEach((r, i) => tx.put({ kind: "block", data: { ...r, text: "Row " + i } })));
  }, id);
  await page.goto("/#page-" + id);
  await page.getByRole("gridcell", { name: /Row 0/ }).hover();
  await page.getByRole("button", { name: "Open Row 0" }).click();
  const title = page.getByLabel("Row title");
  await expect(title).toHaveValue("Row 0");
  await title.click();
  await page.keyboard.press("Control+Shift+ArrowDown");
  await expect(title).toHaveValue(/Row [12]/);
  await title.click();
  await page.keyboard.press("End");
  await page.keyboard.type("!");
  await expect(page.getByRole("gridcell", { name: /Row 0/ })).toBeVisible();
  await expect(page.getByRole("gridcell", { name: "Row 0!" })).toHaveCount(0);
});

test("Eingebettete Tabelle mit mehr als 25 Zeilen: „New“ zeigt die neue Zeile zum Tippen", async ({ page }) => {
  await newPage(page);
  await page.keyboard.type("/database");
  await page.getByRole("option", { name: "Database", exact: true }).click();
  const db = page.locator(".shell-database.inline");
  await expect(db.getByLabel("Database title")).toBeFocused();
  await page.evaluate(async () => {
    const { store } = await (globalThis as unknown as Win).__based.client.openPage(location.hash.replace(/^#page-/, ""));
    const databaseID = [...store.blocks.values()].find((x) => x.type === "databaseInline")!.props!.databaseID as string;
    const now = (Date.now() - 978_307_200_000) / 1000;
    store.transact("Seed", (tx) => {
      for (let i = 0; i < 40; i++) tx.put({ kind: "block", data: { id: crypto.randomUUID(), type: "page", parent: "d:" + databaseID, sk: "z" + String(i).padStart(4, "0"), text: "Row " + i, createdAt: now, updatedAt: now } });
    });
  });
  await expect(db.getByRole("button", { name: /Load more/ })).toBeVisible();
  await db.locator(".dbui-new-row").first().click();
  await page.keyboard.type("Fresh one");
  await page.keyboard.press("Enter");
  await expect(db.getByRole("gridcell", { name: "Fresh one" })).toBeVisible();
});

test("⌥⌘S in der geteilten Ansicht: teilt nur die Seite, an der man arbeitet", async ({ page }) => {
  await ready(page);
  await command(page, { op: "createPage", title: "Alpha" });
  await command(page, { op: "createPage", title: "Beta" });
  await page.getByRole("treeitem", { name: "Alpha" }).click();
  await page.getByRole("treeitem", { name: "Beta" }).click({ modifiers: ["Alt"] });
  await expect(page.getByTestId("split")).toBeVisible();
  await page.locator(".panel[data-pane=right]").getByLabel("Page title").click();
  await page.keyboard.press("ControlOrMeta+Alt+s");
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await expect(page.getByRole("dialog")).toContainText("Beta");
});

test("Umbenennen in den Favoriten: ein Feld, auch wenn die Seite zweimal in der Leiste steht", async ({ page }) => {
  await ready(page);
  const id = await command(page, { op: "createPage", title: "Twice" });
  await command(page, { op: "favorite", ids: [id], on: true });
  const rows = page.getByRole("treeitem", { name: "Twice" });
  await expect(rows).toHaveCount(2);
  await rows.first().click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await expect(page.getByRole("tree").getByRole("textbox")).toHaveCount(1);
  await photos(page, "rename-favorite");
  await page.keyboard.type("Once");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("treeitem", { name: "Once" })).toHaveCount(2);
});

test("Import: ein falscher Notion-Link holt nicht den ganzen Workspace", async ({ page }) => {
  await ready(page);
  await page.keyboard.press("ControlOrMeta+n");
  await page.getByTestId("new-palette").getByRole("option", { name: /Import/ }).click();
  await page.getByRole("button", { name: /Connect Notion directly/ }).click();
  const dialog = page.getByRole("dialog", { name: "Import from Notion" });
  await dialog.getByLabel("Integration token").fill("ntn_test_token");
  const links = dialog.getByLabel("Notion links"), start = dialog.getByRole("button", { name: "Import everything shared" });
  await expect(start).toBeEnabled();
  await dialog.getByText("Options", { exact: true }).click();
  await links.fill("my page about cats");
  await expect(dialog.getByRole("alert")).toContainText("No valid Notion link.");
  await expect(start).toBeDisabled();
  await photos(page, "notion-link");
  await links.fill("");
  await expect(start).toBeEnabled();
});

test("Kalender: antwortet der Server nicht, stehen die eigenen Termine trotzdem da", async ({ page }) => {
  const server = "http://based-server.test";
  await page.route(`${server}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/calendar/v1/accounts") return route.fulfill({ json: { accounts: [{ id: "c1", name: "Work", user: "a@example.org", server: "https://dav.example.org/" }] } });
    if (path === "/calendar/v1/events") return; // hängt
    return route.fulfill({ status: 404, json: { error: "not here" } });
  });
  await ready(page, "#calendar");
  await page.evaluate((url) => (globalThis as unknown as { __basedLocalServerTest(p: unknown): void }).__basedLocalServerTest({ status: "running", url, token: "t" }), server);
  const start = new Date(); start.setHours(12, 0, 0, 0);
  await command(page, { op: "calendar", change: { kind: "create", fields: { title: "Lunch", startMs: start.getTime(), endMs: start.getTime() + 3_600_000, allDay: false } } });
  await expect(page.getByTestId("calendar-screen").locator(".cal-event", { hasText: "Lunch" })).toBeVisible();
  await page.goto("/#home");
  await page.goto("/#calendar");
  await expect(page.getByTestId("calendar-screen").locator(".cal-event", { hasText: "Lunch" })).toBeVisible();
});

test("Zwei Firmen mit demselben Namen: der Dialog fragt, welche gemeint ist", async ({ page }) => {
  await ready(page);
  const customers = (q: unknown) => page.evaluate((x) => (globalThis as unknown as { __based: { client: { customers(q: unknown): Promise<unknown> } } }).__based.client.customers(x), q);
  await customers({ op: "createCompany", name: "Acme", domain: "acme.com" });
  await customers({ op: "createCompany", name: "Acme", domain: "acme.io" });
  await customers({ op: "createPipeline", name: "Sales" });
  await page.goto("/#customers");
  await page.getByTestId("area-sidebar").getByRole("button", { name: "Sales", exact: true }).click();
  await areaMain(page, "New deal").click();
  const form = page.getByTestId("customers-add-entry");
  await form.getByLabel("Company").fill("Acme");
  const add = form.getByRole("button", { name: /^Add/ }), which = form.getByTestId("customers-same-name");
  await expect(which).toBeVisible();
  await expect(add).toBeDisabled();
  await photos(page, "same-name");
  await which.getByRole("button").click();
  await page.getByRole("menuitem", { name: "Acme (acme.io)" }).click();
  await expect(page.getByTestId("customers-entry-plan")).toHaveText("Adds Acme (acme.io) to Sales.");
  await expect(add).toBeEnabled();
});

/** Fotos für die Abnahme (BASED_SHOTS=<ordner>): drei Größen, hell und dunkel. */
async function photos(page: Page, name: string) {
  if (!process.env.BASED_SHOTS) return;
  const back = page.viewportSize()!;
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    for (const [width, height] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(250);
      await page.screenshot({ path: `${process.env.BASED_SHOTS}/code-pass-${name}-${theme}-${width}.png` });
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize(back);
}
