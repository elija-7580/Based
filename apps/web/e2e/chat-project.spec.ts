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
    await page.getByRole("button", { name: "Use this option" }).click();
    await expect(model).toContainText("Second");
    await model.press("ArrowDown");
    const active = await menu.getByRole("option", { selected: true }).getAttribute("id");
    await expect(chat.getByRole("combobox", { name: "Search model" })).toHaveAttribute("aria-activedescendant", active!);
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

test("an assignment from a page links its task and run back to that page", async ({ page }) => {
  await page.goto("/#library");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const id = await page.evaluate(() => {
    const api = globalThis as unknown as { __based: { client: { command(c: unknown): Promise<string> } } };
    return api.__based.client.command({ op: "createPage", title: "Review source" });
  });
  await page.goto("/#page-" + id);
  await page.getByRole("button", { name: "Assign to agent…", exact: true }).click();
  const assignment = page.getByTestId("source-assignment");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await assignment.getByRole("textbox", { name: "Instructions" }).fill("Review the draft");
  await assignment.getByRole("button", { name: "Assign", exact: true }).click();
  await expect(assignment.getByRole("button", { name: "Open run" })).toBeVisible();
  const links = await page.evaluate(id => {
    const api = globalThis as unknown as { __based: { client: { connected(id: string): Promise<{ type: string }[]> } } };
    return api.__based.client.connected(id);
  }, id);
  expect(links.map(link => link.type)).toEqual(expect.arrayContaining(["task", "run"]));
  await assignment.getByRole("button", { name: "Open run" }).click();
  // der Lauf öffnet als seine Seite (Zeile der Datenbank „Runs“, 24.12.2026)
  await expect(page).toHaveURL(/#page-/);
  await expect(page.getByTestId("run-row")).toBeVisible();
});

test("databases and boards delegate inline to a squad or main agent, once per submit", async ({ page }) => {
  await page.goto("/#library");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const ids = await page.evaluate(async () => {
    const c = (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<string>; agents(c: unknown): Promise<{ id: string }> } } }).__based.client;
    const editor = await c.agents({ op: "createAgent", input: { name: "Editor" } });
    await c.agents({ op: "createSquad", input: { name: "Launch crew", leaderID: editor.id, memberIDs: [editor.id] } });
    return [await c.command({ op: "createDatabase", title: "Partners", rows: 3 }), await c.command({ op: "createBoard", title: "Launch plan" })];
  });
  for (const id of ids) {
    await page.goto("/#page-" + id);
    const trigger = page.getByRole("button", { name: "Assign to agent…", exact: true });
    await expect(trigger).toHaveCount(1);
    await trigger.click();
    const assignment = page.getByTestId("source-assignment");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    if (id === ids[0]) {
      await assignment.getByTestId("source-recipient").getByRole("button").click();
      await page.getByRole("menuitem", { name: /Launch crew/ }).click();
    }
    const instructions = assignment.getByRole("textbox", { name: "Instructions" });
    await instructions.fill("Summarize next steps");
    await instructions.press("Enter");
    await expect(assignment.getByRole("button", { name: "Open task" })).toBeVisible();
    const links = await page.evaluate(async id => {
      const c = (globalThis as unknown as { __based: { client: { connected(id: string): Promise<{ type: string }[]> } } }).__based.client;
      return (await c.connected(id)).map(link => link.type);
    }, id);
    expect(links.filter(t => t === "task")).toHaveLength(1);
    expect(links.filter(t => t === "run")).toHaveLength(1);
    await assignment.getByRole("button", { name: "Done" }).click();
  }
});

test("pages, databases and boards never offer assignments with AI disabled", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("based.ai", "false"));
  await page.goto("/#library");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const ids = await page.evaluate(async () => {
    const c = (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<string> } } }).__based.client;
    return [
      await c.command({ op: "createPage", title: "Private notes" }),
      await c.command({ op: "createDatabase", title: "Partners", rows: 3 }),
      await c.command({ op: "createBoard", title: "Launch plan" }),
    ];
  });
  for (const id of ids) {
    await page.goto("/#page-" + id);
    await expect(page.getByTestId("page-content")).toBeVisible();
    await expect(page.getByRole("button", { name: "Assign to agent…", exact: true })).toHaveCount(0);
    await expect(page.getByTestId("source-assignment")).toHaveCount(0);
  }
});

test("Assign to agent schließt, wenn die offene Seite im Papierkorb landet, auch nach Restore", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const command = (c: unknown) => page.evaluate(q => (globalThis as unknown as { __based: { client: { command(q: unknown): Promise<string> } } }).__based.client.command(q), c);
  const id = await command({ op: "createPage", title: "Garden plan" });
  await page.goto("/#page-" + id);
  const trigger = page.getByRole("button", { name: "Assign to agent…", exact: true });
  const form = page.getByTestId("source-assignment");
  await trigger.click();
  await form.getByRole("textbox", { name: "Instructions" }).fill("Check the draft");
  await command({ op: "trash", ids: [id] });
  await expect(page.getByText("This page is in the Trash.")).toBeVisible();
  await expect(form).toHaveCount(0);
  await page.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(trigger).toBeVisible();
  await expect(form).toHaveCount(0);
  await trigger.click();
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(form).toHaveCount(0);
});
