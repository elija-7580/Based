// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Einfache Anmeldungen ohne Terminal und ohne API-Key: Claude-Abo (Claude Code auf dem Server führt die Anmeldung
// aus, Based reicht nur den Code weiter) und OpenRouter (PKCE ohne Rückkehradresse). Fake-`claude` im PATH, das
// erst nach dem richtigen Code ein Login ablegt; OpenRouter wird im Browser abgefangen.

const webPort = Number(process.env.BASED_E2E_PORT ?? 4173);
const TOKEN = "e2e-provider-login-0123456789";
const serverDir = fileURLToPath(new URL("../../server", import.meta.url));
const FAKE = fileURLToPath(new URL("../../../packages/brain/test/fixtures/fake-acp-agent.mjs", import.meta.url));
const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }];
const shots = process.env.BASED_SCREENSHOTS === "1";

let server: ChildProcess;
let dataDir: string;
let serverURL: string;

test.beforeAll(async ({ browserName }) => {
  const serverPort = 20_000 + webPort + 4900 + (browserName === "webkit" ? 100 : 0);
  serverURL = `http://127.0.0.1:${serverPort}`;
  dataDir = mkdtempSync(join(tmpdir(), "based-e2e-provider-login-"));
  const root = realpathSync(mkdtempSync(join(dataDir, "root-")));
  const bin = join(dataDir, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "claude"), `#!/usr/bin/env node
const fs = require("node:fs");
if (process.argv[2] !== "auth") { console.log("2.1.355 (Claude Code)"); process.exit(0); }
console.log("Opening browser to sign in…\\nIf the browser didn't open, visit:\\nhttps://claude.ai/oauth/authorize?code=true&client_id=e2e&state=only-a-test");
process.stdout.write("Paste code here if prompted > ");
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  if (line !== "TEST-ONLY-code#TEST-ONLY-state") process.exit(1);
  fs.mkdirSync(process.env.HOME + "/.claude", { recursive: true });
  fs.writeFileSync(process.env.HOME + "/.claude/.credentials.json", "{}");
  process.exit(0);
});
`);
  chmodSync(join(bin, "claude"), 0o755);
  const agents = join(dataDir, "agents.json");
  writeFileSync(agents, JSON.stringify([{ id: "claude", command: process.execPath, args: [FAKE] }, { id: "codex", enabled: false }, { id: "gemini", enabled: false }, { id: "opencode", enabled: false }]));
  server = spawn(process.execPath, ["--import", "tsx", "src/main.ts", "--db", join(dataDir, "based.sqlite"), "--port", String(serverPort), "--host", "127.0.0.1",
    "--public-url", `http://localhost:${webPort}`, "--coding-root", root, "--coding-agents", agents], {
    cwd: serverDir,
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, BASED_TOKEN: TOKEN, HOME: dataDir, ANTHROPIC_API_KEY: "", CLAUDE_CODE_OAUTH_TOKEN: "", BASED_LOG_LEVEL: "warning" },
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
});

test.afterAll(() => {
  server?.kill();
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
});

async function openSettings(page: Page, theme: "light" | "dark" = "light") {
  // Kein echtes Browserfenster zum Anbieter: nur festhalten, welche Adresse geöffnet würde.
  await page.addInitScript(() => {
    (window as unknown as { opened: string[] }).opened = [];
    window.open = (href) => { (window as unknown as { opened: string[] }).opened.push(String(href)); return null; };
  });
  await page.goto("/");
  await page.evaluate((t) => { localStorage.clear(); localStorage.setItem("based.appearance", JSON.stringify({ theme: t })); }, theme);
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  return page.getByRole("navigation", { name: "Settings pages" });
}
const opened = (page: Page) => page.evaluate(() => (window as unknown as { opened: string[] }).opened);

async function shoot(page: Page, name: string, theme: string, browserName: string) {
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    if (shots && browserName === "chromium") {
      await page.mouse.move(0, 0);
      await page.screenshot({ path: `test-results/screens/web-settings-${name}-${theme}-${size.width}.png` });
    }
  }
  await page.setViewportSize({ width: 1280, height: 820 });
}

for (const theme of ["light", "dark"] as const) {
test(`Claude-Abo: auf dem Server anmelden, ohne Terminal (${theme})`, async ({ page, browserName }) => {
  test.setTimeout(90_000);
  rmSync(join(dataDir, ".claude"), { recursive: true, force: true });
  const nav = await openSettings(page, theme);
  await nav.getByRole("button", { name: "Sync & server" }).click();
  await page.getByLabel("Server URL").fill(serverURL);
  await page.getByLabel("Token").fill(TOKEN);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });

  await nav.getByRole("button", { name: "Models", exact: true }).click();
  const section = page.getByTestId("settings-section-ai-providers");
  await section.getByRole("button", { name: "Claude subscription", exact: true }).click();
  const status = section.getByTestId("claude-plan-status");
  await expect(status).toHaveAttribute("data-state", "needs-setup", { timeout: 15_000 });
  // Kein Terminal-Befehl mehr als erster Weg
  await expect(status.locator("code")).toHaveCount(0);
  const start = status.getByRole("button", { name: "Sign in on server" });
  await shoot(page, "claude-login-start", theme, browserName);

  // Abbrechen beendet die Anmeldung auf dem Server
  await start.click();
  const code = status.getByLabel("Code from claude.ai");
  await expect(code).toBeVisible();
  expect(await opened(page)).toEqual(["https://claude.ai/oauth/authorize?code=true&client_id=e2e&state=only-a-test"]);
  const cancel = page.waitForResponse(r => r.url().endsWith("/coding/claude/login") && r.request().postData()?.includes("cancel") === true);
  await status.getByRole("button", { name: "Cancel sign-in" }).click();
  expect((await cancel).ok()).toBe(true);
  await expect(code).toHaveCount(0);

  // Falscher Code: verständliche Meldung, neuer Versuch möglich
  await start.click();
  await code.fill("no");
  await expect(status.getByText("Paste the whole code.")).toBeVisible();
  await expect(status.getByRole("button", { name: "Finish sign-in" })).toBeDisabled();
  await code.fill("WRONG-code-000");
  await shoot(page, "claude-login-code", theme, browserName);
  await code.press("Enter");
  await expect(status.getByText("Claude did not accept that code. Start again to get a new one.")).toBeVisible({ timeout: 15_000 });
  expect(existsSync(join(dataDir, ".claude", ".credentials.json"))).toBe(false);

  // Richtiger Code: verbunden, nichts davon bleibt im Browser liegen
  await start.click();
  await code.fill("TEST-ONLY-code#TEST-ONLY-state");
  await status.getByRole("button", { name: "Finish sign-in" }).click();
  await expect(status).toHaveAttribute("data-state", "ready", { timeout: 20_000 });
  await expect(status).toContainText("Logged in through Claude Code");
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toContain("TEST-ONLY");
  await section.getByRole("button", { name: "Use Claude subscription" }).click();
  await expect(section.getByText("In use")).toBeVisible();
});

test(`Claude-Abo in Based Notes: keine Anmeldung über Based, nur der Weg im eigenen Claude Code (${theme})`, async ({ page, browserName }) => {
  // Antworten eines Servers mit fertigem Image (Kanal stable); die echte Ablehnung prüft apps/server/test/claude-login.test.ts.
  await page.route(`${serverURL}/coding/claude`, (route) => route.fulfill({ json: { ready: false, installed: true, version: "2.1.355", loggedIn: false,
    summary: "Claude Code is installed but no login was found. Run `claude` once in a terminal and log in with your Claude account.",
    fix: "docker compose exec based claude", agent: "claude", cwd: "/data/agents", signIn: "terminal" } }));
  await page.route(`${serverURL}/coding/accounts`, (route) => route.fulfill({ json: { claudeSignIn: "terminal", accounts: [
    { id: "claude", provider: "claude", name: "Personal", original: true }, { id: "codex", provider: "codex", name: "Personal", original: true }] } }));
  await page.route(`${serverURL}/coding/accounts/claude/check`, (route) => route.fulfill({ json: { state: "signedOut", windows: [] } }));
  const nav = await openSettings(page, theme);
  await nav.getByRole("button", { name: "Sync & server" }).click();
  await page.getByLabel("Server URL").fill(serverURL);
  await page.getByLabel("Token").fill(TOKEN);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
  await nav.getByRole("button", { name: "Models", exact: true }).click();
  const section = page.getByTestId("settings-section-ai-providers");
  await section.getByRole("button", { name: "Claude subscription", exact: true }).click();
  const status = section.getByTestId("claude-plan-status");
  await expect(status.getByText("Sign in to Claude Code yourself, in a terminal on the connected computer.")).toBeVisible({ timeout: 15_000 });
  await expect(status.getByRole("button", { name: /Sign in/ })).toHaveCount(0);
  await status.getByRole("button", { name: "Show setup instructions" }).click();
  await expect(status.locator("code")).toHaveText("docker compose exec based claude");
  await shoot(page, "claude-own-login", theme, browserName);

  await page.evaluate(() => { location.hash = "#team-runtimes"; });
  const accounts = page.getByRole("region", { name: "Subscription accounts" });
  const claude = accounts.getByRole("listitem").filter({ hasText: "Personal · Claude" });
  await claude.getByRole("button", { name: "Check plan" }).click();
  await expect(claude.getByText("Then check again.")).toBeVisible();
  await expect(claude.getByRole("button", { name: /Sign in/ })).toHaveCount(0);
  await expect(accounts.getByRole("listitem").filter({ hasText: "ChatGPT" }).getByRole("button", { name: "Sign in" })).toBeVisible();
  await accounts.getByRole("button", { name: "Add account" }).click();
  await expect(accounts.getByRole("button", { name: /^Program/ })).toContainText("ChatGPT");
  await shoot(page, "claude-own-accounts", theme, browserName);
});

test(`OpenRouter: anmelden statt API-Key kopieren (${theme})`, async ({ page, browserName }) => {
  const exchanges: unknown[] = [];
  await page.route("https://openrouter.ai/api/v1/auth/keys", async (route) => {
    const body = route.request().postDataJSON() as { code: string };
    exchanges.push(body);
    if (body.code !== "TEST-ONLY-code") return route.fulfill({ status: 403, json: { error: "nope" } });
    await route.fulfill({ json: { key: "sk-or-v1-TEST-ONLY-0123456789" } });
  });
  await page.route("https://openrouter.ai/api/v1/models", (route) => route.request().headers().authorization === "Bearer sk-or-v1-TEST-ONLY-0123456789"
    ? route.fulfill({ json: { data: [{ id: "anthropic/claude-test" }, { id: "openai/gpt-test" }] } }) : route.fulfill({ status: 401, json: {} }));
  const nav = await openSettings(page, theme);
  await nav.getByRole("button", { name: "Models", exact: true }).click();
  const section = page.getByTestId("settings-section-ai-providers");
  await section.getByRole("button", { name: "OpenRouter", exact: true }).click();
  const login = section.getByTestId("openrouter-login");
  await shoot(page, "openrouter-login-start", theme, browserName);
  await login.getByRole("button", { name: "Sign in with OpenRouter" }).click();
  // Die Adresse entsteht erst nach dem Klick (SHA-256): auf das Fenster warten statt sofort nachsehen.
  await expect.poll(async () => (await opened(page)).length).toBe(1);
  const [href] = await opened(page);
  const url = new URL(href!);
  expect(url.origin + url.pathname).toBe("https://openrouter.ai/auth");
  expect(url.searchParams.get("code_challenge_method")).toBe("S256");
  expect(url.searchParams.has("callback_url")).toBe(false);

  await login.getByLabel("Code from openrouter.ai").fill("WRONG-code-000");
  await login.getByRole("button", { name: "Finish sign-in" }).click();
  await expect(login.getByText("OpenRouter did not accept that code. Start again to get a new one.")).toBeVisible();

  await login.getByRole("button", { name: "Sign in with OpenRouter" }).click();
  await login.getByLabel("Code from openrouter.ai").fill("TEST-ONLY-code");
  await login.getByRole("button", { name: "Finish sign-in" }).click();
  await expect(section.getByText("Signed in. Choose your models, then save.")).toBeVisible();
  await expect(login).toHaveCount(0);
  await section.getByRole("button", { name: "anthropic/claude-test" }).click();
  await shoot(page, "openrouter-login-models", theme, browserName);
  await section.getByRole("button", { name: "Save", exact: true }).click();
  await expect(section.getByTestId("ai-active-model")).toContainText("anthropic/claude-test");
  expect(exchanges).toHaveLength(2);
  // Der Schlüssel liegt nur in der verschlüsselten Ablage, nie lesbar im Browser-Speicher.
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toContain("TEST-ONLY");
});
}
