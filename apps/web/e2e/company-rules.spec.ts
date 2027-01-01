// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test, type Page } from "@playwright/test";
import type { ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ServerClock } from "./server-clock.js";

// Regeln für alle Agenten (24.12.2026) gegen einen echten TS-Server: der Besitzer legt sie unter Settings → Agents mit
// seinem Passwort fest, sie kommen per Sync in die App und gelten im Chat auch bei „Work freely“. Ein Admin sieht sie nur.

const webPort = Number(process.env.BASED_E2E_PORT ?? 4173);
const TOKEN = "e2e-company-token-0123456789abcdef";
const LOGIN = "owner@example.org";
const PASSWORD = "correct horse battery";
const screens = fileURLToPath(new URL("../test-results/screens", import.meta.url));
let server: ChildProcess, clock: ServerClock;
let dataDir: string;
let serverURL: string;

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browserName }) => {
  const port = 20_000 + webPort + 5800 + (browserName === "webkit" ? 100 : 0);
  serverURL = `http://127.0.0.1:${port}`;
  dataDir = mkdtempSync(join(tmpdir(), "based-e2e-company-"));
  clock = new ServerClock(["--db", join(dataDir, "based.sqlite"), "--port", String(port), "--host", "127.0.0.1", "--public-url", `http://localhost:${webPort}`], { ...process.env, BASED_TOKEN: TOKEN, BASED_LOG_LEVEL: "warning" });
  server = clock.server;
  for (let i = 0; i < 150; i++) {
    try { if ((await fetch(`${serverURL}/health`)).ok) return; } catch { /* startet noch */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("based-server did not start");
});

test.afterAll(async () => {
  if (server?.pid && server.exitCode === null) await new Promise<void>((r) => { server.once("exit", () => r()); server.kill(); setTimeout(r, 5000); });
  try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* /tmp */ }
});

const SIZES = [[1280, 820], [900, 600], [1728, 1000]] as const;

/**
 * Drei Größen, hell und dunkel (docs/quality/checklist.md): nichts ragt waagrecht aus dem Fenster. Mit
 * BASED_SCREENSHOTS=1 schreibt Chromium dazu die Bildschirmfotos nach test-results/screens.
 */
async function shots(page: Page, name: string, browserName: string, themes: readonly ("light" | "dark")[] = ["light", "dark"]) {
  for (const theme of themes) {
    await page.emulateMedia({ colorScheme: theme });
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${name} ${theme} ${width}`).toBe(true);
      if (process.env.BASED_SCREENSHOTS && browserName === "chromium") {
        await page.waitForTimeout(300); // Einblendung des Dialogs abwarten
        await page.screenshot({ path: join(screens, `company-rules-${name}-${theme}-${width}.png`) });
      }
    }
  }
  await page.emulateMedia({ colorScheme: themes[0]! });
  await page.setViewportSize({ width: 1280, height: 820 });
}

const api = async (path: string, body?: unknown, token = TOKEN) => {
  const r = await fetch(serverURL + path, { method: body === undefined ? "GET" : "POST", headers: { Authorization: "Bearer " + token, ...(body === undefined ? {} : { "Content-Type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: r.status, json: await r.json().catch(() => undefined) as Record<string, unknown> | undefined };
};

type Client = { findPages(q: string): Promise<{ title: string }[]>; agents(a: unknown): Promise<unknown> };

async function connect(page: Page, token: string) {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#prefs-sync");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.getByLabel("Server URL").fill(serverURL);
  const field = page.getByLabel("Token");
  // Hat der Server ein Konto, steht zuerst die Anmeldung da; wer ein Token tippt, behält das Feld.
  await field.fill(token);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
}

async function openAgents(page: Page) {
  await page.getByRole("navigation", { name: "Settings pages" }).waitFor();
  await page.goto("/#prefs-agent-work");
  await expect(page.getByTestId("settings-page")).toHaveAttribute("data-page", "agent-work");
}

const choice = (page: Page, area: string, label: string) => page.getByTestId("company-rules-form").getByRole("radiogroup", { name: area }).getByRole("radio", { name: label, exact: true });

test("ohne Konto: die Regeln brauchen erst ein Passwort", async ({ page, browserName }) => {
  await connect(page, TOKEN);
  await openAgents(page);
  await expect(page.getByTestId("company-rules-summary")).toContainText("Create your account on this server first");
  await expect(page.getByRole("button", { name: "Edit rules" })).toHaveCount(0);
  await page.getByTestId("company-rules-summary").evaluate((el) => el.scrollIntoView({ block: "center" }));
  await shots(page, "no-account", browserName);
  await page.getByRole("button", { name: "Open Sync & server" }).click();
  await expect(page.getByTestId("settings-page")).toHaveAttribute("data-page", "sync");
});

test("der Besitzer legt Regeln fest, und sie gelten im Chat auch bei „Work freely“", async ({ page, browserName }) => {
  test.setTimeout(150_000);
  await connect(page, TOKEN);
  expect((await api("/account/v1/setup", { login: LOGIN, password: PASSWORD })).status).toBe(201);
  await openAgents(page);
  const summary = page.getByTestId("company-rules-summary");
  await expect(summary).toHaveText("No rules yet. What agents may do is up to each person.");
  await summary.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await shots(page, "empty", browserName);

  await page.getByRole("button", { name: "Edit rules" }).click();
  const form = page.getByTestId("company-rules-form");
  await expect(form.getByRole("button", { name: /Save rules/ })).toBeDisabled();
  // Die Bereiche nehmen die ganze Breite, links bleibt keine leere Spalte.
  const [head, area] = await Promise.all([form.getByRole("heading").boundingBox(), form.getByText("Send messages", { exact: true }).boundingBox()]);
  expect(Math.abs(head!.x - area!.x)).toBeLessThan(2);
  await form.getByRole("heading").evaluate((el) => el.scrollIntoView({ block: "start" }));
  await shots(page, "form-top", browserName);
  await choice(page, "Send messages", "Always ask").click();
  await choice(page, "Delete", "Blocked").click();
  await choice(page, "Providers", "Only listed").click();
  await form.getByLabel("Allowed providers").fill("claude\nchatgpt");
  await choice(page, "Models", "Only listed").click();
  await form.getByLabel("Allowed models").fill("claude/auto\nchatgpt/auto");
  await choice(page, "Subscription fallback", "Claude").click();
  await form.getByLabel("Monthly budget (EUR)").fill("12,50");
  await shots(page, "form", browserName);

  // Eine Erlaubnis ist hier keine Regel; das falsche Passwort ändert nichts.
  const rules = form.getByRole("textbox", { name: "Rules for single tools" });
  await rules.fill("allow based.create_page");
  await form.getByLabel("Your password").fill("not my password");
  await expect(form).toContainText("Only ask and deny rules work here");
  await expect(form.getByRole("button", { name: /Save rules/ })).toBeDisabled();
  await rules.fill("deny based.create_page");
  await form.getByRole("button", { name: /Save rules/ }).click();
  await expect(form.getByRole("alert")).toBeVisible();
  await form.getByRole("alert").evaluate((el) => el.scrollIntoView({ block: "end" }));
  await shots(page, "wrong-password", browserName);
  expect((await api("/agents/v1/policy")).json).toMatchObject({ active: false });

  await form.getByLabel("Your password").fill(PASSWORD);
  await form.getByRole("button", { name: /Save rules/ }).click();
  await expect(summary).toContainText("Monthly budget: €12.5.");
  expect((await api("/agents/v1/policy")).json).toMatchObject({ policy: { execution: {
    providers: ["claude", "chatgpt"], models: ["claude/auto", "chatgpt/auto"], monthlyBudgetEUR: 12.5, subscriptionFallback: "claude/auto",
  } } });
  await expect(summary).toContainText("Blocked: Delete. Always asked: Send messages. 1 more rule for single tools.");
  // Zurück zur Zeile: sie ist im Bild und ihr Knopf hat den Fokus.
  await expect(page.getByTestId("company-rules-saved")).toBeInViewport();
  await expect(page.getByRole("button", { name: "Edit rules" })).toBeFocused();
  await shots(page, "saved", browserName);

  // Der Record kommt per Sync; „Work freely“ hebt die Regel nicht auf.
  await page.waitForFunction(async () => !!await (globalThis as unknown as { __based: { client: Client } }).__based.client.agents({ op: "company" }));
  await page.waitForFunction(() => "__basedChat" in globalThis);
  await page.evaluate(async () => {
    await (globalThis as unknown as { __based: { client: Client } }).__based.client.agents({ op: "saveMain", patch: { mode: "free", rules: "allow based.*" } });
    (globalThis as unknown as { __basedChat: { useScript(s: unknown): void } }).__basedChat.useScript([{ tool: "create_page", input: { title: "Forbidden page" } }, { text: "Done." }]);
  });
  await page.keyboard.press((process.platform === "darwin" ? "Meta" : "Control") + "+j");
  const panel = page.getByTestId("chat-panel");
  await panel.getByLabel("Ask Based").fill("Create a page");
  await panel.getByLabel("Ask Based").press("Enter");
  await expect(panel.getByTestId("tool-card").first()).toHaveAttribute("data-status", "failed");
  expect(await page.evaluate(async () => (await (globalThis as unknown as { __based: { client: Client } }).__based.client.findPages("Forbidden page")).length)).toBe(0);
});

test("ein Admin sieht die Regeln und kann sie nicht ändern", async ({ page, browserName }) => {
  const made = await api("/members/v1/invites", { login: "noah@example.org", role: "admin" });
  expect(made.status).toBeLessThan(300);
  const joined = await api("/members/v1/join", { code: made.json!.code, password: "noahs long password", name: "Browser" }, "");
  const token = String(joined.json?.token ?? "");
  expect(token).toMatch(/^bdo_/);
  await connect(page, token);
  await openAgents(page);
  await expect(page.getByTestId("company-rules-summary")).toContainText("Only the owner of this server can change this.");
  await expect(page.getByTestId("company-rules-text")).toHaveText("deny based.create_page");
  await expect(page.getByRole("button", { name: "Edit rules" })).toHaveCount(0);
  await page.getByTestId("company-rules-text").evaluate((el) => el.scrollIntoView({ block: "center" }));
  await shots(page, "admin", browserName);
});

test("mit zweitem Faktor fragt das Formular nach dem Code", async ({ page, browserName }) => {
  test.setTimeout(150_000);
  const { secret } = (await api("/two-factor/v1/start", { current: PASSWORD })).json as { secret: string };
  expect((await api("/two-factor/v1/confirm", { code: await clock.appCode(secret) })).status).toBe(200);
  await connect(page, TOKEN);
  await openAgents(page);
  await page.getByRole("button", { name: "Edit rules" }).click();
  const form = page.getByTestId("company-rules-form");
  const save = form.getByRole("button", { name: /Save rules/ }), field = form.getByLabel("Code from your authenticator app");
  await choice(page, "Share pages", "Blocked").click();
  await form.getByLabel("Your password").fill(PASSWORD);
  await expect(field).toHaveCount(0);
  await save.click();
  // Das Feld steht jetzt da, ohne Fehlermeldung und mit dem Fokus; ohne Code geht nichts.
  await expect(field).toBeFocused();
  await expect(form.getByRole("alert")).toHaveCount(0);
  await expect(save).toBeDisabled();
  await field.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await shots(page, "code", browserName);
  await field.fill("000000");
  await save.click();
  await expect(form.getByRole("alert")).toContainText("This code is wrong");
  await expect(choice(page, "Share pages", "Blocked")).toBeChecked();
  await field.fill(await clock.appCode(secret));
  await save.click();
  await expect(page.getByTestId("company-rules-summary")).toContainText("Blocked: Share pages, Delete.");
});

test("Schwärzen gilt mit einem Schalter auch am Server, und ein zweites Gerät übernimmt es", async ({ page, browser, baseURL, browserName }) => {
  test.setTimeout(120_000);
  const open = async (p: Page) => {
    await connect(p, TOKEN);
    await p.goto("/#prefs-agent-privacy");
    await expect(p.getByText("The same setting applies to agent runs on your Based server and on your other devices.")).toBeVisible();
  };
  const saved = async () => (await api("/agents/v1/redaction")).json;
  await open(page);
  await expect(page.getByRole("switch", { name: "Redact sensitive details", exact: true })).not.toBeChecked();
  expect(await saved()).toEqual({ configured: false });
  await page.getByRole("switch", { name: "Redact sensitive details", exact: true }).click();
  await page.getByLabel("Names to redact").fill("Ann Lee");
  await expect.poll(saved).toMatchObject({ configured: true, enabled: true, names: ["Ann Lee"] });
  await shots(page, "redaction", browserName);
  const other = await browser.newContext({ baseURL: baseURL! });
  try {
    const second = await other.newPage();
    await open(second);
    await expect(second.getByRole("switch", { name: "Redact sensitive details", exact: true })).toBeChecked();
    await expect(second.getByLabel("Names to redact")).toHaveValue("Ann Lee");
  } finally { await other.close(); }
});
