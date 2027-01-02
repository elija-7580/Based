// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test, type BrowserType, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Based-Konto (21.12.2026) gegen einen echten TS-Server: mit dem Server-Token verbinden, Konto anlegen, Codes sehen,
// dieses Gerät anmelden, Server-Token von außen abschalten. Danach ein frisches Gerät: Anmelden mit E-Mail und
// Passwort auf dem Startbildschirm, Wiederherstellung mit einem Code.

const webPort = Number(process.env.BASED_E2E_PORT ?? 4173);
const TOKEN = "e2e-account-token-0123456789abcdef";
const LOGIN = "owner@example.org";
const PASSWORD = "correct horse battery";
const serverDir = fileURLToPath(new URL("../../server", import.meta.url));
const screens = fileURLToPath(new URL("../test-results/screens", import.meta.url));
let server: ChildProcess;
let dataDir: string;
let serverURL: string;

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browserName }) => {
  const port = 20_000 + webPort + 1300 + (browserName === "webkit" ? 100 : 0);
  serverURL = `http://127.0.0.1:${port}`;
  dataDir = mkdtempSync(join(tmpdir(), "based-e2e-account-"));
  server = spawn("pnpm", ["exec", "tsx", "src/main.ts", "--db", join(dataDir, "based.sqlite"), "--port", String(port), "--host", "127.0.0.1", "--public-url", `http://localhost:${webPort}`], {
    cwd: serverDir, env: { ...process.env, BASED_TOKEN: TOKEN, BASED_LOG_LEVEL: "warning" }, stdio: ["ignore", "ignore", "inherit"], detached: true,
  });
  for (let i = 0; i < 150; i++) {
    try { if ((await fetch(`${serverURL}/health`)).ok) return; } catch { /* startet noch */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("based-server did not start");
});

test.afterAll(async () => {
  if (server?.pid && server.exitCode === null) await new Promise<void>((r) => { server.once("exit", () => r()); try { process.kill(-server.pid!, "SIGTERM"); } catch { server.kill(); } setTimeout(r, 5000); });
  try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* /tmp */ }
});

const SIZES = [[1280, 820], [900, 600], [1728, 1000]] as const;

/**
 * Drei Größen, hell und dunkel (docs/quality/checklist.md): nichts ragt waagrecht aus dem Fenster. Mit
 * BASED_SCREENSHOTS=1 schreibt Chromium dazu die Bildschirmfotos nach test-results/screens.
 */
async function shots(page: Page, name: string, browserName: string, themes: readonly ("light" | "dark")[] = ["light", "dark"]) {
  for (const theme of themes) {
    await page.emulateMedia({ colorScheme: theme });
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${name} ${theme} ${width}`).toBe(true);
      if (process.env.BASED_SCREENSHOTS && browserName === "chromium") {
        await page.waitForTimeout(300); // Einblendung des Dialogs abwarten
        await page.screenshot({ path: join(screens, `account-${name}-${theme}-${width}.png`) });
      }
    }
  }
  await page.emulateMedia({ colorScheme: themes[0]! });
  await page.setViewportSize({ width: 1280, height: 820 });
}

async function openSync(page: Page) {
  const nav = page.getByRole("navigation", { name: "Settings pages" });
  if (!await nav.isVisible()) await page.getByRole("navigation", { name: "Workspace" }).getByRole("button", { name: "Settings", exact: true }).click();
  await nav.getByRole("button", { name: "Sync & server", exact: true }).click();
  await expect(page.getByTestId("settings-page")).toHaveAttribute("data-page", "sync");
}

/** Wie eine Anfrage von außen (über den Proxy): der Server sieht eine fremde Adresse. */
const outside = (token: string) => fetch(`${serverURL}/sync/v2/info`, { headers: { Authorization: "Bearer " + token, "X-Forwarded-For": "203.0.113.7" } }).then((r) => r.status);

let codes: string[] = [];

test("Konto anlegen, dieses Gerät anmelden, Server-Token von außen abschalten", async ({ page, browserName }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await openSync(page);
  await page.getByLabel("Server URL").fill(serverURL);
  await page.getByLabel("Token").fill(TOKEN);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });

  // Konto anlegen: zu kurzes Passwort bleibt im Formular.
  await page.getByRole("button", { name: "Create account…" }).click();
  const dialog = page.getByTestId("account-dialog");
  await dialog.getByLabel("Email").fill(LOGIN);
  await dialog.getByLabel("Password", { exact: true }).fill("short");
  await dialog.getByLabel("Repeat password").fill("short");
  await dialog.getByRole("button", { name: /Create account/ }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Use at least 12 characters.");
  await shots(page, "create", browserName);
  await dialog.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await dialog.getByLabel("Repeat password").fill(PASSWORD);
  await dialog.getByRole("button", { name: /Create account/ }).click();

  // Codes: einmal sichtbar, acht Stück.
  const list = page.getByTestId("account-codes-list");
  await expect(list).toBeVisible();
  codes = (await list.innerText()).split("\n").map((c) => c.trim()).filter(Boolean);
  expect(codes).toHaveLength(8);
  await shots(page, "codes", browserName);
  await page.getByRole("button", { name: "I saved them" }).click();
  await expect(page.getByText(`${LOGIN} · this device still uses the server token`)).toBeVisible();

  // Dieses Gerät anmelden: falsches Passwort bleibt im Dialog, richtiges tauscht das Token gegen ein Geräte-Token.
  await page.getByRole("button", { name: "Sign in…" }).click();
  await dialog.getByLabel("Password").fill("wrong password 1");
  await dialog.getByRole("button", { name: /^Sign in/ }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Wrong email or password");
  await dialog.getByLabel("Password").fill(PASSWORD);
  await dialog.getByRole("button", { name: /^Sign in/ }).click();
  await expect(page.getByText(LOGIN, { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  // Das Gerät hat jetzt seine eigene Anmeldung: nichts mehr anzumelden, und die Liste nennt es so.
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("this device still uses the server token")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Sign in…" })).toHaveCount(0);
  await expect(page.getByTestId("server-devices")).toContainText("This device · signed in");
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
  await shots(page, "signed-in", browserName);

  // Passwort ändern: der Dialog sagt, dass auch gekoppelte Geräte enden, und passt in jede Größe.
  await page.getByRole("button", { name: "Manage", exact: true }).click();
  await page.getByRole("menuitem", { name: "Change password…" }).click();
  await expect(dialog).toContainText("Including paired devices");
  await shots(page, "password", browserName);
  await dialog.getByRole("button", { name: "Cancel" }).click();

  // Server-Token von außen abschalten: mit Passwort; danach kommt nur noch das angemeldete Gerät hinein.
  expect(await outside(TOKEN)).toBe(200);
  await page.getByRole("button", { name: "Turn off…" }).click();
  await expect(dialog).toContainText("Turn off the server token?");
  await shots(page, "token-off", browserName);
  await dialog.getByLabel("Password").fill(PASSWORD);
  await dialog.getByRole("button", { name: /^Turn off/ }).click();
  await expect(page.getByRole("button", { name: "Allow…" })).toBeVisible();
  expect(await outside(TOKEN)).toBe(401);
  expect(await fetch(`${serverURL}/sync/v2/info`, { headers: { Authorization: "Bearer " + TOKEN } }).then((r) => r.status)).toBe(200); // der Server selbst
  await page.getByRole("button", { name: "Sync now" }).click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
});

test("Frisches Gerät: Anmelden auf dem Startbildschirm und Wiederherstellen mit einem Code", async ({ playwright, browserName, baseURL }) => {
  test.setTimeout(180_000);
  // Eigenes Profil wie in welcome.spec.ts: WebKit hat OPFS nur in einem dauerhaften Kontext; `__basedWelcome` schaltet
  // den Startbildschirm im automatisierten Browser ein.
  const dir = mkdtempSync(join(tmpdir(), "based-account-start-"));
  const context = await (playwright as unknown as Record<string, BrowserType>)[browserName]!.launchPersistentContext(dir, { baseURL: baseURL!, viewport: { width: 1280, height: 820 } });
  await context.addInitScript(() => { (globalThis as { __basedWelcome?: boolean }).__basedWelcome = true; });
  const page = context.pages()[0] ?? await context.newPage();
  try {
    await page.goto("/");
    await expect(page.getByTestId("workspace-start")).toBeVisible();
    await page.getByRole("button", { name: "Open an existing workspace" }).click();
    await page.getByLabel("Server address or pairing link").fill(serverURL);
    // Der Server hat ein Konto: die Anmeldung erscheint von selbst.
    await expect(page.getByLabel("Email")).toBeVisible();
    await page.getByLabel("Email").fill(LOGIN);
    await page.getByLabel("Password").fill("wrong password 2");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByRole("alert")).toHaveText("Wrong email or password");
    await shots(page, "start-sign-in", browserName, ["light"]);

    // Passwort vergessen: Code + neues Passwort.
    await page.getByRole("button", { name: "Forgot password?" }).click();
    await page.getByLabel("Recovery code").fill(codes[0]!);
    await page.getByLabel("New password").fill("a brand new password");
    await shots(page, "start-recover", browserName, ["light"]);
    // Im kleinsten Fenster ist die Hauptaktion erreichbar (die Spalte rollt).
    await page.setViewportSize({ width: 900, height: 600 });
    await page.getByRole("button", { name: "Reset password" }).scrollIntoViewIfNeeded();
    await expect(page.getByRole("button", { name: "Reset password" })).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.getByRole("button", { name: "Reset password" }).click();
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30_000 });
    await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
    // Gespeichert ist ein Geräte-Token, kein Passwort.
    const html = await page.content();
    expect(html).not.toContain("a brand new password");
  } finally { await context.close(); rmSync(dir, { recursive: true, force: true }); }
});

// Der Startbildschirm liest hell/dunkel beim Laden: die dunklen Fotos brauchen ein eigenes, dunkel gestartetes Profil.
test("Startbildschirm dunkel: Anmeldung und Wiederherstellung passen in alle drei Größen", async ({ playwright, browserName, baseURL }) => {
  const dir = mkdtempSync(join(tmpdir(), "based-account-dark-"));
  const context = await (playwright as unknown as Record<string, BrowserType>)[browserName]!.launchPersistentContext(dir, { baseURL: baseURL!, viewport: { width: 1280, height: 820 }, colorScheme: "dark" });
  await context.addInitScript(() => { (globalThis as { __basedWelcome?: boolean }).__basedWelcome = true; });
  const page = context.pages()[0] ?? await context.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Open an existing workspace" }).click();
    await page.getByLabel("Server address or pairing link").fill(serverURL);
    await expect(page.getByLabel("Email")).toBeVisible();
    await page.getByLabel("Email").fill(LOGIN);
    await shots(page, "start-sign-in", browserName, ["dark"]);
    await page.getByRole("button", { name: "Forgot password?" }).click();
    await expect(page.getByLabel("Recovery code")).toBeVisible();
    await shots(page, "start-recover", browserName, ["dark"]);
    // Zurück zum Token-Weg: der bisherige Weg bleibt erreichbar.
    await page.getByRole("button", { name: "Use a code" }).click();
    await expect(page.getByLabel("Device token")).toBeVisible();
    await shots(page, "start-token", browserName, ["dark"]);
  } finally { await context.close(); rmSync(dir, { recursive: true, force: true }); }
});

test("Wer ein Token tippt, wird nicht auf die Anmeldung umgestellt: Einstellungen und Startbildschirm", async ({ page, playwright, browserName, baseURL }) => {
  test.setTimeout(120_000);
  // Der Server hat seit dem ersten Test ein Konto. Die Antwort auf die Frage danach kommt erst, wenn das Token schon
  // getippt ist – so wie an einem langsamen Gerät. Vorher verschwand dann das Token-Feld unter den Fingern.
  const hold = async (target: Page) => {
    let release = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    await target.route("**/account/v1/status", async (route) => { await gate; await route.continue(); });
    return release;
  };

  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await openSync(page);
  let release = await hold(page);
  await page.getByLabel("Server URL").fill(serverURL);
  await page.getByLabel("Token", { exact: true }).fill(TOKEN);
  release();
  await page.waitForTimeout(1500);
  await expect(page.getByLabel("Token", { exact: true })).toHaveValue(TOKEN);
  await expect(page.getByLabel("Email")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Connect", exact: true })).toBeEnabled();
  // Die Anmeldung bleibt einen Klick entfernt.
  await page.getByRole("button", { name: "Sign in with email" }).click();
  await expect(page.getByLabel("Email")).toBeVisible();

  const dir = mkdtempSync(join(tmpdir(), "based-account-token-"));
  const context = await (playwright as unknown as Record<string, BrowserType>)[browserName]!.launchPersistentContext(dir, { baseURL: baseURL!, viewport: { width: 1280, height: 820 } });
  await context.addInitScript(() => { (globalThis as { __basedWelcome?: boolean }).__basedWelcome = true; });
  const start = context.pages()[0] ?? await context.newPage();
  try {
    await start.goto("/");
    await expect(start.getByTestId("workspace-start")).toBeVisible();
    await start.getByRole("button", { name: "Open an existing workspace" }).click();
    release = await hold(start);
    await start.getByLabel("Server address or pairing link").fill(serverURL);
    await start.getByLabel("Device token").fill(TOKEN);
    release();
    await start.waitForTimeout(1500);
    await expect(start.getByLabel("Device token")).toHaveValue(TOKEN);
    await expect(start.getByLabel("Email")).toHaveCount(0);
  } finally { await context.close(); rmSync(dir, { recursive: true, force: true }); }
});

// Zuletzt: danach hat der Server kein Konto mehr. App-Store-Regel 5.1.1(v): Löschen geht in der App selbst.
test("Konto löschen: nur mit Passwort, danach ist dieses Gerät getrennt und der Server ohne Konto", async ({ page, browserName }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await openSync(page);
  await page.getByLabel("Server URL").fill(serverURL);
  await page.getByLabel("Email").fill(LOGIN);
  await page.getByLabel("Password").fill("a brand new password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
  await page.getByRole("button", { name: "Manage" }).first().click();
  await page.getByRole("menuitem", { name: "Delete account…" }).click();
  const remove = page.getByTestId("delete-account");
  await expect(remove.getByRole("button", { name: /^Delete account/ })).toBeDisabled();
  await shots(page, "delete", browserName);
  await remove.getByLabel("Password").fill("wrong password 3");
  await remove.getByRole("button", { name: /^Delete account/ }).click();
  await expect(remove.getByRole("alert")).toHaveText("Wrong password");
  await remove.getByLabel("Password").fill("a brand new password");
  await remove.getByRole("button", { name: /^Delete account/ }).click();
  await expect(remove).toHaveCount(0);
  await expect(page.getByLabel("Server URL")).toBeVisible();
  expect(await (await fetch(`${serverURL}/account/v1/status`)).json()).toEqual({ configured: false });
});
