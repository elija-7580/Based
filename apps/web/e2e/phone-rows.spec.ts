// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Gesten der Zeilen am Telefon (Elijá, 22.12.2026): Wischen bei Aufgaben, Mails und Datenbankzeilen, langes Drücken,
// Sortieren mit dem Finger und Aufgaben in Seiten wie bei Things.
import { test, expect, type Locator, type Page } from "@playwright/test";
import { installMailFake } from "./mail-fake.js";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

type Step = { by?: [number, number]; to?: [number, number]; wait?: number };
/** Ein Finger auf der Mitte eines Elements. DOM-Ereignisse, weil Playwrights tap weder hält noch zieht (und WebKit kein CDP hat). */
async function finger(target: Locator, steps: Step[]) {
  await target.evaluate(async (node, steps) => {
    const r = node.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
    let p = { clientX: x, clientY: y, identifier: 7 };
    const send = (type: string, end = false) => node.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }),
      { touches: end ? [] : [p], changedTouches: [p] }));
    send("touchstart");
    for (const s of steps) {
      if (s.wait) await new Promise((done) => setTimeout(done, s.wait));
      const goal = s.to ? { x: s.to[0], y: s.to[1] } : s.by ? { x: x + s.by[0], y: y + s.by[1] } : undefined;
      if (!goal) continue;
      const from = { ...p };
      for (let i = 1; i <= 4; i++) {
        p = { ...p, clientX: from.clientX + (goal.x - from.clientX) * i / 4, clientY: from.clientY + (goal.y - from.clientY) * i / 4 };
        send("touchmove");
      }
    }
    send("touchend", true);
  }, steps);
}
const HOLD: Step = { wait: 520 };
const middle = async (l: Locator): Promise<[number, number]> => { const b = (await l.boundingBox())!; return [b.x + b.width / 2, b.y + b.height / 2]; };

async function ready(page: Page, hash = "home") {
  await page.goto("/#" + hash);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30000 });
}

/** Vier Aufgaben im Bereich Tasks; die Sortierung nach Priorität legt die Reihenfolge fest. */
async function seedTasks(page: Page) {
  await page.evaluate(async () => {
    type Prop = { id: string; name: string; type: string; options?: { id: string; name: string }[] };
    type Store = { blocks: Map<string, { props: { databaseID: string } }>; databases: Map<string, { id: string; properties: Prop[] }>; transact(n: string, f: (tx: { put(r: unknown): void }) => void): void };
    const client = (window as unknown as { __based: { client: { command(c: unknown): Promise<{ blockID: string }>; openPage(id: string): Promise<{ store: Store }> } } }).__based.client;
    const { blockID } = await client.command({ op: "ensureTasks" });
    const { store } = await client.openPage(blockID);
    const db = store.databases.get(store.blocks.get(blockID)!.props.databaseID)!;
    const by = (n: string) => db.properties.find((p) => p.name === n)!;
    const pick = (p: Prop, n: string) => p.options!.find((o) => o.name === n)!.id;
    const now = Date.now() / 1000 - 978307200, midnight = new Date().setHours(0, 0, 0, 0) / 1000 - 978307200;
    store.transact("Seed", (tx) => [["Alpha", "Urgent", 0], ["Beta", "High", -1], ["Gamma", "Medium", 2], ["Delta", "Low", null]].forEach(([text, priority, day], i) => tx.put({ kind: "block", data: {
      id: crypto.randomUUID(), type: "page", parent: "d:" + db.id, sk: "a" + String(i).padStart(4, "0"), createdAt: now, updatedAt: now, text, values: {
        [by("Status").id]: { status: { _0: pick(by("Status"), "Not started") } }, [by("Priority").id]: { select: { _0: pick(by("Priority"), priority as string) } },
        ...(day === null ? {} : { [by("Due").id]: { date: { _0: { start: midnight + (day as number) * 86400 + 43200, includeTime: false } } } }),
      } } })));
  });
}

const rows = (page: Page) => page.locator(".dbui-list-row");
const row = (page: Page, name: string) => page.locator(".dbui-list-row", { hasText: name });
const names = (page: Page) => rows(page).locator(".dbui-list-title").allTextContents();

test("Tasks on a phone read like Things: a big checkbox, the due day on the right, no table", async ({ page }) => {
  await ready(page);
  await seedTasks(page);
  await page.goto("/#tasks");
  await expect(rows(page)).toHaveCount(4);
  await expect(row(page, "Alpha").locator(".dbui-list-due")).toHaveText("Today");
  await expect(row(page, "Beta").locator(".dbui-list-due")).toHaveAttribute("data-tone", "late");
  const box = row(page, "Gamma").getByRole("checkbox", { name: "Complete Gamma" });
  // Kästchen mindestens 24 px, die Fläche für den Daumen mindestens 44 px
  expect(await box.evaluate((el) => { const r = el.getBoundingClientRect(), hit = getComputedStyle(el, "::before"); return [r.width >= 24, parseFloat(hit.width) >= 44, parseFloat(hit.height) >= 44]; })).toEqual([true, true, true]);
  // nichts ragt über den Schirm hinaus
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await box.tap();
  await expect(row(page, "Gamma")).toHaveAttribute("data-task", "done");
  await page.getByTestId("gesture-note").getByRole("button", { name: "Undo" }).tap();
  await expect(row(page, "Gamma")).toHaveAttribute("data-task", "open");
});

test("Swiping a task: left completes it, right opens its date, short and vertical moves do nothing", async ({ page }) => {
  await ready(page);
  await seedTasks(page);
  await page.goto("/#tasks");
  await expect(rows(page)).toHaveCount(4);
  await finger(row(page, "Beta"), [{ by: [-60, 0] }]);
  await finger(row(page, "Beta"), [{ by: [-10, 120] }]);
  await expect(row(page, "Beta")).toHaveAttribute("data-task", "open");
  await expect(page.getByTestId("gesture-note")).toHaveCount(0);
  await finger(row(page, "Beta"), [{ by: [-130, 0] }]);
  await expect(row(page, "Beta")).toHaveAttribute("data-task", "done");
  await expect(row(page, "Beta")).not.toHaveAttribute("data-swipe");
  await expect(page.getByTestId("gesture-note")).toContainText("Completed");
  await finger(row(page, "Alpha"), [{ by: [130, 0] }]);
  const editor = page.locator(".dbui-popover");
  await expect(editor).toBeVisible();
  const at = (await editor.boundingBox())!;
  expect(at.x >= 0 && at.x + at.width <= 390).toBe(true);
});

test("Touch and hold: letting go opens the menu, dragging sorts, a sorted view offers to sort by hand", async ({ page }) => {
  await ready(page);
  await seedTasks(page);
  await page.goto("/#tasks");
  await expect(rows(page)).toHaveCount(4);
  await finger(row(page, "Alpha"), [HOLD]);
  await expect(page.getByRole("menu", { name: "Row actions" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  expect(await names(page)).toEqual(["Alpha", "Beta", "Gamma", "Delta"]);

  const drop = async (name: string, onto: string) => { const [x, y] = await middle(row(page, onto)); await finger(row(page, name), [HOLD, { to: [x, y + 12] }]); };
  await drop("Alpha", "Gamma");
  await expect(page.locator(".row-ghost")).toHaveCount(0);
  expect(await names(page)).toEqual(["Alpha", "Beta", "Gamma", "Delta"]);
  await page.getByTestId("gesture-note").getByRole("button", { name: "Sort by hand" }).tap();
  await expect.poll(() => names(page)).toEqual(["Beta", "Gamma", "Alpha", "Delta"]);
  await drop("Delta", "Beta");
  await expect.poll(() => names(page)).toEqual(["Beta", "Delta", "Gamma", "Alpha"]);
});

test("Board on a phone: a held card moves to another column", async ({ page }) => {
  await ready(page);
  await seedTasks(page);
  await page.goto("/#tasks");
  await expect(rows(page)).toHaveCount(4);
  await page.getByTestId("view-pill").getByRole("button").tap();
  await page.locator("[role=menuitem], [role=menuitemradio]").filter({ hasText: /^Board$/ }).tap();
  const column = (name: string) => page.locator(".dbui-board-col").filter({ has: page.locator("header", { hasText: name }) });
  await expect(column("Not started").locator(".dbui-card")).toHaveCount(4);
  await finger(column("Not started").locator(".dbui-card", { hasText: "Alpha" }), [HOLD, { to: await middle(column("In progress").locator("header")) }]);
  await expect(column("In progress").locator(".dbui-card", { hasText: "Alpha" })).toBeVisible();
});

test("Gestures off: rows no longer swipe, touch and hold still opens the menu", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("based.phone.gestures", "off"));
  await ready(page);
  await seedTasks(page);
  await page.goto("/#tasks");
  await expect(rows(page)).toHaveCount(4);
  await finger(row(page, "Alpha"), [{ by: [-130, 0] }]);
  await expect(row(page, "Alpha")).toHaveAttribute("data-task", "open");
  await finger(row(page, "Alpha"), [HOLD]);
  await expect(page.getByRole("menu", { name: "Row actions" })).toBeVisible();
});

test("Mail on a phone: left archives with Undo, right marks as read", async ({ page }) => {
  await page.addInitScript(installMailFake, { accounts: 1 } as const);
  await ready(page, "mail");
  const list = page.getByTestId("mail-row");
  await expect(list.first()).toBeVisible();
  const unread = page.locator(".mail-row[data-unread]").first();
  const id = (await unread.getAttribute("data-thread"))!;
  const thread = page.locator(`.mail-row[data-thread="${id}"]`);
  await finger(thread, [{ by: [130, 0] }]);
  await expect(thread).not.toHaveAttribute("data-unread");
  await finger(thread, [{ by: [-130, 0] }]);
  await expect(thread).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).tap();
  await expect(thread).toBeVisible();
});

test("A page with to-dos: progress ring at the title, a held checkbox drags the block, a tap still checks", async ({ page }) => {
  await ready(page);
  const id = await page.evaluate(async () => {
    type Store = { transact(n: string, f: (tx: { put(r: unknown): void }) => void): void };
    const client = (window as unknown as { __based: { client: { command(c: unknown): Promise<string>; openPage(id: string): Promise<{ store: Store }> } } }).__based.client;
    const id = await client.command({ op: "createPage", title: "Relaunch" });
    const { store } = await client.openPage(id), now = Date.now() / 1000 - 978307200;
    store.transact("Seed", (tx) => [["heading2", "Research"], ["todo", "One", true], ["todo", "Two"], ["todo", "Three"]].forEach(([type, text, checked], i) => tx.put({ kind: "block", data: {
      id: crypto.randomUUID(), type, parent: "b:" + id, sk: "a" + i, createdAt: now, updatedAt: now, text, ...(checked ? { props: { checked } } : {}) } })));
    return id;
  });
  await page.goto("/#page-" + id);
  const todos = page.locator('.bx2-block[data-type="todo"]');
  await expect(todos).toHaveCount(3);
  const ring = page.getByTestId("todo-ring").getByRole("img");
  await expect(ring).toHaveAttribute("aria-label", "1 of 3 done");
  await todos.filter({ hasText: "Two" }).locator(".bx2-check").tap();
  await expect(ring).toHaveAttribute("aria-label", "2 of 3 done");

  const [x, y] = await middle(todos.filter({ hasText: "One" }));
  await finger(todos.filter({ hasText: "Three" }).locator(".bx2-check"), [HOLD, { to: [x, y - 14] }]);
  await expect.poll(async () => (await todos.locator("[data-editable-id]").allTextContents()).map((t) => t.trim())).toEqual(["Three", "One", "Two"]);
  await expect(ring).toHaveAttribute("aria-label", "2 of 3 done");

  await finger(todos.filter({ hasText: "One" }).locator(".bx2-check"), [HOLD]);
  await expect(page.getByTestId("block-menu")).toBeVisible();
});

test("Library on a phone: touch and hold a page opens its menu, the header has none of its own", async ({ page }) => {
  await ready(page, "library");
  const page1 = page.locator(".lib-row[data-object]").first();
  await expect(page1).toBeVisible();
  await finger(page1, [HOLD]);
  await expect(page.getByRole("menuitem", { name: "Open in split view" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await finger(page.locator(".lib-columns"), [HOLD]);
  await expect(page.getByRole("menu")).toHaveCount(0);
});

test("Inbox on a phone: touch and hold shows what a notification can do", async ({ page }) => {
  await ready(page);
  await page.evaluate(async () => {
    const client = (window as unknown as { __based: { client: { agents(command: unknown): Promise<unknown> } } }).__based.client;
    await client.agents({ op: "createRun", data: { kind: "request", status: "needsYou", title: "Review the editorial email", agentID: "test", approval: { name: "mail_send", callID: "request", arguments: { to: "sample@example.invalid" } } } });
    await client.agents({ op: "inboxSync" });
  });
  await page.goto("/#notifications");
  const item = page.locator(".inbox-row").first();
  await finger(item, [HOLD]);
  const menu = page.getByRole("menu", { name: "Notification actions" });
  await expect(menu).toBeVisible();
  await menu.getByRole("menuitem", { name: "Mark done" }).tap();
  await expect(page.locator(".inbox-row")).toHaveCount(0);
});
