// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Einfache Tabelle, bedient wie in Notion: schreiben mit Formatierung, wählen, ziehen, Breiten, Menüs, Zwischenablage.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { moveCaretToEdge } from "./editor-helpers.js";
import { test as stored } from "./replay/fixture.js"; // WebKit behält Daten beim Neuladen nur mit eigenem Profil

const ROWS: unknown[][] = [
  ["Title", "Author", "Mood", "Notes"],
  ["The Glass Orchard", "Mira Holt", "Quiet", "Slow start, then it does not let go. Good for long evenings on the balcony."],
  ["Seven Harbours", "Jon Reyes", "Bright", [{ t: "Has a " }, { t: "map", m: { b: true } }, { t: ", see " }, { t: "publisher", m: { link: "https://example.com/harbours" } }]],
  ["Night Trains", "Ada Lindqvist", "Calm", "Short chapters"],
];

interface Wire { id: string; type: string; props?: Record<string, unknown>; trashedAt?: number }
interface Based { client: { command(c: unknown): Promise<string>; openPage(id: string): Promise<{ store: { blocks: Map<string, Wire>; children(p: string): string[]; transact(n: string, f: (tx: { put(r: unknown): void }) => void): void } }> } }

async function open(page: Page, rows = ROWS, props: Record<string, unknown> = {}, table = "table"): Promise<string> {
  await page.addInitScript(() => localStorage.setItem("based.newEditor", "true"));
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const id = await page.evaluate(() => (globalThis as unknown as { __based: Based }).__based.client.command({ op: "createPage", title: "Reading list" }));
  await page.goto(`/#page-${id}`);
  await expect(page.getByTestId("block-editor")).toBeVisible();
  await page.evaluate(async ([id, rows, props, table]) => {
    const { store } = await (globalThis as unknown as { __based: Based }).__based.client.openPage(id);
    const now = (Date.now() - 978_307_200_000) / 1000;
    const block = (bid: string, type: string, parent: string, sk: string, more: object) => ({ kind: "block", data: { id: bid, type, parent, sk, createdAt: now, updatedAt: now, ...more } });
    store.transact("Seed", (tx) => {
      tx.put(block("before", "text", "b:" + id, "a0", { text: "Books for the next months." }));
      tx.put(block(table, "table", "b:" + id, "a1", { props: { tableColumns: rows[0]!.length, tableHeaderRow: true, ...props } }));
      rows.forEach((cells, i) => tx.put(block("row" + i, "tableRow", "b:" + table, "a" + String(i).padStart(4, "0"), { props: { cells } })));
      tx.put(block("after", "text", "b:" + id, "a2", { text: "Next step." }));
    });
  }, [id, rows, props, table] as const);
  await expect(cell(page, 0, 0)).toBeVisible();
  return id;
}
const cell = (page: Page, row: number, col: number): Locator => page.locator(`[data-cell="${row}:${col}"]`);
const selection = (page: Page) => page.getByTestId("table-selection");
const menu = (page: Page) => page.getByTestId("table-menu");
const grip = (page: Page, axis: "row" | "col") => page.locator(`.bx2-table-grip[data-axis="${axis}"]`);
const mod = (keys: string) => `ControlOrMeta+${keys}`;

/** Was gespeichert ist: Inhalt je Zeile (Klartext) und die Eigenschaften der Tabelle. */
async function saved(page: Page, id: string, table = "table") {
  return page.evaluate(async ([id, table]) => {
    const { store } = await (globalThis as unknown as { __based: Based }).__based.client.openPage(id);
    const plain = (c: unknown) => (typeof c === "string" ? c : (c as { t: string }[]).map((r) => r.t).join(""));
    const rows = store.children("b:" + table).map((x) => store.blocks.get(x)!).filter((b) => b.trashedAt === undefined);
    return { props: store.blocks.get(table)?.props ?? {}, text: rows.map((r) => (r.props!.cells as unknown[]).map(plain)), cells: rows.map((r) => r.props!.cells as unknown[]), colors: rows.map((r) => r.props!.cellColors) };
  }, [id, table] as const);
}
const text = async (page: Page, id: string) => (await saved(page, id)).text;

async function dragTo(page: Page, from: Locator, to: { x: number; y: number }, release = true) {
  const b = (await from.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 + 6, b.y + b.height / 2 + 6);
  await page.mouse.move(to.x, to.y, { steps: 6 });
  if (release) await page.mouse.up();
}
const middle = async (l: Locator) => { const b = (await l.boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };

async function clip(page: Page, type: "copy" | "cut" | "paste", data: Record<string, string> = {}): Promise<Record<string, string>> {
  return page.evaluate(([t, d]) => {
    const dt = new DataTransfer();
    for (const [k, v] of Object.entries(d)) dt.setData(k, v);
    document.activeElement!.dispatchEvent(new ClipboardEvent(t, { clipboardData: dt, bubbles: true, cancelable: true }));
    return Object.fromEntries(["text/plain", "text/html", "application/x-based-cells"].map((k) => [k, dt.getData(k)]));
  }, [type, data] as const);
}

stored("Schreiben: Formatierung bleibt, ⌘B, Inline-Markdown, Rückgängig und Neuladen", async ({ page }) => {
  const id = await open(page);
  // Fett und Link stehen auch beim Bearbeiten da
  await expect(cell(page, 2, 3).locator(".bx2-b")).toHaveText("map");
  await expect(cell(page, 2, 3).locator("a")).toHaveText("publisher");
  await cell(page, 2, 3).click();
  await moveCaretToEdge(cell(page, 2, 3), "end");
  await page.keyboard.type(" first");
  await expect(cell(page, 2, 3).locator(".bx2-b")).toHaveText("map");
  await cell(page, 3, 3).click();
  await moveCaretToEdge(cell(page, 3, 3), "end");
  await page.keyboard.type(" and **big**");
  await expect(cell(page, 3, 3).locator(".bx2-b")).toHaveText("big");
  await page.keyboard.type(" words");
  await expect(cell(page, 3, 3)).toHaveText("Short chapters and big words");
  await expect(cell(page, 3, 3).locator(".bx2-b")).toHaveText("big");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("two");
  await expect.poll(async () => (await text(page, id))[3]![3]).toBe("Short chapters and big words\ntwo");
  await cell(page, 1, 1).click();
  await page.keyboard.press(mod("a"));
  await page.keyboard.press(mod("b"));
  await expect(cell(page, 1, 1).locator(".bx2-b")).toHaveText("Mira Holt");
  await expect(page.getByTestId("format-bar").getByRole("button", { name: "Bold" })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press(mod("z"));
  await expect(cell(page, 1, 1).locator(".bx2-b")).toHaveCount(0);
  await expect(cell(page, 1, 1)).toBeFocused();
  await page.reload();
  await expect(cell(page, 3, 3)).toContainText("big words");
  expect((await saved(page, id)).cells[2]![3]).toEqual([{ t: "Has a " }, { t: "map", m: { b: true } }, { t: ", see " }, { t: "publisher", m: { link: "https://example.com/harbours" } }, { t: " first" }]);
});

test("Schreiben: ⌫ löscht zeichenweise, die Schreibmarke bleibt an ihrer Stelle", async ({ page }) => {
  const id = await open(page);
  await cell(page, 1, 2).click();
  await moveCaretToEdge(cell(page, 1, 2), "start");
  await page.keyboard.type("Very ");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Delete");
  await page.keyboard.type("!");
  await expect.poll(async () => (await text(page, id))[1]![2]).toBe("Very!uiet");
});

test("Der blaue Rahmen: genau eine Zelle, und nur einer zur Zeit", async ({ page }) => {
  await open(page);
  await cell(page, 1, 1).click();
  const frame = (l: Locator) => l.evaluate((e) => getComputedStyle(e.parentElement!).outlineStyle);
  expect(await frame(cell(page, 1, 1))).toBe("solid");
  expect(await frame(cell(page, 1, 2))).toBe("none");
  await dragTo(page, cell(page, 1, 1), await middle(cell(page, 2, 2)));
  await expect(selection(page)).toBeVisible();
  expect(await frame(cell(page, 1, 1))).toBe("none");
  // Klick daneben: keine Auswahl mehr
  await page.locator('[data-editable-id="after"]').click();
  await expect(selection(page)).toHaveCount(0);
});

test("Wählen mit Maus und Tastatur, leeren, färben, kopieren und einfügen", async ({ page }) => {
  const id = await open(page);
  await dragTo(page, cell(page, 1, 1), await middle(cell(page, 2, 2)));
  const copied = await clip(page, "copy");
  expect(copied["text/plain"]).toBe("Mira Holt\tQuiet\nJon Reyes\tBright");
  expect(copied["text/html"]).toContain("<td>Mira Holt</td>");
  await page.keyboard.press("Backspace");
  await expect.poll(async () => (await text(page, id)).slice(1, 3).map((r) => r.slice(1, 3))).toEqual([["", ""], ["", ""]]);
  await page.keyboard.press(mod("z"));
  await expect.poll(async () => (await text(page, id))[1]![1]).toBe("Mira Holt");
  // Einfügen an der Ecke: Die Tabelle wächst mit
  await cell(page, 3, 3).click();
  await clip(page, "paste", copied);
  await expect.poll(async () => { const t = await text(page, id); return [t.length, t[0]!.length, t[3]![3], t[4]![4]]; }).toEqual([5, 5, "Mira Holt", "Bright"]);
  await expect(selection(page)).toBeVisible();
  // ⇧Pfeil am Rand des Textes geht in die Nachbarzellen weiter
  await cell(page, 1, 0).click();
  await moveCaretToEdge(cell(page, 1, 0), "end");
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press(mod("/"));
  await menu(page).getByRole("menuitem", { name: "Color" }).click();
  await menu(page).getByRole("menuitemradio", { name: "Yellow background" }).click();
  await expect.poll(async () => (await saved(page, id)).colors.slice(1, 3)).toEqual([["yellowBackground", "yellowBackground", null, null, null], ["yellowBackground", "yellowBackground", null, null, null]]);
  // Tippen ersetzt die Zelle, Enter schreibt darin weiter
  await page.keyboard.press("ArrowUp");
  await page.keyboard.type("New");
  await expect.poll(async () => (await text(page, id))[1]![1]).toBe("New");
});

test("Aus Excel und Google Sheets einfügen", async ({ page }) => {
  const id = await open(page, [["", ""], ["", ""]]);
  await cell(page, 0, 0).click();
  await clip(page, "paste", { "text/plain": "a\tb\tc\n1\t\"x\ty\"\t3\n" });
  await expect.poll(() => text(page, id)).toEqual([["a", "b", "c"], ["1", "x\ty", "3"]]);
  await cell(page, 1, 0).click();
  await clip(page, "paste", { "text/plain": "one line" });
  await expect.poll(async () => (await text(page, id))[1]![0]).toBe("1one line");
});

test("Griffe: Klick öffnet das Menü, Ziehen verschiebt Zeile und Spalte", async ({ page }) => {
  const id = await open(page);
  await cell(page, 2, 1).hover();
  await grip(page, "row").click();
  await expect(menu(page).getByRole("menuitem")).toHaveText([/Color/, /Insert above/, /Insert below/, /Duplicate/, /Move up/, /Move down/, /Clear contents/, /Delete row/]);
  await menu(page).getByRole("menuitem", { name: "Duplicate" }).click();
  await expect.poll(async () => (await text(page, id)).map((r) => r[0])).toEqual(["Title", "The Glass Orchard", "Seven Harbours", "Seven Harbours", "Night Trains"]);
  // Der Griff der Kopie ist gewählt: ⌘⌫ löscht sie wieder
  await page.keyboard.press(mod("Backspace"));
  await expect.poll(async () => (await text(page, id)).length).toBe(4);

  await cell(page, 3, 1).hover();
  const first = (await cell(page, 1, 0).boundingBox())!;
  await dragTo(page, grip(page, "row"), { x: first.x, y: first.y + 2 });
  await expect.poll(async () => (await text(page, id)).map((r) => r[0])).toEqual(["Title", "Night Trains", "The Glass Orchard", "Seven Harbours"]);
  await expect(selection(page)).toBeVisible();

  await cell(page, 1, 0).hover();
  const last = (await cell(page, 0, 3).boundingBox())!;
  await dragTo(page, grip(page, "col"), { x: last.x + last.width - 4, y: last.y });
  await expect.poll(async () => (await text(page, id))[0]).toEqual(["Author", "Mood", "Notes", "Title"]);
  // Mit der Tastatur zurück
  await page.keyboard.press(mod("Shift+ArrowLeft"));
  await expect.poll(async () => (await text(page, id))[0]).toEqual(["Author", "Mood", "Title", "Notes"]);
  // Escape bricht ein Ziehen ab
  await cell(page, 1, 0).hover();
  await dragTo(page, grip(page, "col"), { x: last.x + last.width - 4, y: last.y }, false);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  expect((await text(page, id))[0]).toEqual(["Author", "Mood", "Title", "Notes"]);
});

stored("Spaltenbreite ziehen und zurücksetzen, Kopfspalte über das Blockmenü", async ({ page }) => {
  const id = await open(page);
  const before = (await cell(page, 0, 1).boundingBox())!.width;
  await cell(page, 1, 1).hover();
  const b = (await page.getByRole("separator", { name: "Resize column 2" }).boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + 20);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 + 30, b.y + 20, { steps: 4 });
  await page.mouse.move(b.x + b.width / 2 + 60, b.y + 20, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => Math.round((await cell(page, 0, 1).boundingBox())!.width - before)).toBe(60);
  expect((await saved(page, id)).props.tableColumnWidths).toHaveLength(4);
  await page.reload();
  await expect.poll(async () => Math.round((await cell(page, 0, 1).boundingBox())!.width - before)).toBe(60);

  const blockMenu = async (name: string) => {
    await cell(page, 1, 1).hover();
    await page.locator('[data-handle="table"]').click();
    await page.getByTestId("block-menu").getByText(name, { exact: true }).click();
  };
  await blockMenu("Header column");
  await expect(page.locator(".bx2-table th[scope=row]")).toHaveCount(3);
  await blockMenu("Fit to page width");
  const widths = (await saved(page, id)).props.tableColumnWidths as number[];
  expect(new Set(widths).size).toBe(1);
  await blockMenu("Reset column widths");
  expect((await saved(page, id)).props.tableColumnWidths).toBeUndefined();
});

test("„+“ an den Rändern: Klick eine, Ziehen mehrere, zurück nur Leere", async ({ page }) => {
  const id = await open(page);
  const size = async () => { const t = await text(page, id); return [t.length, t[0]!.length]; };
  await cell(page, 1, 1).hover();
  await page.getByRole("button", { name: "Add row" }).click();
  await expect.poll(size).toEqual([5, 4]);
  await page.getByRole("button", { name: "Add column" }).click();
  await expect.poll(size).toEqual([5, 5]);
  const plus = page.getByRole("button", { name: "Add row" }), h = (await cell(page, 4, 0).boundingBox())!.height, at = await middle(plus);
  await dragTo(page, plus, { x: at.x, y: at.y + h * 3 }, false);
  // Die Vorschau bleibt, auch wenn der Zeiger längst unter der Tabelle ist
  await expect(page.locator(".bx2-table-ghost")).toBeVisible();
  await page.mouse.up();
  await expect.poll(size).toEqual([8, 5]);
  const now = await middle(plus);
  await dragTo(page, plus, { x: now.x, y: now.y - h * 20 });
  await expect.poll(size).toEqual([4, 5]);
});

test("Tastatur: Tab legt eine Zeile an, Pfeile wechseln erst am Rand des Textes, Escape wählt den Block", async ({ page }) => {
  const id = await open(page);
  await cell(page, 3, 3).click();
  await page.keyboard.press("Tab");
  await expect(cell(page, 4, 0)).toBeFocused();
  await page.keyboard.type("Fifth");
  await expect.poll(async () => (await text(page, id))[4]![0]).toBe("Fifth");
  // Die lange Notiz bricht um: ↓ geht erst in ihre zweite Zeile, dann eine Zelle tiefer
  await cell(page, 1, 3).click({ position: { x: 30, y: 12 } });
  await page.keyboard.press("ArrowDown");
  await expect(cell(page, 1, 3)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(cell(page, 2, 3)).toBeFocused();
  await page.keyboard.press(mod("a"));
  await page.keyboard.press(mod("a"));
  await expect(selection(page)).toBeVisible();
  await page.keyboard.press(mod("a"));
  await expect(page.locator('.bx2-block[data-block-id="table"]')).toHaveAttribute("data-selected", "");
  await expect(selection(page)).toHaveCount(0);
});

type MentionSearch = {
  __based: Based & { client: { findPages(q: string, n?: number): Promise<unknown> } };
  release(): void;
  friday(): void;
  attempts: number;
};

/** Antworten in festgelegter Reihenfolge. Die erste Suche zu „Light“ scheitert, der erste Retry wartet, der zweite gelingt. */
async function startMention(page: Page, where: "Text" | "Zelle", mode: "retry" | "choose" | "race" | "slow" | "count") {
  await open(page);
  await page.evaluate(async (mode) => {
    const lab = globalThis as unknown as MentionSearch;
    const { client } = lab.__based, find = client.findPages.bind(client);
    await client.command({ op: "createPage", title: "Lighthouse" });
    lab.attempts = 0;
    const waiting = new Promise<void>((resolve) => { lab.release = resolve; });
    const friday = new Promise<void>((resolve) => { lab.friday = resolve; });
    client.findPages = async (q, n) => {
      if (mode === "slow") { await (q === "fri" ? friday : waiting); return []; }
      if (mode !== "count" && q !== (mode === "race" ? "Light" : "tomorrow")) return [];
      lab.attempts++;
      if (mode === "choose" && lab.attempts === 2) await waiting;
      if (mode === "race") {
        if (lab.attempts === 2) await waiting;
        else if (lab.attempts > 2) return find(q, n);
      }
      throw new Error("Search unavailable");
    };
  }, mode);
  const field = where === "Text" ? page.locator('[data-editable-id="before"]') : cell(page, 1, 2);
  await field.click();
  await moveCaretToEdge(field, "end");
  const list = page.getByTestId("mention-menu");
  const retry = list.getByRole("option", { name: "Retry" });
  const status = list.getByRole("status");
  const release = (query?: "fri") => page.evaluate((query) => {
    const lab = globalThis as unknown as MentionSearch;
    if (query === "fri") lab.friday(); else lab.release();
    return new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
  }, query);
  return { field, list, status, retry, release };
}

for (const where of ["Text", "Zelle"] as const) {
  test(`@ in ${where} behält die Wahl von Tomorrow während Retry`, async ({ page }) => {
    const { field, list, status, retry, release } = await startMention(page, where, "choose");
    await page.keyboard.type(" @tomorrow");
    await expect(retry).toBeVisible();
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Enter");
    await page.keyboard.press("ArrowDown");
    const tomorrow = list.getByRole("option", { name: "Tomorrow" });
    await expect(tomorrow).toHaveAttribute("aria-selected", "true");
    await release();
    await expect(status).toContainText("Save any open work, then reload Based.");
    await expect(tomorrow).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expect(field.locator(".bx2-mention[data-date]")).toHaveCount(1);
  });

  test(`@ in ${where} hält Retry nach einem Fehlschlag neben Tomorrow gewählt`, async ({ page }) => {
    const { field, retry, status } = await startMention(page, where, "retry");
    await page.keyboard.type(" @tomorrow");
    await expect(retry).toBeVisible();
    await page.keyboard.press("ArrowUp");
    await expect(retry).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expect(status).toContainText("Save any open work, then reload Based.");
    await expect(retry).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expect.poll(() => page.evaluate(() => (globalThis as unknown as MentionSearch).attempts)).toBe(3);
    await expect(field.locator(".bx2-mention")).toHaveCount(0);
  });

  test(`@ in ${where} behält den jüngeren Treffer nach verspätetem Fehlschlag`, async ({ page }) => {
    const { field, list, retry, release } = await startMention(page, where, "race");
    await page.keyboard.type(" @Light");
    await retry.click();
    await retry.click();
    const hit = list.getByRole("option", { name: /^Lighthouse/ });
    await expect(hit).toBeVisible();
    await release();
    await expect(retry).toHaveCount(0);
    await page.keyboard.press("Enter");
    await expect(field.locator(".bx2-mention")).toContainText("Lighthouse");
  });
}

for (const where of ["Text", "Zelle"] as const) {
  for (const early of [false, true]) {
    test(`@ in ${where} verschiebt das zweite Menü mit der ersten Erwähnung (Enter ${early ? "vor" : "nach"} der zweiten Antwort)`, async ({ page }) => {
      const { field, list, release } = await startMention(page, where, "slow");
      await page.keyboard.type(" @tom");
      await page.keyboard.press("Enter");
      await page.keyboard.type(" and @fri");
      if (!early) {
        await release("fri");
        await expect(list.getByRole("option").first()).toBeVisible();
      }
      await release();
      const dates = field.locator(".bx2-mention[data-date]");
      await expect(dates).toHaveCount(1);
      await page.keyboard.press("Enter");
      if (early) await release("fri");
      await expect(dates).toHaveCount(2);
      await page.keyboard.type("ok");
      await expect(field).toContainText(/ and @[^@]*ok/);
    });
  }

  test(`@ in ${where} sucht weiter, wenn die erste Erwähnung beim Tippen der zweiten eintrifft`, async ({ page }) => {
    const { field, list, release } = await startMention(page, where, "slow");
    await page.keyboard.type(" @tom");
    await page.keyboard.press("Enter");
    await page.keyboard.type(" and @f");
    await release();
    const dates = field.locator(".bx2-mention[data-date]");
    await expect(dates).toHaveCount(1);
    await page.keyboard.type("ri");
    await release("fri");
    await expect(list.getByRole("option").first()).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(dates).toHaveCount(2);
    await expect(field).not.toContainText("@fri");
  });
}

test("@ in Zelle lässt Enter nach dem Zellwechsel der neuen Zelle", async ({ page }) => {
  const { field, release } = await startMention(page, "Zelle", "slow");
  await page.keyboard.type(" @tom");
  // Enter unmittelbar nach dem Fokuswechsel, noch vor dem nächsten selectionchange.
  await cell(page, 1, 1).evaluate((target) => {
    target.focus();
    target.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  await release();
  await expect(cell(page, 2, 1)).toBeFocused();
  await expect(field).toContainText("@tom");
  await expect(field.locator(".bx2-mention")).toHaveCount(0);
});

test("@ in Zelle übernimmt bei Enter vor der ersten Antwort das Datum an Ort und Stelle", async ({ page }) => {
  const { field, list, release } = await startMention(page, "Zelle", "slow");
  await page.keyboard.type(" @tomorrow");
  await page.keyboard.press("Enter");
  await release();
  await expect(field.locator(".bx2-mention[data-date]")).toHaveCount(1);
  await expect(field).toBeFocused();
  await expect(list).toHaveCount(0);
});

test("@ in Zelle lässt den Cursor beim Weiterschreiben hinter der ausstehenden Erwähnung", async ({ page }) => {
  const { field, release } = await startMention(page, "Zelle", "slow");
  await page.keyboard.type(" @tomorrow");
  await page.keyboard.press("Enter");
  await page.keyboard.type(" at");
  await release();
  await expect(field.locator(".bx2-mention[data-date]")).toHaveCount(1);
  await page.keyboard.type(" noon");
  await expect(field).toContainText("at noon");
});

test("@ in Zelle zählt Tippen einmal und erst Retry als weiteren Fehlschlag", async ({ page }) => {
  const { status, retry } = await startMention(page, "Zelle", "count");
  await page.keyboard.type(" @Light", { delay: 60 });
  await expect.poll(() => page.evaluate(() => (globalThis as unknown as MentionSearch).attempts)).toBeGreaterThan(3);
  await expect(status).toHaveText("Couldn’t search pages.");
  await page.keyboard.press("ArrowDown");
  await expect(retry).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(status).toContainText("Save any open work, then reload Based.");
  await expect(retry).toHaveAttribute("aria-selected", "true");
});

test("@ in einer Zelle bei gescheiterter Seitensuche: Hinweis statt „New page“, Retry findet die Seite", async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const lab = globalThis as unknown as { broken: boolean; __based: Based & { client: { findPages(q: string, n?: number): Promise<unknown> } } };
    await lab.__based.client.command({ op: "createPage", title: "Lighthouse" });
    const { client } = lab.__based, find = client.findPages.bind(client);
    lab.broken = true;
    client.findPages = (q, n) => (lab.broken ? Promise.reject(new Error("Part of Based couldn't load.")) : find(q, n));
  });
  await cell(page, 3, 3).click();
  await moveCaretToEdge(cell(page, 3, 3), "end");
  await page.keyboard.type(" @Light");
  const menu = page.getByTestId("mention-menu");
  await expect(menu.getByRole("status")).toHaveText("Couldn’t search pages.");
  await expect(menu.getByRole("listbox").getByRole("status")).toHaveCount(0);
  await expect(menu.getByText(/New page/)).toHaveCount(0);
  await page.evaluate(() => { (globalThis as unknown as { broken: boolean }).broken = false; });
  // ohne Maus: Pfeiltaste wählt „Retry“, Enter sucht noch einmal
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("option", { name: "Retry" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await menu.getByRole("option", { name: /^Lighthouse/ }).click();
  await expect(cell(page, 3, 3).locator(".bx2-mention")).toContainText("Lighthouse");
});

test("@ in einer Zelle erwähnt eine Seite, ⌘K setzt einen Link", async ({ page }) => {
  const id = await open(page);
  await page.evaluate(() => (globalThis as unknown as { __based: Based }).__based.client.command({ op: "createPage", title: "Lighthouse" }));
  await cell(page, 3, 3).click();
  await moveCaretToEdge(cell(page, 3, 3), "end");
  await page.keyboard.type(" @Light");
  await page.getByTestId("mention-menu").getByRole("option", { name: /^Lighthouse/ }).click();
  await expect(cell(page, 3, 3).locator(".bx2-mention")).toContainText("Lighthouse");
  await page.keyboard.type("ok");
  await expect.poll(async () => (await text(page, id))[3]![3]).toBe("Short chapters Lighthouse ok");
  await cell(page, 1, 1).click();
  await page.keyboard.press(mod("a"));
  await page.keyboard.press(mod("k"));
  await page.getByTestId("link-popover").getByRole("textbox").fill("example.com/mira");
  await page.keyboard.press("Enter");
  await expect(cell(page, 1, 1).locator("a")).toHaveAttribute("href", "https://example.com/mira");
  await expect(cell(page, 1, 1)).toBeFocused();
});

test("Gelöscht wird die letzte Zeile nur mit der ganzen Tabelle", async ({ page }) => {
  const id = await open(page);
  await cell(page, 0, 0).hover();
  await grip(page, "row").click();
  await expect(menu(page).getByRole("menuitemcheckbox", { name: "Header row" })).toHaveAttribute("aria-checked", "true");
  await menu(page).getByRole("menuitemcheckbox", { name: "Header row" }).click();
  await expect(page.locator(".bx2-table th")).toHaveCount(0);
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press(mod("Backspace"));
  await expect(page.locator(".bx2-table")).toHaveCount(0);
  await page.keyboard.press(mod("z"));
  await expect(page.locator(".bx2-table")).toHaveCount(1);
  expect((await text(page, id)).length).toBe(4);
});

// Issue 677. Bilder mit BASED_SCREENSHOTS=1 (Chromium): web-table-to-database-<schritt>-<theme>-<breite>.png
for (const theme of ["light", "dark"] as const) {
  stored(`Blockmenü: „Turn into database“ behält jeden Inhalt, ein ⌘Z holt die Tabelle zurück (${theme})`, async ({ page, browserName }) => {
    const shots = async (step: string) => {
      if (process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium") return;
      for (const [width, height] of [[1280, 820], [900, 600], [1728, 1000], [375, 812]] as const) {
        await page.setViewportSize({ width, height });
        await page.screenshot({ path: `test-results/screens/web-table-to-database-${step}-${theme}-${width}.png`, animations: "disabled" });
      }
      await page.setViewportSize({ width: 1280, height: 820 });
    };
    await page.emulateMedia({ colorScheme: theme });
    // Eigene Kennung: WebKit teilt den Speicher zwischen Läufen, an „table“ hingen sonst Ansichten aus früheren.
    const table = "table-" + Date.now();
    const id = await open(page, [...ROWS, ["", "", "", ""]], {}, table);
    const before = await saved(page, id, table);
    await shots("before");
    await cell(page, 1, 1).hover();
    await page.locator(`[data-handle="${table}"]`).click();
    await shots("menu");
    await page.getByTestId("block-menu").getByRole("menuitem", { name: "Turn into database" }).click();

    const db = page.locator(".shell-database.inline"), row = (name: string) => db.locator("[data-row-id]").filter({ hasText: name });
    await expect(db.getByRole("columnheader")).toContainText(["Title", "Author", "Mood", "Notes"]);
    await expect(db.locator("[data-row-id]")).toHaveCount(4);
    await expect(row("Seven Harbours")).toContainText("Has a map, see publisher");
    await expect(row("Seven Harbours").locator(".b")).toHaveText("map");
    await expect(row("Seven Harbours").getByRole("link", { name: "publisher" })).toHaveAttribute("href", "https://example.com/harbours");
    await expect(page.locator(".bx2-table")).toHaveCount(0);
    await expect(page.getByText("Books for the next months.")).toBeVisible();
    await shots("after");

    await page.keyboard.press(mod("z"));
    await expect(page.locator(".bx2-table")).toHaveCount(1);
    await expect(db).toHaveCount(0);
    expect(await saved(page, id, table)).toEqual(before);
    await page.keyboard.press(mod("Shift+z"));
    await expect(db.locator("[data-row-id]")).toHaveCount(4);
    await page.reload();
    await expect(db.locator("[data-row-id]")).toHaveCount(4);
    await expect(row("Seven Harbours").locator(".b")).toHaveText("map");
  });
}

test("Gesperrte Seite: lesen und kopieren geht, ändern nicht", async ({ page }) => {
  const id = await open(page);
  await page.evaluate(async (id) => {
    const { store } = await (globalThis as unknown as { __based: Based }).__based.client.openPage(id);
    const b = store.blocks.get(id)!;
    store.transact("Lock page", (tx) => tx.put({ kind: "block", data: { ...b, props: { ...b.props, format: { locked: true } } } }));
  }, id);
  await expect(page.locator('[data-cell][contenteditable="true"]')).toHaveCount(0);
  const before = await saved(page, id);
  await cell(page, 2, 1).click();
  await expect(grip(page, "row")).toHaveCount(0);
  await expect(page.locator(".bx2-table-plus")).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: "Turn into database" })).toHaveCount(0);
  await page.keyboard.type("no");
  await page.keyboard.press("Backspace");
  await page.keyboard.press(mod("Backspace"));
  expect(await saved(page, id)).toEqual(before);
});

test.describe("Touch", () => {
  test.use({ hasTouch: true });
  test("Tippen auf eine Zelle zeigt die Griffe, der Griff öffnet das Menü", async ({ page }) => {
    const id = await open(page);
    await cell(page, 2, 1).tap();
    await grip(page, "row").tap();
    await menu(page).getByRole("menuitem", { name: "Insert below" }).tap();
    await expect.poll(async () => (await text(page, id)).length).toBe(5);
    expect((await text(page, id))[3]).toEqual(["", "", "", ""]);
  });
});
