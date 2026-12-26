// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

// Verwalten (26.12.2026) gegen einen echten TS-Server: Stand der Sicherungen in Settings → Sync & server, Aufbewahrung des
// Protokolls, Mitglieder beim Teilen auswählen.

const webPort = Number(process.env.BASED_E2E_PORT ?? 4173);
const TOKEN = "e2e-admin-token-0123456789abcdef";
const LOGIN = "owner@example.org";
const PASSWORD = "correct horse battery";
const serverDir = fileURLToPath(new URL("../../server", import.meta.url));
const screens = fileURLToPath(new URL("../../../docs/design/screens", import.meta.url));
test.describe.configure({ mode: "serial" });

let server: ChildProcess;
let dataDir: string;
let serverURL: string;

test.beforeAll(async ({ browserName }) => {
  const port = 20_000 + webPort + 1900 + (browserName === "webkit" ? 100 : 0);
  serverURL = `http://127.0.0.1:${port}`;
  dataDir = mkdtempSync(join(tmpdir(), "based-e2e-admin-"));
  mkdirSync(join(dataDir, "status"));
  server = spawn("pnpm", ["exec", "tsx", "src/main.ts", "--db", join(dataDir, "based.sqlite"), "--port", String(port), "--host", "127.0.0.1", "--public-url", `http://localhost:${webPort}`], {
    cwd: serverDir, env: { ...process.env, BASED_TOKEN: TOKEN, BASED_LOG_LEVEL: "warning", BASED_BACKUP_STATUS_DIR: join(dataDir, "status") }, stdio: ["ignore", "ignore", "inherit"], detached: true,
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
/** Drei Größen, hell und dunkel; mit BASED_SCREENSHOTS=1 schreibt Chromium die Bilder nach docs/design/screens. */
async function shots(page: Page, name: string, browserName: string, themes: readonly ("light" | "dark")[] = ["light", "dark"]) {
  for (const theme of themes) {
    await page.emulateMedia({ colorScheme: theme });
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${name} ${theme} ${width}`).toBe(true);
      if (process.env.BASED_SCREENSHOTS && browserName === "chromium") {
        await page.waitForTimeout(300); // Einblendung des Menüs abwarten
        await page.screenshot({ path: join(screens, `admin-${name}-${theme}-${width}.png`) });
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

async function connect(page: Page) {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#prefs-sync");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.getByLabel("Server URL").fill(serverURL);
  await page.getByLabel("Token").fill(TOKEN);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
}

test("Sicherungen: eine ruhige Zeile, eine klare Warnung, sonst nichts", async ({ page, browserName }) => {
  test.setTimeout(120_000);
  const report = (file: "ok" | "failed", hoursAgo: number, word: string) => writeFileSync(join(dataDir, "status", file), `${Math.floor(Date.now() / 1000 - hoursAgo * 3600)} ${word}\n`);
  await page.goto("/#prefs-sync");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const row = page.getByTestId("backup-status");
  await expect(row).toHaveCount(0);
  await connect(page);
  await expect(row).toContainText("The first backup has not finished yet.");
  // Beim Zurückkommen ins Fenster steht der neue Stand da.
  const refresh = () => page.evaluate(() => { window.dispatchEvent(new Event("focus")); });
  report("ok", 0.4, "checked");
  await refresh();
  await expect(row).toContainText("Last good backup 24 min ago, copy checked.");
  await expect(row.getByRole("alert")).toHaveCount(0);
  await shots(page, "backup-ok", browserName);
  report("ok", 70, "checked");
  await refresh();
  await expect(row.getByRole("alert")).toHaveText("Backup overdue");
  await shots(page, "backup-overdue", browserName, ["light"]);
  report("failed", 1, "files");
  await refresh();
  await expect(row.getByRole("alert")).toHaveText("Last backup failed");
  await expect(row).toContainText("Files and images could not be copied.");
  await shots(page, "backup-failed", browserName);
  await expect(row).toBeInViewport();
});

test("Protokoll: der Besitzer setzt eine Frist, die Rückfrage nennt die Folgen", async ({ page, browserName }) => {
  test.setTimeout(120_000);
  await connect(page);
  await page.getByTestId("settings-open-activity").click();
  const line = page.getByTestId("activity-retention");
  await expect(line).toHaveText("Forever. Nothing is deleted. To change this, create your account on this server first.");
  expect((await api("/account/v1/setup", { login: LOGIN, password: PASSWORD })).status).toBe(201);
  // Drei Einträge aus einer Zeit, in der es diesen Server noch nicht gab.
  const db = new DatabaseSync(join(dataDir, "based.sqlite"));
  for (let i = 0; i < 3; i++) db.prepare("INSERT INTO audit_log(at, action, actor_kind, actor_label) VALUES(?, 'sign_out', 'owner', 'Old laptop')").run(Date.UTC(2020, 0, 1 + i));
  db.close();
  await page.reload();
  await expect(line).toHaveText("Forever. Nothing is deleted.");
  await shots(page, "retention", browserName, ["light"]);
  await page.getByRole("button", { name: "Change how long entries are kept" }).click();
  const dialog = page.getByTestId("retention-dialog");
  const save = dialog.getByRole("button", { name: /^Save/ });
  await expect(save).toBeDisabled();
  await page.getByTestId("retention-years").getByRole("button").click();
  await page.getByRole("menuitem", { name: "2 years" }).click();
  await expect(page.getByTestId("retention-effect")).toContainText("Entries older than 2 years are deleted now, and from then on once a week. 3 entries go right away and can't be brought back.");
  await expect(save).toHaveText(/^Save and delete/);
  await dialog.getByLabel("Your password").fill("wrong password");
  await save.click();
  await expect(dialog.getByRole("alert")).toHaveText("Wrong password");
  await shots(page, "retention-dialog", browserName);
  await dialog.getByLabel("Your password").fill(PASSWORD);
  await save.click();
  await expect(dialog).toHaveCount(0);
  await expect(line).toHaveText("For 2 years. Older entries are deleted once a week.");
  await expect(page.getByTestId("activity-list")).toContainText("Set this log to keep entries for 2 years");
  await expect(page.getByTestId("activity-list")).toContainText("Deleted 3 expired entries from this log");
  await expect(page.getByTestId("activity-list")).not.toContainText("Old laptop");
});

test("Teilen: Mitglieder stehen zur Wahl, ihre Adresse meint ihr Konto", async ({ page, browserName }) => {
  test.setTimeout(120_000);
  for (const [name, login] of [["Mia Berger", "mia@example.org"], ["Ben", "ben@example.org"]] as const) {
    const code = (await api("/members/v1/invites", { login, role: "member", name })).json!.code as string;
    expect((await api("/members/v1/join", { code, password: "another long passphrase", device: "Laptop" }, "")).status).toBe(201);
  }
  await connect(page);
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Back" }).click();
  await page.locator(".tree-header", { hasText: "Private" }).hover();
  await page.getByRole("button", { name: "New page in Private" }).click();
  await page.getByLabel("Page title").fill("Team plan");
  await expect.poll(async () => JSON.stringify(await (await fetch(`${serverURL}/sync/v2/pull?after=0&limit=5000`, { headers: { Authorization: `Bearer ${TOKEN}`, "X-Based-Protocol": "3" } })).json()).includes("Team plan"), { timeout: 20_000 }).toBe(true);
  await page.getByRole("button", { name: /^Share/ }).click();
  const dialog = page.getByRole("dialog"), offered = page.getByTestId("share-members");
  await expect(offered).toContainText("mia@example.org");
  await shots(page, "share-members", browserName);
  await offered.getByRole("button", { name: "Add Ben" }).click();
  await expect(page.getByTestId("share-status")).toHaveText("Added Ben (can edit). The page shows up in their Based.");
  await expect(offered).not.toContainText("ben@example.org");
  // Die Adresse eines Mitglieds gibt ihm die Seite, statt einen zweiten Zugang per Link anzulegen.
  await dialog.getByPlaceholder("Name or email").fill("mia@example.org");
  await dialog.getByPlaceholder("Name or email").press("Enter");
  await expect(page.getByTestId("share-status")).toContainText("Added Mia Berger");
  await expect(page.getByTestId("share-invite")).toHaveCount(0);
  await expect(offered).toHaveCount(0);
  const { members } = (await api("/members/v1")).json as { members: { login: string; pages: number }[] };
  expect(members.map((m) => m.pages)).toEqual([1, 1]);
});
