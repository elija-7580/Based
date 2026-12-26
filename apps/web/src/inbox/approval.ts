// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { openToolRequests, type AgentSnapshot } from "@based/brain";
import { isTrashed, pageLocation, rowsOf, titleOf, type WorkspaceStore } from "@based/core";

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

/** Eine Rückfrage, wie der Chat sie zeigt: `review` nur, solange sie offen ist. */
export interface RequestState { id: string; title: string; status: string; result?: string; review?: Review; page?: RequestPage }

/** Die Seite hinter einem `trash_page`, wie sie jetzt dasteht. */
export interface RequestPage { title: string; /** Eltern oder Datenbank, leer ganz oben. */ place: string; state: "open" | "trashed" | "missing"; /** Eine Datenbank: so viele Zeilen gehen mit. */ rows?: number }

export function requestPage(store: WorkspaceStore, call: { tool: string; input: unknown }): RequestPage | undefined {
  const id = call.tool === "trash_page" ? (call.input as { id?: unknown } | null)?.id : undefined;
  if (typeof id !== "string") return undefined;
  const block = store.blocks.get(id);
  if (!block) return { title: "", place: "", state: "missing" };
  const database = block.type === "databasePage" ? block.props?.databaseID : undefined;
  return { title: titleOf(store, id), place: pageLocation(store, id), state: isTrashed(store, id) ? "trashed" : "open", ...(database ? { rows: rowsOf(store, database).length } : {}) };
}

export function requestStates(runs: readonly Run[], store?: WorkspaceStore): RequestState[] {
  const open = new Map(pendingReviews(runs).map((r) => [r.id, r]));
  return runs.filter((r) => r.data.kind === "request").map((r) => {
    const review = open.get(r.id);
    const page = review && store ? requestPage(store, review) : undefined;
    return { id: r.id, title: r.data.title, status: r.data.status, ...(typeof r.data.result === "string" ? { result: r.data.result } : {}), ...(review ? { review } : {}), ...(page ? { page } : {}) };
  });
}
