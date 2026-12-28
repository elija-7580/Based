// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zellen und Filter, wenn die Eingabe nicht glatt durchgeht (28.12.2026): anderswo geänderter Text fragt, welcher bleibt;
// ein Filter, der keine Zahl ist, sagt es; nicht passend Eingefügtes meldet sich. Hinweise stehen ganz im Fenster.
import { expect, test, type Locator, type Page } from "@playwright/test";

interface Tx { put(r: unknown): void; update(id: string, f: (b: { values?: Record<string, unknown> }) => void): void }
interface Store { blocks: Map<string, { props?: { databaseID?: string } }>; databases: Map<string, { properties: unknown[] }>; children(id: string): string[]; transact(n: string, f: (tx: Tx) => void): void }
type Based = { client: { command(c: unknown): Promise<string>; openPage(id: string): Promise<{ store: Store }> } };

// Fotos nur mit BASED_SCREENSHOTS=1, nach test-results/screens; geprüft wird immer.
const PHOTOS = process.env.BASED_SCREENSHOTS === "1";

const whole = async (page: Page, el: Locator) => {
  await expect(el).toBeVisible();
  // WebKit rundet halbe Pixel am Rand (0,9996).
  await expect(el).toBeInViewport({ ratio: 0.99 });
  expect(await el.evaluate((x) => x.scrollWidth <= x.clientWidth + 1)).toBe(true);
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
};

for (const [width, height] of [[1280, 820], [900, 600], [1728, 1000]] as const) for (const theme of ["light", "dark"] as const) {
  test(`Datenbank: Wahl bei fremder Änderung, Filter ohne Zahl, Einfügen ohne Haken - ${width} - ${theme}`, async ({ page }) => {
    const photo = async (name: string) => { if (PHOTOS) await page.screenshot({ path: `test-results/screens/web-datenbank-${name}-${theme}${width === 1280 ? "" : "-" + width}.png` }); };
    await page.setViewportSize({ width, height });
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.goto("/");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30_000 });
    const id = await page.evaluate(async () => {
      const b = (globalThis as unknown as { __based: Based }).__based;
      const blockID = await b.client.command({ op: "createDatabase", rows: 3, title: "Trips" });
      const { store } = await b.client.openPage(blockID);
      const db = store.databases.get(store.blocks.get(blockID)!.props!.databaseID!)!;
      store.transact("Seed", (tx) => tx.put({ kind: "database", data: { ...db, properties: [{ id: "title", name: "Name", type: "title" }, { id: "note", name: "Note", type: "text" }, { id: "price", name: "Price", type: "number" }, { id: "paid", name: "Paid", type: "checkbox" }] } }));
      return blockID;
    });
    await page.goto("/#page-" + id);
    const view = page.locator(".shell-database.full"), row = view.locator("[data-row-id]").first();
    // Zellen einer Zeile: Auswahl, Name, Note, Price, Paid.
    const note = row.getByRole("gridcell").nth(2);
    await note.click();
    const editor = page.getByRole("dialog", { name: "Edit Note" });
    await expect(editor.getByRole("textbox")).toBeFocused();
    await page.keyboard.type("Train at 9:10");
    await page.evaluate(async ([blockID, rowID]) => {
      const { store } = await (globalThis as unknown as { __based: Based }).__based.client.openPage(blockID!);
      store.transact("Elsewhere", (tx) => tx.update(rowID!, (x) => { x.values = { ...x.values, note: { text: { _0: "Bus at 8:40, seats are booked" } } }; }));
    }, [id, await row.getAttribute("data-row-id")]);
    await expect(note).toContainText("Bus at 8:40");
    await page.keyboard.press("Enter");
    const choice = editor.getByRole("alert");
    await expect(choice).toContainText("Bus at 8:40, seats are booked");
    await whole(page, choice);
    // Der Hinweis bricht um; der Editor bleibt auf seiner Zelle.
    expect(Math.abs((await editor.boundingBox())!.x - (await note.boundingBox())!.x)).toBeLessThanOrEqual(2);
    await photo("anderswo-geaendert");
    await choice.getByRole("button", { name: "Keep mine" }).click();
    await expect(note).toContainText("Train at 9:10");
    await expect(choice).toHaveCount(0);

    // Einfügen: „maybe“ ist weder Ja noch Nein.
    await row.getByRole("gridcell").nth(3).click();
    await page.keyboard.press("Escape");
    await page.evaluate(() => {
      const data = new DataTransfer();
      data.setData("text/plain", "12\tmaybe");
      document.activeElement!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await expect(row.getByRole("gridcell").nth(3)).toContainText("12");
    const kept = page.getByText("1 cell kept its value", { exact: false });
    await whole(page, kept);
    await photo("einfuegen-passt-nicht");

    await view.getByRole("button", { name: "Filter", exact: true }).click();
    await page.getByRole("menuitem", { name: "Price" }).or(page.getByRole("option", { name: "Price" })).first().click();
    const value = page.getByRole("textbox", { name: "Value" });
    await value.fill("€");
    const wrong = page.getByRole("alert").filter({ hasText: "Enter a number" });
    await whole(page, wrong);
    expect(await wrong.evaluate((x) => { const r = document.createRange(); r.selectNodeContents(x); return r.getClientRects().length; })).toBe(1);
    await photo("filter-keine-zahl");
    await value.fill("12");
    await expect(wrong).toHaveCount(0);
  });
}
