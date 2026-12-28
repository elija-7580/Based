// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { areaMore } from "./area-more.js";
import { expect, test } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Telefonregister fürs iPhone (13.12.2026): Customers → Import and export → „Contacts on your iPhone…“ zeigt den
// QR-Code aufs CardDAV-Profil des Servers und die Daten für die Hand-Einrichtung. Echter TS-Server.
// Fotos (BASED_SCREENSHOTS=1, Chromium): test-results/screens/web-phone-contacts-<theme>-<breite>.png.

const webPort = Number(process.env.BASED_E2E_PORT ?? 4173);
const TOKEN = "e2e-phone-contacts-token-0123456789";
const serverDir = fileURLToPath(new URL("../../server", import.meta.url));
let server: ChildProcess;
let dataDir: string;
let serverURL: string;

test.beforeAll(async ({ browserName }) => {
  const port = 20_000 + webPort + 900 + (browserName === "webkit" ? 20 : 0);
  serverURL = `http://127.0.0.1:${port}`;
  dataDir = mkdtempSync(join(tmpdir(), "based-e2e-phone-"));
  server = spawn("pnpm", ["exec", "tsx", "src/main.ts", "--db", join(dataDir, "based.sqlite"), "--port", String(port), "--host", "127.0.0.1"], {
    cwd: serverDir, env: { ...process.env, BASED_TOKEN: TOKEN, BASED_LOG_LEVEL: "warning", BASED_ALLOWED_ORIGINS: `http://localhost:${webPort}` }, stdio: ["ignore", "ignore", "inherit"], detached: true,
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

for (const theme of ["light", "dark"] as const) {
  test(`Kontakte aufs iPhone: QR-Code und Zugangsdaten (${theme})`, async ({ page, browserName }) => {
    test.setTimeout(90_000);
    await page.addInitScript(([url, token, t]) => {
      if (!sessionStorage.getItem("phone-init")) { localStorage.setItem("based.sync", JSON.stringify({ url, token })); sessionStorage.setItem("phone-init", "1"); }
      localStorage.setItem("based.appearance", JSON.stringify({ theme: t }));
    }, [serverURL, TOKEN, theme] as const);
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.goto("/");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await page.evaluate(() => (globalThis as unknown as { __based: { client: { customers: (q: unknown) => Promise<unknown> } } }).__based.client.customers({ op: "createContact", name: "Anna Berger", email: "anna@berger.at", phone: "+43 660 1234567" }));
    await page.goto("/#customers-people");
    await expect(page.getByTestId("customers-screen")).toHaveAttribute("data-loaded", "");
    await areaMore(page);
    await page.getByRole("menuitem", { name: /Contacts on your phone/ }).click();
    const dialog = page.getByTestId("phone-dialog");
    // Abgleich mit iCloud (14.12.): ohne Konto unter Connections ein Weg dorthin
    await expect(dialog.getByTestId("phone-sync-empty")).toContainText("Add your iCloud account under Connections");
    await expect(dialog.getByRole("button", { name: "Add iCloud…" })).toBeVisible();
    // das nur lesbare Adressbuch über Tailscale liegt eingeklappt darunter
    await dialog.getByRole("button", { name: "Without iCloud: read-only address book…" }).click();
    await expect(dialog.getByTestId("phone-qr")).toBeVisible();
    await expect(dialog.getByLabel("User name")).toHaveValue("based");
    await expect(dialog.getByLabel("Server")).toHaveValue(/\/carddav\/principal\/$/);
    // die Person kommt per Sync auf den Server; der Zähler zählt, was dort liegt
    await expect(dialog.getByTestId("phone-count")).toContainText(/(person|people) with a phone number or email/);
    if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") {
      await dialog.getByTestId("phone-readonly").scrollIntoViewIfNeeded();
      for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
        await page.setViewportSize(size);
        await page.waitForTimeout(300);
        await page.screenshot({ path: `test-results/screens/web-phone-contacts-${theme}-${size.width}.png` });
      }
    }
  });
}

test("Kontakte-Abgleich: „Add iCloud…“ öffnet Connections mit dem iCloud-Formular", async ({ page }) => {
  test.setTimeout(90_000);
  await page.addInitScript(([url, token]) => {
    if (!sessionStorage.getItem("phone-init")) { localStorage.setItem("based.sync", JSON.stringify({ url, token })); sessionStorage.setItem("phone-init", "1"); }
  }, [serverURL, TOKEN] as const);
  await page.goto("/#customers-people");
  await expect(page.getByTestId("customers-screen")).toHaveAttribute("data-loaded", "");
  await areaMore(page);
  await page.getByRole("menuitem", { name: /Contacts on your phone/ }).click();
  await page.getByTestId("phone-dialog").getByRole("button", { name: "Add iCloud…" }).click();
  await expect(page.getByTestId("phone-dialog")).toHaveCount(0);
  // Die Felder für iCloud stehen auf der Seite Connections, kein Fenster.
  await expect(page.getByTestId("connection-dialog")).toHaveAccessibleName(/iCloud/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) {
  test(`Kontakte-Abgleich: Konto an, Stand und Zurückhalten von Löschungen (${theme})`, async ({ page, browserName }) => {
    test.setTimeout(90_000);
    // Ein echtes iCloud-Konto gibt es im Test nicht: die Antworten des Servers stehen hier fest (Server-Test: apps/server/test/contacts-sync.test.ts).
    let account = { id: "acc1", name: "iCloud", user: "me@icloud.com", enabled: false, linked: 0 } as Record<string, unknown>;
    await page.route("**/contacts/v1/sync**", async (route) => {
      const req = route.request();
      if (req.method() === "PUT") account = { ...account, enabled: true, book: "card", linked: 214, lastRunMs: Date.now(), report: { added: 187, updated: 0, archived: 0, addedOnPhone: 26, updatedOnPhone: 0, deletedOnPhone: 0, linked: 27 } };
      if (req.method() === "POST") account = { ...account, error: "40 contacts disappeared at once. Nothing was deleted; confirm to apply.", report: { added: 0, updated: 0, archived: 0, addedOnPhone: 0, updatedOnPhone: 0, deletedOnPhone: 0, linked: 0, held: { inBased: 40, onPhone: 0 } } };
      await route.fulfill({ json: req.method() === "GET" ? { accounts: [account] } : account });
    });
    await page.addInitScript(([url, token, t]) => {
      if (!sessionStorage.getItem("phone-init")) { localStorage.setItem("based.sync", JSON.stringify({ url, token })); sessionStorage.setItem("phone-init", "1"); }
      localStorage.setItem("based.appearance", JSON.stringify({ theme: t }));
    }, [serverURL, TOKEN, theme] as const);
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.goto("/#customers-people");
    await expect(page.getByTestId("customers-screen")).toHaveAttribute("data-loaded", "");
    await areaMore(page);
    await page.getByRole("menuitem", { name: /Contacts on your phone/ }).click();
    const dialog = page.getByTestId("phone-dialog");
    await expect(dialog.getByTestId("phone-sync-status")).toHaveText("Off");
    await dialog.getByRole("button", { name: "Turn on" }).click();
    await expect(dialog.getByTestId("phone-sync-status")).toHaveText(/^214 people in step · synced just now$/);
    await expect(dialog.getByTestId("phone-sync-report")).toHaveText("Last change: 187 contacts came from your phone, 26 people went to your phone.");
    if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") {
      for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
        await page.setViewportSize(size);
        await page.waitForTimeout(300);
        await page.screenshot({ path: `test-results/screens/web-phone-sync-${theme}-${size.width}.png` });
      }
    }
    await dialog.getByRole("button", { name: "Sync now" }).click();
    await expect(dialog.getByTestId("phone-sync-error")).toContainText("40 contacts disappeared at once");
    await expect(dialog.getByRole("button", { name: "Apply deletions" })).toBeVisible();
  });
}

test.describe("Kontakte auf dem Telefon", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  for (const theme of ["light", "dark"] as const) test(`Suche per Tipp öffnen und zur Kontaktliste zurückkehren - ${theme}`, async ({ page }) => {
    await page.addInitScript(([url, token, mode]) => {
      localStorage.setItem("based.sync", JSON.stringify({ url, token }));
      localStorage.setItem("based.appearance", JSON.stringify({ theme: mode }));
    }, [serverURL, TOKEN, theme] as const);
    await page.goto("/#customers-people");
    const people = page.getByTestId("customers-screen");
    await expect(people).toHaveAttribute("data-loaded", "");
    for (const size of [{ width: 390, height: 844 }, { width: 430, height: 932 }]) {
      await page.setViewportSize(size);
      const search = page.getByTestId("phone-search");
      await expect(search).toBeInViewport();
      await search.tap();
      const field = page.getByRole("combobox", { name: "Search pages", exact: true });
      await expect(field).toBeFocused();
      const close = page.getByRole("button", { name: "Close search" });
      await expect(close).toBeInViewport({ ratio: 1 });
      // Erst messen, wenn die Suche steht: beim Hereinfahren liegt sie auf Bruchteilen eines Pixels, und aus 44 wird 43,999998.
      await close.evaluate((button) => Promise.all(button.closest(".quick-find")!.getAnimations().map((animation) => animation.finished)));
      const target = await close.boundingBox();
      expect(target?.width).toBeGreaterThanOrEqual(44);
      expect(target?.height).toBeGreaterThanOrEqual(44);
      await close.tap();
      await expect(field).toHaveCount(0);
      await expect(people).toBeVisible();
      await expect(page).toHaveURL(/#customers-people$/);
    }
  });

  // Abnahme 22.12.2026 (I2, I4): am Handy nachschauen heißt auch anrufen. Die Zeilen der Liste waren 32 px hoch,
  // die Nummer stand erst unten im Formular, und einen Weg zum Wählen gab es nicht.
  test("Person nachschlagen: Zeile für den Daumen, Nummer oben, „Call“ wählt sie", async ({ page }) => {
    await page.addInitScript(([url, token]) => localStorage.setItem("based.sync", JSON.stringify({ url, token })), [serverURL, TOKEN] as const);
    // Anlegen, bevor die Liste aufgeht, und nicht neu laden: WebKit hat im flüchtigen Testprofil kein OPFS, ein
    // Neuladen gleich nach dem Anlegen verlöre dort den Workspace samt den beiden Personen.
    await page.goto("/");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await page.evaluate(async () => {
      const client = (globalThis as unknown as { __based: { client: { customers: (q: unknown) => Promise<unknown> } } }).__based.client;
      // Die Adresse ist so lang, dass die Nummer am Handy nicht mehr dahinter in die erste Zeile passt.
      await client.customers({ op: "createContact", name: "Lena Hofer", email: "lena.hofer@hofladen-am-see.example", phone: "+43 (664) 555 01-23" });
      await client.customers({ op: "createContact", name: "Ohne Nummer", email: "ohne@nummer.at" });
    });
    await page.goto("/#customers-people");
    const people = page.getByTestId("customers-screen");
    await expect(people).toHaveAttribute("data-loaded", "");
    const row = people.getByRole("button", { name: /Lena Hofer/ }).or(people.getByRole("link", { name: /Lena Hofer/ })).first();
    await expect(row).toBeVisible();
    expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await row.tap();
    const head = page.getByTestId("customer-screen");
    await expect(head).toContainText("+43 (664) 555 01-23");
    // Die Nummer bleibt beisammen: sie rückt als Ganzes in die nächste Zeile, statt nach „+43“ umzubrechen.
    const number = await head.locator(".cust-phone").evaluate((el) => ({ height: el.getBoundingClientRect().height, line: parseFloat(getComputedStyle(el).lineHeight) }));
    expect(number.height).toBeLessThan(number.line * 1.5);
    const call = head.getByRole("button", { name: "Call Lena Hofer" });
    await expect(call).toBeInViewport({ ratio: 1 });
    // Der Knopf wählt über tel: – Leerzeichen, Klammern und Striche gehören nicht in die Nummer.
    // Mitlesen lässt sich das Ziel nur, wo der Browser die Navigation API hat (Chromium); der Knopf ist überall derselbe.
    const watched = await page.evaluate(() => {
      const w = window as unknown as { __dialed?: string };
      const nav = (globalThis as unknown as { navigation?: EventTarget }).navigation;
      nav?.addEventListener("navigate", (e) => { const ev = e as Event & { destination: { url: string } }; if (ev.destination.url.startsWith("tel:")) { w.__dialed = ev.destination.url; e.preventDefault(); } });
      return !!nav;
    });
    if (watched) {
      await call.tap();
      await expect.poll(() => page.evaluate(() => (window as unknown as { __dialed?: string }).__dialed)).toBe("tel:+436645550123");
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    // Ohne Nummer gibt es nichts zu wählen.
    await page.goto("/#customers-people");
    await expect(people).toHaveAttribute("data-loaded", "");
    await people.getByRole("button", { name: /Ohne Nummer/ }).or(people.getByRole("link", { name: /Ohne Nummer/ })).first().tap();
    await expect(head).toContainText("ohne@nummer.at");
    await expect(head.getByRole("button", { name: /^Call / })).toHaveCount(0);
  });
});
