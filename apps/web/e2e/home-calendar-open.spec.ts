// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
import { classicHome } from "./classic-home.js";

// This spec is about the classic Home; Daily Home has its own (daily-home.spec.ts).
test.beforeEach(({ context }) => classicHome(context));

type App = { __based: { client: { agents(query: unknown): Promise<unknown>; calls(query: { op: "list" }): Promise<{ id: string }[]> } } };
const calls = (page: Page) => page.evaluate(async () =>
  (await (window as unknown as App).__based.client.calls({ op: "list" })).map(c => c.id).sort());

async function setup(page: Page, title: string, kind: "reminder" | "day" | "series") {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.evaluate(async ({ title, kind }) => {
    const start = new Date();
    start.setDate(start.getDate() + 1);
    start.setHours(kind === "day" ? 0 : 11, 0, 0, 0);
    const end = new Date(start);
    if (kind === "day") end.setDate(end.getDate() + 1);
    else end.setMinutes(30);
    const fields = { title, startMs: start.getTime(), endMs: end.getTime(), allDay: kind === "day",
      zone: Intl.DateTimeFormat().resolvedOptions().timeZone, ...(kind === "series" ? { recurrence: { frequency: "weekly" } } : {}) };
    await (window as unknown as App).__based.client.agents({ op: "calendarChange", change: { kind: "create", fields } });
  }, { title, kind });
  const row = page.getByTestId("home-list").getByTestId("home-row").filter({ hasText: title }).first();
  await expect(row).toBeVisible();
  return row;
}

for (const [kind, title] of [["reminder", "Pay hosting"], ["day", "Day off"], ["series", "Weekly review"]] as const) {
  test("Home opens the calendar without meeting notes: " + kind, async ({ page }) => {
    const row = await setup(page, title, kind);
    const before = await calls(page);
    if (kind === "reminder") await row.dblclick();
    else {
      await row.click();
      await expect(page.getByTestId("home-preview")).toContainText(title);
      if (kind === "day") await page.getByTestId("home-list").press("Enter");
      else await page.getByTestId("home-preview").getByRole("button", { name: "Open event" }).click();
    }
    await expect(page.getByTestId("calendar-screen")).toBeVisible();
    await expect(page.getByTestId("event-dialog").getByLabel("Title")).toHaveValue(title);
    expect(await calls(page)).toEqual(before);
  });
}

test("Explicit Meeting notes reopens the same occurrence without recording", async ({ page }) => {
  const row = await setup(page, "Weekly review", "series");
  const before = await calls(page);
  const open = async () => {
    await row.click();
    await page.getByTestId("home-preview").getByRole("button", { name: "Meeting notes" }).click();
    await expect(page.getByTestId("call-not-recorded")).toBeVisible();
    return calls(page);
  };
  const first = await open();
  expect(first).toHaveLength(before.length + 1);
  await page.goto("/#home");
  expect(await open()).toEqual(first);
});
