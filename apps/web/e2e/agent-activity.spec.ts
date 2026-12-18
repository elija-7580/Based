// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

type Fixture = { url: string; row: string; run: string; blocked: string; retry: string; schedule: string };
const token = "test-token-0123456789";

test("Auftrag und Routine synchronisieren, nur den sicheren Fehlschlag am Server wiederholen", async ({ page, baseURL }) => {
  test.setTimeout(60000);
  const child = fork("test/agent-browser.ts", [baseURL!], {
    cwd: fileURLToPath(new URL("../../server", import.meta.url)), execArgv: ["--import", "tsx"],
  });
  try {
    const data = await new Promise<Fixture>((resolve, reject) => {
      child.once("message", resolve);
      child.once("error", reject);
      child.once("exit", code => reject(new Error("Testserver beendet " + code)));
    });
    const mcp = async (id: string) => {
      const response = await fetch(data.url + "/mcp", {
        method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "run_tool", arguments: { name: "get_run", args: { run_id: id } } } }),
      });
      return response.text();
    };
    const query = (action: object) => page.evaluate(a => {
      type Client = { agents(q: object): Promise<unknown> };
      return (globalThis as unknown as { __based: { client: Client } }).__based.client.agents(a);
    }, action);
    expect(await mcp(data.run)).toContain("based://page/" + data.row);
    await page.goto("/");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await page.getByRole("button", { name: "Settings" }).click();
    await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Sync & server" }).click();
    await page.getByLabel("Server URL").fill(data.url);
    await page.getByLabel("Token").fill(token);
    await page.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20000 });
    await page.keyboard.press("Escape");
    await expect.poll(() => query({ op: "runActivity", id: data.run })).toMatchObject({
      model: "local/fixture", trigger: "assignment", target: { type: "page", id: data.row }, result: "Proposal ready",
    });
    expect(await query({ op: "runActivity", id: data.blocked })).toMatchObject({ retry: false, blocked: expect.stringContaining("test_write") });
    await expect(query({ op: "retryRun", id: data.blocked, attempt: 0 })).rejects.toThrow(/test_write/);
    expect(await query({ op: "scheduleActivity", id: data.schedule })).toMatchObject({ last: { retry: true, reason: "Fixture temporarily unavailable" } });
    await page.goto("/#agent-" + data.retry);
    const detail = page.getByTestId("agent-detail");
    await expect(detail).toContainText("Fixture temporarily unavailable");
    await detail.getByRole("button", { name: /^Retry\b/ }).click();
    await expect.poll(() => mcp(data.retry), { timeout: 20000 }).toContain("Recovered on server 2");
    await expect(detail).toContainText("Recovered on server 2", { timeout: 20000 });
    await expect(query({ op: "retryRun", id: data.retry })).rejects.toThrow(/Stand geändert/);
    expect(await mcp(data.blocked)).toContain("Retry blocked");
  } finally {
    child.kill();
  }
});
