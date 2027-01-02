// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Agenten-Graph (11.12.2026): Läufe hängen voneinander ab (`dependsOn`), stehen in Wellen (`wave`) und haben eine
// Rolle (`role`). Ein Plan (`agentPlan`) beschreibt Knoten und Kanten, bevor Läufe entstehen; „Los“ legt je Knoten
// einen Lauf an. Hier steht nur reine Rechnung (keine Records schreiben): Wellen, Prüfung, Bereitschaft, Kontext.
import { dependencyEdge, isReviewGate, reviewDecision, reviewErrors, type DependencyState } from "./planReview.js";
import type { Rec, RunData, RunStatus } from "./records.js";

/** Neue Record-Art: ein Plan aus Knoten und Abhängigkeiten (Format wie `docs/lld/<thema>.plan.json`). */
export const PLAN_TYPE = "agentPlan";

/** Rollen im Graphen. Offene Aufzählung: unbekannte Rollen bleiben stehen und gelten wie „implementer“. */
export const AGENT_ROLES = ["orchestrator", "advisor", "implementer", "reviewer", "researcher"] as const;
export type AgentRole = (typeof AGENT_ROLES)[number];
export const isAgentRole = (r: unknown): r is AgentRole => typeof r === "string" && (AGENT_ROLES as readonly string[]).includes(r);

export interface PlanNode {
  /** Kennung im Plan (frei, z. B. „pr-1“); Läufe bekommen eine daraus abgeleitete ID. */
  id: string;
  title: string;
  instructions?: string;
  role?: string;
  /** Agent, der den Knoten ausführt; leer = Hauptagent. */
  agentID?: string;
  /** Knoten-IDs dieses Plans, die vorher fertig sein müssen. */
  dependsOn?: string[];
  /** Gewünschte Welle (ab 1); die Rechnung schiebt sie nach hinten, wenn eine Abhängigkeit später liegt. */
  wave?: number;
  packages?: string[];
  files?: string[];
  /** Woran man sieht, dass der Knoten fertig ist (Tests, Checkliste). */
  acceptance?: string[];
  /**
   * Unabhängige Prüfung (planReview.ts): Ein Agent, der keinen der Vorgänger bearbeitet hat, urteilt je Kriterium.
   * `dependsOn` trägt dazu Sperreinträge (`review:<Knoten>`); für Anzeigen `planDependencies` nehmen.
   */
  review?: true;
  /** Was der Lauf sehen soll (Seiten-IDs, Links); Welle 3 wertet es aus. */
  contextPack?: string[];
  /** Lauf, der für diesen Knoten angelegt wurde (nach „Los“). */
  runID?: string;
  [key: string]: unknown;
}

/** Gespeicherter Stand: nur, was ein Mensch entschieden hat. Fortschritt wird aus den Läufen gerechnet (`planStatus`). */
export type StoredPlanStatus = "draft" | "started" | "cancelled";

export interface AgentPlanData {
  workflow?: import("./workflows.js").ProjectWorkflowRef;
  v: 1;
  status: StoredPlanStatus;
  goal?: string;
  projectID?: string;
  nodes: PlanNode[];
  /** Obergrenze für alle Läufe des Plans (€). */
  budgetEUR?: number;
  createdAt: number;
  startedAt?: number;
  /** Auftrag (Hauptagent) oder Lauf, aus dem der Plan entstand. */
  taskID?: string;
  runID?: string;
  /** Von einem Lauf angelegt, der fremden Text gelesen hat: seine Läufe tragen denselben Vermerk (`RunData.foreign`). */
  foreign?: boolean;
  [key: string]: unknown;
}

export const PLAN_NODES_MAX = 60;

// MARK: Prüfen und Wellen

/** Fehler eines Plans in Worten (leer = in Ordnung): doppelte oder leere IDs, unbekannte Abhängigkeiten, Kreise. */
export function validatePlan(nodes: readonly PlanNode[]): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  if (nodes.length === 0) errors.push("The plan has no steps.");
  if (nodes.length > PLAN_NODES_MAX) errors.push(`A plan has at most ${PLAN_NODES_MAX} steps.`);
  for (const n of nodes) {
    if (!n.id?.trim()) errors.push("Every step needs an id.");
    else if (ids.has(n.id)) errors.push(`The id “${n.id}” is used twice.`);
    ids.add(n.id);
    if (!n.title?.trim()) errors.push(`Step “${n.id}” has no title.`);
  }
  for (const n of nodes) {
    for (const d of n.dependsOn ?? []) {
      if (d === n.id) errors.push(`Step “${n.id}” depends on itself.`);
      else if (isReviewGate(d)) continue;
      else if (!ids.has(d)) errors.push(`Step “${n.id}” depends on “${d}”, which is not in the plan.`);
    }
  }
  errors.push(...reviewErrors(nodes));
  if (errors.length === 0 && cycleIn(nodes.map((n) => ({ id: n.id, deps: n.dependsOn ?? [] })))) errors.push("The steps depend on each other in a circle.");
  return errors;
}

function cycleIn(items: readonly { id: string; deps: readonly string[] }[]): boolean {
  const deps = new Map(items.map((i) => [i.id, i.deps]));
  const state = new Map<string, 1 | 2>();
  const visit = (id: string): boolean => {
    const s = state.get(id);
    if (s === 2) return false;
    if (s === 1) return true;
    state.set(id, 1);
    for (const d of deps.get(id) ?? []) if (deps.has(d) && visit(d)) return true;
    state.set(id, 2);
    return false;
  };
  return items.some((i) => visit(i.id));
}

/**
 * Welle je Knoten (ab 1): mindestens eins nach der spätesten Abhängigkeit, sonst die gewünschte Welle. Kreise und
 * unbekannte Abhängigkeiten zählen nicht (die meldet `validatePlan`).
 */
export function computeWaves(items: readonly { id: string; dependsOn?: readonly string[] | undefined; wave?: number | undefined }[]): Map<string, number> {
  const byID = new Map(items.map((i) => [i.id, i]));
  const out = new Map<string, number>();
  const busy = new Set<string>();
  const wave = (id: string): number => {
    const known = out.get(id);
    if (known !== undefined) return known;
    const it = byID.get(id);
    if (!it || busy.has(id)) return 0;
    busy.add(id);
    let w = Number.isInteger(it.wave) && it.wave! >= 1 ? it.wave! : 1;
    for (const d of it.dependsOn ?? []) if (byID.has(d)) w = Math.max(w, wave(d) + 1);
    busy.delete(id);
    out.set(id, w);
    return w;
  };
  for (const i of items) wave(i.id);
  return out;
}

// MARK: Läufe mit Abhängigkeiten

export type { DependencyState } from "./planReview.js";

/**
 * Darf ein wartender Lauf starten? `ready`: alle Abhängigkeiten sind fertig (oder es gibt keine). `waiting`: eine
 * läuft noch. `blocked`: eine ist fehlgeschlagen, abgebrochen oder gelöscht – der Lauf wartet dann auf einen Menschen.
 * Ein Prüflauf gibt erst frei, wenn sein Urteil für den aktuellen Stand jedes Kriterium bestätigt (planReview.ts).
 */
export function dependencyState(run: RunData, byID: ReadonlyMap<string, Rec<RunData>>): DependencyState {
  const deps = run.dependsOn;
  if (!Array.isArray(deps) || deps.length === 0) return "ready";
  let waiting = false;
  for (const d of deps) {
    const edge = dependencyEdge(run, d, byID);
    if (edge === "blocked") return "blocked";
    if (edge === "waiting") waiting = true;
  }
  return waiting ? "waiting" : "ready";
}

/** Abhängigkeiten, die einen Lauf blockieren (fehlgeschlagen, abgebrochen, gelöscht, von der Prüfung nicht freigegeben). */
export function blockingRuns(run: RunData, byID: ReadonlyMap<string, Rec<RunData>>): string[] {
  return (Array.isArray(run.dependsOn) ? run.dependsOn : []).filter((d) => dependencyEdge(run, d, byID) === "blocked");
}

export const runsByID = (runs: readonly Rec<RunData>[]) => new Map(runs.map((r) => [r.id, r]));

/** Bei gleicher Priorität zuerst den ältesten Lauf. Unbekannte Prioritäten behandeln wir wie die Vorgabe. */
export function startableRuns(runs: readonly Rec<RunData>[]): Rec<RunData>[] {
  const byID = runsByID(runs);
  const rank = ({ data }: Rec<RunData>) => data.priority === "high" ? 0 : data.priority === "low" ? 2 : 1;
  return runs
    .filter((r) => r.data.status === "queued" && !r.data.paused && (r.data.kind as string) !== "request" && r.data.external !== true && dependencyState(r.data, byID) === "ready")
    .sort((a, b) => rank(a) - rank(b) || a.data.startedAt - b.data.startedAt);
}

/** Ergebnisse der Abhängigkeiten als Text für den Lauf (leer, wenn er keine hat). */
export function dependencyContext(run: RunData, byID: ReadonlyMap<string, Rec<RunData>>): string {
  const deps = Array.isArray(run.dependsOn) ? run.dependsOn : [];
  const lines = deps.map((d) => byID.get(d)).filter((r): r is Rec<RunData> => !!r).map((r) => `- ${r.data.title || r.name}: ${(r.data.result ?? "").trim() || "(no result)"}`);
  const role = typeof run.role === "string" && run.role && run.role !== "watcher" ? `Your role in this plan: ${run.role}.${ROLE_HINT[run.role] ? " " + ROLE_HINT[run.role] : ""}` : "";
  return [role, lines.length ? "Steps this one builds on are finished. Their results:\n" + lines.join("\n") : ""].filter(Boolean).join("\n");
}

const ROLE_HINT: Record<string, string> = {
  orchestrator: "Split the work, hand out parts and keep the plan on track; do not do the parts yourself.",
  advisor: "Read the results of the others and judge them against the goal; do not change content yourself.",
  implementer: "Do exactly this step and say briefly what you changed.",
  reviewer: "Check the result of the steps before you; only read, do not change content. Say plainly whether it is good enough and what is missing.",
  researcher: "Find and check sources; report what you found with links. Do not change content.",
};

/**
 * Rollen-Rechte: Prüfer, Advisor und Rechercheure ändern nichts. Ihr Lauf geht in den Plan-Modus – Schreibschritte
 * werden nur gesammelt und stehen im Ergebnis, statt ausgeführt zu werden.
 */
export const READ_ONLY_ROLES: readonly string[] = ["advisor", "reviewer", "researcher", "watcher"];
export const isReadOnlyRole = (role: unknown) => typeof role === "string" && READ_ONLY_ROLES.includes(role);

// MARK: Graph für die Ansicht

export interface GraphNode {
  id: string;
  title: string;
  status: RunStatus;
  role?: string;
  agentID: string;
  wave: number;
  costEUR: number;
  dependsOn: string[];
  state: DependencyState;
}

export interface GraphWave {
  wave: number;
  nodes: GraphNode[];
  costEUR: number;
}

/** Läufe als Graph: Spalten = Wellen (gespeichert oder aus `dependsOn` gerechnet), Kanten = Abhängigkeiten im Ausschnitt. */
export function runGraph(runs: readonly Rec<RunData>[]): GraphWave[] {
  const ids = new Set(runs.map((r) => r.id));
  const byID = runsByID(runs);
  const waves = computeWaves(runs.map((r) => ({ id: r.id, dependsOn: (Array.isArray(r.data.dependsOn) ? r.data.dependsOn : []).filter((d) => ids.has(d)), wave: typeof r.data.wave === "number" ? r.data.wave : undefined })));
  const cols = new Map<number, GraphWave>();
  for (const r of [...runs].sort((a, b) => a.data.startedAt - b.data.startedAt)) {
    const w = waves.get(r.id) ?? 1;
    const col = cols.get(w) ?? { wave: w, nodes: [], costEUR: 0 };
    col.nodes.push({
      id: r.id, title: r.data.title || r.name, status: r.data.status, agentID: r.data.agentID, wave: w, costEUR: r.data.costEUR ?? 0,
      ...(typeof r.data.role === "string" ? { role: r.data.role } : {}),
      dependsOn: (Array.isArray(r.data.dependsOn) ? r.data.dependsOn : []).filter((d) => ids.has(d)),
      state: dependencyState(r.data, byID),
    });
    col.costEUR += r.data.costEUR ?? 0;
    cols.set(w, col);
  }
  return [...cols.values()].sort((a, b) => a.wave - b.wave);
}

// MARK: Budget je Plan

export interface PlanBudget {
  spentEUR: number;
  budgetEUR?: number;
  /** `low`: ab 80 % laufen weitere Schritte auf dem Low-Modell; `stop`: Budget aufgebraucht, keine neuen Schritte. */
  level: "ok" | "low" | "stop";
}

/** Kosten aller Läufe eines Plans gegen sein Budget (ohne Budget immer „ok“). */
export function planBudget(planID: string, budgetEUR: number | undefined, runs: readonly Rec<RunData>[]): PlanBudget {
  const spentEUR = runs.filter((r) => r.data.planID === planID).reduce((s, r) => s + (r.data.costEUR ?? 0), 0);
  if (budgetEUR === undefined || !(budgetEUR > 0)) return { spentEUR, level: "ok" };
  return { spentEUR, budgetEUR, level: spentEUR >= budgetEUR ? "stop" : spentEUR >= 0.8 * budgetEUR ? "low" : "ok" };
}

/** Plan-Budgets für den Runner: Plan-ID → Stand. */
export function planBudgets(plans: readonly Rec<AgentPlanData>[], runs: readonly Rec<RunData>[]): Map<string, PlanBudget> {
  // Einmal durch die Läufe statt einmal je Plan: gestartete Pläne und fertige Läufe bleiben für immer stehen.
  const byPlan = new Map<string, Rec<RunData>[]>(plans.map((p) => [p.id, []]));
  for (const r of runs) if (r.data.planID) byPlan.get(r.data.planID)?.push(r);
  return new Map(plans.map((p) => [p.id, planBudget(p.id, p.data.budgetEUR, byPlan.get(p.id)!)]));
}

// MARK: Vorlagen

export interface PlanTemplate {
  id: string;
  name: string;
  description: string;
  /** Knoten mit dem Platzhalter `{goal}` in Titel und Anweisungen. */
  nodes: PlanNode[];
}

/** Eingebaute Vorlagen (Ideenpapier 11.12.2026): ein Plan mit Platzhaltern, nichts weiter. */
export const PLAN_TEMPLATES: readonly PlanTemplate[] = [
  {
    id: "feature", name: "Build a feature", description: "Outline, detailed design, two parts in parallel, review, summary.",
    nodes: [
      { id: "outline", title: "Outline", role: "researcher", instructions: "Write a one-page outline for: {goal}. Goal, users, limits, what is out of scope." },
      { id: "design", title: "Detailed design", role: "implementer", dependsOn: ["outline"], instructions: "From the outline, write the detailed design for: {goal}. Data, steps, screens, tests. Split the work into two independent parts A and B." },
      { id: "part-a", title: "Part A", role: "implementer", dependsOn: ["design"], instructions: "Do part A of the design for: {goal}." },
      { id: "part-b", title: "Part B", role: "implementer", dependsOn: ["design"], instructions: "Do part B of the design for: {goal}." },
      { id: "review", title: "Review", role: "reviewer", dependsOn: ["part-a", "part-b"], instructions: "Check parts A and B against the design for: {goal}. Say plainly what is missing." },
      { id: "summary", title: "Summary", role: "advisor", dependsOn: ["review"], instructions: "Sum up in five lines what was done for: {goal}, and what is still open." },
    ],
  },
  {
    id: "research", name: "Research", description: "Three researchers in parallel, one advisor sums up.",
    nodes: [
      { id: "r1", title: "Sources", role: "researcher", instructions: "Find and check the most reliable sources on: {goal}." },
      { id: "r2", title: "Options", role: "researcher", instructions: "List the main options or positions on: {goal}, with pros and cons." },
      { id: "r3", title: "Recent changes", role: "researcher", instructions: "Find what changed recently about: {goal}, with dates and links." },
      { id: "sum", title: "Summary", role: "advisor", dependsOn: ["r1", "r2", "r3"], instructions: "Combine the three findings on: {goal} into one short answer with a recommendation." },
    ],
  },
  {
    id: "inbox", name: "Work through the inbox", description: "Sort, answer what is simple, prepare the rest, report.",
    nodes: [
      { id: "sort", title: "Sort", role: "researcher", instructions: "Read the open notifications and tasks ({goal}). Group them: simple, needs work, can wait." },
      { id: "simple", title: "Handle simple ones", role: "implementer", dependsOn: ["sort"], instructions: "Handle the simple items from the sorting ({goal})." },
      { id: "prepare", title: "Prepare the rest", role: "implementer", dependsOn: ["sort"], instructions: "For each item that needs work ({goal}), prepare a draft or a next step." },
      { id: "report", title: "Report", role: "advisor", dependsOn: ["simple", "prepare"], instructions: "Report in five lines what was handled and what needs the user ({goal})." },
    ],
  },
];

/** Knoten einer Vorlage mit eingesetztem Ziel. `undefined`, wenn es die Vorlage nicht gibt. */
export function planFromTemplate(templateID: string, goal: string): PlanNode[] | undefined {
  const t = PLAN_TEMPLATES.find((x) => x.id === templateID);
  if (!t) return undefined;
  const fill = (v: string | undefined) => (v === undefined ? undefined : v.split("{goal}").join(goal.trim() || "the goal"));
  return t.nodes.map((n) => ({ ...n, title: fill(n.title)!, ...(n.instructions ? { instructions: fill(n.instructions)! } : {}), ...(n.dependsOn ? { dependsOn: [...n.dependsOn] } : {}) }));
}

// MARK: Stand eines Plans

export type AgentPlanStatus = "draft" | "running" | "needsYou" | "done" | "failed" | "cancelled";

export interface PlanProgress {
  status: AgentPlanStatus;
  total: number;
  done: number;
  costEUR: number;
  /** Knoten-IDs, deren Lauf auf einen Menschen wartet (Freigabe oder blockiert durch einen Fehler). */
  needsYou: string[];
  /** Budget des Plans aufgebraucht: wartende Schritte starten nicht, bis das Budget erhöht wird. */
  budgetStop?: boolean;
}

const failedLike = (s: RunStatus) => s === "failed" || s === "cancelled";

/** Fortschritt aus den Läufen der Knoten. Fehlgeschlagen heißt: ein Lauf ist fehlgeschlagen und nichts läuft mehr. */
export function planProgress(plan: AgentPlanData, runs: readonly Rec<RunData>[]): PlanProgress {
  const byID = runsByID(runs);
  const nodeRuns = plan.nodes.map((n) => ({ n, r: n.runID ? byID.get(n.runID) : undefined }));
  const total = plan.nodes.length;
  const done = nodeRuns.filter((x) => x.r?.data.status === "done").length;
  const costEUR = nodeRuns.reduce((s, x) => s + (x.r?.data.costEUR ?? 0), 0);
  // Ein fertiger Prüflauf ohne Freigabe ist kein fertiger Plan: Nacharbeit oder eigene Prüfung stehen aus.
  const unconfirmed = new Set(nodeRuns.filter(({ r }) => r?.data.status === "done" && r.data.review !== undefined && reviewDecision(r, byID).state !== "released").map(({ n }) => n.id));
  const needsYou = nodeRuns.filter((x) => x.r && (unconfirmed.has(x.n.id) || x.r.data.status === "needsYou" || (x.r.data.status === "queued" && dependencyState(x.r.data, byID) === "blocked"))).map((x) => x.n.id);
  const base = { total, done, costEUR, needsYou };
  if (plan.status === "draft") return { ...base, status: "draft" };
  if (plan.status === "cancelled") return { ...base, status: "cancelled" };
  if (done === total) return { ...base, status: unconfirmed.size ? "needsYou" : "done" };
  // A queued grandchild of a blocked step is waiting, but cannot make progress on its own.
  const running = nodeRuns.some(({ r }) => r?.data.status === "running");
  const ready = nodeRuns.some(({ r }) => r?.data.status === "queued" && dependencyState(r.data, byID) === "ready");
  if (!running && !ready && unconfirmed.size) return { ...base, status: "needsYou" };
  if (!running && ready && plan.budgetEUR !== undefined && plan.budgetEUR > 0 && costEUR >= plan.budgetEUR) {
    return { ...base, status: "needsYou", budgetStop: true };
  }
  if (!running && !ready && !nodeRuns.some(({ r }) => r?.data.status === "needsYou")
    && (needsYou.length || nodeRuns.some(({ r }) => r && failedLike(r.data.status)))) return { ...base, status: "failed" };
  if (needsYou.length) return { ...base, status: "needsYou" };
  return { ...base, status: "running" };
}
