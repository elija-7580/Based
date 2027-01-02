// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Unabhängige Prüfungen eines Plans zum Anzeigen (ADR 0020, #793, #918, #919). Entschieden wird nur in `@based/brain`;
// hier kommen Namen, Kriterien und Urteile dazu. Ein Urteil zählt nie als eigene Abnahme (acceptanceEvidence.ts).
import {
  agentName, isReviewNode, MAIN_AGENT_ID, reviewDecision, reviewedNodes, reviewErrors, reviewNextStep, reviewStamp, reviewStartProblem, reviewTitles,
  runsByID, validOutcome, validReview, type AgentPlanData, type AgentSnapshot, type PlanNode, type Rec, type ReviewItem, type ReviewNextStep, type ReviewState, type RunData,
} from "@based/brain";

/** Ein Beleg: Ergebnis eines geprüften Laufs. Fehlt der Text, gehört das Urteil zu einem früheren Stand. */
export interface ReviewProof {
  runID: string;
  step: string;
  result?: string;
}

export interface ReviewedCriterion {
  id: string;
  title: string;
  step: string;
  runID?: string;
  verdict?: ReviewItem["verdict"];
  reason?: string;
  proofs: ReviewProof[];
}

/** Stand einer begonnenen Prüfung. */
export interface ReviewProgress {
  runID: string;
  state: ReviewState | "checking";
  reason: string;
  checkedAt?: number;
  version?: string;
  /** Entscheidung, die der Mensch vor sich hat; nur dafür gilt sein Klick. */
  stamp: string;
  next?: ReviewNextStep;
}

export interface PlanReviewView {
  nodeID: string;
  title: string;
  reviewer: string;
  authors: string[];
  criteria: ReviewedCriterion[];
  /** Warum der Plan so nicht beginnen kann (nur im Entwurf). */
  problem?: string;
  progress?: ReviewProgress;
}

/** Urteil zu einem einzelnen Kriterium, mit Herkunft. */
export interface CriterionVerdict {
  reviewer: string;
  criterion: ReviewedCriterion;
  progress: ReviewProgress;
}

type Runs = ReadonlyMap<string, Rec<RunData>>;

const unique = (names: readonly string[]): string[] => [...new Set(names)];

/** Warum diese Schritte so nicht starten können: Aufbau der Prüfung, dann Prüfer. */
export function reviewProblem(nodes: readonly PlanNode[], snap: AgentSnapshot, projectID?: string): string | undefined {
  if (!nodes.some(isReviewNode)) return undefined;
  const leadID = snap.projects.find((p) => p.id === projectID)?.data.lead?.agentID;
  return reviewErrors(nodes)[0] ?? reviewStartProblem(nodes, new Set((snap.agents ?? []).map((a) => a.id)), leadID);
}

/** Entwurf: was geprüft wird, von wem und wessen Arbeit. */
function draftView(node: PlanNode, nodes: readonly PlanNode[], snap: AgentSnapshot, problem: string | undefined): PlanReviewView {
  const agents = snap.agents ?? [];
  return {
    nodeID: node.id, title: node.title,
    reviewer: node.agentID ? agentName(node.agentID, agents) : "No agent",
    authors: unique(reviewedNodes(nodes, node.id).map((n) => agentName(n.agentID ?? MAIN_AGENT_ID, agents))),
    criteria: reviewTitles(nodes, node).map((c) => ({ id: JSON.stringify([c.node.id, c.title]), title: c.title, step: c.node.title, proofs: [] })),
    ...(problem ? { problem } : {}),
  };
}

function criteriaOf(run: Rec<RunData>, runs: Runs, state: ReviewState, judged: readonly ReviewItem[]): ReviewedCriterion[] {
  const items = new Map(judged.map((i) => [i.id, i]));
  const proof = (runID: string): ReviewProof => {
    const d = runs.get(runID)?.data;
    return { runID, step: d?.title ?? "Removed step", ...(d && state !== "stale" ? { result: d.result ?? "" } : {}) };
  };
  return (validReview(run.data.review)?.criteria ?? []).map((c) => {
    const item = items.get(c.id);
    return {
      id: c.id, title: c.title, runID: c.runID, step: c.runID === run.id ? "Joint result" : runs.get(c.runID)?.data.title ?? "Removed step",
      proofs: (item?.evidence ?? []).map(proof), ...(item ? { verdict: item.verdict, reason: item.reason } : {}),
    };
  });
}

/** Begonnener Plan: Entscheidung aus brain, bei geändertem Ergebnis mit dem Urteil zum früheren Stand. */
function startedView(node: PlanNode, run: Rec<RunData>, plan: Rec<AgentPlanData>, snap: AgentSnapshot, runs: Runs): PlanReviewView {
  const agents = snap.agents ?? [];
  const place = (r: Rec<RunData>): number => plan.data.nodes.findIndex((n) => n.id === r.data.planNodeID);
  const order = validReview(run.data.review);
  const outcome = order && validOutcome(order.outcome, order);
  const { state, reason, items } = reviewDecision(run, runs);
  const next = plan.data.status === "started" ? reviewNextStep(run, snap.runs) : undefined;
  const judged = state === "stale" ? outcome?.items ?? [] : items;
  return {
    nodeID: node.id, title: node.title, reviewer: agentName(run.data.agentID, agents),
    authors: unique((order?.steps ?? []).flatMap((id) => { const d = runs.get(id)?.data; return d ? [agentName(d.agentID, agents)] : []; })),
    criteria: criteriaOf(run, runs, state, judged),
    progress: {
      runID: run.id, reason, stamp: reviewStamp(run, runs), state: state === "waiting" && run.data.status === "running" ? "checking" : state,
      ...(judged.length && outcome ? { checkedAt: outcome.at, version: outcome.key } : {}), ...(next ? { next: { ...next, runs: [...next.runs].sort((a, b) => place(a) - place(b)) } } : {}),
    },
  };
}

/** Alle Prüfungen eines Plans. Mit `runID` nur die, die in diesem Lauf stattfindet. Ohne Zugriff auf das Projekt keine. */
export function planReviews(snap: AgentSnapshot, planID: string, runID?: string): PlanReviewView[] {
  const plan = snap.plans?.find((p) => p.id === planID);
  const nodes = plan?.data.nodes.filter((n) => isReviewNode(n) && (!runID || n.runID === runID)) ?? [];
  if (!plan || !nodes.length) return [];
  const { projectID, status } = plan.data;
  if (projectID && !snap.projects.some((p) => p.id === projectID && p.data.status === "active")) return [];
  if (status === "draft") {
    const problem = reviewProblem(plan.data.nodes, snap, projectID);
    return nodes.map((node) => draftView(node, plan.data.nodes, snap, problem));
  }
  const runs = runsByID(snap.runs);
  return nodes.flatMap((node) => {
    const run = node.runID ? runs.get(node.runID) : undefined;
    const own = run?.data.planID === plan.id && run.data.planNodeID === node.id && run.data.projectID === projectID;
    return run && own ? [startedView(node, run, plan, snap, runs)] : [];
  });
}

/** Urteile zu einem Kriterium eines Schritts. */
export const verdictsOn = (views: readonly PlanReviewView[], runID: string, title: string): CriterionVerdict[] =>
  views.flatMap(({ reviewer, criteria, progress }) => progress
    ? criteria.filter((c) => c.verdict && c.runID === runID && c.title === title).map((criterion) => ({ reviewer, criterion, progress })) : []);
