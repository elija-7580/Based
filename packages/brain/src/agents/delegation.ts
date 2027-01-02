// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Rückgabe an den Hauptagenten: Nur die Teilaufträge der aktuellen Ausführung zählen.
// Ein späterer Termin oder eine Nachfrage kann dieselbe taskID haben, gehört aber nicht dazu.
import { derivedID } from "@based/core";
import { retryBlock } from "./activity.js";
import { dependencyEdge, reviewDecision, reviewStamp, validReview, type ReviewDecision, type RunLookup } from "./planReview.js";
import { affectedRuns, renewalBlock } from "./planReviewStore.js";
import type { Rec, RunData } from "./records.js";
import { NOTE_OPTION } from "./runner.js";
import { ACCEPT_RESULT, type TaskData, type TaskEvent } from "./task.js";

export const RETRY_STEPS = "Retry failed steps";
export const REQUEST_REWORK = "Request rework";
export const REVIEW_AGAIN = "Review again";

type ReturnEvent = Extract<TaskEvent, { type: "returned" }>;

const question = (result: string, text: string, options: string[], seen?: string): ReturnEvent =>
  ({ type: "returned", result, question: { text, options: [...options, NOTE_OPTION], ...(seen ? { seen } : {}) } });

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
  return event.result === task.result && event.question?.text === task.question?.text && event.question?.seen === task.question?.seen
    && JSON.stringify(event.question?.options) === JSON.stringify(task.question?.options);
}

/** Eine unabhängige Prüfung, die das Ergebnis nicht freigibt. `spent`: Sie kann ohne Budget nicht beginnen. */
interface HeldReview {
  run: Rec<RunData>;
  decision: ReviewDecision;
  spent: boolean;
}

function heldReview(run: Rec<RunData>, runs: RunLookup, spentPlan: (id: string) => boolean): HeldReview | undefined {
  if (run.data.review === undefined) return undefined;
  const decision = reviewDecision(run, runs);
  if (decision.state === "released") return undefined;
  if (decision.state !== "waiting") return { run, decision, spent: false };
  const ready = run.data.status === "queued" && (run.data.dependsOn ?? []).every((id) => dependencyEdge(run.data, id, runs) === "ready");
  if (!ready || !run.data.planID || !spentPlan(run.data.planID)) return undefined;
  return { run, spent: true, decision: { ...decision, state: "manual", reason: "The plan's budget is used up, so the review can't start." } };
}

/** Bemängelte Kriterien mit Schritt und Grund, damit die Entscheidung ohne Suche im Plan möglich ist. */
function reworkText({ run, decision }: HeldReview, steps: readonly Rec<RunData>[]): string {
  const titles = new Map((validReview(run.data.review)?.criteria ?? []).map((c) => [c.id, c.title]));
  const names = steps.filter((r) => decision.steps.includes(r.id)).map((r) => r.name);
  const notes = decision.items.filter((i) => i.verdict === "rework").map((i) => clip(`${titles.get(i.id) ?? ""} · ${i.reason}`, 200));
  return [
    `Needs rework · ${clip(names.join(", "), 160)}`, ...notes.slice(0, 3),
    ...(notes.length > 3 ? [`+${notes.length - 3} more in Agents`] : []),
  ].join("\n");
}

const unconfirmed = ({ decision }: HeldReview): string => `Not independently confirmed · ${clip(decision.reason, 200)}`;

/**
 * Rückfrage, solange eine Prüfung Nacharbeit verlangt oder Folgeschritte aufhält. Sonst gilt der übliche Abschluss.
 * Sie nennt den Stand aller offenen Prüfungen: Der Text ist gekürzt und kann bei einem anderen Urteil gleich lauten.
 */
function reviewQuestion(held: readonly HeldReview[], steps: readonly Rec<RunData>[], runs: RunLookup): ReturnEvent | undefined {
  const seen = derivedID("plan-reviews-seen", JSON.stringify(held.map((h) => reviewStamp(h.run, runs))));
  const rework = held.find((h) => h.decision.state === "rework" && h.decision.steps.length > 0);
  if (rework) {
    const result = reworkText(rework, steps);
    const block = affectedRuns(rework.decision.steps, rework.run.data.planID ?? "", steps).map(renewalBlock).find(Boolean);
    return block ? question(result, `${result}\n${block}`, [], seen)
      : question(result, `${result}\nRun these steps and the work that builds on them again?`, [REQUEST_REWORK], seen);
  }
  const holding = held.find((h) => affectedRuns([h.run.id], h.run.data.planID ?? "", steps).some((r) => r.id !== h.run.id && r.data.status !== "done"));
  if (!holding) return undefined;
  const result = unconfirmed(holding);
  return question(result, `${result}\nThe steps after this review stay on hold.`, holding.spent ? [] : [REVIEW_AGAIN], seen);
}

/** Keine Modellausgabe ist eine Freigabe. Der abschließende Abgleich zeigt das Ergebnis neben dem ursprünglichen Ziel. */
export function delegationReturn(
  taskID: string, task: TaskData, readRun: (id: string) => Rec<RunData> | undefined,
  activePlan: (id: string) => boolean, spentPlan: (id: string) => boolean = () => false, allRuns?: () => Iterable<Rec<RunData>>,
): ReturnEvent {
  const ids = task.delegatedRunIDs ?? [];
  const steps = ids.map(readRun).filter((r): r is Rec<RunData> => r?.data.taskID === taskID && r.data.kind === "subagent");
  const goal = clip(task.input.trim(), 160);
  if (!steps.length || steps.length !== ids.length) {
    return question("Missing step", "A linked step is unavailable. Check sync before closing this request.", []);
  }
  // Unabhängige Zweige laufen weiter. Wartende Nachfolger eines Fehlers dürfen die Rückfrage nicht blockieren.
  // Eine gescheiterte Prüfung ist kein gescheiterter Schritt: Sie geht unten an den Menschen.
  const work = steps.filter((r) => r.data.review === undefined);
  const failed = work.filter((r) => r.data.status === "failed" && (!r.data.planID || activePlan(r.data.planID)));
  const stopped = failed[0] ?? work.find((r) => r.data.status === "cancelled");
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
  const lookup: RunLookup = { get: readRun, ...(allRuns ? { values: allRuns } : {}) };
  const held = steps.map((r) => heldReview(r, lookup, spentPlan)).filter((h): h is HeldReview => h !== undefined);
  const review = reviewQuestion(held, steps, lookup);
  if (review) return review;
  const heldIDs = new Set(held.map((h) => h.run.id));
  const done = steps.filter((r) => r.data.status === "done");
  if (steps.some((r) => r.data.status !== "done" && !heldIDs.has(r.id))) {
    const approval = steps.find((r) => r.data.status === "needsYou");
    const status = approval ? `${approval.name} needs approval` : "Waiting for results";
    return { type: "returned", result: `${status} · ${done.length} of ${steps.length} steps finished` };
  }
  // Nur Endergebnisse zusammenfassen, nicht alle Zwischenschritte jedes Zweiges.
  // Eine Prüfung ohne Freigabe zählt nicht als Ergebnis, sonst fehlte hier die Arbeit, die sie lesen sollte.
  const counted = steps.filter((r) => !heldIDs.has(r.id));
  const inputs = new Set(counted.flatMap((r) => r.data.dependsOn ?? []));
  const outputs = counted.filter((r) => !inputs.has(r.id));
  const summary = outputs.slice(0, 3).map(({ name, data }) => {
    const text = typeof data.result === "string" ? data.result.trim() : "";
    return `${name} · ${text && text !== "Done" ? clip(text, 160) : "No result reported"}`;
  });
  if (outputs.length > 3) summary.push(`+${outputs.length - 3} more results in Agents`);
  // Ohne unabhängige Bestätigung entscheidet der Mensch, und er sieht das als Erstes.
  const result = [...held.slice(0, 1).map(unconfirmed), ...summary].join("\n");
  return question(result, `${result}\nDoes this meet the goal “${goal}”?`, [ACCEPT_RESULT]);
}
