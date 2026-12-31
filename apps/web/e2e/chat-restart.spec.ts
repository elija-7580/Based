// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { fullShell } from "./full-shell.js";

// Laufende Antwort und Neustart des Servers (24.12.2026), am echten based-server mit dem Fake-Agenten als „claude“:
// ein Aussetzer der Verbindung kostet nichts, ein Neustart wird gesagt und lässt sich mit einem Klick fortsetzen,
// und die nächste Nachricht geht ohne Neuladen durch.

const webPort = Number(process.env.BASED_E2E_PORT ?? 4173);
const TOKEN = "e2e-restart-token-0123456789";
const serverDir = fileURLToPath(new URL("../../server", import.meta.url));
const FAKE = fileURLToPath(new URL("../../../packages/brain/test/fixtures/fake-acp-agent.mjs", import.meta.url));
const mod = process.platform === "darwin" ? "Meta" : "Control";

let server: ChildProcess | undefined;
let dataDir: string;
let serverURL: string;
let start: () => Promise<void>;

async function stop() {
  const old = server;
  server = undefined;
  if (!old || old.exitCode !== null) return;
  const gone = new Promise((r) => old.once("exit", r));
  old.kill("SIGKILL");
  await gone;
}

test.beforeAll(async ({ browserName }) => {
  const port = 20_000 + webPort + 4700 + (browserName === "webkit" ? 100 : 0);
  serverURL = `http://127.0.0.1:${port}`;
  dataDir = mkdtempSync(join(tmpdir(), "based-e2e-restart-"));
  const root = realpathSync(mkdtempSync(join(dataDir, "root-")));
  const bin = join(dataDir, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "claude"), "#!/bin/sh\necho '2.1.0 (Claude Code)'\n");
  chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(dataDir, ".claude.json"), JSON.stringify({ oauthAccount: { organizationName: "Test" } }));
  const agents = join(dataDir, "agents.json");
  writeFileSync(agents, JSON.stringify([{ id: "claude", command: process.execPath, args: [FAKE] }, { id: "codex", enabled: false }, { id: "gemini", enabled: false }, { id: "opencode", enabled: false }]));
  start = async () => {
    server = spawn(process.execPath, ["--import", "tsx", "src/main.ts", "--db", join(dataDir, "based.sqlite"), "--port", String(port), "--host", "127.0.0.1",
      "--public-url", `http://localhost:${webPort}`, "--coding-root", root, "--coding-agents", agents], {
      cwd: serverDir,
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, BASED_TOKEN: TOKEN, HOME: dataDir, ANTHROPIC_API_KEY: "", BASED_LOG_LEVEL: "warning" },
      stdio: ["ignore", "ignore", "inherit"],
    });
    for (let i = 0; i < 150; i++) {
      try {
        if ((await fetch(`${serverURL}/health`)).ok) return;
      } catch {
        // startet noch
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error("based-server did not start");
  };
  await start();
});

test.afterAll(async () => {
  await stop();
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
});

async function openChat(page: Page) {
  await fullShell(page.context());
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const nav = page.getByRole("navigation", { name: "Settings pages" });
  await nav.getByRole("button", { name: "Sync & server" }).click();
  await page.getByLabel("Server URL").fill(serverURL);
  await page.getByLabel("Token").fill(TOKEN);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
  await nav.getByRole("button", { name: "Models", exact: true }).click();
  const section = page.getByTestId("settings-section-ai-providers");
  await section.getByTestId("ai-provider").getByRole("button").click();
  await page.getByRole("menuitem", { name: "Claude subscription" }).click();
  await expect(section.getByTestId("claude-plan-status")).toHaveAttribute("data-state", "ready", { timeout: 15_000 });
  const use = section.getByRole("button", { name: "Use Claude subscription" });
  await expect(use.or(section.getByText("In use")).first()).toBeVisible();
  if (await use.count()) await use.click();
  await expect(section.getByText("In use")).toBeVisible();
  await page.keyboard.press(`${mod}+j`);
  await expect(page.getByTestId("chat-panel")).toBeVisible();
}

const panel = (page: Page) => page.getByTestId("chat-panel");
async function ask(page: Page, text: string) {
  await panel(page).getByLabel("Ask Based").fill(text);
  await panel(page).getByLabel("Ask Based").press("Enter");
}
const answer = (page: Page) => panel(page).getByTestId("assistant-message").last();

test("Verbindung setzt mitten in der Antwort aus: sie läuft danach weiter", async ({ page, context }) => {
  test.setTimeout(90_000);
  await openChat(page);
  await ask(page, "slow");
  await expect(answer(page)).toContainText("First half.", { timeout: 30_000 });
  await context.setOffline(true);
  await expect(panel(page).getByRole("status").filter({ hasText: "Waiting for your server" })).toBeVisible({ timeout: 20_000 });
  await context.setOffline(false);
  await expect(answer(page)).toContainText("First half. Second half.", { timeout: 40_000 });
  await expect(panel(page).getByRole("button", { name: "Retry" })).toHaveCount(0);
});

test("Server startet mitten in der Antwort neu: gesagt, ein Retry, und die nächste Nachricht geht durch", async ({ page }) => {
  test.setTimeout(120_000);
  await openChat(page);
  await ask(page, "slow");
  await expect(answer(page)).toContainText("First half.", { timeout: 30_000 });
  await stop();
  await expect(panel(page).getByRole("status").filter({ hasText: "Waiting for your server" })).toBeVisible({ timeout: 20_000 });
  await start();
  await expect(panel(page).getByText("The answer was interrupted")).toBeVisible({ timeout: 40_000 });
  // was schon da war, bleibt lesbar; genau ein Weg weiter
  await expect(answer(page)).toContainText("First half.");
  await expect(panel(page).getByRole("button", { name: "Retry" })).toHaveCount(1);
  await panel(page).getByRole("button", { name: "Retry" }).click();
  await expect(answer(page)).toContainText("First half. Second half.", { timeout: 60_000 });
  await expect(panel(page).getByText("The answer was interrupted")).toHaveCount(0);
  await ask(page, "hello");
  await expect(answer(page)).toContainText("Hi there", { timeout: 30_000 });
});
