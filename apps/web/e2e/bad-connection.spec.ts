// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Schlechte Bedingungen: Was dasteht, solange der Server nicht antwortet, nicht speichern kann oder den Zugang ändert.
// Vor dem Server steht eine Leitung, die der Test stört.
import { expect, test, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import http, { type IncomingMessage } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const webPort = Number(process.env.BASED_E2E_PORT ?? 4173);
const TOKEN = "e2e-line-token-0123456789";
const owner = { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json", "X-Based-Protocol": "3" };
const PAGE = "11111111-1111-4111-8111-111111111111", LATE = "55555555-5555-4555-8555-555555555555";
let server: ChildProcess, line: http.Server, dataDir: string, direct = "", url = "";
/** `proxy`: Vor dem Server antwortet jemand anderes. `full`: Der Server kann nicht speichern. */
let state: "ok" | "proxy" | "full" = "ok";

const block = (id: string, type: string, parent: string, sk: string, text: string) => ({ kind: "block", data: { id, type, parent, sk, text, createdAt: 0, updatedAt: 0, stamp: { millis: Date.now(), counter: 0, node: "owner" } } });
const push = async (...records: unknown[]) => { const r = await fetch(`${direct}/sync/v2/push`, { method: "POST", headers: owner, body: JSON.stringify({ deletions: [], records }) }); if (!r.ok) throw new Error(`push ${r.status}`); };

// eslint-disable-next-line no-empty-pattern -- Playwright verlangt das Objektmuster
test.beforeAll(async ({}, info) => {
  const port = 13_000 + webPort + (info.project.name === "webkit" ? 100 : 0);
  direct = `http://127.0.0.1:${port}`;
  dataDir = mkdtempSync(join(tmpdir(), "based-e2e-line-"));
  server = spawn("pnpm", ["exec", "tsx", "src/main.ts", "--db", join(dataDir, "based.sqlite"), "--port", String(port), "--host", "127.0.0.1", "--public-url", `http://localhost:${webPort}`], {
    cwd: fileURLToPath(new URL("../../server", import.meta.url)), env: { ...process.env, BASED_TOKEN: TOKEN, BASED_LOG_LEVEL: "error" }, stdio: ["ignore", "ignore", "inherit"],
  });
  await expect.poll(() => fetch(`${direct}/health`).then((r) => r.ok, () => false), { timeout: 30_000 }).toBe(true);
  const options = (q: IncomingMessage) => ({ host: "127.0.0.1", port, path: q.url, method: q.method, headers: q.headers });
  line = http.createServer((q, r) => {
    const cors = { "access-control-allow-origin": q.headers.origin ?? "*" };
    if (q.method !== "OPTIONS" && (state === "proxy" || (state === "full" && q.url!.startsWith("/sync/v2/push")))) {
      q.resume();
      r.writeHead(state === "proxy" ? 404 : 507, { ...cors, "content-type": state === "proxy" ? "text/plain" : "application/json" });
      return void r.end(state === "proxy" ? "404 page not found" : '{"error":"read-only"}');
    }
    const up = http.request(options(q), (a) => { r.writeHead(a.statusCode!, a.headers); a.pipe(r); });
    up.on("error", () => r.destroy());
    r.on("close", () => up.destroy());
    q.pipe(up);
  });
  line.on("upgrade", (q, socket) => {
    if (state !== "ok") return void socket.destroy();
    const up = connect(port, "127.0.0.1", () => { up.write(`${q.method} ${q.url} HTTP/1.1\r\n${Object.entries(q.headers).map(([k, v]) => `${k}: ${String(v)}`).join("\r\n")}\r\n\r\n`); up.pipe(socket); socket.pipe(up); });
    up.on("error", () => socket.destroy());
    socket.on("error", () => up.destroy());
    lines.add(() => { socket.destroy(); up.destroy(); });
  });
  await new Promise<void>((done) => line.listen(0, "127.0.0.1", done));
  url = `http://127.0.0.1:${(line.address() as AddressInfo).port}`;
  await push(block(PAGE, "page", "w", "a0", "Offer"), block("22222222-2222-4222-8222-222222222222", "text", `b:${PAGE}`, "a0", "alpha"));
});
const lines = new Set<() => void>();
const become = (next: typeof state) => { state = next; if (next !== "ok") { for (const cut of lines) cut(); lines.clear(); } };
test.beforeEach(() => { state = "ok"; });
test.afterAll(() => { line?.closeAllConnections(); line?.close(); server?.kill(); if (dataDir) rmSync(dataDir, { recursive: true, force: true }); });

const invite = async () => (await (await fetch(`${direct}/share/v1/links`, { method: "POST", headers: owner, body: JSON.stringify({ pageID: PAGE, kind: "access", role: "edit" }) })).json()) as { id: string; secret: string };
const openLink = (page: Page, secret: string) => page.goto("/#/share/" + encodeURIComponent(`${url}/s/${secret}`));
const text = (page: Page) => page.getByTestId("page-content");
async function type(page: Page, more: string) {
  await text(page).getByText("alpha").click();
  await page.keyboard.press("End");
  await page.keyboard.type(more);
}
const saved = async (part: string) => JSON.stringify(await (await fetch(`${direct}/sync/v2/pull?after=0&limit=5000`, { headers: owner })).json()).includes(part);
async function looks(page: Page, name: string) {
  for (const [width, height] of [[900, 600], [1728, 1000], [1280, 820]] as const) {
    await page.setViewportSize({ width, height });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    if (!process.env.BASED_SCREENSHOTS) continue;
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.waitForTimeout(300);
      await page.screenshot({ path: `test-results/screens/${name}-${width}x${height}-${colorScheme}.png` });
    }
    await page.emulateMedia({ colorScheme: "light" });
  }
}

test("eine Seite, die noch nicht da ist, heißt nicht gelöscht und öffnet sich, sobald sie ankommt", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.evaluate((c) => (globalThis as unknown as { __based: { client: { setSync(c: unknown): Promise<unknown> } } }).__based.client.setSync(c), { url, token: TOKEN });
  await expect(page.getByTestId("sync-status").first()).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
  await page.goto(`/#page-${LATE}`);
  const missing = page.getByTestId("page-missing");
  await expect(missing).toHaveText("This page isn’t in this workspace yet. If someone just made it, it opens here as soon as it arrives.");
  await looks(page, "page-missing");
  become("proxy");
  await expect(missing).toHaveText("This page isn’t on this device yet. It opens here as soon as it arrives.", { timeout: 40_000 });
  await push(block(LATE, "page", "w", "a1", "Meadow"));
  become("ok");
  await expect(page.getByRole("textbox", { name: "Page title" })).toHaveValue("Meadow", { timeout: 40_000 });
});

test("Teilen-Link, während der Server weg ist: Das steht da, und die Seite öffnet sich von selbst", async ({ page }) => {
  const { secret } = await invite();
  become("proxy");
  await openLink(page, secret);
  await expect(page.getByRole("heading", { name: "Can’t reach the server" })).toBeVisible({ timeout: 15_000 });
  await looks(page, "guest-waiting");
  become("ok");
  await expect(text(page)).toContainText("alpha", { timeout: 20_000 });
});

test("Gast im niedrigen Fenster: „Open Based“ steht ganz da", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  const { secret } = await invite();
  await openLink(page, secret);
  await expect(text(page)).toContainText("alpha", { timeout: 20_000 });
  const label = page.getByTestId("guest-leave").locator(".nav-row-label");
  await expect(label).toHaveText("Open Based");
  expect(await label.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
});

test("Gast lädt neu: Bis der Server geantwortet hat, heißt die Seite nicht gelöscht", async ({ page }) => {
  const { secret } = await invite();
  await openLink(page, secret);
  await expect(text(page)).toContainText("alpha", { timeout: 20_000 });
  await page.addInitScript(() => {
    const seen = ((globalThis as unknown as { __gone: string[] }).__gone = []) as string[];
    new MutationObserver(() => { const e = document.querySelector("[data-testid=guest-gone]"); if (e) seen.push(e.textContent ?? ""); }).observe(document, { childList: true, subtree: true });
  });
  for (let i = 0; i < 3; i++) {
    await page.reload();
    await expect(text(page)).toContainText("alpha", { timeout: 20_000 });
    expect(await page.evaluate(() => (globalThis as unknown as { __gone: string[] }).__gone)).toEqual([]);
  }
});

test("Gast: Was der Server nicht speichert, steht nicht als gespeichert da, das Schließen fragt, und danach kommt es an", async ({ page }) => {
  const { secret } = await invite();
  await openLink(page, secret);
  await expect(text(page)).toContainText("alpha", { timeout: 20_000 });
  become("full");
  await type(page, " on a full disk");
  const status = page.getByTestId("sync-status").first(), card = page.getByTestId("sync-card").first();
  await expect(status).toHaveAttribute("data-state", "error", { timeout: 20_000 });
  await expect(card).toContainText("Not on the server yet. Keep this window open.");
  await expect(card).toContainText("The server can't save changes. Check its free disk space.");
  // Jemand anderes antwortet mit 404: Der Zugang gilt weiter, der Text bleibt stehen
  become("proxy");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.waitForTimeout(4000);
  await expect(text(page)).toContainText("alpha on a full disk");
  const asked = page.waitForEvent("dialog");
  await page.close({ runBeforeUnload: true });
  const dialog = await asked;
  expect(dialog.type()).toBe("beforeunload");
  await dialog.dismiss();
  become("ok");
  await expect(status).toHaveAttribute("data-sync", "synced", { timeout: 40_000 });
  await expect(card).toHaveCount(0);
  await expect(page.getByTestId("guest-workspace")).toHaveAttribute("data-tip", /On the server, not on this device/);
  expect(await saved("on a full disk")).toBe(true);
});

test("Gast: Endet der Zugang, bevor alles beim Server ist, lässt sich der Text noch kopieren", async ({ page }) => {
  const { id, secret } = await invite();
  await openLink(page, secret);
  await expect(text(page)).toContainText("alpha", { timeout: 20_000 });
  become("full");
  await type(page, " never sent");
  await expect(page.getByTestId("sync-status").first()).toHaveAttribute("data-state", "error", { timeout: 20_000 });
  expect((await fetch(`${direct}/share/v1/links/${id}/revoke`, { method: "POST", headers: owner, body: "{}" })).ok).toBe(true);
  const dialog = page.getByRole("alertdialog").or(page.getByRole("dialog")).filter({ hasText: "Some of your text wasn’t sent" });
  await expect(dialog).toBeVisible({ timeout: 40_000 });
  await looks(page, "guest-unsent");
  await dialog.getByRole("button", { name: "Copy text" }).click();
  await expect(page.getByRole("heading", { name: "This link no longer works" })).toBeVisible({ timeout: 20_000 });
});

test("Gast: Nach „Cancel“ bleibt der ungesendete Text über der Seite, die sich nur noch lesen lässt (#978)", async ({ page, context, browserName }) => {
  if (browserName === "chromium") await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const { id, secret } = await invite();
  await openLink(page, secret);
  await expect(text(page)).toContainText("alpha", { timeout: 20_000 });
  become("full");
  await type(page, " kept for later");
  await expect(page.getByTestId("sync-status").first()).toHaveAttribute("data-state", "error", { timeout: 20_000 });
  expect((await fetch(`${direct}/share/v1/links/${id}/revoke`, { method: "POST", headers: owner, body: "{}" })).ok).toBe(true);
  const dialog = page.getByRole("alertdialog").or(page.getByRole("dialog")).filter({ hasText: "Some of your text wasn’t sent" });
  await expect(dialog).toBeVisible({ timeout: 40_000 });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByTestId("guest-left-text")).toContainText("this text wasn’t sent");
  const kept = page.getByLabel("Text that wasn’t sent");
  await expect(kept).toContainText("kept for later");
  await expect(text(page).locator("[contenteditable=true]")).toHaveCount(0);
  await looks(page, "guest-left-text");
  // Auch ohne Zwischenablage kommt der Gast an den Text: Er lässt sich markieren.
  await kept.selectText();
  expect(await page.evaluate(() => String(getSelection()))).toContain("kept for later");
  await page.getByRole("button", { name: "Copy and reload…" }).click();
  await dialog.getByRole("button", { name: "Copy text" }).click();
  await expect(page.getByRole("heading", { name: "This link no longer works" })).toBeVisible({ timeout: 20_000 });
  if (browserName === "chromium") expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("kept for later");
});
