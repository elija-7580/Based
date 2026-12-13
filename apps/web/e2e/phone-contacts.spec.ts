// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Telefonregister fürs iPhone (13.12.2026): Customers → Import and export → „Contacts on your iPhone…“ zeigt den
// QR-Code aufs CardDAV-Profil des Servers und die Daten für die Hand-Einrichtung. Echter TS-Server.
// Fotos (BASED_SCREENSHOTS=1, Chromium): docs/design/screens/web-phone-contacts-<theme>-<breite>.png.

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
    await page.getByRole("button", { name: "Import and export" }).click();
    await page.getByRole("menuitem", { name: /Contacts on your iPhone/ }).click();
    const dialog = page.getByTestId("phone-dialog");
    await expect(dialog.getByTestId("phone-qr")).toBeVisible();
    await expect(dialog.getByLabel("User name")).toHaveValue("based");
    await expect(dialog.getByLabel("Server")).toHaveValue(/\/carddav\/principal\/$/);
    // die Person kommt per Sync auf den Server; der Zähler zählt, was dort liegt
    await expect(dialog.getByTestId("phone-count")).toContainText(/(person|people) with a phone number or email/);
    if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") {
      for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
        await page.setViewportSize(size);
        await page.waitForTimeout(300);
        await page.screenshot({ path: `../../docs/design/screens/web-phone-contacts-${theme}-${size.width}.png` });
      }
    }
  });
}
