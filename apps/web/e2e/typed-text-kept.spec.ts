// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Getipptes, das noch niemand gesichert hat, übersteht das Ende der App: Zelle, Idee, Seitenkommentar, Zettel auf dem Board.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readZipEntries, zipEntryData } from "@based/core";
import { createFromMenu } from "./create-from-menu.js";
import { expect, test as base, type BrowserContext, type Page } from "@playwright/test";

type Client = { command(c: object): Promise<string>; settled(): Promise<void>; exportWorkspace(kind: string): Promise<{ data: Uint8Array }> };
type App = { __based: { client: Client } };
const ready = (page: Page) => expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");

// Dauerhaftes Profil: im flüchtigen speichert WebKit nichts (BSD-416, persist-reload.spec.ts).
const test = base.extend<{ app: BrowserContext }>({
  app: async ({ playwright, browserName, baseURL, launchOptions }, use) => {
    const dir = mkdtempSync(join(tmpdir(), "based-kept-"));
    const ctx = await playwright[browserName].launchPersistentContext(dir, { ...launchOptions, baseURL: baseURL! });
    await use(ctx);
    await ctx.close();
    rmSync(dir, { recursive: true, force: true });
  },
});
const start = async (app: BrowserContext) => { const page = app.pages()[0]!; await page.goto("/"); await ready(page); return page; };
/** Der Tab ist weg, ein neuer geht auf: nichts aus dem alten Fenster ist noch da. */
async function reopened(app: BrowserContext, old: Page): Promise<Page> {
  const page = await app.newPage(), hash = new URL(old.url()).hash;
  await old.close();
  await page.goto("/" + hash);
  await ready(page);
  return page;
}

test("An open table cell keeps its text over a reload and a closed tab", async ({ app }) => {
  let page = await start(app);
  await createFromMenu(page, "New database");
  await expect(page.getByRole("columnheader", { name: /Name/ }).first()).toBeVisible();
  const titles = () => page.locator(".dbui-cell.title").allInnerTexts();
  await page.getByRole("button", { name: "New", exact: true }).last().click();
  await expect(page.locator(".dbui-cell-editor")).toBeVisible();
  await page.keyboard.type("Oak");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await titles()).join()).toContain("Oak");
  const type = async (text: string) => {
    await page.locator(".dbui-cell.title").filter({ hasText: "Oak" }).dblclick();
    await expect(page.locator(".dbui-cell-editor input")).toBeFocused();
    await page.keyboard.press("End");
    await page.keyboard.type(text);
  };
  await type(" tree by the river");
  await page.reload();
  await ready(page);
  await expect(page.locator(".dbui-cell.title").filter({ hasText: "Oak tree by the river" })).toBeVisible();
  await type(", planted in spring");
  page = await reopened(app, page);
  await expect(page.locator(".dbui-cell.title").filter({ hasText: "Oak tree by the river, planted in spring" })).toBeVisible();
  // Escape übernimmt wie bisher, und danach kommt kein alter Text zurück
  await type(" again");
  await page.keyboard.press("Escape");
  await page.evaluate(() => (globalThis as unknown as App).__based.client.settled());
  page = await reopened(app, page);
  await expect(page.locator(".dbui-cell.title").filter({ hasText: "planted in spring again" })).toHaveCount(1);
  // Nichts davon liegt zusätzlich als Notiz herum
  await expect(page.getByRole("treeitem", { name: /planted in spring/ })).toHaveCount(0);
});

test("An idea and a page comment come back in a new tab until they are saved or closed, and never in a second open tab", async ({ app }) => {
  let page = await start(app);
  const id = await page.evaluate(() => (globalThis as unknown as App).__based.client.command({ op: "createPage", title: "Offer" }));
  const idea = async () => { await page.goto("/#home"); await page.getByRole("button", { name: "New idea" }).first().click(); return page.getByLabel("Note or link"); };
  const comment = async () => { await page.goto("/#page-" + id); await page.getByRole("button", { name: "Page comments" }).click(); return page.getByLabel("New comment"); };
  await (await comment()).pressSequentially("The price is missing on page two");
  page = await reopened(app, page);
  await expect(await comment()).toHaveValue("The price is missing on page two");
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(page.getByTestId("page-comment")).toHaveCount(1);
  page = await reopened(app, page);
  await expect(await comment()).toHaveValue("");
  await page.getByTestId("page-discussion").getByRole("button", { name: "Close" }).last().click();

  await (await idea()).pressSequentially("A longer idea that should not get lost");
  const second = await app.newPage();
  await second.goto("/#home");
  await ready(second);
  await second.getByRole("button", { name: "New idea" }).first().click();
  await expect(second.getByLabel("Note or link")).toHaveValue("");
  await second.close();
  page = await reopened(app, page);
  await expect(await idea()).toHaveValue("A longer idea that should not get lost");
  await page.getByRole("button", { name: "Save to Inbox" }).click();
  await expect(page.getByLabel("Note or link")).toHaveCount(0);
  page = await reopened(app, page);
  await expect(await idea()).toHaveValue("");
});

test("A note on a board is saved while someone types without a pause", async ({ app }) => {
  const page = await start(app);
  await page.keyboard.press("ControlOrMeta+n");
  await page.keyboard.type("board");
  await page.getByTestId("new-palette").getByRole("option", { name: "New board" }).click();
  const box = (await page.getByTestId("board").boundingBox())!;
  await page.getByTestId("board-tool-note").click();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.type("steady writing without a break ".repeat(2), { delay: 70 });
  // Die Notiz ist noch offen; der Export liest, was der Speicher hat.
  const zip = Buffer.from(await page.evaluate(async () => {
    const { data } = await (globalThis as unknown as App).__based.client.exportWorkspace("archive");
    return Array.from(data);
  }));
  const records = readZipEntries(new Uint8Array(zip)).find((e) => e.path.endsWith(".jsonl"))!;
  const saved = new TextDecoder().decode(zipEntryData(new Uint8Array(zip), records)).includes("steady writing without");
  expect(saved).toBe(true);
});
