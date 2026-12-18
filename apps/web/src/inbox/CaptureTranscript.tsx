// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useState, useSyncExternalStore } from "react";
import type { NotificationData } from "@based/brain";
import { BasedButton, BasedConfirm } from "@based/ui/astryx";
import { ideaProgress, ideaRoute } from "../capture/filing.js";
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

// Keep a confirmed retry for the lifetime of this connection and receipt, including
// when the preview is closed. A newer receipt can offer a fresh decision.
const accepted = new WeakMap<NonNullable<ReturnType<typeof syncConfig.get>>, Map<string, number>>();

export function IdeaStatus({ id, data, writable, revision }: { id: string; data: NotificationData; writable: boolean; revision: number }) {
  const target = useSyncExternalStore(syncConfig.subscribe, syncConfig.get);
  const [checking, setChecking] = useState<typeof target>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const progress = ideaProgress(data);
  const failed = data.captureIdea?.status === "failed";
  const attempt = id + ":" + data.captureIdea?.runID;
  const requested = target && accepted.get(target)?.get(attempt) === revision;
  useEffect(() => {
    // A new waiting/running receipt can precede the run snapshot. Even when
    // both failures lack a completion timestamp, allow a new decision.
    if (!failed && target) accepted.get(target)?.delete(attempt);
    setChecking(undefined);
    setMessage("");
  }, [attempt, failed, revision, target]);
  const retry = async () => {
    if (!checking || checking !== syncConfig.get() || busy || accepted.get(checking)?.get(attempt) === revision) return;
    const receipts = accepted.get(checking) ?? new Map<string, number>();
    receipts.set(attempt, revision);
    accepted.set(checking, receipts);
    setBusy(true);
    try {
      await workspaceAPI(checking, ideaRoute, { retry: id });
    } catch (error) {
      if (receipts.get(attempt) === revision) receipts.delete(attempt);
      setMessage(error instanceof Error ? error.message : "Check the server connection.");
    } finally {
      setChecking(undefined);
      setBusy(false);
    }
  };
  return <div className="inbox-idea">
    <span role="status" className="t-desc">{ideaLabel(data)}{failed ? " · Filing failed" : ""}{progress.reason ? " · " + progress.reason : ""}{failed && requested && !busy ? " · Retry requested." : failed && message ? " · " + message : ""}</span>
    {writable && failed ? target ? <BasedButton label="Retry filing" busy={busy} disabled={requested} onClick={() => setChecking(target)} />
      : <span className="t-desc">Connect to the server to retry filing.</span> : null}
    {writable && failed && checking && checking === target ? <BasedConfirm open title="Retry filing this idea?" actionLabel="Retry filing"
      description="The server will process the original again using your filing rule and subscription." danger={false}
      busy={busy} onConfirm={retry} onClose={() => setChecking(undefined)} /> : null}
  </div>;
}
