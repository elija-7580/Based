// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Abnahme „Gast“ (22.12.2026) gegen einen echten TS-Server, wie ein Besitzer und ein Gast in zwei Browsern:
//  · Der Gast sieht nur das Geteilte: keine Bereiche, kein „Create“, keine Kürzel und ⌘K-Treffer in fremde Bereiche,
//    kein Pfad „Private /“; dafür wessen Seite, welche Rolle und ein Weg hinaus (shell/guestScope.ts).
//  · Ein Teilen-Link in einem schon offenen Tab tut etwas: eigener Workspace → die Seite; sonst Gast-Modus mit Weg zurück.
//  · Ein abgewiesenes Gerät erfährt es dort, wo es ist: ein Satz, eine Aktion („Sign in again…“).
//  · Ein Link mit Bearbeitungsrecht von Anfang bis Ende (teilen, tippen, Rolle senken, widerrufen) und ein Kommentar
//    über eine echte Mausauswahl.

const webPort = Number(process.env.BASED_E2E_PORT ?? 4173);
const TOKEN = "e2e-gast-abnahme-token-0123456789abcdef";
const LOGIN = "owner@example.org";
const PASSWORD = "correct horse battery";
const serverDir = fileURLToPath(new URL("../../server", import.meta.url));
const owner = { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json", "X-Based-Protocol": "3" };
const PAGE = "aaaaaaaa-1111-4111-8111-111111111111";
const SUB = "aaaaaaaa-1111-4111-8111-222222222222";
const PRIVATE = "cccccccc-3333-4333-8333-333333333333";
/** Nur für den Ablauf „von Anfang bis Ende“: noch nie geteilt, damit das Panel bei „Only people invited“ beginnt. */
const CONTRACT = "dddddddd-4444-4444-8444-444444444444";
let server: ChildProcess;
let dataDir: string;
let serverURL: string;

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browserName }) => {
  const port = 20_000 + webPort + 2600 + (browserName === "webkit" ? 100 : 0);
  serverURL = `http://127.0.0.1:${port}`;
  dataDir = mkdtempSync(join(tmpdir(), "based-e2e-gast-"));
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
    block("bbbbbbbb-2222-4222-8222-222222222221", "text", `b:${PAGE}`, "a0", "First paragraph of the offer. The total is 12,000 EUR."),
    block(SUB, "page", `b:${PAGE}`, "a1", "Appendix A"),
    block("bbbbbbbb-2222-4222-8222-222222222223", "text", `b:${SUB}`, "a0", "Scope of work"),
    block(PRIVATE, "page", "w", "a1", "Private diary"),
    block("bbbbbbbb-2222-4222-8222-222222222224", "text", `b:${PRIVATE}`, "a0", "secret thoughts"),
    block(CONTRACT, "page", "w", "a2", "Contract draft"),
    block("bbbbbbbb-2222-4222-8222-222222222225", "text", `b:${CONTRACT}`, "a0", "First clause of the contract."),
  ] }) });
  if (!r.ok) throw new Error(`push ${r.status}`);
});

test.afterAll(async () => {
  if (server?.pid && server.exitCode === null) await new Promise<void>((r) => { server.once("exit", () => r()); try { process.kill(-server.pid!, "SIGTERM"); } catch { server.kill(); } setTimeout(r, 5000); });
  try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* /tmp */ }
});

const ready = (page: Page) => expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
const synced = (page: Page) => expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 25_000 });
const shareHash = (secret: string) => "#/share/" + encodeURIComponent(`${serverURL}/s/${secret}`);

async function newLink(role: "view" | "comment" | "edit"): Promise<{ id: string; secret: string }> {
  const res = await fetch(`${serverURL}/share/v1/links`, { method: "POST", headers: owner, body: JSON.stringify({ pageID: PAGE, kind: "access", role }) });
  if (!res.ok) throw new Error(`link ${res.status}`);
  return (await res.json()) as { id: string; secret: string };
}

/** Dieser Tab gehört dem Besitzer: mit dem Server verbunden, bevor die App startet. */
async function asOwner(target: Page | BrowserContext, token = TOKEN) {
  await target.addInitScript(([url, t]) => { if (!localStorage.getItem("based.sync")) localStorage.setItem("based.sync", JSON.stringify({ url, token: t })); }, [serverURL, token] as const);
}

/** Tastenkürzel gelten nur außerhalb von Eingabefeldern: Fokus aus dem Editor nehmen. */
const blur = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());

/** Was „Copy …“ in die Zwischenablage legt, ohne Browser-Rechte (in beiden Browsern gleich). */
async function captureCopies(target: Page | BrowserContext) {
  await target.addInitScript(() => {
    const w = globalThis as { __copied?: string[] };
    w.__copied = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { w.__copied!.push(t); }, readText: async () => w.__copied!.at(-1) ?? "" } });
  });
}
const lastCopy = (page: Page) => page.evaluate(() => (globalThis as { __copied?: string[] }).__copied?.at(-1) ?? "");

test("Gast sieht nur das Geteilte: keine Bereiche, kein Create, keine Kürzel hinaus; wessen Seite, welche Rolle, Weg hinaus", async ({ page, browser, baseURL }) => {
  test.setTimeout(120_000);
  // Der Besitzer gibt seinem Workspace einen Namen – den liest der Gast im Kopf seiner Leiste.
  await asOwner(page);
  await page.goto(`/#page-${PAGE}`);
  await ready(page);
  await synced(page);
  await page.evaluate(() => (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<unknown> } } }).__based.client.command({ op: "renameWorkspace", name: "Northwind Studio" }));
  const link = await newLink("edit");
  await expect.poll(async () => ((await (await fetch(`${serverURL}/share/v1/me`, { headers: { Authorization: `Bearer ${link.secret}` } })).json()) as { workspace?: string }).workspace, { timeout: 20_000 }).toBe("Northwind Studio");

  const context = await browser.newContext({ baseURL: baseURL!, viewport: { width: 1280, height: 820 } });
  const guest = await context.newPage();
  try {
    await guest.goto("/" + shareHash(link.secret));
    await expect(guest).toHaveURL(/\?guest=[0-9a-f]{16}/);
    await ready(guest);
    await expect(guest.getByTestId("page-content")).toContainText("First paragraph of the offer", { timeout: 20_000 });

    // Leiste: Name des Workspace, das Geteilte, der Weg hinaus – sonst nichts vom Besitzer.
    const nav = guest.getByRole("navigation", { name: "Workspace" });
    await expect(guest.getByTestId("guest-workspace")).toHaveText("Northwind Studio");
    await expect(nav.getByText("Shared with you")).toBeVisible();
    await expect(nav.getByRole("treeitem", { name: "Offer for Acme" })).toBeVisible();
    await expect(nav.getByRole("treeitem", { name: "Private diary" })).toHaveCount(0);
    for (const name of ["Create", "Settings", "Home", "Chat", "Projects", "Tasks", "Meetings", "People", "Drive", "Graph", "Mail", "Inbox"]) {
      await expect(nav.getByRole("button", { name, exact: true }), `kein „${name}“ in der Gast-Leiste`).toHaveCount(0);
      await expect(nav.getByRole("link", { name, exact: true })).toHaveCount(0);
    }
    await expect(guest.getByTestId("guest-leave")).toBeVisible();
    await expect(guest.getByTestId("sync-status")).toContainText("Shared link");

    // Kopf: wessen Seite und welche Rolle; kein Pfad in einen Bereich des Besitzers.
    await expect(guest.getByTestId("guest-notice")).toHaveText("Shared by Northwind Studio · Can edit");
    await expect(guest.locator(".page-topbar")).not.toContainText("Private");

    // In der schmalen Kopfzeile (900 × 600) bleibt stehen, was der Gast darf; wessen Seite es ist, steht in der Leiste.
    await guest.setViewportSize({ width: 900, height: 600 });
    await expect(guest.getByTestId("guest-notice")).toBeVisible();
    await expect(guest.getByTestId("guest-notice").getByText("Can edit")).toBeVisible();
    await expect(guest.getByTestId("guest-notice").locator(".guest-from")).toBeHidden();
    await expect(guest.getByTestId("guest-workspace")).toBeVisible();
    await guest.setViewportSize({ width: 1280, height: 820 });
    await expect(guest.getByTestId("guest-notice").locator(".guest-from")).toBeVisible();

    // Leiste eingeklappt (ein Gast hat keine Icon-Leiste): „Show sidebar“ steht vor den Pfeilen, nicht auf ihnen.
    await guest.getByTestId("sidebar-hide").click();
    const show = await guest.getByTestId("sidebar-show").boundingBox();
    const back = await guest.locator('.topbar button[aria-label="Back"]').boundingBox();
    expect(show!.x + show!.width).toBeLessThanOrEqual(back!.x);
    expect(Math.abs((show!.y + show!.height / 2) - (back!.y + back!.height / 2))).toBeLessThanOrEqual(2);
    // … und ein Klick stellt die Leiste wieder hin.
    await guest.getByTestId("sidebar-show").click();
    await expect(guest.getByTestId("sidebar-show")).toHaveCount(0);
    await expect(nav.getByRole("treeitem", { name: "Offer for Acme" })).toBeVisible();

    // Kürzel in fremde Bereiche tun nichts: G-Kürzel, „C“ (Create), neue Seite, Einstellungen.
    await blur(guest);
    for (const keys of [["g", "t"], ["g", "h"], ["g", "m"], ["g", ","], ["c"], ["ControlOrMeta+n"], ["ControlOrMeta+,"]]) {
      for (const key of keys) await guest.keyboard.press(key);
      await expect(guest, `Kürzel ${keys.join(" ")}`).toHaveURL(new RegExp(`#page-${PAGE}`));
      await expect(guest.getByRole("dialog")).toHaveCount(0);
    }
    // Nichts ist entstanden: im Baum stehen weiter nur der Abschnitt und die geteilte Seite.
    await expect(nav.getByRole("treeitem")).toHaveText(["Shared with you", "Offer for Acme"]);
    // … und eine Adresse von Hand führt zurück auf die geteilte Seite.
    for (const hash of ["#tasks", "#home", "#prefs-sync", "#chat", "#library"]) {
      await guest.evaluate((h) => { location.hash = h; }, hash);
      await expect(guest, `Adresse ${hash}`).toHaveURL(new RegExp(`#page-${PAGE}`));
    }
    await expect(guest.getByTestId("page-content")).toContainText("First paragraph of the offer");

    // ⌘K: findet die geteilten Seiten, aber keine Befehle und Bereiche.
    await guest.keyboard.press("ControlOrMeta+k");
    const find = guest.getByRole("dialog", { name: "Quick Find" });
    const query = find.getByPlaceholder("Search pages…"); // nicht „Search workspace…“: der Gast sucht nur in Seiten
    const results = find.getByRole("listbox", { name: "Results" });
    await query.fill("tasks");
    await expect(find).toContainText("No results for “tasks”");
    await expect(results.getByRole("option")).toHaveCount(0);
    await expect(find.getByTestId("qf-actions")).toHaveCount(0);
    await query.fill("Appendix");
    await expect(results.getByRole("option", { name: /Appendix A/ })).toBeVisible();
    await guest.keyboard.press("Enter");
    await expect(guest).toHaveURL(new RegExp(`#page-${SUB}`));
    // Unterseite: Rolle der geteilten Seite darüber.
    await expect(guest.getByTestId("guest-notice")).toHaveText("Shared by Northwind Studio · Can edit");
    await expect(guest.locator(".page-topbar")).not.toContainText("Private");

    // Weg hinaus: der eigene Workspace dieses Browsers, ohne ?guest=.
    await guest.getByTestId("guest-leave").click();
    await expect(guest).not.toHaveURL(/guest=/);
    await ready(guest);
    await expect(guest.getByTestId("guest-workspace")).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("Teilen-Link im offenen Tab: eigener Workspace öffnet die Seite, ein fremder wechselt in den Gast-Modus und zurück", async ({ page, browser, baseURL }) => {
  test.setTimeout(120_000);
  const link = await newLink("edit");
  // 1) Der Besitzer klickt seinen eigenen Link in dem Tab an, in dem er arbeitet: die Seite öffnet, seine Sitzung bleibt.
  await asOwner(page);
  await page.goto(`/#page-${PRIVATE}`);
  await ready(page);
  await expect(page.getByTestId("page-content")).toContainText("secret thoughts", { timeout: 25_000 });
  await page.evaluate((h) => { location.hash = h; }, shareHash(link.secret));
  await expect(page).toHaveURL(new RegExp(`#page-${PAGE}$`));
  expect(page.url()).not.toContain("guest=");
  expect(page.url()).not.toContain(link.secret);
  await expect(page.getByTestId("page-content")).toContainText("First paragraph of the offer");
  await expect(page.getByRole("navigation", { name: "Workspace" }).getByRole("treeitem", { name: "Private diary" })).toBeVisible();
  await expect(page.getByTestId("guest-workspace")).toHaveCount(0);
  // Zurück führt auf die Seite davor, nicht auf den Link.
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`#page-${PRIVATE}$`));

  // 2) Ein abgeschalteter Link sagt es in einem Satz; der Tab bleibt, wo er war.
  const dead = await newLink("view");
  expect((await fetch(`${serverURL}/share/v1/links/${dead.id}/revoke`, { method: "POST", headers: owner })).ok).toBe(true);
  await page.evaluate((h) => { location.hash = h; }, shareHash(dead.secret));
  await expect(page.getByTestId("app-notice")).toContainText("This link no longer works");
  await expect(page).toHaveURL(new RegExp(`#page-${PRIVATE}$`));
  await expect(page.getByTestId("page-content")).toContainText("secret thoughts");

  // 3) Ein Tab mit einem anderen (lokalen) Workspace wechselt in den Gast-Modus – und kommt mit „Open Based“ zurück.
  const context = await browser.newContext({ baseURL: baseURL!, viewport: { width: 1280, height: 820 } });
  const other = await context.newPage();
  try {
    await other.goto("/");
    await ready(other);
    await other.evaluate((h) => { location.hash = h; }, shareHash(link.secret));
    await expect(other).toHaveURL(/\?guest=[0-9a-f]{16}/);
    await ready(other);
    await expect(other.getByTestId("page-content")).toContainText("First paragraph of the offer", { timeout: 20_000 });
    await expect(other.getByTestId("guest-notice")).toContainText("Can edit");
    await other.getByTestId("guest-leave").click();
    await expect(other).not.toHaveURL(/guest=/);
    await ready(other);
    await expect(other.getByTestId("guest-workspace")).toHaveCount(0);
    await expect(other.getByRole("navigation", { name: "Workspace" }).getByRole("treeitem", { name: "Offer for Acme" })).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("Bearbeiten-Link von Anfang bis Ende: teilen, Gast tippt, Rolle auf „Can view“, Link aus", async ({ page, browser, baseURL }) => {
  test.setTimeout(180_000);
  await captureCopies(page);
  await asOwner(page);
  await page.goto(`/#page-${CONTRACT}`);
  await ready(page);
  await expect(page.getByTestId("page-content")).toContainText("First clause of the contract", { timeout: 25_000 });
  await synced(page);
  const general = page.getByRole("region", { name: "General access" });
  const status = page.getByTestId("share-status");
  const openShare = async () => { if (!await general.isVisible()) await page.getByRole("button", { name: /^Share/ }).first().click(); await expect(general).toBeVisible(); };

  // Besitzer: „Anyone with the link“ (nur lesen, Link kopiert), dann „Can edit“ – derselbe Link.
  await openShare();
  await general.getByRole("button", { name: "Only people invited", exact: true }).click();
  await page.getByRole("menuitem", { name: /Anyone with the link/ }).click();
  await expect(status).toContainText("Link copied");
  const url = await lastCopy(page);
  expect(url.startsWith(`${serverURL}/s/bdl_`)).toBe(true);
  await general.getByRole("button", { name: "Can view", exact: true }).click();
  await page.getByRole("menuitem", { name: /Can edit/ }).click();
  await expect(status).toContainText("can edit now");
  await page.keyboard.press("Escape");

  // Gast in einem zweiten Browser: Web-Ansicht des Servers → „Open in Based“ → tippt.
  const context = await browser.newContext({ baseURL: baseURL!, viewport: { width: 1280, height: 820 } });
  const guest = await context.newPage();
  const lookAgain = () => guest.evaluate(() => { window.dispatchEvent(new Event("focus")); });
  try {
    await guest.goto(url);
    await guest.getByRole("link", { name: "Open in Based" }).click();
    await expect(guest).toHaveURL(/\?guest=[0-9a-f]{16}/);
    await ready(guest);
    const content = guest.getByTestId("page-content");
    await expect(content).toContainText("First clause of the contract", { timeout: 20_000 });
    await expect(guest.getByTestId("guest-notice")).toContainText("Can edit");
    await content.getByText("First clause of the contract").click();
    await guest.keyboard.press("End");
    await guest.keyboard.type(" Agreed, says the guest.");
    await expect(page.getByTestId("page-content")).toContainText("Agreed, says the guest.", { timeout: 25_000 });

    // Besitzer nimmt das Bearbeiten weg: derselbe Link. Der Gast erfährt es (ein Satz), die Seite ist nur noch lesbar.
    await openShare();
    await general.getByRole("button", { name: "Can edit", exact: true }).click();
    await page.getByRole("menuitem", { name: /Can view/ }).click();
    await expect(status).toContainText("can view now");
    await page.keyboard.press("Escape");
    await lookAgain(); // sonst alle 15 s und beim Zurückkommen ins Fenster
    await expect(guest.getByTestId("app-notice")).toContainText("The owner changed your access to “Can view”.", { timeout: 20_000 });
    await expect(guest.getByTestId("guest-notice")).toContainText("Can view");
    await expect(content).toContainText("Agreed, says the guest.", { timeout: 20_000 });
    await expect(content.locator("[contenteditable='true']")).toHaveCount(0);
    await expect(guest.getByLabel("Page title")).not.toBeEditable();
    await content.getByText("First clause of the contract").click();
    await guest.keyboard.type("more");
    await expect(content).not.toContainText("guest.more");

    // Link aus: der Gast liest, was los ist, und hat einen Weg weiter.
    await openShare();
    await general.getByRole("button", { name: "Anyone with the link", exact: true }).click();
    await page.getByRole("menuitem", { name: /Only people invited/ }).click();
    await expect(status).toContainText("Old links stop working");
    await lookAgain();
    await expect(guest.getByRole("heading", { name: "This link no longer works" })).toBeVisible({ timeout: 20_000 });
    await expect(guest.getByText("The owner turned off this link, or it was removed. Ask them for a new one.", { exact: true })).toBeVisible();
    await expect(guest.getByRole("button", { name: "Open Based" })).toBeVisible();
    await expect(guest.getByTestId("page-content")).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("Gast mit „Can comment“ kommentiert eine mit der Maus markierte Textstelle", async ({ page }) => {
  test.setTimeout(90_000);
  const link = await newLink("comment");
  await page.goto("/" + shareHash(link.secret));
  await expect(page).toHaveURL(/\?guest=[0-9a-f]{16}/);
  await ready(page);
  const content = page.getByTestId("page-content");
  await expect(content).toContainText("12,000 EUR", { timeout: 20_000 });
  await expect(page.getByTestId("guest-notice")).toContainText("Can comment");
  await expect(content.locator("[contenteditable='true']")).toHaveCount(0);
  // Echte Mausauswahl: über „12,000 EUR“ ziehen.
  const box = await page.evaluate(() => {
    const walker = document.createTreeWalker(document.querySelector('[data-testid="page-content"]')!, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const i = (n.textContent ?? "").indexOf("12,000 EUR");
      if (i < 0) continue;
      const r = document.createRange();
      r.setStart(n, i);
      r.setEnd(n, i + "12,000 EUR".length);
      const b = r.getBoundingClientRect();
      return { x1: b.left + 1, x2: b.right - 1, y: b.top + b.height / 2 };
    }
    return undefined;
  });
  expect(box).toBeDefined();
  await page.mouse.move(box!.x1, box!.y);
  await page.mouse.down();
  await page.mouse.move((box!.x1 + box!.x2) / 2, box!.y, { steps: 5 });
  await page.mouse.move(box!.x2, box!.y, { steps: 5 });
  await page.mouse.up();
  expect(await page.evaluate(() => String(getSelection()))).toBe("12,000 EUR");
  await page.getByRole("button", { name: /^Comment/ }).first().click();
  await page.keyboard.type("Please check the amount.");
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect.poll(async () => {
    const res = await fetch(`${serverURL}/share/v1/pages/${PAGE}/comments`, { headers: owner });
    const feed = (await res.json()) as { comments?: { body: string; author: string; anchor?: { quote?: string } }[] };
    return feed.comments?.find((c) => c.body === "Please check the amount.");
  }, { timeout: 20_000 }).toMatchObject({ author: "link", anchor: { quote: "12,000 EUR" } });
  // Der Text selbst bleibt unverändert (kommentieren ist nicht bearbeiten).
  await expect(content).toContainText("The total is 12,000 EUR.");
});

test("Abgewiesenes Gerät erfährt es auf Home und auf einer Seite: ein Satz, „Sign in again…“ öffnet die Anmeldung", async ({ page, browserName }) => {
  test.setTimeout(120_000);
  // Konto am Server; dieses Gerät ist damit angemeldet (eigener Geräteschlüssel).
  const setup = await fetch(`${serverURL}/account/v1/setup`, { method: "POST", headers: owner, body: JSON.stringify({ login: LOGIN, password: PASSWORD }) });
  expect(setup.status).toBe(201);
  const signedIn = await fetch(`${serverURL}/account/v1/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ login: LOGIN, password: PASSWORD, name: "Laptop" }) });
  expect(signedIn.status).toBe(201);
  const { device, token } = (await signedIn.json()) as { device: { id: string }; token: string };
  await asOwner(page, token);
  await page.goto("/");
  await ready(page);
  await synced(page);
  await expect(page.getByTestId("sync-denied")).toHaveCount(0);

  // Der Besitzer widerruft das Gerät von einem anderen aus.
  expect((await fetch(`${serverURL}/devices/${device.id}`, { method: "DELETE", headers: owner })).ok).toBe(true);
  await page.reload();
  await ready(page);
  const banner = page.getByTestId("sync-denied");
  await expect(banner).toBeVisible({ timeout: 25_000 });
  await expect(banner).toContainText("The server doesn’t accept this device’s token.");
  await expect(banner).not.toContainText(/unauthorized|401/i);
  await expect(banner.getByRole("button")).toHaveCount(1);
  await expect(banner.getByRole("button", { name: "Sign in again…" })).toBeVisible();
  // … auch auf einer Seite (die hier gespeicherten Seiten bleiben lesbar). WebKit hat im Testprofil kein OPFS: der
  // Workspace liegt dort nur im Speicher, nach dem Neuladen gibt es ohne Zugang keine Seite mehr (persist-reload.spec.ts).
  if (browserName !== "webkit") {
    await page.getByRole("navigation", { name: "Workspace" }).getByRole("treeitem", { name: "Offer for Acme" }).click();
    await expect(page.getByTestId("page-content")).toContainText("First paragraph of the offer");
    await expect(banner).toBeVisible();
  }

  // Eine Aktion: führt zur Anmeldung, der Dialog ist schon offen; der Hinweis steht dort nicht doppelt.
  await banner.getByRole("button", { name: "Sign in again…" }).click();
  await expect(page.getByTestId("settings-page")).toHaveAttribute("data-page", "sync");
  const dialog = page.getByTestId("account-dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Sign in again");
  await expect(banner).toHaveCount(0);
  await dialog.getByLabel("Email").fill(LOGIN);
  await dialog.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await dialog.getByRole("button", { name: /^Sign in/ }).click();
  await synced(page);
  // Wieder drin: kein Hinweis mehr, auch nicht außerhalb der Einstellungen.
  await page.evaluate(() => { location.hash = "#home"; });
  await expect(page).toHaveURL(/#home$/);
  await synced(page);
  await expect(banner).toHaveCount(0);
});
