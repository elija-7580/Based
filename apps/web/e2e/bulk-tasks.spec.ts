// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Elijá, 25.12.2026 (Bild von Calendar → List mit 31 Überfälligen): „bei so Listen wie den Tasks hätte ich gerne bulk
// actions wie ⌘A und dann alle tun“. Überall dieselben Tasten wie auf Home und ein Undo für alles.
// Fotos (BASED_SCREENSHOTS=1, Chromium): test-results/screens/web-bulk-<zustand>-<theme>-<breite>.png.
import { expect, test, type Page } from "@playwright/test";

const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }];
const command = <T>(page: Page, c: unknown) => page.evaluate((x) => (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<unknown> } } }).__based.client.command(x), c) as Promise<T>;

async function shots(page: Page, name: string, theme: string, browserName: string) {
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") await page.screenshot({ path: `test-results/screens/web-bulk-${name}-${theme}-${size.width}.png` });
  }
  await page.setViewportSize(SIZES[0]!);
}

async function calendarList(page: Page, overdue: number) {
  await page.goto("/#calendar");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("area-topbar").getByRole("button", { name: "New event" })).toBeEnabled();
  await command(page, { op: "seedDueTasks", overdue });
  await page.keyboard.press("l");
  const tasks = page.getByTestId("calendar-agenda").getByTestId("calendar-due-task");
  await expect(tasks.filter({ hasText: "File the tax return" })).toBeVisible();
  return tasks;
}

for (const theme of ["light", "dark"] as const) {
  test(`Calendar list: select all tasks, mark them done together, one undo brings all back (${theme})`, async ({ page, browserName }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize(SIZES[0]!);
    // Mehr als 50: „alle“ sind wirklich alle, nicht die ersten 50.
    const tasks = await calendarList(page, 60);
    const total = 64; // 60 + tax return, rent, release, offsite
    await expect(tasks).toHaveCount(total);
    await page.keyboard.press("ControlOrMeta+a");
    const bar = page.getByTestId("calendar-tasks-bar");
    await expect(bar).toContainText(total + " tasks selected");
    await expect(page.locator(".cal-due-task[data-picked]")).toHaveCount(total);
    await shots(page, "calendar", theme, browserName);
    await page.keyboard.press("e");
    await expect(tasks).toHaveCount(0);
    const toast = page.getByTestId("calendar-toast");
    await expect(toast).toContainText(total + " tasks done.");
    await toast.getByRole("button", { name: "Undo" }).click();
    await expect(tasks).toHaveCount(total);
    // Und wieder weg, dann mit ⌘Z zurück.
    await page.keyboard.press("ControlOrMeta+a");
    await bar.getByRole("button", { name: /^Mark done/ }).click();
    await expect(tasks).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+z");
    await expect(tasks).toHaveCount(total);
  });
}

test("Calendar list: select all works from the moment the list is drawn", async ({ page }) => {
  const tasks = await calendarList(page, 6);
  await expect(tasks).toHaveCount(10);
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("e");
  await expect(tasks).toHaveCount(0);
  // Die Taste kommt, sobald die Zeilen wieder im DOM stehen, noch vor dem nächsten Bild.
  await page.evaluate(() => {
    const list = document.body;
    const seen = new MutationObserver(() => {
      if (list.querySelectorAll("[data-testid=calendar-due-task]").length !== 10) return;
      seen.disconnect();
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "a", ctrlKey: true, bubbles: true, cancelable: true }));
    });
    seen.observe(list, { subtree: true, childList: true });
  });
  await page.getByTestId("calendar-toast").getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".cal-due-task[data-picked]")).toHaveCount(10);
});

test("Calendar list: J, X, Shift+X, Shift+click and Escape pick tasks; E alone completes the current one", async ({ page }) => {
  const tasks = await calendarList(page, 6);
  await expect(tasks).toHaveCount(10);
  const picked = page.locator(".cal-due-task[data-picked]");
  await page.keyboard.press("j");
  await expect(tasks.first()).toHaveAttribute("data-selected", "true");
  await page.keyboard.press("x");
  await expect(picked).toHaveCount(1);
  for (const k of ["j", "j", "Shift+X"]) await page.keyboard.press(k);
  await expect(picked).toHaveCount(3);
  await page.keyboard.press("Escape");
  await expect(picked).toHaveCount(0);
  // Umschalt-Klick auf den Namen wählt, statt abzuhaken.
  await tasks.nth(5).locator("label").click({ modifiers: ["Shift"] });
  await expect(picked).toHaveCount(4);
  await expect(tasks).toHaveCount(10);
  await tasks.nth(3).locator("label").click({ modifiers: ["ControlOrMeta"] });
  await expect(picked).toHaveCount(3);
  await page.keyboard.press("e");
  await expect(tasks).toHaveCount(7);
  // Eine nach der anderen: die Tasten stehen danach auf der nächsten, ein Undo nimmt die Folge zurück.
  await page.keyboard.press("j");
  await page.keyboard.press("e");
  await page.keyboard.press("e");
  await expect(tasks).toHaveCount(5);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(tasks).toHaveCount(10);
});

for (const theme of ["light", "dark"] as const) {
  test(`Tasks: select all right after opening, mark done with E, one undo (${theme})`, async ({ page, browserName }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize(SIZES[0]!);
    await page.goto("/#tasks");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    const tracker = page.getByTestId("tasks-tracker");
    await expect(tracker).toBeVisible();
    const titles = ["Write the invoice", "Book the train", "Answer Mira", "Order coffee"];
    for (const title of titles) await command(page, { op: "newTask", title });
    const open = tracker.locator("[data-group-head]").filter({ hasText: "Not started" }).locator(".dbui-count").getByText("4", { exact: true });
    await expect(open).toBeVisible();
    await expect(tracker.getByRole("row").filter({ hasText: titles[3]! })).toBeVisible();
    await page.keyboard.press("ControlOrMeta+a");
    const bar = tracker.getByTestId("selection-bar");
    await expect(bar).toContainText("4 selected");
    await shots(page, "tasks", theme, browserName);
    await page.keyboard.press("e");
    await expect(open).toHaveCount(0);
    const note = tracker.getByTestId("gesture-note");
    await expect(note).toContainText("4 marked done");
    await note.getByRole("button", { name: "Undo" }).click();
    await expect(open).toBeVisible();
  });
}

for (const layout of ["Board", "List"] as const) for (const theme of ["light", "dark"] as const) {
  test(`Database ${layout}: select with clicks and keys, mark done together, one undo (${theme})`, async ({ page, browserName }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize(SIZES[0]!);
    await page.goto("/");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    const id = await command<string>(page, { op: "seedDueTasks", overdue: 3 });
    await page.goto("/#page-" + id);
    await expect(page.getByTestId("board")).toBeVisible();
    if (layout === "List") {
      await page.getByRole("button", { name: "Add view" }).click();
      await page.getByRole("menuitem", { name: /^List/ }).click();
      await expect(page.getByTestId("list-scroll")).toBeVisible();
    }
    const row = (title: string) => page.locator("[data-row-id]").filter({ hasText: title });
    const picked = page.locator("[data-row-id][data-picked]");
    const bar = page.getByTestId("selection-bar");
    await row("Overdue item 1").click({ modifiers: ["ControlOrMeta"] });
    await row("Overdue item 3").click({ modifiers: ["Shift"] });
    await expect(picked).toHaveCount(3);
    await expect(bar).toContainText("3 selected");
    await page.keyboard.press("Escape");
    await expect(picked).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+a");
    await expect(bar).toContainText("8 selected");
    await shots(page, layout.toLowerCase(), theme, browserName);
    await page.keyboard.press("e");
    // „Call the dentist“ war schon erledigt.
    const note = page.getByTestId("gesture-note");
    await expect(note).toContainText("7 marked done");
    await expect(picked).toHaveCount(0);
    await note.getByRole("button", { name: "Undo" }).click();
    if (layout === "Board") await expect(page.locator(".dbui-board-col").first().locator(".dbui-count").first()).toHaveText("7");
  });
}
