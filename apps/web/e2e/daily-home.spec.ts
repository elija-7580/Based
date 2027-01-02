// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test, type Page } from "@playwright/test";
import { areaMore } from "./area-more.js";
import { fillWorkspace } from "./full-workspace.js";
import { installMailFake } from "./mail-fake.js";

const ready = async (page: Page) => {
  await page.goto("/#home");
  await page.locator("[data-testid=based-root][data-ready]").waitFor();
};

test("Daily Home is the default, keeps the full list reachable and remembers the way to classic Home", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await ready(page);
  const home = page.getByTestId("home"), agenda = page.getByTestId("home-agenda");
  await expect(home).toHaveAttribute("data-daily", "");
  await expect(agenda).toHaveAttribute("data-agenda-view", "day");
  await agenda.getByRole("button", { name: "All work", exact: true }).click();
  await expect(agenda).toHaveAttribute("data-agenda-view", "work");
  await agenda.getByRole("button", { name: "Today", exact: true }).click();
  await expect(agenda).toHaveAttribute("data-agenda-view", "day");
  const options = page.getByTestId("overview-layout");
  const first = options.locator("li[data-section]").first();
  const done = page.getByTestId("overview-customize").getByRole("button", { name: "Done", exact: true });
  await areaMore(page, /Customize this page/);
  await options.getByRole("button", { name: "Move Active projects down" }).click();
  await expect(first).toHaveAttribute("data-section", "undated");
  await done.click();
  await page.reload();
  await expect(home).toHaveAttribute("data-daily", "");
  await areaMore(page, /Customize this page/);
  await expect(first).toHaveAttribute("data-section", "undated");
  await options.getByRole("button", { name: "Restore defaults" }).click();
  await expect(first).toHaveAttribute("data-section", "projects");
  await done.click();
  // The classic Home is one menu item away, and the choice outlives a restart in both directions.
  await areaMore(page, /Use classic Home/);
  await expect(home).not.toHaveAttribute("data-daily", "");
  await page.reload();
  await expect(home).toBeVisible();
  await expect(home).not.toHaveAttribute("data-daily", "");
  await areaMore(page, /Use Daily Home/);
  await expect(home).toHaveAttribute("data-daily", "");
});

test("Daily Home stays quiet: no greeting, no healthy source, one start in an empty workspace", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await ready(page);
  const home = page.getByTestId("home");
  await expect(home.getByTestId("home-start").getByRole("button", { name: "New page" })).toBeVisible();
  await expect(home.getByTestId("home-start").getByRole("button", { name: "Import from Notion" })).toBeVisible();
  await expect(home).not.toContainText(/Good (morning|afternoon|evening)|Mail connected|No mail account|synced/);
  for (const id of ["home-undated", "home-active-projects", "home-continue", "work-progress", "home-empty", "home-source-mail"])
    await expect(home.getByTestId(id), id).toHaveCount(0);
  // A free day says why it is empty; without a calendar it offers one.
  const source = home.getByTestId("home-source-calendar").or(home.getByTestId("home-free"));
  await expect(source).toHaveCount(1);
  await home.getByRole("button", { name: "New page", exact: true }).click();
  await expect(page.getByLabel("Page title")).toBeVisible();
});

test("an open task ends the start, and an approval is named once", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await ready(page);
  await page.evaluate(async () => {
    const { client } = (globalThis as unknown as { __based: { client: { agents: (q: object) => Promise<{ id: string }> } } }).__based;
    const project = await client.agents({ op: "createProject", name: "Spring launch", data: { status: "active" } });
    await client.agents({ op: "createRun", data: { kind: "subagent", status: "needsYou", agentID: "00000000-0000-4000-8000-0000000a6e17",
      title: "Plan the launch", instructions: "Plan", projectID: project.id,
      approval: { callID: "c1", name: "calendar_create_event", arguments: { title: "Kickoff" }, input: "{}" } } });
  });
  const home = page.getByTestId("home");
  await expect(home.locator("[data-group=needs]")).toBeVisible();
  const projects = home.getByTestId("home-active-projects");
  await expect(projects).toContainText("Needs you");
  await expect(projects).not.toContainText(/calendar.create.event/);
  await expect(projects.getByRole("button", { name: "View all projects" })).toHaveCount(0);
  // The name opens the project; choosing it for the message field is its own button (#705).
  await projects.getByRole("button", { name: "Ask about Spring launch" }).click();
  await expect(home).toBeVisible();
  await expect(page.locator("#home-ask")).toBeFocused();
  await projects.getByRole("button", { name: /^Spring launch/ }).click();
  await expect(page).toHaveURL(/#project/);
});

type Hooks = { __basedTasks: Record<string, (...x: unknown[]) => unknown>; __based: { client: { agents(a: unknown): Promise<{ id: string }>; command(c: unknown): Promise<unknown> } } };
const hook = (page: Page, fn: string, ...args: unknown[]) =>
  page.evaluate(([f, a]) => ((globalThis as unknown as Hooks).__basedTasks[f as string]!)(...(a as unknown[])), [fn, args] as const);
const MAIN = "00000000-0000-4000-8000-0000000a6e17";
const run = (page: Page, title: string, end: object) => page.evaluate(async ([agentID, title, patch]) => {
  const { client } = (globalThis as unknown as Hooks).__based;
  const { id } = await client.agents({ op: "createRun", data: { kind: "subagent", agentID, status: "running", title, instructions: title } });
  await client.agents({ op: "updateRun", id, patch });
}, [MAIN, title, end] as const);
const needs = (page: Page) => page.getByTestId("home").locator("[data-group=needs]");

test("runs that failed without a model lead to the setup, on Home and in Inbox", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await ready(page);
  for (const title of ["Compare prices", "Plan the trip"]) await run(page, title, { status: "failed", result: "No model is set up. Settings → Models: sign in to a plan or add a key." });
  const row = needs(page).getByTestId("home-row").filter({ hasText: "Compare prices" });
  await expect(row.getByRole("button", { name: "Set up a model: Compare prices" })).toBeVisible();
  await expect(needs(page).getByRole("button", { name: /^Retry/ })).toHaveCount(0);
  await row.getByText("Compare prices").click();
  const preview = page.getByTestId("home-preview");
  await expect(preview.getByRole("button", { name: "Set up a model" })).toBeVisible();
  await expect(preview.getByRole("button", { name: /^Retry/ })).toHaveCount(0);
  await page.goto("/#notifications");
  await page.getByTestId("notifications-list").locator('[data-kind="runFailed"]').click();
  await page.getByTestId("notifications-detail").getByRole("button", { name: "Set up a model" }).click();
  await expect(page).toHaveURL(/#prefs-agents/);
});

test("mail drafts and a failed run wait under Needs you with their action; finished work is one click away", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.addInitScript(installMailFake, { accounts: 1 as const, replyReview: true });
  await ready(page);
  await run(page, "Compare competitor pricing", { status: "failed", result: "The model did not answer." });
  await run(page, "Summarize the meeting", { status: "done", result: "Three decisions, one open question" });
  const mail = needs(page).getByTestId("home-review-replies");
  await expect(mail).toContainText("1 email draft to review");
  const failed = needs(page).getByTestId("home-row").filter({ hasText: "Compare competitor pricing" });
  await expect(failed).toContainText("Failed");
  await expect(failed.getByRole("button", { name: /^(Retry|Open): Compare competitor pricing/ })).toBeVisible();
  // The review opens over Home, and the row stays until the draft is answered.
  await mail.getByRole("button", { name: /^Review/ }).click();
  await expect(page.getByTestId("mail-reply-review")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(mail).toBeVisible();
  const finished = page.getByTestId("home-finished");
  await expect(finished.getByRole("button")).toHaveCount(1);
  await finished.getByRole("button", { name: "1 finished" }).click();
  await finished.getByRole("button", { name: /Summarize the meeting/ }).click();
  await expect(page.getByTestId("home-preview")).toContainText("Three decisions");
  await expect(page.getByTestId("home-preview").getByRole("button", { name: "Details" })).toBeVisible();
});

test("keyboard: J, K, Home and End walk through Needs you and the agenda, E is done, Enter opens", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await ready(page);
  await run(page, "Translate the flyer", { status: "failed", result: "No answer" });
  await page.waitForTimeout(1100); // the newest failure stands first, timed by the second
  await run(page, "Compare prices", { status: "failed", result: "No answer" });
  await page.evaluate(() => (globalThis as unknown as Hooks).__based.client.command({ op: "seedDueTasks" }));
  const list = page.getByTestId("home-list"), due = list.locator('[data-kind="due"]');
  await expect(due.first()).toBeVisible();
  await expect(needs(page).getByTestId("home-row")).toHaveCount(2);
  const open = needs(page).locator("[data-open]");
  await page.keyboard.press("j");
  await expect(open).toContainText("Compare prices");
  await page.keyboard.press("j");
  await expect(open).toContainText("Translate the flyer");
  await page.keyboard.press("j");
  await expect(open).toHaveCount(0);
  await expect(list.locator('[aria-selected="true"]')).toHaveAttribute("data-key", await due.first().getAttribute("data-key") ?? "");
  await page.keyboard.press("k");
  await expect(open).toContainText("Translate the flyer");
  await page.keyboard.press("End");
  await expect(list.locator('[aria-selected="true"]')).toHaveCount(1);
  await page.keyboard.press("Home");
  await expect(open).toContainText("Compare prices");
  // Done moves on to the next row that waits, not out of the section.
  await page.keyboard.press("e");
  await expect(needs(page).getByTestId("home-row")).toHaveCount(1);
  await expect(open).toContainText("Translate the flyer");
  await page.keyboard.press("z");
  await expect(needs(page).getByTestId("home-row")).toHaveCount(2);
  await page.keyboard.press("Home");
  await expect(open).toContainText("Compare prices");
  await page.keyboard.press("Enter");
  // Its run opens, over the whole area.
  await expect(page.getByTestId("home")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1, name: "Compare prices" })).toBeVisible();
});

test("keyboard: an approval is answered from its row with Y and D", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await ready(page);
  await page.waitForFunction(() => "__basedTasks" in globalThis);
  await hook(page, "useRules", 0);
  for (const [key, title, made] of [["y", "Sync engines compared", true], ["d", "Calendar APIs compared", false]] as const) {
    await hook(page, "useAgentScript", [{ wait: 200 }, { tool: "create_page", input: { title, markdown: "Notes." } }, { text: "Ready." }]);
    await page.getByLabel("Tell Based", { exact: true }).fill(`Research ${title}`);
    await page.keyboard.press("Enter");
    const allow = needs(page).getByRole("button", { name: /^Allow/ });
    await expect(allow).toBeVisible({ timeout: 15_000 });
    await expect(needs(page)).not.toContainText("create_page");
    await page.keyboard.press("Escape");
    await page.keyboard.press(key);
    await expect(allow).toHaveCount(0, { timeout: 10_000 });
    const side = page.getByRole("navigation").getByText(title);
    if (made) await expect(side).toBeVisible(); else await expect(side).toHaveCount(0);
    await page.waitForTimeout(1100); // the same key never answers twice within a second (BasedApproval)
  }
});

test("a full Home: one line per task, US dates, nothing under the agent tab, buttons at the edge", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 820 });
  await ready(page);
  await fillWorkspace(page);
  const list = page.getByTestId("home-list"), due = list.locator('[data-kind="due"]');
  await expect(due.first()).toBeVisible();
  await expect(page.getByTestId("home")).not.toContainText("Stopped waiting for you");
  const heights = await due.evaluateAll((rows) => rows.filter((r) => !r.hasAttribute("data-source")).map((r) => r.getBoundingClientRect().height));
  expect(Math.max(...heights)).toBeLessThanOrEqual(40);
  await expect(page.locator(".agenda-date")).toContainText(/^[A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}/);
  const tab = page.locator(".agent-tab");
  await expect(tab).toBeVisible();
  await list.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  const last = list.locator("[data-testid=home-row], [data-testid=home-more]").last();
  await expect.poll(async () => {
    const row = (await last.boundingBox())!, over = (await tab.boundingBox())!;
    // The trigger shares Home's field in the left column. The agenda may use the full height on the right.
    return row.x >= over.x + over.width || row.x + row.width <= over.x ||
      row.y + row.height <= over.y + 1 || row.y >= over.y + over.height;
  }).toBe(true);
  await expect(last).toBeInViewport();
  // On a wide screen the buttons end with the column, on a narrow one a single button stays beside its text.
  for (const width of [1728, 900]) {
    await page.setViewportSize({ width, height: 1000 });
    await expect.poll(() => needs(page).evaluate((section) => {
      const edge = section.getBoundingClientRect().right;
      return Math.max(...[...section.querySelectorAll("li[data-one]")].map((li) => {
        const button = li.querySelector(".based-approval-actions")!.getBoundingClientRect(), text = li.querySelector(".based-approval-text")!.getBoundingClientRect();
        return Math.max(Math.abs(edge - button.right), button.top >= text.bottom ? 999 : 0);
      }));
    }), { message: `${width}` }).toBeLessThanOrEqual(2);
  }
});
