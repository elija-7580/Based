import { expect, test, type Browser, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { act, edit, installShell, part, text } from "./native-shell.js";

// ADR 0016 (E7): Echtzeit-Text im neuen Block-Editor. Zwei Browser-Kontexte („Geräte“) am TS-based-server mit
// „Real-time text“ und dem neuen Editor: Text erscheint live auf dem anderen Gerät (Dokument `text:<seite>`,
// ein Y.Text je Block), nichts doppelt, der Server schreibt die Records, und man sieht, wo der andere schreibt.

const webPort = Number(process.env.BASED_E2E_PORT ?? 4173);
const TOKEN = "e2e-collab-token-0123456789";
const serverDir = fileURLToPath(new URL("../../server", import.meta.url));

async function startServer(port: number, dir = mkdtempSync(join(tmpdir(), "based-e2e-collab2-"))): Promise<{ proc: ChildProcess; dir: string }> {
  const proc = spawn("pnpm", ["exec", "tsx", "src/main.ts", "--db", join(dir, "based.sqlite"), "--port", String(port), "--host", "127.0.0.1", "--public-url", `http://localhost:${webPort}`], {
    cwd: serverDir,
    env: { ...process.env, BASED_TOKEN: TOKEN, BASED_LOG_LEVEL: "warning" },
    stdio: ["ignore", "ignore", "inherit"],
  });
  for (let i = 0; i < 150; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) return { proc, dir };
    } catch {
      // startet noch
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  proc.kill();
  throw new Error("based-server did not start");
}

async function deviceOn(browser: Browser, baseURL: string, { profile, ...more }: { serviceWorkers?: "block"; /** Fester Ordner: WebKit behält einen Workspace nur dort über das Neuladen. */ profile?: string } = {}): Promise<Page> {
  const options = { baseURL, viewport: { width: 1280, height: 800 }, ...more };
  const ctx = profile ? await browser.browserType().launchPersistentContext(profile, options) : await browser.newContext(options);
  await ctx.addInitScript(() => localStorage.setItem("based.newEditor", "true"));
  const page = await ctx.newPage();
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  return page;
}

async function connect(page: Page, serverURL: string) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Sync & server" }).click();
  await page.getByLabel("Server URL").fill(serverURL);
  await page.getByLabel("Token").fill(TOKEN);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
  await page.getByTestId("settings-open-sync-advanced").click();
  const live = page.getByRole("switch", { name: /Real-time text/ });
  // An, ohne dass jemand etwas einschaltet (Elijá, 26.12.2026)
  await expect(live).toBeChecked();
  // Einstellungen ersetzen die Leiste (15.12.2026): „Back“ bringt den Seitenbaum zurück.
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Back" }).click();
}

const pulled = async (serverURL: string, text: string) => {
  const r = await fetch(`${serverURL}/sync/v2/pull?after=0&limit=500`, { headers: { Authorization: `Bearer ${TOKEN}`, "X-Based-Protocol": "3" } });
  return JSON.stringify(await r.json()).includes(text);
};

test("Neuer Editor, Echtzeit: zwei Geräte im selben Block, live, nichts doppelt, Schreibmarke des anderen", async ({ browser, baseURL, browserName }) => {
  test.setTimeout(150_000);
  const port = 20_000 + webPort + 3300 + 5 * test.info().parallelIndex + (browserName === "webkit" ? 100 : 0);
  const serverURL = `http://127.0.0.1:${port}`;
  const { proc, dir } = await startServer(port);
  try {
    const a = await deviceOn(browser, baseURL!);
    await connect(a, serverURL);
    const header = a.locator(".tree-header", { hasText: "Private" });
    await header.hover();
    await a.getByRole("button", { name: "New page in Private" }).click();
    await a.getByLabel("Page title").fill("Live2");
    const editorA = a.getByTestId("block-editor");
    await editorA.getByTestId("block-editor-tail").click();
    await a.keyboard.type("Hallo");
    await expect.poll(() => pulled(serverURL, "Hallo"), { timeout: 20_000 }).toBe(true);

    const b = await deviceOn(browser, baseURL!);
    await connect(b, serverURL);
    await b.getByRole("treeitem", { name: "Live2" }).click();
    const editorB = b.getByTestId("block-editor");
    await expect(editorB).toHaveAttribute("data-collab", "", { timeout: 20_000 });
    await expect(editorB.locator("[data-editable-id]").first()).toHaveText("Hallo");

    // A öffnet die Seite neu (jetzt mit /collab).
    await a.getByRole("button", { name: "Home" }).click();
    await a.getByRole("treeitem", { name: "Live2" }).click();
    await expect(editorA).toHaveAttribute("data-collab", "", { timeout: 20_000 });
    const fieldA = editorA.locator("[data-editable-id]").first();
    const fieldB = editorB.locator("[data-editable-id]").first();

    await fieldA.click();
    await a.keyboard.press("End");
    await a.keyboard.type(" von A");
    await expect(fieldB).toHaveText("Hallo von A", { timeout: 10_000 });
    await fieldB.click();
    await b.keyboard.press("End");
    await b.keyboard.type(" und B");
    await expect(fieldA).toHaveText("Hallo von A und B", { timeout: 10_000 });
    await expect(editorA.locator("[data-editable-id]")).toHaveCount(1);
    await expect(editorB.locator("[data-editable-id]")).toHaveCount(1);

    // A sieht, wo B schreibt (und umgekehrt).
    await expect(editorA.locator(".bx2-peer")).toHaveCount(1, { timeout: 10_000 });
    // Name an der Schreibmarke und oben auf der Seite; nach 3 s ohne Bewegung bleibt nur der Strich, ein Klick oben zeigt ihn wieder.
    const nameB = editorA.locator(".bx2-peer-name"), here = a.getByTestId("page-presence");
    const device = browserName === "webkit" ? /^Safari on / : /^Chrome on /;
    await expect(nameB).toHaveText(device);
    await expect(nameB).toHaveCSS("opacity", "0", { timeout: 10_000 });
    await here.getByRole("button", { name: device }).click();
    await expect(nameB).toHaveCSS("opacity", "1");
    if (browserName === "chromium") {
      for (const theme of ["light", "dark"] as const) {
        await a.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
        await a.mouse.move(0, 0);
        await a.screenshot({ path: `test-results/screens/web-block-editor-presence-1280x800-${theme}.png` });
      }
      await a.evaluate(() => { document.documentElement.dataset.theme = "light"; });
    }

    // Gleichzeitig: A schreibt vorne, B hinten – beide Änderungen bleiben, A's Schreibmarke bleibt an ihrer Stelle.
    await fieldA.click();
    await a.keyboard.press("Home");
    await Promise.all([a.keyboard.type(">> "), b.keyboard.type(" <<")]);
    await expect(fieldA).toHaveText(">> Hallo von A und B <<", { timeout: 10_000 });
    await expect(fieldB).toHaveText(">> Hallo von A und B <<", { timeout: 10_000 });
    await a.keyboard.type("!");
    await expect(fieldA).toHaveText(">> !Hallo von A und B <<", { timeout: 10_000 });

    await expect.poll(() => pulled(serverURL, ">> !Hallo von A und B <<"), { timeout: 20_000 }).toBe(true);

    // B geht: niemand steht mehr oben, keine Schreibmarke bleibt zurück.
    await b.close();
    await expect(here).toHaveCount(0, { timeout: 10_000 });
    await expect(editorA.locator(".bx2-peer")).toHaveCount(0);
  } finally {
    proc.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});

/** Das Konto am Server, wie dieses Gerät es sieht: nur der Name zählt hier. */
async function signedInAs(page: Page, login: string) {
  const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" };
  await page.route(/\/account\/v1$/, (r) => r.request().method() === "OPTIONS" ? r.continue() : r.fulfill({ json: { configured: true, login }, headers }));
  await page.route(/\/members\/v1\/me$/, (r) => r.request().method() === "OPTIONS" ? r.continue() : r.fulfill({ status: 404, json: {}, headers }));
}

test("Echtzeit: andere stehen mit Namen da, das eigene zweite Gerät mit seinem Gerätenamen", async ({ browser, baseURL, browserName }) => {
  test.setTimeout(150_000);
  const port = 20_000 + webPort + 6600 + (browserName === "webkit" ? 100 : 0);
  const serverURL = `http://127.0.0.1:${port}`;
  const { proc, dir } = await startServer(port);
  try {
    const pages: Page[] = [];
    for (const login of ["ada@example.com", "grace.hopper@example.com", "ada@example.com"]) {
      // Nach dem Neuladen fragt in WebKit der Service Worker, an `signedInAs` vorbei: Der Server hier kennt kein Konto.
      const page = await deviceOn(browser, baseURL!, { serviceWorkers: "block" });
      await signedInAs(page, login);
      pages.push(page);
    }
    const [a, grace, mine] = pages as [Page, Page, Page];
    await connect(a, serverURL);
    await a.locator(".tree-header", { hasText: "Private" }).hover();
    await a.getByRole("button", { name: "New page in Private" }).click();
    await a.getByLabel("Page title").fill("Garden party");
    await a.getByLabel("Page title").press("Enter");
    await a.keyboard.type("Everyone brings one dish and a folding chair.");
    await a.keyboard.press("Enter");
    await a.keyboard.type("Music starts at seven, lanterns go up before that.");
    await a.keyboard.press("Enter");
    await a.keyboard.type("If it rains we move to the barn.");
    await expect.poll(() => pulled(serverURL, "to the barn."), { timeout: 20_000 }).toBe(true);
    await a.reload();
    for (const page of [grace, mine]) {
      await connect(page, serverURL);
      await page.getByRole("treeitem", { name: "Garden party" }).click();
    }
    for (const page of pages) await expect(page.getByTestId("block-editor")).toHaveAttribute("data-collab", "", { timeout: 20_000 });

    const device = browserName === "webkit" ? /^Safari on / : /^Chrome on /;
    const here = a.getByTestId("page-presence"), at = (page: Page, text: string) => page.getByTestId("block-editor").locator("[data-block-id]", { hasText: text }).last();
    await at(mine, "Music").click();
    await mine.keyboard.press("End");
    await at(grace, "Everyone").click();
    await grace.keyboard.press("Home");
    await grace.keyboard.press("Shift+End");
    await expect(here.getByRole("button", { name: "Grace Hopper: show where they are" })).toBeVisible();
    await expect(here.getByRole("button", { name: device })).toBeVisible();
    await expect(here.getByRole("button")).toHaveCount(2);
    // Grace sieht Ada einmal je Gerät, mit Namen
    await expect(grace.getByTestId("page-presence").locator(":scope > *")).toHaveCount(2);
    await expect(grace.getByTestId("page-presence").locator(":scope > *").first()).toHaveAccessibleName(/^Ada/);

    if (browserName === "chromium") for (const [width, height] of [[900, 600], [1280, 820], [1728, 1000]] as const) for (const theme of ["light", "dark"] as const) {
      await a.setViewportSize({ width, height });
      await a.emulateMedia({ colorScheme: theme });
      await here.getByRole("button", { name: device }).click();
      await here.getByRole("button", { name: /^Grace/ }).click();
      await a.mouse.move(width / 2, height - 20);
      await expect(a.locator(".bx2-peer[data-named] .bx2-peer-name", { hasText: "Grace Hopper" })).toBeVisible();
      await a.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
      await a.waitForFunction(() => document.getAnimations().every((x) => x.playState !== "running"));
      await a.screenshot({ path: `test-results/screens/live-presence-${theme}-${width}.png` });
      if (width !== 1280) continue;
      // Nach 3 s Ruhe: Strich und Punkt statt Namen
      await expect(a.locator(".bx2-peer[data-named]")).toHaveCount(0, { timeout: 10_000 });
      await a.waitForFunction(() => document.getAnimations().every((x) => x.playState !== "running"));
      await a.screenshot({ path: `test-results/screens/live-presence-quiet-${theme}-${width}.png` });
    }
  } finally {
    proc.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Echtzeit: die iPhone-App bekommt die Schreibmarken der anderen und zeigt ihnen ihre", async ({ browser, baseURL, browserName }) => {
  test.setTimeout(150_000);
  const port = 20_000 + webPort + 6800 + (browserName === "webkit" ? 100 : 0);
  const serverURL = `http://127.0.0.1:${port}`;
  const { proc, dir } = await startServer(port);
  try {
    // In WebKit fragt sonst der Service Worker nach dem Konto, an der Antwort von `signedInAs` vorbei
    const mac = await deviceOn(browser, baseURL!, { serviceWorkers: "block" });
    await signedInAs(mac, "grace.hopper@example.com");
    await connect(mac, serverURL);
    await mac.locator(".tree-header", { hasText: "Private" }).hover();
    await mac.getByRole("button", { name: "New page in Private" }).click();
    await mac.getByLabel("Page title").fill("Garden party");
    await mac.getByLabel("Page title").press("Enter");
    await mac.keyboard.type("Everyone brings one dish.");
    await expect.poll(() => pulled(serverURL, "one dish."), { timeout: 20_000 }).toBe(true);
    await mac.reload();
    const field = mac.getByTestId("block-editor").locator("[data-block-id]", { hasText: "Everyone" }).last();
    const id = new URL(mac.url()).hash.slice("#page-".length);

    const phone = await (await browser.newContext({ baseURL: baseURL!, viewport: { width: 402, height: 874 }, hasTouch: true, serviceWorkers: "block" })).newPage();
    await signedInAs(phone, "ada@example.com");
    await installShell(phone);
    await phone.addInitScript(([url, token]) => { localStorage.setItem("based.sync", JSON.stringify({ url, token })); }, [serverURL, TOKEN]);
    await phone.goto("/#home");
    await expect(phone.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30_000 });
    await phone.evaluate((page) => { location.hash = "page-" + page; }, id);
    const line = async () => (await text(phone))?.lines[0];
    await expect.poll(async () => (await line())?.runs?.[0]?.t, { timeout: 30_000 }).toBe("Everyone brings one dish.");
    const block = (await line())!.id;

    // Am Mac geschrieben: Name, Farbe und Stelle kommen in der Hülle an
    await field.click();
    await mac.keyboard.press("Home");
    await mac.keyboard.press("Shift+End");
    const peers = async () => (await part(phone, "peers"))?.["peers"];
    await expect.poll(peers, { timeout: 20_000 }).toEqual([{ id: expect.any(String), name: "Grace Hopper", tone: expect.stringMatching(/^(sky|sun|mint|peach|lilac)$/), block, from: 0, to: 25 }]);

    // Die Schreibmarke des iPhones steht am Mac, und beide schreiben weiter
    await act(phone, "peers", "caret", block, 8, 8);
    await expect(mac.locator(".bx2-peer")).toHaveAttribute("data-peer", "Ada");
    await edit(phone, { op: "text", from: 0, to: 0, insert: "Hi! " });
    await expect(field).toHaveText("Hi! Everyone brings one dish.", { timeout: 10_000 });
    await act(phone, "peers", "caret", null, 0, 0);
    await expect(mac.locator(".bx2-peer")).toHaveCount(0);
    await mac.close();
    await expect.poll(peers, { timeout: 10_000 }).toEqual([]);
  } finally {
    proc.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});

/** Seite mit einer Zeile, dann noch einmal geöffnet: ab da mit Echtzeit-Text. */
async function livePage(page: Page, serverURL: string, title: string, line: string) {
  await page.locator(".tree-header", { hasText: "Private" }).hover();
  await page.getByRole("button", { name: "New page in Private" }).click();
  await page.getByLabel("Page title").fill(title);
  await page.getByTestId("block-editor").getByTestId("block-editor-tail").click();
  await page.keyboard.type(line);
  await expect.poll(() => pulled(serverURL, line), { timeout: 20_000 }).toBe(true);
  await page.getByRole("button", { name: "Home" }).click();
  await page.getByRole("treeitem", { name: title }).click();
  await expect(page.getByTestId("block-editor")).toHaveAttribute("data-collab", "", { timeout: 20_000 });
}
const firstLine = (page: Page) => page.getByTestId("block-editor").locator("[data-editable-id]").first();
const atEnd = async (page: Page) => { await page.bringToFront(); await firstLine(page).click(); await page.keyboard.press("End"); };

test("Dieselbe Seite in zwei Tabs, der Server ist weg: Getipptes steht in beiden, übersteht das Neuladen und kommt einmal an", async ({ browser, baseURL, browserName }) => {
  test.setTimeout(150_000);
  const port = 20_000 + webPort + 7400 + (browserName === "webkit" ? 100 : 0);
  const serverURL = `http://127.0.0.1:${port}`;
  const first = await startServer(port), dir = first.dir;
  let proc = first.proc, device: Page | undefined;
  try {
    const one = device = await deviceOn(browser, baseURL!, { profile: join(dir, "browser") });
    await connect(one, serverURL);
    await livePage(one, serverURL, "Minutes", "Alpha");
    const two = await one.context().newPage();
    await two.goto(one.url());
    await expect(two.getByTestId("block-editor")).toHaveAttribute("data-collab", "", { timeout: 20_000 });

    const gone = new Promise((done) => proc.once("exit", done));
    proc.kill();
    await gone;
    await expect(one.getByTestId("sync-status")).toHaveAttribute("data-sync", "offline", { timeout: 20_000 });
    await atEnd(one);
    await one.keyboard.type(" one");
    await expect(firstLine(two)).toHaveText("Alpha one");
    await atEnd(two);
    await two.keyboard.type(" two");
    await expect(firstLine(one)).toHaveText("Alpha one two");

    // Neu geladen ist die Seite ohne Echtzeit-Text; der andere Tab hat sein Dokument noch
    await one.bringToFront();
    await one.reload();
    await expect(firstLine(one)).toHaveText("Alpha one two", { timeout: 20_000 });
    await atEnd(one);
    await one.keyboard.type(" three");
    await expect(firstLine(two)).toHaveText("Alpha one two three");
    await one.reload();
    await expect(firstLine(one)).toHaveText("Alpha one two three", { timeout: 20_000 });

    ({ proc } = await startServer(port, dir));
    await expect.poll(() => pulled(serverURL, '"Alpha one two three"'), { timeout: 60_000 }).toBe(true);
    await expect(firstLine(two)).toHaveText("Alpha one two three");
    await expect(firstLine(one)).toHaveText("Alpha one two three");
  } finally {
    await device?.context().close();
    proc.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Zwei Geräte schreiben am Ende derselben Zeile: zwei lesbare Sätze, nicht abwechselnd die Buchstaben", async ({ browser, baseURL, browserName }) => {
  test.setTimeout(150_000);
  const port = 20_000 + webPort + 7200 + (browserName === "webkit" ? 100 : 0);
  const serverURL = `http://127.0.0.1:${port}`;
  const { proc, dir } = await startServer(port);
  try {
    const a = await deviceOn(browser, baseURL!);
    await connect(a, serverURL);
    await livePage(a, serverURL, "Shared", "Topic:");
    const b = await deviceOn(browser, baseURL!);
    await connect(b, serverURL);
    await b.getByRole("treeitem", { name: "Shared" }).click();
    await expect(b.getByTestId("block-editor")).toHaveAttribute("data-collab", "", { timeout: 20_000 });
    await atEnd(a);
    await atEnd(b);
    await Promise.all([a.keyboard.type(" Anna wants the chair", { delay: 80 }), b.keyboard.type(" Bernd paid the bill", { delay: 80 })]);
    const either = /^Topic:( Anna wants the chair Bernd paid the bill| Bernd paid the bill Anna wants the chair)$/;
    await expect(firstLine(a)).toHaveText(either, { timeout: 10_000 });
    await expect(firstLine(b)).toHaveText((await firstLine(a).innerText()).trim(), { timeout: 10_000 });
  } finally {
    proc.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});
