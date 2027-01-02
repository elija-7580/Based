// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test, type BrowserContext, type BrowserType, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Abnahme „Verbindungen“ (22.12.2026) gegen einen echten TS-Server, wie ein Nutzer mit zwei Geräten:
//  · L1/J5: Recovery-Codes gehen nicht über Esc verloren; Geräteliste; ein zweites Gerät per Kopplungs-Link und
//    Code; Widerruf → das Gerät liest einen Satz und meldet sich wieder an.
//  · G-4: Rechte eines Links ändern, ohne dass er stirbt; Einladung annehmen → „Open in Based“ → bearbeiten.
//  · K2: ein eigener MCP-Server mit falschem Token sagt in einem Satz, was fehlt (keine Rohmeldung des Transports).

const webPort = Number(process.env.BASED_E2E_PORT ?? 4173);
const TOKEN = "e2e-verbindungen-token-0123456789abcdef";
const LOGIN = "owner@example.org";
const PASSWORD = "correct horse battery";
const serverDir = fileURLToPath(new URL("../../server", import.meta.url));
const owner = { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json", "X-Based-Protocol": "3" };
const PAGE = "aaaaaaaa-1111-4111-8111-111111111111";
let server: ChildProcess;
let dataDir: string;
let serverURL: string;
const profiles: string[] = [];

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browserName }) => {
  const port = 20_000 + webPort + 5100 + (browserName === "webkit" ? 100 : 0);
  serverURL = `http://127.0.0.1:${port}`;
  dataDir = mkdtempSync(join(tmpdir(), "based-e2e-verbindungen-"));
  // Nur --web-url: die Adresse der Web-App reicht, damit ihr Fenster den Server ansprechen darf (Gäste öffnen dort).
  server = spawn("pnpm", ["exec", "tsx", "src/main.ts", "--db", join(dataDir, "based.sqlite"), "--port", String(port), "--host", "127.0.0.1", "--web-url", `http://localhost:${webPort}`], {
    cwd: serverDir, env: { ...process.env, BASED_TOKEN: TOKEN, BASED_LOG_LEVEL: "warning" }, stdio: ["ignore", "ignore", "inherit"], detached: true,
  });
  let up = false;
  for (let i = 0; i < 150 && !up; i++) {
    try { up = (await fetch(`${serverURL}/health`)).ok; } catch { /* startet noch */ }
    if (!up) await new Promise((r) => setTimeout(r, 200));
  }
  if (!up) throw new Error("based-server did not start");
  const stamp = { millis: Date.now(), counter: 0, node: "owner" };
  const block = (id: string, type: string, parent: string, sk: string, text: string) => ({ kind: "block", data: { id, type, parent, sk, text, createdAt: 0, updatedAt: 0, stamp } });
  const r = await fetch(`${serverURL}/sync/v2/push`, { method: "POST", headers: owner, body: JSON.stringify({ deletions: [], records: [
    block(PAGE, "page", "w", "a0", "Offer for Acme"),
    block("bbbbbbbb-2222-4222-8222-222222222222", "text", `b:${PAGE}`, "a0", "First paragraph of the offer"),
  ] }) });
  if (!r.ok) throw new Error(`push ${r.status}`);
});

test.afterAll(async () => {
  if (server?.pid && server.exitCode === null) await new Promise<void>((r) => { server.once("exit", () => r()); try { process.kill(-server.pid!, "SIGTERM"); } catch { server.kill(); } setTimeout(r, 5000); });
  for (const dir of [dataDir, ...profiles]) { try { rmSync(dir, { recursive: true, force: true }); } catch { /* /tmp */ } }
});

/** Ein weiteres Gerät: eigenes dauerhaftes Profil (WebKit hat OPFS nur dort). */
async function device(playwright: unknown, browserName: string, baseURL: string, welcome = false): Promise<{ context: BrowserContext; page: Page }> {
  const dir = mkdtempSync(join(tmpdir(), "based-verbindungen-device-"));
  profiles.push(dir);
  const context = await (playwright as Record<string, BrowserType>)[browserName]!.launchPersistentContext(dir, { baseURL, viewport: { width: 1280, height: 820 } });
  if (welcome) await context.addInitScript(() => { (globalThis as { __basedWelcome?: boolean }).__basedWelcome = true; });
  return { context, page: context.pages()[0] ?? await context.newPage() };
}

async function openSync(page: Page) {
  const nav = page.getByRole("navigation", { name: "Settings pages" });
  if (!await nav.isVisible()) await page.getByRole("navigation", { name: "Workspace" }).getByRole("button", { name: "Settings", exact: true }).click();
  await nav.getByRole("button", { name: "Sync & server", exact: true }).click();
  await expect(page.getByTestId("settings-page")).toHaveAttribute("data-page", "sync");
}

const synced = (page: Page) => expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 25_000 });

/** Was „Copy …“ in die Zwischenablage legt, ohne Browser-Rechte (in beiden Browsern gleich). */
async function captureCopies(target: Page | BrowserContext) {
  await target.addInitScript(() => {
    const w = globalThis as { __copied?: string[] };
    w.__copied = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { w.__copied!.push(t); }, readText: async () => w.__copied!.at(-1) ?? "" } });
  });
}
const lastCopy = (page: Page) => page.evaluate(() => (globalThis as { __copied?: string[] }).__copied?.at(-1) ?? "");

test("Konto, Geräteliste, Kopplung per Link und Code, Widerruf und wieder anmelden", async ({ page, playwright, browserName, baseURL }) => {
  test.setTimeout(240_000);
  await captureCopies(page);
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await openSync(page);
  await page.getByLabel("Server URL").fill(serverURL);
  await page.getByLabel("Token").fill(TOKEN);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await synced(page);

  // Konto anlegen. Die Codes gibt es nur jetzt: Esc und ein Klick daneben schließen den Dialog nicht.
  await page.getByRole("button", { name: "Create account…" }).click();
  const dialog = page.getByTestId("account-dialog");
  await dialog.getByLabel("Email").fill(LOGIN);
  await dialog.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await dialog.getByLabel("Repeat password").fill(PASSWORD);
  await dialog.getByRole("button", { name: /Create account/ }).click();
  const codes = page.getByTestId("account-codes");
  await expect(page.getByTestId("account-codes-list")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.mouse.click(8, 400);
  await expect(page.getByTestId("account-codes-list")).toBeVisible();
  await expect(codes.getByRole("button", { name: /close/i })).toHaveCount(0);
  await page.getByRole("button", { name: "I saved them" }).click();
  await expect(page.getByTestId("account-codes-list")).toHaveCount(0);

  // Dieses Gerät anmelden: danach steht es in der Geräteliste, ohne „Revoke“ für sich selbst.
  await page.getByRole("button", { name: "Sign in…" }).click();
  await dialog.getByLabel("Password").fill(PASSWORD);
  await dialog.getByRole("button", { name: /^Sign in/ }).click();
  await expect(page.getByText(LOGIN, { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  // Das Gerät hat jetzt seine eigene Anmeldung: nichts mehr anzumelden, und die Liste nennt es so.
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("this device still uses the server token")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Sign in…" })).toHaveCount(0);
  const list = page.getByTestId("server-devices");
  await expect(list).toContainText("This device · signed in");
  await expect(list.getByRole("button", { name: /^Revoke/ })).toHaveCount(0);

  // Koppeln (auch an einem Server ohne HTTPS): QR-Code sichtbar, der Link führt zu diesem Server, Hinweis auf „nur dieser Rechner“.
  await page.getByTestId("pair-device-start").getByRole("button").click();
  const pairing = page.getByTestId("tailnet-pairing");
  const qr = pairing.locator("img.tailnet-qr");
  await expect(qr).toBeVisible();
  expect(await qr.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
  await expect(page.getByTestId("pair-loopback")).toContainText("only works on this computer");
  await pairing.getByRole("button", { name: "Copy link" }).click();
  const link = await lastCopy(page);
  expect(link.startsWith(`based://pair?url=${encodeURIComponent(serverURL)}&token=bdp_`)).toBe(true);

  // Zweites Gerät: Startbildschirm, Link einfügen, Zahl zeigen; das erste Gerät tippt dieselbe Zahl an. Den Namen nennt das neue Gerät.
  const DEVICE = browserName === "webkit" ? "Safari on" : "Chrome on";
  const second = await device(playwright, browserName, baseURL!, true);
  const phone = second.page;
  try {
    await phone.goto("/");
    await phone.getByRole("button", { name: "Open an existing workspace" }).click();
    await phone.getByLabel("Server address or pairing link").fill(link);
    await phone.getByRole("button", { name: /^Connect/ }).click();
    const code = ((await phone.getByTestId("pairing-code").innerText()).replace(/\s/g, "").match(/\d{6}/) ?? [])[0]!;
    expect(code).toMatch(/^\d{6}$/);
    await pairing.getByRole("button", { name: code, exact: true }).click();
    await expect(phone.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30_000 });
    await synced(phone);
    await expect(list).toContainText(/Paired · last seen/, { timeout: 15_000 });

    // Widerruf mit Rückfrage. Das Gerät liest einen Satz (keine Rohmeldung) und bekommt den Weg zurück.
    await list.getByRole("button", { name: new RegExp("^Revoke " + DEVICE) }).click();
    await page.getByRole("button", { name: "Revoke", exact: true }).last().click();
    await expect(list).not.toContainText("Paired");
    await openSync(phone);
    await phone.getByRole("button", { name: "Sync now" }).click();
    await expect(phone.getByTestId("settings-page")).toContainText("The server doesn’t accept this device’s token.", { timeout: 20_000 });
    await expect(phone.getByTestId("settings-page")).not.toContainText("unauthorized");
    await expect(phone.getByTestId("settings-page")).not.toContainText("HTTP 401");
    await phone.getByTestId("account-sign-in-again").getByRole("button").click();
    const again = phone.getByTestId("account-dialog");
    await again.getByLabel("Email").fill(LOGIN);
    await again.getByLabel("Password", { exact: true }).fill("wrong password 1");
    await again.getByRole("button", { name: /^Sign in/ }).click();
    await expect(again.getByRole("alert")).toHaveText("Wrong email or password");
    await again.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await again.getByRole("button", { name: /^Sign in/ }).click();
    await synced(phone);
    await expect(phone.getByText(LOGIN, { exact: true }).first()).toBeVisible({ timeout: 20_000 });
    await expect(again).toHaveCount(0);
    await expect(phone.getByTestId("account-sign-in-again")).toHaveCount(0);
    // Das erste Gerät sieht es nach „Refresh“ als angemeldet.
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await expect(list).toContainText(/Signed in · last seen/);
  } finally {
    await second.context.close();
  }
});

test("Teilen: Rechte ändern lässt den Link bestehen; Einladung öffnet die Seite in Based", async ({ page, playwright, browserName, baseURL }) => {
  test.setTimeout(240_000);
  await captureCopies(page);
  await page.addInitScript(([url, token]) => { localStorage.setItem("based.sync", JSON.stringify({ url, token })); }, [serverURL, TOKEN] as const);
  await page.goto(`/#page-${PAGE}`);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("page-content")).toContainText("First paragraph of the offer", { timeout: 25_000 });
  await page.getByRole("button", { name: /^Share/ }).first().click();
  const panel = page.getByTestId("share-panel");
  const general = page.getByRole("region", { name: "General access" });
  const status = page.getByTestId("share-status");

  // Jeder mit dem Link (nur lesen) → Link kopiert.
  await general.getByRole("button", { name: "Only people invited", exact: true }).click();
  await page.getByRole("menuitem", { name: /Anyone with the link/ }).click();
  await expect(status).toContainText("Link copied");
  const link = await lastCopy(page);
  expect(link.startsWith(`${serverURL}/s/bdl_`)).toBe(true);
  const me = async () => (await (await fetch(`${serverURL}/share/v1/me`, { headers: { Authorization: `Bearer ${link.slice(`${serverURL}/s/`.length)}` } })).json()) as { pages?: { role: string }[] };
  expect((await me()).pages?.[0]?.role).toBe("view");

  // Rechte ändern: derselbe Link, neue Rolle – wer ihn schon hat, landet nicht bei „This link no longer works“.
  await general.getByRole("button", { name: "Can view", exact: true }).click();
  await page.getByRole("menuitem", { name: /Can edit/ }).click();
  await expect(status).toContainText("The link stays the same");
  expect(await lastCopy(page)).toBe(link);
  expect((await fetch(link)).status).toBe(200);
  expect((await me()).pages?.[0]?.role).toBe("edit");
  await expect(page.getByTestId("share-guest-app")).toHaveCount(0); // der Server kennt seine Web-App

  // Einladung: Name + Enter → Link. Die eingeladene Person tritt bei und öffnet die Seite mit einem Klick in Based.
  await panel.getByPlaceholder("Name or email").fill("Nora");
  await page.keyboard.press("Enter");
  const invite = await page.getByTestId("share-invite").getAttribute("data-url");
  expect(invite).toBeTruthy();
  const guest = await device(playwright, browserName, baseURL!);
  const nora = guest.page;
  try {
    await nora.goto(invite!);
    await nora.locator('input[name="name"]').fill("Nora");
    await nora.getByRole("button", { name: "Join" }).click();
    await expect(nora.getByRole("heading", { name: "You're in" })).toBeVisible();
    await expect(nora.locator("body")).not.toContainText("Sync & server");
    await nora.getByRole("link", { name: "Open in Based" }).click();
    await expect(nora.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30_000 });
    await expect(nora.getByTestId("page-content")).toContainText("First paragraph of the offer", { timeout: 25_000 });
    expect(new URL(nora.url()).search).toMatch(/^\?guest=[0-9a-f]+$/);
    expect(nora.url()).not.toContain("bdu_");
    // Sie darf bearbeiten, und der Besitzer sieht es.
    await nora.getByTestId("block-editor").first().getByTestId("block-editor-tail").click({ position: { x: 40, y: 12 } });
    await nora.keyboard.type("Greetings from Nora");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("page-content")).toContainText("Greetings from Nora", { timeout: 30_000 });
  } finally {
    await guest.context.close();
  }

  // Link abschalten: er ist sofort tot.
  await page.getByRole("button", { name: /^Share/ }).first().click();
  await general.getByRole("button", { name: "Anyone with the link", exact: true }).click();
  await page.getByRole("menuitem", { name: /Only people invited/ }).click();
  await expect(status).toContainText("Only invited people can open this page now");
  expect((await fetch(link)).status).toBe(404);
});

test("Verbindungen: ein MCP-Server mit falschem Token sagt in einem Satz, was fehlt, und verbindet nach der Korrektur", async ({ page }) => {
  test.setTimeout(120_000);
  const created = await (await fetch(`${serverURL}/devices/mcp`, { method: "POST", headers: owner, body: JSON.stringify({ name: "E2E MCP" }) })).json() as { token: string };
  await page.addInitScript(([url, token]) => {
    localStorage.setItem("based.sync", JSON.stringify({ url, token }));
    localStorage.setItem("based.ai.enabled", "true");
  }, [serverURL, TOKEN] as const);
  await page.goto("/#connections");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const section = page.getByTestId("connections");
  await section.getByRole("button", { name: "Connect Custom MCP server" }).click();
  const dialog = page.getByTestId("connection-dialog");
  await dialog.getByLabel("Name").fill("Based tools");
  await dialog.getByLabel("Server address").fill(`${serverURL}/mcp`);
  await dialog.getByLabel("Token").fill("wrong-token");
  await dialog.getByRole("button", { name: "Connect", exact: true }).click();
  // Die Zeile sagt, was fehlt – als Satz, nicht als Rohmeldung des Transports.
  const row = section.getByTestId("connections-tools").getByRole("listitem", { name: "Based tools" });
  await expect(row.getByTestId("connection-state")).toHaveText("Not connected", { timeout: 30_000 });
  await expect(row).toContainText("The server did not accept the token. Check it and try again.");
  await expect(row).not.toContainText("Streamable HTTP error");
  await expect(row).not.toContainText("unauthorized");
  // Korrigieren über „Manage → Edit…“: danach verbunden, mit den Werkzeugen des Servers.
  await row.getByRole("button", { name: "Manage" }).click();
  await page.getByRole("menuitem", { name: "Edit…" }).click();
  await dialog.getByLabel("Token").fill(created.token);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(row.getByTestId("connection-state")).toHaveText("Connected", { timeout: 30_000 });
  await expect(row.getByTestId("connection-detail")).toContainText(/\d+ tools? · chat only/);
});
