// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { AgentSnapshot } from "@based/brain";
import type { TasksUiState } from "../tasks/runtime.js";

type Open = Omit<TasksUiState["approvals"][number], "input"> & { input?: unknown };

/**
 * Requests arrive through the workspace before the agent runner refreshes its in-memory list. Use their actual status
 * immediately; until the next tick they read „Stopped waiting for you“ (26.12.2026). The Inbox still checks the revision on review.
 */
export function openApprovals(snap: AgentSnapshot | undefined, approvals: TasksUiState["approvals"]): readonly Open[] {
  const requests = snap?.runs.filter((r) => r.data.kind === "request") ?? [];
  if (!requests.length) return approvals;
  const ids = new Set(requests.map((r) => r.id));
  return [
    ...approvals.filter((a) => !ids.has(a.runID)),
    ...requests.flatMap(({ id, data }): Open[] => data.status === "needsYou" && data.approval
      ? [{ runID: id, callID: data.approval.callID, name: data.approval.name }] : []),
  ];
}
