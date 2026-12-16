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
  await shots(page, "team-assign-existing");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(dialog).toHaveCount(0);
  const runs = await agents<Array<{ data: { taskRowID?: string; title?: string } }>>(page, { op: "runs" });
  const onTask = runs.filter((r) => r.data.taskRowID);
  expect(onTask).toHaveLength(2);
  expect(new Set(onTask.map((r) => r.data.taskRowID)).size).toBe(1);
});

// Codex-Review F22: Ziel, Stand und Budget eines Projekts direkt in der Projektseite ändern (Taste E)
test("Projekt bearbeiten: E öffnet den Dialog, Ziel und Stand werden gespeichert", async ({ page }) => {
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const p = await agents<{ id: string }>(page, { op: "createProject", name: "Spring launch" });
  await page.goto(`/#project-${p.id}`);
  const detail = page.getByTestId("project-detail");
  await expect(detail.getByRole("heading", { name: "Spring launch", exact: true })).toBeVisible();
  await expect(detail.getByText("No goal set", { exact: true })).toBeVisible();
  await expect(detail.getByText("Active", { exact: true })).toBeVisible();
  await page.keyboard.press("e");
  const dialog = page.getByTestId("project-edit-dialog");
  await expect(dialog.getByRole("textbox", { name: "Name" })).toBeFocused();
  await dialog.getByRole("textbox", { name: "Goal" }).fill("Ship the beta to 50 testers");
  await dialog.getByRole("radio", { name: "Paused" }).click();
  await dialog.getByRole("textbox", { name: /Budget/ }).fill("abc");
  await expect(dialog).toContainText("Enter an amount");
  await dialog.getByRole("textbox", { name: /Budget/ }).fill("0");
  await dialog.getByRole("checkbox", { name: "Block outgoing email" }).check();
  await dialog.getByRole("button", { name: "Edit rules" }).click();
  const rules = dialog.getByRole("textbox", { name: "Project rules" });
  await expect(rules).toHaveValue("deny based.mail_send");
  await rules.fill("deny based.mail_send\ninvalid");
  await expect(dialog.getByRole("button", { name: /^Save/ })).toBeDisabled();
  await rules.fill("deny based.mail_send\nask based.create_page");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(dialog).toHaveCount(0);
  // Der Stand steht neben dem Prüfmodus, das Ziel unter dem Projektnamen.
  await expect(detail.getByText("Paused", { exact: true })).toBeVisible();
  await expect(detail.getByText("Ship the beta to 50 testers", { exact: true })).toBeVisible();
  await expect(detail.getByText("No goal set", { exact: true })).toHaveCount(0);
  await page.keyboard.press("e");
  await expect(dialog.getByRole("textbox", { name: "Goal" })).toHaveValue("Ship the beta to 50 testers");
  await expect(dialog.getByRole("radio", { name: "Paused" })).toBeChecked();
  await expect(dialog.getByRole("textbox", { name: /Budget/ })).toHaveValue("0");
  await expect(dialog.getByRole("checkbox", { name: "Block outgoing email" })).toBeChecked();
  await expect(rules).toHaveValue("deny based.mail_send\nask based.create_page");
});

/** Fotos (BASED_SCREENSHOTS=1, Chromium): docs/design/screens/web-<name>-<theme>-<breite>.png, drei Größen, hell und dunkel. */
async function shots(page: Page, name: string) {
  if (process.env.BASED_SCREENSHOTS !== "1" || test.info().project.name !== "chromium") return;
  const back = page.viewportSize();
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; document.documentElement.style.colorScheme = t; }, theme);
    for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
      await page.setViewportSize(size);
      await page.waitForTimeout(250);
      await page.screenshot({ path: `../../docs/design/screens/web-${name}-${theme}-${size.width}.png` });
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; document.documentElement.style.colorScheme = "light"; });
  if (back) await page.setViewportSize(back);
}
