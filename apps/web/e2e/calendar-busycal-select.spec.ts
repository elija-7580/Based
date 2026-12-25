// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kalender mit der Bedienung von BusyCal, nächste Runde (Elija 25.12.2026, „Alles bitte“): Arbeitszeit und Stunden zoomen,
// mehrere Termine auswählen, Aufgaben per Quick Entry.
// Fotos (BASED_SCREENSHOTS=1, Chromium): docs/design/screens/web-calendar-<select|work|task>-…-<theme>-<breite>.png.
import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "./replay/fixture.js";

const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }];
const MOD = "ControlOrMeta";

/** Donnerstag, damit „tomorrow“ in derselben Woche liegt. */
async function openWeek(page: Page) {
  await page.clock.install({ time: new Date(2027, 0, 14, 10, 0) });
  await page.addInitScript(() => localStorage.setItem("based.calendar.view", JSON.stringify("week")));
  await page.setViewportSize(SIZES[0]!);
  await page.goto("/#calendar");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("area-topbar").getByRole("button", { name: "New event" })).toBeEnabled();
  return page.getByTestId("calendar-screen");
}
async function add(page: Page, screen: Locator, lines: string[]) {
  await screen.locator(".cal-body").focus();
  await page.keyboard.press("q");
  const field = screen.getByRole("textbox", { name: "Quick entry" });
  for (const line of lines) {
    await field.fill(line);
    await field.press("Enter");
    await expect(field).toHaveValue("");
  }
  await field.press("Escape");
  await expect(field).toHaveCount(0);
}
const chip = (screen: Locator, title: string) => screen.locator(".cal-event", { hasText: title });
const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

for (const theme of ["light", "dark"] as const) {
  test(`Several events are selected and moved, duplicated and deleted in one step (${theme})`, async ({ page, browserName }) => {
    test.slow();
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    const screen = await openWeek(page);
    await add(page, screen, ["Standup today 9:30 [30m]", "Review today 14:00 [1h]", "Lunch tomorrow 12:00 [1h]"]);
    const bar = screen.getByTestId("calendar-group");
    const picked = screen.locator(".cal-event[data-picked]");

    await chip(screen, "Standup").click({ modifiers: [MOD] });
    await chip(screen, "Lunch").click({ modifiers: [MOD] });
    await expect(page.getByRole("dialog")).toHaveCount(0);
    // „Lunch“ war nach dem Anlegen schon gewählt: ⌘-Klick auf „Standup“ nahm ihn dazu, der zweite nimmt ihn heraus.
    await expect(picked).toHaveCount(1);
    await chip(screen, "Lunch").click({ modifiers: [MOD] });
    await expect(picked).toHaveCount(2);
    await expect(bar).toContainText("2 events selected");
    for (const size of SIZES) {
      await page.setViewportSize(size);
      expect(await noSideScroll(page)).toBe(true);
      await expect(bar.getByRole("button", { name: /^Duplicate/ })).toBeInViewport();
      if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium")
        await page.screenshot({ path: `../../docs/design/screens/web-calendar-select-${theme}-${size.width}.png` });
    }
    await page.setViewportSize(SIZES[0]!);

    // Umschalt + Pfeile zeigen erst, was passiert; Enter verschiebt beide.
    await page.keyboard.press("Shift+ArrowDown");
    await page.keyboard.press("Shift+ArrowDown");
    await expect(bar).toContainText("Move 30 min later");
    if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium")
      await page.screenshot({ path: `../../docs/design/screens/web-calendar-select-move-${theme}-1280.png` });
    await page.keyboard.press("Enter");
    await expect(chip(screen, "Standup")).toContainText("10:00");
    await expect(chip(screen, "Lunch")).toContainText("12:30");
    await expect(chip(screen, "Review")).toContainText("14:00");
    await expect(picked).toHaveCount(2);
    // Ein ⌘Z nimmt beide zurück.
    await page.keyboard.press(`${MOD}+z`);
    await expect(chip(screen, "Standup")).toContainText("09:30");
    await expect(chip(screen, "Lunch")).toContainText("12:00");

    await page.keyboard.press(`${MOD}+d`);
    await expect(chip(screen, "Standup")).toHaveCount(2);
    await expect(chip(screen, "Lunch")).toHaveCount(2);
    await page.keyboard.press(`${MOD}+z`);
    await expect(chip(screen, "Standup")).toHaveCount(1);
    await expect(chip(screen, "Lunch")).toHaveCount(1);

    // ⌘A nimmt alle, ⌫ löscht sie, ⌘Z holt alle zurück; Esc hebt die Auswahl auf.
    await screen.locator(".cal-body").focus();
    await page.keyboard.press(`${MOD}+a`);
    await expect(bar).toContainText("3 events selected");
    await page.keyboard.press("Backspace");
    await expect(screen.locator(".cal-event")).toHaveCount(0);
    await expect(bar).toHaveCount(0);
    await page.keyboard.press(`${MOD}+z`);
    await expect(screen.locator(".cal-event")).toHaveCount(3);
    await screen.locator(".cal-body").focus();
    await page.keyboard.press(`${MOD}+a`);
    await page.keyboard.press("Escape");
    await expect(picked).toHaveCount(0);
  });

  test(`Working hours are shown and the hours zoom (${theme})`, async ({ page, browserName }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    const screen = await openWeek(page);
    await add(page, screen, ["Standup today 9:30 [15m]", "Review today 14:00 [1h]"]);
    // Fünf Werktage, je eine Fläche davor und danach.
    await expect(screen.locator(".cal-off")).toHaveCount(10);
    const column = screen.locator(".cal-hours").first();
    const height = async () => (await column.boundingBox())!.height;
    const normal = await height();
    const middle = () => screen.locator(".cal-scroll").evaluate((el) => {
      const head = el.querySelector<HTMLElement>(".cal-grid-head")!.offsetHeight;
      const grid = el.querySelector<HTMLElement>(".cal-hours")!.offsetHeight;
      return (el.scrollTop + (el.clientHeight - head) / 2) / grid * 24;
    });
    const shot = async (name: string) => {
      if (process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium") return;
      for (const size of SIZES) {
        await page.setViewportSize(size);
        await page.screenshot({ path: `../../docs/design/screens/web-calendar-work-${name}-${theme}-${size.width}.png` });
      }
      await page.setViewportSize(SIZES[0]!);
    };
    await shot("normal");
    await screen.locator(".cal-body").focus();
    const at = await middle();
    await page.keyboard.press("Alt+Equal");
    await page.keyboard.press("Alt+Equal");
    await expect.poll(height).toBeCloseTo(normal * 1.5, 0);
    expect(Math.abs(await middle() - at)).toBeLessThan(0.1);
    await shot("large");
    for (let i = 0; i < 6; i++) await page.keyboard.press("Alt+Minus");
    await expect.poll(height).toBeCloseTo(normal * 0.5, 0);
    expect(await noSideScroll(page)).toBe(true);
    await shot("small");
    // An den Stunden ziehen macht sie höher, ein Doppelklick stellt sie zurück.
    const labels = (await screen.locator(".cal-time-labels").boundingBox())!;
    const y = (await screen.locator(".cal-grid-head").boundingBox())!;
    const x = labels.x + labels.width / 2, from = y.y + y.height + 200;
    await page.mouse.move(x, from);
    await page.mouse.down();
    await page.mouse.move(x, from + 100, { steps: 5 });
    await page.mouse.up();
    await expect.poll(height).toBeGreaterThan(normal * 0.65);
    await page.mouse.dblclick(x, from);
    await expect.poll(height).toBeCloseTo(normal, 0);

    // „Off“ unter „Calendars and display“ nimmt die Tönung weg.
    await page.getByTestId("area-topbar").getByRole("button", { name: /More/ }).click();
    await page.getByRole("menuitem", { name: /Calendars and display/ }).click();
    const start = page.getByRole("button", { name: /Working day starts/ });
    await start.scrollIntoViewIfNeeded();
    await expect(page.getByRole("button", { name: /Working day ends/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /Height of an hour/ })).toBeVisible();
    await shot("settings");
    await start.click();
    await page.getByRole("menuitem", { name: "Off", exact: true }).click();
    await expect(page.getByRole("button", { name: /Working day ends/ })).toHaveCount(0);
    await expect(screen.locator(".cal-off")).toHaveCount(0);
    await page.getByRole("button", { name: "Done" }).click();

    if (browserName === "chromium") {
      // Zwei Finger auf dem Trackpad kommen in Chromium als Rad mit Strg an.
      await page.mouse.move(x, from);
      await page.keyboard.down("Control");
      await page.mouse.wheel(0, -40);
      await page.keyboard.up("Control");
      await expect.poll(height).toBeGreaterThan(normal * 1.2);
    }
  });

  test(`“todo” in Quick Entry adds a task (${theme})`, async ({ page, browserName }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    const screen = await openWeek(page);
    await screen.locator(".cal-body").focus();
    await page.keyboard.press("q");
    const field = screen.getByRole("textbox", { name: "Quick entry" });
    const preview = screen.getByTestId("calendar-quick-preview");
    await field.fill("todo Rechnung schreiben morgen");
    await expect(preview).toContainText("Rechnung schreiben");
    await expect(preview).toContainText("Task");
    await expect(preview).toContainText("Due Fri, 15 Jan 2027");
    for (const size of SIZES) {
      await page.setViewportSize(size);
      expect(await noSideScroll(page)).toBe(true);
      if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium")
        await page.screenshot({ path: `../../docs/design/screens/web-calendar-task-${theme}-${size.width}.png` });
    }
    await page.setViewportSize(SIZES[0]!);
    await field.press("Enter");
    await expect(field).toHaveValue("");
    // Am Fälligkeitstag steht sie mit Häkchen, ein Termin ist nicht entstanden.
    await expect(screen.getByRole("checkbox", { name: /Rechnung schreiben/ })).toBeVisible();
    await expect(chip(screen, "Rechnung")).toHaveCount(0);
    await field.fill("- Buy milk");
    await expect(preview).toContainText("No due date");
    await field.press("Enter");
    await expect(field).toHaveValue("");
    await expect(preview).not.toContainText("Couldn’t");
  });
}

test("X marks events with the keyboard, Shift+click selects a range, dragging one moves all", async ({ page }) => {
  const screen = await openWeek(page);
  await add(page, screen, ["One today 10:00 [1h]", "Two today 12:00 [1h]", "Three tomorrow 11:00 [1h]"]);
  const picked = screen.locator(".cal-event[data-picked]");
  await chip(screen, "One").click({ modifiers: [MOD] });
  await page.keyboard.press("Escape");
  await expect(picked).toHaveCount(0);
  await screen.locator(".cal-body").focus();
  await page.keyboard.press("x");
  await expect(picked).toHaveCount(1);
  await page.keyboard.press("x");
  await expect(picked).toHaveCount(0);

  await chip(screen, "One").click({ modifiers: [MOD] });
  await page.keyboard.press("Escape");
  await chip(screen, "Three").click({ modifiers: ["Shift"] });
  await expect(picked).toHaveCount(3);

  // Eine Spalte nach rechts: alle drei wandern um einen Tag.
  // In einem Schritt an der Fläche lesen: beim Wandern in eine andere Spalte entsteht der Termin neu, ein vorher
  // gefundenes Element hinge dann nicht mehr im Dokument (WebKit).
  const day = (title: string) => screen.evaluate((el, t) => [...el.querySelectorAll(".cal-hours")].findIndex((c) => [...c.querySelectorAll(".cal-event")].some((e) => e.textContent?.includes(t))), title);
  const before = [await day("One"), await day("Three")];
  const box = (await chip(screen, "One").boundingBox())!, width = (await screen.locator(".cal-hours").first().boundingBox())!.width;
  await page.mouse.move(box.x + box.width / 2, box.y + 12);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + width, box.y + 12, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => [await day("One"), await day("Three")]).toEqual(before.map((i) => i + 1));
  await expect(page.getByTestId("calendar-toast")).toContainText("3 events moved");
  await expect(chip(screen, "One")).toContainText("10:00");
});
