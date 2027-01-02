// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test as base, type Page } from "@playwright/test";
import { pickView } from "./pick-view.js";

// WebKit bietet OPFS nur mit einem persistenten Profil. Playwright legt für "" pro Test ein temporäres Profil an.
const test = base.extend({
  page: async ({ playwright, browserName, baseURL }, use) => {
    const context = await playwright[browserName].launchPersistentContext("", { baseURL: baseURL! });
    try {
      await context.addInitScript(() => localStorage.setItem("based.ai", "true"));
      await use(context.pages()[0] ?? await context.newPage());
    } finally {
      await context.close();
    }
  },
});

// Agents → Runs als Datenbank (Elija 24.12.2026: „diese Runs gehören einfach in eine Datenbank“, „diese Results
// sollten auch als Seite dargestellt werden“). Jeder Lauf ist eine Zeile der Datenbank „Runs“, das Ergebnis der
// formatierte Inhalt ihrer Seite; darunter der Lauf mit Retry, Stop und Nachfrage.
// Fotos (BASED_SCREENSHOTS=1): test-results/screens/web-team-runs-database-<zustand>-<theme>-<breite>.png.

type Client = { agents: (a: unknown) => Promise<{ id: string }>; chatCreate: (t: string) => Promise<{ id: string }>; chatSave: (id: string, base: number, events: unknown[]) => Promise<unknown> };
const client = "(globalThis.__basedTasks.runtime.client)";

async function open(page: Page, theme: string) {
  await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#team");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("team-screen")).toBeVisible();
  await page.waitForFunction(() => "__basedTasks" in globalThis);
}

/** Läufe in jedem Zustand. `external`: kein Ausführer fasst sie an (ohne Modell scheiterte ein bereiter Lauf sofort). */
async function seed(page: Page) {
  return page.evaluate(async (expr) => {
    const c = (0, eval)(expr) as Client;
    const MAIN = "00000000-0000-4000-8000-0000000a6e17";
    const res = await c.agents({ op: "createAgent", input: { name: "Researcher", role: "finds and checks sources" } });
    const chat = await c.chatCreate("Agent run");
    await c.chatSave(chat.id, 0, [
      { type: "text", text: "I am checking the three price pages first." },
      { type: "toolUse", id: "c1", name: "web_search", input: { q: "pricing" } },
      { type: "toolResult", id: "c1", output: "ok", isError: false },
      { type: "text", text: "**Northwind is the cheapest**, Lumen has the most complete plan.\n\n## Prices per seat\n\n- **Northwind:** 9 € per month, billed yearly\n- **Lumen:** 12 € per month, includes the API\n- **Harbor:** 10 € per month, [price page](https://example.com/pricing)\n\n## Next steps\n\n1. **Ask Lumen** for the startup discount.\n2. **Check** whether the Northwind plan covers guests." },
    ]);
    const mk = (data: Record<string, unknown>) => c.agents({ op: "createRun", data });
    const done = await mk({ kind: "subagent", status: "done", agentID: res.id, title: "Compare pricing of the three closest competitors", instructions: "Compare pricing of three competitors", result: "Northwind is the cheapest, Lumen has the most complete plan.", chatID: chat.id });
    await mk({ kind: "subagent", status: "needsYou", external: true, agentID: MAIN, title: "Clean up the wiki and archive outdated pages", instructions: "Clean up", approval: { callID: "c1", name: "trash_page", arguments: {} } });
    await mk({ kind: "subagent", status: "running", external: true, agentID: res.id, title: "Summarise yesterday's customer calls", instructions: "Summarise the calls" });
    await mk({ kind: "subagent", status: "queued", external: true, agentID: MAIN, title: "Draft the launch plan for the spring release", instructions: "Draft the plan" });
    const failed = await mk({ kind: "schedule", status: "failed", agentID: res.id, title: "Reply to the open supplier mails", instructions: "Reply", result: "The mail account is not connected." });
    const row = (id: string) => c.agents({ op: "rowOfRun", id }) as unknown as Promise<string>;
    const doneRow = await row(done.id);
    // Ein Lauf, der eine Seite nur als nackte Adresse nennt und dessen Zwischenmeldung am Ergebnis klebt
    const chat2 = await c.chatCreate("Agent run");
    await c.chatSave(chat2.id, 0, [
      { type: "text", text: "Checked the calendar; now writing the briefing page." },
      { type: "toolUse", id: "c2", name: "create_page", input: {} },
      { type: "toolResult", id: "c2", output: "ok", isError: false },
      { type: "text", text: "I wrote the briefing next to the **price comparison** (`based://page/" + doneRow.toUpperCase() + "`).\n\n- **Today:** two meetings, both in the afternoon\n- **Mail:** nothing urgent" },
    ]);
    const briefing = await mk({ kind: "schedule", status: "done", agentID: MAIN, title: "Morning briefing", instructions: "Write the morning briefing", result: "Checked the calendar; now writing the briefing page.I wrote the briefing next to the **price comparison** (`based://page/" + doneRow.toUpperCase() + "`).", chatID: chat2.id });
    return { done: done.id, doneRow, failedRow: await row(failed.id), briefing: briefing.id };
  }, client);
}

async function shots(page: Page, name: string, theme: string, browserName: string) {
  if (process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium") return;
  for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `test-results/screens/web-team-runs-database-${name}-${theme}-${size.width}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 820 });
}

for (const theme of ["light", "dark"] as const) {
  test(`Agents → Runs: Datenbank, Ergebnis als Seite, Nachfrage und Retry (${theme})`, async ({ page, browserName }) => {
    test.setTimeout(90_000);
    await open(page, theme);
    const ids = await seed(page);

    // Reiter Runs (Taste 4): die Datenbank mit Board nach Stand
    await page.keyboard.press("4");
    await expect(page.getByTestId("team-tab-runs")).toHaveAttribute("aria-current", /.+/);
    const db = page.getByTestId("runs-database");
    await expect(db.getByRole("tab", { name: "Board" })).toHaveAttribute("aria-selected", "true");
    for (const column of ["Queued", "Needs you", "Working", "Done", "Failed"]) await expect(db.getByText(column, { exact: true }).first()).toBeVisible();
    for (const [label, state] of Object.entries({ Queued: "open", "Needs you": "needs", Working: "running", Done: "done", Failed: "failed" })) {
      const head = db.locator(".dbui-board-head").filter({ has: page.getByText(label, { exact: true }) });
      await expect(head.locator(".status-circle")).toHaveAttribute("data-state", state);
    }
    const board = db.getByTestId("board");
    await expect(board.locator(".dbui-board-col")).toHaveCount(5);
    await expect.poll(() => board.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await expect(db.getByRole("region", { name: "Hidden groups" })).toBeVisible();
    await expect(db).toContainText("Clean up the wiki and archive outdated pages");
    await expect(db).toContainText("Wants to move a page to the Trash");
    await expect(db).toContainText("The mail account is not connected.");
    await expect(db).toContainText("Researcher");
    await shots(page, "board", theme, browserName);

    // Astra, 26.12.2026: den Stand setzt nur der Lauf, und Läufe legt niemand von Hand an
    await expect(db.getByRole("button", { name: /^New/ })).toHaveCount(0);
    const waiting = db.locator(".dbui-card", { hasText: "Clean up the wiki" });
    await expect(waiting).toHaveAttribute("draggable", "false");
    await waiting.click({ button: "right" });
    await expect(page.getByRole("menuitem", { name: "Delete" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: /^(Status|Source|Duplicate)/ })).toHaveCount(0);
    await page.keyboard.press("Escape");

    // Tabelle: jede Zeile ein Lauf
    await pickView(db, "All runs");
    await expect(db.getByRole("button", { name: /^New/ })).toHaveCount(0);
    const status = db.locator(".dbui-vrow", { hasText: "Clean up the wiki" }).locator("[data-cell]").filter({ hasText: "Needs you" });
    await expect(status.locator(".status-circle")).toHaveAttribute("data-state", "needs");
    await status.click();
    await expect(page.getByRole("listbox")).toHaveCount(0);
    await page.keyboard.press("Delete");
    await expect(status).toContainText("Needs you");
    await expect(db.getByRole("grid")).toContainText("Compare pricing of the three closest competitors");
    await expect(db).toContainText("6 runs");
    await shots(page, "table", theme, browserName);

    // Die Zeile ist eine Seite: das Ergebnis formatiert, ohne die Zwischenmeldung, darunter der Lauf
    await page.goto(`/#page-${ids.doneRow}`);
    await expect(page.getByRole("heading", { name: "Prices per seat" })).toBeVisible();
    await expect(page.getByRole("link", { name: "price page" })).toBeVisible();
    const body = page.locator("article.page");
    await expect(body).not.toContainText("##");
    await expect(body).not.toContainText("**");
    await expect(body).not.toContainText("I am checking the three price pages first.");
    const run = page.getByTestId("run-row");
    await expect(run.getByTestId("run-row-status")).toContainText("Done");
    // der Abschnitt „Run“ schließt an den Text an: kein hoher Schreibraum am Ende des Editors davor
    const tail = await page.evaluate(() => {
      const e = document.querySelector("article.page .bx2-editor")!, t = e.querySelector(":scope > .bx2-tail")!;
      return t.getBoundingClientRect().height + parseFloat(getComputedStyle(e).paddingBottom);
    });
    expect(tail).toBeLessThanOrEqual(40);
    await shots(page, "page", theme, browserName);
    await run.scrollIntoViewIfNeeded();
    await shots(page, "page-run", theme, browserName);

    // Nachfrage: ein neuer Lauf, seine Seite öffnet sich
    await run.getByRole("textbox", { name: "Follow up" }).fill("Now write a short summary for the team");
    await run.getByRole("textbox", { name: "Follow up" }).press("ControlOrMeta+Enter");
    await expect(page).not.toHaveURL(new RegExp(ids.doneRow));
    await expect(page).toHaveURL(/#page-/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Now write a short summary for the team");

    // gescheitert: der Grund steht am Lauf, nicht in der Seite; Retry reiht ihn wieder ein
    await page.goto(`/#page-${ids.failedRow}`);
    const failed = page.getByTestId("run-row");
    await expect(failed.getByTestId("run-row-status")).toContainText("Failed");
    await expect(failed.getByTestId("run-row-reason")).toHaveText("The mail account is not connected.");
    await failed.getByRole("button", { name: "Retry" }).click();
    await expect(failed.getByTestId("run-row-reason")).not.toHaveText("The mail account is not connected.");

    // Home: der gescheiterte Lauf wartet unter „Needs you“, seine Angaben führen zur Seite des Laufs
    await page.goto("/#home");
    await page.locator("[data-group=needs]").getByTestId("home-row").filter({ hasText: "Reply to the open supplier mails" }).getByRole("button", { name: /^Reply to the open supplier mails/ }).click();
    await page.getByTestId("home-preview").getByRole("button", { name: "Details" }).click();
    await expect(page).toHaveURL(/#page-/);
    await expect(page.getByTestId("run-row")).toBeVisible();
    // Dort steht das Ergebnis formatiert, die Seite als Link, ohne Zwischenmeldung
    await page.goto(`/#agent-${ids.briefing}`);
    await expect(page).toHaveURL(/#page-/);
    const briefing = page.locator("article.page .bx2-editor").first();
    await expect(briefing.getByRole("link", { name: "Compare pricing of the three closest competitors" })).toBeVisible();
    await expect(briefing).toContainText("two meetings, both in the afternoon");
    await expect(briefing).not.toContainText("**");
    await expect(briefing).not.toContainText("based://");
    await expect(briefing).not.toContainText("now writing the briefing page");

    // die Adresse eines Laufs führt auf seine Seite; das ganze Protokoll bleibt über „Full log“ erreichbar
    await page.goto(`/#agent-${ids.done}`);
    await expect(page).toHaveURL(new RegExp(`#page-${ids.doneRow}`));
    await expect(page.getByRole("heading", { name: "Prices per seat" })).toBeVisible();
    await page.getByTestId("run-row").getByRole("button", { name: "Open the full log of this run" }).click();
    await expect(page).toHaveURL(new RegExp(`#agentlog-${ids.done}`));
    await expect(page.getByTestId("agent-result")).toBeVisible();

    // nichts läuft waagrecht über
    await page.goto("/#team-runs");
    await expect(page.getByTestId("runs-database")).toBeVisible();
    for (const size of [{ width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
      await page.setViewportSize(size);
      await page.waitForTimeout(150);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    }
  });
}
