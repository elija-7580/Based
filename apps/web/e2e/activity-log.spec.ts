// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { act, openShell, part } from "./native-shell.js";

// Protokoll (24.12.2026) gegen einen echten TS-Server: Settings → Sync & server → „Activity log“. Einträge lesen,
// filtern, ältere nachladen, als CSV und JSON holen; dazu leer, abgelehnt, älterer Server und Server nicht erreichbar.

const webPort = Number(process.env.BASED_E2E_PORT ?? 4173);
const TOKEN = "e2e-activity-token-0123456789abcdef";
const LOGIN = "owner@example.org";
const PASSWORD = "correct horse battery";
const serverDir = fileURLToPath(new URL("../../server", import.meta.url));
const screens = fileURLToPath(new URL("../test-results/screens", import.meta.url));
let server: ChildProcess;
let dataDir: string;
let serverURL: string;

test.beforeAll(async ({ browserName }) => {
  const port = 20_000 + webPort + 1700 + (browserName === "webkit" ? 100 : 0);
  serverURL = `http://127.0.0.1:${port}`;
  dataDir = mkdtempSync(join(tmpdir(), "based-e2e-activity-"));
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
/** Drei Größen, hell und dunkel; mit BASED_SCREENSHOTS=1 schreibt Chromium die Bilder nach test-results/screens. */
async function shots(page: Page, name: string, browserName: string, themes: readonly ("light" | "dark")[] = ["light", "dark"]) {
  for (const theme of themes) {
    await page.emulateMedia({ colorScheme: theme });
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${name} ${theme} ${width}`).toBe(true);
      if (process.env.BASED_SCREENSHOTS && browserName === "chromium") {
        await page.waitForTimeout(300); // Einblendung des Menüs abwarten
        await page.screenshot({ path: join(screens, `activity-${name}-${theme}-${width}.png`) });
      }
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1280, height: 820 });
}

const api = async (path: string, body?: unknown, token = TOKEN) => {
  const r = await fetch(serverURL + path, { method: body === undefined ? "GET" : "POST", headers: { Authorization: "Bearer " + token, ...(body === undefined ? {} : { "Content-Type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: r.status, json: await r.json().catch(() => undefined) as Record<string, unknown> | undefined };
};

test("Protokoll: lesen, filtern, ältere laden, exportieren, und was sonst sein kann", async ({ page, browserName }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#prefs-sync");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const log = page.getByTestId("settings-open-activity");
  // Ohne Server führt keine Zeile zum Protokoll.
  await expect(page.getByTestId("settings-open-account")).toBeVisible();
  await expect(log).toHaveCount(0);
  await page.getByLabel("Server URL").fill(serverURL);
  await page.getByLabel("Token").fill(TOKEN);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });

  await log.click();
  await expect(page.getByRole("heading", { level: 1, name: "Activity log" })).toBeVisible();
  await expect(page.getByTestId("activity-empty")).toContainText("Nothing recorded yet");
  await shots(page, "empty", browserName);

  // Beispieldaten: Konto, Admin, Mitglied, viele Geräte (mehr als eine Seite), ein Name, der wie eine Formel aussieht.
  expect((await api("/account/v1/setup", { login: LOGIN, password: PASSWORD })).status).toBe(201);
  for (let i = 1; i <= 50; i++) await api("/devices", { name: `Test device ${i}` });
  const code = (await api("/members/v1/invites", { login: "mara@example.org", role: "admin", name: "Mara" })).json!.code as string;
  const mara = (await api("/members/v1/join", { code, password: "maras long password", device: "Chrome on Mac" }, "")).json!.token as string;
  await api("/account/v1/login", { login: LOGIN, password: "not the password" }, "");
  await api("/devices", { name: "=1+1" }, mara);
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const list = page.getByTestId("activity-list");
  await expect(list).toContainText("Joined as admin");
  await expect(list).toContainText("mara@example.org · Admin");
  await expect(list).toContainText(`Failed sign-in for ${LOGIN}`);
  await expect(page.getByTestId("settings-page")).not.toContainText(code);
  await shots(page, "list", browserName);

  // Ältere nachladen: der erste Eintrag steht erst danach da.
  await expect(list).not.toContainText("Created the owner account");
  await page.getByRole("button", { name: "Show older" }).click();
  await expect(list).toContainText(`Created the owner account ${LOGIN}`);
  await expect(page.getByRole("button", { name: "Show older" })).toHaveCount(0);

  // Filtern.
  await page.getByTestId("activity-filter").getByRole("button").click();
  await expect(page.getByRole("menuitem", { name: "Members" })).toBeVisible();
  await shots(page, "filter", browserName, ["light"]);
  await page.getByRole("menuitem", { name: "Members" }).click();
  await expect(list).toContainText("Invited mara@example.org as admin");
  await expect(list).not.toContainText("Test device");
  await page.getByTestId("activity-filter").getByRole("button").click();
  await page.getByRole("menuitem", { name: "Agents" }).click();
  await expect(page.getByTestId("activity-empty")).toContainText("Nothing here yet");
  await page.getByTestId("activity-filter").getByRole("button").click();
  await page.getByRole("menuitem", { name: "All" }).click();

  // Export: beide Formate, als Datei; danach steht der Export selbst im Protokoll.
  const save = async (format: "CSV" | "JSON") => {
    await page.getByTestId("activity-export").getByRole("button").click();
    const waiting = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: new RegExp("^" + format) }).click();
    const file = await waiting;
    expect(file.suggestedFilename()).toMatch(new RegExp(`^based-activity-\\d{4}-\\d\\d-\\d\\d\\.${format.toLowerCase()}$`));
    return readFileSync((await file.path())!, "utf8");
  };
  const csv = await save("CSV");
  expect(csv.split("\r\n")[0]).toContain('"number","time","action"');
  expect(csv).toContain(`"'=1+1"`);
  expect(csv).toContain("account_created");
  await expect(list).toContainText("Exported this log as CSV");
  expect((JSON.parse(await save("JSON")) as { entries: unknown[] }).entries.length).toBeGreaterThan(50);

  // Kein Recht, älterer Server, nicht erreichbar: je ein Satz, kein leeres Feld.
  // Die Antwort wird in der Seite selbst ersetzt: `page.route` griff nach dem Neuladen in WebKit nicht zuverlässig
  // (fremde Adresse mit CORS-Vorabfrage).
  const answer = (status: number | "abort" | "real") => page.evaluate((wanted) => {
    const w = window as unknown as { realFetch?: typeof fetch };
    const real = (w.realFetch ??= window.fetch.bind(window));
    window.fetch = wanted === "real" ? real : async (input, init) => {
      if (!new URL(input instanceof Request ? input.url : String(input), location.href).pathname.startsWith("/audit/v1")) return real(input, init);
      if (wanted === "abort") throw new TypeError("Load failed");
      return new Response(JSON.stringify({ error: "x" }), { status: wanted as number, headers: { "Content-Type": "application/json" } });
    };
  }, status);
  const visit = async (status: number | "abort") => {
    await answer(status);
    await page.goto("/#prefs-sync");
    await log.click();
  };
  await visit(403);
  await expect(page.getByTestId("activity-refused")).toBeVisible();
  await shots(page, "refused", browserName, ["light"]);
  await visit(404);
  await expect(page.getByTestId("activity-missing")).toBeVisible();
  await visit("abort");
  await expect(page.getByTestId("settings-page").getByRole("alert")).toContainText("Could not reach the server");
  await shots(page, "offline", browserName, ["light"]);
  await answer("real");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(list).toContainText("Exported this log as JSON");

  // Wiederholt abgelehnte Anfragen (#855): Nur ein freigegebener Lauf lässt sich öffnen. Gibt es ihn nicht mehr, sagt die Ansicht das.
  await page.evaluate(() => {
    const w = window as unknown as { noticesDown?: boolean }, real = window.fetch, last = Date.now() - 60_000;
    const notice = { rule: "repeated_denial", count: 3, first: last - 300_000, last };
    const notices = [{ ...notice, id: "a", tool: "create_page", runID: "run-e2e" }, { ...notice, id: "b", tool: "delete_page" }];
    window.fetch = async (input, init) => new URL(input instanceof Request ? input.url : String(input), location.href).pathname === "/audit/v1/notices"
      ? new Response(JSON.stringify(w.noticesDown ? { error: "x" } : { status: "ok", notices }), { status: w.noticesDown ? 503 : 200, headers: { "Content-Type": "application/json" } })
      : real(input, init);
  });
  await page.goto("/#prefs-sync");
  await log.click();
  await expect(page.getByTestId("settings-page")).toContainText("create page · 3 requests declined");
  await expect(page.getByTestId("settings-page")).toContainText("delete page · 3 requests declined");
  await expect(page.getByRole("button", { name: "Open run" })).toHaveCount(1);
  await shots(page, "notices", browserName);
  // Vor dem Öffnen fragt die App neu. Bestätigt der Server den Hinweis nicht, bleibt die Ansicht stehen und der Link geht.
  const down = (value: boolean) => page.evaluate((next) => { (window as unknown as { noticesDown?: boolean }).noticesDown = next; }, value);
  const openRun = page.getByRole("button", { name: "Open run: create page" });
  await down(true);
  await openRun.click();
  await expect(page.getByTestId("activity-notices")).toContainText("Some recent activity could not be checked.");
  await expect(openRun).toHaveCount(0);
  await expect(page.getByTestId("activity-notices")).toContainText("create page · 3 requests declined");
  await shots(page, "notices-unchecked", browserName);
  await down(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await openRun.click();
  await expect(page.getByText("This agent run no longer exists")).toBeVisible();
});

test.describe("in der iPhone-App", () => {
  test.use({ viewport: { width: 402, height: 874 }, hasTouch: true });

  test("Überschrift, Erklärung und jeder Eintrag stehen einmal da", async ({ page }) => {
    test.setTimeout(90_000);
    interface Item { id: string; kind: string; label: string; value?: string; filled?: true; row?: { detail?: string } }
    const items = async () => (((await part(page, "panel"))?.sections ?? []) as unknown as { items: Item[] }[]).flatMap((s) => s.items);
    const item = async (label: string) => { await expect.poll(async () => (await items()).some((x) => x.label === label), { message: label, timeout: 20_000 }).toBe(true); return (await items()).find((x) => x.label === label)!; };
    // Zweimal derselbe Vorgang in derselben Minute: zwei Einträge, nicht einer doppelt.
    for (let i = 0; i < 2; i++) await api("/devices", { name: "Same name" });
    // Allein gestartet hat der Server noch keins.
    await api("/account/v1/setup", { login: LOGIN, password: PASSWORD });
    await openShell(page);
    await page.evaluate(() => { location.hash = "prefs-sync"; });
    await act(page, "panel", "set", (await item("Server URL")).id, serverURL);
    // Kennt der Server ein Konto, steht dort erst die Anmeldung.
    await act(page, "panel", "press", (await item("Use a code or token")).id);
    await act(page, "panel", "set", (await item("Token")).id, TOKEN);
    await expect.poll(async () => (await item("Token")).filled).toBe(true);
    await act(page, "panel", "press", (await item("Connect")).id);
    await act(page, "panel", "tap", (await item("Activity log")).id);
    await item("What happened on this server");
    await expect.poll(async () => (await items()).filter((x) => /Same name/.test(x.label)).length).toBe(2);
    const view = (await part(page, "panel"))!, all = await items();
    expect(view.title).toBe("Activity log");
    expect(view.sections!.filter((s) => s.title === "Activity log")).toHaveLength(0);
    expect(JSON.stringify(view).split("Holds no page contents, passwords or codes")).toHaveLength(2);
    expect(all.filter((x) => x.label === "What happened on this server")).toHaveLength(1);
    expect(new Set(all.map((x) => x.id)).size).toBe(all.length);
  });
});
