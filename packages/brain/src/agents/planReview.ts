// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Unabhängige Ergebnisprüfung eines Plans (ADR 0020, #918/#919). Der Plan nennt die Pflicht (`PlanNode.review`), der
// Prüflauf trägt Umfang und Urteil (`RunData.review`). Hier steht nur reine Rechnung: dieselbe Entscheidung gilt in
// Planansicht, Startauswahl, `claimRun` und Rückgabe. Lesen und Schreiben der Modellantwort: planReviewVerdict.ts.
//
// Schutz vor älteren Apps: Ein zusätzliches Feld allein überspringen sie. Deshalb hängt an jeder Kante zu einem
// Prüfschritt (und am Prüfschritt selbst) ein Sperreintrag in `dependsOn`, zu dem es nie einen Lauf gibt. Ältere Apps
// lesen ihn als fehlenden Vorgänger und starten nicht.
import { canonicalEqual, derivedID } from "@based/core";
import { MAIN_AGENT_ID } from "./basics.js";
import type { AgentPlanData, PlanNode } from "./graph.js";
import { proofProblem, validReceipts } from "./planReviewProof.js";
import type { Rec, RunData } from "./records.js";

/** Vorsatz eines Sperreintrags in `PlanNode.dependsOn`. */
export const REVIEW_GATE = "review:";
/** So viele Kriterien prüft ein Prüfschritt höchstens: mehr trägt kein Mensch mehr nach. */
export const REVIEW_CRITERIA_MAX = 40;
export const REVIEW_REASON_MAX = 600;
/** So viel Ergebnistext behält ein Lauf, der geprüft wird. Ein Ergebnis an der Grenze kann gekürzt sein. */
export const REVIEW_RESULT_MAX = 20_000;

export type ReviewVerdict = "met" | "rework" | "unclear";

export interface ReviewCriterion {
  id: string;
  /** Lauf des Schritts, zu dem das Kriterium gehört; beim gemeinsamen Ergebnis der Prüflauf selbst. */
  runID: string;
  title: string;
}

/**
 * Womit der Prüfer „erfüllt“ belegt. text: Das Ergebnis selbst zeigt es · test: ein aufgezeichneter Befehl ·
 * code: ein aufgezeichneter Befehl, dessen Ausgabe den Commit nennt · page: eine Seite (bleibt Sache des Menschen)
 */
export type ReviewBasis = "text" | "test" | "code" | "page";

/** Aufgezeichneter Befehl eines geprüften Laufs (planReviewProof.ts). */
export interface ReviewCall {
  runID: string;
  id: string;
}

export interface ReviewItem {
  /** Kennung des Kriteriums. */
  id: string;
  verdict: ReviewVerdict;
  reason: string;
  /** Geprüfte Läufe, deren Ergebnis das Urteil belegt. */
  evidence: string[];
  basis?: ReviewBasis;
  calls?: ReviewCall[];
  /** Vollständige Commit-Kennung, auf die sich der Beleg bezieht. */
  commit?: string;
}

export interface ReviewOutcome {
  /** Geprüfter Stand (`reviewKey`). */
  key: string;
  at: number;
  items: ReviewItem[];
}

/** Prüfauftrag und Urteil am Prüflauf. Nur additiv erweitern (docs/data-format.md). */
export interface RunReview {
  v: 1;
  /** Sperreintrag dieses Prüflaufs, siehe oben. */
  gate: string;
  goal?: string;
  /** Alle geprüften Läufe. */
  steps: string[];
  criteria: ReviewCriterion[];
  /** Stand, den der Prüflauf beim Start gesehen hat. */
  key?: string;
  outcome?: ReviewOutcome;
  /** Warum kein Urteil vorliegt. */
  problem?: string;
  [key: string]: unknown;
}

/** Hinweis an einen erneut gestarteten Schritt: was die Prüfung bemängelt hat. */
export interface RunRework {
  v: 1;
  /** Prüflauf, aus dem die Nacharbeit stammt. */
  reviewID: string;
  at: number;
  notes: { title: string; reason: string }[];
  /** Ergebnis vor der Nacharbeit. */
  previous?: string;
  [key: string]: unknown;
}

/**
 * Bitte eines Menschen um Nacharbeit oder erneute Prüfung, an jedem Lauf, den sie neu startet. Der Server folgt ihr nur,
 * wenn sein eigener Stand derselbe ist: Dieselbe Versuchsnummer allein sagt nichts über Beleg und Urteil.
 */
export interface RunReopening {
  v: 1;
  /** Prüflauf, um den es geht. */
  reviewID: string;
  /** Stand, den der Mensch vor sich hatte (`reviewStamp`). */
  seen: string;
  [key: string]: unknown;
}

export interface RunLookup {
  get(id: string): Rec<RunData> | undefined;
  /** Alle Läufe. Erst damit sieht die Entscheidung auch, wer in Teilaufträgen mitgearbeitet hat. */
  values?(): Iterable<Rec<RunData>>;
}

/**
 * waiting: Prüfung steht noch aus · released: alle Kriterien erfüllt · rework: benannte Schritte nacharbeiten ·
 * unclear: Beleg fehlt · stale: geprüfter Stand hat sich geändert · manual: kein unabhängiges Urteil, ein Mensch prüft
 */
export type ReviewState = "waiting" | "released" | "rework" | "unclear" | "stale" | "manual";

export interface ReviewDecision {
  state: ReviewState;
  reason: string;
  items: ReviewItem[];
  /** Läufe, die nachzuarbeiten sind (nur bei „rework“). */
  steps: string[];
}

// MARK: Plan

export const reviewGate = (nodeID: string): string => REVIEW_GATE + nodeID;
export const isReviewGate = (dependency: unknown): dependency is string => typeof dependency === "string" && dependency.startsWith(REVIEW_GATE);
export const isReviewNode = (node: PlanNode): boolean => node.review === true;
export const hasReview = (nodes: readonly PlanNode[]): boolean => nodes.some(isReviewNode);

/** Vorgänger eines Schritts ohne Sperreinträge: das, was Menschen und Modelle sehen. */
export const planDependencies = (node: Pick<PlanNode, "dependsOn">): string[] =>
  Array.isArray(node.dependsOn) ? node.dependsOn.filter((d) => !isReviewGate(d)) : [];

/** Sperreinträge, die zu den Kanten dieses Schritts gehören. */
function gatesOf(node: PlanNode, reviews: ReadonlySet<string>): string[] {
  const gates = planDependencies(node).filter((d) => reviews.has(d)).map(reviewGate);
  return isReviewNode(node) ? [reviewGate(node.id), ...gates] : gates;
}

/** Lesbare Schritte eines abgeglichenen Plans. */
const readableNodes = (nodes: unknown): PlanNode[] =>
  Array.isArray(nodes) ? nodes.filter((n: unknown): n is PlanNode => isObject(n) && isText(n["id"])) : [];

/** Schritte mit Prüfpflicht: die Prüfungen selbst und alles, was direkt auf ihnen aufbaut. */
export function guardedNodes(nodes: unknown): PlanNode[] {
  const all = readableNodes(nodes);
  const reviews = new Set(all.filter(isReviewNode).map((n) => n.id));
  return all.filter((n) => gatesOf(n, reviews).length > 0);
}

/** Setzt die Sperreinträge aller Schritte neu. Einträge zu fehlenden Schritten bleiben stehen: `validatePlan` lehnt sie ab. */
export function withReviewGates(nodes: readonly PlanNode[]): PlanNode[] {
  const ids = new Set(nodes.map((n) => n.id));
  const reviews = new Set(nodes.filter(isReviewNode).map((n) => n.id));
  return nodes.map((node) => {
    if (!Array.isArray(node.dependsOn) && !isReviewNode(node)) return node;
    const lost = (node.dependsOn ?? []).filter((d) => isReviewGate(d) && !ids.has(d.slice(REVIEW_GATE.length)));
    return { ...node, dependsOn: [...planDependencies(node), ...gatesOf(node, reviews), ...lost] };
  });
}

/** Alle Schritte, auf denen ein Prüfschritt aufbaut, ohne andere Prüfschritte. Reihenfolge wie im Plan. */
export function reviewedNodes(nodes: readonly PlanNode[], reviewID: string): PlanNode[] {
  const byID = new Map(nodes.map((n) => [n.id, n]));
  const seen = new Set<string>([reviewID]);
  const open = [reviewID];
  while (open.length) {
    const node = byID.get(open.pop()!);
    for (const d of node ? planDependencies(node) : []) {
      if (seen.has(d)) continue;
      seen.add(d);
      open.push(d);
    }
  }
  return nodes.filter((n) => n.id !== reviewID && seen.has(n.id) && !isReviewNode(n));
}

const criteriaTitles = (node: PlanNode): string[] =>
  [...new Set((Array.isArray(node.acceptance) ? node.acceptance : []).filter((a) => typeof a === "string").map((a) => a.trim()).filter(Boolean))];

/** Kriterien eines Prüfschritts: die der geprüften Schritte und seine eigenen für das gemeinsame Ergebnis. */
export const reviewTitles = (nodes: readonly PlanNode[], review: PlanNode): { node: PlanNode; title: string }[] =>
  [...reviewedNodes(nodes, review.id), review].flatMap((node) => criteriaTitles(node).map((title) => ({ node, title })));

/** Fehler der Prüfpflicht in Worten. `validatePlan` ruft das auf, auch für Entwürfe und Vorschläge. */
export function reviewErrors(nodes: readonly PlanNode[]): string[] {
  const reviews = new Set(nodes.filter(isReviewNode).map((n) => n.id));
  const errors: string[] = [];
  for (const node of nodes) {
    if (isReviewGate(node.id)) errors.push(`The id “${node.id}” is reserved.`);
    const allowed = new Set(gatesOf(node, reviews));
    for (const d of Array.isArray(node.dependsOn) ? node.dependsOn : []) {
      if (isReviewGate(d) && !allowed.has(d)) errors.push(`Step “${node.id}” waits for a review that is not in the plan.`);
    }
    if (!isReviewNode(node)) continue;
    const title = node.title || node.id;
    if (reviewedNodes(nodes, node.id).length === 0) errors.push(`The review “${title}” has no steps to check.`);
    const count = reviewTitles(nodes, node).length;
    if (count === 0) errors.push(`The review “${title}” needs at least one acceptance criterion.`);
    if (count > REVIEW_CRITERIA_MAX) errors.push(`The review “${title}” has ${count} criteria. ${REVIEW_CRITERIA_MAX} is the limit.`);
  }
  return errors;
}

/** Feste Kennung eines Kriteriums. Aus dem Inhalt, damit eine umsortierte Liste kein Urteil weiterreicht. */
export const acceptanceID = (plan: { id: string; data: Pick<AgentPlanData, "projectID" | "createdAt"> }, nodeID: string, title: string): string =>
  derivedID("acceptance", JSON.stringify([plan.data.projectID, plan.id, plan.data.createdAt, nodeID, title]));

/** Prüfauftrag, den „Los“ an den Prüflauf schreibt. */
export function reviewOrder(plan: { id: string; data: AgentPlanData }, node: PlanNode, runOf: (nodeID: string) => string): RunReview {
  const goal = plan.data.goal?.trim();
  return {
    v: 1, gate: runOf(reviewGate(node.id)), ...(goal ? { goal } : {}),
    steps: reviewedNodes(plan.data.nodes, node.id).map((n) => runOf(n.id)),
    criteria: reviewTitles(plan.data.nodes, node).map((c) => ({ id: acceptanceID(plan, c.node.id, c.title), runID: runOf(c.node.id), title: c.title })),
  };
}

/**
 * Trägt der Lauf genau die Prüfpflicht, die sein Plan nennt? Letzte Kontrolle vor dem Start: Eine ältere App kann
 * einen Entwurf ohne Sperreinträge gespeichert und gestartet haben. Rückgabe: Grund der Ablehnung.
 */
export function reviewDutyProblem(plan: { id: string; data: AgentPlanData }, run: RunData, runOf: (nodeID: string) => string): string | undefined {
  const nodes = readableNodes(plan.data.nodes);
  const node = nodes.find((n) => n.id === run.planNodeID);
  if (!node) return run.review === undefined ? undefined : "This review is not part of its plan.";
  const reviews = new Set(nodes.filter(isReviewNode).map((n) => n.id));
  const needed = [...planDependencies(node).filter((d) => reviews.has(d)), ...gatesOf(node, reviews)].map(runOf);
  const held = new Set<unknown>(Array.isArray(run.dependsOn) ? run.dependsOn : []);
  if (needed.some((id) => !held.has(id))) return "This step was started without the review its plan requires.";
  if (!isReviewNode(node)) return run.review === undefined ? undefined : "This step is not a review in its plan.";
  const review = validReview(run.review);
  if (!review) return "The review order of this step can't be read.";
  const { v, gate, goal, steps, criteria } = review;
  const order = { v, gate, ...(goal === undefined ? {} : { goal }), steps, criteria };
  return canonicalEqual(order, reviewOrder(plan, node, runOf)) ? undefined : "The plan changed after this review was ordered.";
}

// MARK: Lauf

const isText = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isTextList = (v: unknown): v is string[] => Array.isArray(v) && v.every(isText) && new Set(v).size === v.length;

/** Prüfauftrag aus einem abgeglichenen Record. Unlesbares gilt als fehlend, nie als Freigabe. */
export function validReview(value: unknown): RunReview | undefined {
  if (!isObject(value) || value["v"] !== 1 || !isText(value["gate"])) return undefined;
  if (value["goal"] !== undefined && typeof value["goal"] !== "string") return undefined;
  const { steps, criteria } = value;
  if (!isTextList(steps) || steps.length === 0 || !Array.isArray(criteria) || criteria.length === 0) return undefined;
  if (!criteria.every((c) => isObject(c) && isText(c["id"]) && isText(c["runID"]) && isText(c["title"]))) return undefined;
  if (!isTextList(criteria.map((c: ReviewCriterion) => c.id))) return undefined;
  return value as RunReview;
}

const isCall = (v: unknown): v is ReviewCall => isObject(v) && isText(v["runID"]) && isText(v["id"]);

/** Aufgezeichnete Befehle, jeder einmal und nur aus Läufen, die auch als Beleg genannt sind. */
function isCallList(value: unknown, evidence: readonly string[]): boolean {
  if (!Array.isArray(value)) return false;
  const calls: unknown[] = value;
  return calls.every(isCall) && calls.every((c) => evidence.includes(c.runID))
    && new Set(calls.map((c) => JSON.stringify([c.runID, c.id]))).size === calls.length;
}

function isItem(value: unknown, review: RunReview): value is ReviewItem {
  if (!isObject(value) || !isText(value["id"])) return false;
  const { verdict, reason, evidence, basis, calls, commit } = value;
  if (verdict !== "met" && verdict !== "rework" && verdict !== "unclear") return false;
  if (typeof reason !== "string" || !reason.trim() || reason.length > REVIEW_REASON_MAX) return false;
  if (!isTextList(evidence) || !evidence.every((id) => review.steps.includes(id))) return false;
  if ((basis !== undefined && !isText(basis)) || (commit !== undefined && !isText(commit))) return false;
  return calls === undefined || isCallList(calls, evidence);
}

/**
 * Gespeichertes Urteil zu diesem Auftrag, so streng gelesen wie die Antwort des Prüfers: jedes Kriterium genau einmal,
 * mit Grund und mit Belegen aus geprüften Schritten. Doppelte, fehlende oder fremde Kriterien ergeben kein Urteil.
 */
export function validOutcome(value: unknown, review: RunReview): ReviewOutcome | undefined {
  if (!isObject(value) || !isText(value["key"]) || !Number.isFinite(value["at"]) || !Array.isArray(value["items"])) return undefined;
  const items: unknown[] = value["items"];
  if (items.length !== review.criteria.length || !items.every((i): i is ReviewItem => isItem(i, review))) return undefined;
  return review.criteria.every((c) => items.some((i) => i.id === c.id)) ? value as unknown as ReviewOutcome : undefined;
}

const attempt = (d: RunData): [number, number] => [d.retryCount ?? 0, d.autoRetries ?? 0];
const noResult = (d: RunData): boolean => typeof d.result !== "string" || !d.result.trim() || d.result.trim() === "Done";
export const hasReviewableResult = (d: RunData): boolean => d.status === "done" && !noResult(d);

/**
 * Kennung des geprüften Stands: Auftrag, Plan, Prüfer, Kriterien und je Schritt Versuch, Autor, vollständiges Ergebnis
 * und Nachweise. `undefined`, solange ein Schritt fehlt oder nicht fertig ist.
 */
export function reviewKey(run: RunData, runs: RunLookup): string | undefined {
  const review = validReview(run.review);
  if (!review) return undefined;
  const steps: unknown[] = [];
  for (const id of review.steps) {
    const d = runs.get(id)?.data;
    if (!d || d.status !== "done") return undefined;
    const receipts = validReceipts(d.receipts).map((r) => [r.id, r.command, r.output, r.ok, r.cut === true, r.changed === true]);
    steps.push([id, ...attempt(d), d.agentID, d.title, d.instructions, d.result, receipts]);
  }
  const criteria = review.criteria.map((c) => [c.id, c.runID, c.title]);
  return derivedID("plan-review", JSON.stringify([run.projectID, run.taskID, run.planID, run.agentID, review.goal, criteria, steps]));
}

/** Warum dieser Agent das gemeinsame Ergebnis nicht prüfen darf. */
export function reviewerProblem(reviewerID: string, authorIDs: Iterable<string>): string | undefined {
  if (reviewerID === MAIN_AGENT_ID) return "The main agent hands out the work, so it can't review it independently.";
  return new Set(authorIDs).has(reviewerID) ? "The reviewer worked on a step it would have to check." : undefined;
}

/** Alle Agenten, die an den geprüften Schritten gearbeitet haben, auch in weitergegebenen Teilaufträgen. */
export function reviewAuthors(review: RunReview, runs: Iterable<Rec<RunData>>): Set<string> {
  const all = [...runs];
  const involved = new Set(review.steps);
  const children = new Map<string, Rec<RunData>[]>();
  for (const r of all) {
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
  return new Set(all.filter((r) => involved.has(r.id)).map((r) => r.data.agentID));
}

const decide = (state: ReviewState, reason: string, items: ReviewItem[] = [], steps: string[] = []): ReviewDecision => ({ state, reason, items, steps });
const text = (v: unknown): string => typeof v === "string" ? v.trim() : "";

/** Schritte, die ein negatives Urteil trifft: der Schritt des Kriteriums, beim gemeinsamen Ergebnis die belegten. */
function reworkSteps(review: RunReview, items: readonly ReviewItem[]): string[] {
  const owner = new Map(review.criteria.map((c) => [c.id, c.runID]));
  const hit = new Set(items.filter((i) => i.verdict === "rework")
    .flatMap((i) => review.steps.includes(owner.get(i.id) ?? "") ? [owner.get(i.id)!] : i.evidence));
  return review.steps.filter((id) => hit.has(id));
}

/** Was einem Urteil zum Beleg fehlt. „Nacharbeit“ am gemeinsamen Ergebnis braucht einen benannten Schritt. */
function itemProblem(review: RunReview, item: ReviewItem, runs: RunLookup): string | undefined {
  const missing = "No usable evidence was cited.";
  if (item.verdict === "unclear") return undefined;
  if (item.verdict === "rework") {
    const owner = review.criteria.find((c) => c.id === item.id)?.runID ?? "";
    return review.steps.includes(owner) || item.evidence.length > 0 ? undefined : missing;
  }
  const shown = (id: string): boolean => {
    const d = runs.get(id)?.data;
    return d !== undefined && hasReviewableResult(d);
  };
  return item.evidence.length > 0 && item.evidence.every(shown) ? proofProblem(item, runs) : missing;
}

/** Ein Urteil, dessen Beleg Based nicht bestätigen kann, wird „unklar“. Gilt beim Lesen der Antwort und jeder Entscheidung. */
export function provenItem(review: RunReview, item: ReviewItem, runs: RunLookup): ReviewItem {
  const problem = itemProblem(review, item, runs);
  return problem ? { ...item, verdict: "unclear", reason: `${problem} ${item.reason}`.slice(0, REVIEW_REASON_MAX) } : item;
}

/** Entscheidung über das gespeicherte Urteil. Setzt voraus, dass Stand, Prüfer und Vollständigkeit schon kontrolliert sind. */
function judge(review: RunReview, items: readonly ReviewItem[], runs: RunLookup): ReviewDecision {
  const judged = review.criteria.flatMap((c) => items.filter((i) => i.id === c.id)).map((i) => provenItem(review, i, runs));
  const count = (verdict: ReviewVerdict): number => judged.filter((i) => i.verdict === verdict).length;
  const total = `${count("met")} of ${judged.length} criteria met`;
  if (count("rework")) return decide("rework", `${total}, ${count("rework")} ${count("rework") === 1 ? "needs" : "need"} rework.`, judged, reworkSteps(review, judged));
  if (count("unclear")) return decide("unclear", `${total}, ${count("unclear")} unclear.`, judged);
  return decide("released", `${total}.`, judged);
}

/** Die eine Entscheidung über einen Prüflauf. Alles, was nicht eindeutig erfüllt ist, sperrt. */
export function reviewDecision(run: Rec<RunData>, runs: RunLookup): ReviewDecision {
  const d = run.data;
  const review = validReview(d.review);
  if (!review) return decide("manual", "The review order can't be read. Check the result yourself.");
  if (d.status === "queued" || d.status === "running" || d.status === "needsYou") return decide("waiting", "The independent review is still open.");
  if (d.status !== "done") return decide("manual", text(d.result) || "The independent review didn't finish.");
  const outcome = validOutcome(review.outcome, review);
  if (!outcome) return decide("manual", text(review.problem) || "The review ended without a verdict per criterion.");
  const authors: string[] = [];
  for (const id of review.steps) {
    const step = runs.get(id);
    if (!step) return decide("manual", "A reviewed step is missing.");
    authors.push(step.data.agentID);
  }
  const dependent = reviewerProblem(d.agentID, runs.values ? reviewAuthors(review, runs.values()) : authors);
  if (dependent) return decide("manual", dependent);
  if (outcome.key !== reviewKey(d, runs)) return decide("stale", "The work changed after the review.");
  return judge(review, outcome.items, runs);
}

// MARK: Kanten

export type DependencyState = "ready" | "waiting" | "blocked";

/** Zustand einer Kante. `graph.ts` und `claimRun` fragen nur hier. */
export function dependencyEdge(run: RunData, dependency: unknown, runs: RunLookup): DependencyState {
  if (typeof dependency !== "string") return "blocked";
  const dep = runs.get(dependency);
  if (!dep) return holdsGate(run, dependency, runs) ? "ready" : "blocked";
  const { status } = dep.data;
  if (status === "failed" || status === "cancelled") return "blocked";
  if (status !== "done") return "waiting";
  if (dep.data.review === undefined) return "ready";
  const { state } = reviewDecision(dep, runs);
  return state === "released" ? "ready" : state === "waiting" ? "waiting" : "blocked";
}

/** Gehört der Sperreintrag zu diesem Prüflauf oder zu einem Prüflauf, auf den der Schritt wartet? Dann entscheidet dessen eigene Kante. */
function holdsGate(run: RunData, gate: string, runs: RunLookup): boolean {
  if (validReview(run.review)?.gate === gate) return true;
  const deps: unknown[] = Array.isArray(run.dependsOn) ? run.dependsOn : [];
  return deps.some((id) => typeof id === "string" && validReview(runs.get(id)?.data.review)?.gate === gate);
}

/** Vorgänger eines Laufs ohne Sperreinträge, für Anzeigen. */
export function runDependencies(run: RunData, runs: RunLookup): string[] {
  const deps = Array.isArray(run.dependsOn) ? run.dependsOn.filter((d): d is string => typeof d === "string") : [];
  return deps.filter((d) => runs.get(d) !== undefined || !holdsGate(run, d, runs));
}

/** Warum ein fertiger Prüflauf diesen Schritt noch nicht freigibt. `undefined`, wenn keine Prüfung ihn hält. */
export function reviewHold(run: RunData, runs: RunLookup): string | undefined {
  for (const id of runDependencies(run, runs)) {
    const dep = runs.get(id);
    if (!dep || dep.data.review === undefined || dep.data.status !== "done") continue;
    const { state, reason } = reviewDecision(dep, runs);
    if (state !== "released") return reason;
  }
  return undefined;
}

const itemStamp = (i: ReviewItem): unknown[] =>
  [i.id, i.verdict, i.reason, i.evidence, i.basis ?? null, (i.calls ?? []).map((c) => [c.runID, c.id]), i.commit ?? null];

/**
 * Kennung der Entscheidung, die ein Mensch vor sich hat: Versuch, geprüfter und jetziger Stand, jedes einzelne Urteil
 * mit Grund und Beleg. Nacharbeit und neue Prüfung gelten nur dafür, auch wenn die Bitte von einem anderen Gerät kommt:
 * ein inzwischen anderes Urteil löst nichts aus, dieselbe Bitte nichts ein zweites Mal.
 */
export function reviewStamp(run: Rec<RunData>, runs: RunLookup): string {
  const { state } = reviewDecision(run, runs);
  const review = validReview(run.data.review);
  const outcome = review && validOutcome(review.outcome, review);
  return derivedID("plan-review-seen", JSON.stringify([
    run.id, ...attempt(run.data), run.data.status, state, text(review?.problem), reviewKey(run.data, runs) ?? null,
    outcome ? [outcome.key, outcome.at, outcome.items.map(itemStamp)] : null,
  ]));
}
