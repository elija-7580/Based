// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kalender: ⌘A und ⌫ treffen nur, was zu sehen ist, und eine späte Antwort wirft nichts Angefangenes weg.
import { expect, type Page } from "@playwright/test";
import { test } from "./replay/fixture.js";

type Based = { __based: { client: { agents(action: unknown): Promise<unknown>; calls(action: unknown): Promise<unknown> } } };
/** Donnerstag, 14. Januar 2027; `day` ist der Tag im Januar. */
async function open(page: Page, days: Record<string, number>) {
  await page.clock.install({ time: new Date(2027, 0, 14, 10, 0) });
  await page.addInitScript(() => localStorage.setItem("based.calendar.view", JSON.stringify("week")));
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#calendar");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const screen = page.getByTestId("calendar-screen");
  await expect(page.getByTestId("area-topbar").getByRole("button", { name: "New event" })).toBeEnabled();
  await page.evaluate(async (days) => {
    for (const [title, day] of Object.entries(days)) {
      const startMs = new Date(2027, 0, day, 11).getTime();
      await (window as unknown as Based).__based.client.agents({ op: "calendarChange", change: { kind: "create", fields: { title, startMs, endMs: startMs + 3600000, allDay: false, zone: Intl.DateTimeFormat().resolvedOptions().timeZone } } });
    }
  }, days);
  return { screen, event: (title: string) => screen.locator(".cal-event", { hasText: title }) };
}

test("Hidden weekends stay out of select all and delete", async ({ page }) => {
  const { screen, event } = await open(page, { Standup: 14, Review: 15, "Saturday run": 16 });
  await expect(event("Saturday run")).toBeVisible();
  await screen.locator(".cal-body").focus();
  await page.keyboard.press("h");
  await expect(event("Saturday run")).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+a");
  await expect(screen.getByTestId("calendar-group")).toContainText("2 events selected");
  await page.keyboard.press("Backspace");
  await expect(event("Standup")).toHaveCount(0);
  await expect(event("Review")).toHaveCount(0);
  await page.keyboard.press("h");
  await expect(event("Saturday run")).toBeVisible();
});

test("Meeting notes that arrive late do not discard an event edited in the meantime", async ({ page }) => {
  const { event } = await open(page, { Standup: 14, Review: 15 });
  await page.evaluate(() => {
    const { client } = (window as unknown as Based).__based;
    const real = client.calls.bind(client);
    client.calls = async (action) => {
      if ((action as { op: string }).op === "eventNotes") await new Promise<void>((done) => { (window as unknown as { answer: () => void }).answer = done; });
      return real(action);
    };
  });
  const editor = page.getByTestId("event-dialog");
  await event("Standup").click();
  await editor.getByRole("button", { name: "Meeting notes" }).click();
  await event("Review").click();
  const title = editor.getByRole("textbox", { name: "Title" });
  await expect(title).toHaveValue("Review");
  await title.fill("Review with Nora");
  await page.evaluate(() => (window as unknown as { answer: () => void }).answer());
  await expect(page.getByTestId("calendar-toast")).toContainText("Save or cancel this event first");
  await expect(title).toHaveValue("Review with Nora");
  await expect(page).toHaveURL(/#calendar/);
});

test("With every calendar hidden, keys touch nothing unseen, and a new event says where it went", async ({ page }) => {
  const { screen, event } = await open(page, { Standup: 14 });
  await expect(event("Standup")).toBeVisible();
  await page.getByTestId("area-sidebar").getByRole("checkbox", { name: "Based" }).uncheck();
  await expect(screen).toContainText("All calendars hidden");
  await screen.locator(".cal-body").focus().catch(() => undefined);
  await page.keyboard.press("ControlOrMeta+a");
  await expect(screen.getByTestId("calendar-group")).toHaveCount(0);
  await page.keyboard.press("Backspace");
  await page.keyboard.press("q");
  const field = screen.getByRole("textbox", { name: "Quick entry" });
  await field.fill("Review tomorrow 15:00");
  await field.press("Enter");
  await expect(page.getByTestId("calendar-toast")).toContainText("Event created in Based, which is hidden right now.");
  await field.press("Escape");
  await page.keyboard.press("Backspace");
  await screen.getByRole("button", { name: "Show all" }).click();
  await expect(event("Standup")).toBeVisible();
  await expect(event("Review")).toBeVisible();
});

test("An event that runs past midnight stays under the pointer when it is dragged on its second day", async ({ page }) => {
  const { screen, event } = await open(page, {});
  await page.evaluate(async () => {
    const startMs = new Date(2027, 0, 13, 23).getTime();
    await (window as unknown as Based).__based.client.agents({ op: "calendarChange", change: { kind: "create", fields: { title: "Night train", startMs, endMs: startMs + 4 * 3600000, allDay: false, zone: Intl.DateTimeFormat().resolvedOptions().timeZone } } });
  });
  // Die Woche beginnt heute, am Donnerstag: zu sehen ist nur das Stück bis 03:00.
  await expect(event("Night train")).toHaveCount(1);
  const second = event("Night train");
  await second.scrollIntoViewIfNeeded();
  const box = (await second.boundingBox())!;
  const hour = box.height / 3;
  // Um 00:30 gegriffen, zwei Stunden tiefer abgelegt: 01:00 bis 05:00.
  await second.dragTo(second, { sourcePosition: { x: box.width / 2, y: hour / 2 }, targetPosition: { x: box.width / 2, y: hour * 2.5 } });
  await expect(event("Night train")).toHaveCount(1);
  await expect(event("Night train")).toContainText("01:00");
  await expect(screen.getByTestId("calendar-group")).toHaveCount(0);
});
