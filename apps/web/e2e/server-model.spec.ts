// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test as base } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { withWorkspaceOrigin } from "./persistent-workspace.js";

// WebKit auf dem Mac kann trotz neuem Profil den lokalen Speicher des vorigen Testservers öffnen.
const test = base.extend({
  baseURL: async ({ baseURL, browserName }, use) => {
    if (browserName === "webkit") await withWorkspaceOrigin(baseURL!, use);
    else await use(baseURL);
  },
});

const webPort = Number(process.env.BASED_E2E_PORT ?? 4173);
const TOKEN = "e2e-chatgpt-token-0123456789";
const serverDir = fileURLToPath(new URL("../../server", import.meta.url));
const FAKE = fileURLToPath(new URL("../../../packages/brain/test/fixtures/fake-acp-agent.mjs", import.meta.url));

for (const provider of ["chatgpt", "claude"] as const) {
  test.describe(provider, () => {
    let server: ChildProcess;
    let dataDir: string;
    let serverURL: string;

    test.beforeEach(async ({ browserName, baseURL }) => {
      const serverPort = 20_000 + webPort + (provider === "claude" ? 4100 : 3800) + (browserName === "webkit" ? 100 : 0);
      serverURL = `http://127.0.0.1:${serverPort}`;
      dataDir = mkdtempSync(join(tmpdir(), "based-e2e-chatgpt-"));
      const root = realpathSync(mkdtempSync(join(dataDir, "root-")));
      const bin = join(dataDir, "bin");
      mkdirSync(bin);
      const cli = provider === "claude" ? "claude" : "codex";
      const file = join(bin, cli);
      if (provider === "claude") {
        writeFileSync(file, "#!/bin/sh\necho '2.1.0 (Claude Code)'\n");
        writeFileSync(join(dataDir, ".claude.json"), JSON.stringify({ oauthAccount: { organizationName: "Test" } }));
      } else {
        writeFileSync(file, "#!/bin/sh\nif [ \"$1\" = \"login\" ]; then echo 'Logged in using ChatGPT' >&2; exit 0; fi\necho 'codex-cli 0.58.0'\n");
      }
      chmodSync(file, 0o755);
      const agents = join(dataDir, "agents.json");
      writeFileSync(agents, JSON.stringify(["codex", "claude", "gemini", "opencode"].map(id =>
        id === cli ? { id, command: process.execPath, args: [FAKE] } : { id, enabled: false })));
      server = spawn(process.execPath, ["--import", "tsx", "src/main.ts", "--db", join(dataDir, "based.sqlite"), "--port", String(serverPort), "--host", "127.0.0.1",
        "--public-url", baseURL!, "--coding-root", root, "--coding-agents", agents], {
        cwd: serverDir,
        env: { HOME: dataDir, PATH: `${bin}:${process.env.PATH}`, BASED_TOKEN: TOKEN, BASED_LOG_LEVEL: "warning" },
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

    test.afterEach(() => {
      server?.kill();
      if (dataDir) rmSync(dataDir, { recursive: true, force: true });
    });

    test("Serverabo nach früherer Übernahme und Neustart ohne lokalen Schlüssel", async ({ playwright, browserName, baseURL }) => {
      test.setTimeout(60_000);
      // WebKit only persists OPFS in a persistent browser profile.
      const profile = await playwright[browserName].launchPersistentContext(join(dataDir, "profile"), { baseURL: baseURL! });
      try {
        const page = profile.pages()[0] ?? await profile.newPage();
        await page.addInitScript(() => localStorage.setItem("based.ai.serverPlanAdopted", "1"));
        await page.goto("/");
        await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
        await page.getByRole("button", { name: "Settings", exact: true }).click();
        await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Sync & server" }).click();
        await page.getByLabel("Server URL").fill(serverURL);
        await page.getByLabel("Token").fill(TOKEN);
        await page.getByRole("button", { name: "Connect", exact: true }).click();
        await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });

        await page.keyboard.press("Escape");
        for (const restart of [false, true]) {
          if (restart) {
            await page.reload();
            await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
          }
          // Nach dem Neuladen kommt der offene Chat von selbst wieder: dieselbe Taste schlösse ihn, solange er noch lädt.
          if (!restart) await page.keyboard.press(`${process.platform === "darwin" ? "Meta" : "Control"}+j`);
          const panel = page.getByTestId("chat-panel");
          await expect(panel).toBeVisible();
          await expect(panel.getByTestId("chat-model")).toHaveText(provider === "claude" ? "Claude" : "ChatGPT", { useInnerText: true });
          // Im Panel steht der kurze Name; dass es das Abo ist, sagt das Menü
          await panel.getByRole("button", { name: /^Model:/ }).click();
          await expect(panel.getByRole("option", { selected: true }).first()).toHaveAccessibleName(/Subscription/);
          await page.keyboard.press("Escape");
          await expect(panel.getByText(/Set up a model/)).toHaveCount(0);
          const count = restart ? 1 : 0;
          await expect(panel.getByTestId("assistant-message")).toHaveCount(count);
          await panel.getByLabel("Ask Based").fill("hello");
          await panel.getByLabel("Ask Based").press("Enter");
          const answer = panel.getByTestId("assistant-message").nth(count);
          await expect(answer).toContainText("Hi there", { timeout: 30_000 });
          await expect(answer).toHaveAttribute("data-done", "");
          await expect(panel.getByRole("button", { name: "Send", exact: true })).toBeVisible();
        }
      } finally {
        await profile.close();
      }
    });
  });
}
