// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Der Start wartet an mehreren Stellen auf den Browser (IndexedDB, OPFS, Worker). In WebKit bleibt eine Antwort vereinzelt
// aus; hier ist das gezielt nachgestellt. Es muss weitergehen, mit den vorhandenen Daten, und das Log nennt den Schritt.

test.describe.configure({ timeout: 90_000 });

let ctx: BrowserContext;
let dir: string;
test.beforeEach(async ({ playwright, browserName, baseURL }) => {
  dir = mkdtempSync(join(tmpdir(), "based-starthang-"));
  ctx = await playwright[browserName].launchPersistentContext(dir, { baseURL: baseURL! });
});
test.afterEach(async () => {
  await ctx.close();
  rmSync(dir, { recursive: true, force: true });
});
const tab = async () => ctx.pages()[0] ?? (await ctx.newPage());
const ready = (page: Page, timeout = 10_000) => expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout });

type Lab = { __based: { client: { command(c: unknown): Promise<string>; settled(): Promise<void>; getState(): { status: { state: string } } } } };
/** Workspace mit einer eigenen Seite; danach ist die Datei geschrieben. */
async function seed(page: Page) {
  await page.goto("/");
  await ready(page);
  await page.evaluate(async () => {
    const { client } = (globalThis as unknown as Lab).__based;
    await client.command({ op: "createPage", title: "Meine Daten" });
    await client.settled();
  });
}
const logOf = (page: Page) => page.evaluate(() => (localStorage.getItem("based.session") ?? "") + JSON.stringify(Object.entries(localStorage)));
const mine = (page: Page) => page.getByRole("treeitem", { name: "Meine Daten" });

test("IndexedDB antwortet nie: die App zeichnet sofort, öffnet die Daten und nennt es nicht „kein Server“", async () => {
  const page = await tab();
  await seed(page);
  await page.evaluate(() => localStorage.setItem("based.syncSaved", "true"));
  // Jedes `open` und `databases` ohne Ereignis, wie in WebKit gesehen.
  await page.addInitScript(() => {
    IDBFactory.prototype.open = () => ({} as IDBOpenDBRequest);
    IDBFactory.prototype.databases = () => new Promise(() => undefined);
  });
  await page.reload();
  await expect(page.getByTestId("based-root")).toBeVisible({ timeout: 5000 });
  await ready(page, 40_000);
  await expect(mine(page)).toBeVisible();
  await expect(page.getByTestId("app-notice")).toContainText("couldn't read your server settings");
});

test("Der Store-Worker lädt beim ersten Mal nicht: ein zweiter startet, die Daten sind da", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "Playwright fängt Worker-Skripte nur in Chromium ab");
  const page = await tab();
  await seed(page);
  let refused = 0;
  await ctx.route(/store\.worker-[^/]*\.js/, (route) => (refused++ === 0 ? route.abort() : route.continue()));
  await page.reload();
  await ready(page);
  await expect(mine(page)).toBeVisible();
  expect(refused).toBeGreaterThan(1);
});

test("Dateien noch von einem endenden Fenster gehalten: warten statt leer im Speicher beginnen", async () => {
  const page = await tab();
  await seed(page);
  // Ein anderer Kontext hält die Pool-Dateien 8 s lang (länger als die frühere Frist von 5 s), ohne das Web Lock.
  await page.goto("/third-party-licenses.txt");
  const holder = await ctx.newPage();
  await holder.goto("/third-party-licenses.txt");
  await holder.evaluate(() => new Promise<void>((resolve, reject) => {
    const code = `(async () => {
      const held = [];
      const walk = async (dir) => { for await (const h of dir.values()) h.kind === "file" ? held.push(await h.createSyncAccessHandle()) : await walk(h); };
      const root = await navigator.storage.getDirectory();
      for (let i = 0; ; i++) {
        try { await walk(await root.getDirectoryHandle(".based-sahpool")); break; }
        catch (e) { held.splice(0).forEach((h) => h.close()); if (i > 40) { postMessage(String(e)); return; } await new Promise((r) => setTimeout(r, 100)); }
      }
      postMessage("held");
      setTimeout(() => held.forEach((h) => h.close()), 8000);
    })()`;
    const w = new Worker(URL.createObjectURL(new Blob([code], { type: "text/javascript" })));
    (globalThis as unknown as { keep: Worker }).keep = w;
    w.onmessage = (e) => (e.data === "held" ? resolve() : reject(new Error(String(e.data))));
  }));
  await page.goto("/");
  await ready(page, 30_000);
  await expect(mine(page)).toBeVisible();
  expect(await page.evaluate(() => (globalThis as unknown as Lab).__based.client.getState().status.state)).toBe("local");
  await expect.poll(() => logOf(page), { timeout: 15_000 }).toContain("still waiting for workspace files");
});
