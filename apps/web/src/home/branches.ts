// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { agentName, runActorName, MAIN_AGENT_ID, resultLine, type AgentSnapshot } from "@based/brain";
import { approvalText, type HomeItem, type HomeList } from "@based/brain/home";

export interface ProjectBranch {
  id: string;
  name: string;
  status: string;
  detail: string;
  direction: "in" | "out" | "idle";
  priority: number;
  at: number;
  steps: { key: string; detail: string; status: string }[];
}

// Each project appears once. A decision wins over concurrent work, working steps over queued ones.
// Names are display text only. Never associate a task, file or person by a matching title.
export function projectFlow(snap: AgentSnapshot, list: HomeList): ProjectBranch[] {
  const runs = new Map(snap.runs.map((r) => [r.id, r]));
  const describe = (item: HomeItem) => {
    const run = item.runID ? runs.get(item.runID) : undefined;
    const who = run && run.data.agentID !== MAIN_AGENT_ID ? runActorName(run.data, (id) => agentName(id, snap.agents ?? [])) : "";
    const description = item.kind === "queued" && item.ring?.waitingFor ? item.title + " · " + item.ring.waitingFor
      : item.needs?.kind === "task" ? resultLine(item.needs.card.result || item.needs.card.question?.text) || item.title
      : item.needs?.kind === "approval" ? approvalText(item.needs.tool, item.needs.args) + " · " + item.title
      : item.title;
    const status = item.group === "needs" ? "Needs you" : item.kind === "running" ? "Running"
      : item.kind === "queued" ? item.ring?.waitingFor?.startsWith("Blocked") ? "Blocked" : "Queued"
      : item.card?.state === "failed" ? "Stopped" : "Result";
    return { key: item.key, status, detail: who ? who + " · " + description : description };
  };
  const byProject = new Map<string, HomeItem[]>();
  for (const it of list.items) {
    const project = it.projectID ?? (it.runID ? runs.get(it.runID)?.data.projectID : undefined);
    if (!project) continue;
    const group = byProject.get(project);
    if (group) group.push(it);
    else byProject.set(project, [it]);
  }
  const out: ProjectBranch[] = [];
  for (const p of snap.projects) {
    const entries = byProject.get(p.id) ?? [];
    const needs = entries.filter((e) => e.group === "needs");
    const working = entries.filter((e) => e.kind === "running");
    const queued = entries.filter((e) => e.kind === "queued");
    const result = entries.find((e) => e.kind === "finished");
    const it = needs[0] ?? working[0] ?? queued[0] ?? result;
    if (!it && p.data.status === "done") continue;
    const open = [...needs, ...working, ...queued];
    const steps = (open.length ? open : result ? [result] : []).map(describe);
    const state = needs.length > 1 ? needs.length + " decisions" : !needs.length && working.length > 1 ? working.length + " running"
      : steps[0]?.status ?? (p.data.status === "paused" ? "Paused" : "Ready");
    out.push({
      id: p.id, name: p.name, status: state, detail: p.data.goal || "Open project and set a goal", steps,
      direction: needs.length || it?.kind === "finished" ? "in" : it ? "out" : "idle",
      priority: needs.length ? 0 : working.length ? 1 : queued.length ? 2 : result ? 3 : p.data.status === "active" ? 4 : 5,
      at: it?.atMs ?? p.updatedAt,
    });
  }
  return out.sort((a, b) => a.priority - b.priority || b.at - a.at || a.name.localeCompare(b.name));
}
