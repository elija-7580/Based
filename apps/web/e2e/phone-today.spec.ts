// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { test, expect, type Page } from "@playwright/test";
import { editorFields, focusEditorEnd } from "./editor-helpers.js";
import { keyboard, openAgenda, openAsk } from "./phone-helpers.js";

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
  await lead.getByRole("button", { name: /^A quiet morning/ }).tap();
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

const request = (page: Page, title: string, to: string) => page.evaluate(async ({ title, to }) => {
  const client = (window as unknown as Harness).__based.client;
  await client.agents({ op: "createRun", data: {
    kind: "request", status: "needsYou", title, agentID: "test",
    approval: { name: "mail_send", callID: "request", arguments: { to, subject: "Friday", text: "See you at ten." } },
  } });
  await client.agents({ op: "inboxSync" });
}, { title, to });
const pending = (page: Page) => page.evaluate(() => (window as unknown as Harness).__based.client.agents({ op: "pendingReviews" }));

test("A request is read and decided on Home without a detour", async ({ page }) => {
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30000 });
  await request(page, "Review the editorial email", "sample@example.invalid");
  const card = page.getByTestId("phone-today").getByTestId("phone-approval");
  // Who gets the mail and what it says stand there before anyone decides.
  await expect(card).toContainText("Review the editorial email");
  await expect(card).toContainText("sample@example.invalid");
  await expect(card).toContainText("See you at ten.");
  const deny = card.getByRole("button", { name: "Deny", exact: true }), allow = card.getByRole("button", { name: "Allow", exact: true });
  const [left, right] = [(await deny.boundingBox())!, (await allow.boundingBox())!];
  expect(Math.min(left.height, right.height)).toBeGreaterThanOrEqual(44);
  expect(left.x + left.width).toBeLessThanOrEqual(right.x);
  await expect(allow).toBeInViewport({ ratio: 1 });
  await deny.tap();
  await expect(card).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "Denied: Review the editorial email" })).toHaveCount(1);
  await expect.poll(() => pending(page)).toEqual([]);
  await expect(page).toHaveURL(/#home$/);
});

test("A reply to all names the sending account and every Cc before it is allowed", async ({ page }) => {
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30000 });
  await page.evaluate(async () => {
    const based = (window as unknown as Harness & { __based: { mailApi?: unknown } }).__based;
    const mail = { id: "m1", accountId: "a1", threadId: "t1", folder: "INBOX", subject: "Offer", text: "The price is 900.", date: 0, from: { address: "lena@example.invalid" },
      to: [{ address: "me@example.invalid" }], cc: [{ address: "boss@example.invalid" }], bcc: [], replyTo: [] };
    based.mailApi = { accounts: async () => [{ id: "a1", name: "Me", email: "me@example.invalid", state: "connected", unread: 0 }], thread: async () => ({ messages: [mail] }), message: async () => mail,
      threads: async () => ({ threads: [], more: false }), folders: async () => [], wait: () => new Promise(() => undefined) };
    await based.client.agents({ op: "createRun", data: { kind: "request", status: "needsYou", title: "Answer Lena", agentID: "test",
      approval: { name: "mail_send", callID: "request", arguments: { to: "lena@example.invalid", reply_to: "t1", reply_all: true, text: "See you at ten." } } } });
    await based.client.agents({ op: "inboxSync" });
  });
  const fields = page.getByTestId("phone-approval").locator(".based-review-fields > div");
  await expect(fields).toHaveText(["Fromme@example.invalid", "Tolena@example.invalid", "Ccboss@example.invalid", "SubjectRe: Offer", "IncludesThe mail it answers, from lena@example.invalid"]);
  await expect(page.getByTestId("phone-approval").getByRole("button", { name: "Allow", exact: true })).toBeEnabled();
  await page.getByTestId("phone-approval").getByRole("button", { name: "Show all", exact: true }).tap();
  await expect(page.getByTestId("phone-approval")).toContainText("> The price is 900.");
});

test("A mail nobody could check yet can be denied, not allowed", async ({ page }) => {
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30000 });
  await page.evaluate(() => {
    const based = (window as unknown as Harness & { __based: { mailApi?: unknown } }).__based, shell = window as Window & { reachable?: boolean };
    const offline = async (value: unknown) => { if (!shell.reachable) throw new Error("offline"); return value; };
    based.mailApi = { accounts: () => offline([{ id: "a1", name: "Me", email: "me@example.invalid", state: "connected", unread: 0 }]), thread: () => offline({ messages: [] }), message: () => offline(null),
      threads: async () => ({ threads: [], more: false }), folders: async () => [], wait: () => new Promise(() => undefined) };
  });
  await request(page, "Answer Lena", "lena@example.invalid");
  const card = page.getByTestId("phone-approval"), allow = card.getByRole("button", { name: "Allow", exact: true });
  await expect(card.getByRole("alert")).toContainText("Could not check who gets this mail.");
  await expect(allow).toBeDisabled();
  await expect(card.getByRole("button", { name: "Deny", exact: true })).toBeEnabled();
  // Sobald die Mail wieder erreichbar ist, prüft die Karte von selbst nach.
  await page.evaluate(() => { (window as Window & { reachable?: boolean }).reachable = true; });
  await expect(allow).toBeEnabled({ timeout: 15000 });
  await expect(card.getByRole("alert")).toHaveCount(0);
  await expect(card).toContainText("me@example.invalid");
});

test("Several requests wait behind the first and the Inbox shows the same card", async ({ page }) => {
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30000 });
  await request(page, "First email", "one@example.invalid");
  await request(page, "Second email", "two@example.invalid");
  const card = page.getByTestId("phone-approval");
  await expect(card).toHaveCount(1);
  // Die zweite steht als Zeile darunter; ein Tipp holt sie an die Stelle der ersten.
  const row = page.getByTestId("phone-approval-row");
  await expect(row).toHaveCount(1);
  const [top, next] = (await card.innerText()).includes("First email") ? ["First email", "Second email"] : ["Second email", "First email"];
  await expect(row).toContainText(next);
  await row.tap();
  await expect(card).toContainText(next);
  await expect(row).toContainText(top);
  await row.tap();
  const first = await card.innerText();
  await card.getByRole("button", { name: "Deny", exact: true }).tap();
  await expect(card).toHaveCount(1);
  await expect(card).toContainText(first.includes("First email") ? "Second email" : "First email");
  await expect(row).toHaveCount(0);
  await page.getByTestId("phone-notifications").tap();
  await page.getByRole("option", { name: first.includes("First email") ? /Second email/ : /First email/ }).first().tap();
  await expect(card).toHaveCount(1);
  await card.getByRole("button", { name: "Deny", exact: true }).tap();
  await expect.poll(() => pending(page)).toEqual([]);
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

test("Home leads to the agenda and back, the plus creates and a quick note keeps its draft", async ({ page }) => {
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30000 });
  const id = await page.evaluate(async () => {
    const client = (window as unknown as Harness).__based.client;
    const id = await client.command({ op: "createPage", title: "Weekend in Lisbon" });
    await client.command({ op: "favorite", ids: [id], on: true });
    return id;
  });
  const favorite = page.getByTestId("home-recent").getByText("Weekend in Lisbon");
  await expect(favorite).toBeVisible();
  await openAgenda(page);
  await expect(page.getByTestId("home-agenda")).toBeVisible();
  await expect(page.getByTestId("home-recent")).toBeHidden();
  await page.getByTestId("phone-sections").getByRole("radio", { name: "Home" }).tap();
  const plus = page.getByTestId("phone-head-create");
  await plus.tap();
  const menu = page.getByRole("menu", { name: "New", exact: true });
  await expect(menu.getByRole("menuitem")).toHaveText(["New page", "New task", "New event", "New project", /^Quick note/]);
  await menu.getByRole("menuitem", { name: "Quick note" }).tap();
  const note = page.getByTestId("phone-note");
  await note.getByRole("textbox").fill("Buy a train ticket");
  await note.getByRole("button", { name: "Close" }).tap();
  await favorite.tap();
  await expect(page).toHaveURL(new RegExp("#page-" + id + "$"));
  await page.getByTestId("phone-home").tap();
  await plus.tap();
  await menu.getByRole("menuitem", { name: "Quick note" }).tap();
  await expect(note.getByRole("textbox")).toHaveValue("Buy a train ticket");
  await note.getByRole("button", { name: "Close" }).tap();
  // A second tap closes the menu. Everything rarer is in Search.
  await plus.tap();
  await expect(menu).toBeVisible();
  await plus.tap();
  await expect(menu).toBeHidden();
  await page.getByTestId("phone-search").tap();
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
  const { sheet, ask } = await openAsk(page);
  await expect(ask).toBeFocused();
  await keyboard(page, 480);
  const commands = page.getByTestId("compose-commands");
  await page.keyboard.type("/");
  await expect(commands.getByRole("option").first()).toHaveText("New page");
  // Field and list are both above the keyboard, the rows are finger sized.
  await expect.poll(() => ask.evaluate(el => el.closest(".composer")!.getBoundingClientRect().bottom)).toBeLessThanOrEqual(480);
  // Das Blatt wächst beim Öffnen auf seine Größe; gemessen wird, wenn es steht.
  await expect.poll(async () => Math.round((await commands.getByRole("option").first().boundingBox())!.height)).toBeGreaterThanOrEqual(44);
  const row = (await commands.getByRole("option").first().boundingBox())!;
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
  await expect(sheet).toHaveCount(0);
  await page.goto("/#home");
  await openAsk(page);
  await expect(ask).toHaveValue("");
});
