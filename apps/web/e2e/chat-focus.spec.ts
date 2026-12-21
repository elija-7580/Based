// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

test.use({ timezoneId: "Europe/Zurich" });

const schedules = (page: Page) => page.evaluate(() => (globalThis as unknown as {
  __based: { client: { agents(q: unknown): Promise<{ id: string; data: { prompt: string; projectID?: string; timeZone?: string; when: string } }[]> } };
}).__based.client.agents({ op: "schedules" }));

async function scripted(page: Page, steps: unknown[]) {
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.waitForFunction(() => "__basedChat" in window);
  await page.evaluate(s => (globalThis as unknown as {
    __basedChat: { useScript(steps: unknown[], delay: number): void };
  }).__basedChat.useScript(s, 10), steps);
}

test("schedule without sending, retain the draft, open and pause the saved routine", async ({ page }) => {
  await page.goto("/#chat");
  const field = page.getByLabel("Ask Based", { exact: true });
  await field.fill("/schedule Prepare my morning briefing");
  await field.press("Enter");
  const dialog = page.getByTestId("chat-schedule");
  await expect(dialog.getByRole("textbox", { name: "Task" })).toHaveValue("Prepare my morning briefing");
  await dialog.getByLabel("Date", { exact: true }).fill("2021-01-01");
  await expect(dialog).toContainText("in the future");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(field).toHaveValue("/schedule Prepare my morning briefing");
  expect(await schedules(page)).toHaveLength(0);
  await page.getByRole("button", { name: "Schedule", exact: true }).click();
  await dialog.getByRole("button", { name: /Repeat/ }).click();
  await page.getByRole("menuitem", { name: "Weekdays" }).click();
  await dialog.getByLabel("Time", { exact: true }).fill("07:15");
  await expect(dialog).toContainText("07:15 · Europe/Zurich");
  await dialog.getByRole("button", { name: /^Schedule/ }).click();
  const done = page.getByTestId("chat-scheduled");
  await expect(done).toBeVisible();
  expect(await schedules(page)).toMatchObject([{ data: { prompt: "Prepare my morning briefing", when: "weekdays 07:15", timeZone: "Europe/Zurich" } }]);
  await expect(page.getByTestId("user-message")).toHaveCount(0);
  await done.getByRole("button", { name: "Manage schedule" }).click();
  const row = page.getByTestId("team-routines").locator("[data-target]");
  await expect(row).toContainText("Prepare my morning briefing");
  await row.getByRole("button", { name: /Pause/ }).click();
  await expect(row.getByRole("button", { name: /Resume/ })).toBeVisible();
});

test("a project schedule retains its project without submitting a request", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 750 });
  await page.goto("/#chat");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const project = await page.evaluate(() => (globalThis as unknown as {
    __based: { client: { agents(q: unknown): Promise<{ id: string }> } };
  }).__based.client.agents({ op: "createProject", name: "Review" }));
  await page.goto("/#chat-project/" + project.id);
  const draft = page.getByLabel("Ask the main agent", { exact: true });
  await draft.fill("Collect open decisions");
  await page.getByRole("button", { name: "Schedule", exact: true }).click();
  const dialog = page.getByTestId("chat-schedule");
  await expect(dialog).toContainText("Review");
  await dialog.getByRole("button", { name: /^Schedule/ }).click();
  await page.getByTestId("chat-scheduled").getByRole("button", { name: "Done" }).click();
  await expect(draft).toHaveValue("Collect open decisions");
  expect(await schedules(page)).toMatchObject([{ data: { projectID: project.id, prompt: "Collect open decisions" } }]);
  await expect(page.getByTestId("project-thread")).not.toContainText("Collect open decisions");
});

test("read steps stay quiet, details and scheduling are available from a message", async ({ page }) => {
  await page.goto("/");
  await scripted(page, [{ thinking: "Checking notes" }, { tool: "list_pages", input: {} },
    { text: "No overdue items." }, { event: { type: "usage", model: "scripted", inputTokens: 120, outputTokens: 40 } }]);
  await page.keyboard.press("ControlOrMeta+j");
  const dock = page.getByTestId("chat-panel");
  const draft = dock.getByLabel("Ask Based", { exact: true });
  await draft.fill("Check deadlines");
  await draft.press("Enter");
  await expect(dock.getByTestId("assistant-message")).toHaveAttribute("data-done", "");
  await expect(dock.getByTestId("tool-card")).toBeHidden();
  await expect(dock.getByTestId("turn-usage")).toBeHidden();
  await dock.getByRole("button", { name: /Show details/ }).click();
  await expect(dock.getByTestId("tool-card")).toBeVisible();
  await expect(dock.getByTestId("turn-usage")).toContainText("160 tokens");
  await draft.fill("Separate draft");
  await dock.getByRole("button", { name: "Schedule this message" }).click();
  await expect(page.getByTestId("chat-schedule").getByRole("textbox", { name: "Task" })).toHaveValue("Check deadlines");
  await page.keyboard.press("Escape");
  await expect(draft).toHaveValue("Separate draft");
});

test("long answers follow the stream until the reader scrolls up", async ({ page }) => {
  await page.goto("/#chat");
  await scripted(page, [{ text: "A long paragraph of notes.\n\n".repeat(65), chunk: 240 }, { hold: true }]);
  const draft = page.getByLabel("Ask Based", { exact: true });
  await draft.fill("Outline the project");
  await draft.press("Enter");
  const messages = page.getByTestId("chat-messages");
  const distance = () => messages.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight);
  await expect(messages.getByTestId("chat-activity")).toContainText("Writing");
  await expect.poll(() => messages.evaluate(el => el.scrollTop)).toBeGreaterThan(100);
  await messages.evaluate(el => { el.scrollTop = 0; });
  await expect(page.getByRole("button", { name: "Jump to latest" })).toBeVisible();
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(messages.getByTestId("stopped")).toBeVisible();
  expect(await distance()).toBeGreaterThan(100);
  await page.getByRole("button", { name: "Jump to latest" }).click();
  await expect.poll(distance).toBeLessThan(2);
});

test("a paid task requires separate approval and switching cadence resets it", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("based.ai", JSON.stringify({
    providers: { compatible: { baseURL: "https://mock.invalid/v1", models: ["Example API"] } },
  })));
  await page.goto("/#chat");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.getByLabel("Ask Based", { exact: true }).fill("Draft my summary");
  await page.getByRole("button", { name: "Schedule", exact: true }).click();
  const dialog = page.getByTestId("chat-schedule");
  const save = dialog.getByRole("button", { name: /^Schedule/ });
  await expect(save).toBeDisabled();
  await page.keyboard.press("ControlOrMeta+Enter");
  expect(await schedules(page)).toHaveLength(0);
  await dialog.getByText("Allow possible API charges for each run").click();
  await expect(save).toBeEnabled();
  await dialog.getByRole("button", { name: /Repeat/ }).click();
  await page.getByRole("menuitem", { name: "Daily" }).click();
  await expect(save).toBeDisabled();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(await schedules(page)).toHaveLength(0);
});

test("thinking shows elapsed time and stops without leaving a live indicator", async ({ page }) => {
  await page.goto("/#chat");
  await scripted(page, [{ thinking: "Checking the calendar" }, { hold: true }]);
  const draft = page.getByLabel("Ask Based", { exact: true });
  await draft.fill("Plan the week");
  await draft.press("Enter");
  const activity = page.getByTestId("chat-activity");
  await expect(activity).toContainText("Thinking");
  await expect(activity.locator("time")).toHaveText(/^[1-9]\d*s$/);
  await expect(page.getByTestId("thinking")).toBeHidden();
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.getByTestId("stopped")).toBeVisible();
  await expect(activity.locator("time")).toHaveCount(0);
});

test("reviewing a request jumps to the approval without allowing the write", async ({ page }) => {
  await page.goto("/#chat");
  await scripted(page, [{ text: "Reading material.\n\n".repeat(65), chunk: 250 },
    { tool: "create_page", input: { title: "New plan" } }, { text: "Finished." }]);
  const draft = page.getByLabel("Ask Based", { exact: true });
  await draft.fill("Prepare a page");
  await draft.press("Enter");
  const messages = page.getByTestId("chat-messages");
  await expect(messages.getByTestId("chat-activity")).toContainText("Needs approval");
  await messages.evaluate(el => { el.scrollTop = 0; });
  await page.getByRole("button", { name: "Review request" }).click();
  const card = messages.getByTestId("tool-card");
  await expect(card).toHaveAttribute("data-status", "waiting");
  const deny = card.getByRole("button", { name: /^Deny/ });
  await expect(deny).toBeInViewport();
  await deny.click();
  await expect(card).toHaveAttribute("data-status", "failed");
});
