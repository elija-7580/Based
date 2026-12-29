// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useState, useSyncExternalStore } from "react";
import { toMs, type NotificationData } from "@based/brain";
import { BasedButton, BasedConfirm } from "@based/ui/astryx";
import { ideaProgress, ideaRoute, ideaRuleChanged } from "../capture/filing.js";
import { syncConfig } from "../shell/storage.js";
import { workspaceAPI } from "../home/BackgroundWork.js";
import { meetingHost } from "../editorSlot.js";
import type { StoreClient } from "../worker/client.js";
import { captureMeeting } from "./captureMeeting.js";

export function CaptureTranscript({ client, data, onSetup }: {
  client: StoreClient; data: NotificationData; onSetup: () => void;
}) {
  const host = meetingHost();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [meeting, setMeeting] = useState<ReturnType<typeof captureMeeting>>();
  const state = useSyncExternalStore(host?.subscribe ?? (() => () => {}), () => host?.getState());
  const page = data.target?.id;
  useEffect(() => {
    if (!page) return;
    let closed = false;
    void client.openPage(page).then(replica => {
      try { if (!closed) setMeeting(captureMeeting(replica.store, data)); }
      finally { replica.close(); }
    }).catch(() => undefined);
    return () => { closed = true; };
  }, [client, data, page]);

  if (!page || !meeting || !host?.transcribeNow) return null;
  if (meeting.hasTranscript) return <span className="t-desc" role="status">Transcript saved with the recording</span>;
  if (!host.hasTranscriber()) return <BasedButton label="Set up transcription" onClick={onSetup} />;

  const transcribe = async () => {
    setBusy(true);
    setMessage("");
    try {
      const replica = await client.openPage(page);
      try {
        const current = captureMeeting(replica.store, data);
        if (!current || current.id !== meeting.id || !host.hasTranscriber()) {
          setMessage("The recording or transcription service changed. Reopen this capture.");
          return;
        }
        if (!current.hasTranscript) await host.transcribeNow!(replica.store, current.id);
        const saved = captureMeeting(replica.store, data);
        setMeeting(saved);
        if (!saved?.hasTranscript) setMessage(host.errorFor(current.id) ?? "No speech detected. You can retry from this recording.");
      } finally { replica.close(); }
    } catch {
      setMessage("Couldn’t transcribe the recording. Check the connection and try again.");
    } finally { setBusy(false); }
  };

  return <>
    <BasedButton label="Transcribe" busy={busy || state?.processing.includes(meeting.id)} onClick={() => setConfirm(true)} />
    {message ? <span className="t-desc" role="status">{message}</span> : null}
    {confirm ? <BasedConfirm open title="Transcribe this recording?" actionLabel="Transcribe"
      description="Based will send this recording to your configured transcription service and save the transcript with the recording. Enabled Inbox summaries and meeting routines may process the transcript."
      onClose={() => setConfirm(false)} onConfirm={transcribe} danger={false} busy={busy} /> : null}
  </>;
}

const stages = { saved: "Saved locally", synced: "Synced", transcribed: "Transcribed", filed: "Filed" };
export function ideaLabel(data: NotificationData) {
  const { state } = ideaProgress(data);
  return state === "filed" || state === "transcribed" || state === "synced" ? stages[state] : stages.saved;
}

/** What `GET /agents/v1/capture-ideas` reports: is a filing rule on, can the server develop ideas, since when. */
export type IdeaRuleState = { enabled: boolean; available?: boolean; since?: number };

/**
 * Why an idea the server has not picked up stays in Inbox (Abnahme Runde 2, A5): without this line the row only said
 * “Saved locally”, also when nothing would ever happen to it. `rule` is undefined while unknown.
 */
export function ideaHint(data: NotificationData, connected: boolean, rule: IdeaRuleState | undefined): { text: string; setup?: true } | undefined {
  const idea = data.captureIdea;
  if (data.kind !== "capture" || !idea || idea.runID || idea.status !== "waiting" || data.state === "done") return undefined;
  if (!connected) return { text: "Ideas are developed and filed by your server. Connect one under Sync & server.", setup: true };
  if (!rule) return undefined;
  if (!rule.enabled) return { text: "Automatic filing is off, so this stays in Inbox.", setup: true };
  if (rule.available === false) return { text: "Automatic filing is on, but your server has no subscription connected.", setup: true };
  if (rule.since !== undefined && Number.isFinite(data.at) && toMs(data.at) < rule.since) return { text: "Saved before idea filing was turned on, so it stays in Inbox." };
  return { text: "Waiting for your server to develop it." };
}

// One request per server for rows opened in quick succession. Not longer: the rule may just have been set up.
const rules = new WeakMap<NonNullable<ReturnType<typeof syncConfig.get>>, { at: number; rev: number; rule: Promise<IdeaRuleState | undefined> }>();
function ideaRule(target: NonNullable<ReturnType<typeof syncConfig.get>>) {
  const hit = rules.get(target);
  const rev = ideaRuleChanged.get();
  if (hit?.rev === rev && Date.now() - hit.at < 2_000) return hit.rule;
  const rule = workspaceAPI<IdeaRuleState>(target, ideaRoute).catch(() => undefined);
  rules.set(target, { at: Date.now(), rev, rule });
  return rule;
}

// Keep a confirmed retry for the lifetime of this connection and receipt, including
// when the preview is closed. A newer receipt can offer a fresh decision.
const accepted = new WeakMap<NonNullable<ReturnType<typeof syncConfig.get>>, Map<string, number>>();

export function IdeaStatus({ id, data, writable, revision, onFiling }: { id: string; data: NotificationData; writable: boolean; revision: number; onFiling?: () => void }) {
  const target = useSyncExternalStore(syncConfig.subscribe, syncConfig.get);
  const [rule, setRule] = useState<{ target: typeof target; rule: IdeaRuleState | undefined }>();
  const ruleRev = useSyncExternalStore(ideaRuleChanged.subscribe, ideaRuleChanged.get);
  const unclaimed = !data.captureIdea?.runID && data.captureIdea?.status === "waiting";
  useEffect(() => {
    if (!target || !unclaimed) return;
    let live = true;
    void ideaRule(target).then(value => { if (live) setRule({ target, rule: value }); });
    return () => { live = false; };
  }, [target, unclaimed, ruleRev]);
  const hint = ideaHint(data, !!target, rule?.target === target ? rule?.rule : undefined);
  const [checking, setChecking] = useState<typeof target>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const progress = ideaProgress(data);
  const failed = data.captureIdea?.status === "failed";
  const version = data.captureIdea?.transcriptVersion;
  const confirm = !!version && data.captureIdea?.status === "waiting";
  const actionable = failed || confirm;
  const action = version ? "Send full transcript" : "Retry filing";
  const attempt = id + ":" + data.captureIdea?.runID + ":" + (version ?? "");
  const requested = target && accepted.get(target)?.get(attempt) === revision;
  useEffect(() => {
    // A new waiting/running receipt can precede the run snapshot. Even when
    // both failures lack a completion timestamp, allow a new decision.
    if (!actionable && target) accepted.get(target)?.delete(attempt);
    setChecking(undefined);
    setMessage("");
  }, [attempt, actionable, failed, revision, target]);
  const retry = async () => {
    if (!writable || !actionable || !checking || checking !== syncConfig.get() || busy || accepted.get(checking)?.get(attempt) === revision) return;
    const receipts = accepted.get(checking) ?? new Map<string, number>();
    receipts.set(attempt, revision);
    accepted.set(checking, receipts);
    setBusy(true);
    try {
      await workspaceAPI(checking, ideaRoute, { retry: id, ...(version && { transcriptVersion: version }) });
    } catch (error) {
      if (receipts.get(attempt) === revision) receipts.delete(attempt);
      setMessage(error instanceof Error ? error.message : "Check the server connection.");
    } finally {
      setChecking(undefined);
      setBusy(false);
    }
  };
  return <div className="inbox-idea">
    <span role="status" className="t-desc">{ideaLabel(data)}{failed ? " · Filing failed" : ""}{progress.reason ? " · " + progress.reason : ""}{actionable && requested && !busy ? (version ? " · Requested." : " · Retry requested.") : actionable && message ? " · " + message : ""}{hint ? " · " + hint.text : ""}</span>
    {hint?.setup && onFiling ? <BasedButton label="Set up filing" onClick={onFiling} /> : null}
    {writable && actionable ? target ? <BasedButton label={action} busy={busy} disabled={requested} onClick={() => setChecking(target)} />
      : <span className="t-desc">Connect to the server to retry filing.</span> : null}
    {writable && actionable && checking && checking === target ? <BasedConfirm open title={version ? "Send the full transcript?" : "Retry filing this idea?"} actionLabel={action}
      description={version ? "Your server will send the complete transcript to your configured subscription and file the result. The recording stays in Based." : "The server will process the original again using your filing rule and subscription."} danger={false}
      busy={busy} onConfirm={retry} onClose={() => setChecking(undefined)} /> : null}
  </div>;
}
