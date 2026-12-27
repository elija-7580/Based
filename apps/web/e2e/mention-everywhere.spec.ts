// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Abnahme G-3/G6 (22.12.2026): „@“ erwähnt ein Ding überall, auch in der Textzelle einer Datenbank und im Kommentar
// an einer Seite. Dieselbe Auswahl wie an Aufgaben und in der Mail; die Erwähnung ist ein Sprung, und am Ziel steht,
// wer es nennt. Escape schließt nur die Auswahl, nie das Feld darunter.
// Fotos: BASED_SHOTS_DIR=<ordner> (mit Schrägstrich am Ende) schreibt je Zustand ein Bild in doppelter Dichte.
import { expect, test, type Locator, type Page } from "@playwright/test";

type Query = (q: unknown) => Promise<string>;
interface Tx { put(r: unknown): void }
interface Store { blocks: Map<string, { props?: { databaseID?: string } }>; databases: Map<string, { properties: unknown[] }>; transact(n: string, f: (tx: Tx) => void): void }
type Based = { client: { command: Query; openPage(id: string): Promise<{ store: Store }> } };

const SHOTS = process.env.BASED_SHOTS_DIR;
const SIZES = [[1280, 820, "light"], [1280, 820, "dark"], [900, 600, "light"], [1728, 1000, "light"]] as const;
const variants = SHOTS ? SIZES : SIZES.slice(0, 1);
if (SHOTS) test.use({ deviceScaleFactor: 2 });

async function shot(page: Page, name: string, width: number, theme: string) {
  if (!SHOTS) return;
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${SHOTS}${name}-${theme}-${width}.png` });
}

/** Zielseite, Aufgabe und eine Seite, von der die Aufgabe stammt. */
async function seed(page: Page, width: number, height: number, theme: string) {
  await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
  await page.setViewportSize({ width, height });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30_000 });
  return page.evaluate(async () => {
    const c = (globalThis as unknown as { __based: Based }).__based.client;
    const target = await c.command({ op: "createPage", title: "Weekend plan" });
    const from = await c.command({ op: "createPage", title: "Inbox notes" });
    const task = await c.command({ op: "linkedTask", from, title: "Book flights" });
    return { target, task };
  });
}

/** „@“ ist getippt und die Auswahl offen: suchen, mit den Pfeiltasten zum Treffer, Enter fügt ein. */
async function pick(page: Page, name: string) {
  const picker = page.getByRole("dialog", { name: "Mention", exact: true });
  const search = picker.getByRole("searchbox");
  await expect(search).toBeFocused();
  await page.keyboard.type(name);
  const hit = picker.getByTestId("object-picker-hit").filter({ hasText: name }).first();
  await expect(hit).toBeVisible();
  const position = await hit.evaluate((el) => Array.from(el.parentElement!.children).indexOf(el));
  for (let i = 0; i < position; i++) await search.press("ArrowDown");
  await expect(hit).toHaveAttribute("aria-selected", "true");
  return picker;
}

// Der Dialog fährt herein: erst am Ziel zählt, ob er ins Fenster passt.
const fits = (page: Page, el: Locator) => expect.poll(() => el.evaluate((node) => {
  const r = node.getBoundingClientRect();
  return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
}), "inside the window").toBe(true).then(() => page);

for (const [width, height, theme] of variants) {
  test(`Textzelle: @ wählt Seite und Aufgabe, die Zelle verlinkt, das Ziel nennt die Zeile (${width}, ${theme})`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const { target, task } = await seed(page, width, height, theme);
    const db = await page.evaluate(async () => {
      const b = (globalThis as unknown as { __based: Based }).__based;
      const blockID = await b.client.command({ op: "createDatabase", rows: 2, title: "Trips" });
      const { store } = await b.client.openPage(blockID);
      const data = store.databases.get(store.blocks.get(blockID)!.props!.databaseID!)!;
      store.transact("Seed", (tx) => tx.put({ kind: "database", data: { ...data, properties: [{ id: "title", name: "Name", type: "title" }, { id: "notes", name: "Notes", type: "text" }] } }));
      return blockID;
    });
    await page.goto("/#page-" + db);
    const view = page.locator(".shell-database.full");
    const row = view.locator("[data-row-id]").first();
    // Zellen einer Zeile: Auswahl, Name, Notes, Werkzeuge.
    await row.getByRole("gridcell").nth(1).click();
    await expect(page.getByRole("dialog", { name: "Edit Name" }).getByRole("textbox")).toBeFocused();
    await page.keyboard.type("Paris trip");
    await page.keyboard.press("Escape");
    await expect(row.getByRole("gridcell").nth(1)).toContainText("Paris trip");

    const cell = row.getByRole("gridcell").nth(2);
    await cell.click();
    const editor = page.getByRole("dialog", { name: "Edit Notes" });
    const field = editor.getByRole("textbox");
    await expect(field).toBeFocused();
    await page.keyboard.type("see @");
    const picker = page.getByRole("dialog", { name: "Mention", exact: true });
    await expect(picker.getByRole("searchbox")).toBeFocused();

    // Escape schließt nur die Auswahl: das Feld bleibt offen, behält den Text und den Fokus.
    await page.keyboard.press("Escape");
    await expect(picker).toBeHidden();
    await expect(editor).toBeVisible();
    await expect(field).toBeFocused();
    await expect(field).toHaveValue("see @");

    await page.keyboard.press("Backspace");
    await page.keyboard.type("@");
    await fits(page, await pick(page, "Weekend plan"));
    await shot(page, "cell-picker", width, theme);
    await page.keyboard.press("Enter");
    await expect(picker).toBeHidden();
    await expect(field).toBeFocused();
    await expect(field).toHaveValue(`see [Weekend plan](based://page/${target})`);
    await page.keyboard.type(" and @");
    await pick(page, "Book flights");
    await page.keyboard.press("Enter");
    await expect(field).toBeFocused();
    await expect(field).toHaveValue(new RegExp(`^see \\[Weekend plan\\]\\(based://page/${target}\\) and \\[Book flights\\]\\(based://(task|page)/${task}\\)$`));

    // Enter ohne offene Auswahl übernimmt wie immer.
    await page.keyboard.press("Enter");
    await expect(editor).toBeHidden();
    await expect(cell).toHaveText("see Weekend plan and Book flights");
    const link = cell.getByRole("link", { name: "Weekend plan" });
    await expect(link).toHaveAttribute("href", "#page-" + target);
    await expect(cell.getByRole("link", { name: "Book flights" })).toHaveAttribute("href", "#page-" + task);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.keyboard.press("Escape");
    await shot(page, "cell-link", width, theme);

    // Gespeichert ist Rich Text mit Link: ältere Leser zeigen den Titel als Text.
    const stored = await page.evaluate(async (id) => {
      const { store } = await (globalThis as unknown as { __based: Based }).__based.client.openPage(id);
      const rows = [...(store.blocks as unknown as Map<string, { values?: Record<string, { text?: { _0?: unknown } }> }>).values()];
      return rows.map((r) => r.values?.notes?.text?._0).find((v) => v !== undefined);
    }, db);
    expect(stored).toEqual([{ t: "see " }, { t: "Weekend plan", m: { link: "based://page/" + target } }, { t: " and " }, { t: "Book flights", m: { link: expect.stringMatching(new RegExp(`^based://(task|page)/${task}$`)) } }]);

    // Das „@“, das eine markierte Zelle öffnet, öffnet auch die Auswahl; zweimal Escape schließt beides nacheinander.
    const second = view.locator("[data-row-id]").nth(1).getByRole("gridcell").nth(2);
    await second.click();
    await expect(page.getByRole("dialog", { name: "Edit Notes" }).getByRole("textbox")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Edit Notes" })).toBeHidden();
    await page.keyboard.type("@");
    await expect(picker.getByRole("searchbox")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(picker).toBeHidden();
    await expect(page.getByRole("dialog", { name: "Edit Notes" }).getByRole("textbox")).toBeFocused();
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Edit Notes" })).toBeHidden();
    await expect(second).toHaveText("");

    // Klick auf die Erwähnung öffnet die Seite; dort steht die Zeile als Rückverweis und führt zurück.
    await link.click();
    await expect(page).toHaveURL(new RegExp("#page-" + target + "$"));
    const back = page.getByTestId("backlinks").getByRole("button", { name: /Paris trip/ });
    await expect(back).toBeVisible();
    await back.scrollIntoViewIfNeeded();
    await shot(page, "cell-backreference", width, theme);

    // Die Aufgabe nennt die Zeile unter „Connected“.
    await page.goto("/#page-" + task);
    const connected = page.getByTestId("connected").first();
    await expect(connected.getByRole("button", { name: /Paris trip/ })).toBeVisible();
    await connected.getByRole("button", { name: /Paris trip/ }).scrollIntoViewIfNeeded();
    await shot(page, "cell-backreference-task", width, theme);
    expect(errors).toEqual([]);
  });

  test(`Seitenkommentar: @ wählt Seite und Aufgabe, der Kommentar verlinkt, das Ziel nennt die Seite (${width}, ${theme})`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const { target, task } = await seed(page, width, height, theme);
    const offer = await page.evaluate(() => (globalThis as unknown as { __based: Based }).__based.client.command({ op: "createPage", title: "Offer" }));
    await page.goto("/#page-" + offer);
    await page.getByRole("button", { name: "Page comments" }).click();
    const dialog = page.getByRole("form", { name: "Comments" });
    const field = dialog.getByLabel("New comment");
    await field.click();
    await page.keyboard.type("Compare with @");
    const picker = page.getByRole("dialog", { name: "Mention", exact: true });
    await expect(picker.getByRole("searchbox")).toBeFocused();

    // Escape schließt nur die Auswahl: das Kommentarfenster bleibt offen, der Entwurf steht noch da.
    await page.keyboard.press("Escape");
    await expect(picker).toBeHidden();
    await expect(dialog).toBeVisible();
    await expect(field).toBeFocused();
    await expect(field).toHaveValue("Compare with @");

    await page.keyboard.press("Backspace");
    await page.keyboard.type("@");
    await fits(page, await pick(page, "Weekend plan"));
    await shot(page, "comment-picker", width, theme);
    await page.keyboard.press("Enter");
    await expect(picker).toBeHidden();
    await expect(field).toBeFocused();
    await page.keyboard.type(" before @");
    await pick(page, "Book flights");
    await page.keyboard.press("Enter");
    await expect(field).toHaveValue(new RegExp(`^Compare with \\[Weekend plan\\]\\(based://page/${target}\\) before \\[Book flights\\]\\(based://(task|page)/${task}\\)$`));
    await dialog.getByRole("button", { name: "Post comment" }).click();

    const comment = dialog.getByTestId("page-comment").first();
    await expect(comment.locator("p")).toHaveText("Compare with Weekend plan before Book flights");
    await expect(comment.getByRole("link", { name: "Book flights" })).toHaveAttribute("href", "#page-" + task);
    const link = comment.getByRole("link", { name: "Weekend plan" });
    await expect(link).toHaveAttribute("href", "#page-" + target);
    await expect(field).toHaveValue("");
    await fits(page, dialog);
    await shot(page, "comment-link", width, theme);

    // Bearbeiten zeigt die Klartextform, auch dort öffnet „@“ die Auswahl.
    await comment.getByRole("button", { name: /Actions for comment/ }).click();
    await page.getByRole("menuitem", { name: "Edit" }).click();
    const edit = dialog.getByLabel("Edit comment");
    await expect(edit).toBeFocused();
    await expect(edit).toHaveValue(/\[Weekend plan\]\(based:\/\/page\//);
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type(" @");
    await expect(picker.getByRole("searchbox")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(edit).toBeFocused();
    await dialog.getByRole("button", { name: "Cancel" }).click();

    // Klick auf die Erwähnung öffnet das Ziel; dort steht die Seite mit dem Kommentar.
    await link.click();
    await expect(page).toHaveURL(new RegExp("#page-" + target + "$"));
    if (await dialog.isVisible()) await dialog.getByRole("button", { name: "Close" }).last().click();
    const connected = page.getByTestId("connected").first();
    await expect(connected.getByRole("button", { name: /Offer/ })).toContainText("Mentions this in a comment");
    await connected.scrollIntoViewIfNeeded();
    await shot(page, "comment-backreference", width, theme);
    await connected.getByRole("button", { name: /Offer/ }).click();
    await expect(page).toHaveURL(new RegExp("#page-" + offer + "$"));

    await page.goto("/#page-" + task);
    await expect(page.getByTestId("connected").first().getByRole("button", { name: /Offer/ })).toBeVisible();
    expect(errors).toEqual([]);
  });
}
