// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { areaMore } from "./area-more.js";
import { expect, test, type Page } from "@playwright/test";
import { overflows } from "./layout-checks.js";

// Eingang (Elija 11.12.2026, Aufbau wie Macro): „Notifications“ sammelt, was passiert ist (Läufe, Routinen, Freigaben,
// Fälliges, Termine) – Liste links, Vorschau rechts, j/k, e = erledigt mit Undo, Clear, Einstellungen. „For you“ schlägt
// vor, was als Nächstes zu tun ist – Listen links, Vorschlag als Dialog, Run/Turn on erst dort. Beide hängen in der
// Icon-Leiste; Notifications zeigt dort die Zahl der ungelesenen. Fotos (BASED_SCREENSHOTS=1):
// test-results/screens/web-notifications-<theme>-<breite>.png und web-foryou-<theme>-<breite>.png.

const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }];
const shots = (browserName: string) => process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium";

async function open(page: Page, hash: string, theme: string) {
  await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#" + hash);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.waitForFunction(() => "__basedTasks" in globalThis);
}

/** Zwei Läufe (fertig, gescheitert), eine Routine mit zwei Läufen, eine Freigabe, zwei Termine, eine Routinen-Idee. */
async function seed(page: Page) {
  await page.evaluate(async () => {
    type Client = { agents: (a: unknown) => Promise<{ id: string }> };
    const c = (globalThis as unknown as { __basedTasks: { runtime: { client: Client } } }).__basedTasks.runtime.client;
    const MAIN = "00000000-0000-4000-8000-0000000a6e17";
    const run = async (task: string, status: string, result: string) => {
      const r = await c.agents({ op: "assign", to: { agentID: MAIN }, task });
      await c.agents({ op: "updateRun", id: r.id, patch: { status, result } });
    };
    await run("Draft the launch plan for the spring release", "done", "The plan is on the page “Launch plan”: three phases, owners and dates. Two open questions are at the end.");
    await run("Research the three closest competitors and compare pricing", "failed", "No model is set up.");
    const s = await c.agents({ op: "createSchedule", name: "Morning briefing", when: "daily 07:00", prompt: "Prepare my briefing" });
    for (const result of ["Briefing is on the page: 3 meetings, 2 tasks due.", "Briefing is on the page: 1 meeting, nothing due."]) {
      await c.agents({ op: "createRun", data: { kind: "schedule", status: "done", agentID: MAIN, title: "Morning briefing", scheduleID: s.id, result } });
    }
    const w = await c.agents({ op: "assign", to: { agentID: MAIN }, task: "Clean up the wiki and archive outdated pages" });
    await c.agents({ op: "updateRun", id: w.id, patch: { status: "needsYou", approval: { callID: "c1", name: "trash_page", arguments: {} } } });
    const now = Date.now();
    await c.agents({ op: "inboxSync", extra: {
      events: [{ id: "e1", title: "Weekly sync with the design team", startMs: now + 8 * 60000, endMs: now + 38 * 60000, allDay: false, calendar: "Work" }],
      routineIdeas: [{ id: "weekly", name: "Weekly review", when: "weekly fri 16:00", prompt: "Write my weekly review.", description: "Fridays at 16:00: what got done this week and what is open for the next." }],
    } });
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`Notifications: Liste, lesen, erledigen mit Undo, Clear, Einstellungen (${theme})`, async ({ page, browserName }) => {
    await open(page, "notifications~all", theme);
    const screen = page.getByTestId("notifications-screen");
    await expect(screen.getByTestId("notifications-empty")).toContainText("You're all caught up");
    const railBtn = page.getByTestId("rail").getByRole("button", { name: /^Inbox/ });
    await expect(railBtn).toHaveAttribute("aria-label", "Inbox");

    await seed(page);
    const list = screen.getByTestId("notifications-list");
    const rows = list.getByRole("option");
    await expect(rows.first()).toBeVisible();
    await expect.poll(() => rows.count()).toBeGreaterThanOrEqual(5);
    const n = await rows.count();
    // die Leiste zählt die ungelesenen, der Kopf auch
    await expect(railBtn).toHaveAttribute("aria-label", /^Inbox, \d+ for you$/);
    await expect(page.getByTestId("notifications-count")).toContainText("unread");
    // die zwei Läufe der Routine stehen in einer Zeile
    await expect(list.getByRole("button", { name: "Show 1 earlier notification" })).toBeVisible();

    for (const size of SIZES) {
      await page.setViewportSize(size);
      await page.waitForTimeout(200);
      expect(await overflows(page), `${size.width}`).toEqual([]);
      if (shots(browserName)) {
        await page.mouse.move(0, 0);
        await page.screenshot({ path: `test-results/screens/web-notifications-${theme}-${size.width}.png` });
      }
    }
    await page.setViewportSize({ width: 1280, height: 820 });

    // j wählt die erste Zeile: Vorschau rechts, die Zeile gilt als gelesen
    const unread = await list.locator("[data-unread]").count();
    await expect(list).toBeFocused(); // ohne Klick: der Bereich hat den Fokus
    await page.keyboard.press("j");
    await expect(rows.first()).toHaveAttribute("aria-selected", "true");
    await expect(screen.getByTestId("notifications-detail")).toBeVisible();
    await expect(list.locator("[data-unread]")).toHaveCount(unread - 1);
    await expect(screen.getByTestId("notifications-detail").getByRole("button", { name: "Mark done" })).toBeVisible();
    expect(await overflows(page)).toEqual([]);
    if (shots(browserName)) {
      await page.mouse.move(0, 0);
      await page.screenshot({ path: `test-results/screens/web-notifications-open-${theme}-1280.png` });
    }

    // e erledigt, die Auswahl rückt nach; u holt sie zurück
    await page.keyboard.press("e");
    await expect(rows).toHaveCount(n - 1);
    await expect(page.getByTestId("notifications-toast")).toContainText("Marked as done");
    await expect(rows.first()).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("z");
    await expect(rows).toHaveCount(n);

    // 2 = nur was auf eine Antwort wartet, 3 = Ideen, 1 = alle
    await page.keyboard.press("2");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("Clean up the wiki");
    await expect(screen.getByRole("radio", { name: "Needs you 1" })).toBeChecked();
    await page.keyboard.press("3");
    await expect(screen.getByTestId("notifications-empty")).toContainText("No ideas waiting");
    await expect(screen).toBeFocused();
    await page.keyboard.press("1");
    await expect(rows).toHaveCount(n);

    // Filter „Unread only“; was in diesem Besuch gelesen wurde, bleibt bis zum Verlassen stehen. 1 = alle
    const filter = async (name: string) => { await screen.getByRole("button", { name: /^Filter:/ }).click(); await page.getByRole("menuitem", { name, exact: true }).click(); };
    await list.focus();
    await page.keyboard.press("Escape");
    await filter("Unread only");
    await expect(list.locator("[role=option]:not([data-unread])").first()).toBeVisible();
    await page.goto("/#home");
    await expect(screen).toHaveCount(0);
    await page.goto("/#notifications~all");
    await expect(rows.first()).toBeVisible();
    await filter("Unread only");
    await expect(list.locator("[role=option]:not([data-unread])")).toHaveCount(0);
    await expect.poll(() => rows.count()).toBeLessThan(n);
    await filter("Everything");
    await expect(rows).toHaveCount(n);

    // schmal: erst die Liste, nach der Wahl die Vorschau mit „Back“
    await page.setViewportSize({ width: 900, height: 600 });
    await rows.nth(1).click();
    await expect(screen.getByTestId("notifications-detail")).toBeVisible();
    await expect(list).toBeHidden();
    expect(await overflows(page)).toEqual([]);
    await screen.getByRole("button", { name: "Back" }).click();
    await expect(list).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 820 });

    // Einstellungen: eine Art abwählen bleibt gespeichert
    await areaMore(page, /^Notification settings/);
    const dialog = page.getByTestId("notifications-settings");
    const routines = dialog.getByRole("checkbox", { name: /^Routines/ });
    await expect(routines).toBeChecked();
    await routines.click();
    await expect(routines).not.toBeChecked();
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(dialog).toHaveCount(0);
    await areaMore(page, /^Notification settings/);
    await expect(page.getByTestId("notifications-settings").getByRole("checkbox", { name: /^Routines/ })).not.toBeChecked();
    await page.keyboard.press("Escape");

    // Clear all räumt die Liste, Undo bringt sie zurück
    await areaMore(page, /^Clear all/);
    // … bis auf die offene Freigabe
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("Clean up the wiki");
    await page.getByTestId("notifications-toast").getByRole("button", { name: "Undo" }).click();
    await expect(rows.first()).toBeVisible();
  });

  test(`For you: Listen, Vorschlag als Dialog, verwerfen mit Undo, Routine einschalten (${theme})`, async ({ page, browserName }) => {
    await open(page, "foryou~today", theme);
    const screen = page.getByTestId("foryou-screen");
    await expect(screen).toBeVisible();
    await seed(page);
    const rows = screen.getByTestId("foryou-list").getByRole("button").filter({ has: page.locator("strong") });
    await expect(rows.first()).toBeVisible();
    await expect(page.getByTestId("foryou-date")).not.toHaveText("");
    const lists = page.getByTestId("area-sidebar");
    for (const name of ["Today", "To do", "Suggestions", "Done"]) await expect(lists.getByRole("button", { name: new RegExp("^" + name) })).toBeVisible();

    for (const size of SIZES) {
      await page.setViewportSize(size);
      await page.waitForTimeout(200);
      expect(await overflows(page), `${size.width}`).toEqual([]);
      if (shots(browserName)) {
        await page.mouse.move(0, 0);
        await page.screenshot({ path: `test-results/screens/web-foryou-${theme}-${size.width}.png` });
      }
    }
    await page.setViewportSize({ width: 1280, height: 820 });

    // Klick öffnet den Vorschlag als Dialog; dort erst wird gehandelt
    const approval = screen.locator(".foryou-row", { hasText: "waiting for your approval" });
    await approval.click();
    const dialog = page.getByTestId("foryou-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Dismiss" })).toBeVisible();
    if (shots(browserName)) await page.screenshot({ path: `test-results/screens/web-foryou-dialog-${theme}-1280.png` });
    await dialog.getByRole("button", { name: "Dismiss" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId("foryou-toast")).toContainText("Dismissed");
    // die Zeile bleibt für diesen Besuch stehen und lässt sich zurückholen
    await expect(approval).toHaveAttribute("data-settled", "");
    await approval.getByRole("button", { name: /^Undo/ }).click();
    await expect(approval).not.toHaveAttribute("data-settled", "");

    // Nur mit Tasten: J geht zur ersten Zeile, D verwirft, U holt zurück, ↵ öffnet, Esc schließt, 3 und 1 wechseln die Liste
    await page.goto("/#home");
    await expect(screen).toHaveCount(0);
    await page.goto("/#foryou~today");
    await expect(screen).toBeFocused();
    await expect(screen.locator(".foryou-row").first()).toBeVisible();
    await page.keyboard.press("j");
    const firstRow = screen.locator(".foryou-row").first();
    await expect(firstRow).toBeFocused();
    await page.keyboard.press("d");
    await expect(firstRow).toHaveAttribute("data-settled", "");
    await page.keyboard.press("z");
    await expect(firstRow).not.toHaveAttribute("data-settled", "");
    await page.keyboard.press("ArrowDown");
    await expect(screen.locator(".foryou-row").nth(1)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("foryou-dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("foryou-dialog")).toHaveCount(0);
    await screen.focus();
    await page.keyboard.press("3");
    await expect(screen.getByRole("heading", { level: 2, name: "Suggestions" })).toBeVisible();
    await page.keyboard.press("1");
    await expect(screen.getByRole("heading", { level: 2, name: "Today" })).toBeVisible();

    // Routinen-Vorschlag: „Turn on“ legt die Routine an
    await lists.getByRole("button", { name: /^Suggestions/ }).click();
    await expect(screen.getByRole("heading", { level: 2, name: "Suggestions" })).toBeVisible();
    await screen.locator(".foryou-row", { hasText: "Weekly review" }).click();
    await page.getByTestId("foryou-dialog").getByRole("button", { name: "Turn on" }).click();
    await expect(page.getByTestId("foryou-toast")).toContainText("Routine turned on");
    await lists.getByRole("button", { name: /^Done/ }).click();
    await expect(screen.locator(".foryou-row", { hasText: "Weekly review" })).toBeVisible();
  });
}

// Elijá, 24. 12. 2026 („Ja, mit Freigabe“): Eine Automation, die ein Agent gefunden hat, entsteht erst mit „Turn on“. Der
// Dialog ist die Freigabe: Zeitplan in Worten, der ganze Auftrag, die Rechte. Verwerfen merkt sich das Nein.
for (const theme of ["light", "dark"] as const) {
  test(`For you: gefundene Automation zeigt Zeitplan, Auftrag und Rechte, läuft erst nach Turn on (${theme})`, async ({ page, browserName }) => {
    await open(page, "foryou~today", theme);
    const suggest = (title: string, prompt: string) => page.evaluate(async ([title, prompt]) => {
      type Client = { chatTool: (name: string, input: unknown) => Promise<{ text: string; isError: boolean }> };
      const c = (globalThis as unknown as { __basedTasks: { runtime: { client: Client } } }).__basedTasks.runtime.client;
      return c.chatTool("add_suggestion", { kind: "routine", title, when: "every 2d 08:00", prompt, summary: "Seen four times in the last two weeks: the same three steps after each client call." });
    }, [title, prompt] as const);
    const prompt = "After each client call, collect the open points from the meeting notes on the page “Client follow-ups” under a heading with today's date. Read the notes of the last two days. Do not send mail and do not change any other page.";
    expect((await suggest("Collect open points after client calls", prompt)).isError).toBe(false);
    const screen = page.getByTestId("foryou-screen");
    const row = screen.locator(".foryou-row", { hasText: "Collect open points after client calls" });
    await expect(row).toContainText("Every 2 days at 08:00");
    await row.click();
    const dialog = page.getByTestId("foryou-dialog");
    await expect(dialog).toContainText("It starts only if you turn it on.");
    await expect(dialog.getByTestId("foryou-routine-schedule")).toContainText("Every 2 days at 08:00");
    await expect(dialog.getByTestId("foryou-routine-prompt")).toContainText(prompt);
    await expect(dialog.getByTestId("foryou-routine-rights")).toContainText("Asks you before it changes or deletes a page, a row or a task");
    await expect(dialog.getByTestId("foryou-routine-rights")).toContainText("Always asks before it sends mail or calendar invitations.");
    await expect(dialog.getByTestId("foryou-routine-origin")).toContainText("Read it before you turn it on");
    if (shots(browserName)) {
      await dialog.evaluate((el) => Promise.all(el.ownerDocument.getAnimations().map((a) => a.finished.catch(() => undefined))));
      for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
        await page.setViewportSize(size);
        await page.screenshot({ path: `test-results/screens/web-foryou-automation-${theme}-${size.width}.png` });
      }
      await page.setViewportSize({ width: 1280, height: 820 });
    }
    const schedules = () => page.evaluate(async () => {
      type Client = { agents: (a: unknown) => Promise<{ schedules: { name: string; data: { when: string; enabled: boolean } }[] }> };
      const c = (globalThis as unknown as { __basedTasks: { runtime: { client: Client } } }).__basedTasks.runtime.client;
      return (await c.agents({ op: "snapshot" })).schedules.map((s) => [s.name, s.data.when, s.data.enabled]);
    });
    expect(await schedules()).toEqual([]);

    // Nein: kommt nicht wieder, auch nicht unter anderem Namen
    await dialog.getByRole("button", { name: "Dismiss" }).click();
    await expect(page.getByTestId("foryou-toast")).toContainText("It won't be suggested again.");
    expect((await suggest("Sum up client calls", prompt)).text).toContain("declined this routine before");
    expect(await schedules()).toEqual([]);

    // Ja: die Routine entsteht mit genau diesem Zeitplan
    expect((await suggest("Tidy the reading list every two days", "Move finished items on the page “Reading list” under “Done”. Do not change any other page.")).isError).toBe(false);
    await page.getByTestId("foryou-screen").locator(".foryou-row", { hasText: "Tidy the reading list" }).click();
    await page.getByTestId("foryou-dialog").getByRole("button", { name: "Turn on" }).click();
    await expect(page.getByTestId("foryou-toast")).toContainText("Routine turned on");
    expect(await schedules()).toEqual([["Tidy the reading list every two days", "every 2d 08:00", true]]);
  });
}

// Elijá, 22. 12. 2026: Eingang wie bei Linear – zwei Zeilen je Eintrag, Freigabe direkt beantworten
test("Eingang: eine Freigabe lässt sich mit Y beantworten, ohne den Eingang zu verlassen", async ({ page }) => {
  await open(page, "notifications", "light");
  await page.evaluate(async () => {
    const t = (globalThis as unknown as { __basedTasks: { useRules: (n: number) => void; useAgentScript: (s: unknown[]) => void; runtime: { client: { agents: (a: unknown) => Promise<unknown> } } } }).__basedTasks;
    t.useRules(0);
    t.useAgentScript([{ tool: "create_page", input: { title: "Newsletter", markdown: "Hello" } }, { text: "Sent." }]);
    await t.runtime.client.agents({ op: "assign", to: { agentID: "00000000-0000-4000-8000-0000000a6e17" }, task: "Write the newsletter" });
  });
  const row = page.getByTestId("notifications-list").getByRole("option", { name: /Write the newsletter/ });
  await expect(row).toContainText("Main agent wants to create a page", { timeout: 15_000 });
  // oben die Aufgabe, darunter was passiert ist
  const [title, detail] = await Promise.all([row.locator(".based-row-title").boundingBox(), row.locator(".based-row-desc").boundingBox()]);
  expect(detail!.y).toBeGreaterThanOrEqual(title!.y + title!.height - 2);
  await page.keyboard.press("j");
  const preview = page.getByTestId("notifications-detail");
  await expect(preview.getByTestId("approval-details")).toContainText("Newsletter");
  await expect(preview.getByTestId("run-approval").getByRole("button", { name: /^Allow( A)?$/ })).toBeVisible();
  // Neben der offenen Freigabe steht keine zweite Entscheidung; danach ist „Mark done“ wieder da.
  await expect(preview.getByRole("button", { name: /^Mark done/ })).toHaveCount(0);
  await page.keyboard.press("y");
  await expect(row).toContainText("Main agent finished", { timeout: 15_000 });
  await expect(preview.getByTestId("run-approval")).toHaveCount(0);
  await expect(preview.getByRole("button", { name: /^Mark done/ })).toBeVisible();
  await expect(page).toHaveURL(/#notifications$/);
});

test("Eingang: beide Bereiche über die Icon-Leiste und ⌘K erreichbar", async ({ page }) => {
  await open(page, "home", "light");
  const rail = page.getByTestId("rail");
  await rail.getByRole("button", { name: /^Inbox/ }).click();
  await expect(page).toHaveURL(/#notifications/);
  await expect(page.getByTestId("notifications-screen")).toBeVisible();
  await expect(page.getByTestId("notifications-views").getByRole("radio", { name: "For you" })).toBeChecked();
  // eine Leiste für den ganzen Bereich Inbox (13.12.2026): For you steht dort, nicht als Knopf im Kopf
  await page.getByTestId("inbox-nav-foryou").click();
  await expect(page).toHaveURL(/#foryou/);
  await expect(page.getByTestId("foryou-screen")).toBeVisible();
});

// Codex-Review F21: Vorschläge im Eingang selbst abarbeiten, ohne nach For you zu wechseln
test("Inbox → Suggestions: Vorschläge im Eingang verwerfen und zurückholen", async ({ page, browserName }) => {
  await open(page, "notifications", "light");
  await seed(page);
  const screen = page.getByTestId("notifications-screen");
  await screen.getByRole("radio", { name: "Suggestions" }).click();
  const queue = page.getByTestId("inbox-suggestions");
  const row = queue.locator(".foryou-row", { hasText: "waiting for your approval" });
  await expect(row).toBeVisible();
  await expect(page).toHaveURL(/#notifications~suggestions$/);
  if (shots(browserName)) {
    for (const theme of ["light", "dark"] as const) {
      // open() setzt das Aussehen bei jedem Laden; ein späteres Init-Skript gewinnt
      await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
      await page.reload();
      await page.getByTestId("notifications-screen").getByRole("radio", { name: "Suggestions" }).click();
      await expect(row).toBeVisible();
      for (const size of SIZES) {
        await page.setViewportSize(size);
        expect(await overflows(page), `${theme} ${size.width}`).toEqual([]);
        await page.screenshot({ path: `test-results/screens/web-inbox-suggestions-${theme}-${size.width}.png` });
      }
    }
    await page.setViewportSize({ width: 1280, height: 820 });
  }
  // Tasten wie in For you: D verwirft, U holt zurück
  await row.focus();
  await page.keyboard.press("d");
  await expect(page.getByTestId("inbox-suggestions-toast")).toContainText("Dismissed");
  await expect(row).toHaveAttribute("data-settled", "");
  await page.keyboard.press("z");
  await expect(row).not.toHaveAttribute("data-settled", "");
  // Enter öffnet den Vorschlag als Dialog, auch hier
  await row.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("foryou-dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  // 1 führt zurück zu allen Benachrichtigungen
  await page.keyboard.press("1");
  await expect(page.getByTestId("inbox-suggestions")).toHaveCount(0);
  await expect(page.getByTestId("notifications-list")).toBeVisible();
});

// 11.12.2026: In der Liste von Notifications liefen die Sprungtasten (g l …) ins Leere, weil die Liste als fremde
// Listbox galt; ⌥↩ öffnete nichts daneben.
test("Notifications: ⌥↩ öffnet daneben, g-Tasten gehen auch aus der Liste", async ({ page }) => {
  await open(page, "notifications", "light");
  await seed(page);
  const list = page.getByTestId("notifications-list");
  await expect(list.getByRole("option").first()).toBeVisible();
  await list.focus();
  await page.keyboard.press("j");
  await page.keyboard.press("Alt+Enter");
  await expect(page.getByRole("tablist", { name: "Tabs" }).getByRole("tab")).toHaveCount(2);
  await list.focus();
  await page.keyboard.press("g");
  await page.keyboard.press("l");
  await expect(page).toHaveURL(/#library$/);
});

test("Inbox reviews MCP details before a one-time decision, even after clearing alerts", async ({ page }) => {
  await open(page, "notifications", "light");
  await page.evaluate(async () => {
    type Client = { agents: (a: unknown) => Promise<unknown> };
    const c = (globalThis as unknown as { __basedTasks: { runtime: { client: Client } } }).__basedTasks.runtime.client;
    await c.agents({ op: "createRun", data: {
      kind: "request", status: "needsYou", title: "Send test", agentID: "test",
      approval: { name: "mail_send", callID: "request", arguments: { to: "sample@example.invalid" } },
    } });
    await c.agents({ op: "inboxSync" });
    await c.agents({ op: "inboxClear", scope: {} });
  });
  await areaMore(page, /^AI requests/);
  const dialog = page.getByTestId("inbox-requests");
  await dialog.getByRole("button", { name: "Review: Send test" }).click();
  await expect(dialog).toContainText("sample@example.invalid");
  await expect(dialog.getByRole("button", { name: "Allow once" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Always allow" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Decline" }).click();
  await expect(dialog).toContainText("Request declined.");
  await expect(dialog).toContainText("No pending requests.");
});

for (const theme of ["light", "dark"] as const) test(`Notifications: X wählt mehrere, E erledigt alle auf einmal, ein Undo holt alle zurück (Review 3, ${theme})`, async ({ page, browserName }) => {
  await open(page, "notifications~all", theme);
  await seed(page);
  const list = page.getByTestId("notifications-list");
  const rows = list.getByRole("option");
  await expect.poll(() => rows.count()).toBeGreaterThanOrEqual(5);
  const n = await rows.count();
  await list.focus();
  await page.keyboard.press("j");
  await page.keyboard.press("x");
  await page.keyboard.press("j");
  await page.keyboard.press("j");
  await page.keyboard.press("Shift+X");
  await expect(list.locator("[data-picked]")).toHaveCount(3);
  await expect(page.getByTestId("notifications-picked")).toContainText("3 selected");
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await page.waitForTimeout(200);
    expect(await overflows(page), `${size.width}`).toEqual([]);
    if (shots(browserName)) await page.screenshot({ path: `test-results/screens/web-notifications-picked-${theme}-${size.width}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 820 });
  await list.focus();
  await page.keyboard.press("e");
  // Die offene Freigabe unter den dreien bleibt stehen, bis man sie beantwortet (Astra, 26.12.2026)
  await expect(rows).toHaveCount(n - 2);
  await expect(rows.filter({ hasText: "Clean up the wiki" })).toHaveCount(1);
  await expect(page.getByTestId("notifications-toast")).toContainText("Marked 2 as done. 1 still waits for your answer.");
  await page.keyboard.press("z");
  await expect(rows).toHaveCount(n);
  // ⌘A wählt alle, Esc hebt auf
  await list.focus();
  await page.keyboard.press("ControlOrMeta+a");
  await expect(list.locator("[data-picked]")).toHaveCount(n);
  await page.keyboard.press("Escape");
  await expect(list.locator("[data-picked]")).toHaveCount(0);
});

test("Notifications: aus der leeren Ansicht „Ideas“ führt 1 zurück zu allen, E und Z gelten auch im schmalen Fenster", async ({ page }) => {
  await open(page, "notifications~all", "light");
  await seed(page);
  const rows = page.getByTestId("notifications-list").getByRole("option");
  await expect.poll(() => rows.count()).toBeGreaterThanOrEqual(5);
  await page.evaluate(async () => {
    type Client = { agents: (a: unknown) => Promise<unknown>; getState: () => { agents?: { notifications?: { id: string }[] } } };
    const c = (globalThis as unknown as { __based: { client: Client } }).__based.client;
    await c.agents({ op: "inboxSeen", ids: c.getState().agents!.notifications!.map((n) => n.id) });
  });
  await page.goto("/#home");
  await expect(page.getByTestId("notifications-screen")).toHaveCount(0);
  await page.goto("/#notifications~all");
  await expect(rows.first()).toBeVisible();
  const n = await rows.count();
  await page.keyboard.press("3");
  await expect(rows).toHaveCount(0);
  await page.keyboard.press("1");
  await expect(rows).toHaveCount(n);
  // Schmal steht die Vorschau an Stelle der Liste; die Tasten bleiben
  await page.setViewportSize({ width: 900, height: 600 });
  await rows.filter({ hasNotText: "Clean up the wiki" }).nth(1).click();
  await expect(page.getByTestId("notifications-detail")).toBeVisible();
  // auch verdeckte Zeilen zählen
  const all = page.getByTestId("notifications-list").locator("[role=option]");
  await page.keyboard.press("e");
  await expect(all).toHaveCount(n - 1);
  await page.keyboard.press("z");
  await expect(all).toHaveCount(n);
});

test("Legacy For you opens the personal inbox and keeps routine status in All", async ({ page }) => {
  await open(page, "foryou", "light");
  await seed(page);
  const views = page.getByTestId("notifications-views");
  await expect(views.getByRole("radio", { name: "For you" })).toBeChecked();
  const list = page.getByTestId("notifications-list");
  await expect(list).toContainText("Clean up the wiki");
  await expect(list).not.toContainText("Morning briefing");
  await views.getByRole("radio", { name: "All", exact: true }).click();
  await expect(page).toHaveURL(/#notifications~all$/);
  await expect(list).toContainText("Morning briefing");
  await page.keyboard.press("0");
  await expect(views.getByRole("radio", { name: "For you" })).toBeChecked();
});
