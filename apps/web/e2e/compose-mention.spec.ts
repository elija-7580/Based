// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { inWorkspace } from "./persistent-workspace.js";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { installMailFake, type MailFakeControl } from "./mail-fake.js";

async function start(page: Page, area: string, title = "Weekend plan") {
  await page.goto("/#" + area);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  return page.evaluate((title) => (globalThis as unknown as { __based: { client: { command(q: unknown): Promise<string> } } }).__based.client.command({ op: "createPage", title }), title);
}

async function readable(button: Locator) {
  await expect(button).toBeEnabled();
  await expect.poll(() => button.evaluate(element => {
    const style = getComputedStyle(element);
    const luminance = (color: string) => {
      const [r = NaN, g = NaN, b = NaN] = color.match(/[\d.]+/g)!.map(value => {
        const v = Number(value) / 255;
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const bg = luminance(style.backgroundColor), fg = luminance(style.color);
    return (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05);
  })).toBeGreaterThanOrEqual(4.5);
}

async function insert(page: Page, field: Locator, touch = false, mod = false, query = "Weekend") {
  const picker = page.getByRole("dialog", { name: "Mention", exact: true });
  await field.fill("ann@example.org !");
  await field.press("ArrowLeft");
  await page.keyboard.type("@");
  const input = picker.getByRole("searchbox");
  await expect(input).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("ann@example.org @!");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("@");
  await expect(input).toBeFocused();
  await page.keyboard.type(query);
  const hit = picker.getByTestId("object-picker-hit").filter({ hasText: "Weekend" }).first();
  await expect(hit).toBeVisible();
  if (mod) await readable(picker.getByRole("button", { name: /^Insert/ }));
  if (touch) await hit.tap();
  else await input.press(mod ? "ControlOrMeta+Enter" : "Enter");
  await expect(field).toBeFocused();
  await page.keyboard.type("x");
  await expect(field).toHaveValue(/^ann@example.org \[Weekend .*\]\(based:\/\/page\/[^)]+\)x!$/);
}

/** Im Chat (24.12.2026): kein Dialog. Die Liste steht am Feld, der Fokus bleibt im Text, Tippen filtert, Enter fügt ein. */
async function insertInline(page: Page, field: Locator) {
  const list = page.getByTestId("mention-list");
  await field.fill("ann@example.org !");
  await field.press("ArrowLeft");
  await page.keyboard.type("@");
  await expect(list).toBeVisible();
  // Tasten stehen dort erst beim Halten von ⌘
  await expect(list.locator(".based-field-list-foot")).toBeHidden();
  await expect(page.getByRole("dialog", { name: "Mention", exact: true })).toHaveCount(0);
  await expect(field).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  await expect(field).toHaveValue("ann@example.org @!");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("@Weekend");
  await expect(field).toBeFocused();
  const hit = list.getByRole("option").filter({ hasText: "Weekend" }).first();
  await expect(hit).toBeVisible();
  await expect(hit).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(list).toHaveCount(0);
  await expect(field).toBeFocused();
  await page.keyboard.type("x");
  await expect(field).toHaveValue("ann@example.org @Weekend planx!");
}

for (const [width, height] of [[900, 600], [1280, 820], [1728, 1000], [390, 844], [430, 932]] as const) {
  const phone = width < 600;
  test.describe("Mention from mail " + width, () => {
    test.use({ viewport: { width, height }, hasTouch: phone, isMobile: phone });
    for (const theme of ["light", "dark"]) test("preserves the draft and never sends · " + theme, async ({ page, browserName }) => {
      await page.addInitScript(t => { try { localStorage.setItem("based.appearance", JSON.stringify({ theme: t })); } catch { /* mail frame */ } }, theme);
      await page.addInitScript(installMailFake, { accounts: 1 as const });
      const id = await start(page, "mail");
      await expect(page.getByTestId("mail-row").first()).toBeVisible();
      await page.keyboard.press("c");
      const form = page.getByTestId("mail-composer");
      await form.getByRole("combobox", { name: "To", exact: true }).pressSequentially("test@example.org");
      await expect(page.getByRole("dialog", { name: "Mention" })).toHaveCount(0);
      await form.getByLabel("Subject").fill("Test");
      const body = form.getByLabel("Message");
      await insert(page, body, phone, true);
      const text = await body.inputValue();
      const link = form.getByRole("link", { name: "Weekend plan" });
      await expect(link).toHaveAttribute("href", "#page-" + id);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      if (phone) await link.tap();
      else {
        // WebKit auf dem Mac nimmt Links mit Option+Tab in die Tastaturnavigation auf.
        await page.keyboard.press(process.platform === "darwin" && browserName === "webkit" ? "Alt+Tab" : "Tab");
        await expect(link).toBeFocused();
        await page.keyboard.press("Enter");
      }
      await expect(page.getByTestId("block-editor")).toBeVisible();
      await page.goBack();
      await expect(page.getByTestId("mail-row").first()).toBeVisible();
      await page.keyboard.press("c");
      await expect(body).toHaveValue(text);
      expect(await page.evaluate(() => (globalThis as unknown as { __mailFake: MailFakeControl }).__mailFake.sent.length)).toBe(0);
    });
  });
}

for (const theme of ["light", "dark"]) test("a linked title in a comment opens the page without asking an agent · " + theme, async ({ playwright, browserName, baseURL }) => {
  // WebKit private contexts have no durable workspace. Test an actual reopen.
  const context = await playwright[browserName].launchPersistentContext("", { baseURL: baseURL! });
  try {
    const page = context.pages()[0] ?? await context.newPage();
    await page.addInitScript(theme => localStorage.setItem("based.appearance", JSON.stringify({ theme })), theme);
    // Auch bei einem geteilten WebKit-Speicher muss der Test seinen eigenen Eintrag wiederfinden.
    const tag = Date.now().toString(36) + theme;
    const title = `Weekend ${tag} with @Main agent`;
    const task = `Pack bags ${theme} ${Date.now()}`;
    const id = await start(page, "tasks", title);
    const tracker = page.getByTestId("tasks-tracker");
    await tracker.getByRole("button", { name: "New", exact: true }).last().click();
    await page.waitForFunction(() => { const el = document.activeElement as HTMLElement; return el && (el.isContentEditable || /^(INPUT|TEXTAREA)$/.test(el.tagName)); });
    await page.keyboard.type(task);
    await page.keyboard.press("Enter");
    const labels = await tracker.getByRole("columnheader").allInnerTexts();
    await tracker.getByRole("row").filter({ hasText: task }).getByRole("gridcell").nth(labels.findIndex(n => n.trim() === "Name")).hover();
    await tracker.getByRole("button", { name: "Open " + task }).click();
    const activity = page.getByTestId("task-activity");
    const field = activity.getByRole("textbox", { name: /^Comment/ });
    await insert(page, field, false, true, tag);
    await readable(activity.getByRole("button", { name: /^Comment/ }));
    await expect(activity.getByTestId("task-comment")).toHaveCount(0);
    await field.press("ControlOrMeta+Enter");
    const link = activity.getByTestId("task-comment").getByRole("link", { name: title });
    await expect(link).toHaveAttribute("href", "#page-" + id);
    await expect(activity.getByTestId("task-run")).toHaveCount(0);
    await link.press("Enter");
    await expect(page).toHaveURL(new RegExp("#page-" + id + "$"));
    await page.reload();
    await page.getByTestId("connected").getByText("Activity 1", { exact: true }).click();
    await expect(page.getByTestId("task-comment")).toBeFocused();
  } finally { await context.close(); }
});

test("a submitted chat reference opens its target", async ({ page }) => {
  const id = await start(page, "chat");
  await page.waitForFunction(() => "__basedChat" in globalThis);
  await page.evaluate(() => (globalThis as unknown as { __basedChat: { useScript(steps: unknown[], ms: number): void } }).__basedChat.useScript([{ text: "Done." }], 0));
  const field = page.getByLabel("Ask Based", { exact: true }).first();
  await insertInline(page, field);
  await page.keyboard.press("Enter");
  const link = page.getByTestId("user-message").getByRole("link", { name: "Weekend plan" });
  await expect(link).toHaveAttribute("href", "#page-" + id);
  await link.click();
  await expect(page).toHaveURL(new RegExp("#page-" + id + "$"));
});

test("the chat field shows a mention as @title, deletes it as a whole and sends the link", async ({ page }) => {
  const id = await start(page, "chat");
  await page.waitForFunction(() => "__basedChat" in globalThis);
  await page.evaluate(() => (globalThis as unknown as { __basedChat: { useScript(steps: unknown[], ms: number): void } }).__basedChat.useScript([{ text: "Done." }], 0));
  const field = page.getByLabel("Ask Based", { exact: true }).first();
  const mention = async () => {
    await page.keyboard.type("@Weekend");
    await page.getByTestId("mention-list").getByRole("option", { name: /Weekend plan/ }).first().waitFor();
    await page.keyboard.press("Enter");
  };
  await field.focus();
  await page.keyboard.type("Pack for  today");
  for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowLeft");
  await mention();
  await expect(field).toHaveValue("Pack for @Weekend plan today");
  // Die Schreibmarke steht hinter dem Titel, auch mitten im Satz.
  await page.keyboard.type("!");
  await expect(field).toHaveValue("Pack for @Weekend plan! today");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await expect(field).toHaveValue("Pack for  today");
  await mention();
  await expect(field).toHaveValue("Pack for @Weekend plan today");
  // Der Entwurf übersteht einen Wechsel und zeigt weiter den Titel.
  await page.evaluate(() => { location.hash = "#home"; });
  await expect(page.getByTestId("home")).toBeVisible();
  await page.evaluate(() => { location.hash = "#chat"; });
  await expect(field).toHaveValue("Pack for @Weekend plan today");
  await field.press("Enter");
  await expect(page.getByTestId("user-message").getByRole("link", { name: "Weekend plan" })).toHaveAttribute("href", "#page-" + id);
  await expect(field).toHaveValue("");
});

test("a request can reference all seven kinds through one picker", async ({ page }) => {
  await page.addInitScript(installMailFake, { accounts: 1 as const });
  const from = await start(page, "drive");
  await page.getByTestId("drive-file-input").setInputFiles({ name: "Luggage.txt", mimeType: "text/plain", buffer: Buffer.from("Private list") });
  await expect(page.locator('[data-drive-row][data-name="Luggage.txt"]')).toBeVisible();
  const task = await page.evaluate(async from => {
    type Query = (q: unknown) => Promise<string>;
    const c = (globalThis as unknown as { __based: { client: { command: Query; calls: Query; customers: Query } } }).__based.client;
    await c.calls({ op: "seed", count: 1 });
    await c.customers({ op: "createContact", name: "Lou Winters", email: "lou@example.org" });
    await c.command({ op: "seedDatabase", count: 3 });
    return c.command({ op: "linkedTask", from, title: "Book flights" });
  }, from);
  await page.goto("/#page-" + task);
  const field = page.getByRole("textbox", { name: "Comment", exact: true });
  await field.focus();
  const targets = [["Weekend plan", "page"], ["Book flights", "page"], ["Lou Winters", "person"], ["Weekly sync with Northwind", "call"],
    ["Luggage.txt", "file"], ["Row 2", "page"], ["Quarterly numbers are in", "mail"]] as const;
  for (const [name, type] of targets) {
    await page.keyboard.type(" @");
    const dialog = page.getByRole("dialog", { name: "Mention", exact: true });
    const search = dialog.getByRole("searchbox");
    await expect(search).toBeFocused();
    await search.fill(name);
    const hit = dialog.locator('[data-object^="' + type + ':"]').filter({ hasText: name }).first();
    await expect(hit).toBeVisible();
    const position = await hit.evaluate(el => Array.from(el.parentElement!.children).indexOf(el));
    for (let i = 0; i < position; i++) await search.press("ArrowDown");
    await search.press("Enter");
    await expect(field).toBeFocused();
    expect(await field.inputValue()).toContain("[" + name + "](based://" + type + "/");
  }
  const value = await field.inputValue();
  expect(value).toContain("based://page/" + task);
  expect(value).not.toMatch(/Private list|lou@example/);
  await page.waitForFunction(() => "__basedTasks" in globalThis);
  await page.evaluate((t) => (globalThis as unknown as { __basedTasks: { runtime: { submit(text: string): Promise<unknown> } } }).__basedTasks.runtime.submit(t), value);
  await page.goto("/#tasks~requests");
  const card = page.getByTestId("task-card").filter({ hasText: "Weekend plan" });
  await expect(card.getByRole("link")).toHaveCount(7);
  await card.getByRole("link", { name: "Book flights" }).press("Enter");
  await expect(page).toHaveURL(new RegExp("#page-" + task + "$"));
});

test("reply mentions only include visible reference text in the fake outgoing message", async ({ page }) => {
  await page.addInitScript(installMailFake, { accounts: 1 as const });
  await start(page, "mail");
  await page.getByTestId("mail-row").filter({ hasText: "Quarterly numbers are in" }).first().click();
  await page.getByTestId("mail-reader").getByRole("button", { name: "Reply", exact: true }).click();
  const body = page.getByTestId("mail-composer").getByLabel("Message");
  await insert(page, body);
  const text = await body.inputValue();
  const sent = () => page.evaluate(() => (globalThis as unknown as { __mailFake: MailFakeControl }).__mailFake.sent);
  expect(await sent()).toHaveLength(0);
  await body.press("ControlOrMeta+Enter");
  await expect.poll(sent).toHaveLength(1);
  expect((await sent())[0]).toMatchObject({ text });
});

for (const area of ["home", "chat"]) test(area + " previews a chosen page and preserves the draft", async ({ page }) => {
  const id = await start(page, area);
  const field = area === "home" ? page.locator("#home-ask") : page.getByLabel("Ask Based", { exact: true }).first();
  await field.fill("Compare @Weekend plan with ");
  await expect(page.getByTestId("draft-pages")).toHaveCount(0);
  await page.keyboard.type("@Weekend");
  await expect(page.getByTestId("mention-list").getByRole("option", { name: /Weekend plan/ }).first()).toBeVisible();
  await page.keyboard.press("Enter");
  const before = await field.inputValue();
  const chosen = page.getByTestId("draft-pages").getByRole("button");
  await expect(chosen).toHaveCount(1);
  await chosen.click();
  const preview = page.getByTestId("draft-page-preview");
  await expect(preview.getByRole("link", { name: "Open page" })).toHaveAttribute("href", "#page-" + id);
  await page.keyboard.press("Escape");
  await expect(preview).toHaveCount(0);
  await expect(field).toBeFocused();
  await expect(field).toHaveValue(before);
  await page.keyboard.type("!");
  await expect(field).toHaveValue(before + "!");
  await expect(page.getByTestId("user-message")).toHaveCount(0);
});

for (const area of ["home", "chat", "comment"]) test(area + " distinguishes two Based events and inserts only the chosen reference", async ({ page, playwright, browserName, baseURL }) => {
  // The chat test reloads the actual workspace. Private WebKit pages discard it.
  if (area === "chat") await inWorkspace(playwright[browserName], baseURL!, p => chooseEvent(p, area));
  else await chooseEvent(page, area);
});

async function chooseEvent(page: Page, area: string) {
  const from = await start(page, area === "comment" ? "tasks" : area);
  const { id, task, note } = await page.evaluate(async ({ from, area }) => {
    type Query = (q: unknown) => Promise<string>;
    const c = (globalThis as unknown as { __based: { client: { command: Query; agents: Query; calls(q: unknown): Promise<{ id: string }> } } }).__based.client;
    const add = (hour: number) => {
      const startMs = new Date(2028, 1, 17, hour, 15).getTime();
      return c.agents({ op: "calendarChange", change: { kind: "create", fields: { title: "Lunora review", startMs, endMs: startMs + 900000, allDay: false } } });
    };
    await add(9);
    const id = "workspace:" + await add(11);
    const task = area === "comment" && await c.command({ op: "linkedTask", from, title: "Plan review" });
    const note = await c.calls({ op: "create" });
    await c.calls({ op: "rename", id: note.id, title: "Lunora review" });
    return { id, task, note: note.id };
  }, { from, area });
  if (task) await page.goto("/#page-" + task);
  if (area === "chat") {
    await page.waitForFunction(() => "__basedChat" in globalThis);
    await page.evaluate(() => (globalThis as unknown as { __basedChat: { useScript(steps: unknown[], ms: number): void } }).__basedChat.useScript([{ text: "Done." }], 0));
  }
  const field = task ? page.getByRole("textbox", { name: "Comment", exact: true })
    : area === "home" ? page.locator("#home-ask") : page.getByLabel("Ask Based", { exact: true }).first();
  const list = task ? page.getByRole("dialog", { name: "Mention", exact: true }) : page.getByTestId("mention-list");
  await field.fill("Plain @Lunora review ");
  await page.keyboard.type("@");
  await expect(list).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  await field.fill("Plain @Lunora review and ");
  await page.keyboard.type("@");
  if (task) await list.getByRole("searchbox").fill("Lunora");
  else await page.keyboard.type("Lunora");
  const hits = list.locator('[data-object^="event:"]');
  await expect(hits).toHaveCount(2);
  await expect(list.locator('[data-object="call:' + note + '"]')).toContainText("Meeting");
  await expect(hits.filter({ hasText: /Event.*17/ })).toHaveCount(2);
  await expect(hits.filter({ hasText: /9:15/ })).toHaveCount(1);
  const target = list.locator('[data-object="event:' + id + '"]');
  await expect(target).toContainText("11:15");
  if (process.env.BASED_SCREENSHOTS) await list.screenshot({ path: `test-results/screens/mention-event-${area}-${test.info().project.name}.png` });
  await target.click();
  await expect(list).toHaveCount(0);
  await expect(page.getByTestId("user-message")).toHaveCount(0);
  expect(await page.evaluate(async () => {
    const c = (globalThis as unknown as { __based: { client: { calls(q: unknown): Promise<{ id: string }[]> } } }).__based.client;
    return (await c.calls({ op: "list" })).map(n => n.id);
  })).toEqual([note]);
  if (task) {
    await expect(field).toHaveValue("Plain @Lunora review and [Lunora review](based://event/" + encodeURIComponent(id) + ")");
    await expect(page.getByTestId("task-comment")).toHaveCount(0);
    await field.press("ControlOrMeta+Enter");
    const link = page.getByTestId("task-comment").getByRole("link");
    await expect(link).toHaveAttribute("href", "#calendar/" + encodeURIComponent(id));
    await expect(page.getByTestId("task-run")).toHaveCount(0);
    // Entzogener Zugriff bei weiterhin vorhandenem Termin. Nur die Einzelabfrage verweigern.
    await page.evaluate(id => {
      type Query = { op: string; id?: string };
      const c = (globalThis as unknown as { __based: { client: { agents(q: Query): Promise<unknown> } } }).__based.client;
      const read = c.agents.bind(c);
      c.agents = q => q.op === "calendarEvent" && q.id === id ? Promise.reject(new Error("Access denied")) : read(q);
    }, id);
    await link.click();
    await expect(page.getByTestId("calendar-toast")).toHaveText("This event is no longer on your calendar.");
    await expect(page.getByTestId("event-dialog")).toHaveCount(0);
    return;
  }
  await expect(field).toHaveValue("Plain @Lunora review and @Lunora review");
  if (area !== "chat") return;
  await field.press("Enter");
  const link = page.getByTestId("user-message").getByRole("link");
  await expect(link).toHaveCount(1);
  await expect(link).toHaveAttribute("href", "#calendar/" + encodeURIComponent(id));
  await page.evaluate(async id => {
    const c = (globalThis as unknown as { __based: { client: { agents(q: unknown): Promise<{ ref: string }> } } }).__based.client;
    const { ref } = await c.agents({ op: "calendarEvent", id });
    const startMs = new Date(2029, 3, 5, 15).getTime();
    await c.agents({ op: "calendarChange", change: { kind: "update", ref, fields: { title: "Moved review", startMs, endMs: startMs + 900000, allDay: false } } });
  }, id);
  await page.reload();
  const href = await link.getAttribute("href");
  await link.click();
  await expect(page.getByTestId("event-dialog").getByLabel("Title")).toHaveValue("Moved review");
  await page.keyboard.press("Escape");
  await page.evaluate(async id => {
    const c = (globalThis as unknown as { __based: { client: { agents(q: unknown): Promise<{ ref: string }> } } }).__based.client;
    const { ref } = await c.agents({ op: "calendarEvent", id });
    await c.agents({ op: "calendarChange", change: { kind: "delete", ref } });
  }, id);
  await page.goto("/" + href);
  await expect(page.getByTestId("calendar-toast")).toContainText("no longer on your calendar");
}
