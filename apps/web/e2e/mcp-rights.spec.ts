// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { areaMore } from "./area-more.js";
import { expect, test, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const webPort = Number(process.env.BASED_E2E_PORT ?? 4173);
const TOKEN = "e2e-mcp-rights-token-0123456789";
const serverDir = fileURLToPath(new URL("../../server", import.meta.url));
let server: ChildProcess;
let dataDir: string;
let serverURL: string;

test.beforeAll(async ({ browserName }) => {
  const port = 20_000 + webPort + 5400 + (browserName === "webkit" ? 50 : 0);
  serverURL = `http://127.0.0.1:${port}`;
  dataDir = mkdtempSync(join(tmpdir(), "based-e2e-mcp-rights-"));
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
  try { if (dataDir) rmSync(dataDir, { recursive: true, force: true }); } catch { /* /tmp */ }
});

/** Ein Werkzeug über MCP aufrufen, wie es eine KI-App tut (Streamable HTTP, zustandslos). */
async function mcp(name: string, args: Record<string, unknown> = {}, token = TOKEN): Promise<string> {
  const r = await fetch(`${serverURL}/mcp`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "run_tool", arguments: { name, args } } }),
  });
  const j = (await r.json()) as { result?: { content: { text: string }[] }; error?: { message: string } };
  if (!j.result) throw new Error(j.error?.message ?? `MCP ${r.status}`);
  return j.result.content.map((c) => c.text).join("\n");
}

async function openSettings(page: Page, name: string) {
  await page.getByRole("navigation", { name: "Workspace" }).getByRole("button", { name: "Settings" }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name, exact: true }).click();
}

async function start(page: Page) {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const welcome = page.getByTestId("welcome");
  if (await welcome.isVisible().catch(() => false)) {
    await welcome.getByRole("button", { name: "Skip" }).click();
    await welcome.getByRole("button", { name: /Start empty/ }).click();
  }
  await openSettings(page, "Sync & server");
  await page.getByLabel("Server URL").fill(serverURL);
  await page.getByLabel("Token").fill(TOKEN);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
  await page.keyboard.press("Escape");
  await page.goto("/#notifications");
}

test("MCP client needs a separate personal decision for each deletion", async ({ page }) => {
  test.setTimeout(90_000);
  const app = await fetch(serverURL + "/devices/mcp", {
    method: "POST", headers: { Authorization: "Bearer " + TOKEN, "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Review test", commands: ["trash_page", "delete_forever"] }),
  });
  expect(app.status).toBe(201);
  const { token } = await app.json() as { token: string };
  expect(await mcp("list_pages", {}, token)).toContain("not enabled");
  const id = /id: ([0-9A-Fa-f-]{36})/.exec(await mcp("create_page", { title: "Review me" }))![1]!;
  expect(await mcp("trash_page", { id }, token)).toContain("Asked the user");
  expect(await mcp("list_trash")).not.toContain("Review me");
  await start(page);
  await areaMore(page, /^AI requests/);
  const dialog = page.getByTestId("inbox-requests");
  await dialog.getByRole("button", { name: /Review: Move to Trash/ }).click({ timeout: 20_000 });
  await expect(dialog).toContainText(id);
  await dialog.getByRole("button", { name: "Allow once" }).click();
  await expect.poll(() => mcp("list_trash"), { timeout: 20_000 }).toContain("Review me");
  expect(await mcp("delete_forever", { ids: [id] }, token)).toContain("Asked the user");
  await dialog.getByRole("button", { name: /Review: Delete forever/ }).click({ timeout: 20_000 });
  await dialog.getByRole("button", { name: "Decline" }).click();
  await expect(dialog).toContainText("Request declined.");
  expect(await mcp("list_trash")).toContain("Review me");
});
