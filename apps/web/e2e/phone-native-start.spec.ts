// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der erste Start in der iPhone-App: Die Seite beschreibt Frage, Anmeldung, Tour und Wahl, SwiftUI zeichnet sie
// (apps/mobile/ios/App/Screens/StartScreen.swift). Gespielt wird die Hülle vom Mitschreiber in native-shell.ts.
import { expect, test, type Page } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NativeStart, NativeStartStep } from "../src/mobile/nativeStart.js";
import { act, bars, installShell, type Shell } from "./native-shell.js";

type Seen = Shell & { starts: (NativeStart | null)[] };

/** Eigenes Profil: Der erste Start kommt nur auf einem Gerät ohne Daten. `old`: eine Hülle, die den Teil nicht kennt. */
const start = test.extend<{ old: boolean; shell: boolean; page: Page }>({
  old: [false, { option: true }], shell: [true, { option: true }],
  page: async ({ playwright, browserName, baseURL, old, shell }, use) => {
    const dir = mkdtempSync(join(tmpdir(), "based-start-"));
    const context = await playwright[browserName].launchPersistentContext(dir, { baseURL: baseURL!, viewport: { width: 402, height: 874 }, hasTouch: true });
    const page = context.pages()[0] ?? await context.newPage();
    await page.addInitScript(() => { (globalThis as { __basedWelcome?: boolean }).__basedWelcome = true; });
    if (shell) {
      await installShell(page);
      await page.addInitScript((refuses) => {
        const seen = window as unknown as Seen, port = (seen.webkit as { messageHandlers: { basedBars: { postMessage(m: unknown): Promise<unknown> } } }).messageHandlers.basedBars, take = port.postMessage;
        seen.starts = [];
        port.postMessage = async (m) => {
          const message = m as { op: string; part?: string; model?: unknown };
          if (message.part === "start") {
            if (refuses) throw new Error("Unreadable part.");
            seen.starts.push(message.model as NativeStart | null);
          }
          return take(m);
        };
      }, old);
    }
    await use(page);
    await context.close();
    rmSync(dir, { recursive: true, force: true });
  },
});

const model = (page: Page) => page.evaluate(() => (window as unknown as Seen).starts.at(-1));
const at = async (page: Page) => (await model(page))?.at;
const step = async (page: Page): Promise<NativeStartStep> => { const m = await model(page); return m!.steps.find((s) => s.id === m!.at)!; };
const press = (page: Page, id: string) => act(page, "start", "press", id);
const ready = (page: Page) => expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30000 });
const toQuestion = async (page: Page) => { await page.goto("/"); await expect.poll(() => at(page)).toBe("question"); };
const toTour = async (page: Page) => { await toQuestion(page); await press(page, "begin"); await expect.poll(() => at(page), { timeout: 30000 }).toBe("welcome"); };

start("the first question, then the tour without a gap between them", async ({ page }) => {
  await toQuestion(page);
  expect(await step(page)).toMatchObject({ tone: "sun", figure: "run", whole: true, logo: true, title: "Where do you want to start?",
    buttons: [{ id: "begin", label: "Start on this device", primary: true }, { id: "join", label: "Open an existing workspace" }] });
  // Vom Web ist dahinter nichts zu sehen.
  await expect(page.getByTestId("workspace-start")).toBeHidden();
  await press(page, "begin");
  await expect.poll(async () => (await step(page)).busy ?? (await at(page))).not.toBe("question");
  await ready(page);
  await expect.poll(() => at(page), { timeout: 30000 }).toBe("welcome");
  const starts = await page.evaluate(() => (window as unknown as Seen).starts);
  expect(starts).not.toContain(null);
  expect(starts.some((s) => s?.at === "question" && s.steps[0]!.busy)).toBe(true);
  expect(await bars(page)).toMatchObject({ plain: true, covered: false });
  await expect(page.getByTestId("welcome")).toBeHidden();
});

start("the tour goes by buttons and by finger, and remembers its step", async ({ page }) => {
  await toTour(page);
  const all = (await model(page))!.steps;
  expect(all.map((s) => [s.id, s.tone, s.figure])).toEqual([["welcome", "sun", "crew"], ["data", "mint", "safe"], ["beta", "peach", "build"], ["start", "lilac", "move"]]);
  expect(all.map((s) => s.place)).toEqual([[1, 4], [2, 4], [3, 4], [4, 4]]);
  expect(all.map((s) => [s.back, s.next])).toEqual([[undefined, "data"], ["welcome", "beta"], ["data", "start"], ["beta", undefined]]);
  expect(all[0]!.buttons.map((b) => b.id)).toEqual(["next", "skip"]);
  expect(all[1]).toMatchObject({ title: "Your data stays on this device", fix: { before: "Your data stays on", wrong: "our server", pen: "this-device" }, pen: { name: "no-small-print", label: "no small print" } });
  expect(all[1]!.points!.map((p) => p.clause)).toEqual(["§ 1", "§ 2"]);
  await press(page, "next");
  await expect.poll(() => at(page)).toBe("data");
  await act(page, "start", "go", "beta");
  await expect.poll(() => at(page)).toBe("beta");
  await press(page, "back");
  await expect.poll(() => at(page)).toBe("data");
  await page.reload();
  await expect.poll(() => at(page), { timeout: 30000 }).toBe("data");
  await press(page, "skip");
  await expect.poll(() => at(page)).toBe("start");
});

start("a template stands on its own table and opens", async ({ page }) => {
  await toTour(page);
  await press(page, "skip");
  await expect.poll(() => at(page)).toBe("start");
  const choice = await step(page);
  expect(choice.desks!.choices.map((d) => [d.id, d.tone, d.figure])).toEqual([["tasks", "sun", "tasks"], ["notes", "peach", "wait"], ["journal", "sky", "calendar"], ["wiki", "mint", "notes"]]);
  expect(choice.ways!.map((w) => w.id)).toEqual(["notion", "empty"]);
  await press(page, "tasks");
  await expect.poll(() => model(page), { timeout: 15000 }).toBeNull();
  await expect(page.locator("html")).not.toHaveAttribute("data-native-start", "");
  await expect(page.getByTestId("welcome")).toHaveCount(0);
  // Die Leisten kommen ein Bild nach dem Schirm (nativeBars.ts), deshalb wird darauf gewartet.
  await expect.poll(async () => (await bars(page))!.plain).toBeUndefined();
  // Zweimal gewählt hieße zwei Mal angelegt.
  expect((await page.evaluate(() => (window as unknown as Seen).starts)).some((s) => s?.at === "start" && s.steps.at(-1)!.busy)).toBe(true);
});

start("opened again later, the tour ends with Done and leaves the workspace as it was", async ({ page }) => {
  await toTour(page);
  await press(page, "skip");
  await expect.poll(() => at(page)).toBe("start");
  await press(page, "empty");
  await expect.poll(() => model(page), { timeout: 15000 }).toBeNull();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("based:command", { detail: "welcomeTour" })));
  await expect.poll(() => at(page)).toBe("welcome");
  await act(page, "start", "go", "data");
  await expect.poll(() => at(page)).toBe("data");
  await press(page, "next");
  await expect.poll(async () => (await step(page)).buttons.map((b) => b.label)).toEqual(["Done", "Back"]);
  await press(page, "next");
  await expect.poll(() => model(page)).toBeNull();
  await expect.poll(async () => (await bars(page))!.plain).toBeUndefined();
});

start("open a workspace: what is typed arrives, a wrong token is said, back leads to the question", async ({ page }) => {
  await page.route("https://sync.example/**", (route) => route.fulfill({ status: route.request().method() === "OPTIONS" ? 204 : 401, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Authorization", "Access-Control-Allow-Methods": "GET, OPTIONS" } }));
  await toQuestion(page);
  await press(page, "join");
  await expect.poll(() => at(page)).toBe("join");
  expect(await step(page)).toMatchObject({ tone: "sun", figure: "plug", title: "Open your workspace", back: "question", link: true, buttons: [{ id: "send", label: "Connect", primary: true, disabled: true }] });
  expect((await step(page)).fields!.map((f) => [f.id, f.keys])).toEqual([["url", "url"], ["token", "code"]]);
  await act(page, "start", "set", "url", "https://sync.example");
  await act(page, "start", "set", "token", "bdo_test");
  await expect.poll(async () => (await step(page)).fields!.map((f) => f.value)).toEqual(["https://sync.example", "bdo_test"]);
  // Der kurze Code zum Abtippen steht offen da, ein Token nicht.
  expect((await step(page)).fields![1]!.keys).toBe("secret");
  expect((await step(page)).buttons[0]!.disabled).toBeUndefined();
  await act(page, "start", "submit");
  await expect.poll(async () => (await step(page)).error).toContain("Access denied");
  expect((await step(page)).busy).toBeUndefined();
  // Mit Konto: andere Felder, und iOS darf sie füllen.
  await press(page, "account");
  await expect.poll(async () => (await step(page)).fields!.map((f) => [f.id, f.fill])).toEqual([["url", undefined], ["email", "username"], ["password-account", "password"]]);
  expect((await step(page)).tools!.map((t) => t.id)).toEqual(["recover", "invite", "token"]);
  await act(page, "start", "go", "question");
  await expect.poll(() => at(page)).toBe("question");
  await press(page, "join");
  await expect.poll(async () => (await step(page)).fields?.map((f) => f.value)).toEqual(["", ""]);
});

start("the server requires a second step: key and code, then the recovery codes, then signed in", async ({ page }) => {
  const asked: string[] = [];
  await page.route("https://sync.example/**", async (route) => {
    const request = route.request(), path = new URL(request.url()).pathname;
    const answer = (status: number, json?: unknown) => route.fulfill({ status, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" }, ...(json ? { json } : {}) });
    if (request.method() === "OPTIONS") return answer(204);
    if (path === "/account/v1/status") return answer(200, { configured: true });
    if (path === "/two-factor/v1/enroll") return (request.postDataJSON() as { code: string }).code === "123456" ? answer(200, { recoveryCodes: ["aaaa-1", "bbbb-2"], pass: "bdf_pass" }) : answer(400, { error: "This code is wrong." });
    if (path === "/account/v1/login") {
      const proof = (request.postDataJSON() as { secondFactor?: string }).secondFactor;
      asked.push(proof ?? "");
      return proof ? answer(401, { error: "Stop here" }) : answer(403, { error: "Required", setUpTwoFactor: { ticket: "t", secret: "ABCDEFGH", uri: "otpauth://totp/x?secret=ABCDEFGH" } });
    }
    return answer(404);
  });
  await toQuestion(page);
  await press(page, "join");
  await act(page, "start", "set", "url", "https://sync.example");
  await expect.poll(async () => (await step(page)).fields!.map((f) => f.id)).toContain("email");
  await act(page, "start", "set", "email", "mia@example.org");
  await act(page, "start", "set", "password-account", "mias long password");
  await act(page, "start", "submit");
  await expect.poll(() => at(page)).toBe("secure");
  expect(await step(page)).toMatchObject({ title: "Set up two-step sign-in", status: "ABCD EFGH", tools: [{ id: "copy", label: "Copy key" }], buttons: [{ id: "secure", disabled: true }, { id: "unsecure" }] });
  // Gezeichnet wird nur in der Hülle, kein Fenster des Webs darüber.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await act(page, "start", "set", "setup", "000000");
  await act(page, "start", "submit");
  await expect.poll(async () => (await step(page)).error).toBe("This code is wrong.");
  await act(page, "start", "set", "setup", "123456");
  await press(page, "secure");
  await expect.poll(async () => (await step(page)).status).toBe("aaaa-1\nbbbb-2");
  await press(page, "saved");
  await expect.poll(async () => (await step(page)).error).toBe("Stop here");
  expect(asked).toEqual(["", "bdf_pass"]);
});

start("a pairing link fills the address, anything else is refused", async ({ page }) => {
  await toQuestion(page);
  await press(page, "join");
  await expect.poll(() => at(page)).toBe("join");
  const scan = (text: string) => page.evaluate((t) => (window as unknown as Shell).basedScreens!.act("start", "scan", t), text);
  expect(await scan("https://example.com")).toBe(false);
  expect((await step(page)).error).toBeUndefined();
  await act(page, "start", "link", "hello");
  await expect.poll(async () => (await step(page)).error).toContain("pairing link");
  // Astra, 26.12.2026: Beim Tippen leerte sich das Feld nach „based://“. Gelesen wird ein getippter Link erst mit dem Knopf.
  const link = "based://pair?url=https%3A%2F%2Fsync.example&token=bdp_once";
  // Alle in einem Zug, so schnell wie es geht: Ein Buchstabe darf nicht am Stand vor dem letzten gemessen werden.
  await page.evaluate((link) => { for (let i = 1; i <= link.length; i++) void (window as unknown as Shell).basedScreens!.act("start", "set", "url", link.slice(0, i)); }, link);
  await expect.poll(async () => (await step(page)).fields![0]!.value).toBe(link);
  expect((await step(page)).error).toBeUndefined();
  await act(page, "start", "submit");
  await expect.poll(async () => (await step(page)).fields!.map((f) => [f.id, f.value])).toEqual([["url", "https://sync.example"]]);
  await act(page, "start", "set", "url", "");
  expect(await scan("based://pair?url=https%3A%2F%2Fsync.example&token=bdp_once")).toBe(true);
  await expect.poll(async () => (await step(page)).fields!.map((f) => [f.id, f.value])).toEqual([["url", "https://sync.example"]]);
  const now = await step(page);
  expect(now).toMatchObject({ buttons: [{ id: "send", label: "Connect", primary: true }] });
  expect(now.error).toBeUndefined();
  // Der Schlüssel selbst bleibt im Web.
  expect(JSON.stringify(await model(page))).not.toContain("bdp_once");
});

start.describe("a shell that does not know the part", () => {
  start.use({ old: true });
  start("draws nothing, and the start of the workspace stays as it was", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("workspace-start")).toBeVisible();
    await expect(page.locator("html")).not.toHaveAttribute("data-native-start", "");
    await page.getByRole("button", { name: "Start on this device" }).click();
    await ready(page);
    await expect(page.getByTestId("tour-step")).toBeVisible();
    await page.getByTestId("welcome").getByRole("button", { name: "Skip" }).click();
    await expect(page.getByTestId("tour-step")).toHaveAttribute("data-step", "start");
  });
});

start.describe("in the browser of a phone", () => {
  start.use({ shell: false });
  start("the start is drawn by the workspace", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("workspace-start")).toBeVisible();
    await page.getByRole("button", { name: "Open an existing workspace" }).click();
    // Am Handy öffnet sich die Tastatur nicht von selbst: Der Knopf zum Scannen steht darüber.
    await expect(page.getByLabel("Server address or pairing link")).toBeVisible();
    await page.getByRole("button", { name: "Back" }).click();
    await page.getByRole("button", { name: "Start on this device" }).click();
    await ready(page);
    await expect(page.getByTestId("tour-step")).toBeVisible();
  });
});
