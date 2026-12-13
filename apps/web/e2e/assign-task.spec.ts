// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

// Elijá 13.12.2026 (Codex-Review F16/F23): „Assign task“ legt immer eine Aufgabe in Tasks an oder nimmt eine
// bestehende. Der Agent steht danach im Feld „Assignee“ der Aufgabe, der Lauf zeigt auf sie.

type Client = { agents: (q: unknown) => Promise<unknown> };
const agents = <T,>(page: Page, q: unknown) =>
  page.evaluate((query) => (globalThis as unknown as { __based: { client: Client } }).__based.client.agents(query), q) as Promise<T>;

test("Assign task: neue Aufgabe in Tasks, dann eine bestehende an einen zweiten Agenten", async ({ page }) => {
  await page.goto("/#team");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await agents(page, { op: "createAgent", input: { name: "Writer" } });
  const agentsList = page.getByTestId("team-agents");
  await agentsList.getByRole("button", { name: "Assign a task to Main agent" }).click();
  const dialog = page.getByTestId("team-assign-dialog");
  await dialog.getByRole("textbox", { name: /^Task/ }).fill("Draft the launch post\nShort, friendly, one link");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(dialog).toHaveCount(0);

  // Die Aufgabe steht in Tasks
  await page.goto("/#tasks");
  const tracker = page.getByTestId("tasks-tracker");
  await expect(tracker.getByRole("row").filter({ hasText: "Draft the launch post" })).toBeVisible();

  // Bestehende Aufgabe an Writer: per Tastatur suchen, wählen, ⌘↵
  await page.goto("/#team");
  await agentsList.getByRole("button", { name: "Assign a task to Writer" }).click();
  await dialog.getByRole("radio", { name: "Existing task" }).click();
  await page.keyboard.type("launch");
  const list = dialog.getByTestId("team-assign-tasks");
  await expect(list.getByRole("option", { name: /Draft the launch post/ })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(dialog).toHaveCount(0);
  const runs = await agents<Array<{ data: { taskRowID?: string; title?: string } }>>(page, { op: "runs" });
  const onTask = runs.filter((r) => r.data.taskRowID);
  expect(onTask).toHaveLength(2);
  expect(new Set(onTask.map((r) => r.data.taskRowID)).size).toBe(1);
});
