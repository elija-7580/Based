// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page, type Route } from "@playwright/test";

// Plan „Based benutzbar machen“, Etappe 2 (12.12.2026): ein Konto je Anbieter. iCloud mit einem App-Passwort verbinden
// legt Mail und Kalender an; Connections zeigt beides als eine Zeile, Remove nimmt beides weg. Der Server ist eine
// Attrappe hinter page.route (die echten Routen prüft apps/server/test/accounts.test.ts).
// Fotos (BASED_SCREENSHOTS=1, Chromium): test-results/screens/web-connections-account-<theme>-<breite>.png.

const SERVER = "http://based-server.test";
const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }];

function fakeServer(page: Page) {
  const state = { mailEdits: 0, mail: [] as Record<string, unknown>[], calendars: [] as Record<string, unknown>[], posted: [] as unknown[] };
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  void page.route(`${SERVER}/**`, async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const method = req.method();
    if (method === "POST" && path === "/accounts/v1") {
      const body = req.postDataJSON() as { email: string; password: string };
      state.posted.push(body);
      if (body.password !== "app-pw") return json(route, { provider: "iCloud", mail: { ok: false, error: "The password was rejected." }, calendar: { ok: false, error: "Use an app-specific password." }, error: "The password was rejected." }, 422);
      state.mail.push({ id: "m1", name: "iCloud", email: body.email, user: body.email, state: "connected", unread: 0, imap: { host: "imap.mail.me.com", port: 993, secure: true }, smtp: { host: "smtp.mail.me.com", port: 587, secure: false } });
      state.calendars.push({ id: "c1", name: "iCloud", user: body.email, server: "https://caldav.icloud.com/" });
      return json(route, { provider: "iCloud", mail: { ok: true, id: "m1" }, calendar: { ok: true, id: "c1" } }, 201);
    }
    if (method === "GET" && path === "/mail/v1/accounts") return json(route, { accounts: state.mail });
    if (method === "DELETE" && path.startsWith("/mail/v1/accounts/")) { state.mail = []; return json(route, { ok: true }); }
    if (method === "PATCH" && path === "/mail/v1/accounts/m1") { state.mailEdits++; return json(route, { account: state.mail[0] }); }
    if (method === "POST" && path === "/calendar/v1/accounts") {
      const { name, user, server } = req.postDataJSON() as Record<string, string>;
      if (req.postDataJSON().password === "rejected") return json(route, { error: "Use an app-specific password." }, 422);
      state.posted.push(req.postDataJSON());
      const account = { id: "c1", name, user, server };
      state.calendars.push(account);
      return json(route, { account, calendars: 2 }, 201);
    }
    if (method === "GET" && path === "/calendar/v1/accounts") return json(route, { accounts: state.calendars });
    if (method === "DELETE" && path.startsWith("/calendar/v1/accounts/")) { state.calendars = []; return json(route, { ok: true }); }
    if (method === "GET" && path === "/calendar/v1/events") return json(route, { calendars: [], events: [] });
    if (method === "GET" && path === "/mail/v1/folders") return json(route, { folders: [] });
    if (method === "GET" && path === "/mail/v1/threads") return json(route, { threads: [], total: 0 });
    if (method === "GET" && path === "/mail/v1/wait") { await new Promise((r) => setTimeout(r, 1000)); return json(route, { changed: false }); }
    return json(route, { error: "not here" }, 404);
  });
  return state;
}

async function open(page: Page, theme: "light" | "dark") {
  await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
  await page.goto("/#prefs-connections");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.evaluate((url) => (globalThis as unknown as { __basedLocalServerTest(p: unknown): void }).__basedLocalServerTest({ status: "running", url, token: "t" }), SERVER);
  await expect(page.getByTestId("connections")).toBeVisible();
}

for (const theme of ["light", "dark"] as const) {
  test(`iCloud: ein App-Passwort für Mail und Kalender, eine Zeile, Remove nimmt beides (${theme})`, async ({ page, browserName }) => {
    const server = fakeServer(page);
    await page.setViewportSize(SIZES[0]!);
    await open(page, theme);
    await page.getByRole("button", { name: "Connect iCloud Mail and Calendar", exact: true }).click();
    const dialog = page.getByTestId("connection-dialog");
    await expect(dialog.getByText("Sending mail, inviting guests and deleting events always ask you first.", { exact: false })).toBeVisible();
    await expect(dialog.getByRole("link", { name: /app-specific password/i })).toBeVisible();
    // Zeichen für Zeichen tippen: bei „me@“ fiel die Seite leer (accountPlan ohne Domain), fill() hatte das verdeckt.
    await dialog.getByLabel("Email address").pressSequentially("me@icloud.com");
    await expect(dialog.getByText("Sending mail, inviting guests and deleting events always ask you first.", { exact: false })).toBeVisible();
    await dialog.getByLabel("App password").fill("wrong");
    await dialog.getByRole("button", { name: "Connect account" }).click();
    // der Dialog sagt den Fehler zusätzlich für Screenreader an (Live-Region): einmal sichtbar im Formular
    await expect(dialog.locator("form").getByText("The password was rejected.")).toBeVisible();
    await dialog.getByLabel("App password").fill("app-pw");
    await dialog.getByRole("button", { name: "Connect account" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText("Connected iCloud mail and calendar.")).toBeVisible();
    expect(server.posted).toHaveLength(2);

    // Eine Zeile für beide Dienste
    const rows = page.getByTestId("connection").filter({ hasText: "me@icloud.com" });
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("Mail and Calendar");
    if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") {
      for (const size of SIZES) {
        await page.setViewportSize(size);
        await page.mouse.move(0, 0);
        await page.waitForTimeout(400);
        await page.screenshot({ path: `test-results/screens/web-connections-account-${theme}-${size.width}.png` });
      }
      await page.setViewportSize(SIZES[0]!);
    }
    for (const size of SIZES) {
      await page.setViewportSize(size);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    }
    await page.setViewportSize(SIZES[0]!);

    // Remove nimmt Mail und Kalender weg (nach Rückfrage)
    await rows.first().hover();
    await rows.first().getByRole("button", { name: "Manage" }).click();
    await page.getByRole("menuitem", { name: "Remove" }).click();
    await page.getByRole("alertdialog", { name: "Remove iCloud?" }).getByRole("button", { name: "Remove" }).click();
    await expect(page.getByTestId("connection").filter({ hasText: "me@icloud.com" })).toHaveCount(0);
    expect(server.mail).toEqual([]);
    expect(server.calendars).toEqual([]);
  });
}

// Elijá, 28.12.2026 („calendar funktioniert nicht“): iCloud stand als „Connected“ da, verbunden war nur die Mail, und ein
// neues Passwort unter „Manage“ änderte daran nichts. Die Zeile sagt jetzt, was fehlt, und verbindet es dort.
for (const theme of ["light", "dark"] as const) {
  test(`iCloud nur mit Mail: die Zeile nennt den fehlenden Kalender und verbindet ihn (${theme})`, async ({ page, browserName }) => {
    const server = fakeServer(page);
    server.mail.push({ id: "m1", name: "me@icloud.com", email: "me@icloud.com", user: "me@icloud.com", state: "connected", unread: 0, imap: { host: "imap.mail.me.com", port: 993, secure: true }, smtp: { host: "smtp.mail.me.com", port: 587, secure: false } });
    await page.setViewportSize(SIZES[0]!);
    await open(page, theme);
    const row = page.getByTestId("connection").filter({ hasText: "me@icloud.com" });
    await expect(row.getByTestId("connection-detail")).toContainText("Mail · ");
    await expect(row.getByTestId("connection-detail")).toContainText("Calendar not connected");
    await expect(page.getByTestId("offer-state").filter({ hasText: "me@icloud.com (mail only)" })).toBeVisible();
    const photo = async (name: string) => {
      if (process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium") return;
      for (const size of SIZES) {
        await page.setViewportSize(size);
        await page.mouse.move(0, 0);
        await page.waitForTimeout(400);
        await page.screenshot({ path: `test-results/screens/web-connections-${name}-${theme}-${size.width}.png` });
      }
      await page.setViewportSize(SIZES[0]!);
    };
    await photo("mail-only");
    await row.getByRole("button", { name: "Connect calendar for me@icloud.com" }).click();
    const form = page.getByTestId("connection-dialog");
    await expect(row.getByTestId("connection-state")).toHaveText("Mail only");
    await expect(form.getByLabel("Apple ID")).toHaveValue("me@icloud.com");
    await expect(form.getByText(/Your mailbox and its password stay unchanged/)).toBeVisible();
    await expect(form.getByLabel("App-specific password")).toBeFocused();
    for (const size of SIZES) {
      await page.setViewportSize(size);
      const [field, line] = await Promise.all([form.getByLabel("App-specific password").boundingBox(), row.boundingBox()]);
      expect(field!.x + field!.width, `${size.width}: Feld bleibt in der Zeile`).toBeLessThanOrEqual(line!.x + line!.width);
    }
    await page.setViewportSize(SIZES[0]!);
    await photo("mail-only-form");
    await form.getByLabel("Apple ID").fill("different@example.org");
    await form.getByLabel("App-specific password").fill("rejected");
    await form.getByRole("button", { name: "Connect calendar" }).click();
    await expect(form.getByText("Use an app-specific password.")).toBeVisible();
    await expect(form.getByLabel("Apple ID")).toHaveValue("different@example.org");
    await form.getByLabel("Apple ID").fill("me@icloud.com");
    await form.getByLabel("App-specific password").fill("app-pw");
    await form.getByRole("button", { name: "Connect calendar" }).click();
    await expect(page.getByText("Connected iCloud with 2 calendars.", { exact: false })).toBeVisible();
    expect(server.mailEdits).toBe(0);
    expect(server.posted).toEqual([{ name: "iCloud", server: "https://caldav.icloud.com/", user: "me@icloud.com", password: "app-pw" }]);
    await expect(row).toHaveCount(1);
    await expect(row.getByTestId("connection-detail")).toContainText("Mail and Calendar");
    await expect(row.getByRole("button", { name: /Connect calendar/ })).toHaveCount(0);
  });
}

// Codex-Review F19/R7 (13.12.2026): auch „Add account“ in Mail nimmt für iCloud und Fastmail den einen Weg – eine
// Anmeldung legt Mail und Kalender an, statt nur Mail (und den Kalender später noch einmal unter Connections).
test("Mail: „Add account“ mit iCloud-Adresse verbindet Mail und Kalender mit einer Anmeldung", async ({ page }) => {
  const server = fakeServer(page);
  await page.setViewportSize(SIZES[0]!);
  await open(page, "light");
  await page.goto("/#mail");
  await page.evaluate((url) => (globalThis as unknown as { __basedLocalServerTest(p: unknown): void }).__basedLocalServerTest({ status: "running", url, token: "t" }), SERVER);
  await page.getByRole("button", { name: "Add account" }).first().click();
  const dialog = page.getByTestId("mail-account-dialog");
  await dialog.getByLabel("Email address").fill("me@icloud.com");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("mail-preset-note")).toContainText("also connects your iCloud calendars");
  await dialog.getByLabel("App password").fill("wrong");
  await page.keyboard.press("Enter");
  await expect(dialog.getByText("The password was rejected.")).toBeVisible();
  await dialog.getByLabel("App password").fill("app-pw");
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("Connected iCloud mail and calendar.")).toBeVisible();
  expect(server.posted).toEqual([{ email: "me@icloud.com", password: "wrong", provider: "auto" }, { email: "me@icloud.com", password: "app-pw", provider: "auto" }]);
  expect(server.calendars).toHaveLength(1);
});

// Elijá, 25. 12. 2026: „anmeldung geht nicht“ (Infomaniak Mail). Das Formular verlangte „das Passwort der Adresse“;
// Infomaniak will ein Gerätepasswort. Hinweis, Link und Ablehnung nennen jetzt denselben nächsten Schritt.
test("Infomaniak Mail: Gerätepasswort mit Weg dorthin, auch bei eigener Domain; die Ablehnung steht am Feld", async ({ page, browserName }) => {
  fakeServer(page);
  const reason = "Incoming mail (IMAP): the password was rejected. Infomaniak needs a device password for this address: in the Infomaniak Manager open Mail Service → your domain → the address → Devices → Add a device, then paste the new password here.";
  let sent: { imap?: { host: string } } = {};
  await page.route(`${SERVER}/mail/v1/accounts*`, (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    sent = route.request().postDataJSON() as typeof sent;
    return route.fulfill({ status: 422, contentType: "application/json", body: JSON.stringify({ error: reason, field: "password" }) });
  });
  await page.setViewportSize(SIZES[0]!);
  await open(page, "light");
  await page.getByRole("button", { name: "Connect Infomaniak Mail", exact: true }).click();
  const form = page.getByTestId("connection-dialog");
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await form.getByLabel("Email address").fill("hello@example.org");
  await form.getByRole("button", { name: "Continue" }).click();
  await expect(form.getByTestId("mail-preset-note")).toContainText("Mail Service → your domain → this address → Devices → Add a device");
  await expect(form.getByTestId("mail-preset-note")).not.toContainText("app password");
  await expect(form.getByRole("link", { name: "Open Infomaniak Manager" })).toHaveAttribute("href", "https://manager.infomaniak.com/");
  await form.getByLabel("Device password").fill("account-password");
  await form.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(form.getByText(reason)).toBeVisible();
  expect(sent.imap?.host).toBe("mail.infomaniak.com");
  if (process.env.BASED_SCREENSHOTS && browserName === "chromium") {
    await form.getByLabel("Email address").scrollIntoViewIfNeeded();
    await page.screenshot({ path: "test-results/screens/web-connections-infomaniak-light-1280.png" });
  }
});
