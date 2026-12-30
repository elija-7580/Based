// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "@playwright/test";
import { openPlace } from "./phone-helpers.js";

type Hooks = {
  __based: { client: { agents<T>(action: unknown): Promise<T> } };
  __basedTasks: { useTalkScript(answer: { text: string }[], background: never[]): void; useRules(): void };
};

const sizes = [[390, 844], [900, 600], [1119, 820], [1120, 820], [1280, 820], [1728, 1000]] as const;
const question = "Which cover is ready?";
const draft = "Keep this in the main conversation";

for (const [width, height] of sizes) {
  const phone = width === 390;
  test.describe(`Chat journey ${width}`, () => {
    test.use({ viewport: { width, height }, hasTouch: phone, isMobile: phone, reducedMotion: "reduce" });

    for (const theme of ["light", "dark"] as const) test(`· ${theme}`, async ({ page, browserName }, info) => {
      // Give each revision a separate --output directory when comparing screenshots.
      async function checkpoint(step: string) {
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth), { message: step }).toBeLessThanOrEqual(0);
        if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") {
          await page.screenshot({ path: `${info.project.outputDir}/screens/web-chat-journey-${width}-${theme}-${step}.png`, animations: "disabled" });
        }
      }

      await page.addInitScript(t => {
        localStorage.setItem("based.ai", "true");
        localStorage.setItem("based.appearance", JSON.stringify({ theme: t }));
      }, theme);
      await page.goto("/#home");
      await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(page.getByTestId("home")).toBeVisible();
      await page.waitForFunction(() => "__basedTasks" in globalThis);
      const id = await page.evaluate(async () => {
        const { __basedTasks, __based } = globalThis as unknown as Hooks;
        __basedTasks.useTalkScript([{ text: "The review starts on Friday." }], []);
        await __based.client.agents({ op: "createProject", name: "Studio archive" });
        return (await __based.client.agents<{ id: string }>({ op: "createProject", name: "Studio review" })).id;
      });
      await checkpoint("home");

      const main = page.getByRole("textbox", { name: "Message the main agent", exact: true });
      const panel = page.getByTestId("chat-panel");
      if (phone) {
        // Mobile web uses a full screen in place of the desktop dock.
        await openPlace(page, "Chat");
        await page.getByRole("button", { name: "Chats", exact: true }).tap();
        await page.getByTestId("chat-main-agent").tap();
        await expect(panel).toHaveCount(0);
      }
      const start = phone ? main : page.locator("#home-ask");
      await start.fill("When is the review?");
      await start.press("Enter");
      const talk = page.getByTestId("main-conversation");
      await expect(talk).toContainText("The review starts on Friday.");
      await main.fill(draft);
      if (phone) {
        await main.blur();
        await checkpoint("main");
        await openPlace(page, "Projects");
      } else {
        await page.keyboard.press("ControlOrMeta+Shift+j");
        await expect(panel).toBeVisible();
        await expect(main).toHaveValue(draft);
        await expect(talk.getByTestId("user-message")).toHaveText(["When is the review?"]);
        await checkpoint("panel");
        const projects = page.getByRole("navigation", { name: "Workspace" }).getByRole("button", { name: "Projects", exact: true });
        await projects.press("Enter");
        await expect(projects).toHaveAttribute("aria-current", "page");
        const chip = panel.getByTestId("chat-context-chip");
        await expect(chip).toHaveAccessibleName("Projects");
        await expect(chip).toHaveAttribute("aria-pressed", "true");
        await expect(main).toHaveValue(draft);
      }
      const more = page.getByTestId("projects").getByRole("button", { name: "More for Studio review" });
      await expect(more).toBeVisible();
      await checkpoint("projects");
      if (!phone) {
        await page.keyboard.press("ControlOrMeta+j");
        await expect(panel).toHaveCount(0);
      }
      await more.press("Enter");
      // Let the menu focus its first item before moving to the chat action.
      await expect(page.getByRole("menuitem", { name: "Open", exact: true })).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(page.getByRole("menuitem", { name: "Open chat", exact: true })).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(new RegExp(`#chat-project/${id}$`));
      const thread = page.getByTestId("project-thread");
      await expect(thread).toContainText("Studio review");
      const field = page.getByRole("textbox", { name: "Ask the main agent", exact: true });
      await expect(field).toHaveValue("");
      await page.evaluate(() => (globalThis as unknown as Hooks).__basedTasks.useRules());
      await field.fill(question);
      await checkpoint("project");
      await field.press("Enter");
      await expect(thread).toContainText("You asked");
      await expect(thread).toContainText(question);
      await expect(field).toHaveValue("");
      await expect(thread).not.toContainText(draft);
      await checkpoint("result");
      await page.goBack();
      await expect(page).toHaveURL(/#team-projects$/);
      await expect(more).toBeVisible();
      await checkpoint("back");

      const tasks = await page.evaluate(() => (globalThis as unknown as Hooks).__based.client
        .agents<{ data: { input: string; projectID?: string; state: string } }[]>({ op: "tasks" }));
      expect(tasks.map(task => task.data)).toMatchObject([{ input: question, projectID: id, state: "done" }]);
    });
  });
}
