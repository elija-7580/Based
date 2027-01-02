// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was der Agenten-Store für die unabhängige Prüfung (planReview.ts) entscheidet: Wer darf prüfen, und welche Läufe
// starten bei Nacharbeit neu? Reine Funktionen; geschrieben wird nur in store.ts.
import { canonicalEqual } from "@based/core";
import { retryBlock } from "./activity.js";
import { MAIN_AGENT_ID } from "./basics.js";
import { planStepRunID } from "./executor.js";
import type { AgentPlanData, PlanNode } from "./graph.js";
import {
  dependencyEdge, guardedNodes, isReviewNode, REVIEW_RESULT_MAX, reviewAuthors, reviewDecision, reviewDutyProblem, reviewedNodes, reviewerProblem,
  reviewStamp, validReview, type ReviewDecision, type RunLookup, type RunReopening, type RunReview, type RunRework,
} from "./planReview.js";
import { reviewPrompt } from "./planReviewVerdict.js";
import type { Rec, RunData } from "./records.js";

/** Der Ausschnitt des Agenten-Stores, den die Prüfung liest. */
export interface PlanReviewHost {
  run(id: string): Rec<RunData> | undefined;
  runs(): Rec<RunData>[];
  plan(id: string): Rec<AgentPlanData> | undefined;
}

/** Was die Startzusage des Servers zusätzlich braucht: auch Pläne, deren Läufe sie noch nicht kennt. */
export interface ReviewClaimHost extends PlanReviewHost {
  plans(): Rec<AgentPlanData>[];
}

/** Ein Lauf, der neu startet, auf welche Bitte hin und was er dafür wissen muss. */
export interface RunRenewal {
  id: string;
  reopened: RunReopening;
  rework?: RunRework;
}

const lookupOf = (host: Pick<PlanReviewHost, "run" | "runs">): RunLookup => ({ get: (id) => host.run(id), values: () => host.runs() });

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

/** Letzte Kontrolle vor dem Start eines Prüflaufs. Rückgabe: warum stattdessen ein Mensch prüft. */
export function reviewClaimProblem(run: Rec<RunData>, host: PlanReviewHost): string | undefined {
  const review = validReview(run.data.review);
  if (!review) return "The review order can't be read. Check the result yourself.";
  const dependent = reviewerProblem(run.data.agentID, reviewAuthors(review, host.runs()));
  if (dependent) return dependent;
  const prompt = reviewPrompt(run, lookupOf(host));
  return "problem" in prompt ? prompt.problem : undefined;
}

/** Warum ein Plan-Schritt nicht beginnen darf: Ihm fehlt die Prüfpflicht seines Plans, oder der Prüfer ist nicht unabhängig. */
export function reviewStop(run: Rec<RunData>, host: PlanReviewHost): string | undefined {
  const plan = run.data.planID ? host.plan(run.data.planID) : undefined;
  const duty = plan && reviewDutyProblem(plan, run.data, (nodeID) => planStepRunID(plan.id, nodeID));
  return duty ?? (run.data.review === undefined ? undefined : reviewClaimProblem(run, host));
}

/**
 * Verweigert die Prüfpflicht diesem Lauf die Startzusage des Servers? Maßgeblich ist der aktuelle Plan, nicht was die
 * fragende App am Lauf mitliefert: Ältere Apps schreiben weder Auftrag noch Sperreinträge, und ein Prüflauf kann fehlen.
 * Schritte ohne Prüfpflicht beurteilt der Server nicht. Ihr Vorgänger ist vielleicht erst auf dem Gerät fertig.
 */
export function reviewHoldsClaim(runID: string, host: ReviewClaimHost): boolean {
  const run = host.run(runID);
  // Noch nicht abgeglichen: Die Kennung verrät, ob es ein Schritt mit Prüfpflicht ist. Dann erst nach dem Abgleich.
  if (!run) return host.plans().some((plan) => guardedNodes(plan.data.nodes).some((node) => planStepRunID(plan.id, node.id) === runID));
  const { planID, planNodeID, review } = run.data;
  const plan = planID ? host.plan(planID) : undefined;
  if (planID && !plan) return true;
  if (reviewStop(run, host)) return true;
  const deps: unknown[] = Array.isArray(run.data.dependsOn) ? run.data.dependsOn : [];
  const guarded = review !== undefined || guardedNodes(plan?.data.nodes).some((node) => node.id === planNodeID)
    || deps.some((id) => typeof id === "string" && host.run(id)?.data.review !== undefined);
  return guarded && deps.some((id) => dependencyEdge(run.data, id, lookupOf(host)) !== "ready");
}

/**
 * Welche Läufe starten neu? Bei Nacharbeit die bemängelten Schritte und alles, was auf ihnen aufbaut, sonst nur die
 * Prüfung und ihre Nachfolger. Andere Zweige behalten ihr Ergebnis. Wirft mit dem Grund, wenn es nicht geht.
 */
export function planReopening(reviewID: string, host: PlanReviewHost, now: number, stamp?: string): RunRenewal[] {
  const lookup = lookupOf(host);
  const run = host.run(reviewID);
  if (!run || !validReview(run.data.review)) throw new Error("This step is not an independent review.");
  if (!run.data.planID || host.plan(run.data.planID)?.data.status !== "started") throw new Error("The plan is not running anymore.");
  const seen = reviewStamp(run, lookup);
  if (stamp !== undefined && stamp !== seen) throw new Error("The review has changed. Check it again.");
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
    return { id: r.id, reopened: { v: 1, reviewID, seen }, ...(rework ? { rework } : {}) };
  });
}

/**
 * Die Bitte, die ein Gerät mit diesem Stand eines Laufs schickt. Der Vermerk einer früheren Bitte zählt nicht: Ältere
 * Apps tragen ihn nur weiter, wenn sie den Lauf aus einem anderen Grund neu starten.
 */
export function reopeningOf(next: RunData, prev: RunData): RunReopening | undefined {
  const asked: unknown = next.reopened;
  if (typeof asked !== "object" || asked === null || canonicalEqual(asked, prev.reopened ?? null)) return undefined;
  const { v, reviewID, seen } = asked as Partial<RunReopening>;
  return v === 1 && typeof reviewID === "string" && typeof seen === "string" ? { v, reviewID, seen } : undefined;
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
export function renewRun(d: RunData, { reopened, rework }: Omit<RunRenewal, "id">): void {
  d.status = "queued";
  d.result = "";
  d.retryCount = (d.retryCount ?? 0) + 1;
  for (const key of ["durationMs", "autoRetries", "retryAt", "endedAt", "lease", "approval", "resume", "grantedCall", "declinedApprovalID", "budgetHold", "receipts"] as const) delete d[key];
  d.reopened = reopened;
  if (rework) d.rework = rework;
  if (d.review) d.review = openReview(d.review);
}

/** Prüfauftrag ohne Stand und Urteil eines früheren Versuchs. */
export function openReview(review: RunReview): RunReview {
  const { key: _key, outcome: _outcome, problem: _problem, ...order } = review;
  return order as RunReview;
}
