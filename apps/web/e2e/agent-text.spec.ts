// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Texte von Agenten stehen überall formatiert da (Elija 25.12.2026: „hier sind agent dinge auch nicht richtig
// formatiert“): auf der Seite eines Laufs (ohne das Ergebnis im Verlauf zu wiederholen), im vollen Protokoll und in der
// Vorschau unter Agents. Fotos (BASED_SCREENSHOTS=1): docs/design/screens/web-agent-text-<ort>-<theme>-<breite>.png.
import { expect, test, type Page } from "@playwright/test";

const RESULT = "I have not booked anything yet, because two dates are possible.\n\n**What I checked:**\n\n- **Calendar:** both Fridays are free.\n- **Venues:** *Old Mill* has room for 60.\n\n**To book it, I need:**\n\n1. **The date:** the 9th or the 16th.\n2. **The budget:** a rough number is enough.\n\n**Affected pages:** none.";
const REASON = "The booking page did not answer.\n\n- **Tried:** three times\n- **Next:** open `booking.example` yourself";
const RAW = /\*\*|##|`/;

async function shots(page: Page, name: string, theme: string, browserName: string) {
  if (process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium") return;
  for (const size of [{ width: 900, height: 600 }, { width: 1728, height: 1000 }, { width: 1280, height: 820 }]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `../../docs/design/screens/web-agent-text-${name}-${theme}-${size.width}.png` });
  }
}

for (const theme of ["light", "dark"] as const) test(`Texte von Agenten sind formatiert: Lauf, Protokoll, Vorschau · ${theme}`, async ({ page, browserName }) => {
  await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#team");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.waitForFunction(() => "__basedTasks" in globalThis);
  const ids = await page.evaluate(async ({ result, reason }) => {
    type Client = { agents<T = { id: string }>(a: unknown): Promise<T> };
    const c = (globalThis as unknown as { __basedTasks: { runtime: { client: Client } } }).__basedTasks.runtime.client;
    const mk = async (status: string, title: string, text: string) => (await c.agents({ op: "createRun", data: { kind: "subagent", agentID: "00000000-0000-4000-8000-0000000a6e17", status, title, instructions: `**${title}** for the spring workshop`, result: text } })).id;
    await c.agents({ op: "ensureRuns" });
    const done = await mk("done", "Book a venue", result), failed = await mk("failed", "Reserve the projector", reason);
    return { done, failed, doneRow: await c.agents<string>({ op: "rowOfRun", id: done }), failedRow: await c.agents<string>({ op: "rowOfRun", id: failed }) };
  }, { result: RESULT, reason: REASON });

  // Vorschau unter Agents: Aufzählungen und Fettes statt Sternchen
  const rows = page.locator(".agents-groups");
  await rows.getByText("Book a venue").first().click();
  const result = page.getByTestId("agents-result");
  await expect(result.locator("strong", { hasText: "Calendar:" })).toBeVisible();
  await expect(result.getByRole("listitem")).toHaveCount(4);
  await expect(page.locator(".agents-preview")).not.toContainText(RAW); // auch der Auftrag
  await shots(page, "preview", theme, browserName);

  // Seite des Laufs: das Ergebnis genau einmal, formatiert; der Verlauf sagt nur, wann und wie lange
  await page.goto(`/#page-${ids.doneRow}`);
  const run = page.getByTestId("run-row");
  await expect(run.getByTestId("run-row-steps").getByRole("listitem")).toHaveCount(2);
  await expect(run.getByTestId("run-row-steps").getByRole("listitem").last()).toContainText(/Done after \d+s$/);
  const body = page.locator("article.page");
  await expect(body.getByText("both Fridays are free.")).toHaveCount(1);
  await expect(body).not.toContainText(RAW);
  await run.scrollIntoViewIfNeeded();
  await shots(page, "run", theme, browserName);

  // Gescheitert: der Grund einmal und formatiert
  await page.goto(`/#page-${ids.failedRow}`);
  const why = page.getByTestId("run-row-reason");
  await expect(why.locator("strong", { hasText: "Tried:" })).toBeVisible();
  await expect(run.getByText("The booking page did not answer.")).toHaveCount(1);
  await expect(run).not.toContainText(RAW);
  await shots(page, "failed", theme, browserName);

  // Volles Protokoll
  await page.goto(`/#agentlog-${ids.failed}`);
  const detail = page.getByTestId("agent-detail");
  await expect(detail.getByTestId("agent-result").locator("strong", { hasText: "Tried:" })).toBeVisible();
  await expect(detail.getByTestId("agent-live")).toContainText("Failed after");
  await expect(detail).not.toContainText(RAW);
  await shots(page, "log", theme, browserName);
});
