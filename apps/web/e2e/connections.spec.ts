// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

// Verbindungen (Elija 11.12.2026): eine Liste für Kalender, Werkzeuge der Agenten und KI-Anbieter mit Suche und den
// Zuständen connected / paused / not connected. Kalender verbinden und der Weg bis zur Startseite stehen in
// calendar.spec.ts, ein MCP-Server bis in den Chat in mcp.spec.ts; hier: die Liste als Ganzes, die Suche, ein
// KI-Anbieter, lange Namen, die drei Fenstergrößen in hell und dunkel.
// Fotos (BASED_SCREENSHOTS=1): docs/design/screens/web-connections-<zustand>-<theme>-<breite>.png.

const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }];
const LONG = "Team calendar with a very long name that has to be cut off at the edge of the row instead of pushing the buttons out";

async function open(page: Page, hash = "#prefs-connections") {
  await page.goto("/" + hash);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("connections")).toBeVisible();
  await page.evaluate((long) => {
    const ics = (name: string) => `BEGIN:VCALENDAR\r\nX-WR-CALNAME:${name}\r\nBEGIN:VEVENT\r\nUID:1\r\nSUMMARY:Standup\r\nDTSTART:20300101T100000\r\nDTEND:20300101T103000\r\nEND:VEVENT\r\nEND:VCALENDAR`;
    (globalThis as unknown as { __based: { calendarICS?: (u: string) => Promise<string> } }).__based.calendarICS = async (u) => ics(u.includes("long") ? long : "Work");
  }, LONG);
}

async function shoot(page: Page, browserName: string, name: string) {
  if (process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium") return;
  await page.mouse.move(0, 0);
  await page.waitForTimeout(400); // Einblendung (180 ms) abwarten
  await page.screenshot({ path: `../../docs/design/screens/web-connections-${name}.png` });
}

async function addCalendar(page: Page, offer: string, url: string) {
  await page.getByRole("button", { name: `Connect ${offer}` }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Calendar link").fill(url);
  await dialog.getByRole("button", { name: "Connect calendar" }).click();
  await expect(dialog).toHaveCount(0);
}

for (const theme of ["light", "dark"] as const) {
  test(`Verbindungen: leer, gefüllt, Suche, Anbieter, drei Größen (${theme})`, async ({ page, browserName }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize(SIZES[0]!);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await open(page);
    const list = page.getByTestId("connections");

    // Leer: ein Satz, was hierher kommt, und darunter gleich, was sich verbinden lässt
    await expect(page.getByTestId("connections-count")).toHaveText("No connections yet");
    await expect(page.getByTestId("connections-empty")).toContainText("Nothing is connected yet.");
    const offers = page.getByTestId("connections-available");
    for (const name of ["Google Calendar", "iCloud Calendar", "Other calendar", "GitHub", "Linear", "Custom MCP server", "Anthropic", "OpenAI", "Claude plan", "ChatGPT"]) {
      await expect(offers.getByRole("listitem", { name, exact: true })).toBeVisible();
    }
    await shoot(page, browserName, `empty-${theme}-1280`);

    // Zwei Kalender (einer mit sehr langem Namen) und ein KI-Anbieter mit eigenem Schlüssel
    await addCalendar(page, "Google Calendar", "https://calendar.test/work.ics");
    await addCalendar(page, "Other calendar", "https://calendar.test/long.ics");
    await page.getByRole("button", { name: "Connect Anthropic" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("button", { name: "Save" })).toBeDisabled();
    await dialog.getByLabel("API key").fill("sk-test-key");
    await dialog.getByLabel("Models").fill("model-a, model-b");
    await shoot(page, browserName, `dialog-${theme}-1280`);
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(page.getByTestId("connections-message")).toHaveText("Anthropic is connected.");
    const anthropic = page.getByTestId("connections-models").getByRole("listitem", { name: "Anthropic" });
    await expect(anthropic.getByTestId("connection-state")).toHaveText("Connected");
    await expect(anthropic.getByTestId("connection-detail")).toHaveText("api.anthropic.com · 2 models · in use");
    // Der Schlüssel steht nirgends; der Anbieter ist nicht mehr unter „Add a connection“
    await expect(list.getByText("sk-test-key")).toHaveCount(0);
    await expect(offers.getByRole("listitem", { name: "Anthropic", exact: true })).toHaveCount(0);
    await expect(page.getByTestId("connections-count")).toHaveText("3 connections");

    // Drei Größen: kein waagrechter Rollbalken, lange Namen gekürzt (ganz im Tooltip), Bedienung nie gequetscht
    for (const size of SIZES) {
      await page.setViewportSize(size);
      await page.waitForTimeout(300);
      await page.getByRole("searchbox", { name: "Search connections" }).scrollIntoViewIfNeeded();
      await page.getByRole("heading", { level: 1, name: "Connections" }).scrollIntoViewIfNeeded();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      const long = list.getByTestId("connection").filter({ hasText: "Team calendar" });
      const box = (await long.boundingBox())!;
      const name = long.locator("strong");
      await expect(name).toHaveAttribute("data-tip", LONG.slice(0, 80)); // Namen sind höchstens 80 Zeichen lang
      if (size.width === 900) expect(await name.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
      expect((await name.boundingBox())!.width).toBeGreaterThan(120);
      const manage = (await long.getByRole("button", { name: "Manage" }).boundingBox())!;
      expect(manage.x + manage.width).toBeLessThanOrEqual(box.x + box.width + 1);
      expect(manage.width).toBeGreaterThan(80);
      expect(manage.height).toBeGreaterThanOrEqual(28);
      await shoot(page, browserName, `list-${theme}-${size.width}`);
    }
    await page.setViewportSize(SIZES[0]!);

    // Menü einer Zeile: dasselbe Menü wie überall, Entfernen abgesetzt
    await anthropic.getByRole("button", { name: "Manage" }).click();
    await expect(page.getByRole("menuitem", { name: "Edit…" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Remove" })).toBeVisible();
    await shoot(page, browserName, `menu-${theme}-1280`);
    await page.keyboard.press("Escape");

    // Suche filtert Verbundenes und Verbindbares zugleich
    const search = page.getByRole("searchbox", { name: "Search connections" });
    await search.fill("calendar");
    await expect(list.getByTestId("connection")).toHaveCount(2);
    await expect(page.getByTestId("connections-models")).toHaveCount(0);
    await expect(offers.getByTestId("connection-offer")).toHaveCount(6); // drei Kalender-Abos, iCloud und CalDAV schreibend, „Email (IMAP)“ (Gruppe „Mail & calendar“)
    await search.fill("gpt");
    await expect(list.getByTestId("connection")).toHaveCount(0);
    await expect(offers.getByTestId("connection-offer")).toHaveText([/OpenAI/, /ChatGPT/]);
    await search.fill("zzzz");
    await expect(page.getByTestId("connections-no-results")).toContainText("Nothing matches “zzzz”.");
    await shoot(page, browserName, `no-results-${theme}-1280`);
    await search.fill("");
    await expect(list.getByTestId("connection")).toHaveCount(3);

    // Anbieter entfernen fragt nach; danach lässt er sich wieder verbinden
    await anthropic.getByRole("button", { name: "Manage" }).click();
    await page.getByRole("menuitem", { name: "Remove" }).click();
    const confirm = page.getByRole("alertdialog");
    await expect(confirm).toContainText("Remove Anthropic?");
    await confirm.getByRole("button", { name: "Remove" }).click();
    await expect(anthropic).toHaveCount(0);
    await expect(offers.getByRole("listitem", { name: "Anthropic", exact: true })).toBeVisible();
    expect(errors).toEqual([]);
  });
}

test("Verbindungen: alter Link „Connected accounts“ führt hierher; ohne Maus bedienbar", async ({ page }) => {
  await open(page, "#prefs-my-connections");
  await expect(page.getByTestId("settings-page")).toHaveAttribute("data-page", "connections");
  // Tab aus dem Suchfeld erreicht den ersten „Connect“-Knopf, Enter öffnet den Dialog, Escape schließt ihn wieder
  await page.getByRole("searchbox", { name: "Search connections" }).focus();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Connect Google Calendar" })).toBeFocused();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Calendar link")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  // höchstens ein Fokusrahmen
  expect(await page.evaluate(() => document.querySelectorAll(":focus-visible").length)).toBeLessThanOrEqual(1);
});

// Neue Hülle (11.12.2026): „Connections“ ist ein eigener Bereich in der Icon-Leiste – dieselbe Liste mit eigenem Kopf.
for (const theme of ["light", "dark"] as const) {
  test(`Verbindungen als Bereich der Icon-Leiste: Kopf, Liste, drei Größen (${theme})`, async ({ page, browserName }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize(SIZES[0]!);
    await page.goto("/");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await page.getByTestId("rail").getByRole("button", { name: "Connections", exact: true }).click();
    await expect(page).toHaveURL(/#connections$/);
    const screen = page.getByTestId("connections-screen");
    await expect(screen.getByRole("heading", { level: 1, name: "Connections" })).toBeVisible();
    await expect(screen.getByTestId("connections-count")).toHaveText("No connections yet");
    await open(page, "#connections");
    await addCalendar(page, "Google Calendar", "https://calendar.test/work.ics");
    await addCalendar(page, "Other calendar", "https://calendar.test/long.ics");
    await expect(screen.getByTestId("connections-count")).toHaveText("2 connections");
    for (const size of SIZES) {
      await page.setViewportSize(size);
      await page.waitForTimeout(300);
      await screen.getByRole("heading", { level: 1, name: "Connections" }).scrollIntoViewIfNeeded();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      // Kopf, Suche und die erste Verbindung stehen ohne Rollen im Fenster; nichts ragt aus der Liste
      await expect(screen.getByRole("searchbox", { name: "Search connections" })).toBeInViewport({ ratio: 1 });
      const first = screen.getByTestId("connection").first();
      await expect(first).toBeInViewport({ ratio: 1 });
      const row = (await first.boundingBox())!;
      const manage = (await first.getByRole("button", { name: "Manage" }).boundingBox())!;
      expect(manage.x + manage.width).toBeLessThanOrEqual(row.x + row.width + 1);
      expect(manage.width).toBeGreaterThan(80);
      await shoot(page, browserName, `area-${theme}-${size.width}`);
    }
    // Der Tab trägt Namen und Icon des Bereichs; Neuladen bleibt hier
    await page.reload();
    await expect(page.getByTestId("connections-screen")).toBeVisible();
  });
}

// Elija 11.12.2026: alles ohne Maus. j/k (oder Pfeile) wandern durch die Liste, Enter öffnet, p hält an, r verbindet
// neu, ⌫ entfernt mit Rückfrage, / springt in die Suche, Esc löst die Auswahl – dieselben Tasten wie in Home.
test("Verbindungen nur mit der Tastatur: verbinden, anhalten, fortsetzen, suchen, entfernen", async ({ page, browserName }) => {
  await page.setViewportSize(SIZES[0]!);
  await open(page, "#connections");
  const screen = page.getByTestId("connections-screen");
  const current = screen.locator('[aria-current="true"]');
  await expect(screen.getByTestId("connections-keys")).toContainText("move");

  // j wählt die erste Zeile, Enter öffnet deren Dialog; der Fokus steht im ersten Feld, Enter schickt ab
  await page.keyboard.press("j");
  await expect(current).toHaveAttribute("aria-label", "Google Calendar");
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Calendar link")).toBeFocused();
  await page.keyboard.type("https://calendar.test/work.ics");
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  const work = screen.getByTestId("connection");
  await expect(work).toHaveAttribute("data-state", "connected");

  // Die neue Verbindung steht oben: j wählt sie, p hält an, p setzt fort, r holt neu
  await page.keyboard.press("Escape");
  await page.keyboard.press("j");
  await expect(current).toHaveAttribute("aria-label", "Work");
  await shoot(page, browserName, "keys-light-1280");
  await page.keyboard.press("p");
  await expect(work).toHaveAttribute("data-state", "paused");
  await page.keyboard.press("p");
  await expect(work).toHaveAttribute("data-state", "connected");
  await page.keyboard.press("r");
  await expect(work).toHaveAttribute("data-state", "connected");
  // gewählt ist eine Fläche, kein Rahmen: höchstens ein Fokusrahmen auf dem Bildschirm
  expect(await page.evaluate(() => document.querySelectorAll(":focus-visible").length)).toBeLessThanOrEqual(1);

  // Pfeile gehen genauso; am Ende der Liste bleibt die Auswahl stehen
  await page.keyboard.press("ArrowDown");
  await expect(current).toHaveAttribute("aria-label", "Google Calendar");
  await page.keyboard.press("k");
  await expect(current).toHaveAttribute("aria-label", "Work");
  await page.keyboard.press("k");
  await expect(current).toHaveAttribute("aria-label", "Work");

  // Aus der Suche (die Taste „/“ gehört der Hülle) geht ↓ in die Treffer; Esc leert das Feld
  const search = screen.getByRole("searchbox", { name: "Search connections" });
  await search.focus();
  await page.keyboard.type("linear");
  await page.keyboard.press("ArrowDown");
  await expect(current).toHaveAttribute("aria-label", "Linear");
  await search.focus();
  await page.keyboard.press("Escape");
  await expect(search).toHaveValue("");
  await page.keyboard.press("Escape");

  // ⌫ entfernt erst nach Rückfrage; Esc bricht ab, Enter bestätigt
  await page.keyboard.press("j");
  await page.keyboard.press("Backspace");
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("Remove Work?");
  await page.keyboard.press("Escape");
  await expect(confirm).toHaveCount(0);
  await expect(work).toHaveCount(1);
  await page.keyboard.press("Backspace");
  await confirm.getByRole("button", { name: "Remove" }).focus();
  await page.keyboard.press("Enter");
  await expect(work).toHaveCount(0);
  // Die Rückfrage schließt, sobald das Entfernen fertig ist; bis dahin gehören die Tasten ihr.
  await expect(confirm).toHaveCount(0);
  // End und Home springen ans Ende und an den Anfang
  await page.keyboard.press("End");
  await expect(current).toHaveAttribute("data-testid", "connection-offer");
  await page.keyboard.press("Home");
  await expect(current).toHaveAttribute("aria-label", "Google Calendar");
  await page.keyboard.press("Escape");
  // Esc löst die Auswahl
  await page.keyboard.press("j");
  await expect(current).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(current).toHaveCount(0);
});
