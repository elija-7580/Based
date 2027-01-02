// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Neues Gerät verbinden (26.12.2026) gegen einen echten Server, mit zwei Geräten: scannen mit einer nachgestellten Kamera,
// kurzer Code ohne Kamera, falsche Zahl, zweimal benutzter Code.
import { expect, test as base, type BrowserContext, type BrowserType, type Page, type Route } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import qrcode from "qrcode-generator";
import { act, installShell, part } from "./native-shell.js";
import { withWorkspaceOrigin } from "./persistent-workspace.js";

// WebKit kann den lokalen Speicher eines früheren Geräts am selben Ursprung behalten.
// Beide Geräte eines Tests teilen sich eine eigene Vorschau und einen frischen Server.
const test = base.extend({
  baseURL: async ({ baseURL, browserName }, use) => {
    if (browserName === "webkit") await withWorkspaceOrigin(baseURL!, use);
    else await use(baseURL);
  },
});

const TOKEN = "e2e-add-device-token-0123456789abcdef";
const screens = fileURLToPath(new URL("../test-results/screens", import.meta.url));
const shots = process.env.BASED_SCREENSHOTS === "1";
let server: ChildProcess, dir: string, serverURL: string;
const open: BrowserContext[] = [];

test.beforeEach(async ({ browserName, baseURL }, { parallelIndex }) => {
  const webPort = Number(process.env.BASED_E2E_PORT ?? 4173);
  const port = 20_000 + webPort + 5600 + parallelIndex + (browserName === "webkit" ? 100 : 0);
  serverURL = `http://127.0.0.1:${port}`;
  dir = mkdtempSync(join(tmpdir(), "based-add-device-"));
  server = spawn(process.execPath, ["--import", "tsx", "src/main.ts", "--db", join(dir, "based.sqlite"), "--port", String(port), "--host", "127.0.0.1", "--web-url", baseURL!], {
    cwd: fileURLToPath(new URL("../../server", import.meta.url)), env: { ...process.env, BASED_TOKEN: TOKEN, BASED_LOG_LEVEL: "warning" }, stdio: "ignore", detached: true,
  });
  await expect.poll(() => fetch(serverURL + "/health").then((r) => r.ok, () => false), { timeout: 25_000 }).toBe(true);
});
test.afterEach(async () => { for (const context of open.splice(0)) await context.close(); });
test.afterEach(async () => {
  if (server?.pid && server.exitCode === null) await new Promise<void>((done) => {
    server.once("exit", () => done());
    try { process.kill(-server.pid!, "SIGTERM"); } catch { server.kill(); }
    setTimeout(done, 5000).unref();
  });
  if (dir) rmSync(dir, { recursive: true, force: true });
});

/** Ein Bild des QR-Codes als Film für die nachgestellte Kamera von Chromium (Y4M, grau). */
function cameraFilm(text: string): string {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const width = 640, height = 480, cell = Math.floor(400 / qr.getModuleCount()), size = cell * qr.getModuleCount();
  const y = Buffer.alloc(width * height, 235);
  for (let row = 0; row < size; row++) for (let col = 0; col < size; col++) {
    if (qr.isDark(Math.floor(row / cell), Math.floor(col / cell))) y[(row + ((height - size) >> 1)) * width + col + ((width - size) >> 1)] = 16;
  }
  const frame = Buffer.concat([Buffer.from("FRAME\n"), y, Buffer.alloc((width * height) / 2, 128)]);
  const file = join(dir, "camera.y4m");
  writeFileSync(file, Buffer.concat([Buffer.from(`YUV4MPEG2 W${width} H${height} F10:1 Ip A1:1 C420jpeg\n`), frame, frame]));
  return file;
}

type Launch = { playwright: unknown; browserName: string; baseURL: string | undefined };
async function newDevice({ playwright, browserName, baseURL }: Launch, { film, phone = true, theme = "light" }: { film?: string; phone?: boolean; theme?: "light" | "dark" } = {}): Promise<Page> {
  const context = await (playwright as Record<string, BrowserType>)[browserName]!.launchPersistentContext("", {
    baseURL: baseURL!, colorScheme: theme, ...(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 820 } }),
    ...(film ? { permissions: ["camera"], args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--use-file-for-fake-video-capture=" + film] } : {}),
  });
  open.push(context);
  await context.addInitScript(() => { (globalThis as { __basedWelcome?: boolean }).__basedWelcome = true; });
  const page = context.pages()[0] ?? await context.newPage();
  await page.goto("/");
  await page.getByRole("button", { name: "Open an existing workspace" }).click();
  return page;
}

async function connected(page: Page, theme: "light" | "dark" = "light") {
  await page.addInitScript(({ url, token, theme }) => {
    localStorage.setItem("based.sync", JSON.stringify({ url, token }));
    localStorage.setItem("based.appearance", JSON.stringify({ theme }));
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { (globalThis as { __copied?: string }).__copied = text; } } });
  }, { url: serverURL, token: TOKEN, theme });
  await page.goto("/#prefs-pair");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.getByRole("button", { name: "Add device" }).click();
  const panel = page.getByTestId("tailnet-pairing");
  await expect(panel.getByRole("img", { name: "QR code for the new device" })).toBeVisible();
  return panel;
}

async function photo(page: Page, name: string) {
  if (!shots) return;
  for (const [w, h] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
    await page.setViewportSize({ width: w, height: h });
    await page.getByTestId("tailnet-pairing").scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(screens, `add-device-${name}-${w}.png`), animations: "disabled" });
  }
  await page.setViewportSize({ width: 1280, height: 820 });
}

const shown = async (device: Page) => {
  const number = device.getByTestId("pairing-code").locator("strong");
  await expect(number).toHaveText(/^\d{6}$/);
  return (await number.textContent())!;
};

for (const theme of ["light", "dark"] as const) {
  test(`scannen, eine Zahl antippen, fertig · ${theme}`, async ({ page, playwright, browserName, baseURL }) => {
    test.skip(browserName !== "chromium", "Nur Chromium kann eine Kamera nachstellen.");
    test.setTimeout(90_000);
    const panel = await connected(page, theme);
    await photo(page, `1-code-${theme}`);
    await panel.getByRole("button", { name: "Copy link" }).click();
    const link = await page.evaluate(() => (globalThis as { __copied?: string }).__copied!);
    expect(link).toMatch(/^based:\/\/pair\?/);
    expect(link).not.toContain(TOKEN);

    const phone = await newDevice({ playwright, browserName, baseURL }, { film: cameraFilm(link), theme });
    if (shots) await phone.screenshot({ path: join(screens, `add-device-2-phone-start-${theme}.png`), animations: "disabled" });
    await phone.getByRole("button", { name: "Scan QR code" }).tap();
    await expect(phone.getByLabel("Server address or pairing link")).toHaveValue(serverURL, { timeout: 15_000 });
    // Gelesen heißt noch nicht verbunden: erst „Connect“ meldet das Gerät an.
    await expect(panel).toHaveAttribute("data-step", "waiting");
    await phone.getByRole("button", { name: "Connect", exact: true }).tap();
    const number = await shown(phone);
    if (shots) await phone.screenshot({ path: join(screens, `add-device-3-phone-number-${theme}.png`), animations: "disabled" });
    await expect(panel).toHaveAttribute("data-step", "claimed");
    await expect(panel.getByRole("group", { name: "Number on the new device" }).getByRole("button")).toHaveCount(3);
    await photo(page, `4-choose-${theme}`);
    await panel.getByRole("button", { name: number, exact: true }).click();
    await expect(phone.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 25_000 });
    await expect(page.getByText(/ is connected\.$/)).toBeVisible({ timeout: 15_000 });
    if (shots) await page.screenshot({ path: join(screens, `add-device-5-done-${theme}.png`), animations: "disabled" });
  });
}

test("ohne Kamera: Adresse und kurzer Code genügen", async ({ page, playwright, browserName, baseURL }) => {
  test.setTimeout(90_000);
  const panel = await connected(page);
  const code = (await panel.getByTestId("pair-short-code").textContent())!;
  const mac = await newDevice({ playwright, browserName, baseURL }, { phone: false });
  await mac.getByLabel("Server address or pairing link").fill(serverURL);
  await mac.getByLabel("Code or device token").fill(code.toLowerCase());
  if (shots) await mac.screenshot({ path: join(screens, "add-device-6-typed.png"), animations: "disabled" });
  await mac.getByRole("button", { name: "Connect", exact: true }).click();
  await panel.getByRole("button", { name: await shown(mac), exact: true }).click();
  await expect(mac.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 25_000 });
  // Dazugekommen statt angefangen: kein Einstieg und keine „Your first two days“ (home/firstDays.ts, #624)
  await expect(mac.getByTestId("welcome")).toHaveCount(0);
  await expect(mac.getByTestId("first-days")).toHaveCount(0);
  expect(await mac.evaluate(() => localStorage.getItem("based.firstDays"))).toBeNull();
});

test("eine falsche Zahl oder „None of these“ lässt niemanden herein", async ({ page, playwright, browserName, baseURL }) => {
  test.setTimeout(90_000);
  const before = async () => ((await (await fetch(serverURL + "/devices", { headers: { Authorization: "Bearer " + TOKEN } })).json()) as { devices: unknown[] }).devices.length;
  const count = await before();
  const panel = await connected(page);
  const device = await newDevice({ playwright, browserName, baseURL }, { phone: false });
  for (const wrong of [true, false]) {
    if (!wrong) await page.getByRole("button", { name: "Add device" }).click();
    await device.getByLabel("Server address or pairing link").fill(serverURL);
    await device.getByLabel("Code or device token").fill((await panel.getByTestId("pair-short-code").textContent())!);
    await device.getByRole("button", { name: "Connect", exact: true }).click();
    const number = await shown(device);
    await expect(panel).toHaveAttribute("data-step", "claimed");
    const choices = panel.getByRole("group", { name: "Number on the new device" }).getByRole("button");
    if (wrong) await choices.filter({ hasNotText: number }).first().click();
    else await panel.getByRole("button", { name: "None of these" }).click();
    await expect(panel).toHaveCount(0);
    await expect(device.getByRole("alert")).toContainText("Pairing stopped", { timeout: 10_000 });
  }
  expect(await before()).toBe(count);
});

test("benutzt ein zweites Gerät denselben Code, wird keines verbunden", async ({ page }) => {
  const panel = await connected(page);
  const code = (await panel.getByTestId("pair-short-code").textContent())!;
  const claim = () => fetch(serverURL + "/pairing/claim", { method: "POST", body: JSON.stringify({ code }) });
  expect((await claim()).status).toBe(200);
  expect((await claim()).status).toBe(410);
  await expect(page.getByText(/^This code was used twice/)).toBeVisible({ timeout: 10_000 });
  await expect(panel).toHaveCount(0);
});

test("ein kurzer Netzausfall beendet die Kopplung auf keiner Seite", async ({ page, playwright, browserName, baseURL }) => {
  test.setTimeout(90_000);
  const panel = await connected(page);
  const device = await newDevice({ playwright, browserName, baseURL }, { phone: false });
  let dropped = 0;
  await device.route("**/pairing/redeem", (route) => (dropped++ < 2 ? route.abort() : route.continue()));
  await device.getByLabel("Server address or pairing link").fill(serverURL);
  await device.getByLabel("Code or device token").fill((await panel.getByTestId("pair-short-code").textContent())!);
  await device.getByRole("button", { name: "Connect", exact: true }).click();
  const number = await shown(device);
  await expect.poll(() => dropped, { timeout: 10_000 }).toBeGreaterThan(2);
  // Die Bestätigung kommt an, nur ihre Antwort nicht.
  await page.route("**/pairing/approve", async (route) => { await route.fetch(); await route.abort(); });
  await panel.getByRole("button", { name: number, exact: true }).click();
  await expect(device.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 25_000 });
  await expect(page.getByText(/ is connected\.$/)).toBeVisible({ timeout: 15_000 });
});

test("geht die Antwort auf den Code verloren, führt derselbe Code am selben Gerät trotzdem hinein, auch nach einem Neustart der App", async ({ page, playwright, browserName, baseURL }) => {
  test.setTimeout(90_000);
  const panel = await connected(page);
  const device = await newDevice({ playwright, browserName, baseURL }, { phone: false });
  const code = (await panel.getByTestId("pair-short-code").textContent())!;
  const connect = async () => {
    await device.getByLabel("Server address or pairing link").fill(serverURL);
    await device.getByLabel("Code or device token").fill(code);
    await device.getByRole("button", { name: "Connect", exact: true }).click();
  };
  const lose = async (route: Route) => { await route.fetch(); await route.abort(); };
  await device.route("**/pairing/claim", lose);
  await connect();
  await expect(device.getByRole("alert")).toContainText("Could not reach the server");
  await device.unroute("**/pairing/claim", lose);
  await device.reload();
  await device.getByRole("button", { name: "Open an existing workspace" }).click();
  await connect();
  const number = await shown(device);
  await panel.getByRole("button", { name: number, exact: true }).click();
  await expect(device.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 25_000 });
  await expect(page.getByText(/ is connected\.$/)).toBeVisible({ timeout: 15_000 });
});

test("nach einem verbrauchten Code ist das Feld frei für den nächsten", async ({ page, playwright, browserName, baseURL }) => {
  test.setTimeout(60_000);
  const panel = await connected(page);
  const device = await newDevice({ playwright, browserName, baseURL }, { phone: false });
  await device.getByLabel("Server address or pairing link").fill(serverURL);
  await device.getByLabel("Code or device token").fill((await panel.getByTestId("pair-short-code").textContent())!);
  await device.getByRole("button", { name: "Connect", exact: true }).click();
  await shown(device);
  await panel.getByRole("button", { name: "None of these" }).click();
  await expect(device.getByRole("alert")).toHaveText(/Get a new code/, { timeout: 10_000 });
  await expect(device.getByLabel("Code or device token")).toHaveValue("");
});

test("älterer Server ohne Stand der Kopplung: die Zahl wird getippt", async ({ page, playwright, browserName, baseURL }) => {
  test.setTimeout(90_000);
  await page.route("**/pairing/status", (route) => route.fulfill({ status: 404, headers: { "Access-Control-Allow-Origin": "*" }, json: {} }));
  const panel = await connected(page);
  const device = await newDevice({ playwright, browserName, baseURL }, { phone: false });
  await device.getByLabel("Server address or pairing link").fill(serverURL);
  await device.getByLabel("Code or device token").fill((await panel.getByTestId("pair-short-code").textContent())!);
  await device.getByRole("button", { name: "Connect", exact: true }).click();
  await panel.getByLabel("Code from new device").fill(await shown(device));
  await panel.getByRole("button", { name: "Approve device" }).click();
  await expect(device.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 25_000 });
  await expect(page.getByText("Approved. Check that the new device is connected.")).toBeVisible({ timeout: 10_000 });
});

test("iPhone-App: „Scan with the new device“ steht nicht ohne den Code da (F039)", async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 874 });
  await installShell(page);
  await page.addInitScript(({ url, token }) => {
    localStorage.setItem("based.sync", JSON.stringify({ url, token }));
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { (globalThis as { __copied?: string }).__copied = text; } } });
  }, { url: serverURL, token: TOKEN });
  await page.goto("/#prefs-pair");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  type Item = { id: string; kind: string; label: string; value?: string; row?: { id: string; actions?: { id: string; label: string }[] } };
  const sections = async () => ((await part(page, "panel")) as unknown as { sections: { title?: string; items: Item[] }[] } | undefined)?.sections ?? [];
  const items = async () => (await sections()).flatMap((s) => s.items);
  const find = async (label: string) => (await items()).find((x) => x.label === label);
  await expect.poll(async () => (await find("Add a device"))?.row?.actions?.[0]?.label, { timeout: 20_000 }).toBe("Add device");
  const row = (await find("Add a device"))!.row!;
  await act(page, "panel", "action", row.id, row.actions![0]!.id);
  await expect.poll(async () => (await find("QR code for the new device"))?.kind, { timeout: 15_000 }).toBe("qr");
  // Der Code steht gleich über dem Satz, der ihn verlangt.
  const all = await sections(), at = all.findIndex((s) => s.title === "Scan with the new device");
  const code = all[at - 1]!.items.at(-1)!;
  expect(code.kind).toBe("qr");
  // Derselbe Link wie auf der Seite, mit derselben einmaligen Einladung.
  await act(page, "panel", "press", (await find("Copy link"))!.id);
  await expect.poll(() => page.evaluate(() => (globalThis as { __copied?: string }).__copied)).toBe(code.value);
});
