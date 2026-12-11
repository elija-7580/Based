// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "@playwright/test";

// Aufgaben-Tracker (Elija 11.12.2026: Tasks mit Prioritäten, nach Projekten unterteilt): ⌘N → „New project tracker“
// legt die Datenbank „Tasks“ mit Status (fünf Stufen), Priority, Due, Project, Assignee und fünf Ansichten an.
// Fotos (BASED_SCREENSHOTS=1): docs/design/screens/web-task-tracker-<ansicht>-<theme>-<breite>.png.

for (const theme of ["light", "dark"] as const) {
  test(`Aufgaben-Tracker anlegen: Ansichten und Spalten (${theme})`, async ({ page, browserName }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.goto("/");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await page.keyboard.press("ControlOrMeta+n");
    const palette = page.getByTestId("new-palette");
    await expect(palette).toBeVisible();
    await page.keyboard.type("tracker");
    await palette.getByRole("option", { name: "New project tracker" }).click();

    for (const name of ["All tasks", "Board", "Gantt", "By project", "Calendar"]) await expect(page.getByRole("tab", { name, exact: true })).toBeVisible();
    for (const column of ["Name", "Status", "Priority", "Due", "Project", "Assignee"]) await expect(page.getByRole("columnheader").getByRole("button", { name: column, exact: true })).toBeVisible();
    // Board nach Status: fünf Spalten, die Spalte ohne Status ist zugeklappt
    await page.getByRole("tab", { name: "Board", exact: true }).click();
    for (const column of ["Not started", "In progress", "In review", "Completed", "Canceled"]) await expect(page.getByText(column, { exact: true }).first()).toBeVisible();
    await expect(page.getByRole("region", { name: "Hidden groups" }).getByRole("button", { name: "No Status" })).toBeVisible();
    await page.getByRole("tab", { name: "All tasks", exact: true }).click();

    if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") {
      for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
        await page.setViewportSize(size);
        await page.waitForTimeout(300);
        await page.mouse.move(0, 0);
        await page.screenshot({ path: `../../docs/design/screens/web-task-tracker-table-${theme}-${size.width}.png` });
      }
    }
    for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
      await page.setViewportSize(size);
      await page.waitForTimeout(200);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    }
  });
}
