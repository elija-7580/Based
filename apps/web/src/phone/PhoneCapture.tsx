// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useCallback, useEffect, useRef, useState } from "react";
import { derivedID } from "@based/core";
import type { AudioCapture } from "@based/brain";
import type { NotificationData, unreadCount } from "@based/brain/inbox";
import { BasedButton, BasedDialog, BasedIconButton, BasedNavRow, BasedTextArea } from "@based/ui/astryx";
import { editorClient } from "../editorSlot.js";
import { Icon } from "../icons.js";
import { saveCapture } from "../inbox/capture.js";
import { startBrowserCapture } from "../meeting/capture.js";
import type { StoreClient } from "../worker/client.js";

type Notes = Parameters<typeof unreadCount>[0];
type Note = Parameters<typeof saveCapture>[1];
type Panel = "text" | "starting" | "recording" | "saving" | "retry" | "error" | "saved" | "queue";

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

function RecordingTime({ session }: { session: AudioCapture }) {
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
  const recording = useRef<AudioCapture | undefined>(undefined);
  const draft = useRef<Note | undefined>(undefined);
  const saving = useRef(false);
  const active = useRef(false);
  const notes = notifications.filter(n => n.data.kind === "capture" && n.data.captureID && n.data.state !== "done");

  const save = useCallback(async (item: Note) => {
    if (!client || saving.current) return;
    draft.current = item;
    saving.current = true;
    show("saving");
    try {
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

  const stop = useCallback(async () => {
    const session = recording.current;
    if (!session) return;
    recording.current = undefined;
    show("saving");
    try {
      const [track] = await session.stop();
      if (!(track?.data instanceof Blob) || !track.data.size) throw new Error("No audio recorded. Check your microphone.");
      const name = "Voice note · " + new Date().toLocaleTimeString() + "." + (track.mime === "audio/wav" ? "wav" : track.name.split(".").pop());
      await save({ id: crypto.randomUUID(), source: "inbox", at: Date.now(), duration: track.duration,
        file: new File([track.data], name, { type: track.mime }) });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t finish recording.");
      show("error");
    }
  }, [save]);

  useEffect(() => {
    active.current = true;
    const hide = () => { if (document.hidden) void stop(); };
    document.addEventListener("visibilitychange", hide);
    return () => {
      active.current = false;
      document.removeEventListener("visibilitychange", hide);
      void stop();
    };
  }, [stop]);

  if (!client) return null;
  const start = async () => {
    show("starting");
    try {
      recording.current = await startBrowserCapture({ systemAudio: false, onChunk: () => {} });
      if (!active.current || document.hidden) { void stop(); return; }
      show("recording");
    } catch {
      setError("Microphone unavailable. Check permission or write a note instead.");
      show("error");
    }
  };
  const submit = () => {
    if (panel === "text" && text.trim()) void save({ id: crypto.randomUUID(), source: "inbox", at: Date.now(), text });
  };
  const close = () => show(undefined);
  const busy = panel === "starting" || panel === "recording" || panel === "saving";
  const saved = notes.find(n => n.data.captureID === draft.current?.id)?.data;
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
    {panel ? <BasedDialog open testID="phone-note" busy={busy} form title={panel === "text" ? "Text note" : panel === "queue" ? "Waiting for filing" : busy && panel !== "saving" ? "Voice note" : "Inbox"}
      onClose={close} {...(panel === "text" ? { onSubmit: submit } : {})}
      actions={panel === "text" ? <BasedButton variant="primary" label="Save" disabled={!text.trim()} onClick={submit} />
        : panel === "recording" ? <BasedButton variant="primary" label="Stop" icon={<Icon name="stop" />} onClick={stop} />
        : panel === "retry" ? <BasedButton variant="primary" label="Retry" onClick={() => void save(draft.current!)} />
        : !busy ? <BasedButton variant="primary" label="Done" onClick={close} /> : null}>
      {temporary ? <span role="alert">Temporary storage. Notes may disappear on reload.</span> : null}
      {panel === "text" ? <BasedTextArea label="Note" value={text} onChange={setText} autoFocus /> : null}
      {panel === "recording" ? <RecordingTime session={recording.current!} /> : null}
      {panel === "starting" ? <span role="status">Starting microphone…</span> : null}
      {panel === "saving" ? <span role="status">Saving…</span> : null}
      {panel === "error" || panel === "retry" ? <span role="alert">{error}</span> : null}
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
