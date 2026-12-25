// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Freigabe direkt im Eingang (Elijá, 22. 12. 2026, Vorbild Linear): dieselbe Fläche wie auf der Lauf-Seite, mit A und
// D, ohne den Eingang zu verlassen. Wartet der Lauf nicht mehr, steht hier nichts.
import { useState, useSyncExternalStore } from "react";
import type { NotificationTarget } from "@based/brain";
import { RunApproval } from "../home/RunApproval.js";
import type { Route } from "../shell/router.js";
import { tasksRuntime } from "../tasks/runtime.js";
import type { ShellState, StoreClient } from "../worker/client.js";

const waitingRun = (state: ShellState, target: NotificationTarget | undefined) =>
  state.agents?.runs.find((r) => r.data.status === "needsYou" && (target?.type === "task" ? r.data.taskID === target.id : r.id === target?.id));

/** Was gerade auf eine Antwort wartet, zu einer Zeile des Eingangs. */
export function useInboxApproval(client: StoreClient, state: ShellState, target: NotificationTarget | undefined) {
  const rt = tasksRuntime(client);
  const ui = useSyncExternalStore(rt.subscribe, rt.getState);
  const run = waitingRun(state, target);
  const approvals = run ? ui.approvals.filter((a) => a.runID === run.id) : [];
  return run && approvals.length ? { run, approvals } : undefined;
}

/** Der Lauf hinter einer Zeile, wenn er auf ein Ja oder Nein wartet: seine Freigabe kommt in der iPhone-App als Blatt. */
export function useAskedRun(client: StoreClient, state: ShellState, target: NotificationTarget | undefined) {
  const pending = useInboxApproval(client, state, target), run = waitingRun(state, target);
  return run && (pending || (run.data.kind === "request" && run.data.approval)) ? { id: run.id, approvals: pending?.approvals ?? [] } : undefined;
}

export function InboxApproval({ client, state, pending, onNavigate }: { client: StoreClient; state: ShellState; pending: NonNullable<ReturnType<typeof useInboxApproval>>; onNavigate: (r: Route) => void }) {
  const rt = tasksRuntime(client);
  const [error, setError] = useState<string>();
  const snap = state.agents;
  const { run } = pending;
  if (!snap) return null;
  const who = snap.agents?.find((a) => a.id === run.data.agentID)?.name ?? "Main agent";
  return <>
    {pending.approvals.map((a) =>
      <RunApproval key={a.callID} client={client} snap={snap} run={run} title={who} approval={a} agents={rt.agents} onNavigate={onNavigate} onError={setError} />)}
    {error ? <p className="t-desc" role="alert">{error}</p> : null}
  </>;
}
