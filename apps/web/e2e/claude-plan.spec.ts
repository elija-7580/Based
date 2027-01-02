// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Claude-Abo über Claude Code (wie BSD-257 für ChatGPT). TS-based-server mit --coding-root, Fake-`claude` im PATH,
// isoliertes Abo-Testkonto als Anmeldung und dem Fake-ACP-Agenten als „claude“. Anbieter „Claude subscription“ in
// Einstellungen → Models wählen, Status sehen, Chat-Turn über die Claude-Code-Sitzung.

const webPort = Number(process.env.BASED_E2E_PORT ?? 4173);
const TOKEN = "e2e-claude-token-0123456789";
const serverDir = fileURLToPath(new URL("../../server", import.meta.url));
const FAKE = fileURLToPath(new URL("../../../packages/brain/test/fixtures/fake-acp-agent.mjs", import.meta.url));

let server: ChildProcess;
let dataDir: string;
let serverURL: string;

test.beforeAll(async ({ browserName }) => {
  const serverPort = 20_000 + webPort + 1_100 + (browserName === "webkit" ? 100 : 0);
  serverURL = `http://127.0.0.1:${serverPort}`;
  dataDir = mkdtempSync(join(tmpdir(), "based-e2e-claude-"));
  const root = realpathSync(mkdtempSync(join(dataDir, "root-")));
  const bin = join(dataDir, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "claude"), "#!/bin/sh\necho '2.1.0 (Claude Code)'\n");
  chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(dataDir, ".claude.json"), JSON.stringify({ oauthAccount: { organizationName: "Test" } }));
  const agents = join(dataDir, "agents.json");
  writeFileSync(agents, JSON.stringify([{ id: "claude", command: process.execPath, args: [FAKE] }, { id: "codex", enabled: false }, { id: "gemini", enabled: false }, { id: "opencode", enabled: false }]));
  server = spawn(process.execPath, ["--import", "tsx", "src/main.ts", "--db", join(dataDir, "based.sqlite"), "--port", String(serverPort), "--host", "127.0.0.1",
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
});

test.afterAll(() => {
  server?.kill();
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
});

const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }];

for (const theme of ["light", "dark"] as const) {
test(`Claude-Abo über Claude Code: Anbieter wählen, Status, Chat-Turn (${theme})`, async ({ page, browserName }) => {
  test.setTimeout(90_000);
  await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const nav = page.getByRole("navigation", { name: "Settings pages" });

  // ohne Server: ehrlicher Hinweis
  await nav.getByRole("button", { name: "Models", exact: true }).click();
  const section = page.getByTestId("settings-section-ai-providers");
  await section.getByTestId("ai-provider").getByRole("button").click();
  await page.getByRole("menuitem", { name: "Claude subscription" }).click();
  await expect(section.getByTestId("claude-plan-status")).toHaveAttribute("data-state", "no-server");

  await nav.getByRole("button", { name: "Sync & server" }).click();
  await page.getByLabel("Server URL").fill(serverURL);
  await page.getByLabel("Token").fill(TOKEN);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });

  await nav.getByRole("button", { name: "Models", exact: true }).click();
  await section.getByTestId("ai-provider").getByRole("button").click();
  await page.getByRole("menuitem", { name: "Claude subscription" }).click();
  const status = section.getByTestId("claude-plan-status");
  await expect(status).toHaveAttribute("data-state", "ready", { timeout: 15_000 });
  // Ist alles bereit, steht kein Satz mehr da, nur was man tun kann.
  await expect(status.getByRole("button", { name: "Check again" })).toBeVisible();
  await section.getByRole("button", { name: "Use Claude subscription" }).click();
  await expect(section.getByText("In use")).toBeVisible();

  // Sechs Anbieter stehen als Menü, der gewählte ungekürzt im Knopf (kein Überlauf, kein Seitwärtsrollen)
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await page.waitForTimeout(300);
    const pick = section.getByTestId("ai-provider").getByRole("button");
    await expect(pick).toHaveText("Provider: Claude subscription");
    expect(await pick.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    const row = await pick.boundingBox();
    const box = await section.boundingBox();
    expect(row!.x + row!.width).toBeLessThanOrEqual(box!.x + box!.width + 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") {
      await page.mouse.move(0, 0);
      await page.screenshot({ path: `test-results/screens/web-settings-claude-plan-${theme}-${size.width}.png` });
    }
  }
  await page.setViewportSize({ width: 1280, height: 820 });

  await page.keyboard.press(`${process.platform === "darwin" ? "Meta" : "Control"}+j`);
  const panel = page.getByTestId("chat-panel");
  await expect(panel).toBeVisible();
  await panel.getByLabel("Ask Based").fill("hello");
  await panel.getByLabel("Ask Based").press("Enter");
  await expect(panel.getByTestId("assistant-message").last()).toContainText("Hi there", { timeout: 30_000 });
});
}

test("Claude-Abo in der Mac-App: der lokale Server reicht, ohne verbundenen based-server", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Models", exact: true }).click();
  const section = page.getByTestId("settings-section-ai-providers");
  await section.getByTestId("ai-provider").getByRole("button").click();
  await page.getByRole("menuitem", { name: "Claude subscription" }).click();
  const status = section.getByTestId("claude-plan-status");
  await expect(status).toHaveAttribute("data-state", "no-server");
  // Die Hülle meldet ihren lokalen Server (im Browser über den Test-Haken)
  await page.evaluate((p) => (globalThis as unknown as { __basedLocalServerTest(p: unknown): void }).__basedLocalServerTest(p), { status: "running", url: serverURL, token: TOKEN });
  await expect(status).toHaveAttribute("data-state", "ready", { timeout: 15_000 });
  // Noch kein Modell eingerichtet: das auf dem Server angemeldete Abo wird von selbst übernommen (AiConfig.adoptServerPlan),
  // ohne „Use Claude subscription“ (Mac-Test 12.12.: „Claude subscription … connected“, aber „No model is set up“).
  await expect(section.getByText("In use")).toBeVisible();
  await expect(section.getByRole("button", { name: "Use Claude subscription" })).toHaveCount(0);
});
