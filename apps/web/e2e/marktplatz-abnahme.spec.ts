// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Abnahme K2/K3 „Marktplatz“ (22.12.2026), Elijas Kritik: „zu inkonsistent, vieles doppelt, Anmeldungen nicht
// übergreifend“. Geprüft wird die Ordnung der Angebote (apps/web/src/connections/providers.ts) so, wie ein Nutzer
// sie sieht:
//  · Wer „Google“ sucht, sieht vier Einträge, die sagen, was sie verbinden; der Link zum Abonnieren heißt
//    „calendar link“ und „Read only“. Dieselbe Regel für iCloud, Infomaniak, Fastmail.
//  · Nach dem Verbinden steht da, wo die Verbindung wirkt und wie man sie trennt; die neue Zeile ist gewählt, das
//    Angebot nennt „Connected“.
//  · Fehler sind Sätze (falsche Adresse, falsches Passwort, Server nicht erreichbar) – gegen den echten Based-Server
//    mit nachgestelltem IMAP, SMTP und CalDAV (apps/server/test/real-stack.ts), keine Attrappe der Schnittstelle.
//  · Leere Bereiche (Calendar, People) führen mit einem Klick zu genau den Angeboten, die dort fehlen.
//  · Eine Google-Anmeldung auf dem Server wird im Dialog der Workspace-Werkzeuge genannt (K3).
import { fork, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { areaMore } from "./area-more.js";

interface Stack { server: string; token: string; imap: number; smtp: number; caldav: string; control: string; user: string; password: string }

const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }];
const ICS = "BEGIN:VCALENDAR\r\nX-WR-CALNAME:Work\r\nBEGIN:VEVENT\r\nUID:1\r\nSUMMARY:Standup\r\nDTSTART:20300101T100000\r\nDTEND:20300101T103000\r\nEND:VEVENT\r\nEND:VCALENDAR";

async function open(page: Page, hash = "#connections") {
  await page.goto("/" + hash);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("connections")).toBeVisible();
  await expect(page.getByTestId("connection-offer").first()).toBeVisible();
}

const CONTACT_OFFERS = ["Gmail", "Google Contacts", "iCloud Mail and Calendar", "iCloud Contacts", "Outlook Contacts", "Infomaniak Contacts", "Fastmail Mail and Calendar", "Fastmail Contacts", "Other contacts account"];
const offers = (page: Page) => page.getByTestId("connection-offer");
const names = (page: Page) => offers(page).evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
const search = (page: Page) => page.getByRole("searchbox", { name: "Search connections" });
const dialog = (page: Page) => page.getByTestId("connection-dialog");
const toast = (page: Page) => page.getByTestId("connections-message");

// Seit der Abnahme Google Calendar (22.12.2026) fünf: „Google Calendar“ ist der Kalender selbst (lesen und schreiben).
// Seit 27.12.2026 sechs: „Google Gemini“ sind Modelle mit eigenem Schlüssel und stehen außerhalb der Gruppe „Google“.
test("Suche „Google“: sechs Einträge, die sagen, was sie verbinden; der Link heißt Link und „Read only“", async ({ page }) => {
  await open(page);
  await search(page).fill("google");
  await expect(offers(page)).toHaveCount(6);
  expect(await names(page)).toEqual(["Gmail", "Google Calendar", "Google Contacts", "Google Workspace tools", "Google calendar link", "Google Gemini"]);
  // Eine Gruppe „Google“ – nicht zehn einzelne Zeilen.
  const family = page.getByTestId("connections-provider");
  await expect(family).toHaveCount(1);
  await expect(family).toHaveAttribute("data-provider", "google");
  await expect(family.getByTestId("connection-offer")).toHaveCount(5);
  // Ruhe: die Karten tragen nur eine Zeile. Wo ein Angebot wirkt, ob es schreibt und welche Anmeldung was abdeckt,
  // steht am offenen Angebot, vor der Anmeldung.
  await expect(family.getByTestId("provider-note")).toHaveCount(0);
  await expect(family.getByTestId("connection-how")).toHaveCount(0);
  await expect(family.getByRole("listitem", { name: "Google calendar link", exact: true })).toContainText("cannot change them");
  const facts = async (name: string, ...want: string[]) => {
    await page.getByRole("button", { name: `Connect ${name}`, exact: true }).click();
    const card = offers(page).and(page.getByRole("listitem", { name, exact: true }));
    for (const text of want) await expect(card.getByTestId("connection-how")).toContainText(text);
    // Der reine Lese-Link braucht keine Google-Anmeldung, also auch den Satz dazu nicht.
    if (name !== "Google calendar link") await expect(card.getByTestId("provider-note")).toContainText("Gmail can include Calendar, Contacts and Workspace tools in one sign-in");
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
  };
  await facts("Gmail", "Works in Mail");
  await facts("Google Contacts", "Works in People");
  await facts("Google Workspace tools", "Works in Chat, agents and Drive");
  await facts("Google calendar link", "Works in Calendar and Home", "Read only");
  // „Google Calendar“ heißt nur der Eintrag, der wirklich liest und schreibt (mit der Google-Anmeldung) – nie der Link.
  await facts("Google Calendar", "Works in Calendar and Home", "Read and write", "Sign in with Google");

  // Im Dialog steht derselbe Satz, bevor man etwas einträgt.
  await page.getByRole("button", { name: "Connect Google calendar link" }).click();
  await expect(dialog(page).getByTestId("calendar-link-note")).toContainText("Based only reads this calendar");
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
});

test("Dieselbe Ordnung für jeden Anbieter: Gruppen zuerst, Namen = Anbieter + Teil, Teil-Filter", async ({ page }) => {
  await open(page);
  const groups = page.getByTestId("connections-provider");
  expect(await groups.evaluateAll((els) => els.map((e) => e.getAttribute("data-provider")))).toEqual(["google", "icloud", "microsoft", "infomaniak", "fastmail"]);
  const inGroup = (id: string) => page.locator(`[data-testid=connections-provider][data-provider=${id}] [data-testid=connection-offer]`).evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
  expect(await inGroup("icloud")).toEqual(["iCloud Mail and Calendar", "iCloud Contacts", "iCloud calendar link"]);
  expect(await inGroup("infomaniak")).toEqual(["Infomaniak Mail", "Infomaniak Calendar", "Infomaniak Contacts"]);
  expect(await inGroup("fastmail")).toEqual(["Fastmail Mail and Calendar", "Fastmail Contacts"]);
  expect(await inGroup("microsoft")).toEqual(["Outlook Contacts"]);
  // Die Menüs „Apple services“ / „Google services“ über der Liste gibt es nicht mehr: ein Weg, nicht zwei.
  await expect(page.getByRole("button", { name: "Google services" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Apple services" })).toHaveCount(0);

  // „calendar“ findet Kalender – nicht jedes Mail-Angebot, nur weil die Gruppe „Mail & calendar“ hieß.
  await search(page).fill("calendar");
  const found = await names(page);
  expect(found).toEqual(expect.arrayContaining(["Google calendar link", "iCloud Mail and Calendar", "Infomaniak Calendar", "Other calendar account", "Calendar link"]));
  expect(found).not.toContain("Infomaniak Mail");
  expect(found).not.toContain("Google Contacts");
  await search(page).fill("");

  // Der Filter „Contacts“ zeigt genau, was Kontakte verbindet.
  await page.getByTestId("connections-category").getByRole("button").click();
  await page.getByRole("menuitem", { name: "Contacts", exact: true }).click();
  await expect.poll(() => names(page)).toEqual(CONTACT_OFFERS);
});

test("Kalender-Link: Fehler als Satz, danach steht da, wo er wirkt; Zeile gewählt, Angebot „Connected“", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Connect Google calendar link" }).click();
  const link = dialog(page).getByLabel("Calendar link");
  // Kein Sprechblasen-Fehler des Browsers: der Satz von Based steht im Dialog.
  await link.fill("not a link");
  await dialog(page).getByRole("button", { name: "Connect calendar" }).click();
  await expect(dialog(page)).toContainText("That is not a link. Paste the calendar's address (it starts with https:// or webcal://).");
  await page.evaluate((ics) => { (globalThis as unknown as { __based: { calendarICS?: (u: string) => Promise<string> } }).__based.calendarICS = async () => ics; }, ICS);
  await link.fill("https://calendar.google.com/calendar/ical/x/basic.ics");
  await dialog(page).getByRole("button", { name: "Connect calendar" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(toast(page)).toHaveText("Connected Work. It now works in Calendar and Home.");
  // Die neue Zeile ist gewählt und sagt, dass sie nur liest; ihr Menü trennt die Verbindung.
  const row = page.getByTestId("connection").and(page.getByRole("listitem", { name: "Work", exact: true }));
  await expect(row).toHaveAttribute("aria-current", "true");
  await expect(row.getByTestId("connection-detail")).toContainText("read-only link");
  await row.getByTestId("connection-menu").getByRole("button").click();
  await expect(page.getByRole("menuitem", { name: "Remove" })).toBeVisible();
  await page.keyboard.press("Escape");
  // Das Angebot sagt, dass es schon verbunden ist, und bietet ein weiteres an – kein zweites „Connect“ ohne Hinweis.
  const offer = page.locator('[data-row="add:calendar:google"]');
  await expect(offer.getByTestId("offer-state")).toHaveText("Connected · calendar.google.com");
  await expect(offer.getByRole("button", { name: "Connect another Google calendar link" })).toHaveText("Add another");
  // Zu sehen ist das an der geschlossenen Karte nur am Knopf; offen steht es da, bevor man sich ein zweites Mal anmeldet.
  await expect(offer.getByTestId("offer-state")).toHaveClass("sr-only");
  await offer.getByRole("button", { name: "Connect another Google calendar link" }).click();
  await expect(offer.getByTestId("offer-state")).toHaveClass("conn-state");
  await page.keyboard.press("Escape");
  // Die anderen Link-Angebote gelten nicht als verbunden.
  await expect(page.locator('[data-row="add:calendar:icloud"]').getByTestId("offer-state")).toHaveCount(0);
});

test("Tasten: aus der Suche in die Liste, Enter öffnet, Esc schließt und leert; Hinweise stehen da", async ({ page }) => {
  await open(page);
  await expect(page.getByTestId("connections-keys")).toContainText("move");
  await expect(page.getByTestId("connections-keys")).toContainText("open");
  await search(page).fill("fastmail");
  await expect(offers(page)).toHaveCount(2);
  await page.keyboard.press("ArrowDown");
  const row = page.locator('[data-row="add:account:fastmail"]');
  await expect(row).toHaveAttribute("aria-current", "true");
  await page.keyboard.press("Enter");
  // 22.12.2026: die Felder stehen in der Karte (kein Fenster); ihr Name ist die Überschrift der Karte.
  await expect(row).toHaveAttribute("data-open", "true");
  await expect(row.getByTestId("connection-dialog")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  // Esc im Suchfeld leert erst die Suche.
  await search(page).focus();
  await page.keyboard.press("Escape");
  await expect(search(page)).toHaveValue("");
  await expect(offers(page).nth(8)).toBeVisible();
  // j / k und die Pfeile gehen durch die Angebote.
  await search(page).blur();
  await page.keyboard.press("j");
  await expect(page.locator('[data-row="add:mail:google"]')).toHaveAttribute("aria-current", "true");
  await page.keyboard.press("ArrowDown");
  await expect(page.locator('[data-row="add:caldav:google"]')).toHaveAttribute("aria-current", "true");
  await page.keyboard.press("k");
  await expect(page.locator('[data-row="add:mail:google"]')).toHaveAttribute("aria-current", "true");
});

test("Orte stehen unter „More“, nicht als vier Knöpfe im Inhalt", async ({ page }) => {
  await open(page);
  const list = page.getByTestId("connections");
  for (const name of ["Guided setup", "Cloud storage", "Sync & server", "Apps with access"]) await expect(list.getByRole("button", { name, exact: true })).toHaveCount(0);
  await areaMore(page);
  for (const name of ["Guided setup", "Sync & server", "Apps with access", "Cloud storage"]) await expect(page.getByRole("menuitem", { name: new RegExp("^" + name) })).toBeVisible();
  await page.getByRole("menuitem", { name: /^Sync & server/ }).click();
  await expect(page.getByTestId("settings-page")).toHaveAttribute("data-page", "sync");
});

test("Geführte Einrichtung: dieselben Namen und dieselbe Reihenfolge wie im Marktplatz", async ({ page }) => {
  await open(page);
  await areaMore(page, /^Guided setup/);
  const setup = page.getByTestId("connections-setup");
  await expect(setup).toContainText("Mail · 1 of 3");
  const options = () => setup.getByRole("button", { name: /^Set up / }).evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")!.replace(/^Set up /, "")));
  await expect.poll(options).toEqual(["Gmail", "iCloud Mail and Calendar", "Infomaniak Mail", "Fastmail Mail and Calendar", "Other email account"]);
  await setup.getByRole("button", { name: "Skip" }).click();
  await expect(setup).toContainText("Calendar · 2 of 3");
  // Der Link zum Abonnieren heißt auch hier Link und sagt, dass Based nur liest.
  await expect.poll(options).toEqual(["Google Calendar", "Google calendar link", "iCloud calendar link", "Infomaniak Calendar", "Other calendar account", "Calendar link"]);
  await expect(setup.getByRole("listitem").filter({ hasText: "Google calendar link" })).toContainText("cannot change them");

  // 25. 12. 2026: verbunden wird in der Karte auf der Seite, nicht in einem zweiten Fenster; Abbrechen führt zum selben Schritt zurück.
  await setup.getByRole("button", { name: "Back" }).click();
  await setup.getByRole("button", { name: "Set up Infomaniak Mail" }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  const card = page.locator('[data-row="add:mail:infomaniak"]');
  await expect(card.getByTestId("connection-dialog")).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(card.getByTestId("connection-dialog")).toHaveCount(0);
  await expect(setup).toContainText("Mail · 1 of 3");
});

test("Leere Bereiche führen mit einem Klick zum Passenden: People → Kontakte, Calendar → Kalender", async ({ page }) => {
  await page.goto("/#customers");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.getByTestId("customers-empty").getByRole("button", { name: "Connect contacts…" }).click();
  await expect(page.getByTestId("connections")).toBeVisible();
  await expect(page.getByTestId("connections-category")).toContainText("Contacts");
  await expect.poll(() => names(page)).toEqual(CONTACT_OFFERS);

  await page.goto("/#calendar");
  await page.getByRole("button", { name: "Connect a calendar" }).first().click();
  await expect(page.getByTestId("connections")).toBeVisible();
  await expect(page.getByTestId("connections-category")).toContainText("Calendar");
  await expect(page.locator('[data-row="add:caldav:other"]')).toBeVisible();
  const cal = await names(page);
  expect(cal).toEqual(expect.arrayContaining(["Google calendar link", "iCloud Mail and Calendar", "Infomaniak Calendar", "Fastmail Mail and Calendar", "Other calendar account", "Calendar link"]));
  expect(cal).not.toContain("Google Contacts");
  expect(cal).not.toContain("Infomaniak Mail");
});

test("Ohne Server sagt ein Kalenderkonto, was fehlt, und führt dorthin", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Connect Other calendar account" }).click();
  await expect(dialog(page)).toContainText("Calendar accounts live on your Based server");
  await dialog(page).getByRole("button", { name: "Open Sync & server" }).click();
  await expect(page.getByTestId("settings-page")).toHaveAttribute("data-page", "sync");
});

test("K3: der Dialog der Workspace-Werkzeuge nennt die Google-Anmeldung des Servers; ein Schlüssel am Gerät sagt, was dem Server fehlt", async ({ page }) => {
  test.setTimeout(150_000);
  const url = "http://127.0.0.1:47998";
  await page.addInitScript((server) => {
    localStorage.setItem("based.ai", "true");
    localStorage.setItem("based.sync", JSON.stringify({ url: server, token: "test" }));
  }, url);
  await page.routeWebSocket("ws://127.0.0.1:47998/**", () => {});
  await page.route(url + "/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.includes("/wait")) await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.fulfill({ headers: { "access-control-allow-origin": "*" },
      json: path.endsWith("/sources/google/client") ? { configured: true }
        : path.endsWith("/gmail/config") ? { configured: true, contactsAvailable: true, includeContacts: false, workspaceServices: [] }
        : path.endsWith("/agents/v1/providers") ? { providers: [{ id: "anthropic", name: "Anthropic", ready: false, summary: "No API key on this server", fix: "ANTHROPIC_API_KEY" }] }
        : path.endsWith("/sync/v2/pull") ? { records: [], deletions: [], more: false, next: 0 }
        : path.includes("/wait") ? { seq: 1, events: [] } : { accounts: [] } });
  });
  await page.goto("/#connections");
  await page.getByTestId("connections").waitFor({ timeout: 120_000 });
  await page.getByRole("button", { name: "Connect Google Workspace tools" }).click();
  const hint = dialog(page).getByTestId("google-server-client");
  await expect(hint).toContainText("Your Based server already has a Google sign-in set up, the one Gmail uses.");
  await expect(hint).toContainText("Only Drive signs in on this device.");
  await hint.getByRole("button", { name: "Use the server sign-in" }).click();
  await expect(dialog(page).getByTestId("mail-google-form")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);

  // Ein API-Schlüssel liegt am Gerät: die Zeile sagt, dass die Agenten am Server ihren eigenen brauchen.
  await page.getByRole("button", { name: "Connect Anthropic" }).click();
  await dialog(page).getByRole("button", { name: "Edit server or enter model IDs" }).click();
  await dialog(page).getByLabel("API key").fill("sk-test-key");
  await dialog(page).getByLabel("Models").fill("model-a");
  await dialog(page).getByRole("button", { name: "Save" }).click();
  const row = page.getByTestId("connections-models").getByRole("listitem", { name: "Anthropic" });
  await expect(row.getByTestId("connection-detail")).toContainText("this device only, agents on your server need their own key");
  await expect(page.getByTestId("connections")).not.toContainText("sk-test-key");
});

for (const theme of ["light", "dark"] as const) {
  test(`Marktplatz in drei Größen ohne Überlauf, Zeilen vollständig lesbar (${theme})`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    for (const size of SIZES) {
      await page.setViewportSize(size);
      await open(page);
      await search(page).fill("google");
      await expect(offers(page)).toHaveCount(6);
      const root = page.getByTestId("connections");
      expect(await root.evaluate((el) => el.scrollWidth - el.clientWidth), `${size.width}`).toBeLessThanOrEqual(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${size.width}`).toBeLessThanOrEqual(1);
      // Jeder Knopf einer Zeile liegt im Fenster und in seiner Zeile.
      for (const row of await offers(page).all()) {
        const box = (await row.boundingBox())!;
        const button = (await row.getByRole("button").boundingBox())!;
        expect(button.x + button.width, `${size.width}`).toBeLessThanOrEqual(box.x + box.width + 1);
        expect(button.x + button.width, `${size.width}`).toBeLessThanOrEqual(size.width);
        expect(button.height).toBeGreaterThanOrEqual(24);
        // Der Zweck passt in eine Zeile, ohne dass etwas abgeschnitten wird.
        expect(await row.locator(".conn-purpose").evaluate((el) => el.scrollWidth - el.clientWidth), `${size.width} ${await row.getAttribute("aria-label")}`).toBeLessThanOrEqual(1);
      }
      await search(page).fill("");
    }
  });
}

test.describe("gegen den echten Server mit nachgestelltem IMAP, SMTP und CalDAV", () => {
  let child: ChildProcess | undefined;
  let stack: Stack;
  test.describe.configure({ mode: "serial" });

  test.beforeAll(async ({ baseURL }) => {
    child = fork("test/real-stack.ts", ["--web", baseURL!, "--mails", "5"], {
      cwd: fileURLToPath(new URL("../../server", import.meta.url)), execArgv: ["--import", "tsx"],
    });
    stack = await new Promise<Stack>((resolve, reject) => {
      child!.once("message", (m) => resolve(m as Stack));
      child!.once("error", reject);
      child!.once("exit", (code) => reject(new Error("Stack beendet " + code)));
    });
  });
  test.afterAll(() => { child?.kill(); });

  async function connect(page: Page) {
    await page.goto("/");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Sync & server" }).click();
    await page.getByLabel("Server URL").fill(stack.server);
    await page.getByLabel("Token").fill(stack.token);
    await page.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
    await page.keyboard.press("Escape");
    await open(page);
  }

  /** Ein Port, auf dem sicher niemand lauscht: kurz belegen und wieder freigeben. */
  async function deadPort(): Promise<number> {
    const { createServer } = await import("node:net");
    return await new Promise((resolve) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const { port } = s.address() as { port: number }; s.close(() => resolve(port)); }); });
  }

  test("Kalenderkonto, Mailkonto und ein eigener MCP-Server: Fehler als Sätze, danach klar, wo es wirkt", async ({ page }) => {
    test.setTimeout(180_000);
    await connect(page);
    const dead = await deadPort();

    // ── Kalenderkonto (CalDAV) ────────────────────────────────────────────────────────────────────────────────────
    await page.getByRole("button", { name: "Connect Other calendar account" }).click();
    const d = dialog(page);
    await expect(d).toContainText("Inviting guests and deleting events always ask you first.");
    await d.getByLabel("Server address").fill(stack.caldav);
    await d.getByLabel("User name").fill(stack.user);
    await d.getByLabel("Password").fill("wrong");
    await d.getByRole("button", { name: "Connect calendar" }).click();
    await expect(d).toContainText("The calendar server did not accept the name or password.");
    // Server nicht erreichbar: ein Satz mit dem, was zu prüfen ist – kein „(fetch failed)“.
    await d.getByLabel("Server address").fill(`http://127.0.0.1:${dead}/`);
    await d.getByLabel("Password").fill(stack.password);
    await d.getByRole("button", { name: "Connect calendar" }).click();
    await expect(d).toContainText("The calendar server could not be reached.", { timeout: 20_000 });
    await expect(d).not.toContainText("fetch failed");
    await d.getByLabel("Server address").fill(stack.caldav);
    await d.getByRole("button", { name: "Connect calendar" }).click();
    await expect(d).toHaveCount(0, { timeout: 20_000 });
    await expect(toast(page)).toContainText("It now works in Calendar and Home.");
    await expect(page.getByTestId("connection").first()).toHaveAttribute("aria-current", "true");
    await expect(page.locator('[data-row="add:caldav:other"]').getByTestId("offer-state")).toContainText("Connected");

    // ── Mailkonto (IMAP/SMTP) mit demselben Login ─────────────────────────────────────────────────────────────────
    await page.getByRole("button", { name: "Connect Other email account" }).click();
    await d.getByLabel("Email address").fill(stack.user);
    await d.getByRole("button", { name: "Continue" }).click();
    const ports = d.getByRole("textbox", { name: "Port" }).or(d.getByRole("spinbutton", { name: "Port" }));
    await d.getByRole("textbox", { name: "IMAP server" }).fill("127.0.0.1");
    await ports.nth(0).fill(String(stack.imap));
    await d.getByRole("textbox", { name: "SMTP server" }).fill("127.0.0.1");
    await ports.nth(1).fill(String(stack.smtp));
    await d.getByLabel("Password").fill("wrong");
    await d.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(d).toContainText("Incoming mail (IMAP): the password was rejected.", { timeout: 20_000 });
    await d.getByLabel("Password").fill(stack.password);
    await ports.nth(0).fill(String(dead));
    await d.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(d).toContainText("refused the connection. Check the port.", { timeout: 20_000 });
    await ports.nth(0).fill(String(stack.imap));
    await d.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(d).toHaveCount(0, { timeout: 30_000 });
    await expect(toast(page)).toContainText(`Connected ${stack.user}. It now works in Mail.`);
    // Ein Login, eine Zeile: Mail und Kalender stehen zusammen, und beide Angebote gelten als verbunden.
    const account = page.getByTestId("connection").filter({ hasText: "Mail and Calendar" });
    await expect(account).toHaveCount(1);
    await expect(account).toHaveAttribute("aria-current", "true");
    await expect(page.locator('[data-row="add:mail"]').getByTestId("offer-state")).toContainText("Connected");
    await expect(page.locator('[data-row="add:caldav:other"]').getByTestId("offer-state")).toContainText("Connected");
    await account.getByTestId("connection-menu").getByRole("button").click();
    await expect(page.getByRole("menuitem", { name: "Remove" })).toBeVisible();
    await page.keyboard.press("Escape");

    // ── Eigener MCP-Server mit falschem Token: der Hinweis behauptet nicht, es wirke schon ────────────────────────
    await page.getByRole("button", { name: "Connect Custom MCP server" }).click();
    await d.getByLabel("Name").fill("Based itself");
    await d.getByLabel("Server address").fill(stack.server + "/mcp");
    await d.getByLabel("Token").fill("wrong-token");
    await d.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(d).toHaveCount(0, { timeout: 30_000 });
    await expect(toast(page)).toContainText("The server did not accept the token.");
    await expect(toast(page)).not.toContainText("It now works in");
    const tool = page.getByTestId("connection").and(page.getByRole("listitem", { name: "Based itself", exact: true }));
    await expect(tool).toHaveAttribute("data-state", "reconnect");
    await expect(tool).toHaveAttribute("aria-current", "true");
    await expect(tool).toBeInViewport({ ratio: 0.9 });
  });
});
