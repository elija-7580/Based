// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Teilen nach außen, Etappe 6 (Entscheidung 3, 12.12.2026): Der Server bleibt im Tailnet; ein öffentliches Tor
// (eigener Port, davor Tailscale Funnel) lässt nur das Teilen durch. Das Share-Panel baut Links dann mit der
// öffentlichen Adresse und sagt, dass sie für alle aufgehen. Echter TS-Server mit --share-url und --share-port.
// Fotos (BASED_SCREENSHOTS=1, Chromium): docs/design/screens/web-share-gate-<theme>-<breite>.png.

const webPort = Number(process.env.BASED_E2E_PORT ?? 4173);
const TOKEN = "e2e-share-gate-token-0123456789";
const serverDir = fileURLToPath(new URL("../../server", import.meta.url));
let server: ChildProcess;
let dataDir: string;
let serverURL: string;
let gateURL: string;

test.beforeAll(async ({ browserName }) => {
  const port = 20_000 + webPort + 4300 + (browserName === "webkit" ? 100 : 0);
  serverURL = `http://127.0.0.1:${port}`;
  gateURL = `http://127.0.0.1:${port + 50}`;
  dataDir = mkdtempSync(join(tmpdir(), "based-e2e-share-gate-"));
  server = spawn("pnpm", ["exec", "tsx", "src/main.ts", "--db", join(dataDir, "based.sqlite"), "--port", String(port), "--host", "127.0.0.1", "--share-url", gateURL, "--share-port", String(port + 50)], {
    cwd: serverDir, env: { ...process.env, BASED_TOKEN: TOKEN, BASED_LOG_LEVEL: "warning", BASED_ALLOWED_ORIGINS: `http://localhost:${webPort}` }, stdio: ["ignore", "ignore", "inherit"], detached: true,
  });
  for (let i = 0; i < 150; i++) {
    try { if ((await fetch(`${serverURL}/health`)).ok && (await fetch(`${gateURL}/health`)).ok) return; } catch { /* startet noch */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("based-server did not start");
});

test.afterAll(async () => {
  if (server?.pid && server.exitCode === null) await new Promise<void>((r) => { server.once("exit", () => r()); try { process.kill(-server.pid!, "SIGTERM"); } catch { server.kill(); } setTimeout(r, 5000); });
  try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* /tmp */ }
});

for (const theme of ["light", "dark"] as const) {
  test(`Share-Panel: Links über das öffentliche Tor (${theme})`, async ({ page, browserName }) => {
    test.setTimeout(90_000);
    await page.addInitScript(([url, token, t]) => {
      if (!sessionStorage.getItem("share-gate-init")) { localStorage.setItem("based.sync", JSON.stringify({ url, token })); sessionStorage.setItem("share-gate-init", "1"); }
      localStorage.setItem("based.appearance", JSON.stringify({ theme: t }));
    }, [serverURL, TOKEN, theme] as const);
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.goto("/");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    const id = await page.evaluate(() => (globalThis as unknown as { __based: { client: { command: (c: unknown) => Promise<string> } } }).__based.client.command({ op: "createPage", title: "Offer for Acme" }));
    // Erst öffnen, wenn die Seite auf dem Server liegt (sonst meldet das Panel zu Recht „not on the server yet“)
    await expect.poll(async () => (await fetch(`${serverURL}/share/v1/pages/${id}`, { headers: { Authorization: `Bearer ${TOKEN}` } })).status, { timeout: 30_000 }).toBe(200);
    await page.goto(`/#page-${id}`);
    await page.getByRole("button", { name: /^Share/ }).first().click();
    const panel = page.getByTestId("share-panel");
    await expect(panel).not.toContainText("Couldn't update sharing");
    await expect(panel).toContainText(`Links open for anyone you send them to, through ${new URL(gateURL).host}.`);
    // Das Tor kennt keine Besitzer-Routen
    expect((await fetch(`${gateURL}/pages/v1`, { headers: { Authorization: `Bearer ${TOKEN}` } })).status).toBe(404);
    if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") {
      for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
        await page.setViewportSize(size);
        await page.waitForTimeout(300);
        await page.screenshot({ path: `../../docs/design/screens/web-share-gate-${theme}-${size.width}.png` });
      }
    }
  });
}
