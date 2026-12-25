import { expect, test, type Page } from "@playwright/test";

// Feedback 20. 11.: Diagnostics hat oben die Übersicht, darunter „Details“ mit Umschalter (Hangs · Log · Crash reports · Reports).
const diagTab = (page: import("@playwright/test").Page, name: string) =>
  page.getByTestId("settings-section-diagnostics-details").getByRole("radio", { name, exact: true }).click();

// Einstellungen aus Astryx-Komponenten: Navigation links, Abschnitte rechts, ehrliche „Coming later“-Seiten.

async function open(page: Page, hash = "appearance") {
  await page.goto("/#" + hash);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("settings-page")).toBeVisible();
}

const nav = (page: Page) => page.getByRole("navigation", { name: "Settings pages" });
/** Zeile der Navigation (Astryx setzt aria-current und den „Not yet“-Hinweis an das Listenelement, nicht an den Button). */
const navRow = (page: Page, name: string) => nav(page).getByRole("listitem").filter({ has: page.getByRole("button", { name, exact: true }) });

test("Navigation: Übersicht zuerst, ein Eintrag für Geräte und Server, Auswahl steht in der Adresse und übersteht das Neuladen", { tag: "@smoke" }, async ({ page }) => {
  await open(page);
  await expect(page.getByTestId("settings-page")).toHaveAttribute("data-page", "appearance");
  await expect(nav(page).getByRole("listitem").first()).toContainText("Overview");
  await expect(nav(page).getByRole("button", { name: "Connections", exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Workspace" })).toBeHidden();
  await expect(page.getByTestId("rail")).toBeHidden();
  await expect(nav(page).getByRole("button", { name: "This device", exact: true })).toHaveCount(0);
  for (const group of ["Workspace", "AI", "App"]) await expect(nav(page).getByText(group, { exact: true })).toBeVisible();

  await nav(page).getByRole("button", { name: "Sync & server" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Sync & server" })).toBeVisible();
  await expect(page).toHaveURL(/#prefs-sync$/);
  await expect(navRow(page, "Sync & server")).toHaveAttribute("aria-current", "true");
  await page.reload();
  await expect(page.getByTestId("settings-page")).toHaveAttribute("data-page", "sync");

  // Die Einstellungen sind ein Halt im Verlauf (e2e/back-and-sidebar.spec.ts): „Back“ führt hinaus – hier, ohne
  // Seite davor, zur Startseite – und nicht zur vorigen Einstellungsseite.
  await nav(page).getByRole("button", { name: "Back" }).click();
  await expect(page).toHaveURL(/#home$/);
  await expect(page.getByTestId("settings-page")).toHaveCount(0);
});

// Elijá 22.11.2026: Einstellungen ruhiger – was noch nichts einstellt, steht nicht in der Liste.
test("Unfertige Seiten fehlen in der Liste und in der Suche; ein alter Link öffnet die Übersicht", async ({ page }) => {
  await open(page, "prefs-people");
  await expect(page.getByTestId("settings-page")).toHaveAttribute("data-page", "overview");
  await expect(nav(page).getByText("Not yet")).toHaveCount(0);
  for (const hidden of ["People", "Teamspaces", "Security"]) await expect(nav(page).getByRole("button", { name: hidden, exact: true })).toHaveCount(0);
  await expect(page.getByTestId("settings-missing")).toHaveCount(0);
  await page.getByRole("searchbox", { name: "Search settings" }).fill("teamspaces");
  await expect(page.getByTestId("settings-no-results")).toBeVisible();
});

test("Developer view keeps navigation limited to working pages", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("based.devView", "true"));
  await open(page, "prefs-people");
  await expect(page.getByTestId("settings-page")).toHaveAttribute("data-page", "overview");
  await expect(navRow(page, "People")).toHaveCount(0);
  await nav(page).getByRole("button", { name: "Models", exact: true }).click();
  await expect(page.getByTestId("settings-section-ai-providers")).toBeVisible();
  await nav(page).getByRole("button", { name: "Agents", exact: true }).click();
  await expect(page.getByTestId("settings-section-main-agent")).toBeVisible();
  await nav(page).getByRole("button", { name: "Skills & memories", exact: true }).click();
  await expect(page.getByTestId("settings-section-brain-skills")).toBeVisible();
  await expect(page.getByTestId("settings-section-brain-memories")).toBeVisible();
  await expect(page.getByTestId("settings-missing")).toHaveCount(0);
  await nav(page).getByRole("button", { name: "Connections", exact: true }).click();
  await expect(page.getByTestId("settings-section-connections")).toBeVisible();
  await expect(page.getByTestId("settings-missing")).toHaveCount(0);
});

test("phone settings show one level and retain device and sync links", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#prefs");
  await expect(nav(page)).toBeVisible();
  await expect(page.getByTestId("settings-page")).toBeHidden();
  // Auf dem Telefon gehört auch der aktuelle Sync-Status zum zugänglichen Namen.
  const sync = nav(page).getByTestId("settings-link-sync");
  await sync.getByRole("button", { name: /^Sync & server\b/ }).click();
  await expect(nav(page)).toBeHidden();
  await expect(page).toHaveURL(/#prefs-sync$/);
  await expect(page.getByRole("heading", { level: 1, name: "Sync & server", exact: true })).toBeVisible();
  // „This device“ liegt eine Ebene tiefer; der Weg zurück nennt die Seite darüber.
  await page.getByTestId("settings-open-account").click();
  await expect(page.getByTestId("device-id")).toBeVisible();
  await expect(page).toHaveURL(/#prefs-account$/);
  await page.locator(".settings-back").getByRole("button", { name: "Sync & server", exact: true }).click();
  await expect(page.getByTestId("sync-settings-status")).toBeVisible();
  await page.getByTestId("settings-page").getByRole("button", { name: "Settings", exact: true }).click();
  await expect(nav(page)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("Seiten mit echten Einstellungen zeigen keine Liste offener Punkte (Updates: kein „Update channel“)", async ({ page }) => {
  await open(page, "prefs-updates");
  await expect(page.getByRole("heading", { level: 1, name: "About" })).toBeVisible();
  await expect(page.getByTestId("settings-section-updates")).toBeVisible();
  await expect(page.getByTestId("settings-missing")).toHaveCount(0);
  await expect(page.getByTestId("settings-page")).not.toContainText("Update channel");
  await expect(page.getByTestId("settings-page")).not.toContainText("Mac app");
});

test("Sync-Formular prüft die Adresse, bevor es verbindet", async ({ page }) => {
  await open(page, "prefs-sync");
  const connect = page.getByRole("button", { name: "Connect", exact: true });
  await expect(connect).toBeDisabled();
  await page.getByLabel("Server URL").fill("based.example.com");
  const token = page.getByTestId("settings-section-sync-server").getByLabel("Token", { exact: true });
  await expect(connect).toBeDisabled();
  await token.fill("validation-fixture");
  await expect(connect).toBeEnabled();
  await connect.click();
  await expect(page.getByTestId("settings-section-sync-server").getByText(/doesn't look like an address/)).toBeVisible();
  await expect(page.getByTestId("sync-status")).toHaveText(/On this device|Not saved/);
  await page.getByLabel("Server URL").fill("http://127.0.0.1:9/");
  // Changing the target server must clear the previous credential before enabling Connect again.
  await expect(token).toHaveValue("");
  await expect(connect).toBeDisabled();
  await token.fill("secret");
  await expect(connect).toBeEnabled();
  await connect.click();
  await expect(page.getByLabel("Server URL")).toHaveValue("http://127.0.0.1:9");
  await expect(page.getByLabel("Server URL")).toBeDisabled();
  await expect(page.getByTestId("sync-status")).toHaveText(/Offline|Sync error/);
  await page.getByRole("button", { name: "Disconnect" }).click();
  await expect(page.getByLabel("Server URL")).toBeEnabled();
});

test("General: Zahlen aus dem Workspace, Papierkorb leeren mit Rückfrage", async ({ page }) => {
  await open(page, "prefs-workspace");
  await expect(page.getByTestId("workspace-counts")).toHaveText(/^1 page · 0 databases$/);
  const empty = page.getByRole("button", { name: "Empty Trash…" });
  await expect(empty).toBeDisabled();

  await page.evaluate(async () => {
    const based = (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<string>; getState(): { outline?: { children: Record<string, string[]> } } } } }).__based;
    const id = await based.client.command({ op: "createPage", title: "Throwaway" });
    await based.client.command({ op: "trash", ids: [id] });
  });
  await expect(empty).toBeEnabled();
  await expect(page.getByText("1 page waiting in the Trash")).toBeVisible();
  await empty.click();
  const dialog = page.getByRole("alertdialog", { name: "Empty the Trash?" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await expect(empty).toBeEnabled();
  await empty.click();
  await dialog.getByRole("button", { name: "Empty Trash" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("The Trash is empty")).toBeVisible();
  await expect(empty).toBeDisabled();
});

test("Account und Diagnostics zeigen echten Gerätezustand", async ({ page }) => {
  await open(page, "prefs-account");
  await expect(page.getByTestId("device-id")).not.toHaveText("not assigned yet");
  // Diagnostics liegt eine Ebene unter About.
  await nav(page).getByRole("button", { name: "About" }).click();
  await page.getByTestId("settings-open-diagnostics").click();
  await expect(page.getByTestId("settings-section-diagnostics-status")).toContainText("Web browser");
  await expect(page.getByRole("button", { name: "Open design kit" })).toHaveCount(0);
  await page.getByRole("button", { name: "Show developer tools" }).click();
  await page.getByRole("button", { name: "Open design kit" }).click();
  await expect(page.getByTestId("astryx-kit")).toBeVisible();
});

test("Diagnose (BSD-227): Hinweis nach unsauberem Ende, Log, Bericht ohne Inhalte und Token", async ({ page }) => {
  // Vorige Sitzung ohne sauberes Ende (Tab abgestürzt): Marke vor dem Start setzen, nur beim ersten Laden.
  await page.addInitScript(() => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("based.diagnostics.session", JSON.stringify({ startedAt: 1_700_000_000_000, lastBeat: 1_700_000_060_000, clean: false, stalls: 2, log: [{ at: 1_700_000_050_000, level: "error", message: "boom before crash" }] }));
    (globalThis as unknown as { __copied: string[] }).__copied = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { (globalThis as unknown as { __copied: string[] }).__copied.push(t); } } });
  });
  await open(page, "prefs-diagnostics");
  // BSD-319 / Feedback 20. 11.: vorige Sitzung in der Übersicht, Log unter Details → Log, Bericht mit einem Knopf oben.
  const overview = page.getByTestId("settings-section-diagnostics-status");
  await expect(overview).toContainText("didn't close normally");
  await expect(page.getByTestId("diagnostics-last-session")).toContainText("Ended unexpectedly");
  await diagTab(page, "Log");
  const section = page.getByTestId("diagnostics-tab-log");
  await expect(section.getByTestId("diagnostics-log")).toContainText("start");
  // Ein Fehler mit Token und Inhalt landet geschwärzt im Log.
  await page.evaluate(() => setTimeout(() => { throw new Error("failed with Bearer abc123 on “Secret page”"); }));
  await expect(section.getByTestId("diagnostics-log")).toContainText("Bearer ‹redacted›");
  await overview.getByRole("button", { name: "Copy report" }).click();
  await expect(overview.getByRole("button", { name: "Copied" })).toBeVisible();
  const report = await page.evaluate(() => (globalThis as unknown as { __copied: string[] }).__copied.at(-1) ?? "");
  expect(report).toContain("ended unexpectedly");
  expect(report).toContain("boom before crash");
  expect(report).not.toContain("abc123");
  expect(report).not.toContain("Secret page");
});

test("Registry: ein anderer Bereich hängt einen Abschnitt ein, ohne Settings.tsx anzufassen", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("based.devView", "true"));
  await open(page, "prefs-people");
  await expect(page.getByTestId("settings-page")).toHaveAttribute("data-page", "overview");
  // Die Registry ist für Tests am __based-Objekt erreichbar (main.tsx).
  await page.evaluate(() => {
    const based = (globalThis as unknown as { __based: { registerSettingsSection(s: unknown): () => void } }).__based;
    (globalThis as unknown as { __off: () => void }).__off = based.registerSettingsSection({
      id: "test-keys", page: "people", title: "Members list", provides: ["Members"], component: () => "Registered by another area",
    });
  });
  await expect(page.getByTestId("settings-section-test-keys")).toContainText("Registered by another area");
  await expect(page.getByRole("heading", { level: 2, name: "Members list" })).toBeVisible();
  await expect(page.getByTestId("settings-missing").getByText("Members", { exact: true })).toHaveCount(0);
  await expect(navRow(page, "People")).not.toContainText("Not yet");
  await page.evaluate(() => (globalThis as unknown as { __off: () => void }).__off());
  await expect(page.getByTestId("settings-section-test-keys")).toHaveCount(0);
  await expect(navRow(page, "People")).toHaveCount(0);
});

test("Registry: eine Seite erscheint in der Liste, sobald sie einen Abschnitt hat", async ({ page }) => {
  await open(page);
  await expect(nav(page).getByRole("button", { name: "People", exact: true })).toHaveCount(0);
  await page.evaluate(() => {
    const based = (globalThis as unknown as { __based: { registerSettingsSection(s: unknown): () => void } }).__based;
    (globalThis as unknown as { __off: () => void }).__off = based.registerSettingsSection({ id: "test-members", page: "people", title: "Members list", component: () => "Members" });
  });
  await nav(page).getByRole("button", { name: "People", exact: true }).click();
  await expect(page.getByTestId("settings-section-test-members")).toBeVisible();
  await page.evaluate(() => (globalThis as unknown as { __off: () => void }).__off());
  await expect(nav(page).getByRole("button", { name: "People", exact: true })).toHaveCount(0);
  // Gibt es die offene Seite nicht mehr, steht die Übersicht da.
  await expect(page.getByTestId("settings-page")).toHaveAttribute("data-page", "overview");
});

for (const theme of ["light", "dark"] as const) {
  test(`Screenshot Einstellungen (${theme})`, async ({ page, browserName }) => {
    test.skip(!process.env.BASED_SCREENSHOTS || browserName !== "chromium", "nur mit BASED_SCREENSHOTS=1 auf Chromium");
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await open(page);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `../../docs/design/screens/web-settings-${theme}.png` });
    await nav(page).getByRole("button", { name: "Sync & server" }).click();
    await expect(page.getByLabel("Server URL")).toBeVisible();
    await page.screenshot({ path: `../../docs/design/screens/web-settings-sync-${theme}.png` });
  });
  // Checkliste: die ruhigere Liste in drei Fenstergrößen – alle Einträge ohne Rollen sichtbar (ab 820 hoch), nichts gekürzt.
  for (const [w, h] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
    test(`Liste der Einstellungen: ${w}×${h} ${theme} – kein „Not yet“, nichts gekürzt`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
      await open(page);
      await expect(nav(page).getByText("Not yet")).toHaveCount(0);
      const rows = nav(page).getByRole("listitem").getByRole("button");
      // 25.12.2026: Übersicht und drei Gruppen, keine Reiter. Ohne AI fehlt nur „Agents“.
      await expect(rows).toHaveText(["Overview", "General", /^Sync & server/, "Connections", "Models", ...(await navRow(page, "Agents").count() ? ["Agents"] : []),
        "Skills & memories", "Based MCP", "Appearance", "Sidebar", "Home & pages", "Notifications", "Meeting notes", "About"]);
      for (const b of await rows.all()) expect(await b.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), "Eintrag nicht abgeschnitten").toBe(true);
      await rows.last().scrollIntoViewIfNeeded();
      await expect(rows.last()).toBeInViewport({ ratio: 1 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "kein waagrechter Rollbalken").toBe(true);
      if (process.env.BASED_SCREENSHOTS) await page.screenshot({ path: `../../docs/design/screens/web-settings-list-${theme}-${w}x${h}.png` });
    });
  }
}

// ADR 0017 A3: im Browser sagt Einstellungen → Sync & server, ob der Browser den Workspace behält.
test("Sync & server zeigt, ob der Browser-Speicher geschützt ist", async ({ page, browserName }) => {
  test.skip(browserName === "webkit", "WebKit hat im flüchtigen Testprofil kein OPFS (kein Workspace im Browser)");
  await page.goto("/#prefs-sync");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.getByTestId("sync-settings-status").click(); // erste Eingabe: jetzt wird angefragt
  const row = page.getByTestId("sync-browser-keep");
  await expect(row).toHaveText(/^(Protected|Not protected)$/);
  await expect(page.getByText(/This browser keeps your workspace|Browsers may clear unused data/)).toBeVisible();
});

// ADR 0017 A3, Checkliste: die Zeile „Browser storage“ in drei Fenstergrößen, hell und dunkel – nichts gekürzt,
// kein waagrechter Rollbalken, Zeile ganz im Abschnitt.
for (const theme of ["light", "dark"] as const) {
  for (const [w, h] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
    test(`Browser storage: ${w}×${h} ${theme} – Zeile vollständig, nichts gekürzt`, async ({ page, browserName }) => {
      test.skip(browserName === "webkit", "WebKit hat im flüchtigen Testprofil kein OPFS (kein Workspace im Browser)");
      await page.setViewportSize({ width: w, height: h });
      await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
      await page.goto("/#prefs-sync");
      await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
      await page.getByTestId("sync-settings-status").click();
      const row = page.getByTestId("sync-browser-keep");
      await expect(row).toHaveText(/^(Protected|Not protected)$/);
      await row.scrollIntoViewIfNeeded();
      const hint = page.getByText(/This browser keeps your workspace|Browsers may clear unused data/);
      await expect(hint).toBeVisible();
      for (const el of [row, hint]) {
        expect(await el.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), "Text nicht abgeschnitten").toBe(true);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "kein waagrechter Rollbalken").toBe(true);
      // Ab dem Startfenster steht der Wert rechts neben der Beschriftung, wie bei „Status“ (nicht darunter umgebrochen).
      if (w >= 1280) {
        const label = (await page.getByText("Browser storage", { exact: true }).boundingBox())!;
        const value = (await row.boundingBox())!;
        expect(value.x, "Wert rechts").toBeGreaterThan(label.x + label.width);
        expect(value.y, "Wert auf Höhe der Zeile").toBeLessThan(label.y + label.height * 2.5);
      }
      if (process.env.BASED_SCREENSHOTS) await page.screenshot({ path: `../../docs/design/screens/web-settings-browser-storage-${theme}-${w}x${h}.png` });
    });
  }
}

// ADR 0017 Stufe B: „Fast start (beta)“ – Schalter in Sync & server; gilt nach dem Neustart, der Inhalt bleibt derselbe.
for (const theme of ["light", "dark"] as const) {
  for (const [w, h] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
    test(`Fast start: ${w}×${h} ${theme} – Schalter sichtbar, nichts gekürzt; nach Neustart lädt Based nach Bedarf`, async ({ page, browserName }) => {
      test.skip(browserName === "webkit", "WebKit hat im flüchtigen Testprofil kein OPFS (kein Workspace im Browser)");
      await page.setViewportSize({ width: w, height: h });
      await page.addInitScript((t) => { if (!localStorage.getItem("based.appearance")) localStorage.setItem("based.appearance", JSON.stringify({ theme: t })); }, theme);
      await page.goto("/#prefs-sync-advanced");
      await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
      const info = () => page.evaluate(() => (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<{ partial: boolean; totalBlocks: number; fullLoads: string[] }> } } }).__based.client.command({ op: "storeInfo" }));
      expect((await info()).partial).toBe(false);
      const toggle = page.getByRole("switch", { name: "Fast start (beta)" });
      await toggle.scrollIntoViewIfNeeded();
      await expect(toggle).not.toBeChecked();
      const hint = page.getByText("Applies after you restart Based.", { exact: false });
      await expect(hint).toBeVisible();
      expect(await hint.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), "Hinweis nicht abgeschnitten").toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "kein waagrechter Rollbalken").toBe(true);
      await toggle.click();
      await expect(toggle).toBeChecked();
      if (process.env.BASED_SCREENSHOTS) await page.screenshot({ path: `../../docs/design/screens/web-settings-fast-start-${theme}-${w}x${h}.png` });
      const before = (await info()).totalBlocks;
      await page.reload();
      await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
      const after = await info();
      expect(after.partial).toBe(true);
      expect(after.totalBlocks).toBe(before);
      expect(after.fullLoads).toEqual([]);
      // BSD-515 Teil 1: Library und Graph kommen aus dem Gerüst – auch sie laden nicht alles nach
      await page.goto("/#library");
      await expect(page.getByRole("heading", { name: "Library" })).toBeVisible();
      await expect(page.getByText(/^Loading/)).toHaveCount(0, { timeout: 15_000 });
      await page.goto("/#graph");
      await expect(page.getByTestId("graph-stats")).toBeVisible({ timeout: 15_000 });
      expect((await info()).fullLoads, "Library und Graph laden nicht alles").toEqual([]);
      await page.goto("/#prefs-sync-advanced");
      await expect(page.getByRole("switch", { name: "Fast start (beta)" })).toBeChecked();
      // und wieder aus: nach dem Neustart wie früher
      await page.getByRole("switch", { name: "Fast start (beta)" }).click();
      await page.reload();
      await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
      expect((await info()).partial).toBe(false);
    });
  }
}

// Release 24.12.2026: MIT, BSD und Apache verlangen den Lizenztext beim Programm. Der Build legt ihn bei, About zeigt ihn.
test("About: „Show licenses“ zeigt die Lizenztexte der eingebauten Pakete", async ({ page }) => {
  await page.goto("/#prefs-about");
  await page.getByRole("button", { name: "Show licenses" }).click();
  const dialog = page.getByTestId("licenses-dialog");
  await expect(dialog).toContainText("Permission is hereby granted");
  await expect(dialog).toContainText(/react \d+\./);
  for (const [width, height] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
    await page.setViewportSize({ width, height });
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await expect(dialog.getByRole("button", { name: "Close" }).last()).toBeInViewport();
      if (process.env.BASED_SCREENSHOTS) await page.waitForTimeout(300); // Farbwechsel abwarten
      if (process.env.BASED_SCREENSHOTS) await page.screenshot({ path: `../../docs/design/screens/web-licenses-${theme}-${width}.png` });
    }
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

// Elijá, 24.12.2026: „Ich finde, dass manche Sachen in den Einstellungen sehr unübersichtlich sind“; 25.12.2026: „bitte die
// Einstellungen krass überarbeiten“. Jede Seite: in jeder Größe nichts über dem Rand, höchstens etwa zwei Fensterhöhen,
// keine Kästen um Gruppen, alle Linien gleich lang und bündig mit dem Titel.
const LAYOUT_PAGES = ["overview", "workspace", "sync", "sync-advanced", "account", "agents", "agent-privacy", "agent-work", "agent-skills", "ai-apps", "appearance", "sidebar", "editor", "meetings", "about", "diagnostics"];
for (const theme of ["light", "dark"] as const) {
  test(`Aufbau: jede Seite kurz, ohne Kästen, Linien bündig mit dem Titel (${theme})`, async ({ page, browserName }) => {
    test.setTimeout(120_000);
    await page.addInitScript((t) => {
      localStorage.setItem("based.ai.enabled", "true");
      if (!localStorage.getItem("based.appearance")) localStorage.setItem("based.appearance", JSON.stringify({ theme: t }));
    }, theme);
    await open(page, "prefs-overview");
    for (const [w, h] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
      await page.setViewportSize({ width: w, height: h });
      for (const id of LAYOUT_PAGES) {
        await page.evaluate((x) => { location.hash = "#prefs-" + x; }, id);
        await expect(page.getByTestId("settings-page")).toHaveAttribute("data-page", id);
        await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
        await expect(nav(page).locator("[aria-current]")).toHaveCount(1);
        const m = await page.evaluate(() => {
          const el = document.querySelector<HTMLElement>("[data-testid=settings-page]")!;
          let scroller: HTMLElement | null = el;
          while (scroller && !(scroller.scrollHeight > scroller.clientHeight + 1 && getComputedStyle(scroller).overflowY !== "visible")) scroller = scroller.parentElement;
          const title = el.querySelector("h1")!.getBoundingClientRect().left;
          const lines = [...el.querySelectorAll<HTMLElement>(".settings-group > *, .settings-links, .settings-links > *")].filter((e) => e.offsetWidth && parseFloat(getComputedStyle(e).borderTopWidth) > 0);
          return {
            height: el.getBoundingClientRect().height,
            wide: document.documentElement.scrollWidth > innerWidth || (scroller ? scroller.scrollWidth > scroller.clientWidth + 1 : false),
            lines: [...new Set(lines.map((e) => `${Math.round(e.getBoundingClientRect().left - title)}+${Math.round(e.getBoundingClientRect().width)}`))],
            boxes: [...el.querySelectorAll(".settings-group")].filter((g) => getComputedStyle(g).borderLeftWidth !== "0px" || getComputedStyle(g).backgroundColor !== "rgba(0, 0, 0, 0)").length,
          };
        });
        expect(m.wide, `${id} läuft bei ${w} nicht über den Rand`).toBe(false);
        expect(m.height, `${id} bei ${w}×${h}: höchstens zwei Fensterhöhen`).toBeLessThanOrEqual(2 * h + 400);
        expect(m.boxes, `${id}: keine Kästen`).toBe(0);
        expect(m.lines, `${id} bei ${w}: eine Linienlänge, bündig mit dem Titel`).toHaveLength(1);
        expect(m.lines[0], `${id} bei ${w}`).toMatch(/^0\+/);
        if (browserName === "chromium" && process.env.BASED_SCREENSHOTS && ["overview", "sync", "sync-advanced", "agents", "agent-work", "sidebar"].includes(id)) {
          await page.mouse.move(0, 0);
          await page.screenshot({ path: `../../docs/design/screens/web-settings-clear-${id}-${theme}-${w}.png` });
        }
      }
    }
  });
}

test("Übersicht: Theme mit Vorschau, Freigabe und Wege wirken sofort und führen zur Seite", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("based.ai.enabled", "true"));
  await open(page, "prefs");
  const settings = page.getByTestId("settings-page");
  await expect(settings).toHaveAttribute("data-page", "overview");
  await settings.getByRole("radio", { name: "Dark", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  // Die Vorschauen zeigen ihr eigenes Bild, egal was gerade gilt, und werden nicht beschnitten.
  const panes = await settings.locator(".theme-choice .astryx-segmented-control-item").evaluateAll((items) => items.map((item) => {
    const thumb = item.querySelector(".theme-thumb")!, box = thumb.getBoundingClientRect(), out = item.getBoundingClientRect();
    return { colors: [...thumb.querySelectorAll(".theme-pane")].map((p) => getComputedStyle(p).backgroundColor).join(" "), inside: box.width > 60 && box.height > 40 && box.top >= out.top && box.bottom <= out.bottom };
  }));
  expect(new Set(panes.map((p) => p.colors)).size).toBe(3);
  expect(panes.every((p) => p.inside)).toBe(true);

  await page.getByTestId("overview-permission").click();
  await page.getByRole("menuitem", { name: /Plan first/ }).click();
  await nav(page).getByRole("button", { name: "Models", exact: true }).click();
  await expect(page.getByTestId("ai-settings").getByRole("button", { name: /Plan first/ })).toBeVisible();

  // Ohne Modell sagt die Übersicht, was fehlt, und führt hin.
  await nav(page).getByRole("button", { name: "Overview", exact: true }).click();
  await page.getByTestId("settings-needs").getByRole("button", { name: /Choose a model/ }).click();
  await expect(settings).toHaveAttribute("data-page", "agents");
  await nav(page).getByRole("button", { name: "Overview", exact: true }).click();
  await page.getByTestId("settings-open-overview-sync").click();
  await expect(settings).toHaveAttribute("data-page", "sync");
});

test("Alte Adressen öffnen die Seite, auf der ihr Abschnitt jetzt steht, und rollen dorthin", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await page.addInitScript(() => localStorage.setItem("based.ai.enabled", "true"));
  await open(page, "prefs-overview");
  for (const [id, host, section] of [["import", "workspace", "import"], ["language", "editor", "language"], ["billing", "about", "billing"], ["agent-memories", "agent-skills", "brain-memories"], ["notify-device", "notifications", "notify-device"]] as const) {
    await page.evaluate((x) => { location.hash = "#prefs-" + x; }, id);
    await expect(page.getByTestId("settings-page"), id).toHaveAttribute("data-page", host);
    await expect(page.locator(`[data-testid^="settings-section-"]:focus`), `${id} → ${section}`).toBeInViewport();
  }
});

test("Agents: Regeln und Budget stehen mit ihrem „Save“ in einer Karte; Background work ist eine Karte wie die anderen", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("based.ai.enabled", "true"));
  await open(page, "prefs-agent-work");
  const s = page.getByTestId("agent-settings");
  await expect(s).toBeVisible();
  const card = s.locator(":scope > *").filter({ has: page.getByRole("textbox", { name: "Rules" }) });
  await expect(card).toHaveCount(1);
  await expect(card.getByRole("spinbutton", { name: "Monthly budget" })).toBeVisible();
  await expect(card.getByRole("button", { name: "Save" })).toBeVisible();
  const colors = await page.evaluate(() => {
    const bg = (el: Element | null) => (el ? getComputedStyle(el).backgroundColor : "");
    return [bg(document.querySelector(".background-work")), "rgba(0, 0, 0, 0)"];
  });
  expect(colors[0], "keine eigene graue Fläche").toBe(colors[1]);
});

// Elijá, 24.12.2026: „So, wo ist denn der Based MCP?“, „Idea Filling, das verstehe ich irgendwie nicht so ganz“,
// „Sync und Connect … so unfassbar viel Zeug in den Einstellungen“. Die Seite heißt „Based MCP“ und verbindet nur Apps;
// Ideen-Ablage und Suche stehen bei Models; „This computer“ zeigt vorn keinen Terminal-Befehl und keine Ordner mehr.
test("Based MCP verbindet nur Apps; Ideen und Suche stehen bei Models; Sync & server ohne Terminal und Ordner", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("based.ai.enabled", "true"));
  await open(page, "prefs-ai-apps");
  await expect(navRow(page, "Based MCP")).toHaveAttribute("aria-current", "true");
  await expect(page.getByRole("heading", { name: "Based MCP", level: 1 })).toBeVisible();
  const mcp = page.getByTestId("settings-page");
  await expect(mcp.getByRole("button", { name: "Connect…" })).toBeVisible();
  await expect(mcp.getByRole("button", { name: "Set up filing" })).toHaveCount(0);
  await expect(mcp.getByText("Search by meaning")).toHaveCount(0);
  await page.evaluate(() => { location.hash = "#prefs-agents"; });
  const section = page.getByTestId("settings-section-ideas-search");
  await expect(section.getByText("File ideas automatically")).toBeVisible();
  await expect(section.getByText("Search by meaning")).toBeVisible();
  // Die Suche der Einstellungen findet die Seite unter „MCP“.
  await page.getByRole("searchbox", { name: "Search settings" }).fill("MCP");
  await expect(page.getByTestId("settings-results").getByRole("button", { name: /Based MCP/ }).first()).toBeVisible();
  await page.getByRole("searchbox", { name: "Search settings" }).fill("");
  await page.evaluate(() => {
    (globalThis as unknown as { __basedLocalServerTest: (patch: unknown) => void }).__basedLocalServerTest({ status: "running", enabled: true, url: "http://127.0.0.1:47821", tailnet: false, cli: { installed: false, busy: false } });
    location.hash = "#prefs-sync";
  });
  const computer = page.getByTestId("settings-section-local-server");
  await expect(computer.getByText("AI apps (Based MCP)")).toBeVisible();
  await expect(computer.getByText("Terminal command", { exact: true })).toHaveCount(0);
  await expect(computer.getByText("Connected folders")).toHaveCount(0);
  await expect(page.getByTestId("settings-page").locator(".settings-row").getByText("Status", { exact: true })).toHaveCount(1);
  await page.getByTestId("settings-open-sync-advanced").click();
  await expect(page.getByTestId("settings-section-computer-tools").getByText("Terminal command", { exact: true })).toBeVisible();
});
