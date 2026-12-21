// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, type Page } from "@playwright/test";
// A temporary WebKit context has no OPFS. Use the same per-test persistent profile as the editor.
import { test } from "./replay/fixture.js";

async function openAgenda(page: Page, reload = false) {
  if (reload) await page.reload();
  else await page.goto("/#calendar");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-state", "local");
  const screen = page.getByTestId("calendar-screen");
  await expect(page.getByTestId("area-topbar").getByRole("button", { name: "New event" })).toBeEnabled();
  await screen.getByText("List", { exact: true }).click();
  await expect(screen.getByTestId("calendar-agenda")).toBeVisible();
  return screen;
}

async function dateInBrowser(page: Page, ahead = 0) {
  return page.evaluate((days) => {
    const date = new Date();
    return new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate() + days)).toISOString().slice(0, 10);
  }, ahead);
}

test("Agenda creates a repeating event, isolates an exception and can edit the whole series", async ({ page }) => {
  const screen = await openAgenda(page);
  const editor = page.getByTestId("event-dialog");
  const agenda = screen.getByTestId("calendar-agenda");
  const title = editor.getByLabel("Title");
  const today = await dateInBrowser(page);
  await page.getByTestId("area-topbar").getByRole("button", { name: "New event" }).click();
  await title.fill("Design review");
  await editor.getByLabel("Date", { exact: true }).fill(today);
  await editor.getByLabel("Start", { exact: true }).fill("09:30");
  await editor.getByRole("button", { name: /^Duration/ }).click();
  await page.getByRole("menuitem", { name: "1h 30m" }).click();
  await expect(editor.getByLabel("End", { exact: true })).toHaveValue("11:00");
  await editor.getByRole("button", { name: /^Repeat/ }).click();
  await page.getByRole("menuitem", { name: "Daily" }).click();
  await editor.getByLabel("Last date").fill(await dateInBrowser(page, 2));
  await editor.getByLabel("Location").fill("Vienna");
  await editor.getByLabel("Notes").fill("Agenda for the team");
  await editor.getByRole("button", { name: "Create", exact: true }).click();
  await expect(editor).toBeHidden();
  const reviews = agenda.getByText("Design review", { exact: true });
  await expect(reviews).toHaveCount(3);

  await reviews.nth(1).click();
  await expect(editor.getByLabel("Notes")).toHaveValue("Agenda for the team");
  await title.fill("One-off review");
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(reviews).toHaveCount(2);
  await agenda.getByText("One-off review", { exact: true }).click();
  await editor.getByText("Entire series", { exact: true }).click();
  await expect(title).toHaveValue("Design review");
  await expect(editor.getByLabel("Date", { exact: true })).toHaveValue(today);
  await title.fill("Group review");
  await title.press("Control+Enter");
  await expect(editor).toBeHidden();
  await expect(agenda.getByText("Group review", { exact: true })).toHaveCount(2);
  await expect(agenda.getByText("One-off review", { exact: true })).toBeVisible();

  await openAgenda(page, true);
  await expect(agenda.getByText("Group review", { exact: true })).toHaveCount(2);
  await expect(agenda.getByText("One-off review", { exact: true })).toBeVisible();
});

test("Calendar editor validates links and fits a phone viewport", async ({ page }) => {
  const screen = await openAgenda(page);
  await page.getByTestId("area-topbar").getByRole("button", { name: "New event" }).click();
  const editor = page.getByTestId("event-dialog");
  await editor.getByLabel("Title").fill("Travel");
  await editor.getByLabel("Link").fill("file:///tmp/meeting");
  await page.setViewportSize({ width: 390, height: 820 });
  await expect.poll(() => editor.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await editor.getByRole("button", { name: "Create", exact: true }).click();
  await expect(editor.getByRole("alert")).toContainText("HTTP or HTTPS");
  await editor.getByLabel("Link").fill("https://example.org/meeting");
  await editor.getByRole("button", { name: "Create", exact: true }).click();
  await expect(editor).toBeHidden();
});

test("Calendar navigates the full agenda, including overflow items and links in invitations", async ({ page }) => {
  const screen = await openAgenda(page);
  await page.evaluate(async () => {
    const { client } = (window as unknown as { __based: { client: { agents(action: unknown): Promise<unknown> } } }).__based;
    const today = new Date().setHours(9, 0, 0, 0);
    for (const [i, title] of ["Standup", "Pricing", "Review", "Call with Nora", "Flight"].entries()) {
      const startMs = today + i * 3600000;
      const fields = { title, startMs, endMs: startMs + 1800000, allDay: false,
        zone: Intl.DateTimeFormat().resolvedOptions().timeZone, notes: i === 3 ? "Room https://meet.google.com/abc-defg-uvw" : "" };
      await client.agents({ op: "calendarChange", change: { kind: "create", fields } });
    }
  });
  await expect(screen.getByTestId("calendar-count")).toContainText("5 events");
  await page.keyboard.press("j");
  await page.keyboard.press("ArrowDown");
  await expect(screen.locator(".cal-list-item[data-selected]")).toContainText("Pricing");
  await page.keyboard.press("f");
  await screen.getByPlaceholder("Title, guest, location, calendar or link").fill("nora meet.google");
  await expect(screen.getByTestId("calendar-count")).toContainText("1 event");
  await page.keyboard.press("Enter");
  const dialog = page.getByTestId("event-dialog");
  await expect(dialog.getByRole("button", { name: "Join Google Meet" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.keyboard.press("Escape");
  await page.keyboard.press("m");
  await expect(screen.locator(".cal-month")).toBeVisible();
  await expect(screen.getByTestId("calendar-count")).toContainText("5 events");
  for (let i = 0; i < 4; i++) await page.keyboard.press("j");
  const selected = screen.locator(".cal-month [data-selected]");
  await expect(selected).toContainText("Call with Nora");
  await page.keyboard.press("j");
  await expect(selected).toContainText("Flight");
  // Key repeats arriving before a paint must each advance the selection.
  const repeat = (key: "j" | "k") => screen.locator(".cal-body").evaluate((el, key) => {
    for (let i = 0; i < 4; i++) el.dispatchEvent(new KeyboardEvent("keydown", { key, repeat: true, bubbles: true, cancelable: true }));
  }, key);
  await repeat("k");
  await expect(selected).toContainText("Standup");
  await repeat("j");
  await expect(selected).toContainText("Flight");
  await page.keyboard.press("k");
  await expect(selected).toContainText("Call with Nora");
  await page.keyboard.press("d");
  await expect(screen.getByTestId("calendar-count")).toContainText("5 events");
  await page.keyboard.press("ArrowRight");
  await expect(screen.getByTestId("calendar-count")).toContainText("No events");
  await page.keyboard.press("PageUp");
  await expect(screen.getByTestId("calendar-count")).toContainText("5 events");
});

test("Keyboard preview, cancel and save rescheduling, then open the same meeting notes from the phone editor and keyboard", async ({ page }) => {
  const screen = await openAgenda(page);
  await page.evaluate(async () => {
    const { client } = (window as unknown as { __based: { client: { agents(action: unknown): Promise<unknown> } } }).__based;
    const startMs = new Date().setHours(10, 0, 0, 0);
    const fields = { title: "Review call", startMs, endMs: startMs + 1800000, allDay: false,
      zone: Intl.DateTimeFormat().resolvedOptions().timeZone, location: "https://meet.google.com/abc-defg-uvw" };
    await client.agents({ op: "calendarChange", change: { kind: "create", fields } });
  });
  const row = screen.locator(".cal-list-item");
  const selected = screen.getByRole("region", { name: "Selected event" });
  await expect(row).toContainText("10:00");
  await page.keyboard.press("j");
  await expect(selected.getByRole("button", { name: "Join Google Meet" })).toBeVisible();
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Shift+ArrowDown");
  await expect(selected).toContainText("10:15");
  await expect(row).toContainText("10:00");
  await page.keyboard.press("Escape");
  await expect(selected).toContainText("10:00");
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Shift+ArrowDown");
  await expect(selected).toContainText("10:30");
  await page.keyboard.press("Enter");
  await expect(row).toContainText("10:30");
  await page.setViewportSize({ width: 360, height: 720 });
  await expect.poll(() => screen.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await row.click();
  const editor = page.getByTestId("event-dialog");
  await expect(editor.getByRole("button", { name: "Join Google Meet" })).toBeVisible();
  const notes = editor.getByRole("button", { name: "Meeting notes" });
  await notes.click();
  await expect(page).toHaveURL(/#call-/);
  const first = page.url();
  await page.setViewportSize({ width: 1280, height: 820 });
  await openAgenda(page);
  await expect(row).toContainText("10:30");
  await page.keyboard.press("j");
  await page.keyboard.press("Shift+Enter");
  await expect(page).toHaveURL(first);
});
