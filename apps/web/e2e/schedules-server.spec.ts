import { expect, test } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// BSD-243 Teil 3b: Einstellungen → Agents → Schedules sagt, ob Zeitpläne auch bei geschlossener App laufen
// (Server mit Modellzugang meldet agents.runsOnServer in /sync/v2/info).

const webPort = Number(process.env.BASED_E2E_PORT ?? 4173);
const TOKEN = "e2e-schedules-token-0123456789";
const serverDir = fileURLToPath(new URL("../../server", import.meta.url));
let server: ChildProcess;
let dataDir: string;
let serverURL: string;

test.beforeAll(async ({ browserName }) => {
  const port = 20_000 + webPort + 1000 + (browserName === "webkit" ? 50 : 0);
  serverURL = `http://127.0.0.1:${port}`;
  dataDir = mkdtempSync(join(tmpdir(), "based-e2e-sched-"));
  // Schlüssel nur, damit der Server „runsOnServer“ meldet; es wird kein Lauf gestartet.
  server = spawn("pnpm", ["exec", "tsx", "src/main.ts", "--db", join(dataDir, "based.sqlite"), "--port", String(port), "--host", "127.0.0.1", "--public-url", `http://localhost:${webPort}`], {
    cwd: serverDir, env: { ...process.env, BASED_TOKEN: TOKEN, BASED_LOG_LEVEL: "warning", BASED_ANTHROPIC_API_KEY: "sk-ant-e2e-not-used" }, stdio: ["ignore", "ignore", "inherit"], detached: true,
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

test("BSD-243: Hinweis unter Schedules – ohne Server nur bei offener App, am Server kein Hinweis mehr", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.getByRole("navigation", { name: "Workspace" }).getByRole("button", { name: "Settings", exact: true }).click();
  const nav = page.getByRole("navigation", { name: "Settings pages" });
  const open = async (name: "Agents" | "Sync & server") => {
    await nav.getByRole("button", { name, exact: true }).click();
    await expect(page.getByTestId("settings-page")).toHaveAttribute("data-page", name === "Agents" ? "agent-work" : "sync");
  };
  await open("Agents");
  await expect(page.getByTestId("schedules-where")).toHaveText("Scheduled runs start while Based is open on this device.");
  await open("Sync & server");
  await page.getByLabel("Server URL").fill(serverURL);
  await page.getByLabel("Token").fill(TOKEN);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
  await open("Agents");
  const hint = page.getByTestId("schedules-where");
  // Am Server laufen sie immer: das ist der Normalfall und steht nicht da.
  await expect(page.getByText("Schedules", { exact: true })).toBeVisible();
  await expect(hint).toHaveCount(0);
});
