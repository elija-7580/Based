// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Gemeinsamer Aufbau für die Tests der unabhängigen Prüfung: zwei Autoren, ein Prüfer, ein Folgeschritt und ein
// Zweig, den die Prüfung nicht betrifft.
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import {
  AgentStore, fromMs, reviewDecision, RUN_TYPE, runsByID, startableRuns, updateRecord,
  type PlanNode, type ReviewBasis, type ReviewDecision, type ReviewItem, type ReviewVerdict, type RunData, type RunPatch,
} from "../src/index.js";

const START = Date.UTC(2026, 11, 11, 8);

export type StepID = "data" | "text" | "side" | "check" | "publish";

/** `basis: null` lässt die Angabe weg, wie ein Prüfer, der die Art des Belegs nicht nennt. */
export interface GivenVerdict { verdict?: ReviewVerdict; reason?: string; evidence?: string[]; basis?: ReviewBasis | null; commit?: string }

/** Antwort des Prüfers: Kriterium 1 gehört zu den Daten, 2 zum Bericht, 3 zum gemeinsamen Ergebnis. */
export function answer(given: readonly GivenVerdict[] = [{}, {}, {}]): string {
  const evidence = [["s1"], ["s2"], ["s1", "s2"]];
  return JSON.stringify({ criteria: given.map((g, i) => ({
    id: `c${i + 1}`, verdict: g.verdict ?? "met", reason: g.reason ?? "The cited result shows it.", evidence: g.evidence ?? evidence[i] ?? [],
    ...(g.basis === null ? {} : { basis: g.basis ?? "text" }), ...(g.commit ? { commit: g.commit } : {}),
  })) });
}

export const MET = answer();
export const REWORK_TEXT = answer([{}, { verdict: "rework", reason: "The northern region is missing." }, {}]);

export function device(node = "a") {
  const clock = { ms: START };
  const store = new WorkspaceStore({ node, persistence: new MemoryPersistence(), now: () => fromMs(clock.ms += 1) });
  return { clock, store, agents: new AgentStore(store, () => clock.ms) };
}

export function planNodes(ids: { researcher: string; writer: string; reviewer: string }): PlanNode[] {
  return [
    { id: "data", title: "Collect figures", agentID: ids.researcher, acceptance: ["Every figure names its source"] },
    { id: "text", title: "Write the report", agentID: ids.writer, acceptance: ["The report covers all three regions"] },
    { id: "side", title: "Archive sources", agentID: ids.writer, dependsOn: ["data"] },
    { id: "check", title: "Final review", agentID: ids.reviewer, review: true, dependsOn: ["data", "text"], acceptance: ["Figures and report agree"] },
    { id: "publish", title: "Prepare the handout", agentID: ids.writer, dependsOn: ["check"] },
  ];
}

export function team(d = device()) {
  const { agents } = d;
  const project = agents.createProject("Studio", { createLead: true });
  const researcher = agents.createAgent({ name: "Researcher" }).id;
  const writer = agents.createAgent({ name: "Writer" }).id;
  const reviewer = agents.createAgent({ name: "Reviewer" }).id;
  return { ...d, project, ids: { researcher, writer, reviewer } };
}

/** Gestarteter Plan. `run(…)` liefert die Lauf-Kennung eines Schritts. */
export function startedPlan(d = team(), budgetEUR?: number) {
  const { agents, project, ids } = d;
  const draft = agents.createPlan({ name: "Report", goal: "A report on three regions", projectID: project.id, nodes: planNodes(ids), ...(budgetEUR ? { budgetEUR } : {}) });
  const plan = agents.startPlan(draft.id);
  const run = (id: StepID): string => plan.data.nodes.find((n) => n.id === id)!.runID!;
  return { ...d, planID: plan.id, run, ...actions(agents, run) };
}

/** Ein Lauf ändert sich am Store vorbei, zum Beispiel durch eine andere App oder ein anderes Gerät. */
export function changeRun(store: WorkspaceStore, runID: string, change: (data: RunData) => void): void {
  store.transact("Changed elsewhere", (tx) => updateRecord<RunData>(tx, RUN_TYPE, runID, change));
}

/** Das gespeicherte Urteil ändert sich, ohne dass ein Prüflauf geantwortet hat. `change` darf auch Unlesbares liefern. */
export function changeItems(store: WorkspaceStore, reviewID: string, change: (items: readonly ReviewItem[]) => unknown[]): void {
  changeRun(store, reviewID, (d) => {
    if (d.review?.outcome) d.review.outcome.items = change(d.review.outcome.items) as ReviewItem[];
  });
}

export function actions(agents: AgentStore, run: (id: StepID) => string) {
  const data = (id: StepID) => agents.run(run(id))!.data;
  const claim = (id: StepID, owner = "mac"): boolean => agents.claimRun(run(id), owner);
  const end = (id: StepID, patch: RunPatch): void => { agents.updateRun(run(id), { lease: null, ...patch }); };
  const finish = (id: StepID, result: string): void => end(id, { status: "done", result });
  const work = (): void => {
    finish("data", "41, 17 and 23 visitors. Source: counter log.");
    finish("text", "The report names the south, the west and the north.");
  };
  /** Prüflauf beginnen und mit genau dieser Antwort beenden. */
  const review = (text = MET): void => {
    if (!claim("check")) throw new Error(data("check").result ?? "The review didn't start.");
    end("check", { status: "done", result: text.slice(0, 200), reviewAnswer: text });
  };
  const decision = (): ReviewDecision => reviewDecision(agents.run(run("check"))!, runsByID(agents.runs()));
  const startable = (): string[] => startableRuns(agents.runs()).map((r) => r.data.planNodeID ?? "");
  return { data, claim, end, finish, work, review, decision, startable };
}
