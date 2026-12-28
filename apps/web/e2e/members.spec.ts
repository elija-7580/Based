// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test, type BrowserType, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Mitglieder (24.12.2026) gegen einen echten TS-Server: in Settings → Sync & server einladen, Code sehen, Rolle
// ändern, entfernen. Danach frische Geräte: ein Mitglied löst seinen Code auf dem Startbildschirm ein und sieht nur
// Freigegebenes; ein Admin meldet sich an und verwaltet selbst.

const webPort = Number(process.env.BASED_E2E_PORT ?? 4173);
const TOKEN = "e2e-members-token-0123456789abcdef";
const LOGIN = "owner@example.org";
const PASSWORD = "correct horse battery";
const serverDir = fileURLToPath(new URL("../../server", import.meta.url));
const screens = fileURLToPath(new URL("../test-results/screens", import.meta.url));
let server: ChildProcess;
let dataDir: string;
let serverURL: string;

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browserName }) => {
  const port = 20_000 + webPort + 1500 + (browserName === "webkit" ? 100 : 0);
  serverURL = `http://127.0.0.1:${port}`;
  dataDir = mkdtempSync(join(tmpdir(), "based-e2e-members-"));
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
        await page.screenshot({ path: join(screens, `members-${name}-${theme}-${width}.png`) });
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


const api = async (path: string, body?: unknown, token = TOKEN, method?: string) => {
  const r = await fetch(serverURL + path, { method: method ?? (body === undefined ? "GET" : "POST"), headers: { Authorization: "Bearer " + token, ...(body === undefined ? {} : { "Content-Type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: r.status, json: await r.json().catch(() => undefined) as Record<string, unknown> | undefined };
};
const MEMBER = "mia@example.org";
const ADMIN = "noah@example.org";
const MEMBER_PASSWORD = "mias long password";
const ADMIN_PASSWORD = "noahs long password";
let memberCode = "";

async function connect(page: Page) {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await openSync(page);
  await page.getByLabel("Server URL").fill(serverURL);
  await page.getByLabel("Token").fill(TOKEN);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
}

test("Einstellungen: einladen, Code weitergeben, Rolle ändern, zurücksetzen, entfernen", async ({ page, browserName }) => {
  test.setTimeout(180_000);
  expect((await api("/account/v1/setup", { login: LOGIN, password: PASSWORD })).status).toBe(201);
  await connect(page);

  // Leer: der Besitzer steht da, sonst niemand.
  const list = page.getByTestId("members-list");
  await expect(list).toContainText(LOGIN);
  await expect(page.getByTestId("members-empty")).toBeVisible();
  await page.getByTestId("members-list").evaluate((el) => el.scrollIntoView({ block: "center" }));
  await shots(page, "empty", browserName);

  // Einladen: ungültige Adresse bleibt im Formular; die Rolle kommt aus einem Menü.
  await page.getByTestId("members-invite").getByRole("button").click();
  const dialog = page.getByTestId("members-dialog");
  await dialog.getByLabel("Email").fill("not an address");
  await dialog.getByRole("button", { name: /Create invitation/ }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Enter a valid email address");
  await dialog.getByLabel("Email").fill(MEMBER);
  await dialog.getByLabel("Name").fill("Mia");
  await expect(page.getByTestId("members-role")).toContainText("Member");
  await shots(page, "invite", browserName);
  await dialog.getByRole("button", { name: /Create invitation/ }).click();

  // Der Code steht einmal da, mit Adresse des Servers, und der Dialog schließt nur über „Done“.
  const code = page.getByTestId("members-code-text");
  await expect(code).toContainText("Server: " + serverURL);
  memberCode = /Code: (bdi_[\w-]+)/.exec(await code.innerText())?.[1] ?? "";
  expect(memberCode).not.toBe("");
  await page.keyboard.press("Escape");
  await expect(code).toBeVisible();
  await shots(page, "code", browserName);
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(list).toContainText("Invited as member · code expires in 6 days");

  // Dieselbe Adresse ein zweites Mal ersetzt den Code nicht still durch ein Konto: ein Admin kommt dazu und tritt bei.
  const invited = await api("/members/v1/invites", { login: ADMIN, role: "member", name: "Noah" });
  expect(invited.status).toBe(201);
  expect((await api("/members/v1/join", { code: invited.json!.code, password: ADMIN_PASSWORD })).status).toBe(201);
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await openSync(page);
  await expect(list).toContainText(`${ADMIN} · Member · nothing shared yet · signed in on 1 device`);
  await page.getByTestId("members-list").evaluate((el) => el.scrollIntoView({ block: "center" }));
  await shots(page, "list", browserName);

  // Rolle ändern: mit Rückfrage, danach ist die Person überall abgemeldet.
  await list.getByRole("button", { name: "Manage" }).click();
  await expect(page.getByRole("menuitem", { name: /Make admin/ })).toBeVisible();
  await shots(page, "menu", browserName, ["light"]);
  await page.getByRole("menuitem", { name: /Make admin/ }).click();
  await expect(page.getByTestId("end-member")).toContainText("Make Noah an admin?");
  await expect(page.getByTestId("given-none")).toHaveText("Noah gave no one else access.");
  await shots(page, "confirm", browserName, ["light"]);
  await page.getByTestId("end-member").getByRole("button", { name: "Make admin" }).click();
  await expect(list).toContainText(`${ADMIN} · Admin · not signed in`);

  // Passwort zurücksetzen gibt einen neuen Code; zurückziehen entfernt ihn.
  await list.getByRole("button", { name: "Manage" }).click();
  await page.getByRole("menuitem", { name: /Reset password/ }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Create code" }).click();
  await expect(page.getByTestId("members-code-text")).toContainText("Reset your Based password.");
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(list).toContainText("Password reset · code expires in 6 days");
  await page.getByRole("button", { name: "Withdraw the code for " + ADMIN }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Withdraw" }).click();
  await expect(list).not.toContainText("Password reset");
});

test("Frisches Gerät: Mitglied löst den Code ein und sieht nur Freigegebenes", async ({ playwright, browserName, baseURL }) => {
  test.setTimeout(180_000);
  const dir = mkdtempSync(join(tmpdir(), "based-members-start-"));
  const context = await (playwright as unknown as Record<string, BrowserType>)[browserName]!.launchPersistentContext(dir, { baseURL: baseURL!, viewport: { width: 1280, height: 820 } });
  await context.addInitScript(() => { (globalThis as { __basedWelcome?: boolean }).__basedWelcome = true; });
  const page = context.pages()[0] ?? await context.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Open an existing workspace" }).click();
    await page.getByLabel("Server address or pairing link").fill(serverURL);
    await expect(page.getByLabel("Email")).toBeVisible();
    await page.getByRole("button", { name: "Have a code?" }).click();
    await page.getByLabel("Invite or reset code").fill(memberCode);
    await page.getByLabel("New password").fill("short");
    await shots(page, "start-code", browserName, ["light"]);
    // Im kleinsten Fenster ist die Hauptaktion erreichbar (die Spalte rollt).
    await page.setViewportSize({ width: 900, height: 600 });
    await page.getByRole("button", { name: "Set password and sign in" }).scrollIntoViewIfNeeded();
    await expect(page.getByRole("button", { name: "Set password and sign in" })).toBeInViewport({ ratio: 0.95 });
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.getByRole("button", { name: "Set password and sign in" }).click();
    await expect(page.getByRole("alert")).toHaveText("Use at least 12 characters.");
    await page.getByLabel("New password").fill(MEMBER_PASSWORD);
    await page.getByRole("button", { name: "Set password and sign in" }).click();
    // Noch ist nichts freigegeben: das Mitglied ist angemeldet und liest, was zu tun ist. Kein Arbeitsbereich des Besitzers.
    await expect(page.getByRole("heading", { name: "Nothing is shared with you yet" })).toBeVisible({ timeout: 30_000 });
    await expect(page.locator("#root").getByText(`You are signed in as ${MEMBER}.`)).toBeVisible();
    await shots(page, "member-empty", browserName);
    // Der Code gilt einmal, das Mitglied ist am Server angemeldet.
    expect((await api("/members/v1/join", { code: memberCode, password: MEMBER_PASSWORD })).status).toBe(401);
    const listed = (await api("/members/v1")).json!.members as { login: string; signedIn: number; shareUser?: string }[];
    const mia = listed.find((m) => m.login === MEMBER)!;
    expect(mia.signedIn).toBe(1);
    expect(await page.content()).not.toContain(MEMBER_PASSWORD);

    // Der Besitzer gibt eine Seite frei: nach „Reload“ steht genau sie da, die andere nicht.
    const WIKI = "aaaaaaaa-1111-4111-8111-111111111111", DIARY = "aaaaaaaa-1111-4111-8111-111111111112";
    const stamp = { millis: Date.now(), counter: 0, node: "owner" };
    const block = (id: string, type: string, parent: string, sk: string, text: string) => ({ kind: "block", data: { id, type, parent, sk, text, createdAt: 0, updatedAt: 0, stamp } });
    const pushed = await fetch(`${serverURL}/sync/v2/push`, { method: "POST", headers: { Authorization: "Bearer " + TOKEN, "Content-Type": "application/json", "X-Based-Protocol": "3" }, body: JSON.stringify({ deletions: [], records: [
      block(WIKI, "page", "w", "m0", "Team Wiki"),
      block("aaaaaaaa-1111-4111-8111-111111111113", "text", `b:${WIKI}`, "a0", "Welcome to the team"),
      block(DIARY, "page", "w", "m1", "Private Diary"),
      block("aaaaaaaa-1111-4111-8111-111111111114", "text", `b:${DIARY}`, "a0", "secret thoughts"),
    ] }) });
    expect(pushed.status).toBe(200);
    expect((await api("/share/v1/grants", { userID: mia.shareUser, pageID: WIKI, role: "edit" })).status).toBeLessThan(300);
    await page.getByRole("button", { name: "Reload" }).click();
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30_000 });
    await expect(page.getByText("Welcome to the team")).toBeVisible({ timeout: 20_000 });
    expect(await page.content()).not.toContain("Private Diary");
    await shots(page, "member-page", browserName, ["light"]);
  } finally {
    await context.close();
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* /tmp */ }
  }
});

test("Frisches Gerät: Admin meldet sich an und verwaltet Mitglieder, aber nicht das Konto des Besitzers", async ({ playwright, browserName, baseURL }) => {
  test.setTimeout(180_000);
  // Die Rolle wurde im ersten Test geändert: das alte Passwort gilt weiter, die Anmeldung gibt ein Admin-Gerät.
  const dir = mkdtempSync(join(tmpdir(), "based-members-admin-"));
  const context = await (playwright as unknown as Record<string, BrowserType>)[browserName]!.launchPersistentContext(dir, { baseURL: baseURL!, viewport: { width: 1280, height: 820 } });
  await context.addInitScript(() => { (globalThis as { __basedWelcome?: boolean }).__basedWelcome = true; });
  const page = context.pages()[0] ?? await context.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Open an existing workspace" }).click();
    await page.getByLabel("Server address or pairing link").fill(serverURL);
    await page.getByLabel("Email").fill(ADMIN);
    await page.getByLabel("Password").fill(ADMIN_PASSWORD);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30_000 });
    await openSync(page);
    await expect(page.getByText(`${ADMIN} · Admin · signed in on this device`)).toBeVisible({ timeout: 20_000 });
    // Kein Schalter für das Server-Token, keine Wiederherstellungs-Codes: beides gehört dem Besitzer.
    await expect(page.getByText("Server token from other devices")).toHaveCount(0);
    const list = page.getByTestId("members-list");
    await expect(list).toContainText(`${ADMIN} · Admin · you · signed in on 1 device`);
    await expect(list).toContainText(`${MEMBER} · Member · 1 page shared · signed in on 1 device`);
    // Die eigene Zeile hat kein Menü, die des Mitglieds schon.
    await expect(list.getByRole("button", { name: "Manage" })).toHaveCount(1);
    await page.getByTestId("members-list").evaluate((el) => el.scrollIntoView({ block: "center" }));
    await shots(page, "admin", browserName);

    // Admins verwaltet nur der Besitzer: weder im Menü noch beim Einladen angeboten.
    await list.getByRole("button", { name: "Manage" }).click();
    await expect(page.getByRole("menuitem", { name: /Reset password/ })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: /Make admin/ })).toHaveCount(0);
    await page.keyboard.press("Escape");

    // Ein Konto, dessen Code vom Admin kam, trägt dessen Adresse; der Besitzer sieht es beim Entfernen des Admins.
    const adminToken = (await api("/account/v1/login", { login: ADMIN, password: ADMIN_PASSWORD })).json!.token as string;
    const invited = await (await fetch(serverURL + "/members/v1/invites", { method: "POST", headers: { Authorization: `Bearer ${adminToken}` }, body: JSON.stringify({ login: "lea@example.org", role: "member", name: "Lea" }) })).json() as { code: string };
    expect((await api("/members/v1/join", { code: invited.code, password: ADMIN_PASSWORD })).status).toBe(201);

    // Er gibt Lea auch eine Seite frei.
    const lea = ((await api("/members/v1")).json!.members as { login: string; shareUser: string }[]).find((m) => m.login === "lea@example.org")!;
    expect((await api("/share/v1/grants", { userID: lea.shareUser, pageID: "aaaaaaaa-1111-4111-8111-111111111111", role: "edit" }, adminToken)).status).toBeLessThan(300);

    // Entfernen: mit Rückfrage; danach ist das Mitglied weg und sein Zugang beendet.
    await list.getByRole("button", { name: "Manage" }).click();
    await page.getByRole("menuitem", { name: /Remove/ }).click();
    await expect(page.getByTestId("end-member")).toContainText("Remove Mia?");
    await page.getByTestId("end-member").getByRole("button", { name: "Remove" }).click();
    await expect(list).not.toContainText(MEMBER);
    expect(((await api("/members/v1")).json!.members as { codeBy?: string }[]).map((m) => m.codeBy ?? "").sort()).toEqual(["", ADMIN]);
  } finally {
    await context.close();
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* /tmp */ }
  }
});

test("Admin entfernen: Based zeigt, was er anderen gegeben hat, und beendet, was man auswählt", async ({ page, browserName }) => {
  test.setTimeout(120_000);
  // Ein zweites Konto über denselben Admin bleibt stehen, wenn niemand es ankreuzt.
  const adminToken = (await api("/account/v1/login", { login: ADMIN, password: ADMIN_PASSWORD })).json!.token as string;
  const invited = (await api("/members/v1/invites", { login: "kim@example.org", role: "member", name: "Kim" }, adminToken)).json as { code: string };
  expect((await api("/members/v1/join", { code: invited.code, password: ADMIN_PASSWORD })).status).toBe(201);
  await connect(page);
  const list = page.getByTestId("members-list");
  await expect(list).toContainText("lea@example.org · Member · 1 page shared · signed in on 1 device · code from " + ADMIN);
  await list.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await shots(page, "code-from", browserName);
  // Noah steht vor den anderen; sein Menü ist das erste.
  await list.getByRole("button", { name: "Manage" }).first().click();
  await page.getByRole("menuitem", { name: /Remove/ }).click();
  const confirm = page.getByTestId("end-member");
  await expect(confirm).toContainText("Remove Noah?");
  await expect(page.getByTestId("given-access")).toContainText("lea@example.org · Team Wiki · can edit");
  const lea = confirm.getByRole("checkbox", { name: /Also remove Lea/ }), kim = confirm.getByRole("checkbox", { name: /Also remove Kim/ }), access = confirm.getByRole("checkbox", { name: /End the page access/ });
  // Beenden ist ein Angebot: nichts ist vorgewählt.
  for (const box of [lea, kim, access]) await expect(box).not.toBeChecked();
  await lea.check();
  await shots(page, "remove-admin", browserName);
  await confirm.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(confirm).toHaveCount(0);
  await expect(list).not.toContainText("Noah");
  await expect(list).not.toContainText("lea@example.org");
  await expect(list).toContainText("kim@example.org");
});

test("Mitglied löscht das eigene Konto in seinem Menü und steht wieder am Anfang", async ({ playwright, browserName, baseURL }) => {
  test.setTimeout(120_000);
  const login = "ida@example.org";
  const { code } = (await api("/members/v1/invites", { login, role: "member", name: "Ida" })).json as { code: string };
  expect((await api("/members/v1/join", { code, password: MEMBER_PASSWORD })).status).toBe(201);
  const dir = mkdtempSync(join(tmpdir(), "based-members-delete-"));
  const context = await (playwright as unknown as Record<string, BrowserType>)[browserName]!.launchPersistentContext(dir, { baseURL: baseURL!, viewport: { width: 1280, height: 820 } });
  await context.addInitScript(() => { (globalThis as { __basedWelcome?: boolean }).__basedWelcome = true; });
  const page = context.pages()[0] ?? await context.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Open an existing workspace" }).click();
    await page.getByLabel("Server address or pairing link").fill(serverURL);
    await page.getByLabel("Email").fill(login);
    await page.getByLabel("Password").fill(MEMBER_PASSWORD);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Nothing is shared with you yet" })).toBeVisible({ timeout: 30_000 });
    await page.getByTestId("member-account").getByRole("button", { name: login }).click();
    await page.getByRole("menuitem", { name: "Delete account…" }).click();
    const dialog = page.getByTestId("delete-account");
    await expect(dialog).toContainText("You lose access to the pages shared with you.");
    await shots(page, "member-delete", browserName, ["light"]);
    await dialog.getByLabel("Password").fill(MEMBER_PASSWORD);
    await dialog.getByRole("button", { name: /^Delete account/ }).click();
    await expect(page.getByTestId("workspace-start")).toBeVisible({ timeout: 30_000 });
    expect(((await api("/members/v1")).json!.members as { login: string }[]).some((m) => m.login === login)).toBe(false);
  } finally {
    await context.close();
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* /tmp */ }
  }
});
