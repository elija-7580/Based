// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useState, useSyncExternalStore } from "react";
import type { NotificationData } from "@based/brain";
import { BasedButton, BasedConfirm } from "@based/ui/astryx";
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
