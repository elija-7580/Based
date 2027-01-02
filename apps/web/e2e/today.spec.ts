// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
import { installMailFake } from "./mail-fake.js";
import { classicHome } from "./classic-home.js";

// This spec is about the classic Home; Daily Home has its own (daily-home.spec.ts).
test.beforeEach(({ context }) => classicHome(context));

async function start(page: Page) {
  await page.setViewportSize({ width: 900, height: 600 });
  await page.goto("/#home");
  // Ist die Mail schon gelesen, steht statt „Nothing open“ ihre Zeile da.
  await expect(page.getByTestId("home-empty").or(page.getByTestId("home-list")).first()).toBeVisible();
  await expect(page.getByTestId("home").getByRole("heading", { level: 2, name: "Work list" })).toHaveCount(1);
  await page.evaluate(() => (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<string> } } }).__based.client.command({ op: "seedDueTasks" }));
  await page.getByRole("navigation", { name: "Workspace" }).getByRole("button", { name: "Home" }).click();
  const list = page.getByTestId("home-list");
  await expect(list.getByText("Pay rent", { exact: true })).toBeVisible();
  await list.focus();
  return list;
}

test("Eine Idee ohne Maus oder verlorene Zeichen speichern und aus Home öffnen", async ({ page }) => {
  const list = await start(page);
  const key = (k: string) => page.keyboard.press(k);
  await key("q");
  const title = "Quick ideas here";
  await page.keyboard.type(title);
  await expect(page.getByLabel("Note or link")).toHaveValue(title);
  await key("ControlOrMeta+Enter");
  const idea = page.getByTestId("home").getByTestId("home-row").filter({ hasText: title });
  await expect(idea).toContainText("Idea · Waiting");
  await expect(idea).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId("home-preview")).toHaveCount(0);
  await list.focus();
  await key("Home");
  await expect(idea).toHaveAttribute("aria-selected", "true");
  await key("Enter");
  await expect(page.getByLabel("Page title")).toHaveValue(title);
});

test("Mail in der Arbeitsliste und ein vollständiger fälliger Eintrag bei 900", async ({ page }) => {
  await page.addInitScript(installMailFake, { accounts: 1 as const, replyReview: true });
  const list = await start(page);
  const review = page.getByTestId("home").getByTestId("home-review-replies");
  await expect(page.getByTestId("home-summary")).toHaveText("1 to review · 1 overdue · 5 in your list");
  await expect(review).toBeInViewport({ ratio: 1 });
  await expect(list.locator('[data-kind="due"]').first()).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.keyboard.press("End");
  const selected = list.locator('[aria-selected="true"]');
  // WebKit rundet im IntersectionObserver den rechten Rand der Liste auf 790,
  // obwohl Liste und Zeile beide bei 790.09375 enden. Vergleiche alle vier
  // Kanten im selben Layoutdurchlauf ohne Rundung oder Toleranz.
  const expectWholeRow = async () => {
    await expect(selected).toBeVisible();
    await expect.poll(() => selected.evaluate(el => {
      const row = el.getBoundingClientRect();
      const bounds = el.closest('[data-testid="home-list"]')!.getBoundingClientRect();
      return Math.min(
        row.left - Math.max(0, bounds.left), Math.min(innerWidth, bounds.right) - row.right,
        row.top - Math.max(0, bounds.top), Math.min(innerHeight, bounds.bottom) - row.bottom,
      );
    }), { message: "The selected row fits inside the work list and viewport" }).toBeGreaterThanOrEqual(0);
  };
  await expectWholeRow();
  await page.setViewportSize({ width: 900, height: 600 });
  await expectWholeRow();
  await expect(page.getByRole("button", { name: /New idea/ })).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Home");
  await expect(review).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("mail-reply-review")).toContainText("When are you free?");
  await page.keyboard.press("Escape");
  await expect(review).toBeVisible();
  await review.click();
  await expect(page.getByTestId("mail-reply-review")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("mail-reply-review")).toHaveCount(0);
  await page.keyboard.press("End");
  await expect(selected).toContainText("Plan the offsite");
  await page.keyboard.press("Escape");
  await expect(list.locator("[data-cursor]")).toBeInViewport({ ratio: 1 });
  const firstVisible = await list.locator("[data-cursor]").getAttribute("data-key");
  await page.keyboard.press("j");
  await expect(selected).toHaveAttribute("data-key", firstVisible!);
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Page title")).toHaveValue("Plan the offsite");
});

test("Zurückstellen überlebt Bereichswechsel und lässt Fälligkeit unverändert", async ({ page }) => {
  // ohne Kalender steht rechts der Überblick „fällig je Tag“
  await page.addInitScript(() => localStorage.setItem("based.layout.v1", JSON.stringify({ calendar: false })));
  const list = await start(page);
  const key = (k: string) => page.keyboard.press(k);
  await key("Home");
  const due = list.getByText("File the tax return", { exact: true });
  await expect(page.getByTestId("home-keys")).toContainText("snooze");
  await key("h");
  await expect(due).toHaveCount(0);
  await expect(page.getByTestId("home-toast")).toContainText("Snoozed");
  await expect(page.getByTestId("home-keys")).toBeHidden();
  await expect(page.getByTestId("home-toast")).toBeInViewport({ ratio: 1 });
  await key("z");
  await expect(due).toBeInViewport();
  await page.getByTestId("home-preview").getByRole("button", { name: /Snooze/ }).click();
  await expect(due).toHaveCount(0);
  await page.goto("/#library");
  await expect(list).toHaveCount(0);
  await page.goto("/#home");
  await expect(list.getByText("Pay rent", { exact: true })).toBeVisible();
  await expect(due).toHaveCount(0);
  await expect(page.getByTestId("brief-summary")).toContainText("1 overdue");
});

test("Modellhinweis auf Home folgt Anmeldung, offline und erneuter Verbindung", async ({ page, context }) => {
  let ready = false;
  await context.route("https://home.example/**", async route => {
    const path = new URL(route.request().url()).pathname;
    const json = path.endsWith("/providers") ? {
      providers: [{ id: "chatgpt", ready, summary: "Test" }],
      model: ready ? { ready, ref: "chatgpt/auto", source: "plan" } : { ready },
    } : path.endsWith("/pull") ? { records: [], deletions: [], next: 0, more: false }
      : path.endsWith("/push") ? { newer: [], deleted: [], seq: 0 } : path.endsWith("/accounts") ? { accounts: [] } : { seq: 0, oldestSeq: 0 };
    await route.fulfill({ json, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" } });
  });
  await page.goto("/#prefs-sync");
  await page.getByLabel("Server URL").fill("https://home.example");
  await page.getByLabel("Token", { exact: true }).fill("token-for-test");
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("sync-settings-status")).toContainText(/synced/i);
  await page.goto("/#home");
  const planner = page.locator(".home-dock");
  await expect(planner).toContainText("codex login");
  await expect(page.getByTestId("home-empty").getByRole("button", { name: "Connect apps" })).toBeVisible();
  await page.setViewportSize({ width: 900, height: 600 });
  await expect(page.getByTestId("home-empty").getByRole("button", { name: "Connect apps" })).toBeInViewport({ ratio: 1 });
  await expect(planner.getByText("Set up a model")).toHaveCount(0);
  ready = true;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(planner).not.toContainText("codex login");
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  await expect(planner).toContainText("Can't reach the server");
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(planner).not.toContainText("Can't reach the server");
});

test("Grund in der Zeile, erneuter Versuch aus der Auswahl mit R", async ({ page }) => {
  const list = await start(page);
  const script = (step: { fail: string } | { hold: true }) => page.evaluate(step => {
    const runtime = (globalThis as unknown as { __basedTasks: { useRules(n: number): void; useAgentScript(a: unknown[]): void } }).__basedTasks;
    runtime.useRules(0);
    runtime.useAgentScript([step]);
  }, step);
  await script({ fail: "The source file is missing" });
  const input = page.getByLabel("Tell Based", { exact: true });
  await input.fill("Research competitors for Publit");
  await input.press("Enter");
  const failed = list.locator('[data-failed]').filter({ hasText: "competitors" });
  await expect(failed).toContainText("The source file is missing");
  await script({ hold: true });
  await list.focus();
  await page.keyboard.press("End");
  await expect(failed).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("home-keys")).toContainText("retry");
  await page.setViewportSize({ width: 1280, height: 820 });
  const label = page.locator(".home-preview-kind");
  await expect(label).toHaveText("Failed");
  await expect.poll(async () => (await page.getByTestId("home-preview-close").boundingBox())!.y <=
    (await label.boundingBox())!.y).toBe(true);
  await page.keyboard.press("r");
  // Laufendes steht links, nicht ein zweites Mal in der Agenda: die eigene Anfrage als Abschnitt „Your request“
  // über den Projekten (seit 24.12.2026, e2e/home-start.spec.ts), nicht mehr als Schritt im Projektbaum.
  await expect(page.getByTestId("home-request-section").getByRole("button", { name: /^Working: Research competitors/ })).toBeVisible();
});

// Elija, 24.12.2026: „Ich kann auch zum Beispiel nicht lange auf E gedrückt lassen, dass alle irgendwie durchgehen.“
// Davor galt das Gegenteil (ein gehaltenes E erledigte nur die gewählte Zeile). Jetzt geht es der Reihe nach durch,
// und die Folge hat ein gemeinsames Undo.
test("Gedrücktes E erledigt der Reihe nach, ein Undo holt die Folge zurück", async ({ page }) => {
  const list = await start(page);
  const before = await list.getByTestId("home-row").count();
  await page.keyboard.press("Home");
  await page.keyboard.down("e");
  await expect(list.getByTestId("home-row")).toHaveCount(before - 1);
  await expect(list.locator('[aria-selected="true"]')).toContainText("Pay rent");
  await page.keyboard.down("e");
  await page.keyboard.up("e");
  await expect(list.getByTestId("home-row")).toHaveCount(before - 2);
  await expect(list.locator('[aria-selected="true"]')).not.toContainText("Pay rent");
  await page.keyboard.press("z");
  await expect(list.getByTestId("home-row")).toHaveCount(before);
});

test("Mehrmals zurückstellen ohne zugänglichen Sitzungsspeicher", async ({ page }) => {
  const list = await start(page);
  await page.evaluate(() => Object.defineProperty(window, "sessionStorage", {
    get() { throw new DOMException("No storage", "SecurityError"); },
  }));
  await page.keyboard.press("Home");
  await page.keyboard.press("h");
  await expect(list.getByTestId("home-row")).toHaveCount(3);
  await page.keyboard.press("h");
  await expect(list.getByTestId("home-row")).toHaveCount(2);
  await page.keyboard.press("z");
  await expect(list.getByTestId("home-row")).toHaveCount(3);
  await expect(list).not.toContainText("File the tax return");
});
