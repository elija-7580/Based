// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { areaMain } from "./area-more.js";
import { expect, test, type Page } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Bereich „Calls“ (Elija 11.12.2026): Liste der Aufnahmen nach Datum mit Suche in Titeln und Transkripten, Seite einer
// Aufnahme mit Zusammenfassung und Transkript, Umbenennen, Löschen mit Undo – mit Testdaten (calls → seed), ohne Netz.
// Fotos (BASED_SCREENSHOTS=1): test-results/screens/web-calls-<zustand>-<theme>-<breite>.png.

const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }];

const calls = <T,>(page: Page, q: Record<string, unknown>) =>
  page.evaluate((query) => (globalThis as unknown as { __based: { client: { calls(q: unknown): Promise<unknown> } } }).__based.client.calls(query), q) as Promise<T>;
const command = (page: Page, c: Record<string, unknown>) =>
  page.evaluate((cmd) => (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<unknown> } } }).__based.client.command(cmd), c);

async function open(page: Page, hash = "calls") {
  await page.goto("/#" + hash);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}

async function shots(page: Page, name: string, theme: string, browserName: string) {
  if (process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium") return;
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await page.waitForTimeout(300);
    await page.mouse.move(0, 0);
    await page.screenshot({ path: `test-results/screens/web-calls-${name}-${theme}-${size.width}.png` });
  }
  await page.setViewportSize(SIZES[0]!);
}

/** Nichts läuft waagrecht über, in keiner der drei Größen; Zeilen bleiben in ihrer Liste. */
async function fits(page: Page, screen: "calls-screen" | "call-screen") {
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await page.waitForTimeout(150);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    const bad = await page.getByTestId(screen).locator(".group .row, .call-line, .call-player, .call-head").evaluateAll((rows) => rows.filter((r) => {
      const box = r.getBoundingClientRect(), list = r.parentElement!.getBoundingClientRect();
      return box.right > list.right + 1 || [...r.children].some((c) => c.getBoundingClientRect().right > box.right + 1);
    }).length);
    expect(bad).toBe(0);
  }
  await page.setViewportSize(SIZES[0]!);
}

for (const theme of ["light", "dark"] as const) {
  test(`Calls: leer, Liste, Suche, Tastatur (${theme})`, async ({ page, browserName }) => {
    test.setTimeout(90_000);
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize(SIZES[0]!);
    await open(page);
    const screen = page.getByTestId("calls-screen");

    // leer: Titel und der nächste Schritt, ohne Suchfeld; die Leiste führt hierher
    await expect(screen.getByTestId("calls-empty")).toContainText("No meetings yet");
    await expect(screen.getByRole("searchbox")).toHaveCount(0);
    // Meetings gehören zum Kalender: dort ist die Leiste markiert.
    await expect(page.getByTestId("rail").getByRole("button", { name: "Calendar", exact: true })).toHaveAttribute("aria-current", "page");
    await shots(page, "empty", theme, browserName);

    // „New meeting“: vier Wege
    await areaMain(page, "New meeting").click();
    for (const name of ["Record a meeting", "Record a voice note", "Import a recording"]) await expect(page.getByRole("menuitem", { name })).toBeVisible();
    await page.keyboard.press("Escape");

    // zwölf Aufnahmen über mehrere Tage, eine mit sehr langem Titel
    await calls(page, { op: "seed", count: 12, longTitle: true });
    await expect(page.getByTestId("calls-count")).toHaveText("9 meetings");
    await expect(screen.getByTestId("calls-row")).toHaveCount(9);
    await expect(screen.getByRole("region", { name: "Today" }).getByTestId("calls-row")).not.toHaveCount(0);
    const first = screen.getByTestId("calls-row").first();
    await expect(first).toContainText("Weekly sync with Northwind");
    await expect(first).toContainText("The export ships next week");
    // Eine Angabe neben dem Titel; die Sprecher nennt erst die Seite der Aufnahme.
    await expect(first).not.toContainText("2 speakers");
    await expect(first).toContainText("10m");
    await expect(screen.getByTestId("calls-row").nth(2)).toContainText("Processing");
    await fits(page, "calls-screen");
    await shots(page, "list", theme, browserName);

    // Filter nach Art
    await page.getByTestId("calls-view-voice").click();
    await expect(screen.getByTestId("calls-row")).toHaveCount(3);
    await expect(screen.getByTestId("calls-row").first()).toContainText("Voice note");
    await page.getByTestId("calls-view-meetings").click();

    // ⌘F ins Suchfeld; Suche im Transkript zeigt Sprecher, Zeit und Ausschnitt
    await page.keyboard.press("ControlOrMeta+f");
    await expect(screen.getByRole("searchbox", { name: "Search meetings" })).toBeFocused();
    await page.keyboard.type("warehouse");
    await expect(screen.getByTestId("calls-hit").first()).toContainText("Dana Okafor · 0:14");
    await expect(screen.getByTestId("calls-hit").first()).toContainText("warehouse");
    await expect(screen.getByTestId("calls-row")).toHaveCount(4);
    await shots(page, "search", theme, browserName);

    // Suche im Titel
    await screen.getByRole("searchbox", { name: "Search meetings" }).fill("interview");
    await expect(screen.getByTestId("calls-row").first()).toContainText("Interview debrief");
    await expect(screen.getByTestId("calls-row")).toHaveCount(1);

    // nichts gefunden: Satz und Ausweg
    await screen.getByRole("searchbox", { name: "Search meetings" }).fill("zzzz nothing");
    await expect(screen.getByTestId("calls-none")).toContainText("No meetings match");
    if (theme === "light") await shots(page, "search-empty", theme, browserName);
    await screen.getByTestId("calls-none").getByRole("button", { name: "Clear search" }).click();
    await expect(screen.getByTestId("calls-row")).toHaveCount(9);

    // Tastatur: Pfeil aus dem Suchfeld in die Liste, j/k wandern, Enter öffnet; Treffer springt an die Stelle
    await screen.getByRole("searchbox", { name: "Search meetings" }).fill("warehouse");
    await expect(screen.getByTestId("calls-row")).toHaveCount(4);
    await page.keyboard.press("ArrowDown");
    await expect(screen.getByTestId("calls-row").first()).toBeFocused();
    await page.keyboard.press("j");
    await expect(screen.getByTestId("calls-row").nth(1)).toBeFocused();
    await page.keyboard.press("k");
    await expect(screen.getByTestId("calls-row").first()).toBeFocused();
    expect(await page.evaluate(() => document.querySelectorAll(":focus-visible").length)).toBe(1);
    await page.keyboard.press("Enter");
    const call = page.getByTestId("call-screen");
    await expect(call.getByTestId("call-title")).toHaveText("Weekly sync with Northwind");
    await expect(call.locator(".call-line[data-active]")).toContainText("warehouse");
    // eigene Spalte des Bereichs neben der Leiste: auf der Seite einer Aufnahme markiert sie die offene; die Leiste bleibt, wie sie ist
    const area = page.getByTestId("area-sidebar");
    await expect(area).toHaveAttribute("aria-label", "Meetings");
    await expect(area.getByRole("button", { name: "Weekly sync with Northwind" }).first()).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("tree", { name: "Pages" })).toBeVisible();
    // Tastatur: Esc führt zurück zur Liste, ⌘F ins Suchfeld, Esc wieder heraus
    await page.keyboard.press("Escape");
    await expect(screen).toBeVisible();
    await page.keyboard.press("ControlOrMeta+f");
    await expect(screen.getByRole("searchbox", { name: "Search meetings" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(screen.getByRole("searchbox", { name: "Search meetings" })).not.toBeFocused();
  });

  test(`Calls: Seite einer Aufnahme – Zusammenfassung, Transkript, umbenennen, löschen mit Undo (${theme})`, async ({ page, browserName }) => {
    test.setTimeout(90_000);
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize(SIZES[0]!);
    await open(page);
    const ids = await calls<string[]>(page, { op: "seed", count: 12, longTitle: true });
    await page.getByTestId("calls-screen").getByTestId("calls-row").first().click();
    const call = page.getByTestId("call-screen");

    // Kopf, Zusammenfassung mit Zitat, Details
    await expect(call.getByTestId("call-title")).toHaveText("Weekly sync with Northwind");
    await expect(call.getByTestId("call-meta")).toContainText("Me, Dana Okafor");
    await expect(call.getByTestId("call-meta")).toContainText(" – ");
    await expect(call.getByTestId("call-summary")).toContainText("Annual billing with a pilot discount");
    await expect(call.getByTestId("call-details")).toContainText("10m");
    // Beginn und Ende stehen schon im Kopf.
    await expect(call.getByTestId("call-details")).not.toContainText("Ended");
    await expect(call.getByTestId("call-details")).toContainText("dana@northwind.example");
    await expect(call.getByTestId("call-no-recording")).toBeVisible();
    await fits(page, "call-screen");
    await shots(page, "call", theme, browserName);

    // schmal: Umschalter Summary / Transcript; breit (1728): Transkript daneben
    await call.getByRole("radio", { name: "Transcript" }).click();
    const lines = call.locator(".call-line");
    await expect(lines).toHaveCount(6);
    await expect(lines.nth(1)).toContainText("Dana Okafor");
    await lines.nth(1).getByRole("button", { name: "Go to 0:14" }).click();
    await expect(lines.nth(1)).toHaveAttribute("data-active", "");
    // das Zitat in der Zusammenfassung springt ebenfalls
    await call.getByRole("radio", { name: "Summary" }).click();
    await call.getByTestId("call-summary").getByRole("link", { name: "[0:42]" }).click();
    await call.getByRole("radio", { name: "Transcript" }).click();
    await expect(lines.nth(3)).toHaveAttribute("data-active", "");
    if (theme === "light") await shots(page, "call-transcript", theme, browserName);
    await page.setViewportSize(SIZES[2]!);
    await expect(call.getByRole("radio", { name: "Transcript" })).toHaveCount(0);
    await expect(call.getByTestId("call-summary")).toBeVisible();
    await expect(call.getByTestId("call-transcript")).toBeVisible();
    await page.setViewportSize(SIZES[0]!);

    // Export als Markdown: eine Datei mit Zusammenfassung und Transkript.
    await call.getByRole("button", { name: /^More/ }).click();
    const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: "Export as Markdown" }).click()]);
    expect(file.suggestedFilename()).toMatch(/\.md$/);
    const md = await (await import("node:fs/promises")).readFile(await file.path(), "utf8");
    expect(md).toContain("## Transcript");
    expect(md).toMatch(/\[\d+:\d\d\] \*\*.+:\*\*/);

    // umbenennen
    await call.getByRole("button", { name: /^More/ }).click();
    await page.getByRole("menuitem", { name: "Rename" }).click();
    await page.getByTestId("call-rename").getByRole("textbox").fill("Northwind pilot plan");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("call-rename")).toHaveCount(0);
    await expect(call.getByTestId("call-title")).toHaveText("Northwind pilot plan");

    // sehr langer Titel bricht um und läuft nicht über
    await open(page, "call-" + ids[1]);
    await expect(call.getByTestId("call-title")).toContainText("Kickoff for the migration");
    await fits(page, "call-screen");
    if (theme === "light") await shots(page, "call-long-title", theme, browserName);

    // Transkript ohne Zusammenfassung, kein Modell: Hinweis mit nächstem Schritt
    await open(page, "call-" + ids[4]);
    await expect(call.getByTestId("call-no-engine")).toContainText("Set up a model");
    if (theme === "light") await shots(page, "call-no-engine", theme, browserName);
    // mit Modell (nach Skript): Knopf, dann steht die Zusammenfassung da
    await page.evaluate(() => (globalThis as unknown as { __basedMeeting: { useSummaryScript(s: unknown): void } }).__basedMeeting.useSummaryScript([{ text: "Northwind starts the pilot in January.\n\n- Send the offer by Friday [0:14]" }]));
    await call.getByRole("button", { name: "Generate summary" }).click();
    await expect(call.getByTestId("call-summary")).toContainText("Northwind starts the pilot in January.");
    await expect(call.getByTestId("call-summary")).toContainText("Send the offer by Friday");

    // ohne Aufnahme: nächster Schritt
    await open(page, "call-" + ids[6]);
    await expect(call.getByTestId("call-no-transcript")).toBeVisible();

    // löschen: zurück in die Liste, eine weniger; Undo holt sie zurück
    await call.getByRole("button", { name: /^More/ }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
    const screen = page.getByTestId("calls-screen");
    await expect(page.getByTestId("calls-count")).toHaveText("8 meetings");
    await command(page, { op: "undo" });
    await expect(page.getByTestId("calls-count")).toHaveText("9 meetings");

    // gelöschte oder unbekannte Aufnahme: Satz und Rückweg
    await open(page, "call-NOPE");
    await expect(call.getByTestId("call-missing")).toContainText("no longer exists");
    await call.getByRole("button", { name: "Back to Meetings" }).click();
    await expect(screen).toBeVisible();
  });
}

test("Calls: 1.000 Aufnahmen – Liste steht, Suche antwortet", async ({ page, browserName }) => {
  test.setTimeout(180_000);
  await page.setViewportSize(SIZES[0]!);
  await open(page);
  await calls(page, { op: "seed", count: 1000 });
  const screen = page.getByTestId("calls-screen");
  await expect(page.getByTestId("calls-count")).toHaveText("750 meetings", { timeout: 60_000 });
  await expect(screen.getByRole("region", { name: "Older" })).toBeAttached();
  await fits(page, "calls-screen");
  await shots(page, "many", "light", browserName);
  const t = Date.now();
  await screen.getByRole("searchbox", { name: "Search meetings" }).fill("roadmap planning 100");
  await expect(screen.getByTestId("calls-row")).toHaveCount(1);
  expect(Date.now() - t).toBeLessThan(3000);
  // neu laden: die Liste steht wieder (WebKit hat im flüchtigen Testprofil kein OPFS, dort wären die Daten weg)
  if (browserName === "webkit") return;
  await page.reload();
  await expect(page.getByTestId("calls-count")).toHaveText("750 meetings", { timeout: 60_000 });
});

// Aufnahme mit dem Fake-Mikrofon von Chromium (wie e2e/meeting.spec.ts): eigener Kontext mit den Schaltern dafür.
const recording = test.extend<{ page: Page }>({
  page: async ({ playwright, browserName, baseURL }, use) => {
    const dir = mkdtempSync(join(tmpdir(), "based-calls-"));
    const ctx = await playwright[browserName].launchPersistentContext(dir, {
      baseURL: baseURL!, viewport: SIZES[0]!,
      ...(browserName === "chromium" ? { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"], permissions: ["microphone"] } : {}),
    });
    // Unter macOS kann Chromium trotz Fake-Gerät auf das Systemmikrofon warten.
    // Ein Web-Audio-Stream liefert Ton für den echten MediaRecorder und die Wiedergabe.
    if (browserName === "chromium" && process.platform === "darwin") {
      await ctx.addInitScript(() => {
        navigator.mediaDevices.getUserMedia = async () => {
          const audio = new AudioContext();
          const source = audio.createOscillator();
          const destination = audio.createMediaStreamDestination();
          source.connect(destination);
          source.start();
          await audio.resume();
          return destination.stream;
        };
      });
    }
    await use(ctx.pages()[0] ?? (await ctx.newPage()));
    await ctx.close();
    rmSync(dir, { recursive: true, force: true });
  },
});

recording("Calls: Meeting aufnehmen → Stop → abspielen, Tempo, Zusammenfassung mit Titel nach dem Inhalt", async ({ page, browserName }) => {
  recording.skip(browserName !== "chromium", "Playwright-WebKit hat kein Fake-Mikrofon (getUserMedia schlägt fehl); Aufnahme nur in Chromium geprüft.");
  recording.setTimeout(90_000);
  await open(page);
  await page.evaluate(() => {
    const m = (globalThis as unknown as { __basedMeeting: { useTranscriber(l: unknown): void; useSummaryScript(s: unknown): void } }).__basedMeeting;
    m.useTranscriber([{ start: 0.2, end: 1.4, text: "Welcome everyone.", speaker: "me" }, { start: 1.5, end: 3, text: "The release ships on Friday.", speaker: "others" }]);
    m.useSummaryScript([{ text: "The release ships on Friday [0:01].\n\n- Prepare the release notes" }]);
  });
  const screen = page.getByTestId("calls-screen");
  await areaMain(page, "New meeting").click();
  await page.getByRole("menuitem", { name: "Record a meeting" }).click();
  const call = page.getByTestId("call-screen");
  await expect(call.getByTestId("call-recording")).toContainText("Recording");
  await expect(call.getByTestId("call-title")).toContainText("Meeting notes — ");
  await expect(call.getByTestId("call-recording")).not.toContainText("0:00", { timeout: 5000 });
  await shots(page, "call-recording", "light", browserName);
  await page.waitForTimeout(2500);
  await call.getByRole("button", { name: "Stop" }).click();

  // nach dem Stop: Player, Transkript; ein Klick auf die Zeit spielt von dort
  const player = call.getByTestId("call-player");
  await expect(player).toBeVisible({ timeout: 15_000 });
  await call.getByRole("radio", { name: "Transcript" }).click();
  await expect(call.locator(".call-line")).toHaveCount(2);
  await call.locator(".call-line").nth(1).getByRole("button", { name: /Play from/ }).click();
  await expect(player.getByRole("button", { name: "Pause" })).toBeVisible();
  await expect(call.locator(".call-line").nth(1)).toHaveAttribute("data-active", "");
  await player.getByRole("button", { name: "Pause" }).click();
  await expect(player.getByRole("button", { name: "Play" })).toBeVisible();
  await player.getByRole("button", { name: /Speed/ }).click();
  await page.getByRole("menuitemradio", { name: "1.5×" }).or(page.getByRole("menuitem", { name: "1.5×" })).click();
  await expect(player.getByRole("button", { name: /1\.5×/ })).toBeVisible();
  await player.getByRole("slider", { name: "Position" }).focus();
  await page.keyboard.press("Home");
  await expect(player).toContainText("0:00 /");
  await fits(page, "call-screen");
  await shots(page, "call-player", "light", browserName);

  // Zusammenfassung schreiben; der Standardtitel wird durch einen nach dem Inhalt ersetzt
  await page.waitForFunction(() => "__basedChat" in globalThis);
  const scripted = await page.evaluate(() => {
    const c = (globalThis as unknown as { __basedChat?: { useScript(s: unknown): void } }).__basedChat;
    c?.useScript([{ text: "\"Friday release and release notes.\"" }]);
    return c !== undefined;
  });
  await call.getByRole("radio", { name: "Summary" }).click();
  await call.getByRole("button", { name: "Generate summary" }).click();
  await expect(call.getByTestId("call-summary")).toContainText("The release ships on Friday");
  expect(scripted).toBe(true);
  await expect(call.getByTestId("call-title")).toHaveText("Friday release and release notes");

  // in der Liste steht sie oben, mit Dauer (zurück über den Seitenkopf: Calendar / Calls / Recording)
  await page.getByTestId("area-topbar").getByRole("link", { name: "Meetings" }).click();
  await expect(page.getByTestId("calls-count")).toHaveText("1 meeting");
  await expect(screen.getByTestId("calls-row").first()).toContainText("The release ships on Friday");
});

for (const theme of ["light", "dark"] as const) {
  test(`Calls: was nicht lädt oder woanders läuft, sagt es (${theme})`, async ({ page, browserName }) => {
    test.setTimeout(90_000);
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize(SIZES[0]!);
    await open(page);
    await calls(page, { op: "seed", count: 12, longTitle: true });
    const screen = page.getByTestId("calls-screen"), call = page.getByTestId("call-screen");
    await expect(screen.getByTestId("calls-row")).toHaveCount(9);
    await page.evaluate(() => {
      const w = window as unknown as { refuse: Set<string>; __based: { client: { calls(q: { op: string }): Promise<unknown> } } };
      const { client } = w.__based, real = client.calls.bind(client);
      w.refuse = new Set(["search"]);
      client.calls = (q) => (w.refuse.has(q.op) ? Promise.reject(new Error("offline")) : real(q));
    });
    const refuse = (...ops: string[]) => page.evaluate((ops) => { (window as unknown as { refuse: Set<string> }).refuse = new Set(ops); }, ops);

    await screen.getByRole("searchbox", { name: "Search meetings" }).fill("warehouse");
    await expect(screen.getByTestId("calls-failed")).toContainText("Couldn’t search your meetings.");
    await expect(screen.getByTestId("calls-none")).toHaveCount(0);
    await fits(page, "calls-screen");
    await shots(page, "search-failed", theme, browserName);
    await refuse("get");
    await screen.getByTestId("calls-failed").getByRole("button", { name: "Retry" }).click();
    await expect(screen.getByTestId("calls-row")).toHaveCount(4);

    await screen.getByTestId("calls-row").first().click();
    await expect(call.getByTestId("call-failed")).toContainText("Couldn’t load this recording.");
    await expect(call.getByTestId("call-missing")).toHaveCount(0);
    await shots(page, "call-failed", theme, browserName);
    await refuse();
    await call.getByTestId("call-failed").getByRole("button", { name: "Retry" }).click();
    await expect(call.getByTestId("call-title")).toHaveText("Weekly sync with Northwind");
  });
}
