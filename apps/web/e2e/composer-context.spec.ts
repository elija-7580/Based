// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test as base, type Locator, type Page } from "@playwright/test";
import { inWorkspace } from "./persistent-workspace.js";

const test = base.extend({
  page: async ({ playwright, browserName, baseURL }, use) => {
    await inWorkspace(playwright[browserName], baseURL!, use);
  },
});

const sizes = [[900, 600], [1280, 820]] as const;
type Hooks = { __basedTasks: { useRules(): void }; __based: { client: { agents<T>(action: unknown): Promise<T> } } };

async function check(page: Page, field: Locator, destination: string, scope?: string) {
  await expect(field).toBeEnabled();
  await field.fill("Review the launch plan");
  const composer = field.locator("xpath=ancestor::form[contains(@class,'composer-field')]");
  const controls = composer.getByRole("group", { name: "Message context", exact: true });
  await expect(controls).toBeVisible();
  await expect(controls).toContainText(destination);
  if (scope) await expect(controls).toContainText(scope);
  const send = composer.getByRole("button", { name: "Send", exact: true });
  await expect(send).toBeInViewport({ ratio: 1 });
  expect(await controls.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  expect(await composer.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  const strip = (await controls.boundingBox())!, action = (await send.boundingBox())!;
  expect(strip.y + strip.height).toBeLessThanOrEqual(action.y + 1);
  // Controls are keyboard reachable without editing, submitting or remounting the draft.
  await field.focus();
  // macOS WebKit includes buttons in keyboard navigation with Option-Tab.
  await page.keyboard.press(process.platform === "darwin" && test.info().project.name === "webkit" ? "Alt+Tab" : "Tab");
  await expect.poll(() => controls.evaluate(el => el.contains(document.activeElement))).toBe(true);
  await expect(field).toHaveValue("Review the launch plan");
  return composer;
}

for (const [width, height] of sizes) for (const theme of ["light", "dark"] as const) {
  test("Composer context and action strip · " + width + " · " + theme, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript(t => {
      (globalThis as { __basedWelcome?: boolean }).__basedWelcome = false;
      localStorage.setItem("based.ai.enabled", "true");
      localStorage.setItem("based.appearance", JSON.stringify({ theme: t }));
    }, theme);
    await page.goto("/#home");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await page.waitForFunction(() => "__basedTasks" in globalThis);
    const project = await page.evaluate(async () => {
      const { __based: { client }, __basedTasks } = globalThis as unknown as Hooks;
      __basedTasks.useRules();
      return client.agents<{ id: string }>({ op: "createProject", name: "Studio review" });
    });
    const shots = async (label: string) => {
      if (process.env.BASED_SCREENSHOTS === "1") await page.screenshot({ path: info.outputPath(label + ".png"), animations: "disabled" });
    };
    await check(page, page.locator("#home-ask"), "Main agent", "Ask before edits");
    await shots("home");
    await page.goto("/#chat/main");
    await check(page, page.getByRole("textbox", { name: "Message the main agent", exact: true }), "Main agent", "Ask before edits");
    await shots("main");
    await page.goto("/#chat");
    const general = page.getByTestId("chat-page").locator("textarea.composer-input");
    const generalComposer = await check(page, general, "General chat");
    await expect(generalComposer.getByTestId("chat-permission")).toBeVisible();
    await expect(generalComposer.getByTestId("chat-model")).toBeVisible();
    await shots("general");
    await page.goto("/#chat-project/" + project.id);
    await expect(page.getByTestId("project-thread")).toBeVisible();
    const composer = await check(page, page.getByRole("textbox", { name: "Ask the main agent", exact: true }), "Studio review", "Ask before edits");
    await expect(composer.getByRole("button", { name: "Schedule", exact: true })).toBeVisible();
    await shots("project");
    // All four views are local drafts; tabbing through the existing controls never sends one.
    const tasks = await page.evaluate(() => (globalThis as unknown as Hooks).__based.client.agents<unknown[]>({ op: "tasks" }));
    expect(tasks).toHaveLength(0);
  });
}

test("Phone composer retains the labeled project schedule and empty general scope", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    (globalThis as { __basedWelcome?: boolean }).__basedWelcome = false;
    localStorage.setItem("based.ai.enabled", "true");
  });
  await page.goto("/#chat");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("chat-messages")).toBeVisible();
  await expect(page.locator(".chat-contexts").getByText("General chat", { exact: true })).toHaveCount(0);
  await page.waitForFunction(() => "__basedTasks" in globalThis);
  const project = await page.evaluate(async () => {
    const { __based: { client }, __basedTasks } = globalThis as unknown as Hooks;
    __basedTasks.useRules();
    return client.agents<{ id: string }>({ op: "createProject", name: "Studio review" });
  });
  await page.goto("/#chat-project/" + project.id);
  const input = page.getByRole("textbox", { name: "Ask the main agent", exact: true });
  await expect(input).toBeEnabled();
  await input.fill("Review the launch plan");
  const schedule = page.locator(".chat-contexts").getByRole("button", { name: "Schedule", exact: true });
  await expect(schedule).toBeVisible();
  await expect(schedule).toHaveText("Schedule");
  await schedule.click();
  await expect(page.getByTestId("chat-schedule")).toBeVisible();
  await expect(input).toHaveValue("Review the launch plan");
  const tasks = await page.evaluate(() => (globalThis as unknown as Hooks).__based.client.agents<unknown[]>({ op: "tasks" }));
  expect(tasks).toHaveLength(0);
});
