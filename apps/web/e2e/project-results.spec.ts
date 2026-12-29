// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test } from "@playwright/test";

type Project = { id: string; data: { lead: { agentID: string } } };
type Run = { id: string; data: { status: string; result?: string } };
type Hooks = {
  __based: { client: { agents<T>(action: unknown): Promise<T> } };
  __basedTasks: { useRunScript(script: unknown[]): void };
};
const question = "Which venue would you choose for the workshop? Check the capacity and explain your recommendation.";
const result = "I recommend the studio. Its 32 seats leave four places for guests. The smaller room only seats 24.";

for (const theme of ["light", "dark"] as const) test(`@smoke The project lead’s question, decision and result stay in one entry · ${theme}`, async ({ page, browserName }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.addInitScript(t => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
  await page.goto("/#team");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.waitForFunction(() => "__basedTasks" in globalThis);
  const act = <T,>(action: unknown) => page.evaluate(a => (globalThis as unknown as Hooks).__based.client.agents<T>(a), action);
  await act({ op: "saveMain", patch: { mode: "askEdits" } });
  const a = await act<Project>({ op: "createProject", name: "Workshop", createLead: true });
  const b = await act<Project>({ op: "createProject", name: "Workshop", createLead: true });
  await act({ op: "createRun", data: { projectID: b.id, agentID: b.data.lead.agentID, kind: "subagent", status: "done", title: "Other venue", result: "Other venue" } });
  await page.goto("/#chat-project/" + a.id);
  const thread = page.getByTestId("project-thread");
  await expect(thread).toBeVisible();
  await page.evaluate(text => (globalThis as unknown as Hooks).__basedTasks.useRunScript([
    { tool: "create_page", input: { title: "Workshop venues" } }, { text },
  ]), result);
  const run = await act<Run>({ op: "messageProject", id: a.id, expected: a.data.lead, text: question });
  const status = async () => (await act<Run>({ op: "run", id: run.id })).data.status;
  const entry = thread.locator("article.thread-entry");
  const evidence = async (label: string) => {
    for (const [width, height] of [[900, 600], [1728, 1000], [1280, 820]] as const) {
      await page.setViewportSize({ width, height });
      await expect.poll(() => thread.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      if (width === 1280 || (label === "done" && theme === "dark")) {
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        const data = await entry.screenshot({ type: "jpeg", quality: 87, animations: "disabled" });
        // Draft review only. The new browser profile contains just these synthetic test records.
        for (const part of data.toString("base64").match(/.{1,3000}/g) ?? []) console.log("PROJECT_SAMPLE_" + label + "_" + theme + "_" + width + " " + part);
      }
      if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium")
        await page.screenshot({ path: `test-results/screens/project-results-${theme}-${width}-${label}.png`, animations: "disabled" });
    }
  };
  await expect.poll(status, { timeout: 20_000 }).toBe("needsYou");
  await expect(entry).toHaveCount(1);
  await expect(thread).not.toContainText("Other venue");
  await expect(entry).toHaveAttribute("data-object", "run:" + run.id);
  await expect(entry.locator(".thread-input")).toContainText(question);
  const review = entry.getByTestId("run-approval");
  await expect(review).toHaveCount(1);
  await evidence("waiting");
  await review.getByRole("button", { name: /^Allow( A| once)?$/ }).click();
  await expect.poll(status, { timeout: 20_000 }).toBe("done");
  await expect(review).toHaveCount(0);
  await expect(entry).toHaveAttribute("data-object", "run:" + run.id);
  await expect(entry.locator(".thread-result")).toContainText(result);
  await expect(entry).toHaveCount(1);
  await evidence("done");
  expect(await act<unknown[]>({ op: "tasks" })).toHaveLength(0);
  await page.goto("/#chat-project/" + b.id);
  await expect(thread).toContainText("Other venue");
  await expect(thread).not.toContainText("Which venue");
  await page.goto("/#chat-project/" + a.id);
  await expect(entry.locator(".thread-result")).toContainText(result);
  await expect(review).toHaveCount(0);
});
