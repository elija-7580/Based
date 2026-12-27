// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { areaMain } from "./area-more.js";
import { expect, test, type Page } from "@playwright/test";
import { installMailFake } from "./mail-fake.js";

type Run = { data: { taskRowID?: string; agentID?: string; squadID?: string; assignee?: string } };
const agents = <T,>(page: Page, q: unknown) =>
  page.evaluate(query => (globalThis as unknown as { __based: { client: { agents(q: unknown): Promise<unknown> } } }).__based.client.agents(query), q) as Promise<T>;
const runs = async (page: Page) => (await agents<Run[]>(page, { op: "runs" })).filter(r => r.data.taskRowID);

test("automatic routing previews the actual assignee and respects an explicit override for one task", async ({ page }) => {
  await page.goto("/#team");
  const form = page.getByTestId("team-assignment");
  const task = form.getByRole("textbox", { name: /^Task/ });
  const picker = form.getByTestId("team-assign-to");
  await expect(task).toBeVisible();
  const ada = await agents<{ id: string }>(page, { op: "createAgent", input: { name: "Ada", role: "Research" } });
  const squad = await agents<{ id: string }>(page, { op: "createSquad", input: { name: "Editorial", leaderID: ada.id, memberIDs: [] } });
  await task.fill("Research new partners");
  await expect(picker).toContainText("Auto · Ada");
  await task.press("Enter");
  await expect(form.getByTestId("team-assigned")).toContainText("Research new partners");
  expect((await runs(page))[0]?.data).toMatchObject({ agentID: ada.id, assignee: "agent:" + ada.id });
  await areaMain(page, "Assign task").click();
  await task.fill("Prepare an editorial plan");
  await expect(picker).toContainText("Auto · Editorial");
  await picker.getByRole("button").click();
  await page.getByRole("menuitem", { name: /^Main agent/ }).click();
  await task.press("Enter");
  await expect(task).toBeHidden();
  await areaMain(page, "Assign task").click();
  await expect(task).toHaveValue("");
  await expect(picker).toContainText("Auto · Main agent");
  await task.fill("Check editorial schedule");
  await expect(picker).toContainText("Auto · Editorial");
  await task.press("Enter");
  await expect(task).toBeHidden();
  const assigned = await runs(page);
  expect(assigned).toHaveLength(3);
  expect(assigned.filter(r => r.data.squadID === squad.id)).toHaveLength(1);
  expect(assigned.filter(r => r.data.agentID !== ada.id)).toHaveLength(1);
  expect(new Set(assigned.map(r => r.data.taskRowID)).size).toBe(3);
  await expect(form.getByTestId("team-assigned")).toContainText("Failed");
  await expect(form.getByTestId("team-assigned")).toContainText("Retry");
  await page.getByTestId("agents-preview").getByRole("button", { name: /^Open run/ }).click();
  await expect(page.getByRole("button", { name: /^Retry/ }).first()).toBeVisible();
});

test("Quick Find handoff creates a task and opens the linked run", async ({ page }) => {
  await page.goto("/#team");
  await expect(page.getByTestId("team-assignment")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByLabel("Search pages").fill("plan quarterly zeppelin flights");
  await page.getByTestId("qf-command").filter({ hasText: "Hand to the main agent" }).click();
  await expect(page).toHaveURL(/#page-/);
  expect(await runs(page)).toHaveLength(1);
  await expect(page.getByTestId("connected")).toContainText("plan quarterly zeppelin flights");
});

test("automatic routing in Mail stays inline and keeps instructions on a disconnected server", async ({ page }) => {
  await page.addInitScript(installMailFake, { accounts: 2 } as const);
  await page.route(/weeklybrief\.example/, route => route.abort());
  await page.goto("/#mail");
  await page.getByTestId("mail-row").first().click();
  const reader = page.getByTestId("mail-reader");
  await expect(reader).toBeVisible();
  await agents(page, { op: "createAgent", input: { name: "Ada", role: "Research" } });
  await reader.getByRole("button", { name: "Assign to agent…" }).click();
  const form = reader.getByTestId("source-assignment");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const task = form.getByRole("textbox", { name: "Instructions" });
  const text = "Research launch partners\nUse public sources only.";
  await task.fill(text);
  await expect(form.getByTestId("source-recipient")).toContainText("Auto · Ada");
  await task.press("Enter");
  await expect(form.getByRole("alert")).toContainText("Connect to the mail server");
  await expect(task).toHaveValue(text);
  expect(await runs(page)).toHaveLength(0);
  await task.press("Escape");
  await expect(form).toHaveCount(0);
  await expect(reader).toBeVisible();
});

// 24.12.2026: Das Textfeld bekam den Fokus erst im nächsten Bild. In WebKit unter Last lag das über 100 ms später und
// nahm ihn dem Knopf wieder weg: Enter vergab dann die Aufgabe, statt die Modell-Einstellungen zu öffnen.
test("ein spätes Bild nimmt dem Formular den Fokus nicht mehr weg", async ({ page }) => {
  await page.goto("/#team");
  await expect(page.getByTestId("team-no-model")).toBeVisible();
  const form = page.getByTestId("team-assignment");
  await page.evaluate(() => {
    const w = window as unknown as { frames_: FrameRequestCallback[]; real_: typeof requestAnimationFrame };
    w.frames_ = [];
    w.real_ = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (cb) => w.frames_.push(cb);
  });
  const lateFrame = () => page.evaluate(() => {
    const w = window as unknown as { frames_: FrameRequestCallback[]; real_: typeof requestAnimationFrame };
    window.requestAnimationFrame = w.real_;
    for (const cb of w.frames_) cb(performance.now());
  });
  await page.keyboard.press("a");
  const setup = form.getByRole("button", { name: "Set up a model" });
  await setup.focus();
  await lateFrame();
  await expect(setup).toBeFocused();
  await setup.press("Enter");
  await expect(page.getByTestId("assignment-settings").getByTestId("ai-settings")).toBeVisible();
});

test("what is typed in the first frame after “Assign task” stays", async ({ page }) => {
  await page.goto("/#team");
  const form = page.getByTestId("team-assignment");
  const task = form.getByRole("textbox", { name: /^Task/ });
  await task.fill("Research new partners");
  await task.press("Enter");
  await expect(form.getByTestId("team-assigned")).toContainText("Research new partners");
  await expect(task).toBeHidden();
  await areaMain(page, "Assign task").evaluate(async (button: HTMLElement) => {
    button.click();
    const field = document.querySelector<HTMLTextAreaElement>('[data-testid="team-assignment"] textarea')!;
    while (!field.checkVisibility()) await new Promise(requestAnimationFrame);
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "Prepare an editorial plan");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await expect(task).toHaveValue("Prepare an editorial plan");
});
