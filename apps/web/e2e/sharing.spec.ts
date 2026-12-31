import { expect, test, type Browser, type Page } from "@playwright/test";
import { expectEditable, focusEditorEnd } from "./editor-helpers.js";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Teilen (BSD-219, docs/sharing.md): TS-based-server als Prozess, Seite im Web-Client anlegen, über das Share-Panel
// veröffentlichen → /p/<id> in einem frischen Kontext ohne Token lesbar → zurückziehen → 404. Ohne Server zeigt
// das Panel einen ehrlichen Hinweis.

const webPort = Number(process.env.BASED_E2E_PORT ?? 4173);
const TOKEN = "e2e-sharing-token-0123456789";
const serverDir = fileURLToPath(new URL("../../server", import.meta.url));
const screens = fileURLToPath(new URL("../test-results/screens", import.meta.url));

let server: ChildProcess;
let dataDir: string;
let serverURL: string;

test.beforeAll(async ({ browserName }) => {
  // eigener Port je Browser (die Projekte laufen parallel) und nicht der von sync-assets
  const serverPort = 20_000 + webPort + (browserName === "webkit" ? 100 : 0);
  serverURL = `http://127.0.0.1:${serverPort}`;
  dataDir = mkdtempSync(join(tmpdir(), "based-e2e-share-"));
  server = spawn("pnpm", ["exec", "tsx", "src/main.ts", "--db", join(dataDir, "based.sqlite"), "--port", String(serverPort), "--host", "127.0.0.1", "--public-url", `http://localhost:${webPort}`], {
    cwd: serverDir,
    env: { ...process.env, BASED_TOKEN: TOKEN, BASED_LOG_LEVEL: "warning" },
    stdio: ["ignore", "ignore", "inherit"],
  });
  for (let i = 0; i < 150; i++) {
    try {
      if ((await fetch(`${serverURL}/health`)).ok) return;
    } catch {
      // startet noch
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("based-server did not start");
});

test.afterAll(() => {
  server?.kill();
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
});

async function deviceOn(browser: Browser, baseURL: string): Promise<Page> {
  const ctx = await browser.newContext({ baseURL, viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  return page;
}

async function connect(page: Page, opts: { dark?: boolean } = {}) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  if (opts.dark) await page.getByRole("radio", { name: "Dark" }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Sync & server" }).click();
  await page.getByLabel("Server URL").fill(serverURL);
  await page.getByLabel("Token").fill(TOKEN);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
  // Einstellungen ersetzen die Leiste (15.12.2026): „Back“ bringt den Seitenbaum zurück.
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Back" }).click();
}

async function newPage(page: Page, title: string, text: string) {
  const header = page.locator(".tree-header", { hasText: "Private" });
  await header.hover();
  await page.getByRole("button", { name: "New page in Private" }).click();
  await page.getByLabel("Page title").fill(title);
  await expect(page.getByRole("treeitem", { name: title })).toBeVisible();
  await expectEditable(page);
  await focusEditorEnd(page);
  await page.keyboard.type(text);
}

/** Ein Browser, der die Zwischenablage nicht hergibt. */
const noClipboard = (page: Page) => page.evaluate(() => {
  const no = () => Promise.reject(new Error("denied"));
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: no, write: no } });
  document.execCommand = () => false;
});

/** Dann steht die ganze Adresse zum Markieren da, in jeder Größe. */
async function copyByHand(page: Page, theme: "light" | "dark", browserName: string) {
  const link = page.getByRole("dialog").getByTestId("share-copy-by-hand");
  await expect(link).toHaveText(/\/s\/bdl_/);
  expect(await link.evaluate((el) => getComputedStyle(el).userSelect)).not.toBe("none");
  const before = page.viewportSize()!;
  for (const [width, height] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
    await page.setViewportSize({ width, height });
    await expect(link).toBeInViewport({ ratio: 1 });
    if (browserName === "chromium") await page.screenshot({ path: join(screens, `web-share-by-hand-${theme}-${width}.png`) });
  }
  await page.setViewportSize(before);
}

test("Veröffentlichen → /p/<id> ohne Token lesbar → zurückziehen → 404", async ({ browser, baseURL, browserName }) => {
  test.setTimeout(120_000);
  const a = await deviceOn(browser, baseURL!);
  await connect(a);
  await newPage(a, "Launch Plan", "Ship the public beta in March.");
  // Seite muss auf dem Server sein, bevor man sie teilen kann
  await expect.poll(async () => {
    const r = await fetch(`${serverURL}/sync/v2/pull?after=0&limit=5000`, { headers: { Authorization: `Bearer ${TOKEN}`, "X-Based-Protocol": "3" } });
    return JSON.stringify(await r.json()).includes("Ship the public beta");
  }, { timeout: 20_000 }).toBe(true);

  await a.getByRole("button", { name: /^Share/ }).click();
  const dialog = a.getByRole("dialog");
  // Teilen wie in Notion: Name oder E-Mail eintippen, Enter → Einladung; sie steht sofort in der Liste
  await dialog.getByPlaceholder("Name or email").fill("ana@example.com");
  await dialog.getByPlaceholder("Name or email").press("Enter");
  await expect(dialog.getByTestId("share-invite")).toHaveAttribute("data-url", /\/s\/bdl_/, { timeout: 10_000 });
  await expect(dialog.getByRole("link", { name: "Email invite" })).toHaveAttribute("href", /^mailto:ana%40example\.com\?/);
  await expect(dialog.getByText("ana@example.com", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Invited · hasn't joined yet")).toBeVisible();
  // General access: nur Eingeladene → jeder mit dem Link; ⌘↩ kopiert den Link
  await expect(dialog.getByRole("button", { name: "Only people invited" })).toBeVisible();
  // Solange nur Eingeladene Zugriff haben, fragt „Copy link“ erst; Abbrechen öffnet nichts
  await a.keyboard.press("ControlOrMeta+Enter");
  const ask = a.getByRole("alertdialog", { name: "Let anyone with the link view this page?" }).or(a.getByRole("dialog", { name: "Let anyone with the link view this page?" }));
  await expect(ask).toBeVisible();
  await expect.poll(() => ask.evaluate((el) => getComputedStyle(el).opacity)).toBe("1");
  if (browserName === "chromium") await a.screenshot({ path: join(screens, "web-share-confirm-light.png") });
  await ask.getByRole("button", { name: "Cancel" }).click();
  await expect(ask).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Only people invited" })).toBeVisible();
  await dialog.getByRole("button", { name: "Only people invited" }).click();
  await a.getByRole("menuitem", { name: /Anyone with the link/ }).click();
  await expect(dialog.getByRole("button", { name: "Anyone with the link" })).toBeVisible({ timeout: 10_000 });
  await expect(dialog.getByRole("button", { name: "Can view", exact: true })).toBeVisible();
  await a.keyboard.press("ControlOrMeta+Enter");
  await expect(dialog.getByTestId("share-status")).toHaveText(/Link copied|link/i);
  if (browserName === "chromium") await a.screenshot({ path: join(screens, "web-share-light.png") });
  await noClipboard(a);
  await dialog.getByRole("button", { name: /^Copy link/ }).click();
  await copyByHand(a, "light", browserName);

  await dialog.getByRole("radio", { name: "Publish" }).click();
  await dialog.getByRole("button", { name: "Publish", exact: true }).click();
  const urlText = dialog.getByTestId("share-published-url");
  await expect(urlText).toHaveText(new RegExp(`^${serverURL.replace(/[.]/g, "\\.")}/p/[A-Za-z0-9_-]+$`), { timeout: 10_000 });
  const published = (await urlText.textContent())!.trim();
  if (browserName === "chromium") await a.screenshot({ path: join(screens, "web-share-publish-light.png") });

  // frischer Kontext, kein Token, kein Web-Client: die Seite ist lesbar
  const guest = await browser.newContext({ viewport: { width: 1024, height: 700 } });
  const g = await guest.newPage();
  const res = await g.goto(published);
  expect(res?.status()).toBe(200);
  await expect(g.getByRole("heading", { name: "Launch Plan" })).toBeVisible();
  await expect(g.getByText("Ship the public beta in March.")).toBeVisible();
  expect(res?.headers()["content-security-policy"]).toContain("default-src 'none'");
  if (browserName === "chromium") await g.screenshot({ path: join(screens, "web-share-published-light.png") });
  // privater Bereich bleibt privat
  expect((await g.goto(`${serverURL}/p/does-not-exist`))?.status()).toBe(404);

  // zurückziehen
  await dialog.getByRole("button", { name: "Unpublish" }).click();
  await expect(dialog.getByRole("button", { name: "Publish", exact: true })).toBeVisible();
  const gone = await g.goto(published);
  expect(gone?.status()).toBe(404);
  await expect(g.getByText("isn't published")).toBeVisible();
  await guest.close();
  await a.context().close();
});

test("dunkel: Panel und veröffentlichte Seite; ohne Server ein ehrlicher Hinweis", async ({ browser, baseURL, browserName }) => {
  test.setTimeout(120_000);
  // ohne Server
  const offline = await deviceOn(browser, baseURL!);
  await newPage(offline, "Offline Notes", "Only on this device.");
  await offline.getByRole("button", { name: /^Share/ }).click();
  await expect(offline.getByRole("dialog").getByText("Sharing needs a sync server")).toBeVisible();
  await offline.getByRole("dialog").getByRole("button", { name: "Open settings" }).click();
  await expect(offline.getByLabel("Server URL")).toBeVisible();
  await offline.context().close();

  const d = await deviceOn(browser, baseURL!);
  await connect(d, { dark: true });
  await newPage(d, "Field Guide", "Read-only for the world.");
  await expect.poll(async () => {
    const r = await fetch(`${serverURL}/sync/v2/pull?after=0&limit=5000`, { headers: { Authorization: `Bearer ${TOKEN}`, "X-Based-Protocol": "3" } });
    return JSON.stringify(await r.json()).includes("Read-only for the world");
  }, { timeout: 20_000 }).toBe(true);
  await d.keyboard.press("ControlOrMeta+Alt+KeyS");
  const dialog = d.getByRole("dialog");
  await dialog.getByRole("radio", { name: "Publish" }).click();
  await dialog.getByRole("button", { name: "Publish", exact: true }).click();
  const published = (await dialog.getByTestId("share-published-url").textContent({ timeout: 10_000 }))!.trim();
  if (browserName === "chromium") await d.screenshot({ path: join(screens, "web-share-dark.png") });
  // Unter „Publish“ steht die Adresse schon da, unter „Share“ kommt sie dazu.
  await noClipboard(d);
  await dialog.getByRole("button", { name: /^Copy link/ }).click();
  await expect(dialog.getByTestId("share-status")).toHaveText(/Couldn't copy/);
  await expect(dialog.getByText(published, { exact: true })).toHaveCount(1);
  await dialog.getByRole("radio", { name: "Share", exact: true }).click();
  await dialog.getByRole("button", { name: /^Copy link/ }).click();
  await d.getByRole("button", { name: "Create and copy link" }).click();
  await copyByHand(d, "dark", browserName);

  const guest = await browser.newContext({ viewport: { width: 1024, height: 700 }, colorScheme: "dark" });
  const g = await guest.newPage();
  expect((await g.goto(published))?.status()).toBe(200);
  await expect(g.getByText("Read-only for the world.")).toBeVisible();
  if (browserName === "chromium") await g.screenshot({ path: join(screens, "web-share-published-dark.png") });
  await guest.close();
  await d.context().close();
});
