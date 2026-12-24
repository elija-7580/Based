// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

// Durchgang „Funktionen je Bereich“ (Elijá 14.12.2026): Tasks hängt nicht mehr am KI-Schalter und hat „New task“ im
// Kopf, Bereiche schaltet man je Bereich (Settings → Appearance → Areas), die Icon-Leiste bleibt im kleinen Fenster,
// Calendar blättert wochenweise, Mail ohne Konto hat dieselbe Leiste und denselben Kopf wie jeder Bereich.

async function ready(page: Page, hash = "", size = { width: 1280, height: 820 }) {
  await page.setViewportSize(size);
  await page.goto("/" + hash);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}

const nav = (page: Page) => page.getByRole("navigation", { name: "Workspace" });
const railNames = (page: Page) => nav(page).getByTestId("rail").locator(":scope > .rail-btn:not(.rail-create)").evaluateAll((bs) => bs.map((b) => (b.getAttribute("aria-label") ?? "").split(",")[0]!));

test("ohne KI: Tasks bleibt, mit „New task“ im Kopf, ohne Requests und Workflow", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("based.ai", "false"));
  await ready(page, "#tasks");
  expect(await railNames(page)).toContain("Tasks");
  const newTask = page.getByRole("button", { name: "New task" });
  await expect(newTask).toBeVisible();
  await expect(page.getByRole("button", { name: "Requests" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Workflow" })).toHaveCount(0);
});

test("Schalter je Bereich: Mail aus- und wieder einblenden, Leiste folgt sofort", async ({ page }) => {
  await ready(page, "#home");
  expect(await railNames(page)).toContain("Mail");
  const settings = async () => {
    await nav(page).getByRole("button", { name: "Settings", exact: true }).click();
    await expect(nav(page)).toBeHidden();
    // 24.12.2026: die Bereiche der Seitenleiste stehen auf dem Reiter „Sidebar“ unter Preferences.
    await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Preferences", exact: true }).click();
    await page.getByTestId("settings-tabs").getByRole("radio", { name: "Sidebar" }).click();
  };
  const back = () => page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Back", exact: true }).click();
  await settings();
  const section = page.getByTestId("settings-section-areas");
  await expect(section).toBeVisible();
  const mail = section.getByRole("switch", { name: /^Mail/ });
  await expect(mail).toBeChecked();
  await mail.click();
  await expect(mail).not.toBeChecked();
  await back();
  await expect(nav(page)).toBeVisible();
  await expect.poll(() => railNames(page)).not.toContain("Mail");
  await settings();
  await expect(mail).not.toBeChecked();
  // Settings selbst lässt sich nicht abschalten
  await expect(section.getByRole("switch", { name: /^Settings/ })).toHaveCount(0);
  await mail.click();
  await expect(mail).toBeChecked();
  await back();
  await expect.poll(() => railNames(page)).toContain("Mail");
  // Wahl bleibt nach dem Neuladen
  await settings();
  await mail.click();
  await expect(mail).not.toBeChecked();
  await back();
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(nav(page)).toBeVisible();
  expect(await railNames(page)).not.toContain("Mail");
});

test("kleines Fenster: Icon-Leiste bleibt, nur ganz schmal klappt sie weg", async ({ page }) => {
  await ready(page, "", { width: 800, height: 600 });
  await expect(nav(page).getByTestId("rail")).toBeVisible();
  // Zeiger weg vom linken Rand: dort öffnet er die Leiste absichtlich schwebend (Hover-Peek), je nach Lage der Maus
  await page.mouse.move(400, 300);
  await page.setViewportSize({ width: 500, height: 700 });
  await expect(nav(page)).toBeHidden();
});

test("Mail ohne Server: Leiste, Kopf „Mail“, ein nächster Schritt", async ({ page }) => {
  await ready(page, "#mail");
  await expect(page.getByRole("heading", { name: "Mail", exact: true })).toBeVisible();
  await expect(page.getByTestId("mail-empty")).toBeVisible();
  await expect(page.getByTestId("mail-setup-nav")).toBeVisible();
});

test("Calendar: Wochen vor und zurück, „Today“ springt zurück", async ({ page }) => {
  await page.goto("/#prefs-connections");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.evaluate(() => {
    const pad = (n: number) => String(n).padStart(2, "0");
    const day = (offset: number) => { const d = new Date(); d.setDate(d.getDate() + offset); return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`; };
    const ev = (uid: string, title: string, lines: string[]) => ["BEGIN:VEVENT", `UID:${uid}`, `SUMMARY:${title}`, ...lines, "END:VEVENT"].join("\r\n");
    const work = ["BEGIN:VCALENDAR", "X-WR-CALNAME:Work",
      ev("1", "Standup", [`DTSTART:${day(1)}T090000`, `DTEND:${day(1)}T091500`]),
      ev("2", "Planning next week", [`DTSTART:${day(9)}T100000`, `DTEND:${day(9)}T110000`]),
      "END:VCALENDAR"].join("\r\n");
    const g = globalThis as unknown as { __based: { calendarICS?: (u: string) => Promise<string> } };
    g.__based.calendarICS = async () => work;
  });
  const section = page.getByTestId("settings-page");
  await section.getByRole("button", { name: "Connect Google calendar link" }).click();
  const dialog = page.getByTestId("connection-dialog");
  await dialog.getByLabel("Calendar link").fill("https://calendar.test/work.ics");
  await dialog.getByRole("button", { name: "Connect calendar" }).click();
  await expect(dialog).toHaveCount(0);

  await page.evaluate(() => { location.hash = "#calendar"; });
  const screen = page.getByTestId("calendar-screen");
  await expect(screen.getByTestId("calendar-count")).toContainText("next 7 days");
  await expect(screen.getByText("Standup")).toBeVisible();
  // During working hours the calendar can also offer a “Free today” shortcut.
  const today = screen.getByRole("button", { name: /^Today/ });
  await expect(today).toBeDisabled();
  await screen.getByRole("button", { name: "Next week" }).click();
  await expect(screen.locator(".cal-period")).toContainText("–");
  await expect(screen.getByText("Planning next week")).toBeVisible();
  await expect(screen.getByText("Standup")).toHaveCount(0);
  await expect(today).toBeEnabled();
  await today.click();
  await expect(screen.getByTestId("calendar-count")).toContainText("next 7 days");
  await page.keyboard.press("]");
  await expect(screen.getByText("Planning next week")).toBeVisible();
});
