// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Einstieg mit KI: Modell verbinden, Team anstellen, Memories aus einem anderen Assistenten übernehmen, eine KI-App am
// echten Based-Server anschließen. Der Anbieter (Mistral) wird im Browser abgefangen, die KI-App spielt der Test selbst.
const webPort = Number(process.env.BASED_E2E_PORT ?? 4173);
const TOKEN = "e2e-ai-setup-token-0123456789";
const serverDir = fileURLToPath(new URL("../../server", import.meta.url));
const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }];
let server: ChildProcess, dataDir: string, serverURL: string;

test.beforeAll(async ({ browserName }) => {
  const port = 20_000 + webPort + 6300 + (browserName === "webkit" ? 50 : 0);
  serverURL = `http://127.0.0.1:${port}`;
  dataDir = mkdtempSync(join(tmpdir(), "based-e2e-ai-setup-"));
  server = spawn(process.execPath, ["--import", "tsx", "src/main.ts", "--db", join(dataDir, "based.sqlite"), "--port", String(port), "--host", "127.0.0.1", "--public-url", `http://localhost:${webPort}`], {
    cwd: serverDir, env: { ...process.env, BASED_TOKEN: TOKEN, BASED_LOG_LEVEL: "warning" }, stdio: ["ignore", "ignore", "inherit"],
  });
  for (let i = 0; i < 150; i++) {
    try { if ((await fetch(`${serverURL}/health`)).ok) return; } catch { /* startet noch */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("based-server did not start");
});
test.afterAll(() => { server?.kill(); if (dataDir) rmSync(dataDir, { recursive: true, force: true }); });

const step = (page: Page) => page.getByTestId("tour-step");
const at = (page: Page, name: string) => expect(step(page)).toHaveAttribute("data-step", name);
const button = (page: Page, name: string | RegExp) => step(page).getByRole("button", { name, ...(typeof name === "string" ? { exact: true } : {}) });

/** Farben umschalten wie mit der Taste, ohne den Fokus in ein Feld zu verlegen. */
async function setTheme(page: Page, theme: "light" | "dark") {
  if (await page.locator("html").getAttribute("data-theme") !== theme) await page.keyboard.press("ControlOrMeta+Shift+l");
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
}

/** Knöpfe im Fenster, nichts läuft über den Rand; mit BASED_SCREENSHOTS=1 dazu Bilder. */
async function look(page: Page, name: string, browserName: string) {
  for (const theme of ["light", "dark"] as const) {
    await setTheme(page, theme);
    for (const size of SIZES) {
      await page.setViewportSize(size);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${name} ${size.width}`).toBe(true);
      const cut = await step(page).evaluate((el) => [...el.querySelectorAll<HTMLElement>("button, input, textarea, .setup-row")].filter((x) => { const r = x.getBoundingClientRect(); return r.width > 0 && (r.right > innerWidth + 1 || r.left < -1); }).map((x) => x.textContent));
      expect(cut, `${name} ${size.width}`).toEqual([]);
      await expect(step(page).locator(".tour-next button"), `${name} ${size.width}`).toBeInViewport({ ratio: 1 });
      if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") {
        await page.mouse.move(0, 0);
        await page.screenshot({ path: `test-results/screens/ai-setup-${name}-${theme}-${size.width}.png`, animations: "disabled" });
      }
    }
  }
  await setTheme(page, "light");
  await page.setViewportSize(SIZES[0]!);
}

async function mcp(name: string, args: Record<string, unknown>, token: string): Promise<string> {
  const r = await fetch(`${serverURL}/mcp`, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "run_tool", arguments: { name, args } } }),
  });
  return JSON.stringify(await r.json());
}

const ANSWER = "Here you go:\n```json\n" + JSON.stringify({ from: "ChatGPT", memories: [
  { type: "Preference", body: "Prefers short answers in German." }, { type: "Work", body: "Builds a notes app called Based." },
  { type: "Profile", body: "Uses a Mac and an iPhone." }, { type: "Profile", body: "Takes medication every morning.", sensitive: true },
] }) + "\n```";

test("Einstieg mit KI: Modell, Team, Kontext und eine KI-App am echten Server", async ({ playwright, browserName, baseURL }) => {
  test.setTimeout(180_000);
  const dir = mkdtempSync(join(tmpdir(), "based-ai-setup-"));
  const ctx: BrowserContext = await playwright[browserName].launchPersistentContext(dir, { baseURL: baseURL!, viewport: SIZES[0]! });
  await ctx.addInitScript(() => { (globalThis as { __basedWelcome?: boolean }).__basedWelcome = true; if (!localStorage.getItem("based.ai.enabled")) localStorage.setItem("based.ai.enabled", "false"); });
  const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" };
  const sent: string[] = [];
  await ctx.route("https://api.mistral.ai/**", async (route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    if (req.url().endsWith("/models")) return route.fulfill({ headers: cors, json: { data: [{ id: "mistral-large-latest" }, { id: "mistral-small-latest" }] } });
    sent.push(req.postData() ?? "");
    const content = JSON.stringify({ add: [{ name: "Meeting prep", role: "Prepares your meetings from your notes", instructions: "Read the notes first.", model: "mistral/mistral-large-latest" }] });
    return route.fulfill({ headers: { ...cors, "Content-Type": "text/event-stream" }, body: `data: ${JSON.stringify({ choices: [{ index: 0, delta: { role: "assistant", content } }] })}\n\ndata: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n` });
  });
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Start on this device" }).click();
    await at(page, "welcome");
    await button(page, "Continue").click();
    await at(page, "data");
    await button(page, "Continue").click();

    // 1 · Modelle: noch ohne „team“, weil AI aus ist
    await at(page, "models");
    await expect(page.getByTestId("tour-progress")).toHaveAttribute("aria-label", "Step 3 of 7");
    await expect(button(page, "Continue")).toBeFocused();
    await look(page, "models", browserName);
    await button(page, "Add key for Mistral").click();
    const mistral = page.getByTestId("setup-model-mistral");
    await mistral.getByLabel("API key").fill("e2e-not-a-key");
    await mistral.getByLabel("API key").press("ArrowRight");
    await at(page, "models"); // Pfeile im Feld blättern nicht
    await mistral.getByRole("button", { name: "Load models" }).click();
    await mistral.getByRole("button", { name: "mistral-large-latest" }).click();
    await look(page, "models-key", browserName);
    await mistral.getByRole("button", { name: "Save" }).click();
    await expect(mistral).toContainText("Connected");
    await expect(page.getByTestId("tour-progress")).toHaveAttribute("aria-label", "Step 3 of 8");
    await button(page, "Continue").click();

    // 2 · Team: Vorschlag, ein Satz an den Main Agent, zurücknehmen, noch einmal, einen weglassen, anstellen
    await at(page, "team");
    const team = page.getByTestId("setup-team");
    await expect(team.getByRole("listitem")).toHaveCount(4);
    await expect(team.getByRole("listitem").nth(1)).toContainText("mistral-large-latest");
    await look(page, "team", browserName);
    const say = async () => { await page.getByLabel("Tell your main agent what else you need").fill("Someone who prepares my meetings"); await page.keyboard.press("Enter"); await expect(team).toContainText("Meeting prep"); };
    await say();
    expect(sent[0]).toContain("Someone who prepares my meetings");
    await button(page, "Undo").click();
    await expect(team.getByRole("listitem")).toHaveCount(4);
    await say();
    await look(page, "team-asked", browserName);
    await button(page, "Leave out Security reviewer").click();
    await button(page, "Hire this team").click();

    // 3 · Kontext: einfügen, prüfen, Privates bleibt draußen, bis man es nimmt
    await at(page, "context");
    await button(page, "Copy question").click();
    await look(page, "context", browserName);
    await page.getByLabel("Answer").fill("No idea what you mean:");
    await expect(step(page)).toContainText("There is no list in this answer");
    await page.getByLabel("Answer").fill(ANSWER);
    await page.reload();
    await button(page, "Look at 4 things").click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("4 things about you");
    await expect(step(page)).not.toContainText("medication");
    await look(page, "review", browserName);
    await button(page, "Leave out: Uses a Mac and an iPhone.").click();
    await button(page, "Look at it").click();
    await expect(step(page)).toContainText("Takes medication every morning.");
    await button(page, "Save 2 memories").click();
    await expect(page.getByTestId("setup-memories")).toContainText("Saved 2 memories from ChatGPT");
    await page.getByLabel("Answer").fill(ANSWER);
    await expect(button(page, "Look at 2 things")).toBeVisible(); // Gespeichertes kommt nicht noch einmal
    await page.getByLabel("Answer").fill("");
    await button(page, "Continue").click();

    // 4 · Apps: ohne Server der Weg dorthin und zurück in denselben Schritt
    await at(page, "apps");
    await look(page, "apps-none", browserName);
    await button(page, "Open Sync & server").click();
    await page.getByLabel("Server URL").fill(serverURL);
    await page.getByLabel("Token").fill(TOKEN);
    await page.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
    await page.goto("/#home");
    await at(page, "apps");
    const claude = page.getByTestId("setup-app-claude-code");
    await claude.getByRole("button", { name: "Connect Claude Code" }).click();
    const token = /Bearer (bdm_[\w-]+)/.exec((await claude.locator(".settings-snippet").textContent())!)?.[1];
    expect(token).toBeTruthy();
    await expect(claude).toContainText("Waiting for Claude Code");
    await look(page, "apps", browserName);
    // lesen und merken darf die App, Seiten ändern nicht
    expect(await mcp("recall", { query: "answers" }, token!)).toContain("short answers");
    await expect(claude).toContainText("Connected", { timeout: 15_000 });
    await mcp("remember", { fact: "Plans the week on Sunday evening." }, token!);
    await expect(claude).toContainText("Plans the week on Sunday evening", { timeout: 20_000 });
    expect(await mcp("create_page", { title: "Not allowed" }, token!)).toMatch(/not allowed|isError":true|error/i);
    await look(page, "apps-connected", browserName);
    await button(page, "Continue").click();
    await at(page, "beta");

    // Das Team gibt es wirklich, und die Memories stehen je Herkunft beieinander
    await page.goto("/#team");
    for (const name of ["Inbox editor", "Researcher", "Meeting prep"]) await expect(page.getByText(name, { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Security reviewer")).toHaveCount(0);
  } finally {
    await ctx.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Kontext: abgebrochene Antwort nur mit ganzen Einträgen, mehr als 200 in zwei Runden", async ({ playwright, browserName, baseURL }) => {
  test.setTimeout(90_000);
  const dir = mkdtempSync(join(tmpdir(), "based-ai-context-"));
  const ctx: BrowserContext = await playwright[browserName].launchPersistentContext(dir, { baseURL: baseURL!, viewport: SIZES[0]! });
  await ctx.addInitScript(() => { (globalThis as { __basedWelcome?: boolean }).__basedWelcome = true; });
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Start on this device" }).click();
    await at(page, "welcome");
    for (const next of ["data", "models", "team", "context"]) {
      await button(page, next === "data" ? "Continue tour" : "Continue").click();
      await at(page, next);
    }
    const answer = page.getByLabel("Answer");
    await answer.fill('{"from": "ChatGPT", "memories": [\n{"type": "Preference", "body": "Prefers short answers."},\n{"type": "Profile", "body": "Sleeps badly.", "sensitive": true},\n{"type": "Work", "body": "Builds a notes');
    await button(page, "Look at 2 things").click();
    await expect(step(page)).toContainText("The answer is incomplete.");
    await expect(page.getByTestId("setup-facts").getByRole("listitem")).toHaveCount(1);
    await expect(page.getByTestId("setup-private")).toContainText("1 private detail");
    await look(page, "review-incomplete", browserName);
    await button(page, "Back").click();

    await answer.fill(JSON.stringify({ from: "ChatGPT", memories: Array.from({ length: 230 }, (_, i) => ({ type: "Work", body: `Project p${i} belongs to customer c${i}.` })) }));
    await button(page, "Look at 200 things").click();
    await expect(step(page)).toContainText("These are the first 200 of 230. The rest follows after you save.");
    await look(page, "review-more", browserName);
    await button(page, "Leave out: Project p0 belongs to customer c0.").click();
    await button(page, "Save 199 memories").click();
    await expect(page.getByTestId("setup-memories")).toContainText("Saved 199 memories from ChatGPT. 30 more to look at.");
    await button(page, "Look at 30 things").click();
    await expect(page.getByTestId("setup-facts")).toContainText("Project p200 belongs");
    await button(page, "Save 30 memories").click();
    await expect(page.getByTestId("setup-memories")).toContainText("Saved 30 memories from ChatGPT. Ask the next assistant");
    await expect(answer).toHaveValue("");
  } finally {
    await ctx.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
