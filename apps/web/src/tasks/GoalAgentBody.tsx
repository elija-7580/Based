// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die erste Aufgabe an einen Agenten geben (#1048): Angebot, Vorschau mit Bestätigung, dann Stand und Ergebnis des
// Laufs. Zugewiesen wird wie überall sonst (team/unassign.ts), der Store lässt zu einer Aufgabe keinen zweiten Lauf zu.
// Gesendet wird nur, was im Dialog stand: hat sich der Text inzwischen geändert, steht erst der neue da.
import { agentName, failedWithoutModel, MAIN_AGENT_ID, runActorName, type AgentSnapshot, type Rec, type RunData } from "@based/brain";
import { circleOf, StatusCircle } from "@based/ui";
import { BasedButton, BasedDialog } from "@based/ui/astryx";
import { useRef, useState, useSyncExternalStore } from "react";
import { AgentText } from "../components/AgentText.js";
import { ModelSetupButton, ModelState, useModelMissing, useStillNoModel } from "../components/ModelState.js";
import { nativeRows, symbolLead, useNativePart } from "../mobile/nativeScreens.js";
import { routeToHash, type Route } from "../shell/router.js";
import { useSnapshot } from "../shell/useSnapshot.js";
import { reviewRun } from "../team/runReview.js";
import { assignWithUndo } from "../team/unassign.js";
import type { StoreClient } from "../worker/client.js";
import { GOAL_AGENT_TITLE, type GoalOrder } from "../worker/firstGoalList.js";
import { lastTaskRun, runSentence } from "./goalAgentRun.js";
import { runsHere, tasksRuntime } from "./runtime.js";
import "./goalAgent.css";

const REVIEW = "Review the text…";
const CHANGED = "The task or its page changed. This is the new text. Check it, then assign.";
const GONE = "The example page is in the Trash. Restore it first.";

const go = (r: Route): void => { location.hash = routeToHash(r); };
const openRun = (id: string): void => go({ name: "agent", id });
const reasonOf = (e: unknown): string => (e instanceof Error && e.message ? e.message : "Couldn’t do this. Try again.");

interface GoalAgentBodyProps {
  client: StoreClient;
  rowID: string;
  order: GoalOrder;
  /** Liest den Auftrag neu: gilt beim Öffnen und noch einmal beim Zuweisen. */
  readOrder: () => Promise<GoalOrder | undefined>;
  drawn?: boolean | undefined;
}

export function GoalAgentBody({ client, rowID, order, readOrder, drawn }: GoalAgentBodyProps) {
  const state = useSyncExternalStore(client.subscribe, client.getState);
  const snap = state.agents;
  const loadError = useSnapshot(client, "agents", state.ready && !snap);
  const [dialog, setDialog] = useState<GoalOrder>();
  // Der jüngste Lauf beim Zuweisen: bis ein anderer da ist, wird auf den neuen gewartet.
  const [sent, setSent] = useState<{ after: string | undefined }>();
  const { busy, error, act } = useOneAction();

  const run = snap ? lastTaskRun(snap.runs, rowID) : undefined;
  // Hatte ein anderes Fenster schon zugewiesen, kommt kein neuer Lauf: dann gilt dessen Stand.
  const open = !run || run.data.status === "cancelled";
  const waiting = open && sent !== undefined && run?.id === sent.after;
  const offered = open && !waiting;
  const sentence = waiting ? "Assigned. Waiting to start." : run ? sentenceOf(run, snap, order) : undefined;
  const review = (): void => act(async () => {
    const now = await readOrder();
    if (!now) throw new Error(GONE);
    setDialog(now);
  });

  const rows = nativeRows();
  useNativePart("run", drawn && snap ? {
    page: rowID,
    row: rows.row({ id: "goal-agent", title: GOAL_AGENT_TITLE, detail: error ?? sentence ?? REVIEW, lead: symbolLead("agent") },
      () => { if (offered) review(); else if (run && !waiting) openRun(run.id); }),
  } : undefined, rows.on);

  if (!snap) return drawn ? null : loadError;
  const sheet = dialog ? (
    <AssignDialog client={client} rowID={rowID} first={dialog} readOrder={readOrder} name={agentName(MAIN_AGENT_ID, snap.agents ?? [])}
      onAssigned={() => setSent({ after: run?.id })} onClose={() => setDialog(undefined)} />
  ) : null;
  if (drawn) return sheet;
  return (
    <section className="goal-agent" aria-label={GOAL_AGENT_TITLE} data-testid="goal-agent">
      <h2 className="t-section">{GOAL_AGENT_TITLE}</h2>
      {offered ? <p className="t-desc">{`Optional. An agent can do this task with the made up examples on “${order.pageTitle}”. You see the whole text first. Nothing is sent before you assign it.`}</p> : null}
      {sentence ? (
        <p className="goal-agent-state" role="status" data-testid="goal-agent-state">
          <StatusCircle state={circleOf(waiting ? "queued" : run?.data.status ?? "queued")} /><span>{sentence}</span>
        </p>
      ) : null}
      {offered ? <span className="goal-agent-actions"><BasedButton label={REVIEW} variant="secondary" busy={busy} onClick={review} /></span> : null}
      {run && !waiting && !offered ? <RunActions client={client} snap={snap} run={run} busy={busy} act={act} /> : null}
      {error ? <p className="t-desc" role="alert">{error}</p> : null}
      {sheet}
    </section>
  );
}

const sentenceOf = (run: Rec<RunData>, snap: AgentSnapshot | undefined, order: GoalOrder): string => runSentence({
  run: run.data, pageID: order.pageID, pageTitle: order.pageTitle, here: runsHere(run.data),
  who: runActorName(run.data, (id) => agentName(id, snap?.agents ?? [])),
});

interface OneAction {
  busy: boolean;
  error: string | undefined;
  act: (f: () => Promise<unknown>) => void;
}

/** Eine Sache zurzeit. Der zweite Klick kommt vor dem nächsten Zeichnen: die Sperre darf nicht auf den Zustand warten. */
function useOneAction(): OneAction {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const pending = useRef(false);
  const act = (f: () => Promise<unknown>): void => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(undefined);
    f().catch((e: unknown) => setError(reasonOf(e))).finally(() => { pending.current = false; setBusy(false); });
  };
  return { busy, error, act };
}

interface RunActionsProps {
  client: StoreClient;
  snap: AgentSnapshot;
  run: Rec<RunData>;
  busy: boolean;
  act: OneAction["act"];
}

/** Zum Lauf, und nach einem Fehler noch einmal derselbe Lauf. Fehlte nur das Modell, kommt zuerst dessen Einrichtung. */
function RunActions({ client, snap, run, busy, act }: RunActionsProps) {
  const info = reviewRun(snap, run.id);
  const failed = run.data.status === "failed";
  const noModel = useStillNoModel(failed && failedWithoutModel(info?.reason));
  return <>
    {failed && info?.reason ? <AgentText text={info.reason} className="t-desc goal-agent-reason" testID="goal-agent-reason" /> : null}
    {failed && info?.blocked ? <p className="t-desc goal-agent-reason">{info.blocked}</p> : null}
    <span className="goal-agent-actions">
      {failed && !noModel && info?.retry
        ? <BasedButton label="Try again" variant="secondary" busy={busy} onClick={() => act(() => client.agents({ op: "retryRun", id: run.id, attempt: info.attempt }))} /> : null}
      {noModel ? <ModelSetupButton onSetup={() => go({ name: "settings", page: "agents" })} /> : null}
      <BasedButton label="Open run" variant="ghost" onClick={() => openRun(run.id)} />
    </span>
  </>;
}

interface AssignDialogProps {
  client: StoreClient;
  rowID: string;
  /** Der Auftrag beim Öffnen. */
  first: GoalOrder;
  readOrder: GoalAgentBodyProps["readOrder"];
  /** Der Agent, wie er in der App heißt. */
  name: string;
  onAssigned: () => void;
  onClose: () => void;
}

/** Vorschau und Bestätigung: der ganze Text, wer ihn bekommt und was danach geschieht. Scheitert es, bleibt alles stehen. */
function AssignDialog({ client, rowID, first, readOrder, name, onAssigned, onClose }: AssignDialogProps) {
  const [order, setOrder] = useState(first);
  const [changed, setChanged] = useState(false);
  const { busy, error, act } = useOneAction();
  const rt = tasksRuntime(client);
  const { ready } = useSyncExternalStore(rt.subscribe, rt.getState);
  const noModel = useModelMissing() && !ready;
  const assign = (): void => act(async () => {
    const now = await readOrder();
    if (!now) throw new Error(GONE);
    if (now.brief !== order.brief) {
      setOrder(now);
      setChanged(true);
      return;
    }
    setChanged(false);
    await assignWithUndo(client, rowID, { agentID: MAIN_AGENT_ID }, name, now.note);
    onAssigned();
    onClose();
  });
  return (
    <BasedDialog open title="Give this task to an agent?" onClose={onClose} width={560} busy={busy} testID="goal-agent-dialog"
      actions={<>
        <BasedButton label="Not now" variant="ghost" disabled={busy} onClick={onClose} />
        <BasedButton label="Assign" variant="primary" busy={busy} disabled={busy || noModel} onClick={assign} />
      </>}>
      <div className="goal-agent-dialog">
        <p>{`${name} gets this text and can read “${order.pageTitle}” as it is now. Nothing has been sent yet.`}</p>
        {changed ? <p role="status" data-testid="goal-agent-changed">{CHANGED}</p> : null}
        <pre className="goal-agent-brief" tabIndex={0} role="region" aria-label={`Text for ${name}`} data-testid="goal-agent-brief">{order.brief}</pre>
        <p className="t-desc">It uses the model you set up, and your provider may charge for it. Your agent permissions apply. You can stop the run at any time, and only you mark the task done.</p>
        <ModelState context="assignment" ready={ready} testID="goal-agent-model" onSetup={(target) => { onClose(); go(target); }} />
        {error ? <p className="t-desc" role="alert">{error}</p> : null}
      </div>
    </BasedDialog>
  );
}
