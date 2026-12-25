// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

// Abnahme Runde 2 (22. 12. 2026): `remember` fragte mit „Ask before edits“ je Merksatz. Jetzt sammelt der Lauf seine
// Merksätze und legt sie am Ende in einer Freigabe vor: „wants to save 2 memories“ mit beiden Sätzen.
// Fotos (BASED_SHOTS=<ordner>): r2-memories-<theme>-<breite>.png.

const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }];
const MAIN = "00000000-0000-4000-8000-0000000a6e17";
const hook = (page: Page, fn: string, ...args: unknown[]) =>
  page.evaluate(([f, a]) => ((globalThis as unknown as { __basedTasks: Record<string, (...x: unknown[]) => unknown> }).__basedTasks[f as string]!)(...(a as unknown[])), [fn, args] as const);
type Client = { agents(a: unknown): Promise<unknown> };
const agents = <T>(page: Page, a: unknown) => page.evaluate((x) => (globalThis as unknown as { __basedTasks: { runtime: { client: Client } } }).__basedTasks.runtime.client.agents(x), a) as Promise<T>;
type Run = { id: string; data: { status: string; result?: string; title: string } };
const runOf = async (page: Page, id: string) => (await agents<Run[]>(page, { op: "runs" })).find((r) => r.id === id)!.data;

/**
 * Ein Satz unter „Memory“. Nicht nur nach dem Text suchen: gleich nach dem Klick steht der Verlauf des Laufs noch da und
 * nennt ihn zweimal, und Playwright wartet bei zwei Treffern nicht, sondern bricht sofort ab (WebKit in der CI, 25.12.2026).
 */
const saved = (page: Page, fact: string) => page.getByTestId("team-memory-row").filter({ hasText: fact });

for (const theme of ["light", "dark"] as const) {
  test(`Merksätze eines Laufs: eine Freigabe am Ende, Allow speichert sie, Deny lässt den Lauf erledigt (${theme})`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize(SIZES[0]!);
    await page.goto("/#team");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await page.waitForFunction(() => "__basedTasks" in globalThis);
    await agents(page, { op: "saveMain", patch: { mode: "askEdits" } });

    const learn = [
      { tool: "remember", input: { fact: "Elija prefers short mails." } },
      { tool: "remember", input: { fact: "Elija works from Vienna." } },
      { text: "Read the three pages." },
    ];
    await hook(page, "useRunScript", learn, 20);
    const first = await agents<{ id: string }>(page, { op: "assign", to: { agentID: MAIN }, task: "Read my notes about mail" });
    await expect.poll(async () => (await runOf(page, first.id)).status, { timeout: 20_000 }).toBe("needsYou");

    // Eine Karte, beide Sätze, kein JSON.
    await page.locator(".agents-groups").getByText("Read my notes about mail").first().click();
    const approval = page.getByTestId("run-approval");
    await expect(approval).toContainText("wants to save 2 memories.");
    const details = page.getByTestId("approval-details");
    await expect(details).toContainText("Elija prefers short mails.");
    await expect(details).toContainText("Elija works from Vienna.");
    await expect(details).not.toContainText("{");
    await expect(page.getByTestId("run-approval")).toHaveCount(1);
    for (const size of SIZES) {
      await page.setViewportSize(size);
      await page.waitForTimeout(200);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      await approval.scrollIntoViewIfNeeded();
      if (process.env.BASED_SHOTS) await page.screenshot({ path: `${process.env.BASED_SHOTS}/r2-memories-${theme}-${size.width}.png` });
    }
    await page.setViewportSize(SIZES[0]!);

    // Allow: der Lauf endet mit seinem eigentlichen Ergebnis, die Sätze stehen unter Memory.
    await hook(page, "useRunScript", [{ tool: "remember", input: { fact: "ignored" } }, { text: "Saved." }], 20);
    await approval.getByRole("button", { name: /^Allow( A)?$/ }).click();
    await expect.poll(async () => (await runOf(page, first.id)).status, { timeout: 20_000 }).toBe("done");
    expect((await runOf(page, first.id)).result).toBe("Read the three pages.");
    await page.getByTestId("team-tab-memory").click();
    await expect(saved(page, "Elija prefers short mails.")).toBeVisible();
    await expect(saved(page, "Elija works from Vienna.")).toBeVisible();

    // Deny: nichts wird gespeichert, der Lauf gilt als erledigt, nicht als gescheitert.
    await hook(page, "useRunScript", [{ tool: "remember", input: { fact: "Elija likes long meetings." } }, { text: "Looked at the calendar." }], 20);
    const second = await agents<{ id: string }>(page, { op: "assign", to: { agentID: MAIN }, task: "Look at my calendar habits" });
    await expect.poll(async () => (await runOf(page, second.id)).status, { timeout: 20_000 }).toBe("needsYou");
    await page.getByTestId("team-tab-agents").click();
    await page.locator(".agents-groups").getByText("Look at my calendar habits").first().click();
    await expect(page.getByTestId("run-approval")).toContainText("wants to save a memory.");
    await page.getByTestId("run-approval").getByRole("button", { name: /^Deny( D)?$/ }).click();
    await expect.poll(async () => (await runOf(page, second.id)).status, { timeout: 20_000 }).toBe("done");
    expect((await runOf(page, second.id)).result).toBe("Looked at the calendar.");
    await page.getByTestId("team-tab-memory").click();
    await expect(saved(page, "Elija prefers short mails.")).toBeVisible();
    await expect(page.getByText("Elija likes long meetings.")).toHaveCount(0);
  });
}
