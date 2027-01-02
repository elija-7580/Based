// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, type Page } from "@playwright/test";
import { answer, command, DAY_PAGE, DAY_TASK, fresh, FIRST_TASK, GOALS, link, ready, runsOf, setScript, step, test, title, welcome, type Size } from "./first-goal-flow.js";

// #1048: Zeit, Bedienschritte und Fehler bis zum ersten nützlichen Ergebnis, je Weg in fünf frischen Workspaces.
// Gemessen wird ein Automat: Er liest nicht und zögert nicht, und statt eines Modells antwortet ein Testadapter sofort.
// Die Zahlen vergleichen nur Wege miteinander. Sie sagen nichts über Menschen oder echte Modelle (docs/quality/first-task.md).
// Keine Zeitschwelle: geprüft werden Erfolg, Zahl der Schritte und Fehler. `@perf`, damit es nicht in der PR-Matrix läuft.

test.describe.configure({ timeout: 300_000 });

const ROUNDS = 5;
const RESULT_MS = 20_000;
const DESKTOP: Size = { width: 1280, height: 820 };
const PHONE: Size = { width: 402, height: 874 };
const OWN_TASK = "Call the venue";

/** Zählt jede Bedienung. Eine Eingabe samt Enter sind zwei. */
interface Hand {
  readonly page: Page;
  readonly act: (f: () => Promise<unknown>) => Promise<void>;
}

/** Was am Ende da ist. „no agent result“ ist ausdrücklich kein Erfolg. */
type Outcome = "local task" | "agent result" | "no agent result";

interface Way {
  readonly name: string;
  readonly size: Size;
  readonly steps: number;
  readonly outcome: Outcome;
  readonly walk: (hand: Hand) => Promise<Outcome>;
}

interface Round { readonly ms: number; readonly steps: number; readonly errors: number; readonly outcome: Outcome }

const button = (page: Page, name: RegExp | string) => welcome(page).getByRole("button", { name });

async function toDayTask({ page, act }: Hand): Promise<string> {
  await act(() => button(page, "Skip").click());
  await act(() => button(page, FIRST_TASK).click());
  await act(() => button(page, GOALS[0]).click());
  await expect(title(page)).toHaveValue(DAY_PAGE);
  await act(() => link(page, DAY_TASK).click());
  await expect(title(page)).toHaveValue(DAY_TASK);
  return page.evaluate(() => location.hash.replace(/^#page-/, ""));
}

/** Vorher: leer anfangen und die erste Aufgabe selbst suchen und schreiben. */
async function before({ page, act }: Hand): Promise<Outcome> {
  await act(() => button(page, "Skip").click());
  await act(() => button(page, /^Start empty/).click());
  await expect(welcome(page)).toHaveCount(0);
  await act(() => page.getByTestId("rail").getByRole("button", { name: "Tasks", exact: true }).click());
  const tracker = page.getByTestId("tasks-tracker");
  await act(() => tracker.getByRole("button", { name: "New", exact: true }).last().click());
  await page.waitForFunction(() => { const a = document.activeElement as HTMLElement | null; return !!a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.isContentEditable); });
  await act(() => page.keyboard.type(OWN_TASK));
  await act(() => page.keyboard.press("Enter"));
  await expect(tracker.getByRole("row").filter({ hasText: OWN_TASK })).toBeVisible();
  return "local task";
}

async function local(hand: Hand): Promise<Outcome> {
  await toDayTask(hand);
  return "local task";
}

async function withAgent(hand: Hand): Promise<Outcome> {
  const { page, act } = hand;
  const task = await toDayTask(hand);
  const { pageID } = await command<{ pageID: string }>(page, { op: "goalOrder", id: task });
  await setScript(page, answer(pageID));
  await act(() => page.getByTestId("goal-agent").getByRole("button", { name: "Review the text…" }).click());
  await act(() => page.getByTestId("goal-agent-dialog").getByRole("button", { name: "Assign", exact: true }).click());
  await expect(page.getByTestId("goal-agent-state")).toContainText("Main agent answered.", { timeout: RESULT_MS });
  const runs = await runsOf(page, task);
  expect(runs.map((r) => r.data.status)).toEqual(["done"]);
  return "agent result";
}

async function withoutAccess(hand: Hand): Promise<Outcome> {
  const { page, act } = hand;
  const task = await toDayTask(hand);
  await act(() => page.getByTestId("goal-agent").getByRole("button", { name: "Review the text…" }).click());
  const dialog = page.getByTestId("goal-agent-dialog");
  await expect(dialog.getByTestId("goal-agent-model")).toContainText(/No model is set up/);
  await expect(dialog.getByRole("button", { name: "Assign", exact: true })).toBeDisabled();
  await act(() => dialog.getByRole("button", { name: "Not now" }).click());
  expect(await runsOf(page, task)).toEqual([]);
  return "no agent result";
}

const WAYS: readonly Way[] = [
  { name: "before, desktop", size: DESKTOP, steps: 6, outcome: "local task", walk: before },
  { name: "local, desktop", size: DESKTOP, steps: 4, outcome: "local task", walk: local },
  { name: "local, phone width", size: PHONE, steps: 4, outcome: "local task", walk: local },
  { name: "agent (test adapter), desktop", size: DESKTOP, steps: 6, outcome: "agent result", walk: withAgent },
  { name: "agent (test adapter), phone width", size: PHONE, steps: 6, outcome: "agent result", walk: withAgent },
  { name: "agent without model, desktop", size: DESKTOP, steps: 6, outcome: "no agent result", walk: withoutAccess },
];

/** Ab dem ersten sichtbaren Bild des Einstiegs. Das Laden davor hängt am Gerät und gehört zu keinem der Wege. */
async function measure(page: Page, way: Way): Promise<Round> {
  let steps = 0;
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await ready(page);
  await expect(step(page)).toHaveAttribute("data-step", "welcome");
  const from = performance.now();
  const outcome = await way.walk({ page, act: async (f) => { steps += 1; await f(); } });
  const ms = Math.round(performance.now() - from);
  const alerts = await page.getByRole("alert").filter({ hasText: /\S/, visible: true }).count();
  return { ms, steps, errors: errors.length + alerts, outcome };
}

const median = (values: readonly number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

for (const way of WAYS) {
  test(`Erste Aufgabe messen: ${way.name}, ${ROUNDS} frische Workspaces`, { tag: "@perf" }, async ({ playwright, browserName, baseURL }, info) => {
    const rounds: Round[] = [];
    for (let i = 0; i < ROUNDS; i++) {
      const { page, close } = await fresh(playwright, browserName, baseURL!, way.size);
      try {
        rounds.push(await measure(page, way));
      } finally {
        await close();
      }
    }
    const times = rounds.map((r) => r.ms);
    const sum = (f: (r: Round) => number) => rounds.reduce((n, r) => n + f(r), 0);
    console.log(`[${info.project.name}] first task · ${way.name} · ${way.outcome} ${sum((r) => Number(r.outcome === way.outcome))}/${ROUNDS} · `
      + `steps ${rounds.map((r) => r.steps).join("/")} · errors ${sum((r) => r.errors)} · ms ${times.join("/")} · median ${median(times)}`);
    expect(rounds.map((r) => r.outcome)).toEqual(Array(ROUNDS).fill(way.outcome));
    expect(rounds.map((r) => r.steps)).toEqual(Array(ROUNDS).fill(way.steps));
    expect(sum((r) => r.errors)).toBe(0);
  });
}
