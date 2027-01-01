// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Einmal anmelden, überall nutzen (22.12.2026): zwei Geräte (eigene Profile) am selben echten Based-Server. Was das
// erste verbindet, gilt auf dem zweiten ohne neue Eingabe, und kein Geheimnis kommt dort an.
// Fotos (BASED_SCREENSHOTS=1, Chromium): test-results/screens/konto-ueberall-<name>-<theme>-<breite>.png.
import { fork, type ChildProcess } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Browser, type Page } from "@playwright/test";

const screens = fileURLToPath(new URL("../test-results/screens", import.meta.url));
const SIZES = [[1280, 820], [900, 600], [1728, 1000]] as const;
let server: ChildProcess, at: { url: string; token: string };
const ask = (m: object) => new Promise<string[]>((r) => { server.once("message", (v: { seen: string[] }) => r(v.seen)); server.send(m); });

test.beforeEach(async ({ baseURL }) => {
  server = fork("test/shared-browser.ts", [baseURL!], { cwd: fileURLToPath(new URL("../../server", import.meta.url)), execArgv: ["--import", "tsx"] });
  at = await new Promise((resolve, reject) => { server.once("message", resolve); server.once("exit", () => reject(new Error("based-server did not start"))); });
});
test.afterEach(async () => { if (server.exitCode === null) await new Promise((r) => { server.once("exit", r); server.kill("SIGTERM"); }); });

/** Ein frisches Gerät, mit dem Server verbunden, auf der Seite Connections. */
async function device(browser: Browser, baseURL: string, theme: "light" | "dark" = "light") {
  const context = await browser.newContext({ baseURL, viewport: { width: 1280, height: 820 } });
  await context.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
  const page = await context.newPage();
  // Alles, was dieses Gerät je empfängt: das Token darf nirgends auftauchen.
  const received: string[] = [];
  page.on("response", (r) => { if (r.url().startsWith(at.url)) void r.text().then((t) => received.push(t), () => undefined); });
  await page.goto("/#prefs-sync");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.getByLabel("Server URL").fill(at.url);
  await page.getByLabel("Token").fill(at.token);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
  await go(page, "connections");
  return { page, received, close: () => context.close() };
}
const go = async (page: Page, id: string) => { await page.evaluate((h) => { location.hash = h; }, `#prefs-${id}`); await expect(page.getByTestId("settings-page")).toHaveAttribute("data-page", id); };

async function shots(page: Page, name: string, theme: string, browserName: string) {
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} ${theme} ${width}`).toBe(true);
    // Die Felder stehen in der Karte: Häkchen samt Satz sind in jeder Größe erreichbar und bleiben in ihr.
    const felder = page.getByTestId("connection-dialog");
    if (await felder.count()) {
      await felder.scrollIntoViewIfNeeded();
      expect(await felder.evaluate((el) => el.scrollWidth <= el.clientWidth), `${name} ${theme} ${width}: Felder`).toBe(true);
    }
    if (process.env.BASED_SCREENSHOTS && browserName === "chromium") {
      await page.waitForTimeout(250);
      await page.screenshot({ path: join(screens, `konto-ueberall-${name}-${theme}-${width}.png`) });
    }
  }
  await page.setViewportSize({ width: 1280, height: 820 });
}
const row = (page: Page, name: string) => page.getByTestId("connections").getByRole("listitem", { name });
const manage = async (page: Page, name: string, item: string) => { await row(page, name).getByRole("button", { name: "Manage" }).click(); await page.getByRole("menuitem", { name: item }).click(); };
const share = (page: Page) => page.getByTestId("connection-dialog").getByRole("checkbox", { name: "Use on all my devices" });

for (const theme of ["light", "dark"] as const) {
  test(`Werkzeug: am ersten Gerät verbunden, am zweiten sofort da, Token nur am Server (${theme})`, async ({ browser, baseURL, browserName }) => {
    test.setTimeout(120_000);
    const mac = await device(browser, baseURL!, theme);
    await mac.page.getByRole("button", { name: "Connect Custom MCP server" }).click();
    const form = mac.page.getByTestId("connection-dialog");
    await form.getByLabel("Name").fill("Tracker");
    await form.getByLabel("Server address").fill("https://tracker.example/mcp");
    await form.getByLabel("Token").fill("good");
    await expect(share(mac.page)).toBeChecked();
    await expect(form.getByText("Stored encrypted on this computer.", { exact: false })).toBeVisible();
    await shots(mac.page, "werkzeug", theme, browserName);
    await form.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(row(mac.page, "Tracker").getByTestId("connection-detail")).toHaveText("tracker.example · 2 tools · chat only · all devices");

    const phone = await device(browser, baseURL!, theme);
    await expect(row(phone.page, "Tracker").getByTestId("connection-state")).toHaveText("Connected");
    await expect(row(phone.page, "Tracker").getByTestId("connection-detail")).toHaveText("tracker.example · 2 tools · chat only · all devices");
    await shots(phone.page, "liste", theme, browserName);
    expect((await ask({})).every((s) => s === "tracker.example Bearer good")).toBe(true);
    expect(phone.received.length).toBeGreaterThan(0);
    expect(phone.received.join("\n")).not.toContain("good");

    // Der Dienst nimmt das Token nicht mehr an: am zweiten Gerät ein neues eintragen gilt auch am ersten.
    await ask({ token: "newer" });
    await manage(phone.page, "Tracker", "Test connection");
    await expect(row(phone.page, "Tracker").getByTestId("connection-state")).toHaveText("Not connected");
    await expect(phone.page.getByText("The server did not accept the token. Check it and try again.").last()).toBeVisible();
    await shots(phone.page, "abgelaufen", theme, browserName);
    await manage(phone.page, "Tracker", "Edit…");
    await phone.page.getByTestId("connection-dialog").getByLabel("Token").fill("newer");
    await phone.page.getByTestId("connection-dialog").getByRole("button", { name: "Save" }).click();
    await expect(row(phone.page, "Tracker").getByTestId("connection-state")).toHaveText("Connected");
    await mac.page.reload();
    await go(mac.page, "connections");
    await expect(row(mac.page, "Tracker").getByTestId("connection-state")).toHaveText("Connected");

    await manage(mac.page, "Tracker", "Remove");
    await expect(mac.page.getByRole("alertdialog").or(mac.page.getByRole("dialog"))).toContainText("on all your devices");
    await mac.page.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(row(mac.page, "Tracker")).toHaveCount(0);
    await expect.poll(async () => ((await (await fetch(at.url + "/connections/v1", { headers: { Authorization: "Bearer " + at.token } })).json()) as { connections: unknown[] }).connections.length).toBe(0);
    await mac.close(); await phone.close();
  });
}

test("ohne Häkchen bleibt es am Gerät und lässt sich später freigeben", async ({ browser, baseURL }) => {
  test.setTimeout(90_000);
  const mac = await device(browser, baseURL!);
  await mac.page.route("https://tracker.example/**", (r) => r.fulfill({ status: 401, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" }, body: "unauthorized" }));
  await mac.page.getByRole("button", { name: "Connect Custom MCP server" }).click();
  const form = mac.page.getByTestId("connection-dialog");
  await form.getByLabel("Name").fill("Tracker");
  await form.getByLabel("Server address").fill("https://tracker.example/mcp");
  await form.getByLabel("Token").fill("good");
  await form.getByText("Use on all my devices").click();
  await expect(share(mac.page)).not.toBeChecked();
  await form.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(row(mac.page, "Tracker").getByTestId("connection-state")).toHaveText("Not connected");
  expect(await ask({})).toEqual([]);
  await manage(mac.page, "Tracker", "Use on all my devices");
  await expect(row(mac.page, "Tracker").getByTestId("connection-detail")).toHaveText("tracker.example · 2 tools · chat only · all devices");
  await mac.close();
});

for (const theme of ["light", "dark"] as const) {
  test(`API-Schlüssel: am ersten Gerät eingetragen, der Chat am zweiten antwortet damit (${theme})`, async ({ browser, baseURL, browserName }) => {
    test.setTimeout(120_000);
    const mac = await device(browser, baseURL!, theme);
    await mac.page.getByRole("button", { name: /^Connect OpenAI( API)?$/ }).click();
    const form = mac.page.getByTestId("connection-dialog");
    await form.getByLabel("API key").fill("sk-shared-secret");
    await form.getByRole("button", { name: "Edit server or enter model IDs" }).click();
    await form.getByLabel("Models").fill("gpt-test");
    await expect(share(mac.page)).toBeChecked();
    await shots(mac.page, "schluessel", theme, browserName);
    await form.getByRole("button", { name: "Save", exact: true }).click();
    await expect(mac.page.getByTestId("connection-detail").filter({ hasText: "all devices" })).toBeVisible();
    // Eine Zeile je Anbieter, nicht noch eine für den Server.
    await expect(mac.page.getByTestId("connections-models").getByRole("listitem")).toHaveCount(1);

    const phone = await device(browser, baseURL!, theme);
    const detail = phone.page.getByTestId("connections-models").getByTestId("connection-detail");
    await expect(detail).toContainText("1 model");
    await expect(detail).toContainText("all devices");
    await phone.page.getByTestId("connections-models").getByRole("button", { name: "Manage" }).click();
    await phone.page.getByRole("menuitem", { name: "Edit…" }).click();
    await expect(phone.page.getByText("The key is on your Based server.", { exact: false })).toBeVisible();
    await shots(phone.page, "schluessel-zweites", theme, browserName);
    await phone.page.keyboard.press("Escape");
    await phone.page.goto("/#chat");
    const composer = phone.page.getByRole("textbox", { name: /message|ask/i }).first();
    await composer.fill("Hi");
    await composer.press("Enter");
    await expect(phone.page.getByText("Hello from the shared key.").first()).toBeVisible({ timeout: 20_000 });
    expect(await ask({})).toContain("api.openai.com Bearer sk-shared-secret");
    expect(phone.received.join("\n")).not.toContain("sk-shared-secret");
    await mac.close(); await phone.close();
  });
}

test("Kalender-Link: am ersten Gerät verbunden, am zweiten in der Liste, die Adresse bleibt am Server", async ({ browser, baseURL, browserName }) => {
  test.setTimeout(90_000);
  const ics = "BEGIN:VCALENDAR\r\nX-WR-CALNAME:Work\r\nEND:VCALENDAR";
  const mac = await device(browser, baseURL!), phone = await device(browser, baseURL!);
  await mac.page.evaluate((text) => { ((globalThis as { __based?: { calendarICS?: unknown } }).__based ??= {}).calendarICS = async () => text; }, ics);
  // Den Kalender selbst holt sonst der Server aus dem Netz.
  for (const d of [mac, phone]) await d.page.route("**/local/calendar/fetch", (r) => r.fulfill({ body: ics, headers: { "Access-Control-Allow-Origin": "*" } }));
  await mac.page.getByRole("button", { name: "Connect Google Calendar link" }).or(mac.page.getByRole("button", { name: /^Connect .*calendar link/i })).first().click();
  const form = mac.page.getByTestId("connection-dialog");
  await form.getByLabel("Calendar link").fill("https://calendar.google.com/calendar/ical/secret-address/basic.ics");
  await expect(share(mac.page)).toBeChecked();
  await shots(mac.page, "kalender", "light", browserName);
  await form.getByRole("button", { name: "Connect calendar" }).click();
  await expect(row(mac.page, "Work").getByTestId("connection-detail")).toContainText("all devices");
  await phone.page.reload();
  await go(phone.page, "connections");
  await expect(row(phone.page, "Work").getByTestId("connection-detail")).toContainText("calendar.google.com · read-only link · all devices");
  expect(phone.received.join("\n")).not.toContain("secret-address");
  await mac.close(); await phone.close();
});

for (const theme of ["light", "dark"] as const) {
  test(`Google Drive am Server: Dateien ohne Anmeldung am Gerät, Zugriff der Agenten für alle Geräte (${theme})`, async ({ browser, baseURL, browserName }) => {
    test.setTimeout(120_000);
    await ask({ drive: true });
    const mac = await device(browser, baseURL!, theme), phone = await device(browser, baseURL!, theme);
    await expect(row(mac.page, "Google Drive").getByTestId("connection-detail")).toContainText("all devices");
    await mac.page.goto("/#drive-cloud-google");
    await expect(mac.page.getByText("Offer Berlin.pdf")).toBeVisible();
    await expect(mac.page.getByText("Deals", { exact: true })).toBeVisible();
    await shots(mac.page, "drive-dateien", theme, browserName);
    await mac.page.getByRole("button", { name: "AI access · Read" }).click();
    const dialog = mac.page.getByRole("dialog", { name: "Google Drive access" });
    await expect(dialog).toContainText("Chat and permitted agents on all your devices and your server");
    await expect(dialog.getByText("All accessible folders")).toHaveCount(0);
    await dialog.getByText("Edit", { exact: true }).click();
    await expect(dialog).toContainText("You confirm each change.");
    await shots(mac.page, "drive-zugriff", theme, browserName);
    await dialog.getByRole("button", { name: "Save access" }).click();
    await expect(mac.page.getByRole("button", { name: "AI access · Edit" })).toBeVisible();

    await phone.page.goto("/#drive-cloud-google");
    await phone.page.reload();
    await expect(phone.page.getByText("Offer Berlin.pdf")).toBeVisible();
    await expect(phone.page.getByRole("button", { name: "AI access · Edit" })).toBeVisible();
    expect(await ask({})).toContain("www.googleapis.com Bearer good");
    expect([...mac.received, ...phone.received].join("\n")).not.toContain("Bearer good");
    await mac.close(); await phone.close();
  });
}

const openKDrive = async (page: Page) => { await page.evaluate(() => { location.hash = "#drive-cloud-kdrive"; }); await expect(page.getByTestId("drive-screen")).toBeVisible(); };
const fillKDrive = async (page: Page) => {
  await page.getByLabel("kDrive ID").fill("123456");
  await page.getByLabel("Infomaniak email").fill("me@example.org");
  await page.getByLabel("Application password").fill("app-secret");
};
const entry = (page: Page, name: string) => page.getByTestId("cloud-entry").filter({ hasText: name });

for (const theme of ["light", "dark"] as const) {
  test(`kDrive: einmal angemeldet, am zweiten Gerät da, für Agenten erst nach dem Schalter (${theme})`, async ({ browser, baseURL, browserName }) => {
    test.setTimeout(120_000);
    const mac = await device(browser, baseURL!, theme);
    await openKDrive(mac.page);
    await fillKDrive(mac.page);
    await expect(mac.page.getByRole("checkbox", { name: "Use on all my devices" })).toBeChecked();
    await shots(mac.page, "kdrive-anmelden", theme, browserName);
    await mac.page.getByLabel("Application password").fill("wrong");
    await mac.page.getByRole("button", { name: "Connect kDrive" }).click();
    await expect(mac.page.getByRole("alert").filter({ hasText: "did not accept the sign-in" })).toBeVisible();
    await mac.page.getByLabel("Application password").fill("app-secret");
    await mac.page.getByRole("button", { name: "Connect kDrive" }).click();
    await expect(entry(mac.page, "Offers")).toBeVisible();
    const agents = mac.page.getByRole("button", { name: "Let agents use it" });
    await expect(agents).toHaveAttribute("aria-pressed", "false");
    await expect(mac.page.getByText("Only you can browse this drive in Based.", { exact: false })).toBeVisible();
    await agents.click();
    await expect(agents).toHaveAttribute("aria-pressed", "true");
    await expect(mac.page.getByText("They ask you before they create or change one, and cannot delete any.", { exact: false })).toBeVisible();
    await shots(mac.page, "kdrive-agenten", theme, browserName);

    const phone = await device(browser, baseURL!, theme);
    await openKDrive(phone.page);
    await entry(phone.page, "Offers").click();
    await expect(entry(phone.page, "Berlin.md")).toBeVisible();
    expect(phone.received.length).toBeGreaterThan(0);
    expect(phone.received.join("\n")).not.toContain("app-secret");

    await mac.page.getByRole("button", { name: "Disconnect", exact: true }).click();
    const ask_ = mac.page.getByRole("alertdialog").or(mac.page.getByRole("dialog"));
    await expect(ask_).toContainText("on all your devices");
    await shots(mac.page, "kdrive-trennen", theme, browserName);
    await ask_.getByRole("button", { name: "Disconnect" }).click();
    await expect(mac.page.getByRole("button", { name: "Connect kDrive" })).toBeVisible();
    await phone.page.reload();
    await expect(phone.page.getByRole("button", { name: "Connect kDrive" })).toBeVisible();
    await mac.close(); await phone.close();
  });
}

test("kDrive nur an diesem Gerät zieht erst auf Klick zum Server um", async ({ browser, baseURL }) => {
  test.setTimeout(90_000);
  const mac = await device(browser, baseURL!);
  const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*, Authorization, Depth, Content-Type", "Access-Control-Allow-Methods": "PROPFIND, GET, PUT" };
  await mac.page.route("https://123456.connect.kdrive.infomaniak.com/**", (r) => r.request().method() === "OPTIONS" ? r.fulfill({ status: 204, headers: cors })
    : r.fulfill({ status: 207, headers: cors, contentType: "application/xml", body: '<d:multistatus xmlns:d="DAV:"><d:response><d:href>/Local.txt</d:href></d:response></d:multistatus>' }));
  await openKDrive(mac.page);
  await fillKDrive(mac.page);
  await mac.page.getByText("Use on all my devices").click();
  await mac.page.getByRole("button", { name: "Connect kDrive" }).click();
  await expect(entry(mac.page, "Local.txt")).toBeVisible();
  await expect(mac.page.getByRole("button", { name: "Let agents use it" })).toHaveCount(0);
  expect(await ask({})).toEqual([]);
  await mac.page.getByRole("button", { name: "Use on all my devices" }).click();
  await expect(entry(mac.page, "Offers")).toBeVisible();
  await expect(mac.page.getByRole("button", { name: "Let agents use it" })).toHaveAttribute("aria-pressed", "false");
  await mac.close();
});

test("Asana signs in through the server once, including after a canceled attempt", async ({ browser, baseURL }) => {
  test.setTimeout(60_000);
  const mac = await device(browser, baseURL!);
  try {
    let count = 0;
    await mac.page.context().route("https://app.asana.com/-/oauth_authorize**", async route => {
      const url = new URL(route.request().url()), params = url.searchParams;
      expect(params.get("client_id")).toBe("test-asana-app");
      expect(params.has("client_secret")).toBe(false);
      expect(params.get("code_challenge_method")).toBe("S256");
      expect(params.get("redirect_uri")).toBe(at.url + "/oauth/callback");
      const redirect = new URL(params.get("redirect_uri")!);
      redirect.searchParams.set("state", params.get("state")!);
      if (++count === 1) redirect.searchParams.set("error", "access_denied");
      else redirect.searchParams.set("code", "test-consent");
      await route.fulfill({ contentType: "text/html", body: `<script>location.replace(${JSON.stringify(redirect.href)})</script>` });
    });
    const page = mac.page;
    await page.getByRole("button", { name: "Connect Asana", exact: true }).click();
    const form = page.getByTestId("connection-dialog");
    const submit = form.getByRole("button", { name: "Sign in with Asana" });
    await expect(submit).toBeEnabled();
    await expect(form.locator("input:not([type=checkbox])")).toHaveCount(0);
    await share(page).uncheck();
    await expect(form.getByRole("button", { name: "Set up Asana manually" })).toBeVisible();
    await share(page).check();
    await submit.click();
    await expect(form.getByRole("alert")).toContainText("cancelled");
    await expect(page.getByTestId("connection").filter({ hasText: "Asana" })).toHaveCount(0);
    const list = await fetch(at.url + "/connections/v1", { headers: { Authorization: "Bearer " + at.token } });
    expect(await list.json()).toMatchObject({ connections: [] });
    await submit.click();
    await expect(row(page, "Asana").getByTestId("connection-state")).toHaveText("Connected", { timeout: 15_000 });
    await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced");
    const phone = await device(browser, baseURL!, "dark");
    try {
      await expect(row(phone.page, "Asana").getByTestId("connection-detail")).toContainText("2 tools · chat only · all devices");
      expect(count).toBe(2);
      await ask({ token: "revoked" });
      await manage(page, "Asana", "Test connection");
      await expect(row(page, "Asana").getByTestId("connection-state")).not.toHaveText("Connected");
      await manage(page, "Asana", "Sign in again");
      await expect(row(page, "Asana").getByTestId("connection-state")).toHaveText("Connected", { timeout: 15_000 });
      expect(count).toBe(3);
      expect([...mac.received, ...phone.received].join("\n")).not.toMatch(/test-asana-(secret|access|refresh)/);
    } finally { await phone.close(); }
  } finally { await mac.close(); }
});
