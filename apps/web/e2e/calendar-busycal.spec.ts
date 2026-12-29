// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kalender mit der Bedienung von BusyCal (Elija 22.12.2026): Quick Entry als Zeile mit Vorschau, Sprung zu einem Datum,
// eigene Zahl von Tagen und Wochen, Blättern um einen Tag, Duplizieren mit ⌘D.
// Fotos (BASED_SCREENSHOTS=1, Chromium): test-results/screens/web-calendar-quick-<zustand>-<theme>-<breite>.png.
import { expect, type Page } from "@playwright/test";
import { test } from "./replay/fixture.js";

const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }];

async function openCalendar(page: Page) {
  await page.goto("/#calendar");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("area-topbar").getByRole("button", { name: "New event" })).toBeEnabled();
  return page.getByTestId("calendar-screen");
}
const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

for (const theme of ["light", "dark"] as const) {
  test(`Quick Entry reads a sentence, shows what it understood and creates the event (${theme})`, async ({ page, browserName }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize(SIZES[0]!);
    const screen = await openCalendar(page);
    await screen.getByTestId("calendar-quick-toggle").click();
    const quick = screen.getByTestId("calendar-quick");
    const field = quick.getByRole("textbox", { name: "Quick entry" });
    const preview = screen.getByTestId("calendar-quick-preview");
    await expect(field).toBeFocused();
    await expect(quick.getByRole("button", { name: /^Add/ })).toBeDisabled();
    // Ein paar Termine, damit die Fotos den Kalender in Gebrauch zeigen.
    for (const line of ["Standup every weekday 9:30 [15m]", "Design review tomorrow 14:00-15:30 @ Studio", "Offsite in 3 days allday", "Dentist in 2 days 8:30 [45m]"]) {
      await field.fill(line);
      await field.press("Enter");
      await expect(field).toHaveValue("");
    }
    await expect(screen.locator(".cal-event", { hasText: "Design review" })).toHaveCount(1);
    await field.fill("Lunch with Joe tomorrow 12:00 [45m] at Cafe Blue");
    await expect(preview).toContainText("Lunch with Joe");
    await expect(preview).toContainText("12:00 – 12:45");
    await expect(preview).toContainText("Cafe Blue");
    await expect(preview).toContainText("Based");
    // Kein Fenster: die Zeile steht in der Seite.
    await expect(page.getByRole("dialog")).toHaveCount(0);
    for (const size of SIZES) {
      await page.setViewportSize(size);
      expect(await noSideScroll(page)).toBe(true);
      await expect(quick.getByRole("button", { name: /^Add/ })).toBeInViewport();
      if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium")
        await page.screenshot({ path: `test-results/screens/web-calendar-quick-preview-${theme}-${size.width}.png` });
    }
    await page.setViewportSize(SIZES[0]!);
    await field.press("Enter");
    await expect(field).toHaveValue("");
    const made = screen.locator(".cal-event", { hasText: "Lunch with Joe" });
    await expect(made).toHaveCount(1);
    await expect(made).toHaveAttribute("data-selected", "true");
    await expect(made).toContainText("12:00 – 12:45");
    await expect(made).toContainText("Cafe Blue");

    // Nur ein Datum: Enter springt dorthin, es entsteht kein Termin.
    const period = screen.locator(".cal-period");
    const before = await period.textContent();
    await field.fill("in 3 weeks");
    await expect(preview).toContainText("Go to");
    await expect(quick.getByRole("button", { name: /^Go/ })).toBeEnabled();
    if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium")
      await page.screenshot({ path: `test-results/screens/web-calendar-quick-jump-${theme}-1280.png` });
    await field.press("Enter");
    await expect(period).not.toHaveText(before!);
    await expect(made).toHaveCount(0);

    // Ein Kalender, den es nicht gibt, wird gesagt und nichts angelegt.
    await field.fill("Call Tuesday 10:00 /nowhere");
    await expect(preview.getByRole("alert")).toContainText("No calendar matches");
    await expect(quick.getByRole("button", { name: /^Add/ })).toBeDisabled();
    await field.press("Escape");
    await expect(quick).toHaveCount(0);
  });
}

test("Week shows a chosen number of days, Mod+Alt+Arrow moves one day, month shows a chosen number of weeks", async ({ page, browserName }) => {
  await page.addInitScript(() => {
    localStorage.setItem("based.calendar.days", "3");
    localStorage.setItem("based.calendar.weeks", "2");
    localStorage.setItem("based.calendar.view", JSON.stringify("week"));
  });
  await page.setViewportSize(SIZES[0]!);
  const screen = await openCalendar(page);
  await expect(screen.locator(".cal-hours")).toHaveCount(3);
  const first = screen.locator(".cal-day").first();
  const today = await first.textContent();
  await screen.locator(".cal-body").focus();
  await page.keyboard.press("ControlOrMeta+Alt+ArrowRight");
  await expect(first).not.toHaveText(today!);
  await page.keyboard.press("ControlOrMeta+Alt+ArrowLeft");
  await expect(first).toHaveText(today!);
  // Die Pfeile der Leiste blättern um die ganze Länge.
  await screen.getByRole("button", { name: "Next 3 days" }).click();
  await expect(first).not.toHaveText(today!);
  await page.keyboard.press("t");
  await expect(first).toHaveText(today!);
  if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium")
    await page.screenshot({ path: "test-results/screens/web-calendar-three-days-light-1280.png" });

  await page.keyboard.press("m");
  await expect(screen.locator(".cal-date")).toHaveCount(14);
  await expect(screen.getByRole("button", { name: "Next 2 weeks" })).toBeVisible();
  if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium")
    await page.screenshot({ path: "test-results/screens/web-calendar-two-weeks-light-1280.png" });
});

test("Mod+D duplicates the selected event and Q opens Quick Entry", async ({ page }) => {
  await page.setViewportSize(SIZES[0]!);
  const screen = await openCalendar(page);
  await screen.locator(".cal-body").focus();
  await page.keyboard.press("q");
  const field = screen.getByRole("textbox", { name: "Quick entry" });
  await expect(field).toBeFocused();
  await field.fill("Review tomorrow 15:00");
  await field.press("Enter");
  const chips = screen.locator(".cal-event", { hasText: "Review" });
  await expect(chips).toHaveCount(1);
  await field.press("Escape");
  await expect(screen.locator(".cal-body")).toBeFocused();
  await expect(chips).toHaveAttribute("data-selected", "true");
  await page.keyboard.press("ControlOrMeta+d");
  await expect(chips).toHaveCount(2);
  await expect(page.getByTestId("calendar-toast")).toContainText("Event duplicated");
  // ⌘Z nimmt erst das Duplikat, dann den angelegten Termin zurück; ⇧⌘Z holt ihn wieder.
  await page.keyboard.press("ControlOrMeta+z");
  await expect(chips).toHaveCount(1);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(chips).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(chips).toHaveCount(1);
});

test("Returning to Today does not select a previously hidden quick entry", async ({ page }) => {
  // Wednesday. The Saturday entry cannot be selected while weekends are hidden.
  await page.clock.setFixedTime(new Date(2026, 2, 4, 12));
  await page.addInitScript(() => localStorage.setItem("based.calendar.view", JSON.stringify("week")));
  await page.setViewportSize(SIZES[0]!);
  const screen = await openCalendar(page);
  await screen.locator(".cal-body").focus();
  await page.keyboard.press("h");
  await expect(screen.locator(".cal-hours")).toHaveCount(5);
  await page.keyboard.press("q");
  const field = screen.getByRole("textbox", { name: "Quick entry" });
  await field.fill("Workshop in 3 days 14:00 [30m]");
  await field.press("Enter");
  await expect(field).toHaveValue("");
  await field.press("Escape");
  await page.keyboard.press("]");
  const today = screen.getByRole("button", { name: /^Today/ });
  await expect(today).toBeEnabled();
  await page.keyboard.press("t");
  await expect(today).toBeDisabled();
  await page.keyboard.press("h");
  const workshop = screen.locator(".cal-event", { hasText: "Workshop" });
  await expect(workshop).toHaveCount(1);
  await expect(workshop).not.toHaveAttribute("data-selected", "true");
  await expect(screen.getByRole("region", { name: "Selected event" })).toHaveCount(0);
  await screen.locator(".cal-body").focus();
  await page.keyboard.press("j");
  await expect(workshop).toHaveAttribute("data-selected", "true");
});

test("Keys sit on the buttons: Today shows T, the selected event shows Enter and Backspace, Backspace deletes with undo", async ({ page, browserName }) => {
  await page.setViewportSize(SIZES[0]!);
  const screen = await openCalendar(page);
  await page.keyboard.press("q");
  const field = screen.getByRole("textbox", { name: "Quick entry" });
  for (const line of ["Standup tomorrow 9:30 [15m]", "Design review tomorrow 14:00-15:30 @ Studio", "Lunch with Ana in 2 days 12-1 at Roma", "Offsite in 3 days allday"]) {
    await field.fill(line);
    await field.press("Enter");
    await expect(field).toHaveValue("");
  }
  await field.press("Escape");
  await page.keyboard.press("]");
  const today = screen.getByRole("button", { name: /^Today/ });
  await expect(today).toContainText("T");
  await expect(today).toBeEnabled();
  await page.keyboard.press("t");
  await expect(today).toBeDisabled();

  await screen.locator(".cal-body").focus();
  await page.keyboard.press("j");
  const strip = screen.getByRole("region", { name: "Selected event" });
  await expect(strip.getByRole("button", { name: /^Open/ })).toBeVisible();
  await expect(strip.getByRole("button", { name: /^Delete/ })).toBeVisible();
  for (const size of SIZES) {
    await page.setViewportSize(size);
    expect(await noSideScroll(page)).toBe(true);
    await expect(strip.getByRole("button", { name: /^Open/ })).toBeInViewport();
    if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium")
      await page.screenshot({ path: `test-results/screens/web-calendar-selected-light-${size.width}.png` });
  }
  await page.setViewportSize(SIZES[0]!);
  const picked = await strip.locator("strong").textContent();
  const chip = screen.locator(".cal-event", { hasText: picked! });
  await expect(chip).toHaveCount(1);
  await page.keyboard.press("Backspace");
  await expect(chip).toHaveCount(0);
  // Kein Fenster, und Undo holt den Termin zurück.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(chip).toHaveCount(1);
  if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") {
    for (const [key, name] of [["d", "day"], ["l", "list"], ["m", "month"]] as const) {
      await screen.locator(".cal-body").focus();
      await page.keyboard.press(key);
      await page.screenshot({ path: `test-results/screens/web-calendar-view-${name}-light-1280.png` });
    }
  }
});

test("Views on 1 to 5, plus and minus change the days or weeks shown, H hides weekends", async ({ page, browserName }) => {
  await page.addInitScript(() => localStorage.setItem("based.calendar.view", JSON.stringify("week")));
  await page.setViewportSize(SIZES[0]!);
  const screen = await openCalendar(page);
  await screen.locator(".cal-body").focus();
  const tab = (name: string) => screen.getByRole("radio", { name, exact: true });
  // Wie BusyCal ⌘1–5: Tag, Woche, Monat, Jahr, Liste.
  for (const [key, name] of [["1", "Day"], ["3", "Month"], ["4", "Year"], ["5", "List"], ["2", "Week"]] as const) {
    await page.keyboard.press(key);
    await expect(tab(name)).toBeChecked();
  }
  const columns = screen.locator(".cal-hours");
  await expect(columns).toHaveCount(7);
  // Minus und Plus: ein Tag weniger, ein Tag mehr; sieben Tage sind wieder „One week“.
  await page.keyboard.press("-");
  await expect(columns).toHaveCount(6);
  await page.keyboard.press("-");
  await expect(columns).toHaveCount(5);
  await page.keyboard.press("+");
  await page.keyboard.press("+");
  await expect(columns).toHaveCount(7);
  expect(await page.evaluate(() => localStorage.getItem("based.calendar.days"))).toBe("0");
  for (let i = 0; i < 9; i++) await page.keyboard.press("+");
  await expect(columns).toHaveCount(14);
  for (let i = 0; i < 7; i++) await page.keyboard.press("-");
  await expect(columns).toHaveCount(7);
  // E blendet Samstag und Sonntag aus: fünf Spalten, keine heißt Sat oder Sun.
  await page.keyboard.press("h");
  await expect(columns).toHaveCount(5);
  await expect(screen.locator(".cal-day").filter({ hasText: /Sat|Sun/ })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") {
    await page.screenshot({ path: "test-results/screens/web-calendar-workweek-light-1280.png" });
  }
  await page.keyboard.press("h");
  await expect(columns).toHaveCount(7);
  // Monat: Plus und Minus ändern die Wochen.
  await page.keyboard.press("3");
  const rows = screen.locator(".cal-date");
  await page.keyboard.press("-");
  await expect(rows).toHaveCount(35);
  await page.keyboard.press("-");
  await expect(rows).toHaveCount(28);
});

// Elija, 24.12.2026 (Anruf): „ich kann im Kalender nicht über Tage hinweg mit der Maus Events schedulen … ich kann das
// nicht länger ziehen … nicht Freitag, Samstag, Sonntag oben entlang ziehen.“ Wie in BusyCal: aufziehen über Spalten,
// am unteren Rand in den nächsten Tag verlängern, in der Ganztagszeile über Tage ziehen.
test("Mouse: drag across days in the grid and in the all-day row, stretch an event into the next day", async ({ page, browserName }) => {
  test.slow();
  await page.addInitScript(() => localStorage.setItem("based.calendar.view", JSON.stringify("week")));
  await page.setViewportSize(SIZES[0]!);
  const screen = await openCalendar(page);
  const columns = screen.locator(".cal-hours");
  await expect(columns).toHaveCount(7);
  const box = async (i: number, of = columns) => (await of.nth(i).boundingBox())!;
  const save = async (title: string) => {
    await page.getByRole("textbox", { name: "Title" }).fill(title);
    await page.getByRole("textbox", { name: "Title" }).press("Enter");
  };

  // 1. Im Raster von Spalte 2 bis Spalte 4 ziehen: die Auswahl steht in drei Spalten, der Termin danach auch.
  // Die Spalten sind höher als das Fenster: gezogen wird im sichtbaren Teil unter dem Kopf.
  const top = await screen.locator(".cal-grid-head").evaluate((el) => el.getBoundingClientRect().bottom);
  const a = await box(1), c = await box(3);
  await page.mouse.move(a.x + a.width / 2, top + 40);
  await page.mouse.down();
  await page.mouse.move(c.x + c.width / 2, top + 120, { steps: 6 });
  await expect(screen.getByTestId("calendar-selection")).toHaveCount(3);
  // Die Spanne steht einmal, mit Wochentagen.
  await expect(screen.getByTestId("calendar-selection").first()).toHaveText(/^\w{3} \d\d:\d\d – \w{3} \d\d:\d\d$/);
  if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") await page.screenshot({ path: "test-results/screens/web-calendar-drag-days-light-1280.png" });
  await page.mouse.up();
  await save("Conference");
  await expect(columns.locator(".cal-event", { hasText: "Conference" })).toHaveCount(3);
  await page.keyboard.press("Escape");

  // 2. Ganztagszeile: von der fünften bis zur siebten Spalte ziehen ergibt einen dreitägigen Ganztagstermin.
  const whole = screen.locator(".cal-whole");
  const e = await box(4, whole), g = await box(6, whole);
  await page.mouse.move(e.x + e.width / 2, e.y + e.height - 6);
  await page.mouse.down();
  await page.mouse.move(g.x + g.width / 2, g.y + g.height - 6, { steps: 6 });
  await expect(screen.locator(".cal-whole[data-over]")).toHaveCount(3);
  await page.mouse.up();
  await save("Trip");
  await expect(whole.locator(".cal-event", { hasText: "Trip" })).toHaveCount(3);
  await page.keyboard.press("Escape");

  // 3. Am unteren Rand in die nächste Spalte ziehen: der Termin reicht in den nächsten Tag.
  const last = columns.nth(3).locator(".cal-event", { hasText: "Conference" });
  const grip = (await last.locator(".cal-resize").boundingBox())!;
  const d = await box(4);
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(d.x + d.width / 2, top + 200, { steps: 6 });
  await page.mouse.up();
  await expect(columns.locator(".cal-event", { hasText: "Conference" })).toHaveCount(4);
  await page.mouse.move(5, 400);
  for (const size of SIZES) {
    await page.setViewportSize(size);
    expect(await noSideScroll(page)).toBe(true);
    // Schmal zeigt der Kalender drei Tage ab heute; die Reise kann davor liegen.
    // Erst warten, bis er umgeschaltet hat: sonst zählt der Test noch die sieben alten Spalten (WebKit, Sonntag, 27.12.2026).
    const wide = size.width > 900;
    await expect(columns).toHaveCount(wide ? 7 : 3);
    if (wide) await expect(whole.locator(".cal-event", { hasText: "Trip" }).first()).toBeVisible();
    if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") await page.screenshot({ path: `test-results/screens/web-calendar-multi-day-light-${size.width}.png` });
  }
});

// Elija, 24.12.2026 (Anruf): „wenn man dann gewisse Seiten auch im Kalender sieht.“ Datenbanken mit Datum lassen sich
// unter „Calendars and display“ einzeln einschalten; ihre Seiten stehen am Tag, ein Klick öffnet die Seite.
for (const theme of ["light", "dark"] as const) {
  test(`Pages with a date show in the calendar once their database is switched on (${theme})`, async ({ page, browserName }) => {
    test.slow();
    await page.addInitScript((t) => { localStorage.setItem("based.appearance", JSON.stringify({ theme: t })); localStorage.setItem("based.calendar.view", JSON.stringify("week")); }, theme);
    await page.setViewportSize(SIZES[0]!);
    const screen = await openCalendar(page);
    await page.evaluate(() => (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<string> } } }).__based.client.command({ op: "seedDatedPages" }));
    // Aus: nichts steht im Kalender.
    await expect(screen.locator(".cal-event")).toHaveCount(0);
    await page.getByTestId("area-topbar").getByRole("button", { name: /More/ }).click();
    await page.getByRole("menuitem", { name: /Calendars and display/ }).click();
    const box = page.getByRole("checkbox", { name: /Journal/ });
    await expect(box).not.toBeChecked();
    await box.check();
    for (const size of SIZES) {
      await page.setViewportSize(size);
      expect(await noSideScroll(page)).toBe(true);
      await box.scrollIntoViewIfNeeded();
      await expect(box).toBeVisible();
      if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") await page.screenshot({ path: `test-results/screens/web-calendar-pages-switch-${theme}-${size.width}.png` });
    }
    await page.setViewportSize(SIZES[0]!);
    await page.getByRole("button", { name: "Done" }).click();
    // Heute ganztägig, morgen mit Uhrzeit, der Bereich über zwei Tage.
    await expect(screen.locator(".cal-whole .cal-event", { hasText: "Review of the year" })).toHaveCount(1);
    await expect(screen.locator(".cal-hours .cal-event", { hasText: "Podcast recording" })).toHaveCount(1);
    await expect(screen.locator(".cal-whole .cal-event", { hasText: "Retreat" })).toHaveCount(2);
    for (const size of SIZES) {
      await page.setViewportSize(size);
      expect(await noSideScroll(page)).toBe(true);
      if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") await page.screenshot({ path: `test-results/screens/web-calendar-pages-${theme}-${size.width}.png` });
    }
    await page.setViewportSize(SIZES[0]!);
    // Ein Klick öffnet die Seite, kein Termin-Formular.
    await screen.locator(".cal-whole .cal-event", { hasText: "Review of the year" }).click();
    await expect(page).toHaveURL(/#page-/);
    await expect(page.getByText("Review of the year").first()).toBeVisible();
  });
}
