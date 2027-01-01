// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Vorschau zu mehreren Aufgaben, die aus demselben Grund gescheitert sind (`groupFailures`): der Grund einmal, darunter
// die Aufgaben, und ein Knopf, der alle noch einmal laufen lässt.
import { useState } from "react";
import type { InboxEntry } from "@based/brain";
import { BasedButton, BasedNavRow } from "@based/ui/astryx";
import type { Route } from "../shell/router.js";
import { reviewRun } from "../team/runReview.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { targetRoute } from "./model.js";

export function FailedTaskList({ items, onNavigate }: { items: readonly InboxEntry[]; onNavigate: (r: Route) => void }) {
  return <nav className="inbox-failed" aria-label="Failed tasks">
    {items.map((i) => <BasedNavRow key={i.id} label={i.subject ?? i.title} onClick={() => { const route = targetRoute(i.target); if (route) onNavigate(route); }} />)}
  </nav>;
}

export function RetryAll({ items, client, state }: { items: readonly InboxEntry[]; client: StoreClient; state: ShellState }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(0);
  const records = new Map(state.agents?.notifications?.map((n) => [n.id, n.data]));
  const runs = items.flatMap((i) => {
    const info = reviewRun(state.agents, records.get(i.id)?.runID ?? (i.target?.type === "run" ? i.target.id : undefined));
    return info?.retry ? [info] : [];
  });
  const retry = async () => {
    setBusy(true);
    const results = await Promise.allSettled(runs.map((r) => client.agents({ op: "retryRun", id: r.id, attempt: r.attempt })));
    setFailed(results.filter((r) => r.status === "rejected").length);
    setBusy(false);
  };
  return <>
    {failed ? <p role="alert">Could not retry {failed} of them. Open a task to check its status.</p> : null}
    {runs.length ? <BasedButton label="Retry all" busy={busy} onClick={() => { if (!busy) void retry(); }} /> : null}
  </>;
}
