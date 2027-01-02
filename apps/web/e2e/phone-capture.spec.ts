// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, chromium, webkit, type Page } from "@playwright/test";
import { createNew, servedFile } from "./phone-helpers.js";
import { fullShell } from "./full-shell.js";

// Linux WebKit has no MediaRecorder. Supply a short, decodable PCM tone at the device boundary.
// The real capture, file store, offline Inbox and browser audio decoder stay in the test.
function devices(attachments = false) {
  const samples = 12000;
  const wave = new Uint8Array(44 + samples * 2);
  const v = new DataView(wave.buffer);
  const tag = (at: number, value: string) => wave.set(new TextEncoder().encode(value), at);
  tag(0, "RIFF"); v.setUint32(4, wave.length - 8, true); tag(8, "WAVEfmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 8000, true); v.setUint32(28, 16000, true); v.setUint16(32, 2, true);
  v.setUint16(34, 16, true); tag(36, "data"); v.setUint32(40, samples * 2, true);
  for (let i = 0; i < samples; i++) v.setInt16(44 + 2 * i, Math.sin(i / 3) * 900, true);
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: {
    getUserMedia: async () => ({ getTracks: () => [{ stop: () => document.documentElement.dataset.released = "" }] }),
  } });
  Object.defineProperty(window, "MediaRecorder", { configurable: true, value: class extends EventTarget {
    static isTypeSupported() { return false; }
    mimeType = "audio/wav";
    ondataavailable?: (event: { data: Blob }) => void;
    start() {}
    stop() {
      this.ondataavailable?.({ data: new Blob([wave]) });
      this.dispatchEvent(new Event("stop"));
    }
  } });
  const entries = attachments ? [
    { id: "share-1", at: Date.now(), source: "share", mime: "image/png", name: "Postcard.png" },
    { id: "watch-1", at: Date.now(), source: "watch", mime: "audio/wav", name: "Watch.wav", duration: 1.5 },
  ] : ["share", "watch"].map((source, i) => ({ id: source + "-1", at: Date.now() + i, source, mime: "text/plain", name: source + ".txt" }));
  const handler = { postMessage: async ({ op, id }: { op: string; id: string }) => {
    if (op === "pending") return entries;
    if (op === "read" && attachments) return id === "watch-1" ? btoa(String.fromCharCode(...wave))
      : "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    if (op === "read") return btoa("From " + id);
    if (op === "done") localStorage.setItem("received-" + id, "yes");
  } };
  Object.defineProperty(window, "webkit", { value: { messageHandlers: { basedCapture: handler } } });
}

async function keyboard(page: Page, height: number, offsetTop: number) {
  await page.evaluate(({ height, offsetTop }) => {
    const viewport = window.visualViewport!;
    Object.defineProperties(viewport, {
      height: { configurable: true, value: height }, offsetTop: { configurable: true, value: offsetTop },
    });
    viewport.dispatchEvent(new Event("resize"));
  }, { height, offsetTop });
}

for (const [width, height] of [[390, 844], [430, 932], [320, 640], [360, 740], [568, 320], [844, 390], [932, 430]] as const) {
  for (const theme of ["light", "dark"] as const) {
    test(`Inbox offline · ${width} × ${height} · ${theme}`, async ({ browserName, baseURL }) => {
      // Ephemeral WebKit contexts do not provide the persistent workspace used by the native bridge.
      const context = await (browserName === "webkit" ? webkit : chromium).launchPersistentContext("", {
        viewport: { width, height }, hasTouch: true, isMobile: true, colorScheme: theme, baseURL,
      });
      try {
        await fullShell(context);
        const page = await context.newPage();
        await page.addInitScript(devices, width === 430);
        await page.addInitScript(t => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
        await page.goto("/#home");
        const id = (name: string) => page.getByTestId("phone-" + name);
        const dialog = id("note");
        const action = (name: string) => dialog.getByRole("button", { name, exact: true });
        await expect(id("today")).toBeVisible();
        await expect.poll(() => page.evaluate(() => ["watch-1", "share-1"].map(id => localStorage.getItem("received-" + id)))).toEqual(["yes", "yes"]);
        // Like the WKWebView shell, serve the bundled app files while disconnected: the same build that is under test.
        await context.route(/^https?:/, async route => {
          const url = new URL(route.request().url());
          if (url.origin !== baseURL || !/^\/(?:assets\/[a-zA-Z0-9_.-]+)?$/.test(url.pathname)) return route.abort();
          return route.fulfill(await servedFile(url));
        });
        await context.setOffline(true);
        const ask = (await id("ask").boundingBox())!;
        expect(ask.height).toBeGreaterThanOrEqual(44);
        expect(ask.x + ask.width).toBeLessThanOrEqual(width);
        // Four places and the microphone between them, all in one row.
        const targets = (await page.locator(".phone-tabs button, .phone-speak button").evaluateAll(items => items.map(b => {
          const r = b.getBoundingClientRect();
          return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, size: Math.min(r.width, r.height) };
        }))).sort((a, b) => a.left - b.left);
        expect(targets).toHaveLength(5);
        expect(Math.max(...targets.map(b => b.top)) - Math.min(...targets.map(b => b.top))).toBeLessThan(12);
        for (const [index, box] of targets.entries()) {
          expect(box.left).toBeGreaterThanOrEqual(0);
          expect(box.right).toBeLessThanOrEqual(width);
          expect(box.bottom).toBeLessThanOrEqual(height);
          for (const prev of targets.slice(0, index)) {
            if (prev.bottom > box.top && prev.top < box.bottom) expect(box.left).toBeGreaterThanOrEqual(prev.right);
          }
          expect(box.size).toBeGreaterThanOrEqual(44);
        }
        await createNew(page, "Quick note");
        const field = dialog.getByRole("textbox");
        await expect(field).toBeFocused();
        const visible = width === 320 ? 220 : Math.round(height * 0.45);
        await keyboard(page, visible, 24);
        await expect(page.locator("html")).toHaveAttribute("data-phone-typing", "");
        await field.fill("Walk through the orchard");
        for (const target of [field, action("Save")]) {
          const box = (await target.boundingBox())!;
          expect(box.y).toBeGreaterThanOrEqual(24);
          expect(box.y + box.height).toBeLessThanOrEqual(visible + 24);
          await expect.poll(() => target.evaluate(node => {
            const r = node.getBoundingClientRect();
            return [r.top + 4, r.bottom - 4].every(y => node.contains(document.elementFromPoint(r.left + r.width / 2, y)));
          })).toBe(true);
        }
        await action("Save").tap();
        await keyboard(page, height, 0);
        // Gesichert ist gesichert: kein zweites Blatt mit „Done“, nur der Hinweis mit dem Weg in den Eingang (1.1.2027).
        await expect(page.getByTestId("phone-voice-saved")).toContainText("Note saved to Inbox");
        await expect(page.locator("dialog[open]")).toHaveCount(0);
        if (width === 390) {
          await createNew(page, "Quick note");
          await field.fill("Unsent idea");
          await action("Close").tap();
        }
        await id("tasks").tap();
        await expect(page.locator(".tasks-screen")).toBeVisible();
        await id("speak").tap();
        // The recording runs in a row of the console. No dialog opens and the app stays usable (Elija, 24.12.2026).
        const bar = id("recording");
        const stop = bar.getByRole("button", { name: "Stop", exact: true });
        await expect(stop).toBeEnabled();
        await expect(bar).toContainText("Recording");
        await expect(page.locator("dialog[open]")).toHaveCount(0);
        const capsule = (await bar.boundingBox())!;
        expect(capsule.x).toBeGreaterThanOrEqual(0);
        expect(capsule.x + capsule.width).toBeLessThanOrEqual(width);
        expect((await stop.boundingBox())!.height).toBeGreaterThanOrEqual(36);
        // "Stop" stays readable on its red in both looks (white on the light red of dark mode was 2.4:1)
        for (const colorScheme of ["dark", "light"] as const) {
          await page.emulateMedia({ colorScheme });
          await expect.poll(() => stop.evaluate((el) => {
            const light = (color: string) => color.match(/[\d.]+/g)!.slice(0, 3).map(Number)
              .map(v => v / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
              .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i]!, 0);
            const style = getComputedStyle(el), [a, b] = [light(style.color), light(style.backgroundColor)];
            return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
          }), colorScheme).toBeGreaterThanOrEqual(4.5);
        }
        await id("home").tap();
        await expect(page.locator(".phone-home").first()).toBeVisible();
        await expect(bar).toContainText("Recording");
        await id("tasks").tap();
        await expect(page.locator(".tasks-screen")).toBeVisible();
        if (width === 320) {
          // Lost acknowledgement after a real write. Retry must reuse the same transfer ID.
          await page.evaluate(() => {
            type Client = { agents: (cmd: { op: string }) => Promise<unknown> };
            const { client } = (window as unknown as { __based: { client: Client } }).__based;
            const send = client.agents.bind(client);
            client.agents = async cmd => {
              const result = await send(cmd);
              if (cmd.op === "saveCapture") {
                client.agents = send;
                throw new Error("Missing acknowledgement");
              }
              return result;
            };
          });
        }
        if (width === 360) {
          await page.evaluate(() => {
            const { client } = (window as unknown as { __based: { client: { assetPut: () => Promise<never> } } }).__based;
            client.assetPut = async () => { throw new Error("Write interrupted"); };
          });
        }
        await stop.tap();
        await expect(page.locator("html")).toHaveAttribute("data-released", "");
        if (width === 360) {
          await expect(dialog).toContainText("Write interrupted");
          await page.reload();
          await expect(dialog).toContainText("recording was recovered");
          await action("Retry").tap();
        }
        if (width === 320) {
          await expect(dialog).toContainText("Missing acknowledgement");
          await page.keyboard.press("Escape");
          await action("Retry").tap();
        }
        if (width === 360 || width === 320) {
          // Only a note that could not be saved asks for attention; after Retry it ends like any saved note.
          await expect(dialog).toContainText("Waiting for filing");
          await action("Play").tap();
          await expect.poll(() => dialog.locator("audio").evaluate((a: HTMLAudioElement) => a.currentTime)).toBeGreaterThan(0);
          await action("Done").tap();
          await id("notifications").tap();
        } else {
          // Saved by itself: a short note with the way to Inbox, no sheet to dismiss.
          const note = page.getByTestId("phone-voice-saved");
          await expect(note).toContainText("Voice note saved to Inbox");
          await expect(bar).toHaveCount(0);
          await expect(page.locator("dialog[open]")).toHaveCount(0);
          await note.getByRole("button", { name: "Open", exact: true }).tap();
        }
        await expect(page.locator(".inbox").first()).toBeVisible();
        await expect(id("pending")).toContainText("4");
        expect((await page.getByTestId("notifications-list").boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await page.reload();
        await expect(page.locator(".inbox").first()).toBeVisible();
        await expect(id("pending")).toContainText("4");
        if (width === 390) {
          await id("home").tap();
          await createNew(page, "Quick note");
          await expect(field).toHaveValue("Unsent idea");
          await action("Close").tap();
          await id("notifications").tap();
        }
        await id("pending").tap();
        const sources = width === 430 ? ["Watch.wav", "Postcard.png"] : ["From watch-1", "From share-1"];
        for (const title of [...sources, "Walk through the orchard", "Voice note"]) await expect(dialog).toContainText(title);
        const recordings = width === 430 ? ["Voice note", "Watch.wav"] : ["Voice note"];
        for (const name of recordings) {
          const row = dialog.locator(".phone-note-row").filter({ hasText: name });
          await row.getByRole("button", { name: "Play", exact: true }).tap();
          await expect.poll(() => row.locator("audio").evaluate((a: HTMLAudioElement) => a.currentTime)).toBeGreaterThan(0);
        }
        await expect.poll(() => dialog.locator("audio").evaluateAll(nodes =>
          nodes.filter(node => !(node as HTMLAudioElement).paused).length)).toBeLessThanOrEqual(1);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      } finally {
        await context.close();
      }
    });
  }
}

// 24.12.2026: Das Fach für ungesicherte Aufnahmen hält den Ton jetzt als Bytes. Was eine frühere Version als Datei
// hineingelegt hat, muss nach dem Update trotzdem wiederkommen, abspielbar auch nach dem Sichern.
test("Ungesicherte Aufnahme einer früheren Version kommt nach dem Update zurück", async ({ browserName, baseURL }) => {
  const context = await (browserName === "webkit" ? webkit : chromium).launchPersistentContext("", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, baseURL });
  try {
    await fullShell(context);
    const page = await context.newPage();
    await page.addInitScript(devices);
    await page.goto("/#home");
    await expect(page.getByTestId("phone-speak")).toBeVisible();
    await page.evaluate(async () => {
      const recorder = new MediaRecorder(await navigator.mediaDevices.getUserMedia({ audio: true }));
      const data = await new Promise<Blob>(resolve => { recorder.ondataavailable = e => resolve(e.data); recorder.start(); recorder.stop(); });
      const device = JSON.parse(localStorage.getItem("based.device")!) as string;
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open("based-phone-voice-v1", 1);
        req.onupgradeneeded = () => req.result.createObjectStore("kv");
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const tx = db.transaction("kv", "readwrite");
      tx.objectStore("kv").put({ id: crypto.randomUUID(), source: "inbox", at: Date.now(), duration: 1.5, file: new File([data], "Voice note.wav", { type: "audio/wav" }) }, device);
      await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); });
      db.close();
    });
    await page.reload();
    const dialog = page.getByTestId("phone-note");
    await expect(dialog).toContainText("recording was recovered");
    await dialog.getByRole("button", { name: "Retry", exact: true }).tap();
    await expect(dialog).toContainText("Saved on this device");
    await dialog.getByRole("button", { name: "Play", exact: true }).tap();
    await expect.poll(() => dialog.locator("audio").evaluate((a: HTMLAudioElement) => a.currentTime)).toBeGreaterThan(0);
  } finally { await context.close(); }
});
