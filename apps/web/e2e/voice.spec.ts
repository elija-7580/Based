// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fullShell } from "./full-shell.js";

// Same PCM fixture as editor-polish, with an audible tone. Playwright's Linux WebKit
// omits MediaRecorder. Exercise its unavailable path, then supply the device end only.
function tone() {
  const n = 40000, b = Buffer.alloc(44 + n); // 5 s
  b.write("RIFF", 0); b.writeUInt32LE(36 + n, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write("data", 36); b.writeUInt32LE(n, 40);
  for (let i = 0; i < n; i++) b[44 + i] = 128 + Math.round(18 * Math.sin(i * Math.PI * 440 / 4000));
  return b.toString("base64");
}

for (const [width, height] of [[390, 844], [430, 932], [900, 600], [1280, 820], [1728, 1000]] as const) {
  for (const theme of ["light", "dark"] as const) {
    test(`Voice note from another area, offline, replay after reload · ${width} ${theme}`, async ({ playwright, browserName, baseURL }) => {
      const phone = width < 600;
      const dir = mkdtempSync(join(tmpdir(), "based-voice-"));
      const ctx = await playwright[browserName].launchPersistentContext(dir, {
        baseURL: baseURL!, viewport: { width, height }, isMobile: phone, hasTouch: phone,
        ...(browserName === "chromium" ? { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"], permissions: ["microphone"] } : {}),
      });
      try {
        await fullShell(ctx);
        await ctx.addInitScript(({ theme, webkit }) => {
          localStorage.setItem("based.appearance", JSON.stringify({ theme }));
          if (webkit && typeof MediaRecorder !== "undefined") Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: async () => {
            const audio = new AudioContext();
            const source = audio.createOscillator();
            const stream = audio.createMediaStreamDestination();
            source.connect(stream);
            source.start();
            await audio.resume();
            return stream.stream;
          } } });
        }, { theme, webkit: browserName === "webkit" });
        const page = ctx.pages()[0] ?? await ctx.newPage();
        await page.goto("/#library");
        await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
        const transcript = theme === "dark";
        if (transcript) await page.evaluate(() => {
          const hooks = (globalThis as unknown as { __basedMeeting: { useTranscriber(l: unknown): void } }).__basedMeeting;
          hooks.useTranscriber([{ start: 0, end: 1, text: "Plan the train journey.", speaker: "me" }]);
        });
        // Drop the receipt after a successful write, not the recording. Retry must
        // reuse both the capture ID and the stored asset, including after a lost reply.
        const lostReply = width === 430 && !transcript;
        if (lostReply) await page.evaluate(() => {
          type API = { assetPut(...args: unknown[]): Promise<unknown>; agents(cmd: { op: string }): Promise<unknown> };
          const api = (globalThis as unknown as { __based: { client: API } }).__based.client;
          const put = api.assetPut.bind(api), command = api.agents.bind(api);
          let drop = true, writes = 0;
          api.assetPut = (...args) => {
            document.body.dataset.voiceWrites = String(++writes);
            return put(...args);
          };
          api.agents = async cmd => {
            const result = await command(cmd);
            if (cmd.op === "saveCapture" && drop) {
              drop = false;
              throw new Error("Lost receipt");
            }
            return result;
          };
        });
        // Der allererste Start lädt nach dem ersten Bild weiter (features.ts, Aufnahme, Wiedergabe). Ohne Netz geht, was
        // geladen ist: also erst fertig laden lassen. Bricht es mittendrin ab, prüft das start-hang.spec.ts.
        await page.waitForLoadState("networkidle");
        await page.evaluate(() => (globalThis as unknown as { __based: { client: { agents(cmd: { op: string }): Promise<unknown> } } }).__based.client.agents({ op: "snapshot" }));
        await ctx.setOffline(true);
        const shortcut = "Control+Alt+Shift+m";
        if (browserName === "webkit" && await page.evaluate(() => typeof MediaRecorder === "undefined")) {
          await page.keyboard.press(shortcut);
          const dialog = page.getByTestId("voice-dialog");
          await expect(dialog.getByRole("alert")).toContainText("Microphone unavailable");
          await page.keyboard.press("Escape");
          await expect(dialog).toBeHidden();
          await page.evaluate(base64 => {
            Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: async () => new MediaStream() } });
            Object.defineProperty(window, "MediaRecorder", { value: class extends EventTarget {
              static isTypeSupported() { return false; }
              state = "inactive";
              mimeType = "audio/wav";
              ondataavailable?: (e: { data: Blob }) => void;
              start() { this.state = "recording"; }
              pause() { this.state = "paused"; }
              resume() { this.state = "recording"; }
              stop() {
                this.state = "inactive";
                this.ondataavailable?.({ data: new Blob([Uint8Array.from(atob(base64), c => c.charCodeAt(0))], { type: this.mimeType }) });
                this.dispatchEvent(new Event("stop"));
              }
            } });
          }, tone());
        }
        await page.evaluate(() => {
          Object.defineProperty(navigator.mediaDevices, "getDisplayMedia", {
            value: () => { document.body.dataset.requestedSystemAudio = "yes"; throw new Error("System audio requested"); },
          });
        });
        if (phone) {
          // The microphone in the bar records an idea in the background. The longer note on a page of its own, with
          // Pause and playback, is one command in Search.
          await page.getByTestId("phone-search").tap();
          await page.getByRole("dialog", { name: "Quick Find" }).getByRole("combobox").fill("voice note");
          const command = page.getByTestId("qf-command").filter({ hasText: "Record a voice note" });
          await expect(command).toBeInViewport();
          expect((await command.boundingBox())!.height).toBeGreaterThanOrEqual(44);
          await command.tap();
        } else await page.keyboard.press(shortcut);
        const block = page.getByTestId("meeting-block");
        await expect(block).toHaveAttribute("data-recording", "true");
        await expect(page.locator("body")).not.toHaveAttribute("data-requested-system-audio", "yes");
        const pause = block.getByRole("button", { name: "Pause", exact: true });
        if (phone) {
          const controls = [pause, block.getByRole("button", { name: /^Stop/ })];
          for (const control of controls) await expect.poll(() => control.evaluate(el => {
            const rect = el.getBoundingClientRect();
            return Math.min(rect.width, rect.height) >= 44 && rect.top >= 0 && rect.bottom <= innerHeight
              && el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
          })).toBe(true);
          await pause.tap();
          await block.getByRole("button", { name: "Resume" }).tap();
        }
        // Am Ende der Aufnahme geht die Uhr weg. Sie muss also deutlich länger als „0:01“ laufen: Playwright sieht nur
        // etwa jede Sekunde nach, und danach wird noch angehalten.
        await page.waitForTimeout(4000);
        if (phone) await block.getByRole("button", { name: /^Stop/ }).tap();
        else await page.keyboard.press(shortcut);
        if (lostReply) {
          const dialog = page.getByTestId("voice-dialog");
          await expect(dialog.getByRole("alert")).toContainText("Save not confirmed");
          await page.keyboard.press("Escape");
          await expect(dialog.getByRole("link", { name: "Download original" })).toBeVisible();
          await dialog.getByRole("button", { name: "Retry saving" }).tap();
          await expect(dialog).toBeHidden();
          await expect(page.locator("body")).toHaveAttribute("data-voice-writes", "1");
        }
        const play = block.getByRole("button", { name: "Play recording" });
        await expect(play).toBeVisible();
        if (phone) {
          await expect(play).toBeInViewport();
          const bounds = await play.boundingBox();
          expect(Math.min(bounds!.width, bounds!.height)).toBeGreaterThanOrEqual(44);
        }
        await expect(page.getByTestId("voice-status")).toContainText("Waiting for filing");
        await expect(page.getByLabel("Page title")).toHaveValue(transcript ? "Plan the train journey" : /^Voice note — /);
        const title = block.getByLabel("Meeting title");
        await expect(title).toBeVisible();
        expect(await title.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
        if (transcript) {
          await block.getByRole("tab", { name: /Transcript/ }).click();
          await expect(block).toContainText("Plan the train journey.");
        }
        const replay = async () => {
          if (phone) await play.tap(); else await play.click();
          const playback = page.getByTestId("meeting-playback");
          await expect(playback).toContainText("Playing");
          await expect(playback.locator(".bx-meet-clock")).toHaveText(/0:0[1-9]/);
          await expect(playback.locator(".bx-meet-error")).toHaveCount(0);
          await expect(block.getByRole("button", { name: "Stop playback" })).toBeVisible();
          await block.getByRole("button", { name: "Stop playback" }).click();
        };
        await replay();
        await ctx.setOffline(false);
        await page.reload();
        await expect(play).toBeVisible();
        await expect(page.getByTestId("voice-status")).toContainText("Waiting for filing");
        await replay();
        if (transcript) {
          await block.getByRole("tab", { name: /Transcript/ }).click();
          await expect(block).toContainText("Plan the train journey.");
        }
        await expect(page.getByTestId("meeting-block")).toHaveCount(1);
        const counts = await page.evaluate(() => {
          type Model = { titles: Map<string, string>; agents: { notifications: { data: { kind: string } }[] } };
          const state = (globalThis as unknown as { __based: { client: { getState(): Model } } }).__based.client.getState();
          return { pages: [...state.titles.values()].filter(title => /^(Voice note — |Plan the train journey$)/.test(title)).length,
            receipts: state.agents.notifications.filter(n => n.data.kind === "capture").length };
        });
        expect(counts).toEqual({ pages: 1, receipts: 1 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
        await page.goto("/#notifications");
        const list = page.getByTestId("notifications-list");
        if (phone) await list.getByRole("option").first().tap();
        else {
          await list.focus();
          await page.keyboard.press("j");
        }
        const detail = page.getByTestId("notifications-detail");
        // Ohne Server sagt eine Zeile, was zu tun ist, mit dem Knopf dazu; kein zweites „Waiting for filing“.
        await expect(detail).toContainText("Connect a server to file ideas automatically.");
        await expect(detail.getByTestId("voice-status")).toHaveCount(0);
        await expect(detail.getByRole("button", { name: "Open page" })).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      } finally {
        await ctx.close();
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }
}

// Abnahme Runde 2 (22.12.2026): Die Aufnahme wird jede Sekunde auf dem Gerät gesichert. Wird das Fenster vor „Stop“
// geschlossen (hier: neu geladen), bietet der Dialog sie beim nächsten Start als ungespeicherten Entwurf an.
test("Voice note survives the window closing before Stop", async ({ playwright, browserName, baseURL }) => {
  test.skip(browserName !== "chromium", "Das nachgestellte Mikrofon gibt es nur in Chromium.");
  const dir = mkdtempSync(join(tmpdir(), "based-voice-cut-"));
  const ctx = await playwright.chromium.launchPersistentContext(dir, {
    baseURL: baseURL!, viewport: { width: 1280, height: 820 }, permissions: ["microphone"],
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
  });
  try {
    await fullShell(ctx);
    const page = ctx.pages()[0] ?? await ctx.newPage();
    await page.goto("/#library");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await page.keyboard.press("Control+Alt+Shift+m");
    const dialog = page.getByTestId("voice-dialog");
    await expect(dialog.getByText("Recording microphone")).toBeVisible();
    await page.waitForTimeout(3200);
    await page.reload();
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await expect(dialog.getByRole("alert")).toContainText("A recording was interrupted before it was saved");
    await expect(dialog.getByRole("link", { name: "Download original" })).toBeVisible();
    await dialog.getByRole("button", { name: "Retry saving" }).click();
    await expect(dialog).toHaveCount(0);
    // Gespeichert als Sprachnotiz in „Voice notes“, mit mindestens zwei Sekunden Ton.
    const saved = await page.evaluate(() => {
      type State = { outline: { nodes: Record<string, { parent?: string }> }; titles: Map<string, string>;
        agents?: { notifications: { data: { kind: string; target?: { id: string }; captureFile?: { size: number } } }[] } };
      const state = (globalThis as unknown as { __based: { client: { getState(): State } } }).__based.client.getState();
      const note = state.agents?.notifications.find(n => n.data.kind === "capture" && n.data.captureFile);
      const owner = note?.data.target ? state.outline.nodes[note.data.target.id]?.parent : undefined;
      return { place: owner ? state.titles.get(owner) : undefined, size: note?.data.captureFile?.size ?? 0 };
    });
    expect(saved.place).toBe("Voice notes");
    expect(saved.size).toBeGreaterThan(2000);
    // Der Zwischenstand ist weg: der nächste Start bietet nichts mehr an.
    await page.reload();
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await page.waitForTimeout(1500);
    await expect(dialog).toHaveCount(0);
  } finally {
    await ctx.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
