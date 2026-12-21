// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test, type Locator } from "@playwright/test";

type Fixture = { review: string; url: string; row: string; run: string; blocked: string; retry: string; schedule: string };
const token = "test-token-0123456789";

test("Auftrag und Routine synchronisieren, nur den sicheren Fehlschlag am Server wiederholen", async ({ page, baseURL, browserName }) => {
  test.setTimeout(100000);
  const inspect = async (name: string, control: Locator) => {
    if (process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium") return;
    const original = page.viewportSize()!;
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      for (const [width, height] of [[1280, 820], [900, 600], [1728, 1000], [390, 844]] as const) {
        await page.setViewportSize({ width, height });
        await page.waitForTimeout(220);
        await control.scrollIntoViewIfNeeded();
        await expect(control).toBeInViewport();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
        await page.screenshot({ path: `../../docs/design/screens/web-accept-${name}-${theme}-${width}.jpg`, quality: 85 });
      }
    }
    await page.setViewportSize(original);
  };
  const child = fork("test/agent-browser.ts", [baseURL!], {
    cwd: fileURLToPath(new URL("../../server", import.meta.url)), execArgv: ["--import", "tsx"],
  });
  try {
    const data = await new Promise<Fixture>((resolve, reject) => {
      child.once("message", resolve);
      child.once("error", reject);
      child.once("exit", code => reject(new Error("Testserver beendet " + code)));
    });
    let closed = 0;
    child.on("message", (value: { action?: string }) => { if (value.action === "close") closed++; });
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
    await page.goto("/#agent-" + data.blocked);
    await expect(detail).toContainText("Retry blocked");
    await expect(detail.getByRole("button", { name: /^Retry/ })).toHaveCount(0);
    await page.goto("/#agent-" + data.review);
    const issue = detail.getByRole("region", { name: "GitHub issue" });
    await expect(issue).toContainText("fixture/site #42");
    await issue.getByRole("button", { name: "Review GitHub issue" }).click();
    await issue.getByRole("button", { name: "Cancel" }).click();
    await issue.getByRole("button", { name: "Review GitHub issue" }).click();
    const confirm = issue.getByRole("button", { name: "Close issue on GitHub" });
    await expect(confirm).toBeVisible();
    expect(closed).toBe(0);
    await confirm.scrollIntoViewIfNeeded();
    await inspect("issue", confirm);
    await confirm.click();
    await expect.poll(() => closed).toBe(1);
    await expect(issue).toContainText("Closed on GitHub", { timeout: 20000 });
    await expect(confirm).toHaveCount(0);
    expect(closed).toBe(1);
    await page.goto("/#team");
    await page.getByTestId("team-agents").getByRole("button", { name: /^Scout/ }).click();
    await page.getByRole("button", { name: "Edit Scout", exact: true }).click();
    const targets = page.getByTestId("write-targets");
    await expect(targets).toContainText("Clients");
    await expect(targets.getByRole("button", { name: /Result: Result/ })).toBeVisible();
    await targets.getByText("Clients", { exact: true }).scrollIntoViewIfNeeded();
    await inspect("scope", targets.getByText("Clients", { exact: true }));
    await targets.getByText("Clients", { exact: true }).click();
    await expect(targets).toContainText("No targets allowed");
    await page.getByTestId("team-agent-dialog").getByRole("button", { name: /^Save/ }).click();
    await expect(page.getByTestId("team-agent-dialog")).toHaveCount(0);
    await page.getByRole("button", { name: "Edit Scout", exact: true }).click();
    await expect(targets).toContainText("No targets allowed");
    await page.getByTestId("team-agent-dialog").getByRole("button", { name: "Cancel" }).click();
    await page.getByTestId("team-agents").getByRole("button", { name: /^Main agent/ }).click();
    await page.getByRole("button", { name: "Main agent settings" }).click();
    await targets.getByText("Allow only selected targets").click();
    await targets.getByText("Clients", { exact: true }).click();
    await page.getByRole("button", { name: "Save write targets" }).click();
    await expect.poll(() => query({ op: "main" })).toMatchObject({ writeScope: { databases: [{ id: expect.any(String) }] } });
    await expect(query({ op: "saveMain", expectedScope: null, patch: { writeScope: { pages: [], databases: [] } } })).rejects.toThrow(/Write targets changed/);
    await targets.getByText("Allow only selected targets").click();
    await page.getByRole("button", { name: "Save write targets" }).click();
    await expect.poll(() => query({ op: "main" })).not.toHaveProperty("writeScope");
  } finally {
    child.kill();
  }
});
