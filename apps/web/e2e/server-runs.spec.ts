// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

// Plan „Based benutzbar machen“, Etappe 2b (12.12.2026): eine KI-Laufzeit. Führt der verbundene Server Läufe aus und
// ist dort ein Anbieter bereit, beansprucht die App keinen wartenden Lauf (der Server führt ihn aus); die
// Einstellungen sagen dasselbe. Ohne Server führt die App ihn wie bisher selbst aus. Der Server ist eine Attrappe.

const SERVER = "https://workspace-server.test";
const SIDECAR = "http://based-server.test";
const TOKEN = "workspace-fixture-token";
const MAIN = "00000000-0000-4000-8000-0000000a6e17";

async function start(page: Page, sync: "executes" | "idle" | "none") {
  // Persist the workspace connection before startup, exactly like the sync migration fixtures.
  // A Mac can have a signed-in coding sidecar even when the workspace is entirely local.
  if (sync !== "none") {
    await page.addInitScript(([url, token]) => {
      if (sessionStorage.getItem("runs-init")) return;
      localStorage.setItem("based.sync", JSON.stringify({ url, token }));
      sessionStorage.setItem("runs-init", "1");
    }, [SERVER, TOKEN] as const);
  }
  for (const target of [SERVER, SIDECAR]) await page.route(`${target}/**`, (route) => {
    const path = new URL(route.request().url()).pathname;
    const executes = target === SIDECAR || sync === "executes";
    if (path === "/agents/v1/providers" && target === SERVER && route.request().headers().authorization !== "Bearer " + TOKEN) {
      return route.fulfill({ status: 401, json: { error: "missing workspace token" } });
    }
    if (path === "/agents/v1/providers") return route.fulfill({ contentType: "application/json", body: JSON.stringify({ executes, providers: [{ id: "claude", name: "Claude plan", kind: "plan", ready: true, summary: "Logged in.", isDefault: true }] }) });
    return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "not here" }) });
  });
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#team");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.waitForFunction(() => "__basedTasks" in globalThis);
  await page.evaluate((url) => (globalThis as unknown as { __basedLocalServerTest(p: unknown): void }).__basedLocalServerTest({ status: "running", url, token: "sidecar-token" }), SIDECAR);
  await page.evaluate(() => {
    const t = (globalThis as unknown as { __basedTasks: { useAgentScript(s: unknown[]): void } }).__basedTasks;
    t.useAgentScript([{ text: "Done in the app." }]);
  });
}

async function queue(page: Page, expected: "executes" | "idle" | "none") {
  const fixture = await page.evaluate(async (main) => {
    type Client = { agents: (a: unknown) => Promise<{ id: string; data?: { status: string } }> };
    const c = (globalThis as unknown as { __basedTasks: { runtime: { client: Client; agentsTick(): Promise<void>; server(): { refresh(): Promise<void>; owns(): boolean; getState(): { reachable: boolean } } } } }).__basedTasks.runtime;
    await c.server().refresh();
    const r = await c.client.agents({ op: "createRun", data: { kind: "subagent", status: "queued", agentID: main, title: "Sort my inbox", instructions: "Sort my inbox" } });
    await c.agentsTick();
    return { id: r.id, serverOwned: c.server().owns(), reachable: c.server().getState().reachable };
  }, MAIN);
  expect(fixture.reachable).toBe(expected !== "none");
  expect(fixture.serverOwned).toBe(expected === "executes");
  return fixture.id;
}

const status = (page: Page, id: string) => page.evaluate(async (runID) => {
  type Client = { agents: (a: unknown) => Promise<{ id: string; data: { status: string } }[]> };
  const c = (globalThis as unknown as { __basedTasks: { runtime: { client: Client } } }).__basedTasks.runtime.client;
  return (await c.agents({ op: "runs" })).find((r) => r.id === runID)?.data.status;
}, id);

test("Server führt aus: die App lässt wartende Läufe liegen, die Einstellungen sagen es", async ({ page }) => {
  await start(page, "executes");
  const id = await queue(page, "executes");
  await page.waitForTimeout(500);
  expect(await status(page, id)).toBe("queued");
  await page.getByRole("navigation", { name: "Workspace" }).getByRole("button", { name: "Settings" }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Agents", exact: true }).click();
  // Normal ist still: nur wenn geplante Läufe am offenen Based hängen, sagt es die Seite (Test unten).
  await expect(page.getByTestId("settings-page")).toHaveAttribute("data-page", "agent-work");
  await expect(page.getByTestId("schedules-where")).toHaveCount(0);
});

test("Server führt nicht aus: die App führt den Lauf selbst aus", async ({ page }) => {
  await start(page, "idle");
  const id = await queue(page, "idle");
  await expect.poll(() => status(page, id), { timeout: 10_000 }).toBe("done");
});


test("Ein angemeldeter lokaler Coding-Server übernimmt keine Läufe eines nicht synchronisierten Workspace", async ({ page }) => {
  await start(page, "none");
  const id = await queue(page, "none");
  await expect.poll(() => status(page, id), { timeout: 10_000 }).toBe("done");
  await page.goto("/#prefs-agent-work");
  await expect(page.getByTestId("schedules-where")).toHaveText("Scheduled runs start while Based is open on this device.");
});
