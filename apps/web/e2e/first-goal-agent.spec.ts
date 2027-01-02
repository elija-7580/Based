// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, type Page } from "@playwright/test";
import { answer, ANSWER_TEXT, command, DAY_PAGE, DAY_TASK, fresh, inTree, openDayTask, ready, runsOf, setScript, storeScript, test, title, type Run, type Step } from "./first-goal-flow.js";

// #1048: die erste Aufgabe an einen Agenten geben. Ein Testadapter ersetzt das Modell. Diese Fälle belegen deshalb nur den
// Ablauf: nichts geht ohne Bestätigung hinaus, ein Auftrag bleibt ein Lauf, und Stand und Ergebnis stehen an der Aufgabe.
// Ob ein echtes Modell die Aufgabe brauchbar löst, belegen sie nicht (docs/quality/first-task.md).

test.describe.configure({ timeout: 90_000 });

const SHOTS = "test-results/screens/";
const RUN_MS = 20_000;
const WORKING = "Main agent is working on this task.";
const ANSWERED = `Main agent answered. Compare the answer with “${DAY_PAGE}”, then mark the task done yourself.`;
const OUT_OF_CREDIT = "The model is out of credit.";

const offer = (page: Page) => page.getByTestId("goal-agent");
const state = (page: Page) => page.getByTestId("goal-agent-state");
const dialog = (page: Page) => page.getByTestId("goal-agent-dialog");
const assign = (page: Page) => dialog(page).getByRole("button", { name: "Assign", exact: true });
const content = (page: Page) => page.getByTestId("page-content");
const resultHeads = (page: Page) => content(page).getByText("Result from Main agent", { exact: true });
const dayPageID = async (page: Page, taskID: string) => (await command<{ pageID: string }>(page, { op: "goalOrder", id: taskID })).pageID;

async function review(page: Page): Promise<void> {
  await offer(page).getByRole("button", { name: "Review the text…" }).click();
  await expect(dialog(page)).toBeVisible();
}

/** Hat sich der Text inzwischen geändert, zeigt der Dialog erst den neuen. Dann gilt erst der nächste Klick. */
async function assignUntilSent(page: Page): Promise<void> {
  await expect(async () => {
    if (await dialog(page).count()) await assign(page).click({ timeout: 2_000 });
    await expect(dialog(page)).toHaveCount(0, { timeout: 2_000 });
  }).toPass({ timeout: RUN_MS });
}

async function onlyRun(page: Page, taskID: string): Promise<Run> {
  const runs = await runsOf(page, taskID);
  expect(runs).toHaveLength(1);
  return runs[0]!;
}

const waitFor = (page: Page, taskID: string, status: string) =>
  expect.poll(async () => (await runsOf(page, taskID)).map((r) => r.data.status), { timeout: RUN_MS }).toEqual([status]);

test("Agent: erst der ganze Text, dann ein Lauf mit Ergebnis an der Aufgabe, auch nach Neuladen und Neustart nur einer", async ({ playwright, browserName, baseURL }) => {
  const profile = await fresh(playwright, browserName, baseURL!);
  try {
    let page = profile.page;
    const task = await openDayTask(page);
    await expect(offer(page)).toContainText("Nothing is sent before you assign it.");
    if (browserName === "chromium") await page.screenshot({ path: `${SHOTS}web-first-goal-agent-offer.png` });
    await setScript(page, answer(await dayPageID(page, task)));

    // Die Vorschau ist der Auftrag selbst. Ansehen und Schließen senden nichts.
    await review(page);
    const order = await command<{ brief: string; note: string }>(page, { op: "goalOrder", id: task });
    expect(order.brief).toContain(DAY_TASK);
    expect(order.brief).toContain(order.note);
    expect(await dialog(page).getByTestId("goal-agent-brief").evaluate((e) => e.textContent)).toBe(order.brief);
    await expect(assign(page)).toBeEnabled();
    if (browserName === "chromium") await page.screenshot({ path: `${SHOTS}web-first-goal-agent-preview.png` });
    await dialog(page).getByRole("button", { name: "Not now" }).click();
    await expect(dialog(page)).toHaveCount(0);
    expect(await runsOf(page, task)).toEqual([]);

    await review(page);
    await assignUntilSent(page);
    await expect(state(page)).toHaveText(ANSWERED, { timeout: RUN_MS });
    await expect(resultHeads(page)).toHaveCount(1);
    await expect(content(page)).toContainText(ANSWER_TEXT);
    await expect(content(page)).toContainText("No access: calendar and mail");
    if (browserName === "chromium") await page.screenshot({ path: `${SHOTS}web-first-goal-agent-result.png` });
    const run = await onlyRun(page, task);
    expect(run.data.status).toBe("done");

    // Fertig heißt zur Prüfung: abgehakt wird von Hand.
    await page.goto("/#tasks");
    await expect(page.getByTestId("tasks-tracker").getByRole("row").filter({ hasText: DAY_TASK }).locator(".dbui-row-status"))
      .toHaveAccessibleName("Status: In review", { timeout: RUN_MS });

    for (const again of ["reload", "restart"] as const) {
      if (again === "restart") page = await profile.restart();
      await page.goto(`/#page-${task}`);
      if (again === "reload") await page.reload();
      await ready(page);
      await expect(title(page), again).toHaveValue(DAY_TASK);
      await expect(state(page), again).toHaveText(ANSWERED, { timeout: RUN_MS });
      await expect(resultHeads(page), again).toHaveCount(1);
      await expect(inTree(page, DAY_PAGE), again).toHaveCount(1);
      expect((await onlyRun(page, task)).id, again).toBe(run.id);
    }
  } finally {
    await profile.close();
  }
});

test("Agent: zwei Fenster mit offener Vorschau geben zusammen einen Auftrag", async ({ playwright, browserName, baseURL }) => {
  const profile = await fresh(playwright, browserName, baseURL!);
  try {
    const { page } = profile;
    const task = await openDayTask(page);
    const working: readonly Step[] = [{ text: "Reading the page." }, { hold: true }];
    await setScript(page, working);
    const other = await profile.second();
    await other.goto(`/#page-${task}`);
    await ready(other);
    await expect(title(other)).toHaveValue(DAY_TASK);
    await setScript(other, working);

    await review(page);
    await review(other);
    await assignUntilSent(page);
    await expect(state(page)).toHaveText(WORKING, { timeout: RUN_MS });
    await assignUntilSent(other);
    await expect(state(other)).toHaveText(WORKING, { timeout: RUN_MS });
    await expect(offer(other).getByRole("button", { name: "Review the text…" })).toHaveCount(0);
    expect((await onlyRun(other, task)).id).toBe((await onlyRun(page, task)).id);
  } finally {
    await profile.close();
  }
});

test("Agent: ein Fehler steht mit Grund an der Aufgabe, und „Try again“ setzt denselben Lauf fort", async ({ playwright, browserName, baseURL }) => {
  const profile = await fresh(playwright, browserName, baseURL!);
  try {
    const { page } = profile;
    const task = await openDayTask(page);
    const pageID = await dayPageID(page, task);
    await setScript(page, [{ fail: OUT_OF_CREDIT }]);
    await review(page);
    await assignUntilSent(page);
    await expect(state(page)).toHaveText("Main agent could not finish. The task is still open.", { timeout: RUN_MS });
    await expect(page.getByTestId("goal-agent-reason")).toContainText(OUT_OF_CREDIT);
    await expect(resultHeads(page)).toHaveCount(0);
    const failed = await onlyRun(page, task);

    // Der Fehler bleibt nach dem Neuladen stehen. Ohne Klick läuft nichts noch einmal.
    await storeScript(page, answer(pageID));
    await page.reload();
    await ready(page);
    await expect(state(page)).toHaveText("Main agent could not finish. The task is still open.", { timeout: RUN_MS });
    expect((await onlyRun(page, task)).data.status).toBe("failed");

    await offer(page).getByRole("button", { name: "Try again" }).click();
    await expect(state(page)).toHaveText(ANSWERED, { timeout: RUN_MS });
    await expect(resultHeads(page)).toHaveCount(1);
    expect((await onlyRun(page, task)).id).toBe(failed.id);
  } finally {
    await profile.close();
  }
});

test("Agent: mitten im Lauf neu geladen, derselbe Lauf kommt zu Ende", async ({ playwright, browserName, baseURL }) => {
  const profile = await fresh(playwright, browserName, baseURL!);
  try {
    const { page } = profile;
    const task = await openDayTask(page);
    const pageID = await dayPageID(page, task);
    await setScript(page, [{ text: "Reading the page." }, { hold: true }]);
    await review(page);
    await assignUntilSent(page);
    await waitFor(page, task, "running");
    const started = await onlyRun(page, task);

    await storeScript(page, answer(pageID));
    await page.reload();
    await ready(page);
    await expect(state(page)).toHaveText(ANSWERED, { timeout: RUN_MS });
    await expect(resultHeads(page)).toHaveCount(1);
    expect((await onlyRun(page, task)).id).toBe(started.id);
  } finally {
    await profile.close();
  }
});

test("Agent ohne Modell: nichts lässt sich zuweisen, die Aufgabe geht von Hand weiter; ohne AI gibt es kein Angebot", async ({ playwright, browserName, baseURL }) => {
  const profile = await fresh(playwright, browserName, baseURL!);
  try {
    const { page } = profile;
    const task = await openDayTask(page);
    await review(page);
    await expect(dialog(page).getByTestId("goal-agent-model")).toContainText(/No model is set up/);
    await expect(assign(page)).toBeDisabled();
    if (browserName === "chromium") await page.screenshot({ path: `${SHOTS}web-first-goal-agent-no-model.png` });
    await dialog(page).getByRole("button", { name: "Not now" }).click();
    expect(await runsOf(page, task)).toEqual([]);

    await title(page).fill("Plan today by hand");
    await page.evaluate(() => localStorage.setItem("based.ai.enabled", "false"));
    await expect(async () => {
      await page.reload();
      await ready(page);
      await expect(title(page)).toHaveValue("Plan today by hand", { timeout: 3_000 });
    }).toPass({ timeout: RUN_MS });
    await expect(content(page)).toBeVisible();
    await expect(offer(page)).toHaveCount(0);
  } finally {
    await profile.close();
  }
});
