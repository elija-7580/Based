// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test as base, type Locator, type Page } from "@playwright/test";
import { expectComposerRows } from "./composer-rows.js";
import { inWorkspace } from "./persistent-workspace.js";

const test = base.extend({
  page: async ({ playwright, browserName, baseURL }, use) => {
    await inWorkspace(playwright[browserName], baseURL!, use);
  },
});

const sizes = [[900, 600], [1280, 820]] as const;
type Hooks = { __basedTasks: { useRules(): void }; __based: { client: { agents<T>(action: unknown): Promise<T> } } };

async function check(page: Page, field: Locator, destination?: string) {
  await expect(field).toBeEnabled();
  await field.fill("Review the launch plan");
  const composer = field.locator("xpath=ancestor::form[contains(@class,'composer-field')]");
  const controls = composer.getByRole("group", { name: "Message context", exact: true });
  await expect(controls).toBeVisible();
  if (destination) await expect(controls).toContainText(destination);
  // Only choices stand here. What already holds by default is not written out (1. 1. 2027).
  expect(await controls.evaluate(el => (el as HTMLElement).innerText)).not.toMatch(/Main agent|General chat|will wait/);
  const send = composer.getByRole("button", { name: "Send", exact: true });
  await expect(send).toBeInViewport({ ratio: 1 });
  expect(await controls.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  expect(await composer.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await expectComposerRows(composer);
  // Controls are keyboard reachable without editing, submitting or remounting the draft.
  await field.focus();
  // macOS WebKit includes buttons in keyboard navigation with Option-Tab.
  const next = process.platform === "darwin" && test.info().project.name === "webkit" ? "Alt+Tab" : "Tab";
  const inside = () => controls.evaluate(el => el.contains(document.activeElement));
  for (let i = 0; i < 6 && !await inside(); i++) await page.keyboard.press(next);
  expect(await inside()).toBe(true);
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
    await check(page, page.locator("#home-ask"), "Project");
    await shots("home");
    await page.goto("/#chat/main");
    const mainComposer = await check(page, page.getByRole("textbox", { name: "Message the main agent", exact: true }));
    // Alles Übliche: kein Satz dazu, aber die Knöpfe stehen da.
    for (const name of [/^Attach$/, /^Planner: No model/]) await expect(mainComposer.getByRole("button", { name })).toBeVisible();
    await shots("main");
    await page.goto("/#chat");
    const general = page.getByTestId("chat-page").locator("textarea.composer-input");
    const generalComposer = await check(page, general, "Project");
    await expect(generalComposer.getByTestId("chat-permission")).toBeVisible();
    await expect(generalComposer.getByRole("button", { name: "Set up a model", exact: true })).toBeVisible();
    // A choice that deviates stays readable, in the same one row; the default may shrink to its sign.
    const permission = generalComposer.getByTestId("chat-permission");
    await permission.getByRole("button").click();
    await page.getByRole("menuitem", { name: /^Ask every time/ }).click();
    await expect.poll(() => permission.evaluate((el) => [...el.querySelectorAll("span")].some((span) => /^Ask (always|every time)$/.test(span.textContent!) && span.getBoundingClientRect().width > 30))).toBe(true);
    await check(page, general, "Project");
    await shots("general");
    await page.goto("/#chat-project/" + project.id);
    await expect(page.getByTestId("project-thread")).toBeVisible();
    const composer = await check(page, page.getByRole("textbox", { name: "Ask the main agent", exact: true }), "Studio review");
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

/** Das schmale Feld mit genau einem Modell öffnen: als Seitenleiste am Rechner oder als Chat am Telefon. */
async function openNarrowField(page: Page, narrow: "panel" | "phone", baseURL: string) {
  await page.setViewportSize(narrow === "phone" ? { width: 375, height: 812 } : { width: 1280, height: 820 });
  await page.addInitScript((url) => {
    (globalThis as { __basedWelcome?: boolean }).__basedWelcome = false;
    localStorage.setItem("based.ai", JSON.stringify({ providers: { compatible: { baseURL: url, models: ["Meadow large with a long context window"] } } }));
  }, baseURL);
  await page.goto(narrow === "phone" ? "/#chat" : "/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  if (narrow === "panel") {
    const id = await page.evaluate(() => (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<string> } } }).__based.client.command({ op: "createPage", title: "Launch plan" }));
    await page.goto("/#page-" + id);
    await expect(page.getByTestId("agent-button")).toBeVisible();
    await page.keyboard.press(process.platform === "darwin" ? "Meta+j" : "Control+j");
  }
  const view = page.getByTestId(narrow === "phone" ? "chat-page" : "chat-panel");
  const bar = view.getByRole("group", { name: "Message controls", exact: true });
  await expect(bar.getByRole("button", { name: /^Model:/ })).toBeVisible();
  return { view, bar, field: view.getByLabel("Ask Based") };
}

// Schmales Feld (Seitenleiste, Telefon im Browser): was in die Nachricht kommt, steht unter „+“. So bleibt es bei einer Zeile
// Knöpfe, auch mit langem Modellnamen, und der Entwurf überlebt jeden Weg durch das Menü.
for (const narrow of ["panel", "phone"] as const) {
  test("Narrow chat field keeps one button row and gathers the rest in Add · " + narrow, async ({ page }) => {
    const { view, bar, field } = await openNarrowField(page, narrow, "http://localhost:9/v1");
    await page.evaluate(() => (globalThis as unknown as Hooks).__based.client.agents({ op: "createProject", name: "Studio review" }));
    await field.fill("Review the launch plan");
    await expect.poll(() => view.getByTestId("chat-permission").evaluate((el) => (el as HTMLElement).innerText.trim()), "Rechte stehen als Wort da, nie nur als Symbol").toMatch(/^Ask/);
    for (const name of ["Mention", "Attach", "Schedule", "Dictation settings"]) await expect(bar.getByRole("button", { name, exact: true })).toBeHidden();
    const layout = () => bar.evaluate((el) => {
      const boxes = [...el.querySelectorAll("button")].map((b) => b.getBoundingClientRect()).filter((r) => r.width);
      const centers = boxes.map((r) => r.top + r.height / 2);
      return { oneRow: Math.max(...centers) - Math.min(...centers) <= 2, fits: el.scrollWidth <= el.clientWidth + 1 };
    });
    await expect.poll(layout).toEqual({ oneRow: true, fits: true });

    const add = bar.getByRole("button", { name: "Add", exact: true });
    const menu = page.getByRole("menu", { name: "Add", exact: true });
    await add.press("Enter");
    await expect(add).toHaveAttribute("aria-expanded", "true");
    for (const name of ["Mention…", "Attach files…", "Schedule…", "Project…"]) await expect(menu.getByRole("menuitem", { name })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(add).toBeFocused();

    await add.click();
    const choosing = page.waitForEvent("filechooser");
    await menu.getByRole("menuitem", { name: "Attach files…" }).click();
    const chooser = await choosing;
    expect(chooser.isMultiple()).toBe(true);
    await chooser.setFiles([]);
    await add.click();
    await menu.getByRole("menuitem", { name: "Project…" }).click();
    await expect(page.getByRole("menu", { name: "Project chats" }).getByRole("menuitem", { name: "Studio review" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(field).toHaveValue("Review the launch plan");
  });

  // Ein Modell, das je Aufruf kosten kann, darf dafür eine zweite Zeile nehmen; gekürzt wird höchstens sein Name.
  test("Narrow chat field never cuts where a request goes and that it may charge · " + narrow, async ({ page }) => {
    const { bar, field } = await openNarrowField(page, narrow, "https://mock.invalid/v1");
    await field.fill("Review the launch plan");
    const cost = bar.getByRole("button", { name: /^Model:/ }).getByText("· Remote · May charge").last();
    await expect(cost).toBeVisible();
    await expect.poll(() => cost.evaluate((el) => {
      const own = el.getBoundingClientRect(), button = el.closest("button")!.getBoundingClientRect();
      return el.scrollWidth <= el.clientWidth + 1 && own.left >= button.left && own.right <= button.right + 1;
    })).toBe(true);
    expect(await bar.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  });
}
