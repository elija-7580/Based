// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { BasedAsk, BasedButton, BasedDialog } from "@based/ui/astryx";
import { comboLabel } from "@based/ui";
import type { AudioCapture, QuickCapture } from "@based/brain";
import { listenForVoiceNote } from "../desktop.js";
import { meetingHost } from "../editorSlot.js";
import { startBrowserCapture } from "../meeting/capture.js";
import type { StoreClient } from "../worker/client.js";
import { prepareCapture, transcribeCapture } from "./capture.js";
import { discardRecording, journalRecording, RECORDING_UNKEPT, recoverRecordings } from "../capture/recordingJournal.js";
import { VoiceRecording } from "../components/viewParts.js";
import { isGuest } from "../shell/guest.js";
import { deviceNode } from "../shell/storage.js";
import "./voiceNote.css";

export const VOICE_NOTE = "based:voice-note";
export const voiceKeys = () => comboLabel("Mod+Alt+Shift+M", /Mac|iPhone|iPad/.test(navigator.platform));
export function toggleVoiceNote() {
  window.dispatchEvent(new Event(VOICE_NOTE));
}

interface Draft { id: string; at: number; file: File; duration: number; item?: QuickCapture }
type State =
  | { kind: "request" | "saving" }
  | { kind: "recording"; capture: AudioCapture; paused: boolean; id: string; journal: ReturnType<typeof journalRecording>; /** Liegt nur im Arbeitsspeicher. */ unkept?: boolean }
  | { kind: "error"; message: string; draft?: Draft; /** Neu aufnehmen kann helfen. */ again?: boolean };

function Download({ file }: { file: File }) {
  const [url, setURL] = useState("");
  useEffect(() => {
    const local = URL.createObjectURL(file);
    setURL(local);
    return () => URL.revokeObjectURL(local);
  }, [file]);
  return url ? <a download={file.name} href={url}>Download original</a> : null;
}

/** One in-flight permission request, recording or save, even on repeated key presses. */
export function VoiceNote({ client, enabled, recover = true, onSaved }: {
  client: StoreClient; enabled: boolean; recover?: boolean; onSaved: (page: string) => void;
}) {
  const [state, setState] = useState<State>();
  const current = useRef<State | undefined>(undefined);
  const change = (next: State | undefined) => { current.current = next; setState(next); };

  async function save(draft: Draft) {
    change({ kind: "saving" });
    let page: string;
    try {
      const { at, duration, id, file } = draft;
      draft.item ??= await prepareCapture(client, { at, duration, id, file, source: "inbox" });
      page = await client.agents<string>({ op: "saveCapture", item: draft.item });
      if (!page) throw new Error("No receipt");
    } catch {
      change({ kind: "error", draft, message: draft.file.size > 64 * 1024 * 1024
        ? "This recording is over 64 MB. Download the original before closing."
        : "Save not confirmed. Retry or download the original before closing." });
      return;
    }
    // Neither navigation nor transcription can make a receipt unconfirmed.
    const gone = settled(draft.id);
    transcribeCapture(page, draft.item);
    change(undefined);
    try { onSaved(page); }
    catch { change({ kind: "error", message: "Saved to Inbox. Open the recording there." }); }
    void gone.then(offerNext);
  }

  /** Entschieden (gespeichert oder verworfen): die Sicherung geht weg und wird in diesem Fenster nicht noch einmal angeboten. */
  const handled = useRef(new Set<string>());
  const settled = (id: string) => { handled.current.add(id); return discardRecording(id); };
  const device = () => isGuest() ? undefined : deviceNode.get();
  const offers = useRef(false);
  /** Die nächste abgerissene Aufnahme anbieten; jede Entscheidung führt zur nächsten (Astra, E1-024). */
  const offerNext = async () => {
    if (!offers.current) return;
    const cut = (await recoverRecordings(device()).catch(() => [])).find((r) => !handled.current.has(r.id));
    if (!offers.current || !cut || current.current) return;
    change({ kind: "error", draft: cut, message: "A recording was interrupted before it was saved. Save it to Inbox or download it." });
  };
  /** Der Rekorder endete leer oder mit einem Fehler: was bis dahin gesichert ist, bleibt und wird gleich angeboten (Astra, E1-008). */
  const salvage = async (live: Extract<State, { kind: "recording" }>) => {
    await live.journal.close();
    const cut = (await recoverRecordings(device()).catch(() => [])).find((r) => r.id === live.id);
    change(cut ? { kind: "error", draft: cut, message: "The recording ended with an error. Save what was recorded to Inbox or download it." }
      : { kind: "error", message: "No audio was saved. Check your microphone and try again.", again: true });
  };

  async function stop() {
    const live = current.current;
    if (live?.kind !== "recording") return;
    change({ kind: "saving" });
    try {
      const [track] = await live.capture.stop();
      if (!(track?.data instanceof Blob) || !track.data.size) throw new Error("Empty audio");
      void live.journal.close();
      const at = Date.now();
      const suffix = track.name.split(".").pop();
      const date = new Date(at);
      const stamp = [date.getHours(), date.getMinutes(), date.getSeconds()].map(n => String(n).padStart(2, "0")).join("-");
      const file = new File([track.data], "Voice note " + stamp + "." + suffix, { type: track.mime });
      return save({ id: live.id, at, file, duration: Math.max(track.duration, 0.01) });
    } catch {
      await salvage(live);
    }
  }

  const toggle = async () => {
    if (current.current?.kind === "recording") return stop();
    if (current.current) return;
    if (!enabled) return change({ kind: "error", message: "Open a writable workspace to record a voice note." });
    const host = meetingHost();
    if (host?.getState().recording) return change({ kind: "error", message: "Stop the current recording first." });
    host?.stopPlayback();
    const request: State = { kind: "request" };
    void VoiceRecording.preload();
    change(request);
    try {
      // Jedes Stück geht sofort auf die Platte: wird die App vor „Stop“ beendet, ist die Aufnahme beim nächsten Start da.
      const id = crypto.randomUUID();
      let unkept = false, ended = false;
      const journal = journalRecording(device(), id, Date.now(), undefined, () => {
        unkept = true;
        if (current.current?.kind === "recording" && current.current.id === id) change({ ...current.current, unkept });
      });
      // Mikrofon abgezogen oder entzogen: es kommt nichts mehr dazu. Sichern, was da ist, statt weiter „Recording“ zu zeigen.
      const lostMicrophone = () => {
        ended = true;
        if (current.current?.kind !== "recording" || current.current.id !== id) return;
        client.showNotice("The microphone was disconnected, so the recording stopped.");
        void stop();
      };
      const capture = await startBrowserCapture({ systemAudio: false, onChunk: (c) => journal.append(c.data as Blob, c.end), onEnded: lostMicrophone })
        .catch((e: unknown) => { void journal.discard(); throw e; });
      if (current.current !== request) { await capture.stop(); void journal.discard(); return; }
      change({ kind: "recording", capture, paused: false, id, journal, unkept });
      if (ended) lostMicrophone();
    } catch {
      if (current.current === request) change({ kind: "error", message: "Microphone unavailable. Allow access in system or browser settings and try again.", again: true });
    }
  };

  useEffect(() => {
    const trigger = () => { void toggle(); };
    window.addEventListener(VOICE_NOTE, trigger);
    return () => window.removeEventListener(VOICE_NOTE, trigger);
  });
  useLayoutEffect(() => {
    if (!enabled && current.current?.kind === "request") {
      change({ kind: "error", message: "Open a writable workspace to record a voice note." });
    }
  }, [enabled]);
  // Eine Aufnahme, die vor „Stop“ abgerissen ist (App beendet, Absturz): als ungespeicherter Entwurf anbieten.
  // On the phone the capture sheet offers the same recording (phone/PhoneCapture.tsx). One offer, not two dialogs.
  useEffect(() => {
    if (!enabled || !recover) return;
    offers.current = true;
    void offerNext();
    return () => { offers.current = false; };
  }, [enabled, recover]);
  // Keep Stop available even if the workspace loses write access mid-recording.
  useEffect(() => {
    const subscription = listenForVoiceNote(toggleVoiceNote).catch(() => undefined);
    return () => { void subscription.then(off => off?.()); };
  }, []);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      const s = current.current;
      if (s && (s.kind === "recording" || s.kind === "saving" || (s.kind === "error" && s.draft))) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      const s = current.current;
      current.current = undefined;
      // Die Sperre geht auf, damit der nächste Start die Aufnahme anbieten kann.
      if (s?.kind === "recording") void s.capture.stop().catch(() => undefined).then(() => s.journal.close());
    };
  }, []);

  if (!state) return null;
  const draft = state.kind === "error" ? state.draft : undefined;
  return <BasedDialog open title="Voice note" testID="voice-dialog" busy={state.kind === "saving" || !!draft}
    {...(state.kind === "error" && state.again ? { actions: <BasedButton label="Try again" variant="primary" onClick={() => { change(undefined); void toggle(); }} /> } : {})}
    onClose={() => state.kind === "recording" ? void stop() : change(undefined)}>
    {state.kind === "request" && <span role="status">Waiting for microphone access…</span>}
    {state.kind === "saving" && <span role="status">Saving recording…</span>}
    {state.kind === "recording" && <VoiceRecording capture={state.capture} paused={state.paused} stop={() => void stop()} toggle={() => {
      if (state.paused) state.capture.resume(); else state.capture.pause();
      change({ ...state, paused: !state.paused });
    }} />}
    {state.kind === "recording" && state.unkept ? <span role="alert" className="t-desc">{RECORDING_UNKEPT}</span> : null}
    {state.kind === "error" && <span role="alert" className="t-desc">{state.message}</span>}
    {draft && <>
      <Download file={draft.file} />
      {draft.file.size <= 64 * 1024 * 1024 && <BasedButton label="Retry saving" variant="primary" onClick={() => void save(draft)} />}
      <Discard key={draft.id} onDiscard={() => { change(undefined); void settled(draft.id).then(offerNext); }} />
    </>}
  </BasedDialog>;
}

/** Die einzige Kopie der Aufnahme: der erste Klick fragt an Ort und Stelle nach (wie „Delete forever“ im Papierkorb). */
export function Discard({ onDiscard }: { onDiscard: () => void }) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <BasedButton label="Discard unsaved recording" variant="ghost" onClick={() => setAsking(true)} />;
  return <BasedAsk label="Discard forever" onConfirm={onDiscard} cancelLabel="Keep recording" onCancel={() => setAsking(false)} />;
}
