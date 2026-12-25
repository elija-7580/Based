// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type BrowserContext, type Page, type PlaywrightWorkerArgs } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createNew } from "./phone-helpers.js";
import { fullShell } from "./full-shell.js";

// Abnahme 22.12.2026 (H1, H2): „Record“ am Handy gegen den echten Server. Die Aufnahme wurde gespeichert, aber nie
// transkribiert – sie hieß für immer „Voice note — …“. Jetzt bekommt sie ihren Text wie am Mac, heißt nach dem
// Gesagten, und ohne Netz oder bei einem Fehler der Spracherkennung geht nichts verloren: abspielbar, vorgemerkt,
// später nachgeholt. Echt sind Server, Sync, Asset-Speicher, Dekodieren im Browser und der Weg über
// /local/transcribe; nachgestellt sind nur das Mikrofon (Chromium-Schalter) und whisper-cli (Skript).

const webPort = Number(process.env.BASED_E2E_PORT ?? 4173);
const TOKEN = "e2e-phone-voice-token-0123456789";
const serverDir = fileURLToPath(new URL("../../server", import.meta.url));
const SAID = "Abo-Kiste mit Gemüse der Woche anbieten.";
let server: ChildProcess;
let dir: string;
let serverURL: string;
let failFlag: string;

test.beforeAll(async ({ browserName }) => {
  if (browserName !== "chromium") return;
  const port = 20_000 + webPort + 2_300;
  serverURL = `http://127.0.0.1:${port}`;
  dir = mkdtempSync(join(tmpdir(), "based-e2e-phone-voice-"));
  failFlag = join(dir, "fail");
  const bin = join(dir, "whisper-cli");
  writeFileSync(join(dir, "model"), "test");
  writeFileSync(bin, `#!/usr/bin/env node
const fs = require("node:fs");
const arg = flag => process.argv[process.argv.indexOf(flag) + 1];
const audio = fs.readFileSync(arg("-f"));
if (fs.existsSync(${JSON.stringify(failFlag)})) { process.stderr.write("error: model busy\\n"); process.exit(1); }
if (audio.readUInt32LE(24) !== 16000 || audio.length < 16000) process.exit(1);
fs.writeFileSync(arg("-of") + ".json", JSON.stringify({ transcription: [
  { text: " ${SAID}", offsets: { from: 0, to: 1200 } }
] }));`, { mode: 0o700 });
  server = spawn(process.execPath, ["--import", "tsx", "src/main.ts", "--db", join(dir, "based.sqlite"), "--port", String(port), "--host", "127.0.0.1"], {
    cwd: serverDir, detached: true, stdio: ["ignore", "ignore", "inherit"],
    env: { ...process.env, BASED_TOKEN: TOKEN, BASED_LOG_LEVEL: "warning", BASED_ALLOWED_ORIGINS: `http://localhost:${webPort}`, BASED_WHISPER_BIN: bin, BASED_WHISPER_MODEL: join(dir, "model"), BASED_VOICE_GRACE_MS: "1500" },
  });
  await expect.poll(async () => fetch(serverURL + "/health").then(r => r.ok, () => false), { timeout: 30_000 }).toBe(true);
});

test.afterAll(async () => {
  if (server?.pid && server.exitCode === null) await new Promise<void>(resolve => {
    server.once("exit", () => resolve());
    try { process.kill(-server.pid!, "SIGTERM"); } catch { server.kill(); }
    setTimeout(resolve, 5_000).unref();
  });
  if (dir) rmSync(dir, { recursive: true, force: true });
});

type Capture = { title: string; page: string; idea?: string };
const captures = (page: Page) => page.evaluate(() => {
  type Shell = { agents?: { notifications: { data: { kind: string; title: string; target?: { id: string }; captureFile?: { mime?: string }; captureIdea?: { status: string } } }[] } };
  const state = (globalThis as unknown as { __based?: { client: { getState(): Shell } } }).__based?.client.getState();
  // Direkt nach dem Neuladen ist der Stand noch nicht da: leer, der Aufrufer fragt erneut.
  return (state?.agents?.notifications ?? []).filter(n => n.data.kind === "capture" && n.data.captureFile?.mime?.startsWith("audio/"))
    .map(n => ({ title: n.data.title, page: n.data.target!.id, idea: n.data.captureIdea?.status }));
}) as Promise<Capture[]>;

/** Die Notiz, die es vor der Aufnahme noch nicht gab: alle Tests teilen sich einen Server und damit einen Workspace. */
async function added(page: Page, before: Capture[]) {
  const known = new Set(before.map(c => c.page));
  await expect.poll(async () => (await captures(page)).filter(c => !known.has(c.page)).length).toBe(1);
  return (await captures(page)).find(c => !known.has(c.page))!;
}

async function open(playwright: PlaywrightWorkerArgs["playwright"], baseURL: string) {
  const profile = mkdtempSync(join(tmpdir(), "based-e2e-phone-voice-profile-"));
  const context = await playwright.chromium.launchPersistentContext(profile, {
    baseURL, viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true, permissions: ["microphone"],
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
  });
  await fullShell(context);
  await context.addInitScript(([url, token]) => {
    if (!localStorage.getItem("based.sync")) localStorage.setItem("based.sync", JSON.stringify({ url, token }));
  }, [serverURL, TOKEN] as const);
  const page = context.pages()[0] ?? await context.newPage();
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  // Frühere Tests haben auf demselben Server Notizen hinterlassen: erst weiter, wenn deren Zahl nicht mehr wächst.
  let seen = -1;
  await expect.poll(async () => { const n = (await captures(page)).length; const same = n === seen; seen = n; return same; }, { intervals: [700] }).toBe(true);
  return { context, page, close: async () => { await context.close(); rmSync(profile, { recursive: true, force: true }); } };
}

/**
 * „Record“ auf Home, ein paar Sekunden sprechen lassen, „Stop“ in der Konsole. Seit 24.12.2026 öffnet
 * die Aufnahme keinen Dialog mehr: sie sichert sich nach dem Stopp selbst und meldet sich mit einem Hinweis.
 */
async function record(page: Page, during?: () => Promise<void>) {
  await page.getByTestId("phone-speak").tap();
  const bar = page.getByTestId("phone-recording");
  const stop = bar.getByRole("button", { name: "Stop", exact: true });
  await expect(stop).toBeEnabled();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await page.waitForTimeout(1800);
  await during?.();
  await stop.tap();
  await expect(page.getByTestId("phone-voice-saved")).toContainText("Voice note saved to Inbox");
  await expect(bar).toHaveCount(0);
  await expect(page.locator("dialog[open]")).toHaveCount(0);
}

async function plays(dialog: ReturnType<Page["getByTestId"]>) {
  await dialog.getByRole("button", { name: "Play", exact: true }).tap();
  await expect.poll(() => dialog.locator("audio").evaluate((a: HTMLAudioElement) => a.currentTime)).toBeGreaterThan(0);
  await dialog.getByRole("button", { name: "Pause", exact: true }).tap();
}

const offline = (context: BrowserContext, on: boolean) => context.setOffline(on);

test.describe("Sprachnotiz am Handy mit echtem Server", () => {
  test.beforeEach(({ browserName }) => {
    test.skip(browserName !== "chromium", "Das nachgestellte Mikrofon gibt es nur in Chromium; Playwrights WebKit für Linux hat keinen MediaRecorder.");
    if (existsSync(failFlag)) rmSync(failFlag);
  });

  test("Aufnahme bekommt ihren Text, heißt nach dem Gesagten und bleibt abspielbar", async ({ playwright, baseURL }) => {
    test.setTimeout(90_000);
    const { page, close } = await open(playwright, baseURL!);
    try {
      const before = await captures(page);
      await record(page);
      // Ohne weiteres Zutun: die Quittung im Eingang heißt nach dem Gesagten.
      await expect.poll(async () => (await added(page, before)).title, { timeout: 20_000 }).toBe("Abo-Kiste mit Gemüse der Woche anbieten");
      const note = await added(page, before);
      await page.goto("/#page-" + note.page);
      await expect(page.getByLabel("Page title")).toHaveValue("Abo-Kiste mit Gemüse der Woche anbieten");
      const block = page.getByTestId("meeting-block");
      await block.getByRole("tab", { name: /Transcript/ }).tap();
      await expect(block.getByTestId("meeting-transcript")).toContainText(SAID);
      // Eine Sprachnotiz hat eine Stimme: kein „Unknown“ vor dem Text.
      await expect(block.getByTestId("meeting-transcript")).not.toContainText("Unknown");
      await expect(block.getByRole("button", { name: "Play recording" })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      // Nach dem Neuladen steht alles noch da, und es gibt genau eine Notiz.
      await page.reload();
      await expect(page.getByLabel("Page title")).toHaveValue("Abo-Kiste mit Gemüse der Woche anbieten");
      expect((await added(page, before)).page).toBe(note.page);
    } finally { await close(); }
  });

  test("ohne Netz: gespeichert und abspielbar, vorgemerkt, der Text kommt nach", async ({ playwright, baseURL }) => {
    test.setTimeout(90_000);
    const { context, page, close } = await open(playwright, baseURL!);
    try {
      const before = await captures(page);
      await offline(context, true);
      await record(page);
      const note = await added(page, before);
      expect(note.title).toMatch(/^Voice note — /);
      await page.goto("/#page-" + note.page);
      const block = page.getByTestId("meeting-block");
      const pending = block.getByTestId("meeting-transcribe-pending");
      await expect(pending).toContainText("Recording saved · transcript comes later");
      // Am Handy bricht der Knopf um, statt abgeschnitten zu werden.
      const now = pending.getByRole("button", { name: "Transcribe now" });
      await expect(now).toBeInViewport({ ratio: 1 });
      expect(await now.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      await expect(block.getByRole("button", { name: "Play recording" })).toBeVisible();
      // Netz zurück: ohne weiteres Zutun wird nachgeholt.
      await offline(context, false);
      await expect(page.getByLabel("Page title")).toHaveValue("Abo-Kiste mit Gemüse der Woche anbieten", { timeout: 30_000 });
      await expect(pending).toHaveCount(0);
      await expect.poll(async () => (await added(page, before)).title).toBe("Abo-Kiste mit Gemüse der Woche anbieten");
    } finally { await close(); }
  });

  test("Spracherkennung scheitert: eine Meldung mit „Try again“, die Aufnahme bleibt", async ({ playwright, baseURL }) => {
    test.setTimeout(90_000);
    const { page, close } = await open(playwright, baseURL!);
    try {
      const before = await captures(page);
      writeFileSync(failFlag, "1");
      await record(page);
      const note = await added(page, before);
      await page.goto("/#page-" + note.page);
      const block = page.getByTestId("meeting-block");
      const alert = block.getByRole("alert");
      await expect(alert).toContainText("Transcription failed: ");
      expect((await alert.innerText()).match(/Transcription failed/g)).toHaveLength(1);
      await expect(block.getByRole("button", { name: "Play recording" })).toBeVisible();
      rmSync(failFlag);
      const again = block.getByRole("button", { name: "Try again" });
      const box = (await again.boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(32);
      await again.tap();
      await expect(page.getByLabel("Page title")).toHaveValue("Abo-Kiste mit Gemüse der Woche anbieten", { timeout: 20_000 });
      await expect(alert).toHaveCount(0);
      await expect(again).toHaveCount(0);
    } finally { await close(); }
  });

  // Abnahme Runde 2: Bis „Stop“ lag die Aufnahme nur im Arbeitsspeicher. Jetzt wird jede Sekunde auf dem Gerät
  // gesichert; nach einem Abriss (hier: Neuladen mitten in der Aufnahme) ist sie bis zur letzten Sekunde wieder da.
  test("App wird mitten in der Aufnahme beendet: die Aufnahme ist beim nächsten Start da", async ({ playwright, baseURL }) => {
    test.setTimeout(90_000);
    const { page, close } = await open(playwright, baseURL!);
    try {
      const before = await captures(page);
      await page.getByTestId("phone-speak").tap();
      await expect(page.getByTestId("phone-recording").getByRole("button", { name: "Stop", exact: true })).toBeEnabled();
      await page.waitForTimeout(3200);
      await page.reload();
      await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
      const dialog = page.getByTestId("phone-note");
      await expect(dialog.getByRole("alert")).toContainText("An unsent recording was recovered");
      // One recording, one offer: the desktop draft ("A recording was interrupted…") stays away on the phone.
      await page.waitForTimeout(1500);
      await expect(page.getByText("A recording was interrupted")).toHaveCount(0);
      await expect(page.locator("dialog[open]")).toHaveCount(1);
      expect(await captures(page)).toHaveLength(before.length);
      await dialog.getByRole("button", { name: "Retry", exact: true }).tap();
      await expect(dialog).toContainText("Saved on this device");
      await expect(dialog.getByTestId("phone-heard")).toHaveText("Abo-Kiste mit Gemüse der Woche anbieten", { timeout: 20_000 });
      await plays(dialog);
      await dialog.getByRole("button", { name: "Done", exact: true }).tap();
      const note = await added(page, before);
      // Nach dem Speichern ist der Zwischenstand weg: ein weiterer Start bietet nichts mehr an.
      await page.reload();
      await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
      await page.waitForTimeout(1500);
      await expect(page.getByTestId("phone-note")).toHaveCount(0);
      expect((await added(page, before)).page).toBe(note.page);
    } finally { await close(); }
  });

  // 24.12.2026: Der Browser gibt die Sperre der alten Seite manchmal erst nach dem Start der neuen frei. Dann fehlte die
  // Aufnahme bis zum übernächsten Start. Hier übernimmt ein zweiter Tab die Sperre und hält sie noch zwei Sekunden.
  test("die alte Seite hängt beim nächsten Start noch nach: die Aufnahme kommt trotzdem", async ({ playwright, baseURL }) => {
    test.setTimeout(90_000);
    const { context, page, close } = await open(playwright, baseURL!);
    try {
      const other = await context.newPage();
      await other.goto("/based-tab.svg");
      await page.bringToFront();
      await page.getByTestId("phone-speak").tap();
      await expect(page.getByTestId("phone-recording").getByRole("button", { name: "Stop", exact: true })).toBeEnabled();
      await page.waitForTimeout(2200);
      await other.evaluate(async () => {
        const name = (await navigator.locks.query()).held!.map(l => l.name!).find(n => n.startsWith("based-recording:"))!;
        void navigator.locks.request(name, () => new Promise(r => setTimeout(r, 2_000)));
      });
      await page.reload();
      await expect(page.getByTestId("phone-note").getByRole("alert")).toContainText("An unsent recording was recovered", { timeout: 15_000 });
      // One recording, one offer: the desktop draft ("A recording was interrupted…") stays away on the phone.
      await page.waitForTimeout(1500);
      await expect(page.locator("dialog[open]")).toHaveCount(1);
      await expect(page.getByText("A recording was interrupted")).toHaveCount(0);
    } finally { await close(); }
  });

  // Elija, 24.12.2026: „das recording blockt alles, das soll wenn als background activity sein die dann
  // transkribiert und in die inbox kommt“. Während der Aufnahme bleibt Based bedienbar, Verstecken beendet sie nicht.
  test("Aufnahme läuft nebenher: Ort wechseln, Notiz tippen, App verstecken; danach Text und Eingang von selbst", async ({ playwright, baseURL }) => {
    test.setTimeout(90_000);
    const { page, close } = await open(playwright, baseURL!);
    try {
      const before = await captures(page);
      const bar = page.getByTestId("phone-recording");
      await record(page, async () => {
        await page.getByTestId("phone-tasks").tap();
        await expect(page.locator(".tasks-screen")).toBeVisible();
        await expect(bar).toContainText("Recording");
        // Eine getippte Notiz nebenher: ihr Blatt öffnet und schließt, die Aufnahme läuft weiter.
        await page.getByTestId("phone-home").tap();
        await createNew(page, "Quick note");
        const sheet = page.getByTestId("phone-note");
        await sheet.getByRole("textbox").fill("Nebenbei getippt");
        await sheet.getByRole("button", { name: "Save", exact: true }).tap();
        await sheet.getByRole("button", { name: "Done", exact: true }).tap();
        await expect(bar).toContainText("Recording");
        // Versteckt (andere App, gesperrt): früher endete die Aufnahme hier.
        await page.evaluate(() => {
          Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
          document.dispatchEvent(new Event("visibilitychange"));
        });
        await page.waitForTimeout(1200);
        await page.evaluate(() => {
          Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
          document.dispatchEvent(new Event("visibilitychange"));
        });
        await expect(bar).toContainText("Recording");
        const time = await bar.locator(".based-recording-time").innerText();
        expect(Number(time.split(":")[1])).toBeGreaterThanOrEqual(3);
      });
      // Genau eine Sprachnotiz, und sie bekommt Text und Titel, ohne dass jemand etwas bestätigt.
      await expect.poll(async () => (await added(page, before)).title, { timeout: 20_000 }).toBe("Abo-Kiste mit Gemüse der Woche anbieten");
    } finally { await close(); }
  });

  // Abnahme Runde 2: Der Server dekodiert webm selbst (ffmpeg). Die App kann hier nicht transkribieren (ihr Weg zu
  // /local/transcribe ist gesperrt, wie bei einem Handy, das nach der Aufnahme zugeklappt wird); der Text kommt trotzdem.
  test("die App transkribiert nicht: der Server gibt der Notiz Text und Titel, sie liegt in „Voice notes“", async ({ playwright, baseURL }) => {
    test.setTimeout(90_000);
    const { context, page, close } = await open(playwright, baseURL!);
    try {
      const decoder = await fetch(serverURL + "/local/transcribe", { headers: { Authorization: "Bearer " + TOKEN } }).then(r => r.json()) as { decoder?: boolean };
      test.skip(!decoder.decoder, "ffmpeg fehlt auf diesem Rechner");
      await context.route("**/local/transcribe**", route => route.request().method() === "POST" ? route.abort() : route.continue());
      const before = await captures(page);
      await record(page);
      const note = await added(page, before);
      await expect.poll(async () => (await added(page, before)).title, { timeout: 30_000 }).toBe("Abo-Kiste mit Gemüse der Woche anbieten");
      await page.goto("/#page-" + note.page);
      await expect(page.getByLabel("Page title")).toHaveValue("Abo-Kiste mit Gemüse der Woche anbieten");
      const block = page.getByTestId("meeting-block");
      await block.getByRole("tab", { name: /Transcript/ }).tap();
      await expect(block.getByTestId("meeting-transcript")).toContainText(SAID);
      await expect(block.getByTestId("meeting-transcribe-pending")).toHaveCount(0);
      // Fester Ort: die Notiz ist eine Unterseite von „Voice notes“, nicht eine weitere Seite ganz oben.
      const parent = await page.evaluate((id) => {
        type State = { outline: { nodes: Record<string, { parent?: string }> }; titles: Map<string, string> };
        const state = (globalThis as unknown as { __based: { client: { getState(): State } } }).__based.client.getState();
        const owner = state.outline.nodes[id]?.parent;
        return owner ? state.titles.get(owner) : "";
      }, note.page);
      expect(parent).toBe("Voice notes");
    } finally { await close(); }
  });
});
