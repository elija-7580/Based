import { expect, test, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// BSD-315: Einstellungen → Sync & server → „Reachable from my other devices (Tailscale)“: Adresse im Tailnet,
// Gerät koppeln (QR-Code, eigenes Token), Geräteliste mit Revoke. Im Browser gibt es keine Hülle: der Zustand des
// lokalen Servers wird per Test-Haken vorgegeben, die Geräte-Routen laufen gegen einen echten TS-Server.

const webPort = Number(process.env.BASED_E2E_PORT ?? 4173);
const TOKEN = "e2e-tailnet-token-0123456789";
const serverDir = fileURLToPath(new URL("../../server", import.meta.url));
const screens = fileURLToPath(new URL("../test-results/screens", import.meta.url));
let server: ChildProcess;
let dataDir: string;
let serverURL: string;

test.beforeAll(async ({ browserName }) => {
  const port = 20_000 + webPort + 500 + (browserName === "webkit" ? 100 : 0);
  serverURL = `http://127.0.0.1:${port}`;
  dataDir = mkdtempSync(join(tmpdir(), "based-e2e-tailnet-"));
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
  try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* /tmp */ }
});

test("BSD-315: im Tailnet erreichbar – Adresse, Gerät koppeln (QR, eigenes Token), widerrufen", async ({ page, browserName }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const patch = (p: Record<string, unknown>) => page.evaluate((x) => (globalThis as unknown as { __basedLocalServerTest(p: unknown): void }).__basedLocalServerTest(x), p);
  const open = async () => {
    if (!(await page.getByRole("navigation", { name: "Settings pages" }).isVisible())) await page.getByRole("navigation", { name: "Workspace" }).getByRole("button", { name: "Settings" }).click();
    await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Sync & server" }).click();
  };
  await open();
  // Server läuft, Tailscale fehlt: ehrlicher Hinweis, kein Koppeln
  await patch({ status: "running", enabled: true, url: serverURL, tailnet: true, tailnetUrls: [], token: TOKEN });
  await expect(page.getByTestId("tailnet-missing")).toContainText("Tailscale isn't running");
  await expect(page.getByRole("button", { name: "Add device" })).toHaveCount(0);
  // mit Tailscale-Adresse
  await patch({ tailnetUrls: ["http://100.101.102.103:47821"] });
  await expect(page.getByTestId("tailnet-address")).toHaveText("http://100.101.102.103:47821");
  await page.getByRole("button", { name: "Add device" }).click();
  const pairing = page.getByTestId("tailnet-pairing");
  await expect(pairing.getByRole("img", { name: "QR code for the new device" })).toBeVisible();
  await expect(pairing).not.toContainText("bdo_");
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
    writeText: async (value: string) => { (window as unknown as { pairing: string }).pairing = value; },
  } }));
  await pairing.getByRole("button", { name: "Copy link" }).click();
  const link = await page.evaluate(() => (window as unknown as { pairing: string }).pairing);
  const ticket = new URL(link).searchParams.get("token");
  expect(ticket).toMatch(/^bdp_/);
  const post = (action: string, value: unknown) => fetch(serverURL + "/pairing/" + action, { method: "POST", body: JSON.stringify(value) });
  const { code, receipt } = await (await post("claim", { ticket, name: "Elija's iPhone" })).json();
  await expect(pairing).toContainText("It calls itself “Elija's iPhone”");
  await pairing.getByRole("button", { name: code, exact: true }).click();
  await expect(pairing).toHaveAttribute("data-step", "approved");
  const { token } = await (await post("redeem", { receipt })).json();
  expect(token).toMatch(/^bdo_/);
  // das Geräte-Token gilt beim Server, darf aber keine Geräte anlegen
  expect((await fetch(`${serverURL}/sync/v2/info`, { headers: { Authorization: `Bearer ${token}` } })).status).toBe(200);
  expect((await fetch(`${serverURL}/devices`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: "{}" })).status).toBe(403);
  const list = page.getByTestId("tailnet-devices");
  await expect(list.getByText("Elija's iPhone")).toBeVisible();
  await list.getByRole("button", { name: "Revoke Elija's iPhone" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Revoke" }).click();
  await expect(list).toHaveCount(0);
  expect((await fetch(`${serverURL}/sync/v2/info`, { headers: { Authorization: `Bearer ${token}` } })).status).toBe(401);

  // Checkliste „Fertig heißt poliert“: hell und dunkel, drei Fenstergrößen, mit offenem Kopplungs-Code
  if (browserName === "chromium") {
    for (const theme of ["light", "dark"] as const) {
      await page.evaluate((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
      await page.reload();
      await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
      await open();
      await patch({ status: "running", enabled: true, url: serverURL, tailnet: true, tailnetUrls: ["http://100.101.102.103:47821"], token: TOKEN });
      await page.getByRole("button", { name: "Add device" }).click();
      await expect(pairing.getByRole("img", { name: "QR code for the new device" })).toBeVisible();
      for (const [w, h] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
        await page.setViewportSize({ width: w, height: h });
        await pairing.scrollIntoViewIfNeeded();
        const box = (await pairing.boundingBox())!;
        expect(box.x + box.width).toBeLessThanOrEqual(w);
        await page.screenshot({ mask: [pairing.getByRole("img"), pairing.getByTestId("pair-short-code")], path: join(screens, `web-settings-tailnet-${theme}${w === 1280 ? "" : `-${w}`}.png`) });
      }
      await page.setViewportSize({ width: 1280, height: 820 });
    }
    await page.evaluate(() => localStorage.setItem("based.appearance", JSON.stringify({ theme: "light" })));
  }
});

async function openPairing(page: Page) {
  await page.getByRole("menuitem", { name: "Settings", exact: true }).click();
  const search = page.getByRole("searchbox", { name: "Search settings" });
  await search.fill("Pair a device");
  await search.press("Enter");
  await expect(page).toHaveURL(/#prefs-pair$/);
}

test("Device pairing belongs to Settings and returns to the same place", async ({ page }) => {
  await page.goto("/#prefs-sync");
  await expect(page.getByTestId("settings-page")).toHaveAttribute("data-page", "sync");
  await page.evaluate(({ url, token }) => (globalThis as unknown as { __basedLocalServerTest(p: unknown): void }).__basedLocalServerTest({
    status: "running", enabled: true, url, token, tailnet: true, tailnetUrls: [url],
  }), { url: serverURL, token: TOKEN });
  await page.goto("/#library");
  const menu = page.getByRole("button", { name: /^Workspace menu/ });
  await expect(menu).toBeVisible();
  await menu.press("Enter");
  await expect(page.getByRole("menuitem", { name: "Home & pages" })).toBeFocused();
  await expect(page.getByRole("menuitem", { name: "Add a device" })).toHaveCount(0);
  await openPairing(page);
  const pair = page.getByRole("button", { name: "Add device" });
  await expect(pair).toBeFocused();
  await expect(pair).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId("tailnet-pairing")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/#library$/);
  await expect(menu).toBeFocused();
  await page.keyboard.press("Enter");
  await openPairing(page);
  await expect(pair).toBeFocused();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Back" }).click();
  await expect(page).toHaveURL(/#library$/);
  await expect(menu).toBeFocused();
});

test("The pairing code stays in view when rows above it arrive late", async ({ page }) => {
  await page.goto("/#prefs-sync");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.getByLabel("Server URL").fill(serverURL);
  await page.getByLabel("Token", { exact: true }).fill(TOKEN);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
  await page.evaluate(({ url, token }) => (globalThis as unknown as { __basedLocalServerTest(p: unknown): void }).__basedLocalServerTest({
    status: "running", enabled: true, url, token, tailnet: true, tailnetUrls: [url],
  }), { url: serverURL, token: TOKEN });
  await page.goto("/#library");
  // WebKit kennt keine Scroll-Verankerung: in Chromium ausschalten, damit beide dasselbe prüfen.
  await page.addStyleTag({ content: "* { overflow-anchor: none !important }" });
  let release = () => {};
  const held = new Promise<void>((r) => { release = r; });
  await page.route("**/account/v1", async (route) => { await held; await route.continue(); });
  await page.getByRole("button", { name: /^Workspace menu/ }).click();
  await openPairing(page);
  await page.getByRole("button", { name: "Add device" }).press("Enter");
  const qr = page.getByTestId("tailnet-pairing").getByRole("img");
  await expect(qr).toBeInViewport({ ratio: 1 });
  const account = page.getByRole("button", { name: "Create account…" });
  await expect(account).toHaveCount(0);
  release();
  await expect(account).toHaveCount(1);
  await expect(qr).toBeInViewport({ ratio: 1 });
  // Wer selbst scrollt, wird nicht zurückgeholt.
  await page.mouse.move(640, 400);
  await page.mouse.wheel(0, -4000);
  await expect(qr).not.toBeInViewport({ ratio: 1 });
  await page.getByTestId("tailnet-pairing").getByRole("button", { name: "Cancel" }).click();
});

for (const width of [390, 430]) {
  test(`Pair from workspace with no typing on the phone · ${width}`, async ({ playwright, browserName, baseURL }) => {
    test.setTimeout(90_000);
    const launch = (phone: boolean) => playwright[browserName].launchPersistentContext("", {
      baseURL: baseURL!, viewport: phone ? { width, height: width === 390 ? 844 : 932 } : { width: 1280, height: 820 },
      isMobile: phone, hasTouch: phone, colorScheme: width === 390 ? "light" : "dark",
    });
    const owner = await launch(false);
    const mobile = await launch(true);
    try {
      const page = await owner.newPage();
      const phone = await mobile.newPage();
      await page.goto("/#prefs-sync");
      await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
      await page.getByLabel("Server URL").fill(serverURL);
      await page.getByLabel("Token", { exact: true }).fill(TOKEN);
      await page.getByRole("button", { name: "Connect", exact: true }).click();
      await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
      await page.evaluate(({ url, token }) => (globalThis as unknown as { __basedLocalServerTest(p: unknown): void }).__basedLocalServerTest({
        status: "running", enabled: true, url, token, tailnet: true, tailnetUrls: [url],
      }), { url: serverURL, token: TOKEN });
      await page.goto("/#library");
      await page.getByRole("button", { name: /^Workspace menu/ }).click();
      await openPairing(page);
      const start = page.getByRole("button", { name: "Add device" });
      await expect(start).toBeFocused();
      await page.keyboard.press("Enter");
      const invite = page.getByTestId("tailnet-pairing");
      await expect(invite.getByRole("img")).toBeInViewport({ ratio: 1 });
      await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
        writeText: async (value: string) => { (window as unknown as { invitation: string }).invitation = value; },
      } }));
      await invite.getByRole("button", { name: "Copy link" }).click();
      const fragment = await page.evaluate(() => {
        const native = new URL((window as unknown as { invitation: string }).invitation);
        if (native.protocol !== "based:" || native.host !== "pair" || !native.searchParams.get("token")?.startsWith("bdp_")) throw new Error("Unexpected invitation");
        return "#pair" + native.search;
      });
      // Hand the exact native payload to the same in-memory receiver, without a platform camera.
      await phone.goto("/" + fragment);
      await expect(phone.getByTestId("workspace-start")).toBeVisible();
      expect(phone.url().includes("bdp_")).toBe(false);
      await phone.getByRole("button", { name: "Connect", exact: true }).tap();
      const digits = phone.getByTestId("pairing-code").locator("strong");
      await expect(digits).toBeVisible();
      const code = await digits.innerText();
      expect(/^\d{6}$/.test(code)).toBe(true);
      await expect(invite.getByText("Which number is on the new device?")).toBeVisible();
      // Enter allein lässt nichts herein: der Fokus steht auf der Gruppe, nicht auf einer Zahl.
      await expect(invite).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(invite).toHaveAttribute("data-step", "claimed");
      const number = invite.getByRole("button", { name: code, exact: true });
      for (let i = 0; i < 3 && !await number.evaluate((el) => el === document.activeElement); i++) await page.keyboard.press("Tab");
      await expect(number).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(phone.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 20_000 });
      await expect(page.getByText(/ is connected\.$/)).toBeVisible({ timeout: 12_000 });
      type Client = { command(c: unknown): Promise<string>; syncNow(): Promise<boolean>; getState(): { titles: Map<string, string> } };
      const title = "Pairing proof " + width;
      const id = await phone.evaluate(async title => {
        const client = (globalThis as unknown as { __based: { client: Client } }).__based.client;
        const id = await client.command({ op: "createPage", title });
        await client.syncNow();
        return id;
      }, title);
      await expect.poll(() => page.evaluate(async id => {
        const client = (globalThis as unknown as { __based: { client: Client } }).__based.client;
        await client.syncNow();
        return client.getState().titles.get(id);
      }, id), { timeout: 20_000 }).toBe(title);
    } finally {
      await mobile.close();
      await owner.close();
    }
  });
}

test("Sync opens the local workspace and its matching AI app setup without copying credentials", async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem("based.ai", "true"); });
  await page.goto("/#prefs-sync");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.evaluate(({ url, token }) => (globalThis as unknown as { __basedLocalServerTest(p: unknown): void }).__basedLocalServerTest({
    status: "running", enabled: true, url, token, cli: { installed: true, target: "/Users/tester/bin/based", busy: false },
  }), { url: serverURL, token: TOKEN });
  await page.getByRole("button", { name: "Sync on this Mac" }).click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
  const section = page.getByTestId("settings-section-sync-server");
  await expect(section.getByLabel("Token", { exact: true })).toHaveCount(0);
  await section.getByRole("button", { name: "Connect AI apps" }).click();
  const dialog = page.getByTestId("ai-apps-dialog");
  await dialog.getByRole("button", { name: "Copy setup for Codex" }).click();
  const setup = dialog.getByTestId("ai-apps-setup-codex");
  await expect(setup).toContainText("/Users/tester/bin/based connect codex");
  await expect(setup).not.toContainText(TOKEN);
});

test("Pasting a pairing link accepts only invitations and still requires review", async ({ page }) => {
  await page.addInitScript(() => {
    const links = ["unrelated clipboard text", "based://pair?url=https://example.org&token=bdo_device", "based://pair?url=https://example.org&token=bdp_invitation"];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { readText: async () => links.shift() } });
  });
  await page.goto("/#prefs-sync");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const paste = page.getByRole("button", { name: "Paste pairing link" });
  for (let i = 0; i < 2; i++) {
    await paste.click();
    await expect(page.getByText("Copy a single-use pairing link from your other device first.")).toBeVisible();
    await expect(page.getByLabel("Server URL")).toHaveValue("");
  }
  await paste.click();
  await expect(page.getByLabel("Server URL")).toHaveValue("https://example.org");
  await expect(page.getByLabel("Token", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByRole("button", { name: "Review pairing code" })).toBeVisible();
});
