// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test as base, type Page } from "@playwright/test";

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

// Agents → Runs (11.12.2026, Vorbild Orcas Agent Dashboard): alle Läufe als Board in vier Spalten, Suche und
// Agent-Filter, Tasten H/L/J/K, Enter öffnet, R startet einen gescheiterten Lauf neu, ⇧⌫ hält einen offenen an.
// Fotos (BASED_SCREENSHOTS=1): docs/design/screens/web-team-runs-<zustand>-<theme>-<breite>.png.

async function open(page: Page, theme: string) {
  await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#team");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("team-screen")).toBeVisible();
  await page.waitForFunction(() => "__basedTasks" in globalThis);
}

/** Läufe in jedem Zustand: wartet auf Freigabe, läuft, eingereiht, fertig, gescheitert, gestoppt. */
async function seed(page: Page) {
  await page.evaluate(async () => {
    type Client = { agents: (a: unknown) => Promise<{ id: string }> };
    const c = (globalThis as unknown as { __basedTasks: { runtime: { client: Client } } }).__basedTasks.runtime.client;
    const MAIN = "00000000-0000-4000-8000-0000000a6e17";
    const res = await c.agents({ op: "createAgent", input: { name: "Researcher", role: "finds and checks sources" } });
    const run = async (task: string, to: string, patch: Record<string, unknown>) => {
      const r = await c.agents({ op: "assign", to: { agentID: to }, task });
      if (Object.keys(patch).length) await c.agents({ op: "updateRun", id: r.id, patch });
      return r.id;
    };
    const far = Date.now() / 1000 - 978_307_200 + 3600;
    await run("Clean up the wiki and archive outdated pages", MAIN, { status: "needsYou", approval: { callID: "c1", name: "trash_page", arguments: {} } });
    const busy = await run("Compare pricing of the three closest competitors", res.id, { status: "running", lease: { owner: "elsewhere", until: far } });
    // ohne Modell scheitert ein bereiter Lauf sofort: diese warten auf den laufenden und bleiben so unter „Working“
    await c.agents({ op: "createRun", data: { kind: "subagent", status: "queued", agentID: MAIN, title: "Summarise yesterday's customer calls", instructions: "Summarise yesterday's customer calls", dependsOn: [busy] } });
    await run("Draft the launch plan for the spring release", MAIN, { status: "done", result: "The plan is on the page “Launch plan”: three phases, owners and dates." });
    await c.agents({ op: "createRun", data: { kind: "subagent", status: "failed", agentID: res.id, title: "Reply to the open supplier mails", result: "The mail account is not connected.", dependsOn: [busy] } });
  });
}

async function shots(page: Page, name: string, theme: string, browserName: string) {
  if (process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium") return;
  for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `../../docs/design/screens/web-team-runs-${name}-${theme}-${size.width}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 820 });
}

for (const theme of ["light", "dark"] as const) {
  test(`Agents → Runs: Board, Suche, Tasten, Retry und Stop (${theme})`, async ({ page, browserName }) => {
    test.setTimeout(90_000);
    await open(page, theme);

    // leer: Leerzustand mit „Assign task“
    await page.keyboard.press("7");
    await expect(page.getByTestId("team-tab-runs")).toHaveAttribute("aria-current", /.+/);
    await expect(page.getByTestId("team-runs-empty")).toBeVisible();
    await shots(page, "empty", theme, browserName);

    await seed(page);
    const board = page.getByTestId("team-runs-board");
    await expect(board).toBeVisible();
    const col = (id: string) => page.getByTestId(`team-runs-${id}`);
    await expect(col("needsYou").locator(".runs-card")).toHaveCount(1);
    await expect(col("needsYou")).toContainText("Wants to move a page to the Trash");
    await expect(col("working").locator(".runs-card")).toHaveCount(2);
    await expect(col("working").locator(".runs-card").first()).toHaveAttribute("data-status", "running");
    await expect(col("done")).toContainText("Done · just now");
    await expect(col("failed")).toContainText("The mail account is not connected.");
    await expect(page.getByTestId("team-tab-runs")).toContainText("3");
    await expect(page.getByTestId("team-keys")).toContainText("1–8");

    // Tastatur: die erste Karte, die dich braucht, hat den Fokus; L/H/J wandern
    await expect(col("needsYou").locator(".runs-card")).toBeFocused();
    await shots(page, "board", theme, browserName);
    await page.keyboard.press("l");
    await expect(col("working").locator(".runs-card").first()).toBeFocused();
    await page.keyboard.press("j");
    await expect(col("working").locator(".runs-card").nth(1)).toBeFocused();
    await expect(page.getByTestId("team-keys")).toContainText("stop");
    await page.keyboard.press("l");
    await page.keyboard.press("l");
    await expect(col("failed").locator(".runs-card")).toBeFocused();
    await expect(page.getByTestId("team-runs-selected").getByRole("button", { name: /Retry/ })).toBeVisible();
    await expect(page.getByTestId("team-keys")).toContainText("retry");

    // R reiht den gescheiterten Lauf wieder ein (ohne Modell wartet er unter „Working“)
    await page.keyboard.press("r");
    await expect(col("failed").locator(".runs-card")).toHaveCount(0);
    await expect(col("working").locator(".runs-card")).toHaveCount(3);
    await expect(col("working").getByRole("link", { name: /Reply to the open supplier mails/ })).toBeFocused();
    await expect(col("working").getByRole("link", { name: /Reply to the open supplier mails/ })).toContainText("Waits for earlier steps");

    // ⇧⌫ hält ihn an: er landet gestoppt unter „Failed“
    await page.keyboard.press("Shift+Backspace");
    await expect(col("failed").locator(".runs-card")).toHaveAttribute("data-status", "cancelled");
    await expect(col("failed")).toContainText("Stopped");
    // A second retry carries the new attempt number. Stale attempts must still fail.
    await col("failed").locator(".runs-card").focus();
    await page.keyboard.press("r");
    await expect(col("working").getByRole("link", { name: /Reply to the open supplier mails/ })).toBeFocused();
    await page.keyboard.press("Shift+Backspace");
    await expect(col("failed").locator(".runs-card")).toHaveAttribute("data-status", "cancelled");

    // ⌘F sucht, Esc führt aufs Board zurück; Agent-Filter
    await page.keyboard.press("ControlOrMeta+f");
    await expect(page.getByRole("searchbox", { name: "Search runs" })).toBeFocused();
    await page.keyboard.type("launch");
    await expect(board.locator(".runs-card")).toHaveCount(1);
    await expect(page.getByTestId("team-runs-found")).toHaveText("1 run");
    await shots(page, "search", theme, browserName);
    await page.keyboard.press("Escape");
    await expect(col("done").locator(".runs-card")).toBeFocused();
    await page.getByRole("searchbox", { name: "Search runs" }).fill("");
    await page.getByTestId("team-runs-agent").getByRole("button").click();
    await page.getByRole("menuitem", { name: "Researcher" }).click();
    await expect(board.locator(".runs-card")).toHaveCount(2);
    // M schaltet den gefilterten Agenten stumm (und wieder laut)
    await page.getByTestId("team-runs-board").locator(".runs-card").first().focus();
    await page.keyboard.press("m");
    await expect(page.getByRole("button", { name: /Unmute Researcher/ })).toBeVisible();
    await page.getByRole("button", { name: /Unmute Researcher/ }).click();
    await expect(page.getByRole("button", { name: /^Mute Researcher/ })).toBeVisible();
    await page.getByTestId("team-runs-agent").getByRole("button").click();
    await page.getByRole("menuitem", { name: "All agents" }).click();

    // ungelesen: nach dem Abgleich des Eingangs trägt der fertige Lauf einen Punkt; Öffnen liest ihn
    await page.evaluate(async () => {
      const c = (globalThis as unknown as { __basedTasks: { runtime: { client: { agents: (a: unknown) => Promise<unknown> } } } }).__basedTasks.runtime.client;
      await c.agents({ op: "inboxSync", extra: {} });
    });
    const doneCard = col("done").locator(".runs-card");
    await expect(doneCard).toHaveAttribute("data-unread", "");
    await expect(col("done")).toContainText("1 new");
    await shots(page, "unread", theme, browserName);
    await doneCard.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/#agent-/);
    await page.goBack();
    await expect(col("done").locator(".runs-card")).not.toHaveAttribute("data-unread", "");

    // Mehrfachauswahl: X nimmt Karten dazu, die Leiste wirkt auf alle; Esc hebt sie auf
    await col("needsYou").locator(".runs-card").focus();
    await page.keyboard.press("x");
    await page.keyboard.press("l");
    await page.keyboard.press("x");
    await expect(page.getByTestId("team-runs-bulk")).toContainText("2 selected");
    await expect(page.getByTestId("team-runs-bulk").getByRole("button", { name: /Stop 2/ })).toBeVisible();
    await shots(page, "bulk", theme, browserName);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("team-runs-bulk")).toHaveCount(0);
    await page.keyboard.press("x");
    await col("done").locator(".runs-card").click({ modifiers: ["ControlOrMeta"] });
    await expect(page.getByTestId("team-runs-bulk")).toContainText("2 selected");
    await page.keyboard.press("Shift+Backspace");
    await expect(page.getByTestId("team-runs-bulk")).toHaveCount(0);
    await expect(col("failed").locator(".runs-card")).toHaveCount(2);

    // Enter öffnet den Lauf
    await page.getByTestId("team-runs-agent").getByRole("button").click();
    await page.getByRole("menuitem", { name: "Researcher" }).click();
    await col("failed").locator(".runs-card").first().focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/#agent-/);

    // Lauf-Seite (12.12.): Tasten sichtbar, Brotkrumen und Esc führen zurück auf Runs; der Reiter steht in der Adresse
    await expect(page.getByTestId("agent-keys")).toContainText("retry");
    await expect(page.getByTestId("agent-keys")).toContainText("back to Runs");
    await expect(page.getByTestId("area-topbar").getByRole("navigation", { name: "Breadcrumb" })).toContainText("Runs");
    await expect(page.getByTestId("team-tab-runs")).toHaveAttribute("aria-current", /.+/);
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/#team-runs$/);
    await expect(col("failed")).toBeVisible();
    await col("failed").locator(".runs-card").first().focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/#agent-/);
    await page.goBack();
    await expect(page).toHaveURL(/#team-runs$/);
    await page.reload();
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await expect(page.getByTestId("team-tab-runs")).toHaveAttribute("aria-current", /.+/);
    // Der Reiter folgt sofort der URL. Erst nach dem Laden der Läufe setzt das Board den Tastaturfokus.
    await expect(board.locator('.runs-card[aria-current="true"]')).toBeFocused();
    await page.keyboard.press("1");
    await expect(page).toHaveURL(/#team$/);

    // nichts läuft waagrecht über
    await page.keyboard.press("7");
    await expect(board).toBeVisible();
    for (const size of [{ width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
      await page.setViewportSize(size);
      await page.waitForTimeout(150);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    }
  });
}
