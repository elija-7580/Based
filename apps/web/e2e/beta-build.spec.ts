import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { overflows, overlaps } from "./layout-checks.js";
import { routeReports, startReportServer } from "./report-server.js";
import { expectEditable, focusEditorEnd } from "./editor-helpers.js";
import { fullShell } from "./full-shell.js";

// BSD-305 Teil 5 (Beta-Umfang): Durchgang im echten Beta-Build. Läuft nur, wenn der Build mit BASED_CHANNEL=beta
// entsteht – Playwright baut den Server mit der Umgebung des Aufrufs:
//   BASED_CHANNEL=beta BASED_E2E_PORT=4179 CI=1 pnpm --filter @based/web exec playwright test e2e/beta-build.spec.ts
// (eigener Port, damit kein Dev-Server wiederverwendet wird). Sonst übersprungen (run-ts, CI). Prüft, was Tester auf
// beta sehen: erster Start (Willkommen mit Vorlagen, ohne AI), Home = Willkommensseite (BSD-461), Seitenkopf ohne Share
// (BSD-460), Einstellungen ohne „Not yet“- und AI-Seiten, Appearance ohne Agenten-Begriffe (BSD-459), drei Gruppen und Suche, Slash-Menü
// mit Meeting notes (Elija 17.11.), ohne Ask AI; Meeting-Block ohne Reiter „Summary“; jeweils ohne Überlauf und sich überdeckenden Text, Fotos 1280 × 820 hell/dunkel.

const BETA = process.env.BASED_CHANNEL === "beta";
const SHOTS = "test-results/screens/";

/** Die Undo-Meldung von „Prepare it“ (home/prepareTask.ts): steht nur im Agenten-Teil der Checkliste. */
const PREPARE = "Preparing the task";

test.skip(!BETA, "nur mit BASED_CHANNEL=beta (Beta-Build)");

async function fresh(playwright: Parameters<Parameters<typeof test>[2]>[0]["playwright"], browserName: "chromium" | "webkit" | "firefox", baseURL: string, theme: "light" | "dark") {
  const dir = mkdtempSync(join(tmpdir(), "based-beta-"));
  const ctx: BrowserContext = await playwright[browserName].launchPersistentContext(dir, { baseURL, viewport: { width: 1280, height: 820 } });
  await ctx.addInitScript((t) => {
    (globalThis as { __basedWelcome?: boolean }).__basedWelcome = true;
    localStorage.setItem("based.appearance", JSON.stringify({ theme: t }));
  }, theme);
  // BSD-632: Nie einen echten Bericht an basednotes.app (Tests, die senden, leiten per page.route auf einen lokalen Dienst um).
  await ctx.route("https://basednotes.app/**", (r) => r.abort());
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  await page.addLocatorHandler(page.getByTestId("workspace-start"), async () => {
    await page.getByRole("button", { name: "Start on this device" }).click();
  });
  return { page, close: async () => { await ctx.close(); rmSync(dir, { recursive: true, force: true }); } };
}

async function clean(page: Page, where: string) {
  await page.mouse.move(0, 0);
  await page.waitForTimeout(250);
  expect(await overflows(page), where).toEqual([]);
  expect(await overlaps(page), where).toEqual([]);
}

for (const theme of ["light", "dark"] as const) {
  test(`Beta-Build: erster Start, Seite, Einstellungen, Slash-Menü (${theme})`, async ({ playwright, browserName, baseURL }) => {
    test.setTimeout(120_000);
    const shoot = async (page: Page, name: string) => { if (browserName === "chromium") await page.screenshot({ path: `${SHOTS}beta-${name}-${theme}.png` }); };
    const { page, close } = await fresh(playwright, browserName, baseURL!, theme);
    try {
      await page.goto("/");
      await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
      const welcome = page.getByTestId("welcome");
      await expect(welcome).toBeVisible();
      // BSD-551: Einstieg in Schritten, ohne ein Wort über AI; im Browser ohne den Meeting-Schritt (nur Mac-App)
      const step = welcome.getByTestId("tour-step");
      await expect(welcome.getByTestId("logo-intro")).toHaveAttribute("data-state", "done");
      for (const s of ["welcome", "data", "beta"]) {
        await expect(step).toHaveAttribute("data-step", s);
        await expect(step).not.toContainText(/\bAI\b|agent/i);
        // BSD-646: Schritt „beta“ nennt den Weg aus docs/beta/README.md – ein Klick schickt den Bericht
        if (s === "beta") await expect(step).toContainText("This sends a report to us in one click, or write to hello@basednotes.app.");
        await clean(page, `Einstieg ${s}`);
        await shoot(page, `welcome-tour-${s}`);
        await welcome.getByRole("button", { name: "Continue" }).click();
      }
      await expect(step).toHaveAttribute("data-step", "start");
      await expect(welcome.getByRole("group", { name: "Or start from a template" }).getByRole("button")).toHaveText(["Tasks", "Notes", "Journal", "Wiki"]);
      await expect(welcome.getByText("AI stays off")).toHaveCount(0);
      await clean(page, "Willkommen");
      await shoot(page, "welcome");

      // Start empty → Home ist die Willkommensseite, keine Seite „Home“, kein Share, kein AI-Knopf
      await welcome.getByRole("button", { name: /Start empty/ }).click();
      await page.getByRole("button", { name: "Home" }).click();
      await expect(page.getByLabel("Page title")).toHaveValue("Welcome to Based");
      await expect(page.getByRole("treeitem", { name: "Home", exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Share" })).toHaveCount(0);
      await expect(page.getByTestId("topbar-ai")).toHaveCount(0);
      await clean(page, "Willkommensseite");
      await shoot(page, "home-page");
      // die Anleitung „Your data“ verspricht keinen AI-Schalter, den es auf beta nicht gibt
      await page.getByTestId("page-content").getByText("Your data", { exact: true }).click();
      await expect(page.getByLabel("Page title")).toHaveValue("Your data");
      await expect(page.getByTestId("block-editor")).not.toContainText(/\bAI\b|agent/i);
      // BSD-552: „Everything in Based“ nennt keine ausgeblendete Funktion und endet mit „Not in this beta yet“
      await page.getByRole("button", { name: "Home" }).click();
      await page.getByTestId("page-content").getByText("Everything in Based", { exact: true }).click();
      await expect(page.getByLabel("Page title")).toHaveValue("Everything in Based");
      await expect(page.getByTestId("block-editor")).not.toContainText(/\bAI\b|agent|graph view|real-time/i);
      await expect(page.getByTestId("block-editor")).toContainText("Not in this beta yet");
      await clean(page, "Everything in Based");
      await shoot(page, "everything");
      await page.getByRole("button", { name: "Home" }).click();
      await expect(page.getByLabel("Page title")).toHaveValue("Welcome to Based");

      // Slash-Menü: Meeting notes ja (Elija 17.11.), Ask AI nein
      await page.getByTestId("block-editor").getByTestId("block-editor-tail").click();
      await page.keyboard.type("/");
      const menu = page.getByTestId("slash-menu");
      await expect(menu).toBeVisible();
      await expect(menu.getByText("Ask AI")).toHaveCount(0);
      await shoot(page, "slash-menu");
      // Meeting-Block auf beta: Aufnahme, Notizen, Transkript – kein Reiter „Summary“, kein Hinweis auf AI-Einstellungen
      await page.keyboard.type("meet");
      await expect(menu.getByRole("option", { name: /Meeting notes/ })).toBeVisible();
      await page.keyboard.press("Enter");
      const meeting = page.getByTestId("meeting-block");
      await expect(meeting).toBeVisible();
      await expect(meeting.getByRole("tab")).toHaveText([/Notes/, /Transcript/]);
      await expect(meeting.getByRole("tab", { name: "Summary" })).toHaveCount(0);
      await meeting.getByRole("tab", { name: "Transcript" }).click();
      await expect(page.getByTestId("meeting-transcript-empty")).toContainText("Set it up in Settings → Meeting notes");
      await expect(meeting).not.toContainText(/\bAI\b|agent/i);
      await clean(page, "Meeting-Block");
      await shoot(page, "meeting");

      // Einstellungen: keine „Not yet“-Seiten, keine AI-Seiten; Appearance ohne Agenten-Begriffe
      await page.goto("/#prefs-appearance");
      const nav = page.getByRole("navigation", { name: "Settings pages" });
      await expect(nav).toBeVisible();
      await expect(nav.getByText("Not yet")).toHaveCount(0);
      for (const hidden of ["Connected accounts", "People", "Teamspaces", "Security", "Models", "Agents", "Skills & memories", "Connections", "Notifications"]) await expect(nav.getByRole("button", { name: hidden, exact: true })).toHaveCount(0);
      const settings = page.getByTestId("settings-page");
      await expect(settings).not.toContainText(/agent|marker|calm mode/i);
      // Ohne AI-Seiten zwei Gruppen unter der Übersicht, Suchfeld; die Suche findet auf beta nichts, was es dort nicht gibt
      for (const group of ["App", "Workspace"]) await expect(nav.getByText(group, { exact: true })).toBeVisible();
      await clean(page, "Appearance");
      await shoot(page, "settings");
      const search = page.getByRole("searchbox", { name: "Search settings" });
      for (const q of ["marker", "calm", "agents", "people", "api keys"]) {
        await search.fill(q);
        await expect(page.getByTestId("settings-no-results"), q).toBeVisible();
      }
      await search.fill("spell");
      await page.keyboard.press("Enter");
      await expect(settings).toHaveAttribute("data-page", "editor");
      await expect(page.getByTestId("settings-section-start-page")).toContainText("Welcome to Based");
      await expect(settings).not.toContainText(/agent|marker|calm mode/i);
      // Meeting notes in den Einstellungen: im Browser ohne Server steht, was fehlt
      await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Meeting notes", exact: true }).click();
      await expect(page.getByTestId("settings-section-meetings")).toContainText("Transcription");
      await expect(settings).not.toContainText(/agent|marker|calm mode/i);
      // BSD-485/514: About heißt „Based Notes Beta“, ohne Agenten
      await nav.getByRole("button", { name: "About", exact: true }).click();
      await expect(settings).toContainText("Based Notes Beta · ");
      await expect(settings).not.toContainText(/Based Next|agent/i);
      await clean(page, "About");
      await shoot(page, "settings-about");
      // BSD-483: General verspricht kein Teilen; Diagnostics nennt den Weg für Berichte
      await nav.getByRole("button", { name: "General", exact: true }).click();
      await expect(settings).toContainText("Used for exports");
      await expect(settings).not.toContainText(/share with/i);
      await nav.getByRole("button", { name: "About", exact: true }).click();
      await page.getByTestId("settings-open-diagnostics").click();
      // BSD-646: zuerst „Send to Based“ (⇧⌘B), Mail als zweiter Weg – wie docs/beta/README.md
      const reportHint = settings.getByText(/never page content\. Report a Problem \(⇧⌘B\) → Send to Based, or copy it and email hello@basednotes\.app/);
      await expect(reportHint).toBeVisible();
      await expect(settings).not.toContainText("pass it on");
      await reportHint.scrollIntoViewIfNeeded();
      await clean(page, "Diagnostics");
      await shoot(page, "settings-diagnostics");

      // Library ohne Graph, mit Meetings; ⌘N mit Meeting notes und Board (seit be879bf0 auf beta), ohne AI-Chat, mit den Vorlagen
      await page.goto("/#library");
      await expect(page.getByRole("heading", { name: "Library" })).toBeVisible();
      await expect(page.getByText(/^Loading/)).toHaveCount(0, { timeout: 15_000 });
      await expect(page.getByText("Graph", { exact: true })).toHaveCount(0);
      await expect(page.getByText("Meetings", { exact: true })).toHaveCount(1);
      await clean(page, "Library");
      await shoot(page, "library");
      await page.keyboard.press("ControlOrMeta+n");
      const palette = page.getByTestId("new-palette");
      await expect(palette.getByRole("option")).toHaveText([/New page/, /meeting notes/i, /New database/, /Import/, /New board/, /Record a voice note/, /Tasks template/, /Notes template/, /Journal template/, /Wiki template/]);
      await page.keyboard.type("tasks");
      await page.keyboard.press("Enter");
      await expect(page.locator(".shell-database.full")).toBeVisible();
      await clean(page, "Vorlage Tasks");
      await shoot(page, "template-tasks");
    } finally {
      await close();
    }
  });
}

// BSD-467: ⇧⌘B → Speichern → der Dialog nennt hello@basednotes.app und der Knopf „Email report“ öffnet eine Mail mit
// „Based Notes Beta“ (BSD-514) und Kanal beta – ohne Seiteninhalt und ohne die Notiz.
test("Beta-Build: Problem melden führt zur Mail an hello@basednotes.app", async ({ playwright, browserName, baseURL }) => {
  test.setTimeout(90_000);
  const { page, close } = await fresh(playwright, browserName, baseURL!, "light");
  try {
    await page.goto("/");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await page.getByTestId("welcome").getByRole("button", { name: "Skip" }).click();
    await page.getByTestId("welcome").getByRole("button", { name: /Start empty/ }).click();
    await page.getByTestId("block-editor").getByTestId("block-editor-tail").click();
    await page.keyboard.type("Secret beta page text");
    await page.keyboard.press("ControlOrMeta+Shift+b");
    const dialog = page.getByRole("dialog", { name: "Report a problem" });
    await expect(dialog).toBeVisible({ timeout: 15_000 });
    await dialog.getByRole("textbox", { name: "What did you do, and what happened?" }).fill("My private note");
    await dialog.getByRole("button", { name: "Save report" }).click();
    const box = page.getByRole("dialog", { name: "Report saved" }).getByTestId("report-email");
    await expect(box).toContainText("Send it to hello@basednotes.app");
    await expect(box.getByRole("button", { name: "Email report" })).toBeVisible();
    const text = decodeURIComponent((await box.getAttribute("data-mailto"))!);
    expect(text.startsWith("mailto:hello@basednotes.app?subject=Based Notes Beta ")).toBe(true);
    expect(text).toContain("Channel: beta");
    for (const leak of ["Secret beta page text", "My private note"]) expect(text).not.toContain(leak);
    await clean(page, "Report saved");
  } finally {
    await close();
  }
});

// BSD-632: Im Beta-Build ist „Send to Based“ der Hauptknopf; ein Klick bringt den Bericht zum Server (lokal gestartet,
// basednotes.app umgeleitet) – mit Kanal beta, ohne Seitentext.
test("Beta-Build: Problem melden – Send to Based kommt beim Server an", async ({ playwright, browserName, baseURL }) => {
  test.setTimeout(90_000);
  const server = await startReportServer();
  const { page, close } = await fresh(playwright, browserName, baseURL!, "light");
  try {
    await routeReports(page, server);
    await page.goto("/");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await page.getByTestId("welcome").getByRole("button", { name: "Skip" }).click();
    await page.getByTestId("welcome").getByRole("button", { name: /Start empty/ }).click();
    await page.getByTestId("block-editor").getByTestId("block-editor-tail").click();
    await page.keyboard.type("Secret beta page text");
    await page.keyboard.press("ControlOrMeta+Shift+b");
    const dialog = page.getByRole("dialog", { name: "Report a problem" });
    await expect(dialog).toBeVisible({ timeout: 15_000 });
    await dialog.getByRole("textbox", { name: "What did you do, and what happened?" }).fill("Beta note");
    await dialog.getByRole("button", { name: "Send to Based" }).click();
    const sent = page.getByRole("dialog", { name: "Sent. Thank you!" });
    await expect(sent.getByTestId("report-sent")).toHaveAttribute("data-state", "sent", { timeout: 15_000 });
    const id = (await sent.getByTestId("report-id").textContent())!.replace("Report ", "");
    const stored = server.report(id)!;
    expect(stored.note).toBe("Beta note");
    expect(JSON.stringify(stored)).not.toContain("Secret beta page text");
    await clean(page, "Sent. Thank you!");
  } finally {
    await close();
    await server.stop();
  }
});

// BSD-486: alte Links auf ausgeblendete Ansichten (#meetings, #graph, #coding) und auf AI (#chat, #agents, #ai) führen
// auf Home = Willkommensseite und die Adresse wird #home – nicht die Library, kein stehengebliebener Hash.
test("Beta-Build: alte Links auf ausgeblendete Ansichten landen auf #home", async ({ playwright, browserName, baseURL }) => {
  test.setTimeout(120_000);
  const { page, close } = await fresh(playwright, browserName, baseURL!, "light");
  try {
    await page.goto("/");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await page.getByTestId("welcome").getByRole("button", { name: "Skip" }).click();
    await page.getByTestId("welcome").getByRole("button", { name: /Start empty/ }).click();
    await expect(page.getByLabel("Page title")).toBeVisible();
    // BSD-507: Meetings sind seit BSD-231 in der Beta – #meetings bleibt und zeigt die Meetings-Liste
    await page.goto("/#meetings");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await expect(page).toHaveURL(/#meetings$/);
    await expect(page.getByTestId("meetings")).toBeVisible();
    for (const hash of ["graph", "coding", "chat", "tasks", "agents", "ai"]) {
      await page.goto("/#" + hash);
      await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
      await expect(page, hash).toHaveURL(/#home$/);
      await expect(page.getByLabel("Page title"), hash).toHaveValue("Welcome to Based");
      await expect(page.getByTestId("library"), hash).toHaveCount(0);
    }
  } finally {
    await close();
  }
});

// BSD-595: Auf beta ist AI ausgeblendet – Chat, Agenten-Werkzeuge und Anbieter dürfen gar nicht erst geladen werden
// (weder im Start-Chunk noch im Store-Worker noch nachgeladen), auch nicht beim Öffnen einer Seite und einer Datenbank.
test("Beta-Build: Start, Seite und Datenbank laden keinen Chat- oder Agenten-Code", async ({ playwright, browserName, baseURL }) => {
  test.setTimeout(120_000);
  const { page, close } = await fresh(playwright, browserName, baseURL!, "light");
  const scripts = new Map<string, Promise<string>>();
  page.context().on("response", (r) => {
    if (/\.m?js(\?|$)/.test(r.url()) && !scripts.has(r.url())) scripts.set(r.url(), r.text().catch(() => ""));
  });
  try {
    await page.goto("/");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await page.getByTestId("welcome").getByRole("button", { name: "Skip" }).click();
    await page.getByTestId("welcome").getByRole("button", { name: /Start empty/ }).click();
    await expect(page.getByLabel("Page title")).toBeVisible();
    // Die Checkliste der ersten Tage steht auch hier, ohne den Schritt mit KI; ihr Agenten-Teil bleibt weg (home/prepareTask.ts)
    await expect(page.getByTestId("first-days")).toContainText("1 of 3 done");
    await expect(page.getByTestId("first-days").locator("[data-step=prepare]")).toHaveCount(0);
    await page.getByTestId("page-content").getByText("Your data", { exact: true }).click();
    await expect(page.getByLabel("Page title")).toHaveValue("Your data");
    // ans Ende der Seite (letzter Block ist ein Listenpunkt: zweimal Enter = neuer Textblock), dort /database
    await expectEditable(page);
    await focusEditorEnd(page);
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.keyboard.type("/database");
    await page.getByRole("option", { name: "Database", exact: true }).click();
    await expect(page.locator(".shell-database").first()).toBeVisible();
    await page.waitForTimeout(500);
    // der Store-Worker ist dabei (sonst prüfte der Test ihn nicht)
    expect([...scripts.keys()].some((u) => /store\.worker-/.test(u))).toBe(true);
    const offenders: string[] = [];
    for (const [url, body] of scripts) {
      const text = await body;
      for (const marker of ["anthropic-version", "api.anthropic.com", "edit_blocks", "draw_board", "save_skill", PREPARE]) {
        if (text.includes(marker)) offenders.push(`${url.split("/").pop()}: ${marker}`);
      }
      // Review 2026-11-19: Küstenlinien der Karten-Ansicht (map/land.ts, 26 kB gzip) erst mit der ersten Karte
      if (text.includes("-59.57,-80.04,-59.87,-80.55")) offenders.push(`${url.split("/").pop()}: LAND_RINGS`);
    }
    expect(offenders).toEqual([]);
  } finally {
    await close();
  }
});

// Die Seite fordert den Agenten-Teil der Checkliste nie an, der Offline-Worker legte ihn trotzdem ab. Hier zählt, was er
// wirklich geholt hat, nicht was in der Liste steht.
test("Beta-Build: der Offline-Worker holt die Checkliste, aber nicht ihren Agenten-Teil", async ({ playwright, browserName, baseURL }) => {
  test.skip(browserName !== "chromium", "Liste und Worker sind in beiden Browsern dieselben Dateien");
  const { page, close } = await fresh(playwright, browserName, baseURL!, "light");
  try {
    await fullShell(page.context());
    await page.goto("/");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 30_000 }).toBe(true);
    const { stored, known } = await page.evaluate(async (marker) => {
      const found: { file: string; prepares: boolean }[] = [];
      for (const key of (await caches.keys()).filter((k) => k.startsWith("based-shell-v1:"))) {
        const cache = await caches.open(key);
        for (const request of (await cache.keys()).filter((r) => /\.m?js$/.test(r.url))) {
          const text = await (await cache.match(request))!.text();
          found.push({ file: request.url.split("/").pop()!, prepares: text.includes(marker) });
        }
      }
      // Gegenprobe: Den Teil gibt es, und er trägt den gesuchten Text.
      const path = /"(assets\/prepareTask-[^"]+\.js)"/.exec(await (await fetch("/based-sw.js")).text())?.[1];
      return { stored: found, known: !!path && (await (await fetch("/" + path)).text()).includes(marker) };
    }, PREPARE);
    expect(known).toBe(true);
    expect(stored.some((s) => s.file.startsWith("FirstDaysList-"))).toBe(true);
    expect(stored.filter((s) => s.prepares).map((s) => s.file)).toEqual([]);
  } finally {
    await close();
  }
});

// Die Beta legt AI-Teile erst bei Gebrauch ab (scripts/web-app-shell.ts). Was eine gleich abgelegte Datei fest einbindet, muss
// trotzdem dabei sein, auch wenn der Build Teile zusammenlegt. Ausgenommen ist nur der AI-Code selbst (BSD-595, Test oben).
test("Beta-Build: die Offline-Liste enthält alles, was ihre Dateien fest einbinden, außer AI-Code", async ({ request }) => {
  const worker = await (await request.get("/based-sw.js")).text();
  const list = JSON.parse(/__BASED_SHELL_FILES__ = (\[\[.*?\]\]);\n/s.exec(worker)![1]!) as [string, string, string?][];
  const scripts = list.filter(([path]) => /\.m?js$/.test(path));
  const later = new Set(scripts.filter(([, , mode]) => mode === "lazy").map(([path]) => path));
  expect(later.size).toBeGreaterThan(0);
  const missing: string[] = [];
  for (const [path] of scripts.filter(([p]) => !later.has(p))) {
    const code = await (await request.get("/" + path)).text();
    for (const [, file] of code.matchAll(/(?:\bimport|\bfrom)\s*"\.\/([^"]+\.m?js)"/g)) {
      if (later.has("assets/" + file) && !/^(?:tools|aiConfig|cloudTools|mcp)-/.test(file!)) missing.push(`${path} → ${file}`);
    }
  }
  expect(missing).toEqual([]);
});

// Die Seite fordert den Agenten-Teil der Checkliste nie an, der Offline-Worker legte ihn trotzdem ab. Hier zählt, was er
// wirklich geholt hat, nicht was in der Liste steht.
test("Beta-Build: der Offline-Worker holt die Checkliste, aber nicht ihren Agenten-Teil", async ({ playwright, browserName, baseURL }) => {
  test.skip(browserName !== "chromium", "Liste und Worker sind in beiden Browsern dieselben Dateien");
  const { page, close } = await fresh(playwright, browserName, baseURL!, "light");
  try {
    await fullShell(page.context());
    await page.goto("/");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 30_000 }).toBe(true);
    const { stored, known } = await page.evaluate(async (marker) => {
      const found: { file: string; prepares: boolean }[] = [];
      for (const key of (await caches.keys()).filter((k) => k.startsWith("based-shell-v1:"))) {
        const cache = await caches.open(key);
        for (const request of (await cache.keys()).filter((r) => /\.m?js$/.test(r.url))) {
          const text = await (await cache.match(request))!.text();
          found.push({ file: request.url.split("/").pop()!, prepares: text.includes(marker) });
        }
      }
      // Gegenprobe: Den Teil gibt es, und er trägt den gesuchten Text.
      const path = /"(assets\/prepareTask-[^"]+\.js)"/.exec(await (await fetch("/based-sw.js")).text())?.[1];
      return { stored: found, known: !!path && (await (await fetch("/" + path)).text()).includes(marker) };
    }, PREPARE);
    expect(known).toBe(true);
    expect(stored.some((s) => s.file.startsWith("FirstDaysList-"))).toBe(true);
    expect(stored.filter((s) => s.prepares).map((s) => s.file)).toEqual([]);
  } finally {
    await close();
  }
});

// #1013: Die Einstellungen brauchen AI-Code und öffnen in der Beta offline noch nicht. Bis dahin steht dort die Fehlerseite,
// statt dass das Fenster bei „Opening…“ bleibt und tausende Anfragen stellt.
test("Beta-Build: nie geöffnete Einstellungen zeigen offline die Fehlerseite, online öffnen sie danach", async ({ playwright, browserName, baseURL }) => {
  test.skip(browserName !== "chromium", "Playwright sieht in WebKit die Anfragen hinter dem Offline-Worker nicht");
  const { page, close } = await fresh(playwright, browserName, baseURL!, "light");
  try {
    await fullShell(page.context());
    await page.goto("/");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 30_000 }).toBe(true);
    await page.context().setOffline(true);
    await page.reload();
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    let lost = 0;
    page.on("requestfailed", (r) => { if (/\/assets\//.test(r.url())) lost += 1; });
    await page.evaluate(() => { location.hash = "prefs-appearance"; });
    const failed = page.getByTestId("view-error");
    await expect(failed).toBeVisible();
    await page.waitForTimeout(1200);
    expect(lost).toBeLessThanOrEqual(30);
    await page.context().setOffline(false);
    await failed.getByRole("button", { name: "Reload this view" }).click();
    await expect(page.getByRole("heading", { name: "Appearance" }).first()).toBeVisible();
  } finally {
    await close();
  }
});

// BSD-630: Auch in der Beta steht unter Connect AI apps die Adresse des lokalen Servers für MCP-Clients kopierbar da
// (im Browser per Test-Haken, in der Mac-App vom laufenden Server). Fotos 1280 × 820 hell/dunkel.
for (const theme of ["light", "dark"] as const) {
  test(`Beta-Build: lokale MCP-Adresse kopierbar (${theme})`, async ({ playwright, browserName, baseURL }) => {
    test.setTimeout(90_000);
    const { page, close } = await fresh(playwright, browserName, baseURL!, theme);
    try {
      if (browserName === "chromium") await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
      await page.goto("/#prefs-ai-apps");
      await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
      await page.evaluate(() => (globalThis as unknown as { __basedLocalServerTest(p: unknown): void }).__basedLocalServerTest({ status: "running", enabled: true, url: "http://127.0.0.1:47822" }));
      const local = page.getByTestId("ai-apps-local-mcp");
      await expect(local.getByTestId("ai-apps-local-mcp-value")).toHaveText("http://127.0.0.1:47822/mcp");
      await local.getByRole("button", { name: "Copy local mcp address" }).click();
      await expect(local.getByRole("button", { name: "Copied" })).toBeVisible();
      if (browserName === "chromium") {
        expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("http://127.0.0.1:47822/mcp");
        await page.mouse.move(0, 0);
        await page.screenshot({ path: `${SHOTS}beta-ai-apps-mcp-address-${theme}.png` });
      }
      await clean(page, "Connect AI apps mit MCP-Adresse");
    } finally {
      await close();
    }
  });
}
