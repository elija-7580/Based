// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useCallback, useEffect, useRef, useState } from "react";
import { derivedID } from "@based/core";
import type { NotificationData, unreadCount } from "@based/brain/inbox";
import { BasedButton, BasedDialog, BasedIconButton, BasedNavRow, BasedTextArea } from "@based/ui/astryx";
import { editorClient } from "../editorSlot.js";
import { Icon } from "../icons.js";
import { saveCapture } from "../inbox/capture.js";
import { recordNote } from "./voiceNote.js";
import type { StoreClient } from "../worker/client.js";

type Recording = NonNullable<Awaited<ReturnType<typeof recordNote>>>;
type Notes = Parameters<typeof unreadCount>[0];
type Note = Parameters<typeof saveCapture>[1];
type Panel = "text" | "starting" | "recording" | "saving" | "discard" | "retry" | "error" | "saved" | "queue";

function Playback({ client, file }: { client: StoreClient; file: NonNullable<NotificationData["captureFile"]> }) {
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
        const result = await client.assetGet(file.id);
        if (!result.ok) throw new Error(result.message);
        if (!audio.isConnected) return;
        audio.src = URL.createObjectURL(new Blob([result.bytes], { type: file.mime ?? "" }));
      }
      await audio.play();
    } catch { setFailed(true); }
    finally { setLoading(false); }
  }
  return <>
    <audio ref={player} onPlaying={() => setPlaying(true)} onPause={() => setPlaying(false)} />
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
  return <span>Recording · {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</span>;
}

export function PhoneCapture({ inbox, writable, notifications = [], openPage }: {
  inbox: boolean; writable: boolean; notifications: Notes | undefined; openPage: (id: string) => void;
}) {
  const client = editorClient();
  const [panel, show] = useState<Panel>();
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const recording = useRef<Recording | undefined>(undefined);
  const draft = useRef<Note | undefined>(undefined);
  const saving = useRef(false);
  const permission = useRef<AbortController | undefined>(undefined);
  // A manual dismissal cancels filing on the server too. Keep failed and pending transfers.
  const notes = notifications.filter(n => n.data.kind === "capture" && n.data.captureID && n.data.state !== "done");

  const save = useCallback(async (item: Note) => {
    if (!client || saving.current) return;
    draft.current = item;
    saving.current = true;
    show("saving");
    try {
      const { persistent, storageWarnings } = client.getState().status;
      if (!persistent || (item.file && storageWarnings?.some(w => w.includes("assets:")))) {
        throw new Error("Storage unavailable. Keep a copy before leaving.");
      }
      const page = await saveCapture(client, item);
      const id = derivedID("capture-inbox-v1", item.source, item.id);
      if (!client.getState().agents?.notifications?.some(n => n.id === id && n.data.target?.id === page)) {
        throw new Error("Inbox hasn’t confirmed the note yet.");
      }
      setText("");
      show("saved");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t save this note.");
      show("retry");
    } finally { saving.current = false; }
  }, [client]);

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

  if (!client) return null;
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
    if (panel === "text" && text.trim()) void save({ id: crypto.randomUUID(), source: "inbox", at: Date.now(), text });
  };
  const close = () => {
    permission.current?.abort();
    draft.current = undefined;
    show(undefined);
  };
  const busy = panel === "recording" || panel === "saving" || panel === "retry" || panel === "discard";
  const saved = panel === "saved" && draft.current
    ? notes.find(n => n.id === derivedID("capture-inbox-v1", "inbox", draft.current!.id))?.data : undefined;
  const status = client.getState().status;
  const temporary = !status.persistent || status.storageWarnings?.some(w => w.includes("assets:"));
  const play = (data?: NotificationData) => data?.captureFile?.mime?.startsWith("audio/")
    ? <Playback key={data.captureFile.id} client={client} file={data.captureFile} /> : null;
  return <>
    {inbox && notes.length ? <section className="phone-pending">
      <BasedNavRow label="Waiting for filing" count={notes.length} testID="phone-pending" onClick={() => show("queue")} />
    </section> : null}
    {writable ? <section className="phone-capture" aria-label="Quick capture">
      <BasedIconButton label="Text note" testID="phone-text" icon={<Icon name="edit" size={22} />} onClick={() => show("text")} />
      <BasedIconButton label="Voice note" testID="phone-voice" icon={<Icon name="mic" size={22} />} onClick={start} />
    </section> : null}
    {panel ? <BasedDialog open testID="phone-note" busy={busy} form title={panel === "text" ? "Text note" : panel === "queue" ? "Waiting for filing" : panel === "recording" || panel === "starting" ? "Voice note" : "Inbox"}
      onClose={close} {...(panel === "text" ? { onSubmit: submit } : {})}
      actions={panel === "text" ? <BasedButton variant="primary" label="Save" disabled={!text.trim()} onClick={submit} />
        : panel === "recording" ? <BasedButton variant="primary" label="Stop" icon={<Icon name="stop" />} onClick={stop} />
        : panel === "starting" ? <BasedButton variant="secondary" label="Cancel" onClick={close} />
        : panel === "discard" ? <>
            <BasedButton variant="secondary" label="Keep" onClick={() => show("retry")} />
            <BasedButton variant="danger" label="Discard" onClick={() => { setText(""); close(); }} />
          </>
        : panel === "retry" ? <>
            <BasedButton variant="ghost" label="Discard…" onClick={() => show("discard")} />
            <BasedButton variant="primary" label="Retry" onClick={() => void save(draft.current!)} />
          </>
        : !busy ? <BasedButton variant="primary" label="Done" onClick={close} /> : null}>
      {temporary ? <span role="alert">Temporary storage. Notes may disappear on reload.</span> : null}
      {panel === "text" ? <BasedTextArea label="Note" value={text} onChange={setText} autoFocus /> : null}
      {panel === "recording" ? <RecordingTime session={recording.current!} /> : null}
      {panel === "starting" ? <span role="status">Starting microphone…</span> : null}
      {panel === "saving" ? <span role="status">Saving…</span> : null}
      {panel === "error" || panel === "retry" ? <span role="alert">{error}</span> : null}
      {panel === "discard" ? <span>This removes the unsaved draft from this screen.</span> : null}
      {panel === "retry" ? <BasedButton variant="secondary" label="Download a copy" onClick={exportDraft} /> : null}
      {panel === "saved" ? <>
        <span role="status">{temporary ? "" : "Saved on this device · "}Waiting for filing</span>
        {play(saved)}
      </> : null}
      {panel === "queue" ? notes.map(({ id, data }) => (
        <section key={id} className="phone-note-row" aria-label={data.title}>
          <BasedNavRow label={data.title} onClick={() => { if (data.target?.type === "page") { close(); openPage(data.target.id); } }} />
          {play(data)}
          {data.captureFiling ? <small>{data.captureFiling.status === "failed" ? "Copy failed · " + (data.captureFiling.reason ?? data.captureFiling.filename)
            : data.captureFiling.status === "copied" ? "File copied to " + data.captureFiling.folder + "/" + data.captureFiling.filename : "Waiting for file sync"}</small> : null}
        </section>
      )) : null}
    </BasedDialog> : null}
  </>;
}
