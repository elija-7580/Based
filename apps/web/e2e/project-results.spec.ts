// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test } from "@playwright/test";

type Project = { id: string; data: { lead: { agentID: string } } };
type Run = { id: string; data: { status: string; result?: string } };
type Hooks = {
  __based: { client: { agents<T>(action: unknown): Promise<T> } };
  __basedTasks: { useRunScript(script: unknown[]): void; runtime: { agents: { approve(id: string, call: string, ok: boolean): Promise<boolean> } } };
};
const question = "Which venue would you choose for the workshop? Check the capacity and explain your recommendation.";
const result = "I recommend the studio. Its 32 seats leave four places for guests. The smaller room only seats 24.";

test("@smoke Project chat keeps the lead’s decision and result on the original request", async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.addInitScript(() => localStorage.setItem("based.appearance", JSON.stringify({ theme: "light" })));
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
  const current = () => act<Run & { data: { approval?: { callID: string } } }>({ op: "run", id: run.id });
  const status = async () => (await current()).data.status;
  const entry = thread.locator("article.thread-entry");
  const evidence = async (label: string) => {
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const data = await entry.screenshot({ type: "jpeg", quality: 87, animations: "disabled" });
    // Draft review only. The new browser profile contains just these synthetic test records.
    for (const part of data.toString("base64").match(/.{1,3000}/g) ?? []) console.log("PROJECT_SAMPLE_" + label + " " + part);
  };
  await expect.poll(status, { timeout: 20_000 }).toBe("needsYou");
  await expect(entry).toHaveCount(1);
  await expect(thread).not.toContainText("Other venue");
  await expect(entry).toContainText("Which venue");
  await evidence("waiting");
  const callID = (await current()).data.approval!.callID;
  await page.evaluate(({ id, call }) => (globalThis as unknown as Hooks).__basedTasks.runtime.agents.approve(id, call, true), { id: run.id, call: callID });
  await expect.poll(status, { timeout: 20_000 }).toBe("done");
  await expect(entry).not.toHaveAttribute("data-needs", "true");
  await expect(entry).toHaveCount(1);
  await evidence("done");
  expect((await current()).data.result).toContain(result);
  await page.goto("/#chat-project/" + b.id);
  await expect(thread).toContainText("Other venue");
  await expect(thread).not.toContainText("Which venue");
});
