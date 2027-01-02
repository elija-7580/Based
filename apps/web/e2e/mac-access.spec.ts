// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mac permissions (28.12.2026): Das Mikrofon war erlaubt, die Spracherkennung nicht, und „Dictate“ tat nichts, ohne dass
// macOS fragte. Die Hülle ist hier nachgestellt; ob macOS wirklich fragt, zeigt nur die gebaute App.
import { expect, test, type Page } from "@playwright/test";

const SHOTS = "test-results/screens/";
type Access = { microphone: string; speech: string };
type Shell = { access: Access; trusted: boolean; opened: string[]; asked: string[] };

async function open(page: Page, hash: string, access: Access, theme: "light" | "dark" = "light", size = { width: 1280, height: 820 }) {
  await page.addInitScript(({ theme, access }) => {
    if (window.top !== window) return;
    Object.defineProperty(navigator, "platform", { get: () => "MacIntel" });
    localStorage.setItem("based.appearance", JSON.stringify({ theme, style: "default", marker: "butter", density: "comfortable", calm: false, agentDetails: false }));
    const shell: Shell = { access, trusted: false, opened: [], asked: [] };
    const g = globalThis as Record<string, unknown>;
    g.__shell = shell;
    // So antwortet WebKit, wenn eine der Freigaben fehlt.
    g.webkitSpeechRecognition = g.SpeechRecognition = class {
      onerror: ((e: { error: string }) => void) | null = null;
      start() { setTimeout(() => this.onerror?.({ error: "service-not-allowed" }), 0); }
      stop() { /* nichts läuft */ }
      abort() { /* nichts läuft */ }
    };
    let id = 0;
    g.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" }, currentWebview: { windowLabel: "main", label: "main" } },
      transformCallback: () => ++id,
      unregisterCallback: () => undefined,
      convertFileSrc: (p: string) => p,
      invoke: async (cmd: string, args: { kind: "microphone" | "speech" }) => {
        if (cmd === "mac_access") return { ...shell.access };
        if (cmd === "mac_access_ask") { shell.asked.push(args.kind); shell.access[args.kind] = "allowed"; return { ...shell.access }; }
        if (cmd === "mac_access_settings") { shell.opened.push(args.kind); return undefined; }
        if (cmd === "anywhere_trusted") return shell.trusted;
        if (cmd === "anywhere_request_access") { shell.opened.push("accessibility"); return undefined; }
        if (cmd === "plugin:event|listen") return ++id;
        if (cmd === "register_voice_note") return undefined;
        throw new Error(`not in this test: ${cmd}`);
      },
    };
  }, { theme, access });
  await page.setViewportSize(size);
  await page.goto("/" + hash);
}
const shell = (page: Page) => page.evaluate(() => (globalThis as unknown as { __shell: Shell }).__shell);

for (const theme of ["light", "dark"] as const) {
  for (const [width, height] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
    test(`Mac permissions: shows each one and the step that helps (${theme}, ${width})`, async ({ page }) => {
      await open(page, "#prefs-mac-access", { microphone: "allowed", speech: "ask" }, theme, { width, height });
      const section = page.getByTestId("settings-section-mac-access");
      await expect(section.getByTestId("mac-access-microphone")).toHaveText("Allowed", { timeout: 30_000 });
      await page.screenshot({ path: `${SHOTS}mac-access-${theme}-${width}.png` });
      // Nie gefragt: macOS fragt jetzt.
      await section.getByTestId("mac-access-speech").click();
      await expect(section.getByTestId("mac-access-speech")).toHaveText("Allowed");
      expect((await shell(page)).asked).toEqual(["speech"]);
      await section.getByTestId("mac-access-system-audio").click();
      await section.getByTestId("mac-access-accessibility").click();
      await section.getByTestId("settings-open-mac-privacy").click();
      await expect.poll(async () => (await shell(page)).opened).toEqual(["system-audio", "accessibility", ""]);
      // Dort geändert und zurück in Based: ohne Klick bemerkt.
      await page.evaluate(() => {
        const s = (globalThis as unknown as { __shell: Shell }).__shell;
        s.trusted = true; s.access.microphone = "denied";
        window.dispatchEvent(new Event("focus"));
      });
      await expect(section.getByTestId("mac-access-accessibility")).toHaveText("Allowed");
      await expect(section.getByTestId("mac-access-microphone")).toHaveText("Open System Settings");
    });
  }

  test(`Dictate on a Mac: a refused permission is named and one click away (${theme})`, async ({ page }) => {
    await open(page, "#chat", { microphone: "allowed", speech: "denied" }, theme);
    await page.getByTestId("dictate").first().click({ timeout: 30_000 });
    const status = page.getByTestId("dictation-status");
    await expect(status).toContainText("Apple may process what you say");
    await status.getByRole("button", { name: "Start dictation" }).click();
    await expect(status).toContainText("doesn't let Based use speech recognition");
    await page.screenshot({ path: `${SHOTS}mac-access-dictate-${theme}.png` });
    await status.getByRole("button", { name: "Open System Settings" }).click();
    await expect.poll(async () => (await shell(page)).opened).toEqual(["speech"]);
  });
}

// Die Kennung des Geräts kommt beim ersten Besuch erst, wenn der Speicher antwortet. Sie traf hier manchmal zwischen die
// beiden Klicks, und das Diktat verschwand ohne ein Wort. Der Test hält sie so lange zurück.
test("Dictate on a first visit survives the device ID arriving between the two clicks", async ({ page }) => {
  await page.addInitScript(() => {
    const write = Storage.prototype.setItem;
    let arrive: (() => void) | undefined;
    Storage.prototype.setItem = function (key: string, value: string) {
      if (key === "based.device") arrive = () => write.call(this, key, value);
      else write.call(this, key, value);
    };
    (globalThis as unknown as { __arrive: () => boolean }).__arrive = () => { arrive?.(); return !!arrive; };
  });
  await open(page, "#chat", { microphone: "allowed", speech: "denied" });
  await page.getByTestId("dictate").first().click({ timeout: 30_000 });
  const status = page.getByTestId("dictation-status");
  await expect(status).toContainText("Apple may process what you say");
  await expect.poll(() => page.evaluate(() => (globalThis as unknown as { __arrive: () => boolean }).__arrive())).toBe(true);
  await status.getByRole("button", { name: "Start dictation" }).click();
  await expect(status).toContainText("doesn't let Based use speech recognition");
});

test("Mac permissions are not offered in the browser", async ({ page }) => {
  await page.goto("/#prefs-overview");
  await expect(page.getByTestId("settings-section-mac-access")).toHaveCount(0);
  await expect(page.getByText("Mac permissions")).toHaveCount(0);
});
