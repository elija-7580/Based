// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Locator, type Page } from "@playwright/test";

// Abnahme Runde 2 (22. 12. 2026): Das Morning Briefing fragte jeden Morgen, ob es seine Seite anlegen darf. Eine
// Routine hat jetzt eine Zielseite („Result page“); dort hängt jeder Lauf ohne Rückfrage an, mit „Ask before edits“.
// Fotos (BASED_SHOTS=<ordner>): r2-routine-result-<zustand>-<theme>-<breite>.png.

const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }];
const hook = (page: Page, fn: string, ...args: unknown[]) =>
  page.evaluate(([f, a]) => ((globalThis as unknown as { __basedTasks: Record<string, (...x: unknown[]) => unknown> }).__basedTasks[f as string]!)(...(a as unknown[])), [fn, args] as const);
type Client = { agents(a: unknown): Promise<unknown> };
const agents = <T>(page: Page, a: unknown) => page.evaluate((x) => (globalThis as unknown as { __based: { client: Client } }).__based.client.agents(x), a) as Promise<T>;

/** Aktionen einer Zeile blenden beim Überfahren ein (BasedListRow). */
const press = async (b: Locator) => { await b.hover({ force: true }); await b.click(); };

async function shots(page: Page, name: string, theme: string) {
  const dir = process.env.BASED_SHOTS;
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await page.waitForTimeout(200);
    // Der Dialog bleibt im Fenster, nichts läuft waagrecht über.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    const box = await page.getByTestId("team-routine-form").boundingBox();
    if (box) { expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(size.width + 1); }
    if (dir) await page.screenshot({ path: `${dir}/r2-routine-result-${name}-${theme}-${size.width}.png` });
  }
  await page.setViewportSize(SIZES[0]!);
}

for (const theme of ["light", "dark"] as const) {
  test(`Routine mit Zielseite: „New page“ gewählt, der Lauf hängt ohne Rückfrage an (${theme})`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize(SIZES[0]!);
    await page.goto("/#team");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await page.waitForFunction(() => "__basedTasks" in globalThis);
    await page.getByTestId("team-tab-routines").click();
    await agents(page, { op: "saveMain", patch: { mode: "askEdits" } });
    const dialog = page.getByTestId("team-routine-form");

    await press(page.getByTestId("team-routine-presets").getByRole("button", { name: "Add Morning briefing" }));
    const picker = dialog.getByTestId("routine-result-page");
    await picker.scrollIntoViewIfNeeded();
    // Seit 28.12.2026 geht das Briefing ins Gespräch mit dem Hauptagenten; eine Seite steht weiter zur Wahl.
    await expect(picker).toContainText("Main agent chat");
    await picker.getByRole("button").click();
    await page.getByRole("menuitem", { name: /^New page/ }).click();
    await expect(picker).toContainText("New page");
    await expect(dialog.getByTestId("routine-result-hint")).toContainText("without asking");
    await expect(dialog.getByRole("textbox", { name: /^What to do/ })).not.toContainText("Create one page");
    await shots(page, "dialog", theme);

    // Eine vorhandene Seite wählen geht auch, und zurück auf „New page“.
    await picker.getByRole("button").click();
    await page.getByRole("menuitem", { name: /Choose a page/ }).click();
    await expect(dialog.getByTestId("routine-result-pages")).toBeVisible();
    await shots(page, "choose", theme);
    await picker.getByRole("button").click();
    await page.getByRole("menuitem", { name: /^New page/ }).click();
    await dialog.getByRole("button", { name: "Create routine" }).click();
    await expect(dialog).toHaveCount(0);

    const schedules = await agents<{ id: string; name: string; data: { targetPageID?: string } }[]>(page, { op: "schedules" });
    const routine = schedules.find((s) => s.name === "Morning briefing")!;
    const target = routine.data.targetPageID!;
    expect(target).toBeTruthy();

    // Der Lauf hängt an die Zielseite an, ohne dass eine Freigabe erscheint.
    await hook(page, "useRunScript", [{ tool: "append_markdown", input: { id: target, markdown: "## Today\nTwo meetings, one overdue task." } }, { text: "Briefing written." }], 20);
    const row = page.getByRole("list", { name: "Your routines" }).getByRole("listitem", { name: "Morning briefing" });
    await press(row.getByRole("button", { name: "Run Morning briefing now" }));
    await hook(page, "flushRoutines", 0);
    await expect.poll(async () => {
      const runs = await agents<{ data: { scheduleID?: string; status: string } }[]>(page, { op: "runs" });
      return runs.find((r) => r.data.scheduleID === routine.id)?.data.status;
    }, { timeout: 20_000 }).toBe("done");
    await page.goto(`/#page-${target}`);
    await expect(page.getByText("Two meetings, one overdue task.")).toBeVisible();

    // Im Dialog steht die Seite beim Namen.
    await page.goto("/#team");
    await page.getByTestId("team-tab-routines").click();
    await press(page.getByRole("list", { name: "Your routines" }).getByRole("listitem", { name: "Morning briefing" }).getByRole("button", { name: "Edit Morning briefing" }));
    await expect(dialog.getByTestId("routine-result-page")).toContainText("Morning briefing");
  });
}
