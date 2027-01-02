// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Nur für Unit-Tests: ein Projektplan mit unabhängiger Prüfung im echten Store, bedient über denselben Weg wie der Worker.
// Zwei Autoren, ein Prüfer, ein Folgeschritt.
import { AgentStore, type PlanNode, type ReviewVerdict, type RunPatch } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { flushSync } from "react-dom";
import { AgentHost, type AgentAction } from "../worker/agents.js";
import type { ShellState, StoreClient } from "../worker/client.js";

export type ReviewStep = "data" | "text" | "check" | "publish";

export interface GivenVerdict {
  verdict?: ReviewVerdict;
  reason?: string;
}

/** Antwort des Prüfers: Kriterium 1 gehört zu den Zahlen, 2 zum Bericht, 3 zum gemeinsamen Ergebnis. */
export function reviewAnswer(given: readonly GivenVerdict[] = [{}, {}, {}]): string {
  const evidence = [["s1"], ["s2"], ["s1", "s2"]];
  return JSON.stringify({ criteria: given.map((g, i) => ({
    id: `c${i + 1}`, verdict: g.verdict ?? "met", reason: g.reason ?? "The cited result shows it.", evidence: evidence[i] ?? [], basis: "text",
  })) });
}

export const NORTH_MISSING = reviewAnswer([{}, { verdict: "rework", reason: "The northern region is missing." }, {}]);

export interface ReviewTeam {
  researcher: string;
  writer: string;
  reviewer: string;
}

export function reviewNodes({ researcher, writer, reviewer }: ReviewTeam): PlanNode[] {
  return [
    { id: "data", title: "Collect figures", agentID: researcher, acceptance: ["Every figure names its source"] },
    { id: "text", title: "Write the report", agentID: writer, acceptance: ["The report covers all three regions"] },
    { id: "check", title: "Final review", agentID: reviewer, review: true, dependsOn: ["data", "text"], acceptance: ["Figures and report agree"] },
    { id: "publish", title: "Prepare the handout", agentID: writer, dependsOn: ["check"] },
  ];
}

/** Store, Worker-Weg und ein Client, dessen Stand wie in der App zwischen zwei Änderungen derselbe bleibt. */
export function reviewedPlan() {
  const workspace = new WorkspaceStore({ node: "web", persistence: new MemoryPersistence() });
  const host = new AgentHost(workspace);
  const store = new AgentStore(workspace);
  const project = store.createProject("Studio", { createLead: true });
  const ids: ReviewTeam = {
    researcher: store.createAgent({ name: "Researcher" }).id, writer: store.createAgent({ name: "Writer" }).id, reviewer: store.createAgent({ name: "Reviewer" }).id,
  };
  const planID = store.createPlan({ name: "Report", goal: "A report on three regions", projectID: project.id, nodes: reviewNodes(ids) }).id;

  const shell = (): ShellState => ({ ready: true, titles: new Map(), outline: undefined, agents: store.snapshot(), status: { state: "local", persistent: true, canUndo: false, canRedo: false } });
  let state = shell();
  const listeners = new Set<() => void>();
  const show = (patch: Partial<ShellState> = {}): void => {
    state = { ...shell(), ...patch };
    flushSync(() => { for (const listener of listeners) listener(); });
  };
  const sent: AgentAction[] = [];
  const client = {
    getState: () => state,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    agents: async (action: AgentAction) => {
      sent.push(action);
      const out = await host.handle(action);
      show();
      return out;
    },
  } as unknown as StoreClient;

  const run = (id: ReviewStep): string => store.plan(planID)!.data.nodes.find((n) => n.id === id)!.runID!;
  const end = (id: ReviewStep, patch: RunPatch): void => { store.updateRun(run(id), { lease: null, ...patch }); show(); };
  const start = (): void => { store.startPlan(planID); show(); };
  const work = (): void => {
    end("data", { status: "done", result: "41, 17 and 23 visitors. Source: counter log." });
    end("text", { status: "done", result: "The report names the south and the west." });
  };
  const review = (text = reviewAnswer()): void => {
    if (!store.claimRun(run("check"), "local")) throw new Error("The review didn't start.");
    end("check", { status: "done", result: text.slice(0, 200), reviewAnswer: text });
  };
  return { store, project, planID, ids, client, sent, show, run, end, start, work, review, dispose: () => host.dispose() };
}
