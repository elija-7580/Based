// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { runActivity, type AgentSnapshot } from "@based/brain";

// Mirror the store's retry decision on the displayed snapshot. The worker checks it
// again with the attempt number before changing anything.
export function reviewRun(snapshot: AgentSnapshot | undefined, id: string | undefined) {
  const run = id && snapshot?.runs.find(r => r.id === id);
  if (!snapshot || !run) return;
  const task = run.data.taskID ? snapshot.tasks.find(t => t.id === run.data.taskID) : undefined;
  const planActive = !run.data.planID || snapshot.plans?.some(p => p.id === run.data.planID && p.data.status === "started") === true;
  return runActivity(run, task?.data, Date.now(), undefined, planActive);
}
