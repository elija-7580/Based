// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { areaMore } from "./area-more.js";
import { expect, test } from "@playwright/test";
import { openMoreArea } from "./more-areas.js";
import { classicHome } from "./classic-home.js";

// This spec is about the classic Home; Daily Home has its own (daily-home.spec.ts).
test.beforeEach(({ context }) => classicHome(context));

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("based.ai", "true"));
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
});

test("Shortcuts and work sections persist independently across reload", async ({ page }) => {
  const rail = page.getByTestId("rail");
  const create = page.getByTestId("rail-create");
  const before = (await create.boundingBox())!.height;
  await page.getByRole("button", { name: /^Workspace menu/ }).click();
  await page.getByRole("menuitem", { name: "Customize sidebar" }).click();
  // führt an die Stelle in den Einstellungen, statt dieselben Schalter in einem Fenster zu wiederholen
  const menu = page.getByTestId("settings-page");
  await menu.getByRole("radio", { name: "Large" }).click();
  await menu.getByRole("switch", { name: "Connections" }).click();
  await page.goto("/#home");
  await areaMore(page, /^Customize this page/);
  const options = page.getByRole("form", { name: "Customize this page" });
  await options.getByRole("radio", { name: "Agents" }).click();
  for (const label of ["Calendar and events", "Daily briefing", "Projects", "Work progress"]) await options.getByText(label, { exact: true }).click();
  await options.getByRole("button", { name: "Done", exact: true }).click();
  await page.reload();
  expect((await create.boundingBox())!.height).toBeGreaterThan(before);
  await expect(page.getByTestId("home-agenda")).toHaveCount(0);
  await expect(page.getByTestId("home-sentence")).toHaveCount(0);
  await expect(page.getByTestId("overview-schedule")).toHaveCount(0);
  await areaMore(page, /^Customize this page/);
  await expect(options.getByRole("radio", { name: "Agents" })).toHaveAttribute("aria-checked", "true");
  await expect(options.getByRole("checkbox", { name: "Work progress" })).toBeChecked();
  await options.getByRole("button", { name: "Done", exact: true }).click();
  await rail.getByRole("button", { name: "Connections" }).click();
  await expect(page).toHaveURL(/#connections/);
  await page.getByRole("group", { name: "Workspace tools" }).getByRole("button", { name: "Settings" }).click();
  await expect(page).toHaveURL(/#appearance|#prefs|#settings/);
});

test("Home and Chat both expose the model setup", async ({ page }) => {
  await page.getByTestId("home-planner").getByRole("button", { name: /Set up a model/ }).click();
  await expect(page.getByTestId("settings-section-ai-providers")).toBeVisible();
  await page.goto("/#chat");
  await expect(page.getByTestId("chat-setup").getByRole("button", { name: "Ollama" })).toBeVisible();
  await expect(page.getByTestId("rail").getByRole("button", { name: "Agents", exact: true })).not.toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("rail").getByRole("button", { name: "Chat", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("family-chat")).toHaveCount(0);
  await expect(page.getByTestId("rail").getByRole("button", { name: "Home", exact: true })).not.toHaveAttribute("aria-current", "page");
  // There is no model to choose yet, so the field offers the setup itself instead of an empty list.
  await page.getByTestId("chat-page").getByRole("group", { name: "Message context" }).getByRole("button", { name: "Set up a model", exact: true }).click();
  await expect(page.getByRole("region", { name: "Chat settings" })).toBeVisible();
});

test("Personal Home and agent overview remain separate", async ({ page, browserName }) => {
  const sidebar = page.getByRole("navigation", { name: "Workspace" });
  await sidebar.getByRole("treeitem", { name: /Welcome to Based/ }).first().click({ button: "right" });
  await page.getByRole("menuitem", { name: "Set as Home" }).click();
  await expect(page).toHaveURL(/#page-/);
  const saved = page.url();
  // The ephemeral WebKit test profile discards its workspace on reload.
  if (browserName === "chromium") {
    await page.reload();
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  }
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("based.startPage")!))).toBe(saved.split("#page-")[1]);
  await page.getByTestId("sidebar-dashboard").click();
  await expect(page.getByTestId("home")).toBeVisible();
  await sidebar.getByRole("button", { name: "Home", exact: true }).click();
  await expect(page).toHaveURL(saved);
});

test("People opens from More, and calls and meetings share the calendar header", async ({ page }) => {
  const rail = page.getByTestId("rail");
  await rail.getByRole("button", { name: "Library" }).click();
  await openMoreArea(page, "people");
  await expect(page.getByTestId("customers-screen")).toBeVisible();
  await expect(page.getByTestId("family-customers")).toHaveAttribute("aria-current", "page");
  await rail.getByRole("button", { name: "Library" }).click();
  await expect(page.getByTestId("library")).toBeVisible();
  await rail.getByRole("button", { name: "Calendar" }).click();
  // Mit Leiste stehen die Orte nur dort; eingeklappt übernimmt der Umschalter im Kopf.
  await expect(page.getByRole("radiogroup", { name: "Calendar areas" })).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+\\");
  const times = page.getByRole("radiogroup", { name: "Calendar areas" });
  for (const name of ["Meetings", "Calendar"]) {
    await times.getByRole("radio", { name, exact: true }).click();
    await expect(page).toHaveURL(new RegExp("#" + name.toLowerCase()));
  }
});

test("The overview header fits a small laptop without a separate menu row", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  const title = page.getByTestId("area-topbar").getByRole("button", { name: "Back", exact: true });
  const action = page.getByTestId("area-topbar").getByRole("button", { name: "More", exact: true });
  await expect(action).toBeVisible();
  const heading = (await title.boundingBox())!;
  const menu = (await action.boundingBox())!;
  expect(Math.abs(heading.y + heading.height / 2 - menu.y - menu.height / 2)).toBeLessThan(4);
  await areaMore(page, /^Print briefing/);
  await expect(page.getByTestId("paper-brief")).toBeVisible();
});

test("Memory matching is opt-in and an unavailable model keeps text search usable", async ({ page, context }) => {
  const requests: string[] = [];
  await context.route("https://huggingface.co/**", route => {
    requests.push(route.request().url());
    return route.abort();
  });
  // The empty view intentionally has no filter. Exercise the real fallback on agent memories.
  await page.evaluate(async () => {
    type Client = { request: (request: unknown) => Promise<unknown> };
    const { client } = (globalThis as unknown as { __based: { client: Client } }).__based;
    const body = "Saved by: [Main agent](based://agent/00000000-0000-4000-8000-0000000a6e17)";
    for (const title of ["Water the basil", "Check train times"]) {
      await client.request({ type: "brain", action: { op: "saveMemory", title, kind: "Notes", body } });
    }
  });
  await page.goto("/#team");
  await page.getByTestId("team-tab-memory").click();
  const rows = page.getByTestId("team-memory-row");
  await expect(rows).toHaveCount(2);
  const settings = page.getByRole("group", { name: "Local memory matching" });
  await expect(settings).toContainText("Selected facts go to the chosen AI model");
  const download = settings.getByRole("button", { name: /Download model/ });
  await expect(download).toBeHidden();
  await settings.getByRole("button", { name: "Allow this session" }).click();
  await expect(download).toBeVisible();
  expect(requests).toEqual([]);
  await download.click();
  await expect(settings.getByRole("alert")).toContainText("Download failed");
  expect(requests.length).toBeGreaterThan(0);
  await settings.getByRole("button", { name: "Revoke" }).click();
  await expect(settings.getByRole("alert")).toBeHidden();
  await expect(settings.getByRole("button", { name: "Allow this session" })).toBeVisible();
  await expect(download).toBeHidden();
  const search = page.getByRole("searchbox", { name: "Search memories" });
  await expect(search).toBeEnabled();
  await search.fill("basil");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Water the basil");
});

test("A phone keeps the squad lead readable and the run accessible without hover", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#team");
  const name = page.getByTestId("team-agents").locator(".based-choice-title").first();
  await expect(name).toHaveText("Main agent");
  expect(await name.evaluate(e => e.clientWidth > 0 && e.scrollWidth <= e.clientWidth + 1)).toBe(true);
  await page.goto("/#team-squads");
  const form = page.getByTestId("team-assignment");
  await page.evaluate(async () => {
    type Client = { agents(q: unknown): Promise<{ id: string }> };
    const { client } = (globalThis as unknown as { __based: { client: Client } }).__based;
    const lead = await client.agents({ op: "createAgent", input: { name: "Ada Lovelace", role: "Research" } });
    await client.agents({ op: "createSquad", input: { name: "Editorial", leaderID: lead.id, memberIDs: [] } });
  });
  const detail = page.getByTestId("team-squads").locator(".squad-node[data-lead]").getByText("Ada Lovelace", { exact: true }).first();
  await expect(detail).toContainText("Ada Lovelace");
  expect(await detail.evaluate(e => e.clientWidth > 0 && e.scrollWidth <= e.clientWidth)).toBe(true);
  await page.getByRole("button", { name: "Assign a task to Editorial" }).click();
  const task = form.getByRole("textbox", { name: /^Task/ });
  await task.fill("Research spring planting");
  await task.press("Enter");
  await page.mouse.move(0, 0);
  await expect(form.getByRole("button", { name: "Open run" })).toBeVisible();
  await expect(form.locator(".backlink-action")).toHaveCSS("opacity", "1");
});
