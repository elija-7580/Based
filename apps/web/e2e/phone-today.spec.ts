// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { test, expect } from "@playwright/test";
import { editorFields, focusEditorEnd } from "./editor-helpers.js";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
type Client = { command(c: unknown): Promise<string>; agents(c: unknown): Promise<unknown> };
type Harness = { __based: { client: Client } };

test("Continue opens the last page and formatting works above the keyboard", async ({ page }) => {
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30000 });
  const id = await page.evaluate(() => (window as unknown as Harness).__based.client.command({ op: "createPage", title: "A quiet morning" }));
  await page.goto("/#page-" + id);
  await focusEditorEnd(page);
  await page.goto("/#home");
  const lead = page.getByTestId("phone-today");
  await expect(lead).toContainText("A quiet morning");
  await lead.getByRole("button", { name: "Open A quiet morning" }).tap();
  await expect(page).toHaveURL(new RegExp("#page-" + id + "$"));
  await focusEditorEnd(page);
  await page.evaluate(() => {
    Object.defineProperty(visualViewport, "height", { configurable: true, value: 410 });
    visualViewport!.dispatchEvent(new Event("resize"));
  });
  const tools = page.getByTestId("phone-writing");
  const tap = (name: string) => tools.getByRole("button", { name, exact: true }).tap();
  const bold = tools.getByRole("button", { name: "Bold", exact: true });
  await tap("Bold");
  // iOS reports a selection change after every tap, even when the caret stays where it was.
  await page.evaluate(async () => {
    document.dispatchEvent(new Event("selectionchange"));
    await new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done())));
  });
  await expect(bold).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.insertText("First light");
  await expect(bold).toHaveAttribute("aria-pressed", "true");
  const field = editorFields(page).last();
  await expect(field).toHaveText("First light");
  await expect.poll(() => field.evaluate(el => Number(getComputedStyle(el.firstElementChild ?? el).fontWeight))).toBeGreaterThanOrEqual(600);
  await tap("Heading 2");
  await expect(field).toHaveClass(/bx2-t-heading2/);
  await tap("Heading 2");
  await expect(field).toHaveClass(/bx2-t-text/);
  await tap("Bulleted list");
  await expect(field).toHaveClass(/bx2-t-bulletedList/);
  await tap("Hide keyboard");
  await expect(tools).toBeHidden();
  await expect(page.getByTestId("phone-tabs")).toBeVisible();
});

test("A request takes priority and opens the full one-time review", async ({ page }) => {
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30000 });
  await page.evaluate(async () => {
    const client = (window as unknown as Harness).__based.client;
    await client.agents({ op: "createRun", data: {
      kind: "request", status: "needsYou", title: "Review the editorial email", agentID: "test",
      approval: { name: "mail_send", callID: "request", arguments: { to: "sample@example.invalid" } },
    } });
    await client.agents({ op: "inboxSync" });
  });
  const lead = page.getByTestId("phone-today");
  await expect(lead.getByTestId("phone-now")).toContainText("Needs you");
  await lead.getByTestId("phone-now").getByRole("button", { name: /Review the editorial email/ }).tap();
  const dialog = page.getByTestId("inbox-requests");
  await expect(dialog).toContainText("sample@example.invalid");
  await dialog.getByRole("button", { name: "Decline" }).tap();
  await expect(dialog).toContainText("Request declined.");
});

test("The iPhone bridge declines only the reviewed revision and never replays a decision", async ({ playwright, browserName, baseURL }) => {
  // The native port is deliberately unavailable to in-memory workspaces.
  const context = await playwright[browserName].launchPersistentContext("", {
    baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true,
  });
  try {
    const page = await context.newPage();
    await page.addInitScript(() => {
      Object.defineProperty(window, "webkit", { configurable: true, value: { messageHandlers: {
        basedCapture: { postMessage: async () => [] },
      } } });
    });
    await page.goto("/#home");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30000 });
    await page.waitForFunction(() => "basedWatchInbox" in window);
    const replies = await page.evaluate(async () => {
      const { __based, basedWatchInbox } = window as unknown as Harness & { basedWatchInbox(action: string, ticket: string): Promise<string> };
      const client = __based.client;
      await client.agents({ op: "createRun", data: {
        kind: "request", status: "needsYou", title: "Review draft", agentID: "test",
        approval: { name: "mail_send", callID: "one", arguments: { to: "watch@example.invalid" } },
      } });
      await client.agents({ op: "inboxSync" });
      const list = JSON.parse(await basedWatchInbox("list", ""));
      const [row] = list.items;
      const declined = JSON.parse(await basedWatchInbox("decline", row.ticket));
      const replay = JSON.parse(await basedWatchInbox("allow", row.ticket));
      return { row, declined, replay, pending: await client.agents({ op: "pendingReviews" }) };
    });
    expect(replies.row.body).toContain("watch@example.invalid");
    expect(replies.declined.status).toBe("cancelled");
    expect(replies.replay.status).toBe("expired");
    expect(replies.pending).toEqual([]);
  } finally {
    await context.close();
  }
});

test("Start, Agenda and Ask share a stable switcher and Quick note keeps the draft", async ({ page }) => {
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30000 });
  const id = await page.evaluate(async () => {
    const client = (window as unknown as Harness).__based.client;
    const id = await client.command({ op: "createPage", title: "Weekend in Lisbon" });
    await client.command({ op: "favorite", ids: [id], on: true });
    return id;
  });
  const tabs = page.getByTestId("phone-sections");
  const position = () => tabs.evaluate(node => node.getBoundingClientRect().top);
  const favorite = page.getByTestId("home-recent").getByText("Weekend in Lisbon");
  await expect(favorite).toBeVisible();
  const top = await position();
  await tabs.getByText("Agenda").tap();
  await expect(page.getByTestId("home-agenda")).toBeVisible();
  await expect(page.getByTestId("home-recent")).toBeHidden();
  expect(await position()).toBe(top);
  await tabs.getByText("Ask").tap();
  await expect(page.locator("#home-ask")).toBeVisible();
  expect(await position()).toBe(top);
  await tabs.getByText("Start").tap();
  await page.getByTestId("phone-create").tap();
  const menu = page.getByRole("menu", { name: "New", exact: true });
  await menu.getByRole("menuitem", { name: "Quick note" }).tap();
  const note = page.getByTestId("phone-note");
  await note.getByRole("textbox").fill("Buy a train ticket");
  await note.getByRole("button", { name: "Close" }).tap();
  await favorite.tap();
  await expect(page).toHaveURL(new RegExp("#page-" + id + "$"));
  await page.getByTestId("phone-create").tap();
  await expect(menu.getByRole("menuitem")).toHaveText(["New page", "New task", "New event", "New project", "Quick note"]);
  await menu.getByRole("menuitem", { name: "Quick note" }).tap();
  await expect(note.getByRole("textbox")).toHaveValue("Buy a train ticket");
  await note.getByRole("button", { name: "Close" }).tap();
  // A second tap closes the menu. Everything rarer is in Search.
  await page.getByTestId("phone-create").tap();
  await expect(menu).toBeVisible();
  await page.getByTestId("phone-create").tap();
  await expect(menu).toBeHidden();
  await page.getByTestId("phone-search").first().tap();
  await page.getByRole("combobox", { name: "Search pages" }).fill("new database");
  await expect(page.getByRole("option", { name: /New database/ })).toBeVisible();
  await page.getByRole("button", { name: "Close search" }).tap();
  await page.getByTestId("phone-home").tap();
  await expect(favorite).toBeVisible();
  await expect(page.getByTestId("home-recent").getByText("Weekend in Lisbon")).toHaveCount(1);
});

test("Typing / or @ in Ask Based opens a list on the keyboard", async ({ page }) => {
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30000 });
  await page.evaluate(() => (window as unknown as Harness).__based.client.command({ op: "createPage", title: "Weekend in Lisbon" }));
  const ask = page.locator("#home-ask");
  await ask.tap();
  await page.evaluate(() => {
    Object.defineProperty(visualViewport, "height", { configurable: true, value: 480 });
    visualViewport!.dispatchEvent(new Event("resize"));
  });
  const commands = page.getByTestId("compose-commands");
  await page.keyboard.type("/");
  await expect(commands.getByRole("option").first()).toHaveText("New page");
  // Field and list are both above the keyboard, the rows are finger sized.
  await expect.poll(() => ask.evaluate(el => el.closest(".composer")!.getBoundingClientRect().bottom)).toBeLessThanOrEqual(480);
  // iOS moves the page up on focus. The head stays below the clock and the field on the keyboard.
  await page.evaluate(() => {
    Object.defineProperty(visualViewport, "offsetTop", { configurable: true, value: 333 });
    visualViewport!.dispatchEvent(new Event("scroll"));
  });
  await expect.poll(() => page.getByTestId("area-topbar").evaluate(el => el.getBoundingClientRect().top)).toBeGreaterThanOrEqual(333);
  await expect.poll(() => ask.evaluate(el => Math.round(el.closest(".composer")!.getBoundingClientRect().bottom))).toBeGreaterThan(333 + 440);
  await page.evaluate(() => {
    Object.defineProperty(visualViewport, "offsetTop", { configurable: true, value: 0 });
    visualViewport!.dispatchEvent(new Event("scroll"));
  });
  await expect.poll(() => page.getByTestId("area-topbar").evaluate(el => el.getBoundingClientRect().top)).toBeLessThan(80);
  const row = (await commands.getByRole("option").first().boundingBox())!;
  expect(row.height).toBeGreaterThanOrEqual(44);
  expect(row.y).toBeGreaterThanOrEqual(0);
  await page.keyboard.press("Escape");
  await expect(commands).toBeHidden();
  await ask.fill("Plan the @week");
  await ask.fill("");
  await page.keyboard.type("Plan @Lis");
  await page.getByTestId("mention-list").getByRole("option", { name: /Weekend in Lisbon/ }).tap();
  await expect(ask).toHaveValue(/Weekend in Lisbon/);
  await expect(ask).toBeFocused();
  await ask.fill("");
  await page.keyboard.type("/new pa");
  await commands.getByRole("option", { name: "New page" }).tap();
  await expect(page).toHaveURL(/#page-/);
  await page.goto("/#home");
  await expect(ask).toHaveValue("");
});
