// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

// Agents → Plans: unabhängige Prüfung (ADR 0020, #793, #918, #919). Vor dem Start stehen Kriterien, Autoren und Prüfer da;
// ein Ergebnis ohne Urteil gibt nichts frei, Nacharbeit wiederholt nur den betroffenen Schritt und seine Prüfung.
// Ohne Netz: Läufe mit Scripted-Engine. Fotos (BASED_SCREENSHOTS=1): test-results/screens/web-plan-review-<zustand>-<theme>-<breite>.png.

const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }];

const script = (page: Page, text: string) =>
  page.evaluate((t) => (globalThis as unknown as { __basedTasks: { useAgentScript: (s: unknown[]) => void } }).__basedTasks.useAgentScript([{ text: t }]), text);
const agents = <T,>(page: Page, action: Record<string, unknown>) =>
  page.evaluate((a) => (globalThis as unknown as { __based: { client: { agents: (x: unknown) => Promise<unknown> } } }).__based.client.agents(a), action) as Promise<T>;

/** Antwort des Prüfers: Kriterium 1 gehört zu den Zahlen, 2 zum Bericht, 3 zum gemeinsamen Ergebnis. */
function verdicts(report: "met" | "rework"): string {
  const reason = report === "met" ? "All three regions are there." : "The northern region is missing.";
  return JSON.stringify({ criteria: [
    { id: "c1", verdict: "met", reason: "The counter log is named.", evidence: ["s1"], basis: "text" },
    { id: "c2", verdict: report, reason, evidence: ["s2"], basis: "text" },
    { id: "c3", verdict: "met", reason: "The totals match.", evidence: ["s1", "s2"], basis: "text" },
  ] });
}

/** Nichts läuft waagrecht über die Seite; dazu die Bilder, wenn sie verlangt sind. */
async function fits(page: Page, name: string, theme: string, browserName: string) {
  const photo = process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium";
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await page.waitForTimeout(photo ? 300 : 150);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    if (photo) await page.screenshot({ path: `test-results/screens/web-plan-review-${name}-${theme}-${size.width}.png` });
  }
  await page.setViewportSize(SIZES[0]!);
}

for (const theme of ["light", "dark"] as const) {
  test(`Plans: unabhängige Prüfung sperrt, verlangt Nacharbeit und gibt frei (${theme})`, async ({ page, browserName }) => {
    test.setTimeout(120_000);
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize(SIZES[0]!);
    await page.goto("/#team");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await page.waitForFunction(() => "__basedTasks" in globalThis && "__based" in globalThis);
    await page.locator("body").press("7");
    await expect(page.getByTestId("team-plans-empty")).toBeVisible();

    const [researcher, writer, reviewer] = [
      await agents<{ id: string }>(page, { op: "createAgent", input: { name: "Researcher" } }),
      await agents<{ id: string }>(page, { op: "createAgent", input: { name: "Writer" } }),
      await agents<{ id: string }>(page, { op: "createAgent", input: { name: "Reviewer" } }),
    ];
    await agents(page, { op: "createPlan", input: { name: "Report", goal: "A report on three regions", nodes: [
      { id: "data", title: "Collect figures", agentID: researcher.id, acceptance: ["Every figure names its source"] },
      { id: "text", title: "Write the report", agentID: writer.id, acceptance: ["The report covers all three regions"] },
      { id: "check", title: "Final review", agentID: reviewer.id, review: true, dependsOn: ["data", "text"], acceptance: ["Figures and report agree"] },
      { id: "publish", title: "Prepare the handout", agentID: writer.id, dependsOn: ["check"] },
    ] } });

    // Entwurf: was geprüft wird, von wem und wessen Arbeit
    const review = page.getByTestId("plan-review");
    await expect(review).toContainText("Reviewer checks the work of Researcher and Writer.");
    for (const name of [/Every figure names its source/, /The report covers all three regions/, /Figures and report agree/])
      await expect(review.getByRole("button", { name })).toContainText("Unchecked");
    await fits(page, "draft", theme, browserName);

    // Das Formular nimmt keine Prüfung an, die nichts prüft
    await page.getByRole("button", { name: /^Edit steps/ }).click();
    const form = page.getByTestId("team-plan-steps-form");
    const check = form.getByTestId("team-plan-step").nth(2);
    await expect(check.getByRole("checkbox", { name: "Independent review" })).toBeChecked();
    await expect(check.getByLabel("Acceptance criteria")).toHaveValue("Figures and report agree");
    for (const name of ["Collect figures", "Write the report"]) await check.getByRole("checkbox", { name }).uncheck();
    await form.getByRole("button", { name: /^Save steps/ }).click();
    await expect(form.getByRole("alert")).toHaveText("The review “Final review” has no steps to check.");
    await fits(page, "edit", theme, browserName);
    for (const name of ["Collect figures", "Write the report"]) await check.getByRole("checkbox", { name }).check();
    await form.getByRole("button", { name: /^Save steps/ }).click();
    await expect(form).toHaveCount(0);

    // Der Prüfer antwortet wie die geprüften Schritte mit freiem Text: kein Urteil, kein Folgeschritt
    await script(page, "North 12, south 9, east 7. Source: counter log of March 3.");
    await page.getByRole("button", { name: /^Start( |$)/ }).click();
    const notice = page.getByTestId("plan-review-notice");
    await expect(notice).toContainText("The reviewer didn't answer in the required form, so there is no verdict.", { timeout: 30_000 });
    await expect(page.getByTestId("team-plan-status")).toContainText("3 of 4 done");

    // Neue Prüfung mit einem offenen Kriterium: Grund am Kriterium, Nacharbeit nur für den Bericht
    await script(page, verdicts("rework"));
    await notice.getByRole("button", { name: "Review again" }).click();
    await expect(notice).toContainText("2 of 3 criteria met, 1 needs rework.", { timeout: 30_000 });
    await expect(notice).toContainText("This runs “Write the report” and “Final review” again.");
    const report = review.getByRole("button", { name: /The report covers all three regions/ });
    await expect(report).toContainText("Needs rework");
    await fits(page, "rework", theme, browserName);
    await report.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("The northern region is missing.");
    await dialog.getByRole("button", { name: "Close" }).last().click();
    await expect(dialog).toHaveCount(0);

    // Nacharbeit, erneute Prüfung, Freigabe
    await script(page, verdicts("met"));
    await notice.getByRole("button", { name: "Request rework" }).click();
    await expect(page.getByTestId("team-plan-status")).toContainText("4 of 4 done", { timeout: 30_000 });
    await expect(review).toContainText("All criteria met");
    await expect(notice).toHaveCount(0);
    await fits(page, "released", theme, browserName);
  });
}
