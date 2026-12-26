import { expect, test, type Browser, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// ADR 0016 (E7): Echtzeit-Text im neuen Block-Editor. Zwei Browser-Kontexte („Geräte“) am TS-based-server mit
// „Real-time text“ und dem neuen Editor: Text erscheint live auf dem anderen Gerät (Dokument `text:<seite>`,
// ein Y.Text je Block), nichts doppelt, der Server schreibt die Records, und man sieht, wo der andere schreibt.

const webPort = Number(process.env.BASED_E2E_PORT ?? 4173);
const TOKEN = "e2e-collab-token-0123456789";
const serverDir = fileURLToPath(new URL("../../server", import.meta.url));

async function startServer(port: number): Promise<{ proc: ChildProcess; dir: string }> {
  const dir = mkdtempSync(join(tmpdir(), "based-e2e-collab2-"));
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

async function deviceOn(browser: Browser, baseURL: string): Promise<Page> {
  const ctx = await browser.newContext({ baseURL, viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(() => localStorage.setItem("based.newEditor", "true"));
  const page = await ctx.newPage();
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  return page;
}

async function connect(page: Page, serverURL: string) {
  await page.getByRole("button", { name: "Settings" }).click();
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
      const page = await deviceOn(browser, baseURL!);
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
    for (let i = 0; i < 5; i++) {
      const look = async (p: Page) => p.evaluate(() => ({ head: document.querySelector("[data-testid=page-presence]")?.innerHTML.replace(/class="[^"]*"/g, ""), peers: [...document.querySelectorAll(".bx2-peer")].map((x) => (x as HTMLElement).dataset.peer), active: document.activeElement?.outerHTML.slice(0, 160), focus: document.hasFocus(), vis: document.visibilityState, sel: [getSelection()?.anchorNode?.textContent, getSelection()?.anchorOffset, getSelection()?.focusOffset], ua: navigator.userAgent }));
      for (const [n, p] of [["a", a], ["grace", grace], ["mine", mine]] as const) console.log("DIAG", i, n, JSON.stringify(await look(p)));
      await a.waitForTimeout(700);
    }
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
