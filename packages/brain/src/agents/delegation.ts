// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Rückgabe an den Hauptagenten: Nur die Teilaufträge der aktuellen Ausführung zählen.
// Ein späterer Termin oder eine Nachfrage kann dieselbe taskID haben, gehört aber nicht dazu.
import { derivedID } from "@based/core";
import { retryBlock } from "./activity.js";
import { runAttempt } from "./recovery.js";
import type { Rec, RunData } from "./records.js";
import { NOTE_OPTION } from "./runner.js";
import { ACCEPT_RESULT, type TaskData, type TaskEvent } from "./task.js";

export const RETRY_STEPS = "Retry failed steps";

type ReturnEvent = Extract<TaskEvent, { type: "returned" }>;

const clip = (text: string, limit: number) => text.length <= limit ? text : text.slice(0, limit - 1).trimEnd() + "…";

/** Die Reihenfolge der Objektfelder kann sich beim Sync ändern, die Reihenfolge der Optionen zählt. */
export function sameReturn(task: TaskData, event: ReturnEvent): boolean {
  const review = event.goalReview;
  if (review) {
    const prior = task.goalReview;
    if (review.state !== prior?.state) return false;
    if ("key" in review && (!("key" in prior) || review.key !== prior.key)) return false;
    if (review.state === "complete" && (prior.state !== "complete" || review.text !== prior.text)) return false;
  }
  return event.result === task.result && event.question?.text === task.question?.text
    && event.question?.resultKey === task.question?.resultKey
    && JSON.stringify(event.question?.options) === JSON.stringify(task.question?.options);
}

/** Keine Modellausgabe ist eine Freigabe. Der abschließende Abgleich zeigt das Ergebnis neben dem ursprünglichen Ziel. */
export function delegationReturn(
  taskID: string, task: TaskData, readRun: (id: string) => Rec<RunData> | undefined,
  activePlan: (id: string) => boolean,
): ReturnEvent {
  const ids = task.delegatedRunIDs ?? [];
  const steps = ids.map(readRun).filter((r): r is Rec<RunData> => r?.data.taskID === taskID && r.data.kind === "subagent");
  const goal = clip(task.input.trim(), 160);
  const question = (result: string, text: string, options: string[]): ReturnEvent =>
    ({ type: "returned", result, question: { text, options: [...options, NOTE_OPTION] } });
  if (!steps.length || steps.length !== ids.length) {
    return question("Missing step", "A linked step is unavailable. Check sync before closing this request.", []);
  }
  // Unabhängige Zweige laufen weiter. Wartende Nachfolger eines Fehlers dürfen die Rückfrage nicht blockieren.
  const failed = steps.filter((r) => r.data.status === "failed" && (!r.data.planID || activePlan(r.data.planID)));
  const stopped = failed[0] ?? steps.find((r) => r.data.status === "cancelled");
  if (stopped) {
    const result = clip(`${stopped.name} ${failed.length ? "failed" : "cancelled"}${stopped.data.result ? " · " + stopped.data.result : ""}`, 240);
    const block = failed.map(r => retryBlock(r.data)).find(Boolean);
    if (block) return question(result, result + ". " + block, []);
    const next = failed.length ? `Retry ${failed.length} failed ${failed.length === 1 ? "step" : "steps"}? Check for partial changes first.` : "Review the stopped work in Agents.";
    return question(result, `${result}. ${next}`, failed.length ? [RETRY_STEPS] : []);
  }
  if (steps.some((r) => r.data.planID && !activePlan(r.data.planID))) {
    return question("Plan stopped", "A linked plan was stopped or removed. Review the work in Agents.", []);
  }
  const done = steps.filter((r) => r.data.status === "done");
  if (done.length < steps.length) {
    const approval = steps.find((r) => r.data.status === "needsYou");
    const status = approval ? `${approval.name} needs approval` : "Waiting for results";
    return { type: "returned", result: `${status} · ${done.length} of ${steps.length} steps finished` };
  }
  // Nur Endergebnisse zusammenfassen, nicht alle Zwischenschritte jedes Zweiges.
  const inputs = new Set(steps.flatMap((r) => r.data.dependsOn ?? []));
  const outputs = steps.filter((r) => !inputs.has(r.id));
  const summary = outputs.slice(0, 3).map(({ name, data }) => {
    const text = typeof data.result === "string" ? data.result.trim() : "";
    return `${name} · ${text && text !== "Done" ? clip(text, 160) : "No result reported"}`;
  });
  if (outputs.length > 3) summary.push(`+${outputs.length - 3} more results in Agents`);
  const result = summary.join("\n");
  // Auch Zwischenergebnisse, weitere Zweige und der ungekürzte Wortlaut gehören zur Abnahme.
  // Beim Wiederholen kann die Laufkennung gleich bleiben. Nur der Schlüssel kommt in den Auftrag.
  const main = task.runID ? readRun(task.runID)?.data : undefined;
  const resultKey = derivedID("delegation-results", JSON.stringify([
    taskID, task.runID, main && runAttempt(main), task.serverRequest, task.projectID, task.input, task.answers,
    steps.map(({ id, name, data }) => [id, runAttempt(data), name, data.dependsOn, data.result]),
  ]));
  return { type: "returned", result, question: {
    text: `${result}\nDoes this meet the goal “${goal}”?`, options: [ACCEPT_RESULT, NOTE_OPTION], resultKey,
  } };
}
