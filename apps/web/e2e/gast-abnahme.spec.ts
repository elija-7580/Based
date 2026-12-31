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
//  · Runde 3: Ein Gast mit „Can edit“ holt zurück, was er selbst gelöscht hat (Hinweis mit Undo, ⌘Z auch nach dem Sync,
//    „Trash“ in seiner Leiste); fremd Gelöschtes sieht er nicht, „Can view“ bekommt Löschen gar nicht angeboten.
//    Löscht der Besitzer die Seite, die der Gast offen hat, bleibt ihr Titel stehen, ein Satz sagt, was los ist, mit
//    dem Weg weiter – und sie ist ohne Neuladen wieder da, wenn der Besitzer sie zurückholt.
//    Eine eingeladene Person (Einladung statt Link) im selben Rahmen: beitreten, tippen, mit Namen kommentieren, ihr
//    Papierkorb, Rolle gesenkt, Zugriff entzogen – dann ein Satz statt einer leeren Gast-Ansicht.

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
/** Runde 3, Papierkorb des Gastes: eine geteilte Seite mit zwei Unterseiten. */
const WIKI = "eeeeeeee-5555-4555-8555-555555555551";
const WIKI_TEXT = "eeeeeeee-5555-4555-8555-555555555552";
const ONBOARDING = "eeeeeeee-5555-4555-8555-555555555553";
const HANDBOOK = "eeeeeeee-5555-4555-8555-555555555555";
/** Runde 3, der Besitzer löscht, was der Gast offen hat. */
const ROADMAP = "ffffffff-6666-4666-8666-666666666661";
const QUARTER = "ffffffff-6666-4666-8666-666666666663";
/** Runde 3, eingeladene Person. */
const BUDGET = "99999999-7777-4777-8777-777777777771";
const BUDGET_TEXT = "99999999-7777-4777-8777-777777777772";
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
    block(WIKI, "page", "w", "a3", "Team wiki"),
    block(WIKI_TEXT, "text", `b:${WIKI}`, "a0", "Welcome to the wiki."),
    block(ONBOARDING, "page", `b:${WIKI}`, "a1", "Onboarding"),
    block("eeeeeeee-5555-4555-8555-555555555554", "text", `b:${ONBOARDING}`, "a0", "First day at the office"),
    block(HANDBOOK, "page", `b:${WIKI}`, "a2", "Handbook"),
    block("eeeeeeee-5555-4555-8555-555555555556", "text", `b:${HANDBOOK}`, "a0", "House rules"),
    block(ROADMAP, "page", "w", "a4", "Roadmap"),
    block("ffffffff-6666-4666-8666-666666666662", "text", `b:${ROADMAP}`, "a0", "Plans for the year"),
    block(QUARTER, "page", `b:${ROADMAP}`, "a1", "Q1 plan"),
    block("ffffffff-6666-4666-8666-666666666664", "text", `b:${QUARTER}`, "a0", "Goals for the first quarter"),
    block(BUDGET, "page", "w", "a5", "Budget 2027"),
    block(BUDGET_TEXT, "text", `b:${BUDGET}`, "a0", "Numbers for next year. The total is 48,000 EUR."),
    block("99999999-7777-4777-8777-777777777773", "page", `b:${BUDGET}`, "a1", "Travel costs"),
    block("99999999-7777-4777-8777-777777777774", "text", "b:99999999-7777-4777-8777-777777777773", "a0", "Trains and hotels"),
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

async function newLink(role: "view" | "comment" | "edit", pageID = PAGE): Promise<{ id: string; secret: string }> {
  const res = await fetch(`${serverURL}/share/v1/links`, { method: "POST", headers: owner, body: JSON.stringify({ pageID, kind: "access", role }) });
  if (!res.ok) throw new Error(`link ${res.status}`);
  return (await res.json()) as { id: string; secret: string };
}

/** Dieser Tab gehört dem Besitzer: mit dem Server verbunden, bevor die App startet. */
async function asOwner(target: Page | BrowserContext, token = TOKEN) {
  await target.addInitScript(([url, t]) => { if (!localStorage.getItem("based.sync")) localStorage.setItem("based.sync", JSON.stringify({ url, token: t })); }, [serverURL, token] as const);
}

/** Tastenkürzel gelten nur außerhalb von Eingabefeldern: Fokus aus dem Editor nehmen. */
const blur = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());

/** Der Besitzer kann Echtzeit-Text vor dem Push-Ack des Gast-Stores sehen. Erst der bestätigte Stand ist
 * die Ausgangslage des Rollenwechsel-Tests; ungesendete Texte öffnen absichtlich den Kopier-Hinweis. */
const guestWritesSynced = async (page: Page) => {
  await blur(page);
  await expect.poll(() => page.evaluate(async () => {
    const { client } = (globalThis as unknown as { __based: { client: {
      settled(): Promise<void>;
      command(c: { op: "unsentText" }): Promise<string>;
      unsavedWrites: number;
      getState(): { status: { unsent?: boolean } };
    } } }).__based;
    await client.settled();
    return client.unsavedWrites === 0 && !client.getState().status.unsent && await client.command({ op: "unsentText" }) === "";
  }), { timeout: 25_000 }).toBe(true);
};

/** Die Rollenprüfung kann den Tab bereits beim nächsten Sync neu laden. Der Locator arbeitet auch
 * während des Dokumentwechsels; das Fokusereignis mit bubbles erreicht den Listener am Fenster. */
const lookAgain = (guest: Page) => guest.locator("html").dispatchEvent("focus", { bubbles: true });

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
    await guestWritesSynced(guest);
    const titleTop = async () => Math.round((await guest.getByLabel("Page title").boundingBox())?.y ?? -1);
    const whileEditing = await titleTop();

    // Besitzer nimmt das Bearbeiten weg: derselbe Link. Der Gast erfährt es (ein Satz), die Seite ist nur noch lesbar.
    await openShare();
    await general.getByRole("button", { name: "Can edit", exact: true }).click();
    // Den nur kurz sichtbaren Satz schon beobachten, bevor der Besitzer die Rolle ändert.
    await Promise.all([
      expect(guest.getByTestId("app-notice")).toContainText("The owner changed your access to “Can view”.", { timeout: 20_000 }),
      (async () => {
        await page.getByRole("menuitem", { name: /Can view/ }).click();
        await expect(status).toContainText("can view now");
        await page.keyboard.press("Escape");
        await lookAgain(guest); // sonst alle 15 s und beim Zurückkommen ins Fenster
      })(),
    ]);
    await expect(guest.getByTestId("guest-notice")).toContainText("Can view");
    await expect(content).toContainText("Agreed, says the guest.", { timeout: 20_000 });
    await expect(content.locator("[contenteditable='true']")).toHaveCount(0);
    await expect(guest.getByLabel("Page title")).not.toBeEditable();
    // Der Titel steht, wo er stand – nicht dicht unter der Kopfzeile, weil die Zeile für das Icon fehlt.
    expect(await titleTop()).toBe(whileEditing);
    await content.getByText("First clause of the contract").click();
    await guest.keyboard.type("more");
    await expect(content).not.toContainText("guest.more");

    // Link aus: der Gast liest, was los ist, und hat einen Weg weiter.
    await openShare();
    await general.getByRole("button", { name: "Anyone with the link", exact: true }).click();
    await page.getByRole("menuitem", { name: /Only people invited/ }).click();
    await expect(status).toContainText("Old links stop working");
    await lookAgain(guest);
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

/** Ein Record, wie er gerade auf dem Server steht (mit den Augen des Besitzers). */
async function onServer(id: string): Promise<{ id: string; trashedAt?: number; text?: unknown } | undefined> {
  const res = await fetch(`${serverURL}/share/v1/snapshot`, { headers: owner });
  const snap = (await res.json()) as { records: { kind: string; data: { id: string; trashedAt?: number } }[] };
  return snap.records.find((r) => r.kind === "block" && r.data.id === id)?.data;
}
const trashedOnServer = (id: string) => expect.poll(async () => (await onServer(id))?.trashedAt !== undefined, { timeout: 20_000 });

const tree = (page: Page) => page.getByRole("navigation", { name: "Workspace" });
const treeitem = (page: Page, name: string) => tree(page).getByRole("treeitem", { name, exact: true });
async function openGuest(guest: Page, secret: string, text: string) {
  await guest.goto("/" + shareHash(secret));
  await expect(guest).toHaveURL(/\?guest=[0-9a-f]{16}/);
  await ready(guest);
  await expect(guest.getByTestId("page-content")).toContainText(text, { timeout: 20_000 });
}
/** Unterseiten der geteilten Seite im Baum zeigen. */
async function unfold(page: Page, name: string) {
  const row = treeitem(page, name);
  if (await row.getAttribute("aria-expanded") !== "true") await row.getByRole("button", { name: "Expand" }).click({ force: true });
  await expect(row).toHaveAttribute("aria-expanded", "true");
}

test("Gast mit „Can edit“ löscht eine Unterseite: Hinweis mit Undo, ⌘Z nach dem Sync, Papierkorb in der Leiste; Fremdes bleibt unsichtbar, „Can view“ löscht nicht", async ({ page, browser, baseURL }) => {
  test.setTimeout(180_000);
  const edit = await newLink("edit", WIKI);
  const view = await newLink("view", WIKI);
  const editContext = await browser.newContext({ baseURL: baseURL!, viewport: { width: 1280, height: 820 } });
  const viewContext = await browser.newContext({ baseURL: baseURL!, viewport: { width: 1280, height: 820 } });
  const guest = await editContext.newPage();
  const reader = await viewContext.newPage();
  try {
    await openGuest(guest, edit.secret, "Welcome to the wiki.");
    await openGuest(reader, view.secret, "Welcome to the wiki.");
    await unfold(guest, "Team wiki");
    await unfold(reader, "Team wiki");

    // „Can view“: das Menü an der Seite bietet nichts an, was der Server ablehnte – und nichts aus dem Workspace des Besitzers.
    await treeitem(reader, "Onboarding").click({ button: "right" });
    const readerMenu = reader.getByRole("menu", { name: "Page actions" });
    await expect(readerMenu.getByRole("menuitem", { name: "Copy link" })).toBeVisible();
    for (const name of ["Move to Trash", "Rename", "Duplicate", "Move to…", "Add a page inside", "Add to Favorites", "Set as Home"]) await expect(readerMenu.getByRole("menuitem", { name }), `„${name}“ für „Can view“`).toHaveCount(0);
    await reader.keyboard.press("Escape");
    await expect(treeitem(reader, "Onboarding").getByRole("button", { name: /^Add a page inside/ })).toHaveCount(0);

    // „Can edit“ löscht die Unterseite über das Menü der Leiste: der gemeinsame Hinweis mit „Undo“.
    await treeitem(guest, "Onboarding").click({ button: "right" });
    const guestMenu = guest.getByRole("menu", { name: "Page actions" });
    for (const name of ["Add to Favorites", "Set as Home"]) await expect(guestMenu.getByRole("menuitem", { name })).toHaveCount(0);
    await guestMenu.getByRole("menuitem", { name: "Move to Trash" }).click();
    const toast = guest.getByTestId("trash-toast");
    await expect(toast).toContainText("Moved to Trash");
    await expect(toast.getByRole("button", { name: "Undo" })).toBeVisible();
    await expect(treeitem(guest, "Onboarding")).toHaveCount(0);
    await trashedOnServer(ONBOARDING).toBe(true);

    // Nach dem Sync (eine Änderung des Besitzers kommt beim Gast an): die Seite liegt weiter in seinem Papierkorb.
    const stamp = { millis: Date.now(), counter: 0, node: "owner" };
    const pushed = await fetch(`${serverURL}/sync/v2/push`, { method: "POST", headers: owner, body: JSON.stringify({ deletions: [], records: [{ kind: "block", data: { id: WIKI_TEXT, type: "text", parent: `b:${WIKI}`, sk: "a0", text: "Welcome to the wiki. Second edition.", createdAt: 0, updatedAt: 0, stamp } }] }) });
    expect(pushed.ok).toBe(true);
    await expect(guest.getByTestId("page-content")).toContainText("Second edition.", { timeout: 25_000 });
    const trashRow = guest.getByTestId("guest-trash");
    await expect(trashRow).toBeVisible();
    await expect(trashRow).toContainText("1");
    // … für den Lesenden ist sie weg, und er hat keinen Papierkorb.
    await expect(reader.getByTestId("page-content")).toContainText("Second edition.", { timeout: 25_000 });
    await expect(treeitem(reader, "Onboarding")).toHaveCount(0);
    await expect(reader.getByTestId("guest-trash")).toHaveCount(0);

    // ⌘Z holt sie zurück – auch jetzt, nach dem Sync (vorher ging das nur in der ersten Sekunde).
    await blur(guest);
    await guest.keyboard.press("ControlOrMeta+z");
    await expect(treeitem(guest, "Onboarding")).toBeVisible();
    await trashedOnServer(ONBOARDING).toBe(false);
    await expect(trashRow).toHaveCount(0);
    await expect(treeitem(reader, "Onboarding")).toBeVisible({ timeout: 25_000 });

    // Über das Seitenmenü löschen: „Undo“ im Hinweis öffnet die Seite wieder.
    await treeitem(guest, "Onboarding").click();
    await expect(guest.getByTestId("page-content")).toContainText("First day at the office");
    await guest.getByRole("button", { name: "Page menu" }).click();
    await guest.getByRole("menuitem", { name: "Move to Trash" }).click();
    await expect(guest).toHaveURL(new RegExp(`#page-${WIKI}`));
    await toast.getByRole("button", { name: "Undo" }).click();
    await expect(guest).toHaveURL(new RegExp(`#page-${ONBOARDING}`));
    await expect(guest.getByTestId("page-content")).toContainText("First day at the office");
    await trashedOnServer(ONBOARDING).toBe(false);

    // Noch einmal löschen und den Hinweis verstreichen lassen: der Weg zurück führt über „Trash“ in der Gast-Leiste.
    await treeitem(guest, "Onboarding").click({ button: "right" });
    await guestMenu.getByRole("menuitem", { name: "Move to Trash" }).click();
    await trashedOnServer(ONBOARDING).toBe(true);
    // Der Besitzer löscht währenddessen eine andere Unterseite: die verschwindet beim Gast und steht nicht in seinem Papierkorb.
    await asOwner(page);
    await page.goto(`/#page-${HANDBOOK}`);
    await ready(page);
    await expect(page.getByTestId("page-content")).toContainText("House rules", { timeout: 25_000 });
    await page.getByRole("button", { name: "Page menu" }).click();
    await page.getByRole("menuitem", { name: "Move to Trash" }).click();
    await trashedOnServer(HANDBOOK).toBe(true);
    await expect(treeitem(guest, "Handbook")).toHaveCount(0, { timeout: 25_000 });
    await expect(toast).toHaveCount(0, { timeout: 10_000 });
    await trashRow.click();
    await expect(guest).toHaveURL(/#trash$/);
    await expect(guest.getByTestId("trash-hint")).toHaveText("Pages deleted through this link. Restore them here; only the owner can delete them forever.");
    const list = guest.getByRole("list", { name: "Pages in Trash" });
    await expect(list.getByRole("listitem")).toHaveCount(1);
    await expect(list.getByRole("listitem", { name: "Onboarding" })).toBeVisible();
    await expect(guest.getByText("Handbook")).toHaveCount(0);
    // Endgültig löschen gibt es für ihn nicht.
    await expect(guest.getByRole("button", { name: /Delete forever|Empty Trash/ })).toHaveCount(0);
    // Der Besitzer sieht beide Seiten in seinem Papierkorb.
    await page.evaluate(() => { location.hash = "#trash"; });
    const ownerList = page.getByRole("list", { name: "Pages in Trash" });
    await expect(ownerList.getByRole("listitem", { name: "Onboarding" })).toBeVisible({ timeout: 25_000 });
    await expect(ownerList.getByRole("listitem", { name: "Handbook" })).toBeVisible();

    // Zurückholen: die Seite steht wieder im Baum, der Papierkorb ist leer und verschwindet aus der Leiste.
    await list.getByRole("listitem", { name: "Onboarding" }).getByRole("button", { name: "Restore" }).click();
    await expect(treeitem(guest, "Onboarding")).toBeVisible();
    await expect(guest.getByTestId("trash-empty")).toBeVisible();
    await expect(trashRow).toHaveCount(0);
    await trashedOnServer(ONBOARDING).toBe(false);
    await expect(ownerList.getByRole("listitem", { name: "Onboarding" })).toHaveCount(0, { timeout: 25_000 });
    // Die vom Besitzer gelöschte Seite holt der Gast auch mit ⌘Z nicht zurück.
    await blur(guest);
    await guest.keyboard.press("ControlOrMeta+z");
    await expect(treeitem(guest, "Handbook")).toHaveCount(0);
    expect((await onServer(HANDBOOK))?.trashedAt).toBeDefined();
  } finally {
    await editContext.close();
    await viewContext.close();
  }
});

test("Besitzer löscht die Seite, die der Gast offen hat: Titel bleibt, ein Satz mit dem Weg weiter; zurückgeholt ist sie ohne Neuladen wieder da", async ({ page, browser, baseURL }) => {
  test.setTimeout(180_000);
  const link = await newLink("edit", ROADMAP);
  await asOwner(page);
  await page.goto(`/#page-${QUARTER}`);
  await ready(page);
  await expect(page.getByTestId("page-content")).toContainText("Goals for the first quarter", { timeout: 25_000 });
  await synced(page);
  const context = await browser.newContext({ baseURL: baseURL!, viewport: { width: 1280, height: 820 } });
  const guest = await context.newPage();
  try {
    await openGuest(guest, link.secret, "Plans for the year");
    await unfold(guest, "Roadmap");
    await treeitem(guest, "Q1 plan").click();
    const content = guest.getByTestId("page-content");
    await expect(content).toContainText("Goals for the first quarter");
    await expect(guest.getByTestId("guest-notice")).toContainText("Can edit");
    // Merkmal dieses Dokuments: geht es verloren, hat der Tab neu geladen.
    await guest.evaluate(() => { (globalThis as { __sameTab?: boolean }).__sameTab = true; });
    const gone = guest.getByTestId("guest-gone");
    const title = guest.getByLabel("Page title");

    // 1) Der Besitzer löscht die Unterseite, die der Gast offen hat.
    await page.getByRole("button", { name: "Page menu" }).click();
    await page.getByRole("menuitem", { name: "Move to Trash" }).click();
    await expect(gone).toBeVisible({ timeout: 25_000 });
    await expect(gone).toContainText("The owner deleted this page");
    await expect(gone).toContainText("The rest of “Roadmap” is still shared with you.");
    await expect(title).toHaveValue("Q1 plan");
    await expect(title).not.toBeEditable();
    await expect(guest.locator(".page-topbar")).toContainText("Q1 plan");
    await expect(guest.locator(".page-topbar")).not.toContainText("Untitled");
    await expect(content).not.toContainText("This page was deleted.");
    // Der Kopf nennt keine Rolle mehr: auf einer gelöschten Seite darf der Gast nichts.
    await expect(guest.getByTestId("guest-notice")).not.toContainText("Can edit");
    await expect(guest.getByRole("button", { name: "Page menu" })).toHaveCount(0);

    // 2) „Undo“ beim Besitzer: die Seite ist beim Gast wieder da, mit Inhalt, im selben Tab.
    await page.getByTestId("trash-toast").getByRole("button", { name: "Undo" }).click();
    await expect(content).toContainText("Goals for the first quarter", { timeout: 25_000 });
    await expect(gone).toHaveCount(0);
    await expect(guest.getByTestId("guest-notice")).toContainText("Can edit");
    expect(await guest.evaluate(() => (globalThis as { __sameTab?: boolean }).__sameTab)).toBe(true);

    // 3) Noch einmal gelöscht: der Weg weiter führt zurück zur geteilten Hauptseite.
    await expect(page.getByTestId("page-content")).toContainText("Goals for the first quarter");
    await page.getByRole("button", { name: "Page menu" }).click();
    await page.getByRole("menuitem", { name: "Move to Trash" }).click();
    await expect(gone).toBeVisible({ timeout: 25_000 });
    await gone.getByRole("button", { name: "Back to “Roadmap”" }).click();
    await expect(guest).toHaveURL(new RegExp(`#page-${ROADMAP}`));
    await expect(content).toContainText("Plans for the year");

    // 4) Der Besitzer löscht die geteilte Hauptseite: der Link zeigt nichts mehr, der Weg führt hinaus.
    await page.evaluate((h) => { location.hash = h; }, `#page-${ROADMAP}`);
    await expect(page.getByTestId("page-content")).toContainText("Plans for the year");
    await page.getByRole("button", { name: "Page menu" }).click();
    await page.getByRole("menuitem", { name: "Move to Trash" }).click();
    await expect(gone).toBeVisible({ timeout: 25_000 });
    await expect(gone).toContainText("The owner deleted this page");
    await expect(gone).toContainText("This link has nothing to show until they restore it.");
    await expect(gone.getByRole("button", { name: "Open Based" })).toBeVisible();
    await expect(title).toHaveValue("Roadmap");
    await expect(treeitem(guest, "Roadmap")).toHaveCount(0);

    // 5) Aus dem Papierkorb des Besitzers zurückgeholt: Seite und Inhalt sind beim Gast wieder da, ohne Neuladen.
    await page.evaluate(() => { location.hash = "#trash"; });
    await page.getByRole("list", { name: "Pages in Trash" }).getByRole("listitem", { name: "Roadmap" }).getByRole("button", { name: "Restore" }).click();
    await expect(content).toContainText("Plans for the year", { timeout: 25_000 });
    await expect(gone).toHaveCount(0);
    await expect(treeitem(guest, "Roadmap")).toBeVisible();
    await expect(guest.getByTestId("guest-notice")).toContainText("Can edit");
    expect(await guest.evaluate(() => (globalThis as { __sameTab?: boolean }).__sameTab)).toBe(true);
  } finally {
    await context.close();
  }
});

test("Eingeladene Person von Anfang bis Ende: beitreten, tippen, mit Namen kommentieren, eigener Papierkorb, Rolle gesenkt, Zugriff entzogen", async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  // Die Einladung, wie das Share-Panel sie anlegt (Name oder E-Mail-Adresse als Bezeichnung, einmal gültig).
  const made = await fetch(`${serverURL}/share/v1/links`, { method: "POST", headers: owner, body: JSON.stringify({ pageID: BUDGET, kind: "invite", role: "edit", label: "ada@example.org", uses: 1 }) });
  expect(made.ok).toBe(true);
  const invite = (await made.json()) as { path: string };
  const people = async () => ((await (await fetch(`${serverURL}/share/v1/pages/${BUDGET}`, { headers: owner })).json()) as { people: { userID: string; name: string; role: string }[] }).people;
  const grant = (userID: string, role: string | null) => fetch(`${serverURL}/share/v1/grants`, { method: "POST", headers: owner, body: JSON.stringify({ userID, pageID: BUDGET, role }) });

  const context = await browser.newContext({ baseURL: baseURL!, viewport: { width: 1280, height: 820 } });
  try {
    const guest = await context.newPage();
    await guest.goto(serverURL + invite.path);
    await expect(guest.getByRole("heading", { name: "You're invited to “Budget 2027”" })).toBeVisible();
    await guest.locator("input[name=name]").fill("Ada Lovelace");
    await guest.getByRole("button", { name: "Join" }).click();
    await guest.getByRole("link", { name: "Open in Based" }).click();

    // Derselbe Rahmen wie für einen Link: nur das Geteilte, wessen Seite, welche Rolle, Weg hinaus.
    await expect(guest).toHaveURL(/\?guest=[0-9a-f]{16}/);
    await ready(guest);
    const content = guest.getByTestId("page-content");
    await expect(content).toContainText("Numbers for next year", { timeout: 20_000 });
    await expect(guest.getByTestId("guest-notice")).toContainText("Can edit");
    await expect(tree(guest).getByRole("treeitem")).toHaveText(["Shared with you", "Budget 2027"]);
    await expect(tree(guest).getByRole("button", { name: "Open Based" })).toBeVisible();
    expect(await people()).toMatchObject([{ name: "Ada Lovelace", role: "edit" }]);

    // Tippen kommt beim Besitzer an.
    await content.getByText("Numbers for next year").click();
    await guest.keyboard.press("End");
    await guest.keyboard.type(" Checked by Ada.");
    await expect.poll(async () => JSON.stringify((await onServer(BUDGET_TEXT))?.text), { timeout: 20_000 }).toContain("Checked by Ada.");

    // Kommentar an einer markierten Stelle: steht unter ihrem Namen, nicht unter „link“.
    const box = await guest.evaluate(() => {
      const walker = document.createTreeWalker(document.querySelector('[data-testid="page-content"]')!, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const i = n.textContent!.indexOf("48,000 EUR");
        if (i < 0) continue;
        const r = document.createRange();
        r.setStart(n, i);
        r.setEnd(n, i + "48,000 EUR".length);
        const b = r.getBoundingClientRect();
        return { x1: b.left + 1, x2: b.right - 1, y: b.top + b.height / 2 };
      }
      return undefined;
    });
    expect(box).toBeDefined();
    await guest.mouse.move(box!.x1, box!.y);
    await guest.mouse.down();
    await guest.mouse.move(box!.x2, box!.y, { steps: 8 });
    await guest.mouse.up();
    await guest.getByRole("button", { name: /^Comment/ }).first().click();
    await guest.keyboard.type("Is this before tax?");
    await guest.getByRole("button", { name: "Post comment" }).click();
    await expect.poll(async () => {
      const feed = (await (await fetch(`${serverURL}/share/v1/pages/${BUDGET}/comments`, { headers: owner })).json()) as { comments?: { body: string; author: string; name?: string }[] };
      return feed.comments?.find((c) => c.body === "Is this before tax?");
    }, { timeout: 20_000 }).toMatchObject({ author: "user", name: "Ada Lovelace" });
    await guest.keyboard.press("Escape");

    // Ihr Papierkorb: was sie selbst löscht, bleibt bei ihr, mit dem Satz für eine Person (nicht „through this link“).
    await unfold(guest, "Budget 2027");
    await treeitem(guest, "Travel costs").click({ button: "right" });
    await guest.getByRole("menuitem", { name: "Move to Trash" }).click();
    await expect(guest.getByTestId("trash-toast")).toContainText("Moved to Trash");
    await trashedOnServer("99999999-7777-4777-8777-777777777773").toBe(true);
    await guest.getByTestId("guest-trash").click();
    await expect(guest.getByTestId("trash-hint")).toHaveText("Pages you deleted. Restore them here; only the owner can delete them forever.");
    await expect(guest.getByRole("button", { name: "Restore" })).toBeVisible();

    // Rolle gesenkt, während sie da ist: ein Satz, und der Papierkorb (nur für „Can edit“) ist weg.
    const [ada] = await people();
    await guestWritesSynced(guest);
    await Promise.all([
      expect(guest.getByTestId("app-notice")).toContainText("The owner changed your access to “Can view”.", { timeout: 20_000 }),
      (async () => {
        expect((await grant(ada!.userID, "view")).ok).toBe(true);
        await lookAgain(guest);
      })(),
    ]);
    await expect(guest.getByTestId("guest-trash")).toHaveCount(0);

    // Zugriff entzogen: ihr Zugang gilt noch, nennt aber keine Seite mehr – ein Satz mit dem Weg weiter, keine leere Ansicht.
    expect((await grant(ada!.userID, null)).ok).toBe(true);
    await lookAgain(guest);
    await expect(guest.getByRole("heading", { name: "This page is no longer shared with you" })).toBeVisible({ timeout: 20_000 });
    await expect(guest.getByText("The owner removed your access, or deleted the page. Ask them to share it again.", { exact: true })).toBeVisible();
    await expect(guest.getByRole("button", { name: "Open Based" })).toBeVisible();
    await expect(guest.getByTestId("page-content")).toHaveCount(0);
    await expect(guest.getByTestId("app-notice")).toHaveCount(0);
  } finally {
    await context.close();
  }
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
