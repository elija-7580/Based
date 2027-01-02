// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Vorschau zu mehreren Aufgaben, die aus demselben Grund gescheitert sind (`groupFailures`): der Grund einmal, darunter
// die Aufgaben, und ein Knopf, der alle noch einmal laufen lässt. Fehlt noch immer das Modell, führt er zur Einrichtung.
import { useState } from "react";
import { failedWithoutModel, type InboxEntry } from "@based/brain";
import { BasedButton, BasedNavRow } from "@based/ui/astryx";
import { useStillNoModel } from "../components/ModelState.js";
import type { Route } from "../shell/router.js";
import { reviewRun } from "../team/runReview.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { targetRoute } from "./model.js";

export function FailedTaskList({ items, onNavigate }: { items: readonly InboxEntry[]; onNavigate: (r: Route) => void }) {
  return <nav className="inbox-failed" aria-label="Failed tasks">
    {items.map((i) => <BasedNavRow key={i.id} label={i.subject ?? i.title} onClick={() => { const route = targetRoute(i.target); if (route) onNavigate(route); }} />)}
  </nav>;
}

export function RetryAll({ items, client, state, onNavigate }: { items: readonly InboxEntry[]; client: StoreClient; state: ShellState; onNavigate: (r: Route) => void }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(0);
  const records = new Map(state.agents?.notifications?.map((n) => [n.id, n.data]));
  const runs = items.flatMap((i) => {
    const info = reviewRun(state.agents, records.get(i.id)?.runID ?? (i.target?.type === "run" ? i.target.id : undefined));
    return info?.retry ? [info] : [];
  });
  const stillNoModel = useStillNoModel(runs.length > 0 && runs.every((r) => failedWithoutModel(r.reason)));
  const retry = async () => {
    setBusy(true);
    const results = await Promise.allSettled(runs.map((r) => client.agents({ op: "retryRun", id: r.id, attempt: r.attempt })));
    setFailed(results.filter((r) => r.status === "rejected").length);
    setBusy(false);
  };
  if (stillNoModel) return <BasedButton label="Set up a model" onClick={() => onNavigate({ name: "settings", page: "agents" })} />;
  return <>
    {failed ? <p role="alert">Could not retry {failed} of them. Open a task to check its status.</p> : null}
    {runs.length ? <BasedButton label="Retry all" busy={busy} onClick={() => { if (!busy) void retry(); }} /> : null}
  </>;
}
