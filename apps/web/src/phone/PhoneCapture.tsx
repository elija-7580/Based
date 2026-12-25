// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { derivedID, isGeneratedVoiceTitle } from "@based/core";
import type { NotificationData, unreadCount } from "@based/brain/inbox";
import { BasedButton, BasedDialog, BasedIconButton, BasedNavRow, BasedRecordingBar, BasedTextArea, BasedToast } from "@based/ui/astryx";
import { feel } from "@based/ui/native";
import { editorClient } from "../editorSlot.js";
import { Icon } from "../icons.js";
import { toggleVoiceNote } from "../inbox/VoiceNote.js";
import { saveCapture } from "../inbox/capture.js";
import { mirrorRecording } from "../mobile/nativeRecording.js";
import { composerDraft } from "../shell/composerDraft.js";
import { forgetVoice, recoverVoice, stageVoice } from "./recovery.js";
import { filing, waiting } from "./filing.js";
import { QUICK_NOTE } from "./phoneEvents.js";
import { recordNote } from "./voiceNote.js";
import type { StoreClient } from "../worker/client.js";

type Recording = NonNullable<Awaited<ReturnType<typeof recordNote>>>;
type Notes = Parameters<typeof unreadCount>[0];
type Note = Parameters<typeof saveCapture>[1];
type Panel = "text" | "saving" | "discard" | "retry" | "error" | "saved" | "queue";
// A voice note never opens a dialog while it works (Elija, 24.12.2026: „das Recording blockt alles“). It lives in a
// capsule above the bar; Based stays usable. Only a note that could not be saved asks for attention.
type Voice = "starting" | "recording" | "saving" | "failed";

function textDraft(text: string) {
  return { id: crypto.randomUUID(), source: "inbox" as const, at: Date.now(), text };
}

function restoredDraft(raw: string) {
  try {
    const item = JSON.parse(raw);
    if (typeof item.text === "string" && typeof item.id === "string" && item.id.length === 36 && Number.isFinite(item.at)) {
      return { id: item.id as string, source: "inbox" as const, at: item.at as number, text: item.text as string };
    }
  } catch { /* An empty tab has no draft. */ }
  return textDraft("");
}

function Playback({ client, file }: { client: StoreClient; file: File | NonNullable<NotificationData["captureFile"]> }) {
  const player = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const audio = player.current!;
    return () => {
      audio.pause();
      if (audio.src) URL.revokeObjectURL(audio.src);
    };
  }, []);
  async function toggle() {
    const audio = player.current!;
    if (!audio.paused) { audio.pause(); return; }
    setFailed(false);
    setLoading(true);
    try {
      if (!audio.src) {
        if (file instanceof File) audio.src = URL.createObjectURL(file);
        else {
          const result = await client.assetGet(file.id);
          if (!result.ok) throw new Error(result.message);
          if (!audio.isConnected) return;
          audio.src = URL.createObjectURL(new Blob([result.bytes], { type: file.mime ?? "" }));
        }
      }
      await audio.play();
    } catch { setFailed(true); }
    finally { setLoading(false); }
  }
  return <>
    <audio ref={player} onPlaying={({ currentTarget }) => {
      for (const audio of currentTarget.closest("dialog")?.querySelectorAll("audio") ?? []) {
        if (audio !== currentTarget) audio.pause();
      }
      setPlaying(true);
    }} onPause={() => setPlaying(false)} />
    <BasedButton variant="secondary" label={playing ? "Pause" : "Play"} busy={loading} onClick={toggle} />
    {failed ? <span role="alert">Can’t play this file here. Try again when it’s available.</span> : null}
  </>;
}

function RecordingBar({ session, onStop }: { session: Recording; onStop: () => void }) {
  const [now, setNow] = useState({ seconds: 0, paused: false });
  useEffect(() => {
    const timer = setInterval(() => setNow({ seconds: Math.floor(session.elapsed()), paused: session.paused() }), 250);
    return () => clearInterval(timer);
  }, [session]);
  // On the iPhone the same three parts stand on the Lock Screen while Based is hidden; its Stop ends up here.
  const stopFromPhone = useEffectEvent(onStop);
  useEffect(() => mirrorRecording(session, () => stopFromPhone()), [session]);
  return <BasedRecordingBar testID="phone-recording" label={now.paused ? "Paused" : "Recording"} tone={now.paused ? "quiet" : "live"}
    time={Math.floor(now.seconds / 60) + ":" + String(now.seconds % 60).padStart(2, "0")}
    action={<BasedButton variant="primary" label="Stop" icon={<Icon name="stop" />} onClick={onStop} />} />;
}

export function PhoneCapture({ inbox, openRecording, writable, notifications = [], openPage, openInbox }: {
  inbox: boolean; openRecording: boolean; writable: boolean; notifications: Notes | undefined; openPage: (id: string) => void; openInbox: () => void;
}) {
  const client = editorClient();
  const [panel, show] = useState<Panel>();
  const [voice, setVoice] = useState<Voice>();
  const [filed, setFiled] = useState(false);
  const shown = useRef<Panel | undefined>(undefined);
  shown.current = panel;
  // A recording that could not be saved while another sheet was open waits here until it is looked at.
  const kept = useRef<{ item: Note; reason: string } | undefined>(undefined);
  const [unsent] = useState(() => composerDraft("phone-inbox"));
  const [note, setNote] = useState(() => restoredDraft(unsent.read()));
  const { text } = note;
  const edit = (value: string) => {
    const next = textDraft(value);
    setNote(next);
    unsent.write(value ? JSON.stringify(next) : "");
  };
  const [error, setError] = useState("");
  const recording = useRef<Recording | undefined>(undefined);
  const draft = useRef<Note | undefined>(undefined);
  const saving = useRef(false);
  const permission = useRef<AbortController | undefined>(undefined);
  // A manual dismissal cancels filing on the server too. Keep failed and pending transfers.
  const notes = notifications.filter(n => n.data.kind === "capture" && n.data.captureID && n.data.state !== "done");

  const pending = notes.filter(n => waiting(n.data));
  const truncated = notifications.length >= 300;
  const queueTitle = pending.length ? "Waiting for filing" : truncated ? "Recent captures" : "Filed notes";
  const open = (page: string) => { close(); openPage(page); };
  const receipt = (data: NotificationData) => {
    const { page, label } = filing(data);
    return page ? <BasedButton variant="secondary" label={label} onClick={() => open(page)} /> : <small>{label}</small>;
  };

  useEffect(() => {
    if (!client?.getState().ready || !writable || panel || voice) return;
    let cancelled = false;
    void recoverVoice().then(note => {
      if (cancelled || !note) return;
      draft.current = note;
      setError("An unsent recording was recovered. Retry to save it to Inbox.");
      show("retry");
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [client, writable, panel, voice, client?.getState().ready]);

  const save = useCallback(async (item: Note) => {
    if (!client || saving.current) return;
    draft.current = item;
    saving.current = true;
    show("saving");
    const staged = item.file && await stageVoice(item);
    try {
      const { persistent, storageWarnings } = client.getState().status;
      if (!persistent || (item.file && storageWarnings?.some(w => w.includes("assets:")))) {
        throw new Error("Storage unavailable. Keep a copy before leaving.");
      }
      const page = await saveCapture(client, item);
      // The Inbox snapshot is bounded. An older draft can commit outside the preview.
      if (page !== derivedID("capture-page-v1", item.source, item.id)) {
        throw new Error("Inbox hasn’t confirmed the note yet.");
      }
      if (item.text) { unsent.acknowledge(JSON.stringify(item)); setNote(textDraft("")); }
      if (item.file) await forgetVoice(item).catch(() => {});
      show("saved");
      feel("success");
    } catch (e) {
      const reason = e instanceof Error ? e.message : "Couldn’t save this note.";
      setError(item.file && !staged ? reason + " Only in memory. Download before leaving." : reason);
      show("retry");
      feel("error");
    } finally { saving.current = false; }
  }, [client, unsent]);

  const review = () => {
    const waiting = kept.current;
    if (!waiting) return;
    kept.current = undefined;
    draft.current = waiting.item;
    setError(waiting.reason);
    setVoice(undefined);
    show("retry");
  };
  // After Stop the note saves itself and goes to Inbox, where it is transcribed and filed. No sheet, no "Done".
  const keep = useCallback(async (item: Note) => {
    if (!client) return;
    setVoice("saving");
    const staged = await stageVoice(item);
    try {
      const { persistent, storageWarnings } = client.getState().status;
      if (!persistent || storageWarnings?.some(w => w.includes("assets:"))) {
        throw new Error("Storage unavailable. Keep a copy before leaving.");
      }
      const page = await saveCapture(client, item);
      if (page !== derivedID("capture-page-v1", item.source, item.id)) {
        throw new Error("Inbox hasn’t confirmed the note yet.");
      }
      // The note is in Inbox. A failed cleanup of the device copy must not read as "not saved".
      await forgetVoice(item).catch(() => {});
      setVoice(undefined);
      setFiled(true);
      // Während der Aufnahme schaltet iOS die Haptik stumm; erst hier kommt sie wieder an.
      feel("success");
    } catch (e) {
      const reason = e instanceof Error ? e.message : "Couldn’t save this note.";
      kept.current = { item, reason: staged ? reason : reason + " Only in memory. Download before leaving." };
      setVoice("failed");
      feel("error");
      if (!shown.current) review();
    }
  }, [client]);

  const stop = () => {
    setVoice("saving");
    recording.current?.stop();
  };
  const cancel = () => {
    permission.current?.abort();
    setVoice(undefined);
  };
  // Hiding the app, locking the phone or opening another tab no longer ends the recording. It ends with Stop.
  useEffect(() => () => {
    permission.current?.abort();
    recording.current?.stop();
  }, []);

  const fail = (reason: string) => {
    setVoice(undefined);
    feel("error");
    if (shown.current) return;
    setError(reason);
    show("error");
  };
  const start = async () => {
    const request = new AbortController();
    permission.current = request;
    setFiled(false);
    setVoice("starting");
    feel("medium");
    try {
      const session = await recordNote(request.signal, (file, duration, id) => {
        recording.current = undefined;
        if (!file.size) { fail("No audio recorded. Check your microphone."); return; }
        void keep({ id, source: "inbox", at: Date.now(), duration, file });
      });
      if (request.signal.aborted) return;
      if (!session) { setVoice(undefined); return; }
      recording.current = session;
      setVoice("recording");
    } catch {
      if (request.signal.aborted) return;
      fail("Microphone unavailable. Check permission or write a note instead.");
    }
  };
  const capture = useEffectEvent((event: Event) => {
    if (!client || !writable || panel || !client.getState().ready || !(event instanceof CustomEvent)) return;
    if (event.detail === "text") show("text");
    // The microphone starts a note and, while one runs, ends it.
    if (event.detail === "voice" && voice === "recording") stop();
    else if (event.detail === "voice" && !voice) void start();
  });
  useEffect(() => {
    const listener = (event: Event) => capture(event);
    window.addEventListener(QUICK_NOTE, listener);
    return () => window.removeEventListener(QUICK_NOTE, listener);
  }, []);
  if (!client) return null;
  const exportDraft = () => {
    const item = draft.current!;
    const file = item.file ?? new File([item.text ?? ""], "Note.txt", { type: "text/plain" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(file);
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  };
  const submit = () => {
    if (panel === "text" && text.trim()) void save(note);
  };
  const close = () => {
    draft.current = undefined;
    show(undefined);
  };
  const discard = async () => {
    if (draft.current?.text) edit("");
    try { if (draft.current?.file) await forgetVoice(draft.current); }
    catch { setError("Couldn’t remove the recovered file."); show("retry"); return; }
    close();
  };
  const busy = panel === "saving" || panel === "retry" || panel === "discard";
  const saved = panel === "saved" && draft.current
    ? notes.find(n => n.id === derivedID("capture-inbox-v1", "inbox", draft.current!.id))?.data : undefined;
  const status = client.getState().status;
  const temporary = !status.persistent || status.storageWarnings?.some(w => w.includes("assets:"));
  const play = (data?: NotificationData) => data?.captureFile?.mime?.startsWith("audio/")
    ? <Playback key={data.captureFile.id} client={client} file={data.captureFile} /> : null;
  return <>
    {inbox && (notes.length || truncated) ? <section className="phone-pending">
      <BasedNavRow label={queueTitle} count={pending.length} testID="phone-pending" onClick={() => show("queue")} />
    </section> : null}
    {writable && openRecording ? <section className="phone-capture">
      <BasedIconButton label="Record a voice note" testID="voice-note" icon={<Icon name="mic" size={22} />} onClick={toggleVoiceNote} />
    </section> : null}
    {voice === "recording" && recording.current ? <RecordingBar session={recording.current} onStop={stop} />
      : voice === "starting" ? <BasedRecordingBar testID="phone-recording" tone="quiet" label="Starting microphone…"
          action={<BasedButton variant="secondary" label="Cancel" onClick={cancel} />} />
      : voice === "saving" ? <BasedRecordingBar testID="phone-recording" tone="quiet" label="Saving voice note…" />
      : voice === "failed" ? <BasedRecordingBar testID="phone-recording" tone="failed" label="Voice note not saved"
          action={<BasedButton variant="secondary" label="Review" onClick={review} />} />
      : null}
    <BasedToast open={filed && !voice} onClose={() => setFiled(false)} testID="phone-voice-saved"
      action={<BasedButton variant="ghost" label="Open" onClick={() => { setFiled(false); openInbox(); }} />}>Voice note saved to Inbox</BasedToast>
    {panel ? <BasedDialog open testID="phone-note" busy={busy} form title={panel === "text" ? (status.persistent ? "Quick note" : "Temporary note") : panel === "queue" ? queueTitle : "Inbox"}
      onClose={close} {...(panel === "text" ? { onSubmit: submit } : {})}
      actions={panel === "text" ? <BasedButton variant="primary" label="Save" disabled={!text.trim()} onClick={submit} />
        : panel === "discard" ? <>
            <BasedButton variant="secondary" label="Keep" onClick={() => show("retry")} />
            <BasedButton variant="danger" label="Discard" onClick={discard} />
          </>
        : panel === "retry" ? <>
            <BasedButton variant="ghost" label="Discard…" onClick={() => show("discard")} />
            <BasedButton variant="primary" label="Retry" onClick={() => void save(draft.current!)} />
          </>
        : !busy ? <BasedButton variant="primary" label="Done" onClick={close} /> : null}>
      {temporary && panel !== "text" ? <span role="alert">Temporary storage. Notes may disappear on reload.</span> : null}
      {panel === "text" ? <BasedTextArea label="Note" value={text} onChange={edit} autoFocus /> : null}
      {panel === "saving" ? <span role="status">Saving…</span> : null}
      {panel === "error" || panel === "retry" ? <span role="alert">{error}</span> : null}
      {panel === "discard" ? <span>This removes the unsaved draft from this screen.</span> : null}
      {panel === "retry" ? <BasedButton variant="secondary" label="Download a copy" onClick={exportDraft} /> : null}
      {panel === "saved" ? <>
        <span role="status">Saved on this device</span>
        {/* Sobald der Text da ist, heißt die Notiz nach dem Gesagten: das zeigt, dass die Aufnahme verstanden wurde. */}
        {saved && draft.current?.file && !isGeneratedVoiceTitle(saved.title) ? <strong data-testid="phone-heard">{saved.title}</strong> : null}
        {saved ? receipt(saved) : <small>Waiting for filing · Outside the recent Inbox preview</small>}
        {draft.current?.file ? <Playback client={client} file={draft.current.file} /> : play(saved)}
      </> : null}
      {panel === "queue" && truncated ? <small>Only the latest Inbox entries are shown.</small> : null}
      {panel === "queue" ? [...pending, ...notes.filter(n => !waiting(n.data))].map(({ id, data }) => (
        <section key={id} className="phone-note-row" aria-label={data.title}>
          <BasedNavRow label={data.title} onClick={() => { if (data.target?.type === "page") { close(); openPage(data.target.id); } }} />
          {play(data)}
          {receipt(data)}
          {data.captureFiling && (data.captureIdea || data.captureFile?.mime?.startsWith("audio/")) ? <small>{data.captureFiling.status === "failed" ? "Copy failed · " + (data.captureFiling.reason ?? data.captureFiling.filename)
            : data.captureFiling.status === "copied" ? "File copied to " + data.captureFiling.folder + "/" + data.captureFiling.filename : "Waiting for file sync"}</small> : null}
        </section>
      )) : null}
    </BasedDialog> : null}
  </>;
}
