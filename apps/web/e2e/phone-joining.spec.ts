// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Separate profile for each invitation. Only the camera handoff and bundled iOS web server are simulated.
const owner = { Authorization: "Bearer " + randomUUID(), "X-Based-Protocol": "3", "Content-Type": "application/json" };
const dist = fileURLToPath(new URL("../dist/", import.meta.url));
let server: ChildProcess, data: string, url: string;

test.beforeAll(async ({ baseURL, browserName }) => {
  const port = 22_000 + Number(new URL(baseURL!).port) + (browserName === "webkit" ? 1 : 0);
  url = "http://127.0.0.1:" + port;
  data = mkdtempSync(join(tmpdir(), "based-phone-join-"));
  server = spawn(process.execPath, ["--import", "tsx", "src/main.ts", "--db", join(data, "test.sqlite"), "--host", "127.0.0.1", "--port", String(port)], {
    cwd: fileURLToPath(new URL("../../server", import.meta.url)), detached: true, stdio: "ignore",
    env: { ...process.env, BASED_TOKEN: owner.Authorization.slice(7), BASED_ALLOWED_ORIGINS: baseURL! },
  });
  await expect.poll(async () => fetch(url + "/health").then(r => r.ok, () => false), { timeout: 25_000 }).toBe(true);
});

test.afterAll(async () => {
  if (server?.pid && server.exitCode === null) await new Promise<void>(resolve => {
    server.once("exit", () => resolve());
    try { process.kill(-server.pid!, "SIGTERM"); } catch { server.kill(); }
    setTimeout(resolve, 5_000).unref();
  });
  if (data) rmSync(data, { recursive: true, force: true });
});

async function pairing(op: string, value: unknown) {
  const response = await fetch(url + "/pairing/" + op, { method: "POST", headers: owner, body: JSON.stringify(value) });
  expect(response.ok).toBe(true);
  return response;
}

async function onServer(text: string) {
  const response = await fetch(url + "/sync/v2/pull?after=0&limit=5000", { headers: owner });
  expect(response.ok).toBe(true);
  return (await response.text()).includes(text);
}

for (const [width, height] of [[320, 640], [390, 844], [430, 932], [844, 390]] as const) {
  for (const theme of ["light", "dark"] as const) {
    test(`Telefon verbindet sich, öffnet die letzte Seite offline und gleicht selbst ab · ${width} ${theme}`, async ({ browserName, playwright, baseURL }) => {
      test.setTimeout(90_000);
      const context = await playwright[browserName].launchPersistentContext("", {
        baseURL, viewport: { width, height }, isMobile: true, hasTouch: true, colorScheme: theme,
      });
      try {
        const { ticket } = await (await pairing("start", { name: "Phone" })).json() as { ticket: string };
        let invitation = "based://pair?" + new URLSearchParams({ url, token: ticket });
        await context.exposeFunction("readInvitation", () => {
          const link = invitation;
          invitation = "";
          return link;
        });
        await context.addInitScript(t => {
          const host = window as unknown as Window & { __basedWelcome?: boolean; readInvitation(): Promise<string> };
          host.__basedWelcome = true;
          localStorage.setItem("based.appearance", JSON.stringify({ theme: t }));
          const basedCapture = { postMessage: async ({ op }: { op: string }) => op === "pair" ? host.readInvitation() : [] };
          Object.defineProperty(window, "webkit", { value: { messageHandlers: { basedCapture } } });
        }, theme);
        let leaked = false;
        function checkURL(value: string) {
          if (value.includes(ticket) || /bd[opr]_[\w-]{16,}/.test(value)) leaked = true;
        }
        context.on("request", request => checkURL(request.url()));
        context.on("page", page => page.on("framenavigated", frame => checkURL(frame.url())));
        const phone = await context.newPage();
        await phone.goto("/");
        const connect = phone.getByRole("button", { name: "Connect", exact: true });
        await expect(connect).toBeEnabled();
        await connect.tap();
        const digits = phone.getByTestId("pairing-code").locator("strong");
        await digits.scrollIntoViewIfNeeded();
        await expect(digits).toBeInViewport({ ratio: 1 });
        const code = await digits.textContent();
        expect(/^\d{6}$/.test(code ?? "")).toBe(true);
        await pairing("approve", { ticket, code });
        await expect(phone.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 20_000 });
        expect(leaked).toBe(false);
        await phone.getByTestId("phone-create").tap();
        const newPage = phone.getByTestId("new-palette").getByRole("option", { name: "New page", exact: true });
        await expect(newPage).toHaveAttribute("aria-keyshortcuts", "1");
        await newPage.tap();
        const title = "Reiseplanung " + randomUUID().slice(0, 8);
        const field = phone.getByLabel("Page title", { exact: true });
        await field.fill(title);
        await field.blur();
        const paragraph = "Packliste " + randomUUID().slice(0, 8);
        await phone.getByTestId("block-editor-tail").first().tap({ position: { x: 32, y: 10 } });
        await phone.keyboard.insertText(paragraph);
        await expect.poll(() => onServer(paragraph), { timeout: 25_000 }).toBe(true);
        await expect.poll(() => onServer(title), { timeout: 25_000 }).toBe(true);
        const last = phone.url();
        await phone.close();

        // Chromium treats a page fulfilled from disk as outside the local network.
        if (browserName === "chromium") await context.grantPermissions(["local-network-access"], { origin: baseURL! });
        await context.route(/^https?:/, route => {
          const u = new URL(route.request().url());
          if (u.origin !== baseURL || !/^\/(?:assets\/[a-zA-Z0-9_.-]+)?$/.test(u.pathname)) return route.continue();
          return route.fulfill({ path: join(dist, u.pathname === "/" ? "index.html" : u.pathname) });
        });
        await context.setOffline(true);
        const back = await context.newPage();
        await back.goto("/");
        await expect(back.getByLabel("Page title", { exact: true })).toHaveValue(title);
        await expect(back.getByText(paragraph, { exact: true }).first()).toBeVisible();
        await expect(back).toHaveURL(last);
        const status = back.getByTestId("phone-network");
        await expect(status).toHaveText("Offline");
        await expect(status).toBeInViewport({ ratio: 1 });
        await expect(back.getByTestId("phone-tabs")).toBeVisible();
        if (process.env.BASED_SCREENSHOTS === "1") {
          await back.screenshot({ path: `../../docs/design/screens/phone-P8-${browserName}-${width}-${theme}-after.png` });
        }
        await back.getByTestId("block-editor-tail").first().tap({ position: { x: 32, y: 10 } });
        const note = "Fahrkarte " + randomUUID().slice(0, 8);
        if (theme === "light") await back.keyboard.insertText(note);
        await back.evaluate(() => {
          Object.defineProperties(visualViewport!, { height: { value: Math.floor(innerHeight / 2) }, offsetTop: { value: 24 } });
          visualViewport!.dispatchEvent(new Event("resize"));
        });
        if (theme === "dark") await back.keyboard.insertText(note);
        await expect(back.getByText(note, { exact: true }).first()).toBeVisible();
        await expect(back.getByTestId("phone-tabs")).toBeHidden();
        const box = (await status.boundingBox())!;
        expect(box.y + box.height).toBeLessThanOrEqual(Math.floor(height / 2) + 24);
        const lineVisible = () => back.evaluate(() => {
          const line = getSelection()?.getRangeAt(0).getBoundingClientRect();
          return !!line?.height && line.bottom <= document.querySelector(".phone-network")!.getBoundingClientRect().top
            && line.top >= Math.max(visualViewport!.offsetTop, document.querySelector(".page-topbar")!.getBoundingClientRect().bottom);
        });
        await expect.poll(lineVisible).toBe(true);
        await back.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
        await expect.poll(lineVisible).toBe(true);
        expect(await back.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        expect(await onServer(note)).toBe(false);
        const panel = back.locator(".panel").first();
        if (width === 844) {
          // Return to the title with focus still in the last line.
          await panel.dispatchEvent("touchmove");
          await panel.evaluate(el => { el.scrollTop = 0; });
        }
        await context.setOffline(false);
        await expect(status).toBeEmpty();
        await expect.poll(() => onServer(note), { timeout: 30_000 }).toBe(true);
        if (width === 844) {
          await context.setOffline(true);
          await expect(status).toHaveText("Offline");
          await back.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
          expect(await panel.evaluate(el => el.scrollTop)).toBe(0);
        }
        expect(leaked).toBe(false);
      } finally {
        await context.close();
      }
    });
  }
}
