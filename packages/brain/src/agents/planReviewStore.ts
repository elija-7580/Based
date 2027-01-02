// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was der Agenten-Store für die unabhängige Prüfung (planReview.ts) entscheidet: Wer darf prüfen, und welche Läufe
// starten bei Nacharbeit neu? Reine Funktionen; geschrieben wird nur in store.ts.
import { retryBlock } from "./activity.js";
import { MAIN_AGENT_ID } from "./basics.js";
import type { AgentPlanData, PlanNode } from "./graph.js";
import {
  isReviewNode, REVIEW_RESULT_MAX, reviewDecision, reviewedNodes, reviewerProblem, reviewStamp, validReview,
  type ReviewDecision, type RunReview, type RunRework,
} from "./planReview.js";
import { reviewPrompt } from "./planReviewVerdict.js";
import type { Rec, RunData } from "./records.js";

/** Der Ausschnitt des Agenten-Stores, den die Prüfung liest. */
export interface PlanReviewHost {
  run(id: string): Rec<RunData> | undefined;
  runs(): Rec<RunData>[];
  plan(id: string): Rec<AgentPlanData> | undefined;
}

/** Ein Lauf, der neu startet, und was er dafür wissen muss. */
export interface RunRenewal {
  id: string;
  rework?: RunRework;
}

/** Prüfer müssen vor „Los“ feststehen. Kein Ersatz durch den Hauptagenten, keine stille Selbstprüfung. */
export function reviewStartProblem(nodes: readonly PlanNode[], agents: ReadonlySet<string>, leadID?: string): string | undefined {
  const resolved = (node: PlanNode): string => node.agentID && agents.has(node.agentID) ? node.agentID : MAIN_AGENT_ID;
  for (const node of nodes.filter(isReviewNode)) {
    const title = node.title || node.id;
    if (!node.agentID || !agents.has(node.agentID)) return `Choose an agent for the review “${title}”.`;
    if (node.agentID === leadID) return "The project lead hands out the work, so it can't review it independently.";
    const problem = reviewerProblem(node.agentID, reviewedNodes(nodes, node.id).map(resolved));
    if (problem) return problem;
  }
  return undefined;
}

/** Alle Agenten, die an den geprüften Schritten gearbeitet haben, auch in weitergegebenen Teilaufträgen. */
export function reviewAuthors(review: RunReview, runs: readonly Rec<RunData>[]): Set<string> {
  const involved = new Set(review.steps);
  const children = new Map<string, Rec<RunData>[]>();
  for (const r of runs) {
    if (!r.data.parentID) continue;
    const list = children.get(r.data.parentID);
    if (list) list.push(r); else children.set(r.data.parentID, [r]);
  }
  const open = [...involved];
  while (open.length) {
    for (const child of children.get(open.pop()!) ?? []) {
      if (involved.has(child.id)) continue;
      involved.add(child.id);
      open.push(child.id);
    }
  }
  return new Set(runs.filter((r) => involved.has(r.id)).map((r) => r.data.agentID));
}

/** Letzte Kontrolle vor dem Start eines Prüflaufs. Rückgabe: warum stattdessen ein Mensch prüft. */
export function reviewClaimProblem(run: Rec<RunData>, host: PlanReviewHost): string | undefined {
  const review = validReview(run.data.review);
  if (!review) return "The review order can't be read. Check the result yourself.";
  const dependent = reviewerProblem(run.data.agentID, reviewAuthors(review, host.runs()));
  if (dependent) return dependent;
  const prompt = reviewPrompt(run, { get: (id) => host.run(id) });
  return "problem" in prompt ? prompt.problem : undefined;
}

/**
 * Welche Läufe starten neu? Bei Nacharbeit die bemängelten Schritte und alles, was auf ihnen aufbaut, sonst nur die
 * Prüfung und ihre Nachfolger. Andere Zweige behalten ihr Ergebnis. Wirft mit dem Grund, wenn es nicht geht.
 */
export function planReopening(reviewID: string, host: PlanReviewHost, now: number, stamp?: string): RunRenewal[] {
  const lookup = { get: (id: string) => host.run(id) };
  const run = host.run(reviewID);
  if (!run || !validReview(run.data.review)) throw new Error("This step is not an independent review.");
  if (!run.data.planID || host.plan(run.data.planID)?.data.status !== "started") throw new Error("The plan is not running anymore.");
  if (stamp !== undefined && stamp !== reviewStamp(run, lookup)) throw new Error("The review has changed. Check it again.");
  const decision = reviewDecision(run, lookup);
  if (decision.state === "waiting") throw new Error("The independent review is still open.");
  if (decision.state === "released") throw new Error("The independent review already confirmed this work.");
  const notes = reworkNotes(run, decision, host, now);
  const affected = affectedRuns(notes.size ? [...notes.keys()] : [reviewID], run.data.planID, host.runs());
  for (const r of affected) {
    const block = renewalBlock(r);
    if (block) throw new Error(block);
  }
  return affected.filter((r) => r.data.status !== "queued").map((r) => {
    const rework = notes.get(r.id);
    return { id: r.id, ...(rework ? { rework } : {}) };
  });
}

/** Hinweise je bemängeltem Schritt. Leer, wenn das Urteil keinen Schritt nennt: dann wird nur neu geprüft. */
function reworkNotes(run: Rec<RunData>, decision: ReviewDecision, host: PlanReviewHost, now: number): Map<string, RunRework> {
  const criteria = new Map((validReview(run.data.review)?.criteria ?? []).map((c) => [c.id, c]));
  const failed = decision.items.filter((i) => i.verdict === "rework");
  return new Map(decision.steps.map((id): [string, RunRework] => {
    const notes = failed
      .filter((i) => criteria.get(i.id)?.runID === id || i.evidence.includes(id))
      .map((i) => ({ title: criteria.get(i.id)?.title ?? "", reason: i.reason }));
    const previous = host.run(id)?.data.result?.slice(0, REVIEW_RESULT_MAX);
    return [id, { v: 1, reviewID: run.id, at: now, notes, ...(previous ? { previous } : {}) }];
  }));
}

/** Die Läufe selbst und alle Läufe des Plans, die direkt oder über andere auf ihnen aufbauen. */
export function affectedRuns(start: readonly string[], planID: string, runs: readonly Rec<RunData>[]): Rec<RunData>[] {
  const own = runs.filter((r) => r.data.planID === planID && r.data.planNodeID);
  const hit = new Set(start);
  for (let size = -1; size !== hit.size;) {
    size = hit.size;
    for (const r of own) if (Array.isArray(r.data.dependsOn) && r.data.dependsOn.some((d) => hit.has(d))) hit.add(r.id);
  }
  return own.filter((r) => hit.has(r.id));
}

/** Warum dieser Lauf jetzt nicht neu starten kann. Ein begonnener Schreibschritt wird nie wiederholt. */
export function renewalBlock(r: Rec<RunData>): string | undefined {
  const name = r.data.title || r.name;
  if (r.data.status === "queued") return undefined;
  if (r.data.status === "running" || r.data.status === "needsYou") return `“${name}” is still running. Wait for it or stop it first.`;
  const block = retryBlock(r.data);
  return block ? `“${name}” can't run again. ${block}` : undefined;
}

/** Was ein Mensch bei einer Prüfung auslösen kann, die das Ergebnis nicht freigibt. */
export interface ReviewNextStep {
  kind: "rework" | "again";
  /** Läufe, die dafür neu starten. */
  runs: Rec<RunData>[];
  /** Warum das gerade nicht geht. */
  block?: string;
}

/** Der nächste Schritt zu einer Prüfung, nach denselben Regeln wie `planReopening`. `undefined`: nichts zu entscheiden. */
export function reviewNextStep(run: Rec<RunData>, runs: readonly Rec<RunData>[]): ReviewNextStep | undefined {
  const { state, steps } = reviewDecision(run, new Map(runs.map((r) => [r.id, r])));
  if (!run.data.planID || !validReview(run.data.review) || state === "waiting" || state === "released") return undefined;
  const affected = affectedRuns(steps.length ? steps : [run.id], run.data.planID, runs);
  const block = affected.map(renewalBlock).find(Boolean);
  // Wer noch wartet, beginnt nicht neu: Er läuft danach zum ersten Mal.
  return { kind: steps.length ? "rework" : "again", runs: affected.filter((r) => r.data.status !== "queued"), ...(block ? { block } : {}) };
}

/** Setzt einen Lauf auf „wartet“ zurück, als wäre er neu. Nur für den Schreibweg in store.ts. */
export function renewRun(d: RunData, rework?: RunRework): void {
  d.status = "queued";
  d.result = "";
  d.retryCount = (d.retryCount ?? 0) + 1;
  for (const key of ["durationMs", "autoRetries", "retryAt", "endedAt", "lease", "approval", "resume", "grantedCall", "declinedApprovalID", "budgetHold"] as const) delete d[key];
  if (rework) d.rework = rework;
  if (d.review) d.review = openReview(d.review);
}

/** Prüfauftrag ohne Stand und Urteil eines früheren Versuchs. */
export function openReview(review: RunReview): RunReview {
  const { key: _key, outcome: _outcome, problem: _problem, ...order } = review;
  return order as RunReview;
}
