// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der Lauf unter seiner Seite (Elija 24.12.2026: „das sollte doch einfach eine Seite in der Datenbank sein“). Eine
// Zeile der Datenbank „Runs“ ist eine gewöhnliche Seite: Titel, Eigenschaften, das Ergebnis als Inhalt. Darunter
// steht, was nur ein Lauf hat: worauf er wartet, die Freigabe, Stop und Retry, die Nachfrage an den Agenten und die
// Schritte. Im Peek und auf der ganzen Seite (Steckplatz `RowActivity`, wie tasks/TaskActivity.tsx).
import { AcceptanceChecks } from "./AcceptanceChecks.js";
import { dateAndTime } from "../shell/format.js";
import { isRunFinished, toMs } from "@based/brain";
import { agentDetail } from "@based/brain/home";
import { circleOf, StatusCircle } from "@based/ui";
import { BasedButton, BasedTextArea } from "@based/ui/astryx";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ModelName } from "../connections/ConnectionIcon.js";
import { chatController, openChatPanel } from "../chat/runtime.js";
import { AgentText } from "../components/AgentText.js";
import { clock, useNow } from "../home/hooks.js";
import { ApprovalDetails } from "../home/ApprovalDetails.js";
import { RunApproval } from "../home/RunApproval.js";
import { RunWait } from "../home/RunWait.js";
import "../home/home.css";
import { routeToHash, type Route } from "../shell/router.js";
import "../tasks/tasks.css";
import { tasksRuntime } from "../tasks/runtime.js";
import type { StoreClient } from "../worker/client.js";
import { useSnapshot } from "../shell/useSnapshot.js";
import { useFollowUp } from "./followUp.js";
import { reviewRun } from "./runReview.js";

const noSub = () => () => undefined;
const go = (r: Route) => { location.hash = routeToHash(r); };

/** Abschnitt „Run“ einer Zeile der Datenbank „Runs“. Geladen erst für eine solche Zeile (team/RunRowSlot.tsx). */
export function RunRowBody({ client, runID, readOnly }: { client: StoreClient; runID: string; readOnly: boolean }) {
  const state = useSyncExternalStore(client.subscribe, client.getState);
  const snap = state.agents;
  const rt = tasksRuntime(client);
  const ui = useSyncExternalStore(snap ? rt.subscribe : noSub, rt.getState);
  const now = useNow(1000);
  const follow = useFollowUp(client, runID);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  // Was noch zu sehen ist, wenn die Antwort kommt (Astra Runde 2, E5-007)
  const shown = useRef<string | undefined>(undefined);
  useEffect(() => { shown.current = runID; return () => { shown.current = undefined; }; }, [runID]);
  const [error, setError] = useState<string>();
  const loadError = useSnapshot(client, "agents", state.ready && !snap);

  const d = snap ? agentDetail(runID, snap, now, (id) => state.titles.get(id)) : undefined;
  if (!snap) return loadError;
  if (!d) return null;
  const r = d.run.data;
  const finished = isRunFinished(r.status);
  const info = reviewRun(snap, runID);
  const writable = !readOnly && state.status.state !== "readonly";
  const retryable = writable && info?.retry;
  // Ein Agent von außen bekommt nichts aus Based zugeschickt: die Nachfrage ginge an den Hauptagenten.
  const canFollowUp = writable && finished && !r.external && (r.kind === "subagent" || r.kind === "schedule");
  const approvals = ui.approvals.filter((a) => a.runID === runID);
  const act = (f: () => Promise<unknown> | unknown) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(undefined);
    Promise.resolve().then(f).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => { pending.current = false; setBusy(false); });
  };
  const retry = () => act(() => client.agents({ op: "retryRun", id: runID, attempt: info!.attempt }));
  const stop = () => act(() => rt.stopRun(runID));
  const transcript = () => act(async () => { await chatController(client).open(r.chatID!); openChatPanel(); });
  const followUp = () => {
    const from = location.hash;
    setError(undefined);
    follow.send()
      .then(async (n) => {
        if (!n || n.more) return;
        // Die Nachfrage läuft schon: findet sich ihre Zeile nicht, öffnet sich der Lauf selbst, statt einen Fehler zu zeigen
        // (wer dann noch einmal schickt, startet sie doppelt).
        const row = await client.agents<string | undefined>({ op: "rowOfRun", id: n.id }).catch(() => undefined);
        if (shown.current !== runID || location.hash !== from) return;
        go(row ? { name: "page", id: row } : { name: "agent", id: n.id });
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };
  const label = r.status === "running" && ui.active.includes(runID) ? "Running in this tab" : d.status.charAt(0).toUpperCase() + d.status.slice(1);

  return (
    <section className="task-activity run-row" aria-label="Run" data-testid="run-row" data-object={"run:" + runID}>
      <h2 className="t-section">Run</h2>
      <span className="run-row-state" data-testid="run-row-status">
        <StatusCircle state={circleOf(r.status)} />
        <span>{label}{r.kind === "schedule" && " · " + dateAndTime(toMs(r.endedAt ?? r.startedAt), now)}</span>
        {r.model ? <span className="t-meta"><ModelName model={r.model} /></span> : null}
      </span>
      {r.workflow && <p className="t-meta">Workflow · {r.workflow.name} v{r.workflow.version}</p>}
      {r.status !== "done" && finished && r.result ? <AgentText text={r.result} className="t-desc" testID="run-row-reason" /> : null}
      {(r.status === "failed" || r.status === "cancelled") && info?.blocked ? <p className="t-desc run-row-reason" role="status">Retry blocked · {info.blocked}</p> : null}
      {writable && r.planID && <AcceptanceChecks client={client} planID={r.planID} runID={runID} />}
      <RunWait run={r} now={now} />
      {approvals.map((a) => (
        <section key={a.callID} className="panel-box needs" aria-label="Needs you">
          <strong>Needs you</strong>
          {writable ? <RunApproval client={client} snap={snap} run={d.run} approval={a} agents={rt.agents} onNavigate={go} onError={setError} /> : <ApprovalDetails input={a.input} />}
        </section>
      ))}
      <span className="task-actions">
        {retryable ? <BasedButton label="Retry" variant="secondary" busy={busy} onClick={retry} /> : null}
        {!finished && writable ? <BasedButton label="Stop" variant="secondary" busy={busy} onClick={stop} /> : null}
        {r.chatID && finished ? <BasedButton label="Open transcript" variant="ghost" onClick={transcript} /> : null}
        {r.planID ? <BasedButton label="Open plan" variant="ghost" onClick={() => go({ name: "team", plan: r.planID! })} /> : null}
        <BasedButton label="Full log" variant="ghost" ariaLabel="Open the full log of this run" onClick={() => go({ name: "agent", id: runID, log: true })} />
      </span>
      {error ? <p className="t-desc run-row-error" role="alert">{error}</p> : null}
      {canFollowUp ? (
        <form className="agent-follow-up" aria-label="Follow up" data-testid="run-row-follow-up" onSubmit={(e) => { e.preventDefault(); followUp(); }}
          onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); e.stopPropagation(); followUp(); } }}>
          <BasedTextArea label="Follow up" value={follow.text} onChange={follow.setText} rows={2}
            placeholder={r.status === "done" ? "Give the agent a next step. It gets this task and its result." : "Tell the agent what to do differently."} />
          <span className="task-actions"><BasedButton label="Send follow-up" variant="primary" keys="Mod+Enter" busy={follow.busy} disabled={!follow.text.trim()} onClick={followUp} /></span>
        </form>
      ) : null}
      {d.live.length ? (
        <ol className="plain-list" aria-label="Steps" data-testid="run-row-steps">
          {d.live.map((l, i) => (
            <li key={i}><span className="home-mono">{clock(l.atMs)}</span><span className="grow"><span className="live-verb">{l.verb}</span>{l.text ? ` ${l.text}` : ""}</span></li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}
