// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test, type BrowserType, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { fakeOidc } from "../../server/test/fake-oidc.js";

// Zweiter Faktor und Firmen-Login (24.12.2026) gegen einen echten TS-Server und einen Test-Anbieter mit erfundenen
// Personen: einschalten, mit Code anmelden, Firmen-Login einrichten, über die Firma beitreten.

const webPort = Number(process.env.BASED_E2E_PORT ?? 4173);
const TOKEN = "e2e-company-token-0123456789abcdef";
const LOGIN = "owner@example.org", PASSWORD = "correct horse battery";
const serverDir = fileURLToPath(new URL("../../server", import.meta.url));
const screens = fileURLToPath(new URL("../../../docs/design/screens", import.meta.url));
let server: ChildProcess;
let dataDir: string, serverURL: string;
let idp: Awaited<ReturnType<typeof fakeOidc>>;
let ownerSecret = "", lastCode = "";

test.describe.configure({ mode: "serial" });
test.use({ actionTimeout: 15_000 });

test.beforeAll(async ({ browserName }) => {
  const port = 20_000 + webPort + 2900 + (browserName === "webkit" ? 100 : 0); // eigener Port: 1700 teilen sich schon andere Specs
  serverURL = `http://127.0.0.1:${port}`;
  idp = await fakeOidc();
  idp.people = [
    { sub: "u-lena", name: "Lena Test", email: "lena@firma.example", email_verified: true },
    { sub: "u-chef", name: "Chef Test", email: "chef@firma.example", email_verified: true },
  ];
  dataDir = mkdtempSync(join(tmpdir(), "based-e2e-company-"));
  server = spawn("pnpm", ["exec", "tsx", "src/main.ts", "--db", join(dataDir, "based.sqlite"), "--port", String(port), "--host", "127.0.0.1", "--public-url", serverURL, "--web-url", `http://localhost:${webPort}`], {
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
  await idp?.close();
  try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* /tmp */ }
});

const SIZES = [[1280, 820], [900, 600], [1728, 1000]] as const;
/** Drei Größen, hell und dunkel: nichts ragt waagrecht aus dem Fenster, der Dialog passt in die Höhe oder rollt. */
async function shots(page: Page, name: string, browserName: string, themes: readonly ("light" | "dark")[] = ["light", "dark"]) {
  for (const theme of themes) {
    await page.emulateMedia({ colorScheme: theme });
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${name} ${theme} ${width}`).toBe(true);
      const dialog = page.getByRole("dialog");
      if (await dialog.count() === 1) {
        await page.waitForTimeout(300); // Einblendung
        const box = (await dialog.boundingBox())!;
        expect(box.y >= 0 && box.y + box.height <= height, `${name} ${theme} ${width}: dialog fits`).toBe(true);
      }
      if (process.env.BASED_SCREENSHOTS && browserName === "chromium") {
        await page.waitForTimeout(300);
        await page.screenshot({ path: join(screens, `signin-${name}-${theme}-${width}.png`) });
      }
    }
  }
  await page.emulateMedia({ colorScheme: themes[0]! });
  await page.setViewportSize({ width: 1280, height: 820 });
}

/** Code wie eine Authenticator-App. Jeder gilt einmal: ist der letzte verbraucht, auf den nächsten warten. */
async function appCode(secret: string): Promise<string> {
  const key = Buffer.from([...secret.replace(/\s/g, "")].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join("").match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  for (;;) {
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
    const mac = createHmac("sha1", key).update(counter).digest();
    const code = String((mac.readUInt32BE(mac.at(-1)! & 15) & 0x7fffffff) % 1_000_000).padStart(6, "0");
    if (code !== lastCode) { lastCode = code; return code; }
    await new Promise((r) => setTimeout(r, 1000));
  }
}

const api = async (path: string, body?: unknown, token = TOKEN) => {
  const r = await fetch(serverURL + path, { method: body === undefined ? "GET" : "POST", headers: token ? { Authorization: "Bearer " + token } : {}, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: r.status, json: await r.json().catch(() => undefined) as Record<string, unknown> | undefined };
};

async function openSync(page: Page) {
  const nav = page.getByRole("navigation", { name: "Settings pages" });
  if (!await nav.isVisible()) await page.getByRole("navigation", { name: "Workspace" }).getByRole("button", { name: "Settings", exact: true }).click();
  await nav.getByRole("button", { name: "Sync & server", exact: true }).click();
  await expect(page.getByTestId("settings-page")).toHaveAttribute("data-page", "sync");
}

async function fresh(playwright: unknown, browserName: string, baseURL: string | undefined, run: (page: Page) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), "based-company-start-"));
  const context = await (playwright as Record<string, BrowserType>)[browserName]!.launchPersistentContext(dir, { baseURL: baseURL!, viewport: { width: 1280, height: 820 } });
  await context.addInitScript(() => { (globalThis as { __basedWelcome?: boolean }).__basedWelcome = true; });
  const page = context.pages()[0] ?? await context.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Open an existing workspace" }).click();
    await page.getByLabel("Server address or pairing link").fill(serverURL);
    await expect(page.getByLabel("Email")).toBeVisible();
    await run(page);
  } finally {
    await context.close();
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* /tmp */ }
  }
}

test("Besitzer: zweiten Faktor einschalten und Firmen-Login einrichten", async ({ page, browserName }) => {
  test.setTimeout(240_000);
  expect((await api("/account/v1/setup", { login: LOGIN, password: PASSWORD })).status).toBe(201);
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await openSync(page);
  await page.getByLabel("Server URL").fill(serverURL);
  await page.getByLabel("Email").fill(LOGIN);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });

  const manage = page.locator(".settings-row", { hasText: "Based account" }).getByRole("button", { name: "Manage" });
  await manage.click();
  await shots(page, "menu", browserName, ["light"]);
  await page.getByRole("menuitem", { name: /Turn on two-step sign-in/ }).click();
  const ask = page.getByTestId("security-dialog");
  await ask.getByLabel("Password").fill("wrong password!");
  await ask.getByRole("button", { name: /Continue/ }).click();
  await expect(ask.getByRole("alert")).toHaveText("Wrong password");
  await ask.getByLabel("Password").fill(PASSWORD);
  await ask.getByRole("button", { name: /Continue/ }).click();
  const scan = page.getByTestId("security-scan");
  await expect(scan.getByAltText("Setup code for your authenticator app")).toBeVisible();
  ownerSecret = await page.getByTestId("security-secret").innerText();
  // Auch im kleinen Fenster stehen QR und Code-Feld zusammen da, ohne zu rollen.
  await page.setViewportSize({ width: 900, height: 600 });
  await expect(scan.getByAltText("Setup code for your authenticator app")).toBeInViewport({ ratio: 1 });
  await expect(scan.getByLabel("Code", { exact: true })).toBeInViewport({ ratio: 1 });
  await shots(page, "scan", browserName);
  await scan.getByLabel("Code", { exact: true }).fill("000000");
  await scan.getByRole("button", { name: /Turn on/ }).click();
  await expect(scan.getByRole("alert")).toContainText("This code is wrong");
  await scan.getByLabel("Code", { exact: true }).fill(await appCode(ownerSecret));
  await scan.getByRole("button", { name: /Turn on/ }).click();
  await expect(page.getByTestId("account-codes-list")).toBeVisible();
  await shots(page, "codes", browserName, ["light"]);
  await page.getByRole("button", { name: "I saved them" }).click();
  await expect(page.getByText("two-step sign-in on")).toBeVisible();

  // Firmen-Login: der Server fragt nach dem Code, sobald das Passwort stimmt.
  await page.getByTestId("company-login").getByRole("button", { name: "Set up…" }).click();
  const setup = page.getByTestId("company-dialog");
  await expect(page.getByTestId("company-redirect")).toHaveText(serverURL + "/company/callback");
  await setup.getByLabel("Issuer address").fill(idp.issuer + "/wrong");
  await setup.getByLabel("Client ID").fill(idp.clientID);
  await setup.getByLabel("Client secret").fill(idp.clientSecret);
  await setup.getByLabel("Name on the button").fill("Firma");
  await setup.getByLabel("Company email domains").fill("firma.example");
  await setup.getByText("People with these addresses can join on their own").click();
  await shots(page, "company", browserName);
  await setup.getByLabel("Your Based password").fill(PASSWORD);
  await setup.getByRole("button", { name: /Save/ }).click();
  await setup.getByLabel("Code from your authenticator app").fill(await appCode(ownerSecret));
  await setup.getByRole("button", { name: /Save/ }).click();
  await expect(setup.getByRole("alert")).toContainText("There is no company login at this address");
  await setup.getByLabel("Issuer address").fill(idp.issuer);
  await setup.getByLabel("Code from your authenticator app").fill(await appCode(ownerSecret));
  await setup.getByRole("button", { name: /Save/ }).click();
  await expect(page.getByText("Firma · people with @firma.example join as members · sign in again after 30 days")).toBeVisible();
  await page.getByTestId("company-login").evaluate((el) => el.scrollIntoView({ block: "center" }));
  await shots(page, "settings", browserName);
  expect(await page.content()).not.toContain(idp.clientSecret);

  // Das eigene Konto verbinden: das Fenster schließt sich, Based geht von selbst weiter.
  await manage.click();
  await page.getByRole("menuitem", { name: /Connect Firma/ }).click();
  await ask.getByLabel("Password").fill(PASSWORD);
  await ask.getByRole("button", { name: /Continue/ }).click();
  await ask.getByLabel("Code from your authenticator app").fill(await appCode(ownerSecret));
  const opened = page.waitForEvent("popup");
  await ask.getByRole("button", { name: /Continue/ }).click();
  const popup = await opened;
  await popup.waitForURL(idp.issuer + "/**");
  await expect(page.getByTestId("company-waiting")).toBeVisible();
  await popup.getByRole("link", { name: "Sign in as Chef Test" }).click();
  await expect(ask).toHaveCount(0);
  await manage.click();
  await expect(page.getByRole("menuitem", { name: /Disconnect Firma/ })).toContainText("chef@firma.example");
});

test("Frisches Gerät: Besitzer braucht den Code", async ({ playwright, browserName, baseURL }) => {
  test.setTimeout(180_000);
  await fresh(playwright, browserName, baseURL, async (page) => {
    const code = page.getByLabel("Code from your authenticator app");
    const askCode = async () => {
      await page.getByLabel("Email").fill(LOGIN);
      await page.getByLabel("Password").fill(PASSWORD);
      await expect(page.getByRole("button", { name: "Sign in with Firma" })).toBeVisible();
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await expect(code).toBeFocused();
      await expect(page.getByRole("alert")).toHaveCount(0);
    };
    // Der Startbildschirm liest das Erscheinungsbild beim Laden: für die dunklen Bilder neu öffnen.
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto("/");
    await page.getByRole("button", { name: "Open an existing workspace" }).click();
    await page.getByLabel("Server address or pairing link").fill(serverURL);
    await askCode();
    await shots(page, "start-code", browserName, ["dark"]);
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/");
    await page.getByRole("button", { name: "Open an existing workspace" }).click();
    await page.getByLabel("Server address or pairing link").fill(serverURL);
    await askCode();
    await shots(page, "start-code", browserName, ["light"]);
    await code.fill("000000");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("This code is wrong");
    await code.fill(await appCode(ownerSecret));
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30_000 });
  });
});

test("Frisches Gerät: Kollegin tritt über die Firma bei und sieht nur Freigegebenes", async ({ playwright, browserName, baseURL }) => {
  test.setTimeout(180_000);
  await fresh(playwright, browserName, baseURL, async (page) => {
    // Abbrechen lässt das Formular stehen.
    const first = page.waitForEvent("popup");
    await page.getByRole("button", { name: "Sign in with Firma" }).click();
    await (await first).close();
    await expect(page.getByTestId("company-waiting")).toBeVisible();
    await shots(page, "waiting", browserName, ["light"]);
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(page.getByLabel("Email")).toBeVisible();

    const opened = page.waitForEvent("popup");
    await page.getByRole("button", { name: "Sign in with Firma" }).click();
    const popup = await opened;
    await popup.waitForURL(idp.issuer + "/**");
    await popup.getByRole("link", { name: "Sign in as Lena Test" }).click();
    await expect(page.getByRole("heading", { name: "Nothing is shared with you yet" })).toBeVisible({ timeout: 30_000 });
    await expect(page.locator("#root").getByText("You are signed in as lena@firma.example.")).toBeVisible();
    const menu = page.getByTestId("member-account").getByRole("button");
    await menu.click();
    // Ohne eigenes Passwort gibt es hier nichts zu ändern außer abmelden.
    await expect(page.getByRole("menuitem")).toHaveCount(1);
    await shots(page, "member", browserName, ["light"]);
    await page.keyboard.press("Escape");
    await page.emulateMedia({ colorScheme: "dark" });
    await page.reload();
    await menu.click();
    await shots(page, "member", browserName, ["dark"]);
    await page.keyboard.press("Escape");
    await page.emulateMedia({ colorScheme: "light" });

    const lena = ((await api("/members/v1")).json!.members as { login: string; shareUser: string; companyOnly: boolean }[]).find((m) => m.login === "lena@firma.example")!;
    expect(lena.companyOnly).toBe(true);
    const WIKI = "aaaaaaaa-1111-4111-8111-111111111111";
    const block = (id: string, type: string, parent: string, sk: string, text: string) => ({ kind: "block", data: { id, type, parent, sk, text, createdAt: 0, updatedAt: 0, stamp: { millis: Date.now(), counter: 0, node: "owner" } } });
    expect((await fetch(`${serverURL}/sync/v2/push`, { method: "POST", headers: { Authorization: "Bearer " + TOKEN, "Content-Type": "application/json", "X-Based-Protocol": "3" }, body: JSON.stringify({ deletions: [], records: [block(WIKI, "page", "w", "m0", "Team Wiki"), block("aaaaaaaa-1111-4111-8111-111111111113", "text", `b:${WIKI}`, "a0", "Welcome to the team")] }) })).status).toBe(200);
    expect((await api("/share/v1/grants", { userID: lena.shareUser, pageID: WIKI, role: "edit" })).status).toBeLessThan(300);
    await page.getByRole("button", { name: "Reload" }).click();
    await expect(page.getByText("Welcome to the team")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("member-account")).toContainText("lena@firma.example");
    await expect(page.getByTestId("sync-status")).toContainText("Shared with you");
    const fits = await page.getByTestId("member-account").getByRole("button").evaluate((el) => [el, ...el.querySelectorAll("*")].every((n) => n.scrollWidth <= n.clientWidth + 1 || getComputedStyle(n).overflow === "visible"));
    expect(fits, "the address is not cut off").toBe(true);
    await shots(page, "member-page", browserName);
    await page.getByTestId("member-account").getByRole("button").click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByRole("button", { name: "Open an existing workspace" })).toBeVisible({ timeout: 30_000 });
  });
});

test("Seite des Servers mit dem Code zum Abtippen (Mac- und iPhone-App)", async ({ page, browserName }) => {
  const start = (await api("/company/v1/start", {}, "")).json as { url: string; ticket: string };
  await page.goto(start.url);
  await page.getByRole("link", { name: "Sign in as Lena Test" }).click();
  await expect(page.getByRole("heading", { name: "Enter this code in Based" })).toBeVisible();
  await shots(page, "browser-code", browserName);
  const code = await page.locator(".code").innerText();
  expect((await api("/company/v1/finish", { ticket: start.ticket, code }, "")).status).toBe(201);
});
