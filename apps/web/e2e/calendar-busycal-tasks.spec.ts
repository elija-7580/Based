// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kalender nach BusyCal, Runde 2 (Elija 22.12.2026): fällige Aufgaben mit Häkchen an ihrem Tag (Überfälliges auf heute),
// gespeicherte Kalender-Sets mit den Tasten 1–9, Erinnerung vor Terminen.
// Fotos (BASED_SCREENSHOTS=1, Chromium): test-results/screens/web-calendar-<zustand>-<theme>-<breite>.png.
import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "./replay/fixture.js";

const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }];

async function openCalendar(page: Page) {
  await page.goto("/#calendar");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("area-topbar").getByRole("button", { name: "New event" })).toBeEnabled();
  return page.getByTestId("calendar-screen");
}
// Vergleich in der Farbschreibweise des Browsers, auch im dunklen Thema.
const calendarColor = (screen: Locator, token: "--danger" | "--ring" | "--ink") => screen.evaluate((el, name) => {
  const sample = document.createElement("span");
  sample.style.color = `var(${name})`;
  el.append(sample);
  const color = getComputedStyle(sample).color;
  sample.remove();
  return color;
}, token);

/** Wie der Takt der Erinnerung (calendar/EventReminders.tsx), nur ohne ihn abzuwarten: die Uhr der Seite geht je 20 s vor, bis der Hinweis steht. */
async function untilReminder(page: Page, text: string) {
  const note = page.getByTestId("event-reminder");
  await expect(async () => {
    // Steht er schon (er bleibt 30 s), nicht weiterstellen: sonst wäre er wieder weg.
    if (!await note.isVisible()) await page.clock.fastForward(20_000);
    await expect(note).toContainText(text, { timeout: 700 });
  }).toPass({ timeout: 100_000, intervals: [0] });
  return note;
}
const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
const shot = (page: Page, browserName: string, name: string) => process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium"
  ? page.screenshot({ path: `test-results/screens/web-calendar-${name}.png` }) : Promise.resolve();

for (const theme of ["light", "dark"] as const) {
  test(`Due tasks sit on their day, overdue ones on today, and are checked off in the grid (${theme})`, async ({ page, browserName }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize(SIZES[0]!);
    const screen = await openCalendar(page);
    await page.evaluate(() => (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<string> } } }).__based.client.command({ op: "seedDueTasks" }));
    const tasks = screen.getByTestId("calendar-due-task");
    const overdue = tasks.filter({ hasText: "File the tax return" });
    const rent = tasks.filter({ hasText: "Pay rent" });
    await expect(overdue).toHaveCount(1);
    await expect(overdue).toHaveAttribute("data-overdue", "true");
    await expect(rent).toHaveCount(1);
    await expect(rent).not.toHaveAttribute("data-overdue", "true");
    // elements.md v13, Punkt 1: Rot heißt nur „fehlgeschlagen“ oder „löschen“. Überfälliges trägt Kreis und Datum in Tinte.
    const ink = await calendarColor(screen, "--ink");
    const mark = await overdue.evaluate((el) => {
      const ring = getComputedStyle(el.querySelector(".astryx-checkbox-indicator")!), label = getComputedStyle(el.querySelector("label")!);
      return { round: parseFloat(ring.borderTopLeftRadius) >= parseFloat(ring.width) / 2, ring: ring.borderTopColor, label: label.color };
    });
    expect(mark.round).toBe(true);
    expect(mark.ring).not.toBe(await calendarColor(screen, "--danger"));
    expect(mark.label).toBe(await rent.evaluate((el) => getComputedStyle(el.querySelector("label")!).color));
    expect(mark.ring).toBe(ink);
    const neutral = await calendarColor(screen, "--ring");
    expect(neutral).not.toBe(ink);
    await expect(rent.locator(".astryx-checkbox-indicator")).toHaveCSS("border-top-color", neutral);
    await expect(overdue.locator("label")).toHaveCSS("font-weight", await rent.locator("label").evaluate((el) => getComputedStyle(el).fontWeight));
    // Erledigtes steht nicht im Kalender.
    await expect(tasks.filter({ hasText: "Call the dentist" })).toHaveCount(0);
    for (const size of SIZES) {
      await page.setViewportSize(size);
      expect(await noSideScroll(page)).toBe(true);
      await expect(rent).toBeVisible();
      await shot(page, browserName, `due-tasks-${theme}-${size.width}`);
    }
    await page.setViewportSize(SIZES[0]!);

    // Abhaken im Raster, Undo holt die Aufgabe zurück.
    await rent.getByRole("checkbox").click();
    const toast = screen.getByTestId("calendar-toast");
    await expect(toast).toContainText("Task done.");
    await expect(rent).toHaveCount(0);
    await toast.getByRole("button", { name: "Undo" }).click();
    await expect(rent).toHaveCount(1);

    // Auch im Monat und in der Liste.
    await page.keyboard.press("Escape");
    await screen.locator(".cal-body").focus();
    await page.keyboard.press("m");
    await expect(screen.locator(".cal-date[data-today]").getByTestId("calendar-due-task").first()).toBeVisible();
    await expect(overdue.locator(".astryx-checkbox-indicator")).toHaveCSS("border-top-color", ink);
    await expect(overdue.locator("label")).toHaveCSS("color", mark.label);
    // Die Tageszahl bleibt über den Aufgaben stehen.
    await expect(screen.locator(".cal-date[data-today] > button").first()).toBeVisible();
    await page.mouse.click(5, 400);
    await shot(page, browserName, `due-tasks-month-${theme}-1280`);
    await page.keyboard.press("l");
    const listed = screen.getByTestId("calendar-agenda").getByTestId("calendar-due-task").filter({ hasText: "File the tax return" });
    await expect(listed).toBeVisible();
    await expect(listed.locator(".cal-due-date")).toHaveText(/^[A-Z][a-z]{2} \d{1,2}$/);
    await expect(listed.locator(".cal-due-date")).toHaveCSS("color", ink);
    await expect(listed.locator(".astryx-checkbox-indicator")).toHaveCSS("border-top-color", ink);
    await expect(listed.locator("label")).toHaveCSS("color", mark.label);
    // Abschaltbar unter „Calendars and display“.
    await page.getByTestId("area-topbar").getByRole("button", { name: /More/ }).click();
    await page.getByRole("menuitem", { name: /Calendars and display/ }).click();
    await page.getByRole("checkbox", { name: /Show tasks on their due date/ }).uncheck();
    await page.getByRole("button", { name: "Done" }).click();
    await expect(tasks).toHaveCount(0);
  });
}

// Elija, 24.12.2026 (Bild aus 0.1.526): viel Überfälliges stand in einer engen Zeile, die einzeln rollte, und die Woche
// begann bei 00:00. Jetzt: höchstens drei Aufgaben je Tag, darunter ein Knopf zur Liste; beim Öffnen steht „jetzt“ im Blick.
for (const theme of ["light", "dark"] as const) {
  test(`Many overdue tasks: three on today, the rest behind one button, and the week opens at the current time (${theme})`, async ({ page, browserName }) => {
    test.slow();
    // Der Tag ist der echte: der Worker legt die Aufgaben nach seiner eigenen, ungestellten Uhr an.
    await page.clock.install({ time: new Date(new Date().setHours(14, 50, 0, 0)) });
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize(SIZES[0]!);
    const screen = await openCalendar(page);
    await page.evaluate(() => (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<string> } } }).__based.client.command({ op: "seedDueTasks", overdue: 9 }));
    const today = screen.locator(".cal-whole").filter({ has: page.getByTestId("calendar-due-task") }).first();
    await expect(today.getByTestId("calendar-due-task")).toHaveCount(3);
    const more = today.getByRole("button", { name: /^Show all \d+ tasks due/ });
    await expect(more).toHaveText("+9 more");
    // Die Linie „jetzt“ liegt im sichtbaren Teil des Rasters, nicht unter dem Kopf.
    const red = await calendarColor(screen, "--danger");
    const now = screen.locator(".cal-now");
    await expect(now).toHaveCSS("border-top-style", "solid");
    await expect(now).not.toHaveCSS("border-top-width", "0px");
    await expect(now).toHaveCSS("border-top-color", red);
    await expect(now.locator("span")).toBeVisible();
    await expect(now.locator("span")).toHaveCSS("color", red);
    const nowInView = () => screen.locator(".cal-scroll").evaluate((el) => {
      const line = el.querySelector(".cal-now")?.getBoundingClientRect(), head = el.querySelector(".cal-grid-head")!.getBoundingClientRect(), box = el.getBoundingClientRect();
      return !!line && line.top > head.bottom + 40 && line.top < box.bottom - 40;
    });
    expect(await nowInView()).toBe(true);
    for (const size of SIZES) {
      await page.setViewportSize(size);
      expect(await noSideScroll(page)).toBe(true);
      // Die Zeile rollt nicht einzeln, und kein Titel bricht um.
      expect(await today.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
      expect(await today.getByTestId("calendar-due-task").first().evaluate((el) => el.getBoundingClientRect().height)).toBeLessThanOrEqual(34);
      await expect(more).toBeVisible();
      await shot(page, browserName, `overdue-many-${theme}-${size.width}`);
    }
    // Der Knopf führt zur Liste mit allen.
    await more.click();
    await expect(page.getByTestId("calendar-agenda").getByTestId("calendar-due-task")).toHaveCount(13);
  });
}

test("Calendar sets: save the selection under a name, switch with Alt+1 and Alt+0, remove", async ({ page, browserName }) => {
  await page.setViewportSize(SIZES[0]!);
  await page.goto("/#prefs-connections");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.evaluate(() => {
    const g = globalThis as unknown as { __based: { calendarICS?: (u: string) => Promise<string> } };
    g.__based.calendarICS = async () => ["BEGIN:VCALENDAR", "X-WR-CALNAME:Work", "END:VCALENDAR"].join("\r\n");
  });
  await page.getByTestId("settings-page").getByRole("button", { name: "Connect Google calendar link" }).click();
  // Das Formular steht in der Zeile der Verbindung (früher ein Fenster).
  await page.getByRole("textbox", { name: "Calendar link" }).fill("https://calendar.test/work.ics");
  await page.getByRole("button", { name: /^Connect calendar/ }).click();
  await expect(page.getByTestId("connections-accounts")).toContainText("Work");

  const screen = await openCalendar(page);
  await page.evaluate(() => {
    const g = globalThis as unknown as { __based: { calendarICS?: (u: string) => Promise<string> } };
    g.__based.calendarICS = async () => ["BEGIN:VCALENDAR", "X-WR-CALNAME:Work", "END:VCALENDAR"].join("\r\n");
  });
  const side = page.getByRole("navigation", { name: "Calendar" }).or(page.locator(".area-sidebar[aria-label=Calendar]")).first();
  const count = screen.getByTestId("calendar-count");
  await side.getByRole("checkbox", { name: "Based" }).uncheck();
  await expect(count).toContainText("1 of 2 calendars");
  await side.getByTestId("calendar-set-save").click();
  // Kein Fenster: der Name steht als Feld in der Leiste.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const name = side.getByRole("textbox", { name: "Name of the set" });
  await expect(name).toBeFocused();
  await name.fill("Work only");
  await shot(page, browserName, "set-name-light-1280");
  await name.press("Enter");
  const set = side.getByTestId("calendar-set");
  await expect(set).toHaveText(/Work only/);
  await expect(set).toHaveAttribute("aria-current", "page");
  await shot(page, browserName, "set-saved-light-1280");

  await screen.locator(".cal-body").focus();
  await page.keyboard.press("Alt+0");
  await expect(count).not.toContainText("of 2 calendars");
  await expect(set).not.toHaveAttribute("aria-current", "page");
  await page.keyboard.press("Alt+1");
  await expect(count).toContainText("1 of 2 calendars");
  await expect(set).toHaveAttribute("aria-current", "page");
  // Bleibt nach dem Neuladen (Gerät).
  if (browserName !== "webkit") {
    await page.reload();
    await expect(page.getByTestId("calendar-set")).toHaveText(/Work only/);
  }
  await page.getByTestId("calendar-set-remove").click();
  await expect(page.getByTestId("calendar-set")).toHaveCount(0);
});

test("Reminder before an event: a note in the app with Open, off by default", async ({ page }) => {
  test.slow();
  // Die Uhr der Seite läuft normal weiter und lässt sich vorstellen (untilReminder).
  await page.clock.install();
  await page.addInitScript(() => localStorage.setItem("based.calendar.remind", "60"));
  await page.setViewportSize(SIZES[0]!);
  const screen = await openCalendar(page);
  // Beginn in 61 vollen Minuten: die Erinnerung (60 Minuten vorher) fällt in die nächste Minute.
  const start = new Date(Math.ceil(Date.now() / 60_000) * 60_000 + 60 * 60_000);
  test.skip(start.getDate() !== new Date().getDate(), "kurz vor Mitternacht läge der Termin am nächsten Tag");
  const pad = (n: number) => String(n).padStart(2, "0");
  await page.keyboard.press("q");
  const field = screen.getByRole("textbox", { name: "Quick entry" });
  await field.fill(`Call with Ana today ${pad(start.getHours())}:${pad(start.getMinutes())} at Studio`);
  await field.press("Enter");
  await expect(field).toHaveValue("");
  const note = await untilReminder(page, "Call with Ana");
  await expect(note).toContainText(/In (60|59) minutes · Studio/);
  await page.goto("/#home");
  await note.getByRole("button", { name: "Open" }).click();
  await expect(page.getByTestId("calendar-screen")).toBeVisible();
});

test("An event carries its own reminder: chosen in the event, it fires although the device's reminder is off", async ({ page, browserName }) => {
  test.slow();
  // Die Uhr der Seite läuft normal weiter und lässt sich vorstellen (untilReminder).
  await page.clock.install();
  await page.setViewportSize(SIZES[0]!);
  const screen = await openCalendar(page);
  // Beginn in 61 vollen Minuten: die eigene Erinnerung (1 Stunde vorher) fällt in die nächste Minute.
  const start = new Date(Math.ceil(Date.now() / 60_000) * 60_000 + 60 * 60_000);
  test.skip(start.getDate() !== new Date().getDate(), "kurz vor Mitternacht läge der Termin am nächsten Tag");
  const pad = (n: number) => String(n).padStart(2, "0");
  await page.keyboard.press("q");
  const field = screen.getByRole("textbox", { name: "Quick entry" });
  await field.fill(`Review with Ben today ${pad(start.getHours())}:${pad(start.getMinutes())} at Studio`);
  await field.press("Enter");
  await expect(field).toHaveValue("");
  await page.keyboard.press("Escape");
  const event = page.getByTestId("agenda-editable").filter({ hasText: "Review with Ben" }).first();
  await event.scrollIntoViewIfNeeded();
  await expect(event).toHaveCSS("border-left-width", "0px");
  await event.click();
  const form = page.getByTestId("event-dialog");
  // Ohne eigene Zeit gilt die Einstellung des Geräts, und die ist hier aus.
  const picker = form.getByRole("button", { name: /^Reminder: Default \(off\)/ });
  await expect(picker).toBeVisible();
  await picker.click();
  await expect(page.getByRole("menuitem", { name: "None", exact: true })).toBeVisible();
  // Jede Wahl steht ganz im Menü, auch die letzte, ohne zu rollen.
  await expect(page.getByRole("menuitem")).toHaveCount(8);
  await expect(page.getByRole("menuitem", { name: "1 day before" })).toBeInViewport({ ratio: 1 });
  const last = (await page.getByRole("menuitem", { name: "1 day before" }).boundingBox())!;
  const menu = (await page.getByRole("menu").boundingBox())!;
  expect(last.y + last.height).toBeLessThanOrEqual(menu.y + menu.height + 1);
  await page.waitForTimeout(300); // Einblendung des Menüs abwarten, sonst ist das Bild halb durchsichtig
  await shot(page, browserName, "event-reminder-menu-light-1280");
  await page.getByRole("menuitem", { name: "1 hour before" }).click();
  await expect(form.getByRole("button", { name: /^Reminder: 1 hour before/ })).toBeVisible();
  expect(await noSideScroll(page)).toBe(true);
  await shot(page, browserName, "event-reminder-light-1280");
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await expect(form).toHaveCount(0);
  const note = await untilReminder(page, "Review with Ben");
  await expect(note).toContainText(/In (60|59) minutes · Studio/);
  // Die Wahl steht im Termin und ist beim nächsten Öffnen wieder da.
  await event.click();
  await expect(page.getByTestId("event-dialog").getByRole("button", { name: /^Reminder: 1 hour before/ })).toBeVisible();
});

test("The reminder choice fits the event form in every size, dark too, and None silences one event", async ({ page, browserName }) => {
  test.slow();
  await page.addInitScript(() => {
    localStorage.setItem("based.appearance", JSON.stringify({ theme: "dark" }));
    localStorage.setItem("based.calendar.remind", "10");
  });
  await page.setViewportSize(SIZES[0]!);
  const screen = await openCalendar(page);
  await page.keyboard.press("q");
  const field = screen.getByRole("textbox", { name: "Quick entry" });
  await field.fill("Focus time tomorrow 10:00-11:00");
  await field.press("Enter");
  await expect(field).toHaveValue("");
  await page.keyboard.press("Escape");
  const event = page.getByTestId("agenda-editable").filter({ hasText: "Focus time" }).first();
  // Ein Klick öffnet den Termin neben dem Raster; ein Doppelklick kann danebengehen, solange die Spalte noch schließt.
  const openEvent = async () => {
    await event.scrollIntoViewIfNeeded();
    await event.click();
    await expect(page.getByTestId("event-dialog").getByRole("heading", { name: "Edit event" })).toBeVisible();
  };
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await openEvent();
    const form = page.getByTestId("event-dialog");
    // Die Einstellung des Geräts steht als Vorgabe in der Auswahl, und das Menü zeigt jede Wahl ohne Rollen.
    const picker = form.getByRole("button", { name: /^Reminder: Default \(10 minutes before\)/ });
    await picker.scrollIntoViewIfNeeded();
    await expect(picker).toBeInViewport();
    const box = (await picker.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(32);
    expect(box.x + box.width).toBeLessThanOrEqual(size.width);
    expect(await noSideScroll(page)).toBe(true);
    await shot(page, browserName, `event-reminder-dark-${size.width}`);
    await form.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(form).toHaveCount(0);
  }
  await openEvent();
  const form = page.getByTestId("event-dialog");
  await form.getByRole("button", { name: /^Reminder:/ }).click();
  await page.getByRole("menuitem", { name: "None", exact: true }).click();
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await expect(form).toHaveCount(0);
  await openEvent();
  await expect(page.getByTestId("event-dialog").getByRole("button", { name: /^Reminder: None/ })).toBeVisible();
  // Ganztägige Termine haben keine Uhrzeit, also auch keine Erinnerung zur Uhrzeit.
  await page.getByTestId("event-dialog").getByRole("checkbox", { name: "All day" }).click();
  await expect(page.getByTestId("event-dialog").getByRole("button", { name: /^Reminder:/ })).toHaveCount(0);
});

test("Overlapping events keep their visible and spoken warning without a coloured stripe", async ({ page }) => {
  const screen = await openCalendar(page);
  await page.keyboard.press("q");
  const field = screen.getByRole("textbox", { name: "Quick entry" });
  for (const text of ["Planning today 10:00-11:00", "Review today 10:30-11:30"]) {
    await field.fill(text);
    await field.press("Enter");
    await expect(field).toHaveValue("");
  }
  await page.keyboard.press("Escape");
  const meetings = screen.getByRole("button", { name: /Overlaps another event/ });
  await expect(meetings).toHaveCount(2);
  for (const event of await meetings.all()) {
    await expect(event).toHaveCSS("border-left-width", "0px");
    const warning = event.locator(".cal-clash");
    await expect(warning).toBeVisible();
    await expect(warning).toHaveCSS("color", await event.evaluate((el) => getComputedStyle(el).color));
  }
});
