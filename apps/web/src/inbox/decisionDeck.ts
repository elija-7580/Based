// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import type { AgentSnapshot } from "@based/brain";
import { decisionRows } from "./forYouRows.js";

export const ALL_PROJECTS = "all";

/** Group first, then filter. The list and the single view share the same rows, including a newer
 * status message grouped with a still open decision. Never widen a filter when its last row goes. */
export function decisionDeck(snap: AgentSnapshot, project: string, rows = decisionRows(snap.notifications ?? [])) {
  const tasks = new Map(snap.tasks.map(t => [t.id, t]));
  const runs = new Map(snap.runs.map(r => [r.id, r]));
  const names = new Map(snap.projects.map(p => [p.id, p.name]));
  const waiting = new Map<string, AgentSnapshot["runs"]>();
  for (const run of snap.runs) {
    const id = run.data.taskID;
    if (!id || run.data.status !== "needsYou" || !run.data.approval) continue;
    const group = waiting.get(id) ?? [];
    group.push(run);
    waiting.set(id, group);
  }
  const projects = new Map([[ALL_PROJECTS, "All projects"]]);
  const cards = rows.map(row => {
    const h = row.head, target = h.target;
    const direct = target?.type === "run" ? runs.get(target.id) : undefined;
    const task = tasks.get(target?.type === "task" ? target.id : direct?.data.taskID ?? "");
    const linked = target?.type === "task" ? waiting.get(target.id) : undefined;
    // Do not guess which approval a grouped notification belongs to.
    const run = direct ?? (h.kind === "needsYou" && linked?.length === 1 ? linked[0] : undefined);
    const id = run?.data.projectID ?? task?.data.projectID;
    const scope = id ? "project:" + id : "none";
    const name = id ? names.get(id) ?? id : "No project";
    projects.set(scope, name);
    // In-memory only. Read/unread, priority and the position in the inbox are not part of an answer.
    const version = JSON.stringify([row.key, h.id, h.title, h.subject, h.body, h.target, h.actor, scope, name,
      task?.id, task?.title, task?.data.input, task?.data.updatedAt, task?.data.state, task?.data.question,
      run?.id, run?.updatedAt, run?.data.title, run?.data.agentID, run?.data.status, run?.data.requestedBy, run?.data.preview, run?.data.approval]);
    return { row, scope, name, task, run, version };
  });
  if (!projects.has(project)) projects.set(project, names.get(project.slice("project:".length)) ?? "No project");
  return { count: cards.length, cards: project === ALL_PROJECTS ? cards : cards.filter(c => c.scope === project),
    options: [...projects].map(([id, label]) => ({ id, label })) };
}

export type Decision = ReturnType<typeof decisionDeck>["cards"][number];

/** Zeile → Name ihres Projekts. Was zu keinem gehört, fehlt hier. */
export const projectNames = (cards: readonly Decision[]): ReadonlyMap<string, string> =>
  new Map(cards.filter(c => c.scope !== "none").map(c => [c.row.key, c.name]));

/** Keep the current group in view, even when a new high-priority decision arrives. */
export function decisionPosition(cards: readonly Decision[], cursor: { key: string; successors?: readonly string[] }) {
  const index = cards.findIndex(c => c.row.key === cursor.key);
  if (index >= 0) return index;
  const positions = new Map(cards.map((c, i) => [c.row.key, i]));
  for (const key of cursor.successors ?? []) {
    const next = positions.get(key);
    if (next !== undefined) return next;
  }
  return 0;
}
