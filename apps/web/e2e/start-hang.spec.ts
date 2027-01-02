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
  // Ohne den Service Worker der App: Hat er den Store-Worker beim ersten Laden schon aufgehoben, kommt die zweite Anfrage
  // aus seinem Speicher und nie bei `route` an (mal so, mal so).
  ctx = await playwright[browserName].launchPersistentContext(dir, { baseURL: baseURL!, serviceWorkers: "block" });
});
test.afterEach(async () => {
  await ctx.close();
  rmSync(dir, { recursive: true, force: true });
});
const tab = async () => ctx.pages()[0] ?? (await ctx.newPage());
const ready = (page: Page, timeout = 10_000) => expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout });

type Lab = { __based: { client: { command(c: unknown): Promise<string>; settled(): Promise<void>; getState(): { titles: Map<string, string>; status: { persistent: boolean } } } } };
/** Workspace mit einer eigenen Seite; danach ist die Datei geschrieben. */
async function seed(page: Page) {
  // Nicht auf „load“ warten: Solange nachgeladener Code im Netz hängt, meldet WebKit es nicht.
  await page.goto("/", { waitUntil: "commit" });
  await ready(page);
  await page.evaluate(async () => {
    const { client } = (globalThis as unknown as Lab).__based;
    await client.command({ op: "createPage", title: "Meine Daten" });
    await client.settled();
  });
}
/**
 * Ein wirklich leerer erster Start. WebKit legt die Dateien des Workspaces am Mac je Adresse unter ~/Library/WebKit ab,
 * nicht im Profil des Tests: Dort liegt noch, was ein früherer Test geschrieben hat.
 */
async function emptyStorage(page: Page) {
  await page.goto("/manifest.webmanifest");
  await expect.poll(() => page.evaluate(async () => {
    try {
      const root = await navigator.storage.getDirectory();
      const names: string[] = [];
      for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) names.push(name);
      for (const name of names) await root.removeEntry(name, { recursive: true });
      return "empty";
    } catch (e) {
      return String(e);
    }
  })).toBe("empty");
}
/** Das Diagnose-Log liegt mit der Sitzungs-Marke im localStorage. */
const logOf = (page: Page) => page.evaluate(() => JSON.stringify(Object.entries(localStorage)));
/** Die eigene Seite ist wieder da: der Store hat die Datei geöffnet, nicht einen leeren Workspace im Speicher. */
const expectMine = (page: Page) => expect.poll(() => page.evaluate(() => {
  const { titles, status } = (globalThis as unknown as Lab).__based.client.getState();
  return [[...titles.values()].includes("Meine Daten"), status.persistent];
})).toEqual([true, true]);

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
  await expectMine(page);
  await expect(page.getByTestId("app-notice")).toContainText("couldn't read your server settings");
});

test("Der Code der Leiste am Handy bleibt im Netz hängen: die App zeichnet trotzdem und ist bedienbar", async () => {
  const page = await tab();
  await page.setViewportSize({ width: 402, height: 874 });
  // Schon beim ersten Laden anhalten: Nach einem Neuladen nimmt WebKit den Code aus seinem Speicher, ohne zu fragen.
  let held = 0;
  await ctx.route(/PhoneBar-[^/]*\.js/, () => { held++; });
  await seed(page);
  await expectMine(page);
  expect(held).toBeGreaterThan(0);
  await expect(page.locator(".panel")).toBeVisible();
});

test("Allererster Start, und das Netz bricht mitten im Laden ab: der Workspace öffnet, nach dem Neuladen geht alles", async () => {
  const page = await tab();
  await emptyStorage(page);
  await ctx.route(/\/features-[^/]*\.js/, (route) => route.abort("internetdisconnected"));
  await page.goto("/");
  await ready(page);
  await expect.poll(() => page.evaluate(() => [...(globalThis as unknown as Lab).__based.client.getState().titles.values()])).toEqual(["Welcome to Based"]);
  // Ist das Netz wieder da, bringt Neuladen den Rest (WebKit merkt sich einen gescheiterten Import bis dahin).
  await ctx.unroute(/\/features-[^/]*\.js/);
  await page.reload();
  await ready(page);
  await expect.poll(() => page.evaluate(() => (globalThis as unknown as Lab).__based.client.command({ op: "createPage", title: "Meine Daten" }).then(() => "ok", (e: Error) => e.message))).toBe("ok");
});

test("Neuladen, während ein Teil des Store-Workers noch lädt: wartende Anfragen melden keinen Fehler", async () => {
  const page = await tab();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // Hängen lassen, bis neu geladen wird. WebKit bricht die Anfrage dabei ab, bevor die alte Seite weg ist.
  let held = 0, hold = true;
  await ctx.route(/\/features-[^/]*\.js/, (route) => { if (!hold) return route.continue(); held++; });
  await page.goto("/", { waitUntil: "commit" });
  await ready(page);
  await expect.poll(() => held).toBeGreaterThan(0);
  hold = false;
  await page.reload({ waitUntil: "commit" });
  await ready(page);
  await expect.poll(() => page.evaluate(() => (globalThis as unknown as Lab).__based.client.command({ op: "createPage", title: "Meine Daten" }).then(() => "ok", (e: Error) => e.message))).toBe("ok");
  expect(errors).toEqual([]);
});

test("Ein Teil des Store-Workers bricht beim Laden ab: ein wartender Befehl gelingt trotzdem", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "WebKit merkt sich einen gescheiterten Import bis zum Neuladen");
  const page = await tab();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  let asked = 0, broken = true, cut = () => {};
  const waiting = new Promise<void>((r) => (cut = r));
  await ctx.route(/\/features-[^/]*\.js/, async (route) => { asked++; if (!broken) return route.continue(); await waiting; await route.abort(); });
  await page.goto("/", { waitUntil: "commit" });
  await ready(page);
  const made = page.evaluate(() => { const c = (globalThis as unknown as Lab).__based.client; return c.command({ op: "trash", ids: [...c.getState().titles.keys()] }).then(() => "ok", (e: Error) => e.message); });
  await expect.poll(() => asked).toBeGreaterThan(0);
  await page.waitForTimeout(300); // der Befehl steht in der Schlange des Workers
  cut();
  await page.waitForTimeout(150); // auch der nächste Versuch direkt danach scheitert noch
  broken = false;
  expect(await made).toBe("ok");
  expect(errors).toEqual([]);
});

test("Der Store-Worker lädt beim ersten Mal nicht: ein zweiter startet, die Daten sind da", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "Playwright fängt Worker-Skripte nur in Chromium ab");
  const page = await tab();
  await seed(page);
  let refused = false, asked = 0;
  // Gezählt wird über „request“: die zweite Anfrage meldet Playwright mitunter beim Worker, dann läuft sie an `route` vorbei.
  ctx.on("request", (r) => { if (/store\.worker-[^/]*\.js/.test(r.url())) asked++; });
  await ctx.route(/store\.worker-[^/]*\.js/, (route) => { if (refused) return route.continue(); refused = true; return route.abort(); });
  await page.reload();
  await ready(page);
  await expectMine(page);
  expect(refused).toBe(true);
  expect(asked).toBeGreaterThan(1);
});

test("Allererster Start, und das Netz ist mehrere Sekunden weg: die Seite nennt die Verbindung, danach öffnet Based von selbst", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "Playwright fängt Worker-Skripte nur in Chromium ab");
  const page = await tab();
  await page.setViewportSize({ width: 390, height: 844 });
  let gone = false;
  await ctx.route("**/*", (route) => {
    if (/store\.worker-/.test(route.request().url())) gone = true;
    return gone ? route.abort("internetdisconnected") : route.continue();
  });
  await page.goto("/", { waitUntil: "commit" });
  await expect(page.getByText("Check your connection.")).toBeVisible({ timeout: 15_000 });
  // Teile, die derweil auch nicht ankamen, legen keine zweite Meldung daneben.
  await page.waitForTimeout(1500);
  await expect(page.getByTestId("view-error")).toHaveCount(0);
  // Ohne Verbindung führt der Knopf nicht auf die Fehlerseite des Browsers.
  await page.getByTestId("open-again").click();
  await expect(page.getByTestId("open-again")).toBeVisible();
  await ctx.unroute("**/*");
  await ready(page, 20_000);
  await expect(page.getByTestId("open-again")).toHaveCount(0);
});

test("Allererster Start auf langsamer Leitung: „Opening…“ statt einer leeren Seite, bis das Startskript da ist", async () => {
  const page = await tab();
  let go: () => void = () => undefined;
  const wait = new Promise<void>((r) => { go = r; });
  await ctx.route(/\/assets\/index-[^/]*\.js/, async (route) => { await wait; await route.continue(); });
  await page.goto("/", { waitUntil: "commit" });
  await expect(page.locator("[data-before-app]")).toHaveText("Opening…", { timeout: 10_000 });
  go();
  await ready(page);
  await expect(page.locator("[data-before-app]")).toHaveCount(0);
});

test("Der Store-Worker braucht lange: Am Handy steht „Opening…“ auf der sonst leeren Fläche", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "Playwright fängt Worker-Skripte nur in Chromium ab");
  const page = await tab();
  await page.setViewportSize({ width: 390, height: 844 });
  let go: () => void = () => undefined;
  const wait = new Promise<void>((r) => { go = r; });
  await ctx.route(/store\.worker-[^/]*\.js/, async (route) => { await wait; await route.continue(); });
  await page.goto("/", { waitUntil: "commit" });
  const empty = page.locator(".screen-loading").first();
  await expect(empty).toBeAttached({ timeout: 15_000 });
  await expect.poll(() => empty.evaluate((e) => { const s = getComputedStyle(e, "::after"); return s.content + " " + s.opacity; }), { timeout: 8_000 }).toBe('"Opening…" 1');
  go();
  await ready(page);
});

test("Allererster Start, und schon das Startskript kommt nicht an: ein Satz statt einer leeren Seite, danach öffnet Based von selbst", async () => {
  const page = await tab();
  await page.setViewportSize({ width: 390, height: 844 });
  let gone = false;
  await ctx.route("**/*", (route) => {
    if (/\/assets\/index-[^/]*\.js/.test(route.request().url())) gone = true;
    return gone ? route.abort("internetdisconnected") : route.continue();
  });
  await page.goto("/", { waitUntil: "commit" });
  const said = page.getByTestId("not-loaded");
  await expect(said).toContainText("Check your connection.", { timeout: 15_000 });
  await said.getByRole("button", { name: "Try again" }).click();
  await expect(said).toBeVisible();
  await ctx.unroute("**/*");
  await ready(page, 20_000);
  await expect(said).toHaveCount(0);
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
  await expectMine(page);
  await expect.poll(() => logOf(page), { timeout: 15_000 }).toContain("still waiting for workspace files");
});

test("Astra E18-029: der allererste Schirm lädt nicht: eine Meldung mit „Try again“, kein leerer Workspace", async () => {
  const page = await tab();
  await page.addInitScript(() => { (globalThis as { __basedWelcome?: boolean }).__basedWelcome = true; });
  let gone = true;
  await page.route(/\/assets\/WorkspaceStart-|\/WorkspaceStart\.tsx/, (r) => (gone ? r.abort() : r.continue()));
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto("/");
    const failed = page.getByTestId("start-failed");
    await expect(failed).toBeVisible();
    for (const [width, height] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
      await page.setViewportSize({ width, height });
      await expect(failed.getByRole("button", { name: "Try again" })).toBeInViewport({ ratio: 0.99 });
      if (process.env.BASED_SCREENSHOTS === "1") await page.screenshot({ path: `test-results/screens/web-start-failed-${scheme}${width === 1280 ? "" : `-${width}`}.png` });
    }
  }
  expect(await page.evaluate(() => localStorage.getItem("based.welcome"))).toBeNull();
  await expect(page.getByTestId("based-root")).toHaveCount(0);
  gone = false;
  await page.getByTestId("start-failed").getByRole("button", { name: "Try again" }).click();
  await expect(page.getByTestId("workspace-start")).toBeVisible();
});
