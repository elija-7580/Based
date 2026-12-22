// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kalender nach BusyCal, Runde 2 (Elija 22.12.2026): fällige Aufgaben mit Häkchen an ihrem Tag (Überfälliges auf heute),
// gespeicherte Kalender-Sets mit den Tasten 1–9, Erinnerung vor Terminen.
// Fotos (BASED_SCREENSHOTS=1, Chromium): docs/design/screens/web-calendar-<zustand>-<theme>-<breite>.png.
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
const shot = (page: Page, browserName: string, name: string) => process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium"
  ? page.screenshot({ path: `../../docs/design/screens/web-calendar-${name}.png` }) : Promise.resolve();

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
    // Die Tageszahl bleibt über den Aufgaben stehen.
    await expect(screen.locator(".cal-date[data-today] > button").first()).toBeVisible();
    await page.mouse.click(5, 400);
    await shot(page, browserName, `due-tasks-month-${theme}-1280`);
    await page.keyboard.press("l");
    await expect(screen.getByTestId("calendar-agenda").getByTestId("calendar-due-task").filter({ hasText: "File the tax return" })).toBeVisible();

    // Abschaltbar unter „Calendars and display“.
    await page.getByTestId("area-topbar").getByRole("button", { name: /More/ }).click();
    await page.getByRole("menuitem", { name: /Calendars and display/ }).click();
    await page.getByRole("checkbox", { name: /Show tasks on their due date/ }).uncheck();
    await page.getByRole("button", { name: "Done" }).click();
    await expect(tasks).toHaveCount(0);
  });
}

test("Calendar sets: save the selection under a name, switch with 1 and 0, remove", async ({ page, browserName }) => {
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
  await page.keyboard.press("0");
  await expect(count).not.toContainText("of 2 calendars");
  await expect(set).not.toHaveAttribute("aria-current", "page");
  await page.keyboard.press("1");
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
  const note = page.getByTestId("event-reminder");
  await expect(note).toContainText("Call with Ana", { timeout: 100_000 });
  await expect(note).toContainText(/In (60|59) minutes · Studio/);
  await page.goto("/#home");
  await note.getByRole("button", { name: "Open" }).click();
  await expect(page.getByTestId("calendar-screen")).toBeVisible();
});
