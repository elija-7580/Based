// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Tabellen und Spalten in einer Seite, die iOS zeichnet: was das Web beschreibt, was ein Tipp dort bewirkt und wann die
// Seite doch im Web bleibt. Die Regeln selbst prüfen src/mobile/pageTable.test.ts und packages/core/test/editor-flat.test.ts,
// wie es aussieht testTable in apps/mobile/ios/UITests.
import { expect, test, type Page } from "@playwright/test";
import { act, bars, edit, kept, openShell, part, text, type Shell } from "./native-shell.js";

interface Row { id?: string; cells: { t: string; m?: string; color?: string }[][]; colors?: (string | null)[] }
interface Patch { id: string; first?: true; cols: number; headerRow?: true; headerColumn?: true; widths?: number[]; colors?: (string | null)[]; at: number; gone: number; rows: Row[] }
interface Cell { id: string; row: number; col: number }
/** Was die Hülle an Tabellen bekam: der Stand, jedes einzelne Stück und die Zelle, in der es weitergeht. */
interface Tables { all: Record<string, Omit<Patch, "rows"> & { rows: Row[] }>; sent: Patch[]; cell?: Cell }
type TableShell = Shell & { tables: Tables };

test.use({ viewport: { width: 402, height: 874 }, hasTouch: true });
test.beforeEach(async ({ page }) => {
  await openShell(page);
  await page.evaluate(() => {
    const shell = window as unknown as TableShell;
    const port = (shell.webkit as { messageHandlers: { basedBars: { postMessage(m: unknown): Promise<unknown> } } }).messageHandlers.basedBars, pass = port.postMessage;
    shell.tables = { all: {}, sent: [] };
    port.postMessage = (m) => {
      const { op, part: name, model } = m as { op: string; part?: string; model?: { tables?: Patch[]; cell?: Cell } };
      if (op === "part" && name === "text" && model) {
        for (const p of model.tables ?? []) {
          const rows = p.first ? [] : [...shell.tables.all[p.id]!.rows];
          rows.splice(p.at, p.gone, ...p.rows);
          shell.tables.all[p.id] = { ...p, rows };
          shell.tables.sent.push(p);
        }
        if (model.cell) shell.tables.cell = model.cell;
      }
      return pass.call(port, m);
    };
  });
});

const tables = (page: Page) => page.evaluate(() => (window as unknown as TableShell).tables);
/** Die einzige Tabelle der Seite, Zeile für Zeile. */
const grid = async (page: Page) => {
  const t = Object.values((await tables(page)).all)[0]!;
  return t.rows.map((r) => Array.from({ length: t.cols }, (_, c) => (r.cells[c] ?? []).map((x) => x.t).join("")).join("|"));
};
const lines = async (page: Page) => ((await text(page))?.lines ?? []).map((l) => `${l.depth}${l.kind}:${l.runs?.map((r) => r.t).join("") ?? l.thing!.title}`);
const at = async (page: Page, words: string) => { let n = 0; for (const l of (await text(page))!.lines) { const t = l.runs?.map((r) => r.t).join("") ?? "\uFFFC"; if (t === words) return n; n += t.length + 1; } throw new Error("Keine Zeile " + words); };
const write = async (page: Page, words: string) => { for (const c of words) { const from = (await text(page))!.caret?.from ?? 0; await edit(page, { op: "text", from, to: from, insert: c }); } };
const pick = async (page: Page, title: string) => {
  const hit = async () => (await text(page))!.suggest.find((s) => s.title === title);
  await expect.poll(async () => !!(await hit())).toBe(true);
  await edit(page, { op: "pick", id: (await hit())!.id });
};
type B = { type: string; text?: unknown; props?: Record<string, unknown>; kids?: B[] };
/** Seite mit diesen Blöcken, wie sie im Workspace stehen. */
const make = (page: Page, title: string, blocks: B[]) => page.evaluate(async ([t, list]) => {
  type Tx = { put(r: unknown): void };
  const client = (window as unknown as Shell).__based.client as unknown as { command(c: unknown): Promise<string>; openPage(id: string): Promise<{ store: { transact(label: string, f: (tx: Tx) => void): void } }> };
  const id = await client.command({ op: "createPage", title: t }), { store } = await client.openPage(id), now = Date.now() / 1000 - 978307200;
  store.transact("Seed", (tx) => {
    const put = (all: B[], parent: string) => all.forEach(({ kids, ...b }, i) => {
      const own = crypto.randomUUID();
      tx.put({ kind: "block", data: { id: own, parent: "b:" + parent, sk: "b" + String(i).padStart(4, "0") + "V", createdAt: now, updatedAt: now, ...b } });
      if (kids) put(kids, own);
    });
    put(list as B[], id);
  });
  return id;
}, [title, blocks] as const);
const go = async (page: Page, id: string) => {
  await page.evaluate((x) => { location.hash = "page-" + x; }, id);
  await expect.poll(async () => (await text(page))?.page).toBe(id);
};
const row = (...cells: unknown[]): B => ({ type: "tableRow", props: { cells } });

kept("„/“ setzt eine Tabelle ein, geschrieben wird gleich in der ersten Zelle, und der Browser zeigt dasselbe", async ({ page, context }) => {
  const id = await make(page, "Costs", []);
  await go(page, id);
  await edit(page, { op: "end" });
  await write(page, "/table");
  await pick(page, "Simple table");
  await expect.poll(async () => (await tables(page)).cell).toMatchObject({ row: 0, col: 0 });
  await expect.poll(async () => (await bars(page))?.screen).toBe("page:" + id);
  await expect(page.getByTestId("block-editor")).toHaveCount(0);
  const table = (await tables(page)).cell!.id;
  expect((await text(page))!.lines.find((l) => l.id === table)).toMatchObject({ kind: "thing", thing: { title: "Table", table: true } });
  expect((await tables(page)).all[table]).toMatchObject({ first: true, cols: 2, headerRow: true });
  const cell = (r: number, c: number, words: string) => edit(page, { op: "cell", id: table, row: r, col: c, text: words });
  await cell(0, 0, "What");
  await cell(0, 1, "Price");
  await cell(1, 0, "Van");
  await expect.poll(() => grid(page)).toEqual(["What|Price", "Van|"]);

  // Eine Zeile darunter, eine Spalte rechts, Kopfspalte: Geschrieben wird in der neuen Zelle weiter.
  const does = (what: string, r: number, c: number) => edit(page, { op: "table", id: table, do: what, row: r, col: c, write: true });
  await does("row", 0, 1);
  await expect.poll(async () => (await tables(page)).cell).toEqual({ id: table, row: 1, col: 1 });
  await cell(1, 0, "Boxes");
  await does("column", 1, 0);
  await expect.poll(async () => (await tables(page)).cell).toEqual({ id: table, row: 1, col: 1 });
  await does("headerColumn", 0, 0);
  await expect.poll(() => grid(page)).toEqual(["What||Price", "Boxes||", "Van||"]);
  expect((await tables(page)).all[table]).toMatchObject({ headerRow: true, headerColumn: true });
  await does("deleteRow", 2, 0);
  await does("deleteColumn", 0, 1);
  await expect.poll(() => grid(page)).toEqual(["What|Price", "Boxes|"]);
  await edit(page, { op: "undo" });
  await edit(page, { op: "undo" });
  await expect.poll(() => grid(page)).toEqual(["What||Price", "Boxes||", "Van||"]);

  // Grün hinter einer Zelle, gelb hinter ihrer Spalte; die Hand bleibt in der Zelle.
  const paint = (r: number, c: number, more: object) => edit(page, { op: "table", id: table, do: "color", row: r, col: c, cols: 3, write: true, ...more });
  await paint(1, 0, { color: "greenBackground" });
  await expect.poll(async () => (await tables(page)).cell).toEqual({ id: table, row: 1, col: 0 });
  await expect.poll(async () => (await tables(page)).all[table]!.rows[1]!.colors).toEqual(["greenBackground", null, null]);
  await paint(0, 2, { color: "yellowBackground", whole: "column" });
  await expect.poll(async () => (await tables(page)).all[table]!.colors).toEqual([null, null, "yellowBackground"]);

  // Unter der Tabelle geht der Text weiter.
  await edit(page, { op: "table", id: table, do: "leave", row: 2, col: 0 });
  await write(page, "Paid in May");
  await expect.poll(() => lines(page)).toEqual(["0thing:Table", "0text:Paid in May"]);

  // Ohne Hülle zeigt der Browser dieselbe Tabelle.
  await expect.poll(() => page.evaluate(() => (window as unknown as { __based: { client: { getState(): { status: { state: string } } } } }).__based.client.getState().status.state)).toBe("local");
  const other = await context.newPage();
  await other.setViewportSize({ width: 1280, height: 820 });
  await other.goto("/#page-" + id);
  await expect(other.getByTestId("block-editor").getByText("Boxes")).toBeVisible({ timeout: 30000 });
  await expect(other.getByTestId("block-editor").getByText("Paid in May")).toBeVisible();
  const ground = (r: number, c: number) => other.locator(`[data-cell="${r}:${c}"]`).locator("xpath=..").evaluate((el) => getComputedStyle(el).backgroundColor);
  const [green, yellow, head, plain] = await Promise.all([ground(1, 0), ground(1, 2), ground(0, 2), ground(1, 1)]);
  expect(head).toBe(yellow);
  expect(new Set([green, yellow, plain]).size).toBe(3);
  await other.close();

  await edit(page, { op: "table", id: table, do: "delete", row: 0, col: 0 });
  await expect.poll(() => lines(page)).toEqual(["0text:Paid in May"]);
});

test("Eine Tabelle kommt mit Farben, Formaten und Breiten; in einer großen geht nur die geänderte Zeile hinüber", async ({ page }) => {
  await go(page, await make(page, "Offers", [
    { type: "text", text: "Before" },
    { type: "table", props: { tableColumns: 2, tableHeaderRow: true, tableColumnWidths: [120, 260], tableColumnColors: ["default", "blueBackground"] }, kids: [row("Company", "Price"), row([{ t: "Schmid", m: { b: true } }], "480")] },
    { type: "text", text: "After" },
  ]));
  expect(await lines(page)).toEqual(["0text:Before", "0thing:Table", "0text:After"]);
  const small = Object.values((await tables(page)).all)[0]!;
  expect(small).toMatchObject({ cols: 2, headerRow: true, widths: [120, 260], colors: [null, "blueBackground"] });
  expect(small.rows[1]!.cells[0]).toEqual([{ t: "Schmid", m: "b" }]);

  await page.evaluate(() => { (window as unknown as TableShell).tables = { all: {}, sent: [] }; });
  await go(page, await make(page, "Long list", [{ type: "table", props: { tableColumns: 10 }, kids: Array.from({ length: 100 }, (_, r) => row(...Array.from({ length: 10 }, (_, c) => `r${r}c${c}`))) }]));
  const big = Object.values((await tables(page)).all)[0]!;
  expect(big.rows).toHaveLength(100);
  await page.evaluate(() => { (window as unknown as TableShell).tables.sent = []; });
  await edit(page, { op: "cell", id: big.id, row: 57, rid: big.rows[57]!.id, col: 3, text: "changed" });
  await expect.poll(async () => (await tables(page)).sent.length).toBe(1);
  const [only] = (await tables(page)).sent;
  expect(only).toMatchObject({ at: 57, gone: 1 });
  expect(only!.rows).toHaveLength(1);
  expect(only!.rows[0]!.cells[3]).toEqual([{ t: "changed" }]);
  // Text über der Tabelle zu ändern schickt sie gar nicht.
  await edit(page, { op: "undo" });
  await expect.poll(async () => (await grid(page))[57]).toContain("r57c3");
});

kept("Spalten stehen untereinander, Getipptes bleibt in seiner Spalte, am Computer stehen sie nebeneinander", async ({ page, context }) => {
  const id = await make(page, "Two sides", [
    { type: "text", text: "Top" },
    { type: "columnList", kids: [
      { type: "column", kids: [{ type: "heading3", text: "Left" }, { type: "text", text: "Pack" }] },
      { type: "column", kids: [{ type: "heading3", text: "Right" }, { type: "table", props: { tableColumns: 1 }, kids: [row("Cell")] }] },
    ] },
    { type: "text", text: "Bottom" },
  ]);
  await go(page, id);
  expect(await lines(page)).toEqual(["0text:Top", "0h3:Left", "0text:Pack", "0h3:Right", "0thing:Table", "0text:Bottom"]);
  const pack = await at(page, "Pack") + 4;
  await edit(page, { op: "text", from: pack, to: pack, insert: "\n" });
  await write(page, "Label");
  // ⌫ am Anfang der rechten Spalte: Aus der Überschrift wird Text wie im Browser, in die linke Spalte rutscht er nie.
  const back = async () => { const right = await at(page, "Right"); await edit(page, { op: "text", from: right - 1, to: right, insert: "" }); };
  await back();
  await expect.poll(async () => (await lines(page))[4]).toBe("0text:Right");
  await back();
  await back();
  await expect.poll(() => lines(page)).toEqual(["0text:Top", "0h3:Left", "0text:Pack", "0text:Label", "0text:Right", "0thing:Table", "0text:Bottom"]);

  await expect.poll(() => page.evaluate(() => (window as unknown as { __based: { client: { getState(): { status: { state: string } } } } }).__based.client.getState().status.state)).toBe("local");
  const other = await context.newPage();
  await other.setViewportSize({ width: 1280, height: 820 });
  await other.goto("/#page-" + id);
  const editor = other.getByTestId("block-editor");
  await expect(editor.getByText("Label")).toBeVisible({ timeout: 30000 });
  const [a, b, c] = await Promise.all(["Left", "Label", "Right"].map(async (t) => (await editor.getByText(t, { exact: true }).boundingBox())!));
  // Rechts neben „Left“, nicht unter der ersten Spalte.
  expect(c!.y).toBeLessThan(b!.y);
  expect(c!.x).toBeGreaterThan(a!.x + 100);
  expect(Math.abs(a!.x - b!.x)).toBeLessThan(4);
  await other.close();
});

test("„/2 columns“ legt Spalten an, und geschrieben wird in der ersten", async ({ page }) => {
  const id = await make(page, "Fresh", []);
  await go(page, id);
  await edit(page, { op: "end" });
  await write(page, "/2 col");
  await pick(page, "2 columns");
  await write(page, "One");
  await expect.poll(() => lines(page)).toEqual(["0text:One", "0text:"]);
  await expect.poll(async () => (await bars(page))?.screen).toBe("page:" + id);
});

test("Steht in einer Spalte etwas, das iOS nicht zeichnet, bleibt die ganze Seite im Web", async ({ page }) => {
  const id = await make(page, "Meeting", [{ type: "columnList", kids: [{ type: "column", kids: [{ type: "text", text: "Left" }] }, { type: "column", kids: [{ type: "transcript" }] }] }]);
  await page.evaluate((x) => { location.hash = "page-" + x; }, id);
  await expect(page.getByTestId("block-editor").getByText("Left")).toBeVisible();
  expect(await part(page, "page")).toBeFalsy();
  await act(page, "page", "tap", id);
  await expect.poll(async () => (await bars(page))?.screen).toBeUndefined();
});
