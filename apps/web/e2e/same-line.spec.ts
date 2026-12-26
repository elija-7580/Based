// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zwei Geräte an einem echten Server ändern dieselbe Zeile, während eines davon keine Verbindung hat. Danach steht auf
// beiden, was beide geschrieben haben – auch wenn die App dazwischen neu startet oder die Seite geschlossen war.
import { expect, test, type BrowserType, type Page } from "@playwright/test";
import { fork, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { connect, createServer, type AddressInfo, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const webPort = Number(process.env.BASED_E2E_PORT ?? 4173);
const TOKEN = "test-token-0123456789";
const script = fileURLToPath(new URL("../../server/test/acceptance-server.ts", import.meta.url));

/** Der Schalter in jedem Fenster, hell und dunkel (docs/quality/checklist.md). */
async function photograph(page: Page, state: "on" | "off") {
  await page.goto("/#prefs-sync-advanced");
  await expect(page.getByRole("switch", { name: /Real-time text/ })).toBeChecked({ checked: state === "on" });
  for (const [width, height] of [[900, 600], [1280, 820], [1728, 1000]] as const) for (const theme of ["light", "dark"] as const) {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ colorScheme: theme });
    // Erst nach dem Farbwechsel fotografieren: Übergänge beginnen im nächsten Bild
    await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    await page.waitForFunction(() => document.getAnimations().every((x) => x.playState !== "running"));
    await page.screenshot({ path: `${process.env.BASED_SHOTS ?? "test-results/screens"}/live-text-${state}-${theme}-${width}.png` });
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1280, height: 800 });
}

/** Ein Netz je Gerät: `cut` trennt alles und nimmt nichts Neues an. */
async function network(target: number) {
  const open = new Set<Socket>();
  let down = false;
  const server = createServer((here) => {
    if (down) return void here.destroy();
    const there = connect(target, "127.0.0.1");
    for (const [x, y] of [[here, there], [there, here]] as const) {
      open.add(x);
      x.on("error", () => y.destroy());
      x.on("close", () => { open.delete(x); y.destroy(); });
      x.pipe(y);
    }
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return {
    server,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    cut: () => { down = true; for (const s of open) s.destroy(); },
    restore: () => { down = false; },
  };
}
const freePort = () => new Promise<number>((done) => {
  const s: Server = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address() as AddressInfo; s.close(() => done(port)); });
});

// Ohne Wahl ist Echtzeit-Text an (Elijá, 26.12.2026); ausgeschaltet darf genauso wenig verloren gehen.
for (const [mode, choice] of [["Voreinstellung", {}], ["Echtzeit-Text aus", { collab: false }]] as const) test(`Zwei Geräte ändern dieselbe Zeile, eines ohne Netz: beides bleibt (${mode})`, async ({ browserName, playwright, baseURL }) => {
  test.setTimeout(150_000);
  const root = mkdtempSync(join(tmpdir(), "based-same-line-"));
  const port = await freePort();
  const child: ChildProcess = fork(script, [`http://localhost:${webPort}`, join(root, "server.sqlite"), String(port), join(root, "backups")], { execArgv: ["--import", "tsx"], cwd: fileURLToPath(new URL("../../server", import.meta.url)), stdio: ["ignore", "ignore", "inherit", "ipc"] });
  const nets: Server[] = [];
  const contexts: { close(): Promise<void> }[] = [];
  try {
    await new Promise<void>((done, fail) => { child.once("message", () => done()); child.once("exit", (c) => fail(new Error("server exited " + c))); });
    const device = async (name: string) => {
      const net = await network(port);
      nets.push(net.server);
      const type: BrowserType = playwright[browserName];
      const ctx = await type.launchPersistentContext(join(root, name), { baseURL: baseURL!, viewport: { width: 1280, height: 820 }, ...(browserName === "chromium" && process.env.BASED_CHROMIUM ? { executablePath: process.env.BASED_CHROMIUM } : {}) });
      contexts.push(ctx);
      await ctx.addInitScript((config) => { localStorage.setItem("based.sync", JSON.stringify(config)); }, { url: net.url, token: TOKEN, ...choice });
      const page = ctx.pages()[0] ?? await ctx.newPage();
      await page.goto("/#home");
      await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30_000 });
      return { page, net };
    };
    const a = await device("a"), b = await device("b");
    const sync = (page: Page) => page.evaluate(() => (globalThis as unknown as { __based: { client: { syncNow(): Promise<unknown> } } }).__based.client.syncNow().then(() => undefined, () => undefined));
    const line = (page: Page) => page.getByTestId("block-editor").locator("[data-editable-id]").first();
    const both = async (text: string) => {
      await expect(async () => {
        for (const { page } of [a, b]) await sync(page);
        for (const { page } of [a, b]) await expect(line(page)).toHaveText(text, { timeout: 1000 });
      }).toPass({ timeout: 40_000 });
    };
    const write = async (page: Page, key: "Home" | "End", text: string) => {
      await line(page).click();
      await page.keyboard.press(key);
      await page.keyboard.type(text);
      await expect(line(page)).toContainText(text.trim());
    };

    const id = await a.page.evaluate(() => (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<string> } } }).__based.client.command({ op: "createPage", title: "Shared" }));
    await a.page.goto(`/#page-${id}`);
    await a.page.getByTestId("block-editor-tail").click();
    await a.page.keyboard.type("milk");
    await expect(async () => {
      for (const { page } of [a, b]) await sync(page);
      await b.page.goto(`/#page-${id}`);
      await expect(line(b.page)).toHaveText("milk", { timeout: 2000 });
    }).toPass({ timeout: 40_000 });

    await photograph(a.page, mode === "Voreinstellung" ? "on" : "off");
    await a.page.goto(`/#page-${id}`);
    if (mode === "Voreinstellung") await test.step("Echtzeit-Text ist an, ohne dass ihn jemand eingeschaltet hat", async () => {
      // A hat die Seite geöffnet, bevor der Server sie kannte: live wird sie beim nächsten Öffnen.
      await a.page.goto("/#home");
      await a.page.goto(`/#page-${id}`);
      for (const { page } of [a, b]) await expect(page.getByTestId("block-editor")).toHaveAttribute("data-collab", "", { timeout: 20_000 });
    });
    else for (const { page } of [a, b]) {
      // Der Schalter zeigt „aus“, und die Seite läuft ohne Echtzeit-Text
      await page.goto("/#prefs-sync-advanced");
      await expect(page.getByRole("switch", { name: /Real-time text/ })).not.toBeChecked();
      await page.goto(`/#page-${id}`);
      await expect(line(page)).toHaveText("milk");
      await expect(page.getByTestId("block-editor")).not.toHaveAttribute("data-collab");
    }

    await test.step("Seite bleibt offen", async () => {
      a.net.cut();
      await write(a.page, "End", " bread");
      await write(b.page, "Home", "eggs ");
      await sync(b.page);
      a.net.restore();
      await both("eggs milk bread");
    });

    await test.step("App startet ohne Netz neu, die Seite wird erst danach geöffnet und wieder geschlossen", async () => {
      a.net.cut();
      await a.page.goto("/#home");
      await a.page.reload();
      await expect(a.page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30_000 });
      await a.page.goto(`/#page-${id}`);
      await write(a.page, "End", " tea");
      await a.page.goto("/#home");
      await expect(a.page.getByTestId("block-editor")).toHaveCount(0);
      await write(b.page, "Home", "rice ");
      await sync(b.page);
      await a.page.reload();
      await expect(a.page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30_000 });
      a.net.restore();
      await sync(a.page);
      await a.page.goto(`/#page-${id}`);
      await both("rice eggs milk bread tea");
    });
  } finally {
    for (const c of contexts) await c.close().catch(() => undefined);
    for (const s of nets) s.close();
    child.kill("SIGKILL");
    rmSync(root, { recursive: true, force: true });
  }
});
