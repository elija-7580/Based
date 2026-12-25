// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { openToolRequests, type AgentSnapshot } from "@based/brain";

type Run = AgentSnapshot["runs"][number];

// This is an in-memory review copy. Only its ID may enter the URL or history.
export function pendingReviews(runs: readonly Run[]) {
  const index = new Map(runs.map(r => [r.id, r]));
  return openToolRequests([...index.values()]).map(request => {
    const run = index.get(request.id)!;
    const call = run.data.approval!;
    return {
      ...request, tool: call.name, input: call.arguments, details: JSON.stringify(call.arguments, null, 2),
      revision: JSON.stringify([run.updatedAt, run.data.title, run.data.agentID, run.data.requestedBy, call]),
    };
  });
}

export type Review = ReturnType<typeof pendingReviews>[number];
