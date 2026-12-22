// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { derivedID, isGeneratedVoiceTitle } from "@based/core";
import type { NotificationData, unreadCount } from "@based/brain/inbox";
import { BasedButton, BasedDialog, BasedIconButton, BasedNavRow, BasedTextArea } from "@based/ui/astryx";
import { editorClient } from "../editorSlot.js";
import { Icon } from "../icons.js";
import { toggleVoiceNote } from "../inbox/VoiceNote.js";
import { saveCapture } from "../inbox/capture.js";
import { composerDraft } from "../shell/composerDraft.js";
import { forgetVoice, recoverVoice, stageVoice } from "./recovery.js";
import { filing, waiting } from "./filing.js";
import { QUICK_NOTE } from "./PhoneQuickActions.js";
import { recordNote } from "./voiceNote.js";
import type { StoreClient } from "../worker/client.js";

type Recording = NonNullable<Awaited<ReturnType<typeof recordNote>>>;
type Notes = Parameters<typeof unreadCount>[0];
type Note = Parameters<typeof saveCapture>[1];
type Panel = "text" | "starting" | "recording" | "saving" | "discard" | "retry" | "error" | "saved" | "queue";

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

function RecordingTime({ session }: { session: Recording }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setSeconds(Math.floor(session.elapsed())), 250);
    return () => clearInterval(timer);
  }, [session]);
  // Die Zeit groß in der Mitte, darüber der rote Punkt (Vorbild Voicenotes; Elija, 22.12.2026).
  return <span className="phone-rec"><span className="phone-rec-state">Recording</span><span className="sr-only"> · </span><strong>{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</strong></span>;
}

export function PhoneCapture({ inbox, openRecording, writable, notifications = [], openPage }: {
  inbox: boolean; openRecording: boolean; writable: boolean; notifications: Notes | undefined; openPage: (id: string) => void;
}) {
  const client = editorClient();
  const [panel, show] = useState<Panel>();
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
    if (!client?.getState().ready || !writable || panel) return;
    let cancelled = false;
    void recoverVoice().then(note => {
      if (cancelled || !note) return;
      draft.current = note;
      setError("An unsent recording was recovered. Retry to save it to Inbox.");
      show("retry");
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [client, writable, panel, client?.getState().ready]);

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
      if (staged) await forgetVoice(item);
      show("saved");
    } catch (e) {
      const reason = e instanceof Error ? e.message : "Couldn’t save this note.";
      setError(item.file && !staged ? reason + " Only in memory. Download before leaving." : reason);
      show("retry");
    } finally { saving.current = false; }
  }, [client, unsent]);

  const stop = () => {
    show("saving");
    recording.current?.stop();
  };
  useEffect(() => {
    const hide = () => { if (document.hidden) recording.current?.stop(); };
    document.addEventListener("visibilitychange", hide);
    return () => {
      permission.current?.abort();
      document.removeEventListener("visibilitychange", hide);
      recording.current?.stop();
    };
  }, []);

  const start = async () => {
    const request = new AbortController();
    permission.current = request;
    show("starting");
    try {
      const session = await recordNote(request.signal, (file, duration) => {
        recording.current = undefined;
        if (!file.size) {
          setError("No audio recorded. Check your microphone.");
          show("error");
          return;
        }
        void save({ id: crypto.randomUUID(), source: "inbox", at: Date.now(), duration, file });
      });
      if (request.signal.aborted) return;
      if (!session) { show(undefined); return; }
      recording.current = session;
      show("recording");
    } catch {
      if (request.signal.aborted) return;
      setError("Microphone unavailable. Check permission or write a note instead.");
      show("error");
    }
  };
  const capture = useEffectEvent((event: Event) => {
    if (!client || !writable || panel || !client.getState().ready || !(event instanceof CustomEvent)) return;
    if (event.detail === "text") show("text");
    if (event.detail === "voice") void start();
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
    permission.current?.abort();
    draft.current = undefined;
    show(undefined);
  };
  const discard = async () => {
    if (draft.current?.text) edit("");
    try { if (draft.current?.file) await forgetVoice(draft.current); }
    catch { setError("Couldn’t remove the recovered file."); show("retry"); return; }
    close();
  };
  const busy = panel === "recording" || panel === "saving" || panel === "retry" || panel === "discard";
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
    {panel ? <BasedDialog open testID="phone-note" busy={busy} form title={panel === "text" ? (status.persistent ? "Quick note" : "Temporary note") : panel === "queue" ? queueTitle : panel === "recording" || panel === "starting" ? "Voice note" : "Inbox"}
      onClose={close} {...(panel === "text" ? { onSubmit: submit } : {})}
      actions={panel === "text" ? <BasedButton variant="primary" label="Save" disabled={!text.trim()} onClick={submit} />
        : panel === "recording" ? <BasedButton variant="primary" label="Stop" icon={<Icon name="stop" />} onClick={stop} />
        : panel === "starting" ? <BasedButton variant="secondary" label="Cancel" onClick={close} />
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
      {panel === "recording" ? <RecordingTime session={recording.current!} /> : null}
      {panel === "starting" ? <span role="status">Starting microphone…</span> : null}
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
