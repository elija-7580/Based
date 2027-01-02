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
  const writer = await agents<{ id: string }>(page, { op: "createAgent", input: { name: "Writer" } });
  const project = await agents<{ id: string }>(page, { op: "createProject", name: "Launch" });
  const form = page.getByTestId("team-assignment");
  const task = form.getByRole("textbox", { name: /^Task/ });
  await expect(task).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(form.getByTestId("team-assign-to")).toContainText("Main agent");
  await form.getByTestId("team-assign-project").getByRole("button").click();
  await page.getByRole("menuitem", { name: "Launch" }).click();
  await task.fill("Draft the launch post");
  await task.press("Shift+Enter");
  await page.keyboard.insertText("Short, friendly, one link");
  await expect(form.getByTestId("team-assigned")).toHaveCount(0);
  await task.press("Enter");
  const preview = page.getByTestId("agents-preview");
  await expect(form).toBeHidden();
  await expect(preview).toContainText("Draft the launch post");
  type Run = { data: { taskRowID?: string; projectID?: string; agentID?: string } };
  const runs = async () => (await agents<Run[]>(page, { op: "runs" })).filter(r => r.data.taskRowID);
  const created = await runs();
  expect(created).toHaveLength(1);
  expect(created[0]!.data.projectID).toBe(project.id);
  await preview.getByRole("button", { name: "Open task" }).click();
  await expect(page).toHaveURL(new RegExp("#page-" + created[0]!.data.taskRowID));

  await page.goto("/#tasks");
  const tracker = page.getByTestId("tasks-tracker");
  await expect(tracker.getByRole("row").filter({ hasText: "Draft the launch post" })).toBeVisible();

  // Bestehende Aufgabe an Writer, keine zweite Zeile in Tasks.
  await page.goto("/#team");
  await page.getByTestId("team-agents").getByRole("button", { name: /^Writer/ }).click();
  await page.locator(".area-topbar").getByRole("button", { name: /^Assign task/ }).click();
  await expect(form.getByTestId("team-assign-to")).toContainText("Writer");
  await form.getByRole("radio", { name: "Existing task" }).click();
  const search = form.getByRole("searchbox");
  await search.fill("launch");
  const list = form.getByTestId("team-assign-tasks");
  await expect(list.getByRole("option", { name: /Draft the launch post/ })).toHaveAttribute("aria-selected", "true");
  await shots(page, "team-assign-existing");
  await search.press("ControlOrMeta+Enter");
  await expect(form).toBeHidden();
  const onTask = await runs();
  expect(onTask).toHaveLength(2);
  expect(onTask.some(r => r.data.agentID === writer.id)).toBe(true);
  expect(new Set(onTask.map(r => r.data.taskRowID)).size).toBe(1);
});

test("Long task titles leave both link actions inside the run panel", async ({ page }) => {
  await page.goto("/#team");
  const form = page.getByTestId("team-assignment");
  const input = form.getByRole("textbox", { name: /^Task/ });
  const title = "Compare the onboarding notes for the next design review and prepare a short summary of the remaining decisions";
  await input.fill(title);
  await input.press("Enter");
  await page.getByTestId("agents-preview").getByRole("button", { name: /^Open run/ }).click();
  const connected = page.getByTestId("connected");
  await expect(connected.getByText(title, { exact: true })).toBeVisible();
  await expect(connected.getByRole("button", { name: "Link options" })).toBeVisible();
  await expect(connected.getByRole("button", { name: /^Link…/ })).toBeVisible();
  await connected.evaluate(el => el.scrollIntoView({ block: "center" }));
  await shots(page, "run-connected");
  for (const [width, height] of [[1280, 820], [900, 600], [1728, 1000], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => connected.evaluate(el => {
      const panel = el.parentElement!;
      const bounds = panel.getBoundingClientRect();
      return panel.scrollWidth <= panel.clientWidth + 1 && Array.from(el.querySelectorAll("button")).every(button => {
        const rect = button.getBoundingClientRect();
        // Zeilen hängen ihre Fläche 8 px links heraus, damit das Icon auf der Kante der Überschrift steht
        return rect.left >= bounds.left - 9 && rect.right <= Math.min(bounds.right, innerWidth) + 1;
      });
    }), { message: `Connected actions at ${width}` }).toBe(true);
  }
});

// Codex-Review F22: Ziel, Stand und Budget eines Projekts direkt in der Projektseite ändern (F2 wie überall)
test("Projekt bearbeiten: F2 öffnet den Dialog, Ziel und Stand werden gespeichert", async ({ page }) => {
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const p = await agents<{ id: string }>(page, { op: "createProject", name: "Spring launch" });
  await page.goto(`/#project-${p.id}`);
  const detail = page.getByTestId("project-detail");
  await expect(detail.getByRole("heading", { name: "Spring launch", exact: true })).toBeVisible();
  await expect(detail.getByText("Add a goal", { exact: true })).toBeVisible();
  const status = detail.getByRole("group", { name: "Status" });
  await expect(status.getByRole("button", { name: "Active" })).toBeVisible();
  await page.keyboard.press("F2");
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
  // Der Stand steht in den Eigenschaften, das Ziel unter dem Projektnamen.
  await expect(status.getByRole("button", { name: "Paused" })).toBeVisible();
  await expect(detail.getByText("Ship the beta to 50 testers", { exact: true })).toBeVisible();
  await expect(detail.getByText("Add a goal", { exact: true })).toHaveCount(0);
  await page.keyboard.press("F2");
  await expect(dialog.getByRole("textbox", { name: "Goal" })).toHaveValue("Ship the beta to 50 testers");
  await expect(dialog.getByRole("radio", { name: "Paused" })).toBeChecked();
  await expect(dialog.getByRole("textbox", { name: /Budget/ })).toHaveValue("0");
  await expect(dialog.getByRole("checkbox", { name: "Block outgoing email" })).toBeChecked();
  await expect(rules).toHaveValue("deny based.mail_send\nask based.create_page");
});

/** Fotos (BASED_SCREENSHOTS=1, Chromium): test-results/screens/web-<name>-<theme>-<breite>.png, drei Größen, hell und dunkel. */
async function shots(page: Page, name: string) {
  if (process.env.BASED_SCREENSHOTS !== "1" || test.info().project.name !== "chromium") return;
  const back = page.viewportSize();
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; document.documentElement.style.colorScheme = t; }, theme);
    for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
      await page.setViewportSize(size);
      await page.waitForTimeout(250);
      await page.screenshot({ path: `test-results/screens/web-${name}-${theme}-${size.width}.png` });
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; document.documentElement.style.colorScheme = "light"; });
  if (back) await page.setViewportSize(back);
}

test("Projekt ändern: ⌘Z nimmt genau diese Änderung zurück, ⇧⌘Z setzt sie wieder", async ({ page }) => {
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const p = await agents<{ id: string }>(page, { op: "createProject", name: "Spring launch", goal: "Find 50 testers" });
  await page.goto(`/#project-${p.id}`);
  const detail = page.getByTestId("project-detail");
  await expect(detail.getByText("Find 50 testers", { exact: true })).toBeVisible();
  await page.keyboard.press("F2");
  const dialog = page.getByTestId("project-edit-dialog");
  await dialog.getByRole("textbox", { name: "Goal" }).fill("Ship the beta");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(dialog).toHaveCount(0);
  await expect(detail.getByText("Ship the beta", { exact: true })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(detail.getByText("Find 50 testers", { exact: true })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(detail.getByText("Ship the beta", { exact: true })).toBeVisible();
});
