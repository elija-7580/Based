// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test } from "@playwright/test";

type Project = { id: string; data: { lead: { agentID: string } } };
type Run = { id: string; data: { projectID?: string; parentID?: string; via?: string; paused?: boolean } };
type Hooks = {
  __based: { client: { agents<T>(action: unknown): Promise<T> } };
  __basedTasks: { useRunScript(script: unknown[]): void };
};

for (const theme of ["light", "dark"] as const) test(`Two project findings and an exact follow-up · ${theme}`, async ({ page, browserName }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.addInitScript(t => {
    localStorage.setItem("based.ai", "true");
    localStorage.setItem("based.appearance", JSON.stringify({ theme: t }));
  }, theme);
  await page.goto("/#chat/main");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.waitForFunction(() => "__basedTasks" in globalThis);
  const act = <T,>(action: unknown) => page.evaluate(a => (globalThis as unknown as Hooks).__based.client.agents<T>(a), action);
  const create = () => act<Project>({ op: "createProject", name: "Workshop", createLead: true });
  const a = await create(), b = await create();
  const members: string[] = [];
  for (const name of ["Analyst", "Editor"]) members.push((await act<Run>({ op: "createAgent", input: { name } })).id);
  const { id: squadID } = await act<Run>({ op: "createSquad", input: { name: "Studio", leaderID: a.data.lead.agentID, memberIDs: members } });
  const lead = { ...a.data.lead, squadID };
  await act({ op: "updateProject", id: a.id, patch: { lead } });
  const createRun = (data: object) => act<Run>({ op: "createRun", data: { kind: "subagent", ...data } });
  await createRun({ ...b.data.lead, projectID: b.id, status: "done", title: "Other workshop", result: "Other workshop" });
  const title = "Coordinate the workshop";
  const run = await createRun({ ...lead, projectID: a.id, title, conversation: "main", status: "queued", paused: true });
  const part = { projectID: a.id, parentID: run.id, squadID, squadPart: true };
  const late = await createRun({ ...part, title: "Count seats", agentID: members[0], status: "queued", paused: true });
  await createRun({ ...part, title: "Prepare notice", agentID: members[1], status: "done", result: "Receipt 42" });
  const finish = (id: string, result: string) => act({ op: "updateRun", id, patch: { paused: false, status: "done", result } });
  await finish(run.id, "Assigned both checks");
  const task = page.getByRole("region", { name: "Background task: " + title });
  const entry = task.locator("article.thread-entry");
  await expect(entry).toHaveAttribute("data-object", "run:" + run.id);
  await expect(entry).toContainText("Analyst");
  await expect(entry).toContainText("Editor");
  await expect(task.getByRole("button", { name: "Ask about result" })).toHaveCount(0);
  await expect(entry.getByRole("button", { name: "Resume" })).toBeVisible();
  const check = async (label: string) => {
    for (const [width, height] of [[375, 750], [900, 600], [1728, 1000], [1280, 820]] as const) {
      await page.setViewportSize({ width, height });
      await expect.poll(() => entry.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium")
        await page.screenshot({ path: `test-results/screens/project-team-${label}-${theme}-${width}.png`, animations: "disabled" });
    }
  };
  const stop = entry.getByRole("button", { name: "Stop", exact: true });
  await expect(stop).toBeVisible();
  await expect(stop.locator("..")).toHaveCSS("opacity", "1");
  await check("waiting");
  await finish(late.id, "capacity.csv · checked 4 rows · 37 seats");
  await expect(entry).toHaveAttribute("data-status", "done");
  await expect(entry.locator(".thread-result")).toHaveCount(1);
  await expect(entry.locator(".thread-result")).toContainText("37 seats");
  await expect(entry.locator(".thread-result")).toContainText("Receipt 42");
  await expect(stop).toHaveCount(0);
  await check("done");
  await task.getByRole("button", { name: "Ask about result" }).click();
  await expect(page.getByTestId("project-delivery")).toContainText("Reply to");
  const thread = page.getByTestId("project-thread");
  await expect(thread).not.toContainText("Other workshop");
  await page.evaluate(() => (globalThis as unknown as Hooks).__basedTasks.useRunScript([{ text: "The two findings agree." }]));
  const field = page.locator(".project-chat textarea.composer-input");
  await field.fill("What did both find?");
  await field.press("Enter");
  await expect(thread).toContainText("The two findings agree.", { timeout: 20_000 });
  const state = await act<{ runs: Run[]; tasks: unknown[] }>({ op: "snapshot" });
  expect(state.runs.filter(r => r.data.projectID === a.id)).toHaveLength(4);
  expect(state.runs.filter(r => r.data.projectID === b.id)).toHaveLength(1);
  expect(state.runs.find(r => r.data.via === "project-reply")?.data).toMatchObject({ projectID: a.id, parentID: run.id });
  expect(state.tasks).toHaveLength(0);
});
