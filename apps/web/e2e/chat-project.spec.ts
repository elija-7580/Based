// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "@playwright/test";

for (const width of [390, 1280]) {
  test(`chat model list stays reachable and preserves manual selection (${width})`, async ({ page }) => {
    await page.setViewportSize({ width, height: 720 });
    await page.addInitScript(() => {
      if (!localStorage.getItem("based.ai")) localStorage.setItem("based.ai", JSON.stringify({
        providers: { compatible: { baseURL: "https://mock.invalid/v1", models: ["First", "Second"] } },
      }));
    });
    await page.goto("/#chat");
    const chat = page.getByTestId("chat-page");
    const model = chat.getByRole("button", { name: /^Model:/ });
    await expect(model).toContainText("First");
    await model.click();
    const menu = chat.getByRole("listbox", { name: "Model" });
    await expect(menu).toBeInViewport({ ratio: 0.99 });
    await menu.getByRole("option", { name: /Second/ }).click();
    await expect(model).toContainText("Second");
    await model.press("ArrowDown");
    await expect(menu.getByRole("option", { selected: true })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(model).toBeFocused();
    await page.reload();
    await expect(model).toContainText("Second");
    if (width < 640) {
      await chat.getByRole("button", { name: "Chats", exact: true }).click();
      await chat.getByRole("button", { name: "Back to chat" }).click();
      await expect(model).toBeVisible();
    }
  });
}

test("project requests and drafts remain separate from general chat", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 750 });
  await page.goto("/#chat");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const project = await page.evaluate(async () => {
    const api = (globalThis as unknown as { __based: { client: { agents(q: unknown): Promise<{ id: string }> } } }).__based.client;
    return await api.agents({ op: "createProject", name: "Portfolio" });
  });
  const scope = page.getByTestId("chat-scope").getByRole("button");
  const choose = async (name: string) => {
    await scope.click();
    await page.getByRole("menuitem", { name }).click();
  };
  await choose("Portfolio");
  const input = page.getByLabel("Ask the main agent", { exact: true });
  await input.fill("Select a cover image");
  await page.getByRole("button", { name: "Set up a model", exact: true }).press("Enter");
  await expect(page.getByTestId("ai-settings")).toBeVisible();
  await expect(input).toBeInViewport({ ratio: 1 });
  await expect(input).toHaveValue("Select a cover image");
  await page.getByRole("button", { name: "Back to project" }).press("Enter");
  await choose("General chat");
  await expect(page.getByTestId("project-thread")).toHaveCount(0);
  await choose("Portfolio");
  await expect(input).toHaveValue("Select a cover image");
  await input.press("Enter");
  await expect(page.getByTestId("project-thread")).toContainText("Select a cover image");
  await expect(input).toHaveValue("");
  const tasks = await page.evaluate(() =>
    (globalThis as unknown as { __based: { client: { agents(q: unknown): Promise<{ data: { projectID?: string; input: string } }[]> } } }).__based.client.agents({ op: "tasks" }));
  expect(tasks.find((t) => t.data.input === "Select a cover image")?.data.projectID).toBe(project.id);
  await page.goto("/#chat-project/missing");
  await expect(input).toBeDisabled();
  await expect(page.getByTestId("project-thread")).not.toContainText("Select a cover image");
  await choose("General chat");
  await expect(page.getByTestId("chat-messages")).toBeVisible();
});
