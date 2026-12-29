// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

// Kalender (Elija 11.12.2026: Google und iCloud zuerst): unter Einstellungen → Connections einen Kalender über
// seine iCalendar-Adresse verbinden, die Termine stehen auf der Startseite in der Liste. Ohne Netz: der
// Test-Haken `__based.calendarICS` liefert den Kalender. Fotos (BASED_SCREENSHOTS=1):
// test-results/screens/web-home-agenda-<theme>-<breite>.png und web-settings-calendars-<theme>-<breite>.png.

/** Kalender mit Terminen relativ zu heute (Ortszeit des Browsers), dazu eine Anmeldeseite statt Kalender. */
async function useCalendars(page: Page) {
  await page.evaluate(() => {
    const pad = (n: number) => String(n).padStart(2, "0");
    const day = (offset: number) => { const d = new Date(); d.setDate(d.getDate() + offset); return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`; };
    const ev = (uid: string, title: string, lines: string[]) => ["BEGIN:VEVENT", `UID:${uid}`, `SUMMARY:${title}`, ...lines, "END:VEVENT"].join("\r\n");
    const work = ["BEGIN:VCALENDAR", "X-WR-CALNAME:Work",
      ev("1", "Standup", [`DTSTART:${day(0)}T000500`, `DTEND:${day(0)}T001000`]),
      ev("2", "Design review with a very long title that has to be cut off at the edge of the list instead of wrapping", [`DTSTART:${day(0)}T235000`, `DTEND:${day(0)}T235500`, "LOCATION:Room 4"]),
      ev("3", "Offsite", [`DTSTART;VALUE=DATE:${day(1)}`, `DTEND;VALUE=DATE:${day(3)}`]),
      ev("4", "Weekly sync", [`DTSTART:${day(-14)}T100000`, `DTEND:${day(-14)}T103000`, "RRULE:FREQ=WEEKLY"]),
      "END:VCALENDAR"].join("\r\n");
    const home = ["BEGIN:VCALENDAR", ev("5", "Dinner", [`DTSTART:${day(1)}T190000`, `DTEND:${day(1)}T210000`]), ev("6", "Dentist", [`DTSTART:${day(4)}T083000`, `DTEND:${day(4)}T090000`]), "END:VCALENDAR"].join("\r\n");
    const g = globalThis as unknown as { __based: { calendarICS?: (u: string) => Promise<string>; calendarCalls?: string[] } };
    g.__based.calendarCalls = [];
    g.__based.calendarICS = async (u) => {
      g.__based.calendarCalls!.push(u);
      if (u.includes("work")) return work;
      if (u.includes("home")) return home;
      if (u.includes("login")) return "<html>Sign in</html>";
      throw new Error("The calendar was not found.");
    };
  });
}

async function openSettings(page: Page) {
  await page.goto("/#prefs-connections");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("settings-page")).toHaveAttribute("data-page", "connections");
  await useCalendars(page);
}

const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }];
const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

for (const theme of ["light", "dark"] as const) {
  test(`Kalender verbinden, Termine auf der Startseite, entfernen (${theme})`, async ({ page, browserName }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    // Mittags: sonst ist der Termin von 23:50 zwischen 23:55 und Mitternacht vorbei (CI, 22.12.2026) und der von 00:05 kurz danach noch offen.
    await page.clock.setFixedTime(new Date(new Date().setHours(12, 0, 0, 0)));
    await page.setViewportSize({ width: 1280, height: 820 });
    await openSettings(page);
    const section = page.getByTestId("settings-page");
    const calendars = section.getByTestId("connections-accounts");
    await expect(calendars).toHaveCount(0);
    // Verbinden öffnet einen Dialog mit den Schritten für den Anbieter
    const dialog = page.getByTestId("connection-dialog");
    const link = dialog.getByLabel("Calendar link");
    const connect = dialog.getByRole("button", { name: "Connect calendar" });
    const message = page.getByTestId("connections-message");
    await section.getByRole("button", { name: "Connect Google calendar link" }).click();
    await expect(dialog.getByText(/Secret address in iCal format/)).toBeVisible();
    await expect(connect).toBeDisabled();

    // Kein Kalender, kein https: Grund am Feld, nichts gespeichert
    await link.fill("https://calendar.test/login");
    await connect.click();
    await expect(dialog.locator("form").getByText(/did not return a calendar/)).toBeVisible();
    await link.fill("http://calendar.test/work.ics");
    await link.press("Enter");
    await expect(dialog.locator("form").getByText(/must start with https/)).toBeVisible();
    await expect(calendars).toHaveCount(0);

    // webcal-Adresse (iCloud) und https (Google); der Name kommt aus dem Kalender oder vom Feld
    await link.fill("webcal://calendar.test/work/basic.ics");
    await connect.click();
    await expect(message).toHaveText("Connected Work. It now works in Calendar and Home. Manage or remove it in its row.");
    await expect(dialog).toHaveCount(0);
    await section.getByRole("button", { name: "Connect iCloud calendar link" }).click();
    await expect(dialog.getByText(/Public Calendar/)).toBeVisible();
    await link.fill("https://calendar.test/home.ics");
    await dialog.getByLabel("Name").fill("Private");
    await connect.click();
    await expect(message).toHaveText("Connected Private. It now works in Calendar and Home. Manage or remove it in its row.");
    await expect(calendars.getByTestId("connection-state")).toHaveText(["Connected", "Connected"]);
    await expect(section.getByText(/calendar\.test · read-only link · \d+ events? in the next 7 days · updated/)).toHaveCount(2);
    // Die Adresse selbst steht nirgends mehr
    await expect(section.getByText("basic.ics")).toHaveCount(0);
    expect(await page.evaluate(() => (globalThis as unknown as { __based: { calendarCalls: string[] } }).__based.calendarCalls[1])).toBe("https://calendar.test/work/basic.ics");
    for (const size of SIZES) {
      await page.setViewportSize(size);
      await page.waitForTimeout(300);
      expect(await noSideScroll(page)).toBe(true);
      if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") {
        await page.mouse.move(0, 0);
        await page.screenshot({ path: `test-results/screens/web-settings-calendars-${theme}-${size.width}.png` });
      }
    }
    await page.setViewportSize({ width: 1280, height: 820 });

    // Startseite: die Termine stehen in der einen Liste, nach Tag gruppiert (seit 11.12.2026; vorher eigener Abschnitt)
    await page.goto("/#home");
    const events = page.locator("[data-testid=home-row][data-kind=event]");
    const inGroup = (id: string, text: string) => page.locator(`[data-testid=home-group][data-group=${id}] [data-testid=home-row][data-kind=event]`).filter({ hasText: text });
    const review = inGroup("today", "Design review");
    await expect(review).toBeVisible();
    await expect(review).toContainText("Room 4 · Work");
    await expect(review).toContainText("23:50");
    // vorbei ist vorbei: der Termin von 00:05 braucht keine Aufmerksamkeit mehr
    await expect(events.filter({ hasText: "Standup" })).toHaveCount(0);
    // Ein Tag in der Agenda grenzt die Liste auf seine Termine ein, derselbe Klick zeigt wieder alles.
    // (Den Tagesbalken gibt es seit dem 22.12.2026 nur noch am Telefon.)
    const today = page.locator(".agenda-strip button").first();
    await today.click();
    await expect(page.getByTestId("home-agenda").getByRole("button", { name: "All days", exact: true })).toBeVisible();
    // The selected day can spend two lines on a long title, with location and calendar below.
    await expect.poll(() => review.evaluate(el => {
      const title = el.querySelector(".based-row-title")!.getBoundingClientRect();
      const details = el.querySelector(".based-row-desc")!.getBoundingClientRect();
      const row = el.getBoundingClientRect();
      return title.height > 20 && title.height <= 40 && details.width > 20 && details.top >= title.bottom - 1
        && details.bottom <= row.bottom + 1 && row.height <= 64;
    })).toBe(true);
    await today.click();
    await expect.poll(async () => (await review.boundingBox())?.height).toBe(32);
    const secondDay = page.locator(".agenda-strip button").nth(1);
    await secondDay.click();
    await expect(events.filter({ hasText: "Dinner" })).toHaveCount(1);
    await expect(events.filter({ hasText: "Design review" })).toHaveCount(0);
    await secondDay.click();
    await expect(review).toBeVisible();
    // ganztägig steht vor der Uhrzeit
    const tomorrow = page.locator("[data-testid=home-group][data-group=tomorrow] [data-testid=home-row][data-kind=event]");
    await expect(tomorrow.first()).toContainText("Offsite");
    await expect(inGroup("tomorrow", "Dinner")).toContainText("19:00");
    await expect(inGroup("week", "Dentist")).toBeVisible();
    // Vorschau: Tag, Zeitraum, Ort und Kalender
    await review.click();
    const preview = page.getByTestId("home-preview");
    await expect(preview).toHaveAttribute("data-kind", "event");
    await expect(preview).toContainText("23:50–23:55");
    await expect(preview).toContainText("Room 4 · Work");
    for (const size of SIZES) {
      await page.setViewportSize(size);
      await page.waitForTimeout(300);
      expect(await noSideScroll(page)).toBe(true);
      // lange Titel werden gekürzt, keine Zeile ragt aus der Liste
      const list = (await page.getByTestId("home-list").boundingBox())!;
      for (const box of await events.evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return { right: r.right, height: r.height }; }))) {
        expect(box.right).toBeLessThanOrEqual(list.x + list.width + 1);
        // One dense line per entry, like every other list.
        expect(box.height).toBe(32);
      }
      if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") {
        await page.mouse.move(0, 0);
        await page.screenshot({ path: `test-results/screens/web-home-agenda-${theme}-${size.width}.png` });
      }
    }
    await page.setViewportSize({ width: 1280, height: 820 });
    // „e“ nimmt den Termin aus der Liste, Undo holt ihn zurück
    await page.keyboard.press("e");
    await expect(review).toHaveCount(0);
    await page.getByTestId("home-toast").getByRole("button", { name: "Undo" }).click();
    await expect(review).toBeVisible();

    // Neuladen: die Kalender sind noch verbunden (verschlüsselt in diesem Browser); entfernen nimmt die Termine weg
    await openSettings(page);
    if (browserName !== "webkit") { // WebKit behält seine Ablage nur in einem dauerhaften Profil (siehe home.spec.ts)
      await page.reload();
      await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
      await useCalendars(page);
    }
    const work = calendars.getByRole("listitem", { name: "Work", exact: true });
    const priv = calendars.getByRole("listitem", { name: "Private", exact: true });
    await expect(work).toBeVisible();
    await expect(priv).toBeVisible();
    const manage = async (row: typeof work, item: string) => {
      await row.getByRole("button", { name: "Manage" }).click();
      await page.getByRole("menuitem", { name: item }).click();
    };
    await manage(work, "Update now");
    await expect(section.getByText(/events? in the next 7 days · updated/)).toHaveCount(2);
    // Anhalten nimmt die Termine von der Startseite, die Verbindung bleibt; Fortsetzen holt sie wieder
    await manage(work, "Pause");
    await expect(work.getByTestId("connection-state")).toHaveText("Paused");
    // Der Kalender nennt ihn beim Namen, statt „could not be checked“ zu melden, und setzt ihn dort fort.
    await page.goto("/#calendar");
    const calendar = page.getByTestId("calendar-screen");
    await expect(calendar).toContainText("“Work” is paused.");
    await expect(calendar.getByRole("button", { name: "Retry" })).toHaveCount(0);
    if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") {
      for (const size of SIZES) {
        await page.setViewportSize(size);
        await page.waitForTimeout(300);
        expect(await noSideScroll(page)).toBe(true);
        await page.screenshot({ path: `test-results/screens/web-calendar-paused-${theme}-${size.width}.png` });
      }
      await page.setViewportSize({ width: 1280, height: 820 });
    }
    await calendar.getByRole("button", { name: "Resume" }).click();
    await expect(calendar.getByText("“Work” is paused.")).toHaveCount(0);
    await openSettings(page);
    await expect(work.getByTestId("connection-state")).toHaveText("Connected");
    // Entfernen fragt nach
    for (const row of [work, priv]) {
      await manage(row, "Remove");
      await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
      await expect(row).toHaveCount(0);
    }
    await expect(calendars).toHaveCount(0);
    await page.goto("/#home");
    await expect(page.getByTestId("home")).toBeVisible();
    await expect(page.locator("[data-testid=home-row][data-kind=event]")).toHaveCount(0);
  });

  test(`Home opens the calendar with Enter and opens notes explicitly (${theme})`, async ({ page }) => {
    await page.addInitScript(t => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await openSettings(page);
    await page.getByRole("button", { name: "Connect Google calendar link" }).click();
    const dialog = page.getByTestId("connection-dialog");
    await dialog.getByLabel("Calendar link").fill("webcal://calendar.test/work/basic.ics");
    await dialog.getByRole("button", { name: "Connect calendar" }).click();
    await expect(page.getByTestId("connections-message")).toHaveText("Connected Work. It now works in Calendar and Home. Manage or remove it in its row.");
    await page.goto("/#home");
    const review = page.getByTestId("home-row").filter({ hasText: "Offsite" });
    await review.click();
    await page.getByTestId("home-list").focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("calendar-screen")).toBeVisible();
    await expect(page.getByTestId("call-title")).toHaveCount(0);
    await page.goto("/#home");
    await review.click();
    await page.getByTestId("home-preview").getByRole("button", { name: "Meeting notes" }).click();
    await expect(page.getByTestId("call-title")).toContainText("Offsite");
    await expect(page.getByTestId("call-not-recorded")).toBeVisible();
    await page.goBack();
    await expect(review).toBeVisible();
  });
}
