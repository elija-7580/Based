// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zwei Tabs schreiben an dieselbe Stelle, und einer lädt neu, bevor seine Fassung gespeichert ist (#1008, #1011): Was
// niemandem widerspricht, ist danach gespeichert, der Rest liegt auf einer Seite „Recovered: …“. Der Hinweis nennt sie,
// bleibt stehen und öffnet sie. Alle Reihenfolgen und Arten von Eingaben prüft src/worker/recovered.test.ts.
// Fotos (BASED_SCREENSHOTS=1, Chromium): test-results/screens/recovered-<fall>-<theme>-<breite>.png.
import { expect, test, type Page, type PlaywrightWorkerArgs } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { editorFields, expectEditable, focusEditorEnd } from "./editor-helpers.js";
import { withWorkspaceOrigin } from "./persistent-workspace.js";

test.describe.configure({ timeout: 120_000 });

interface Store { blocks: Map<string, { props?: { databaseID?: string } }>; databases: Map<string, object>; children(id: string): string[]; transact(name: string, f: (tx: { put(r: unknown): void }) => void): void }
type Based = { __hold?: boolean; __based: { link: { role: string }; client: { command(c: object): Promise<string>; openPage(id: string): Promise<{ store: Store }> } } };
const SIZES = [[375, 812], [900, 600], [1280, 820], [1728, 1000]] as const;

const open = async (page: Page, hash = "") => {
  await page.goto("/" + hash);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-state", "local");
};

/** Zwei Tabs auf der Seite, die `make` im ersten anlegt. `held`: Was der zweite darin schreibt, kommt nie an, und dann lädt er neu. */
async function twoTabs({ playwright, browserName, baseURL }: { playwright: PlaywrightWorkerArgs["playwright"]; browserName: "chromium" | "webkit" | "firefox"; baseURL: string | undefined },
  make: (a: Page) => Promise<string>, run: (a: Page, b: Page, held: (write: () => Promise<void>, meanwhile: () => Promise<void>) => Promise<void>) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), "based-recovered-"));
  await withWorkspaceOrigin(baseURL!, async (origin) => {
    const ctx = await playwright[browserName].launchPersistentContext(dir, { baseURL: origin });
    try {
      await ctx.addInitScript(() => {
        const post = BroadcastChannel.prototype.postMessage;
        BroadcastChannel.prototype.postMessage = function (this: BroadcastChannel, w: { k?: string; msg?: { type: string } }) {
          if (!((window as unknown as { __hold?: boolean }).__hold && w.k === "req" && w.msg?.type === "applyLocal")) post.call(this, w);
        };
      });
      const a = ctx.pages()[0] ?? (await ctx.newPage());
      await open(a);
      const id = await make(a), b = await ctx.newPage();
      b.on("dialog", (d) => void d.accept());
      await open(b, `#page-${id}`);
      expect(await b.evaluate(() => (window as unknown as Based).__based.link.role)).toBe("follower");
      await run(a, b, async (write, meanwhile) => {
        await b.evaluate(() => { (window as unknown as Based).__hold = true; });
        await write();
        await a.bringToFront();
        await meanwhile();
        await b.bringToFront();
        await b.reload();
      });
    } finally {
      await ctx.close();
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  });
}

/** Ganz im Fenster, nichts übereinander, und nichts, was darunter liegt, ist gesperrt. */
async function expectTidy(page: Page) {
  const notice = page.getByTestId("app-notice"), { width, height } = page.viewportSize()!;
  await expect(notice).toBeVisible();
  await expect(page.locator(".shell[data-phone]")).toHaveCount(width <= 375 ? 1 : 0);
  const box = (await notice.boundingBox())!, text = (await notice.locator("span").first().boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(width);
  expect(box.y + box.height).toBeLessThanOrEqual(height);
  for (const name of ["Dismiss", "Open"]) {
    const button = (await notice.getByRole("button", { name }).boundingBox())!;
    expect(button.x >= text.x + text.width || button.y >= text.y + text.height, `${name} liegt neben oder unter dem Text`).toBe(true);
    if (width <= 375) expect(button.height).toBeGreaterThanOrEqual(44);
  }
  // Ein langes Wort im Titel der Seite bricht um.
  expect(await notice.locator("span").first().evaluate((el) => {
    const words = el.firstChild as Text, was = words.data;
    words.data = `“Recovered: ${"W".repeat(60)}”`;
    const fits = el.scrollWidth <= el.clientWidth + 1;
    words.data = was;
    return fits;
  })).toBe(true);
  const covered = await notice.evaluate((el) => {
    const n = el.getBoundingClientRect(), buttons = [...document.querySelectorAll("button, a[href], [role=treeitem]")].filter((b) => !el.contains(b) && b.checkVisibility({ visibilityProperty: true, opacityProperty: true }));
    return buttons.filter((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.left < n.right && r.right > n.left && r.top < n.bottom && r.bottom > n.top; }).map((b) => b.getAttribute("aria-label") ?? b.textContent);
  });
  expect(covered, "verdeckt").toEqual([]);
  if (width <= 375) await expectToastApart(page);
}

/** Am Telefon stehen beide unten: Eine lange Meldung mit „Undo“ steht über dem Hinweis, nicht auf seinen Knöpfen. */
async function expectToastApart(page: Page) {
  const [toast, notice] = await page.evaluate(() => {
    const el = document.createElement("output"), text = document.createElement("span"), undo = document.createElement("button");
    el.className = "based-toast";
    text.className = "based-toast-body";
    text.textContent = "“Notes from the long planning week in the garden” moved to Trash";
    undo.textContent = "Undo";
    el.append(text, undo);
    document.body.append(el);
    const boxes = [el, document.querySelector(".app-notice")!].map((x) => { const { top, bottom } = x.getBoundingClientRect(); return { top, bottom }; });
    el.remove();
    return boxes;
  });
  expect(toast!.top).toBeGreaterThanOrEqual(0);
  expect(toast!.bottom, "über dem Hinweis").toBeLessThanOrEqual(notice!.top);
}

async function photos(page: Page, name: string, browserName: string, check?: (page: Page) => Promise<void>) {
  for (const theme of ["light", "dark"] as const) for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ colorScheme: theme });
    await check?.(page);
    if (process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium") continue;
    await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    await page.waitForFunction(() => document.getAnimations().every((x) => x.playState !== "running"));
    await page.screenshot({ path: `test-results/screens/recovered-${name}-${theme}-${width}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 820 });
}

test("Zwei Tabs, derselbe Absatz, neu geladen: Der Hinweis nennt die Seite mit der eigenen Fassung, steht nirgends im Weg und öffnet sie", async ({ playwright, browserName, baseURL }) => {
  const theirs = "Dinner at eight in the garden", mine = "Dinner at six by the lake";
  const rewrite = async (page: Page, to: string) => {
    await editorFields(page).filter({ hasText: "Dinner at seven" }).click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type(to);
    await expect(editorFields(page).filter({ hasText: to })).toHaveCount(1);
  };
  await twoTabs({ playwright, browserName, baseURL }, async (a) => {
    const id = await a.evaluate(() => (window as unknown as Based).__based.client.command({ op: "createPage", title: "Team offsite" }));
    await open(a, `#page-${id}`);
    await expectEditable(a);
    await focusEditorEnd(a);
    await a.keyboard.type("Dinner at seven");
    return id;
  }, async (a, b, held) => {
    await held(() => rewrite(b, mine), () => rewrite(a, theirs));
    const notice = b.getByTestId("app-notice");
    await expect(notice).toContainText(`Your version is on the page “Recovered: ${mine}”.`);
    await expect(editorFields(b).filter({ hasText: theirs })).toHaveCount(1);
    await photos(b, "text", browserName, expectTidy);
    await notice.getByRole("button", { name: "Open" }).press("Enter");
    await expect(b.getByLabel("Page title")).toHaveValue(`Recovered: ${mine}`);
    await expect(editorFields(b).filter({ hasText: mine })).toHaveCount(1);
    await expect(notice).toHaveCount(0);
    await expect(editorFields(a).filter({ hasText: theirs })).toHaveCount(1);
  });
});

test("Zwei Tabs, dieselbe Zelle, neu geladen: Die andere Spalte ist gespeichert, die überholte Zahl steht auf der genannten Seite (#1008)", async ({ playwright, browserName, baseURL }) => {
  // Zellen einer Zeile: Auswahl, Name, Budget, Guests.
  const cell = (page: Page, n: number) => page.locator(".shell-database.full [data-row-id]").first().getByRole("gridcell").nth(n);
  const write = async (page: Page, n: number, value: string, shown: string) => {
    await cell(page, n).click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type(value);
    await page.keyboard.press("Enter");
    await expect(cell(page, n)).toHaveText(shown);
  };
  await twoTabs({ playwright, browserName, baseURL }, async (a) => {
    const id = await a.evaluate(async () => {
      const { client } = (window as unknown as Based).__based, page = await client.command({ op: "createDatabase", rows: 1, title: "Trips" }), { store } = await client.openPage(page);
      const db = store.databases.get(store.blocks.get(page)!.props!.databaseID!)!;
      store.transact("Columns", (tx) => tx.put({ kind: "database", data: { ...db, properties: [{ id: "title", name: "Name", type: "title" }, { id: "budget", name: "Budget", type: "number", numberFormat: "euro" }, { id: "guests", name: "Guests", type: "number" }] } }));
      return page;
    });
    await open(a, `#page-${id}`);
    await write(a, 2, "100", "€100.00");
    return id;
  }, async (a, b, held) => {
    await expect(cell(b, 2)).toHaveText("€100.00");
    await held(async () => { await write(b, 2, "600", "€600.00"); await write(b, 3, "12", "12"); }, () => write(a, 2, "500", "€500.00"));
    for (const page of [a, b]) {
      await expect(cell(page, 3)).toHaveText("12");
      await expect(cell(page, 2)).toHaveText("€500.00");
    }
    await expect(b.getByTestId("app-notice")).toContainText("Your version is on the page “Recovered: Budget: €600.00”.");
    await photos(b, "cell", browserName);
    await b.getByTestId("app-notice").getByRole("button", { name: "Open" }).click();
    await expect(b.getByLabel("Page title")).toHaveValue("Recovered: Budget: €600.00");
    await expect(editorFields(b).filter({ hasText: "Budget: €600.00" })).toHaveCount(1);
  });
});
