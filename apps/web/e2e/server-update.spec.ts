// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eigenen Server aus der Mac-App aktualisieren: Angebot, Rückfrage, Fortschritt, Neustart, Ergebnis. Der verbundene
// Server ist echt und geht für den „Neustart“ wirklich weg; Hülle und ssh-Teil (apps/desktop/test/server-update*.mjs)
// sind nachgestellt.
import { expect, test, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const webPort = Number(process.env.BASED_E2E_PORT ?? 4173);
const TOKEN = "e2e-server-update-token-0123456789";
const OLD = "3f9c2d1".padEnd(40, "0"), NEW = "a41be07".padEnd(40, "0");
const serverDir = fileURLToPath(new URL("../../server", import.meta.url));
const SHOTS = "test-results/screens/server-update-";
test.describe.configure({ mode: "serial" });
test.use({ actionTimeout: 15_000 });

let server: ChildProcess | undefined;
let dataDir: string, serverURL: string, port: number;
const info = async () => (await (await fetch(`${serverURL}/sync/v2/info`, { headers: { Authorization: `Bearer ${TOKEN}` } })).json()) as { boot: string };

async function startServer() {
  server = spawn("pnpm", ["exec", "tsx", "src/main.ts", "--db", join(dataDir, "based.sqlite"), "--port", String(port), "--host", "127.0.0.1", "--public-url", `http://localhost:${webPort}`], {
    cwd: serverDir, env: { ...process.env, BASED_TOKEN: TOKEN, BASED_LOG_LEVEL: "warning" }, stdio: ["ignore", "ignore", "inherit"], detached: true,
  });
  await expect.poll(async () => fetch(`${serverURL}/health`).then((r) => r.ok, () => false), { timeout: 30_000 }).toBe(true);
}
async function stopServer() {
  const s = server;
  server = undefined;
  if (!s?.pid || s.exitCode !== null) return;
  await new Promise<void>((r) => { s.once("exit", () => r()); process.kill(-s.pid!, "SIGTERM"); setTimeout(r, 5000); });
}
test.beforeAll(async ({ browserName }) => {
  port = 20_000 + webPort + 2400 + (browserName === "webkit" ? 100 : 0);
  serverURL = `http://127.0.0.1:${port}`;
  dataDir = mkdtempSync(join(tmpdir(), "based-e2e-server-update-"));
  await startServer();
});
test.afterAll(async () => { await stopServer(); rmSync(dataDir, { recursive: true, force: true }); });

/** Was der „Server hinter ssh“ antwortet, und was die App von ihm wollte. */
class Remote {
  commit = OLD; active = false; step = ""; boots: string[] = [];
  last: object | undefined; problem: string | undefined; relation = "older"; configured = true;
  app = "same"; interrupted = false; sending = false; protocol = 3;
  /** Hält Antworten zurück, bis der Test sie freigibt. */
  hold: Partial<Record<string, Promise<unknown>>> = {};
  readonly started: Record<string, string>[] = [];
  answer = async (env: Record<string, string>): Promise<object> => {
    const action = env.BASED_ACTION ?? "", wait = this.hold[action];
    if (wait) { this.sending = action === "server-update-start"; await wait; this.sending = false; }
    if (env.BASED_ACTION === "server-update-start") { this.started.push(env); this.active = true; this.step = "backup"; return { ok: true, started: true }; }
    if (!this.configured) return { ok: true, configured: false };
    if (this.problem) return { ok: true, configured: true, target: "t", problem: this.problem };
    const state = { layout: "source", commit: this.commit, date: this.commit === OLD ? 1798113600 : 1798880400, active: this.active, interrupted: this.interrupted, step: this.step, boots: this.boots, ...(this.last ? { last: this.last } : {}) };
    if (env.BASED_ACTION === "server-update-status") return { ok: true, configured: true, target: "t", server: state, ...(this.sending ? { sending: true } : {}) };
    return { ok: true, configured: true, target: "t", packages: "ok", relation: this.relation, app: this.app, offer: { commit: NEW, date: 1798880400, protocol: this.protocol }, server: state };
  };
}

async function open(page: Page, remote: Remote | undefined, theme: "light" | "dark" = "light", autoCheck = false) {
  if (remote) {
    remote.boots = [(await info()).boot];
    await page.exposeFunction("__remote", (env: Record<string, string>) => remote.answer(env));
  }
  await page.addInitScript(({ theme, mac, sync, autoCheck }) => {
    if (window.top !== window) return;
    localStorage.setItem("based.appearance", JSON.stringify({ theme, style: "default", marker: "butter", density: "comfortable", calm: false, agentDetails: false }));
    if (!localStorage.getItem("based.syncSaved")) localStorage.setItem("based.sync", JSON.stringify(sync));
    if (!mac) return;
    localStorage.setItem("based.autoUpdateCheck", String(autoCheck)); // sonst fragt die App 5 s nach dem Start von selbst
    Object.defineProperty(navigator, "platform", { get: () => "MacIntel" });
    const g = globalThis as Record<string, unknown>;
    let id = 0;
    g.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" }, currentWebview: { windowLabel: "main", label: "main" } },
      transformCallback: () => ++id, unregisterCallback: () => undefined, convertFileSrc: (p: string) => p,
      invoke: async (cmd: string, args: { program?: string; options?: { env?: Record<string, string> } }) => {
        if (cmd === "plugin:event|listen") return ++id;
        if (cmd === "register_voice_note") return undefined;
        if (cmd.startsWith("plugin:path|")) return "/Applications/Based Next.app/Contents/Resources/file";
        if (cmd === "plugin:shell|execute") {
          const out = (stdout: string) => ({ code: 0, signal: null, stdout, stderr: "" });
          if (args.program === "based-node-bundled-probe") return out("/node\nv22.24.0\n");
          const answer = await (g.__remote as (e: unknown) => Promise<object>)(args.options?.env ?? {});
          return out(`BASED_RESULT ${JSON.stringify(answer)}\n`);
        }
        throw new Error(`not in this test: ${cmd}`);
      },
    };
  }, { theme, mac: !!remote, sync: { url: serverURL, token: TOKEN }, autoCheck });
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#prefs-sync");
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 30_000 });
}

const gate = () => { let go!: () => void; const wait = new Promise<void>((r) => { go = r; }); return { wait, go }; };
/** Der Fokus ist in der Zeile geblieben, nicht auf der Seite verloren. */
const focusInRow = (page: Page) => expect.poll(() => page.evaluate(() => {
  const at = document.activeElement;
  return at?.closest('[data-testid="server-update"]') ? "row" : at?.outerHTML.slice(0, 200);
})).toBe("row");

/** Nichts ragt über den Rand, in allen drei Größen. */
async function shot(page: Page, name: string, theme: string) {
  for (const [width, height] of [[900, 600], [1728, 1000], [1280, 820]] as const) {
    await page.setViewportSize({ width, height });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${name} ${width}`).toBe(true);
    await page.waitForTimeout(300); // Einblendung des Dialogs abwarten
    await page.screenshot({ path: `${SHOTS}${name}-${theme}-${width}.png` });
  }
}

for (const theme of ["light", "dark"] as const) {
  test(`Server update: offered, confirmed, followed through the restart and a closed app (${theme})`, async ({ page }) => {
    test.setTimeout(120_000);
    const remote = new Remote();
    await open(page, remote, theme);
    const row = page.getByTestId("server-update"), ask = page.getByTestId("prompt-text");
    await expect(row).toContainText("Dec 24, 2026 (3f9c2d1)");
    await expect(row).toContainText("Jan 2, 2027 (a41be07) is available");
    await shot(page, "offer", theme);

    // „Later“ startet nichts.
    await row.getByRole("button", { name: "Update server…" }).click();
    await expect(ask).toContainText("Your data is saved on the server first.");
    await shot(page, "confirm", theme);
    await page.getByRole("button", { name: "Later" }).click();
    await expect(ask).toHaveCount(0);
    expect(remote.started).toEqual([]);

    await row.getByRole("button", { name: "Update server…" }).click();
    await page.getByRole("button", { name: "Update Server", exact: true }).click();
    await expect(page.getByTestId("server-update-step")).toHaveText("Saving your data");
    await focusInRow(page);
    expect(remote.started.map((e) => [e.BASED_UPDATE_FROM, e.BASED_UPDATE_COMMIT])).toEqual([[OLD, NEW]]);

    // Der Server ist weg: kein Fehler, sondern das Update.
    remote.step = "restart";
    await stopServer();
    await page.getByRole("button", { name: "Sync now" }).click();
    const sync = page.getByTestId("sync-status");
    await expect(sync).toContainText("Server updating", { timeout: 20_000 });
    await expect(sync.locator(".error-dot")).toHaveCount(0);
    await expect(page.getByTestId("sync-settings-status")).toContainText("Your changes are sent when it’s back.");
    await expect(page.getByTestId("server-update-step")).toHaveText("Restarting and checking", { timeout: 15_000 });
    await shot(page, "restart", theme);

    // App zu und wieder auf: derselbe Stand, ohne neue Bestätigung.
    await page.reload();
    await expect(page.getByTestId("server-update-step")).toHaveText("Restarting and checking", { timeout: 30_000 });
    let devicesLoaded = 0;
    page.on("response", (r) => { if (r.ok() && new URL(r.url()).pathname.endsWith("/devices")) devicesLoaded++; });
    await startServer();
    Object.assign(remote, { commit: NEW, active: false, relation: "current", step: "clean", boots: [(await info()).boot], last: { state: "done", outcome: "updated", from: OLD, to: NEW, at: 1, reason: "-" } });
    await expect(ask).toContainText("Your server now runs the version from Jan 2, 2027 (a41be07).", { timeout: 40_000 });
    // Das Ergebnis kommt erst, wenn der Abgleich wieder steht, und alles, was den Server nicht erreicht hatte, ist neu geladen.
    await expect(sync).toHaveAttribute("data-sync", "synced", { timeout: 1000 });
    await expect.poll(() => devicesLoaded).toBeGreaterThan(0);
    await expect(page.getByText("Could not load devices.")).toHaveCount(0);
    await shot(page, "done", theme);
    await page.getByRole("button", { name: "OK" }).click();
    await focusInRow(page);
    await expect(row).toContainText("Jan 2, 2027 (a41be07). Up to date.");
    await expect(row.getByRole("button", { name: "Update server…" })).toHaveCount(0);
    await expect(sync).toHaveAttribute("data-sync", "synced", { timeout: 30_000 });
    expect(remote.started).toHaveLength(1);
  });
}

test("Server update: the old version came back, and the app says so", async ({ page }) => {
  const remote = new Remote();
  await open(page, remote);
  await page.getByRole("button", { name: "Update server…" }).click();
  await page.getByRole("button", { name: "Update Server", exact: true }).click();
  await expect(page.getByTestId("server-update-step")).toHaveText("Saving your data");
  Object.assign(remote, { active: false, last: { state: "failed", outcome: "returned", from: OLD, to: NEW, at: 1, reason: "-" } });
  await expect(page.getByTestId("prompt-text")).toContainText("your server went back to the version from before", { timeout: 15_000 });
  await shot(page, "returned", "light");
  await page.getByRole("button", { name: "OK" }).click();
  await expect(page.getByRole("button", { name: "Update server…" })).toBeVisible();
});

test("Server update: offered by itself after the start, and Later is kept after reopening", async ({ page }) => {
  const remote = new Remote();
  await open(page, remote, "light", true);
  const ask = page.getByTestId("prompt-text");
  await expect(ask).toContainText("Based updates it to the version from Jan 2, 2027 (a41be07).", { timeout: 30_000 });
  await page.getByRole("button", { name: "Later" }).click();
  await expect(ask).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("server-update")).toContainText("is available", { timeout: 30_000 });
  await page.waitForTimeout(7000); // die stille Suche kommt 5 s nach dem Start
  await expect(ask).toHaveCount(0);
  expect(remote.started).toEqual([]);
});

test("Server update: no button without access, for another server or without a setup", async ({ page }) => {
  const remote = new Remote();
  await open(page, remote);
  const row = page.getByTestId("server-update"), button = page.getByRole("button", { name: "Update server…" });
  await expect(button).toBeVisible();
  const again = async () => { await page.goto("/#prefs-overview"); await page.goto("/#prefs-sync"); };
  remote.problem = "denied";
  await again();
  await expect(row).toContainText("refused this Mac’s SSH key");
  await expect(button).toHaveCount(0);
  await shot(page, "no-access", "light");
  remote.problem = undefined;
  remote.boots = ["11111111-2222-4333-8444-555555555555"];
  await row.getByRole("button", { name: "Check again" }).click();
  await expect(row).toContainText("isn’t confirmed to be the one Based is connected to");
  await expect(button).toHaveCount(0);
  remote.configured = false;
  await row.getByRole("button", { name: "Check again" }).click();
  await expect(row).toHaveCount(0);
});

test("Server update: reopened while sending, the app keeps it and says when nothing arrived", async ({ page }) => {
  const remote = new Remote(), sent = gate();
  await open(page, remote);
  remote.hold["server-update-start"] = sent.wait;
  await page.getByRole("button", { name: "Update server…" }).click();
  await expect(page.getByTestId("prompt-text")).toContainText("Keep Based open until the new version is sent.");
  await page.getByRole("button", { name: "Update Server", exact: true }).click();
  const step = page.getByTestId("server-update-step"), row = page.getByTestId("server-update");
  await expect(step).toHaveText("Sending the new version");
  await expect(row).toContainText("Keep Based open until the new version is sent.");
  await shot(page, "sending", "light");
  await page.reload();
  await expect(step).toHaveText("Sending the new version", { timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Update server…" })).toHaveCount(0);
  remote.sending = false; // abgebrochen: am Server kam nichts an
  await expect(page.getByTestId("prompt-text")).toContainText("wasn’t sent completely, so nothing changed", { timeout: 15_000 });
  await page.getByRole("button", { name: "OK" }).click();
  await expect(page.getByRole("button", { name: "Update server…" })).toBeVisible();
  sent.go();
});

test("Server update: one question only, whatever else asks or ends meanwhile", async ({ page }) => {
  const remote = new Remote(), search = gate();
  await open(page, remote, "light", true); // stille Suche 5 s nach dem Start
  const ask = page.getByTestId("prompt-text"), button = page.getByRole("button", { name: "Update server…" });
  await expect(button).toBeVisible();
  await button.dblclick();
  await expect(ask).toBeVisible();
  remote.hold["server-update-check"] = search.wait;
  await page.waitForTimeout(6000);
  await page.getByRole("button", { name: "Update Server", exact: true }).click();
  await expect(page.getByTestId("server-update-step")).toHaveText("Saving your data");
  search.go();
  await page.waitForTimeout(1000);
  await expect(ask).toHaveCount(0);
  await expect(page.getByTestId("server-update-step")).toHaveText("Saving your data");
  expect(remote.started).toHaveLength(1);
});

test("Server update: the row keeps its place while checking, and an interrupted update says what comes first", async ({ page }) => {
  const remote = new Remote(), search = gate();
  remote.interrupted = true;
  await open(page, remote);
  const row = page.getByTestId("server-update");
  await expect(row).toContainText("first puts back the version from Dec 24, 2026 (3f9c2d1)");
  await shot(page, "interrupted", "light");
  remote.interrupted = false;
  remote.hold["server-update-check"] = search.wait;
  await page.reload();
  await expect(row).toContainText("Checking…", { timeout: 30_000 });
  await shot(page, "checking", "light");
  const before = (await row.boundingBox())!.height;
  search.go();
  await expect(row).toContainText("is available");
  expect(Math.abs((await row.boundingBox())!.height - before)).toBeLessThan(24);
});

test("Server update: when only a newer app helps, the row leads to the app update", async ({ page }) => {
  const remote = new Remote();
  remote.protocol = 99;
  await open(page, remote);
  const row = page.getByTestId("server-update");
  await expect(row).toContainText("Update Based first.");
  await shot(page, "app-first", "light");
  await row.getByRole("button", { name: "Update Based…" }).click();
  await expect(page.getByTestId("prompt-text")).toContainText("Could not check for updates", { timeout: 15_000 });
});

test("Server update is not offered in the browser", async ({ page }) => {
  await open(page, undefined);
  await expect(page.getByLabel("Server URL")).toBeVisible();
  await expect(page.getByTestId("server-update")).toHaveCount(0);
});
