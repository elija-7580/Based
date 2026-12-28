// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { composing } from "../shell/composing.js";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { installKeyHints } from "../shell/keyHints.js";
import { createRoot } from "react-dom/client";
import { BasedButton, BasedField } from "@based/ui/astryx";
import { RecordingBlock, RecordingControls } from "@based/editor";
import { timecode } from "@based/core";
import { draftKey, submitIdea } from "./outbox.js";
import type { AudioCapture } from "@based/brain";
import { isTauri } from "../desktop.js";
import { startBrowserCapture } from "../meeting/capture.js";
import type { StoreClient } from "../worker/client.js";
import { Filing } from "./filing.js";
import { discardRecording, journalRecording, recoverRecordings } from "./recordingJournal.js";
import "./window.css";

type Draft = { id: string; at: number; text: string; submitted?: boolean };
function draft(key: string): Draft {
  try {
    const d: Draft = JSON.parse(localStorage.getItem(key) ?? "null");
    if (d && typeof d.text === "string" && typeof d.id === "string" && Number.isFinite(d.at)) return d;
  } catch { /* Storage disabled. The workspace write still needs its own receipt. */ }
  return { id: crypto.randomUUID(), at: Date.now(), text: "" };
}

async function closePanel() {
  if (isTauri()) {
    const { getCurrentWebviewWindow } = await import("@tauri-apps/api/webviewWindow");
    await getCurrentWebviewWindow().close();
  } else window.close();
}

function CaptureWindow({ client, node }: { client: StoreClient; node: string }) {
  const { status, error } = useSyncExternalStore(client.subscribe, client.getState);
  const key = draftKey(node);
  const [item, setItem] = useState(() => draft(key));
  const [filing, setFiling] = useState(false);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState("");
  const [saved, setSaved] = useState(false);
  const [paused, setPaused] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [mic, setMic] = useState<AudioCapture>();
  const [audio, setAudio] = useState<Blob>();
  const locked = useRef(false);
  const journal = useRef<ReturnType<typeof journalRecording>>(undefined);
  /** Der Entwurf ließ sich nicht sichern: Schließen fragt dann einmal nach (Astra, E1-023). */
  const unkept = useRef<"typed" | "warned">(undefined);
  function leave() {
    if (unkept.current === "typed" && !saved && item.text.trim()) {
      unkept.current = "warned";
      return setProblem("This idea is not backed up. Save it, or close again to discard it.");
    }
    unkept.current = undefined;
    void closePanel().catch(() => undefined);
  }

  const available = status?.persistent && status.state !== "readonly" && !error;
  const blocked = !available || !!busy || saved;
  const message = error || status?.state === "readonly" ? "Saving is blocked. Check storage in Based."
    : status.state === "starting" ? "Opening local storage…" : !available ? "No permanent storage. Open Based in a regular window."
    : status.state === "local" ? "Stays on this device." : status.state === "offline" || status.state === "error"
      ? "Offline. Based syncs later." : "Saved on this device first.";

  function edit(text: string) {
    const next = { ...item, id: crypto.randomUUID(), text };
    setItem(next);
    setProblem("");
    unkept.current = undefined;
    try { localStorage.setItem(key, JSON.stringify(next)); }
    catch { unkept.current = "typed"; setProblem("Draft not backed up. Save the idea before you close."); }
  }

  async function start() {
    if (blocked || locked.current || mic || item.text.trim()) return;
    locked.current = true;
    setProblem("");
    setBusy("Waiting for microphone access…");
    try {
      const id = crypto.randomUUID(), at = Date.now();
      // Wie bei der Sprachnotiz: jedes Stück geht sofort auf die Platte, der nächste Start von Based bietet es an (Astra, E1-007).
      const tape = journalRecording(node, id, at);
      const capture = await startBrowserCapture({ systemAudio: false, onChunk: (c) => tape.append(c.data as Blob, c.end) })
        .catch((e: unknown) => { void tape.discard(); throw e; });
      journal.current = tape;
      setMic(capture);
      setItem({ id, at, text: "" });
    } catch { setProblem("Microphone unavailable. Allow access for Based and try again."); }
    finally { locked.current = false; setBusy(""); }
  }

  async function save() {
    if (locked.current || saved || (!mic && (blocked || (!audio && !item.text.trim())))) return;
    locked.current = true;
    setBusy("Saving on this device…");
    setProblem("");
    let recording = audio;
    try {
      if (mic) {
        setMic(undefined);
        const [track] = await mic.stop().catch(() => []);
        if (track?.data instanceof Blob && track.data.size) recording = track.data;
        else {
          await journal.current?.close();
          recording = (await recoverRecordings(node).catch(() => [])).find((r) => r.id === item.id)?.file;
        }
        if (!recording) throw new Error("Empty audio");
        setAudio(recording);
      }
      if (!available) throw new Error("No persistent workspace");
      const entry = recording ? { bytes: await recording.arrayBuffer() } : { text: item.text.trim() };
      const at = recording || item.submitted ? item.at : Date.now();
      if (!recording && !item.submitted) {
        const submitted = { ...item, at, submitted: true };
        setItem(submitted);
        try {
          if (JSON.parse(localStorage.getItem(key) ?? "null")?.id === item.id) localStorage.setItem(key, JSON.stringify(submitted));
        } catch { /* IndexedDB still persists the submission before delivery. */ }
      }
      await submitIdea(client, { node, id: item.id, at, ...entry }, () => {
        // Der Ausgang hält die Aufnahme jetzt selbst. Bliebe die Sicherung, böte Based dieselbe Idee zweimal an.
        if (recording) void (journal.current?.discard() ?? discardRecording(item.id));
      });
      setSaved(true);
      setAudio(undefined);
      setTimeout(() => { void closePanel().catch(() => undefined); }, 400);
    } catch {
      setProblem(mic && !recording ? "The recording is empty. Check the microphone and try again."
        : "Not confirmed as saved. Keep this window open and try again.");
      locked.current = false;
    } finally { setBusy(""); }
  }

  useEffect(() => installKeyHints(window), []);
  useEffect(() => {
    if (!mic) return;
    const timer = setInterval(() => {
      setSeconds(mic.elapsed());
      if (mic.elapsed() >= 300) void save();
    }, 250);
    return () => clearInterval(timer);
  }, [mic, available]);

  useEffect(() => {
    function keydown(e: KeyboardEvent) {
      if (e.isComposing || e.repeat || e.key !== "Escape" || busy || audio) return;
      if (filing && document.querySelector('[role="menu"]')) return;
      e.preventDefault();
      e.stopPropagation();
      if (filing) setFiling(false);
      else if (mic) void save();
      else leave();
    }
    function warn(e: BeforeUnloadEvent) { if (!saved && (mic || audio || busy || unkept.current)) e.preventDefault(); }
    window.addEventListener("keydown", keydown, true);
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("keydown", keydown, true);
      window.removeEventListener("beforeunload", warn);
    };
  });

  return <section className="idea-window" aria-label="Capture idea" onKeyDown={e => e.stopPropagation()}>
    {filing ? <Filing client={client} back={() => setFiling(false)} /> : saved ? <p role="status">Saved on this device. Find the idea in Inbox.</p> : <>
      <p className="idea-hint" role={problem ? "alert" : "status"}>{problem || busy || (item.submitted ? "Not confirmed as saved. Try again." : message)}</p>
      {mic ? <RecordingBlock recording compact status="recording">
        <span className="t-desc">{paused ? "Paused" : "Microphone on"}</span>
        <span className="t-meta">{timecode(seconds)} / 5:00</span>
        <RecordingControls paused={paused} stop={() => void save()} toggle={() => {
          if (paused) mic.resume(); else mic.pause();
          setPaused(!paused);
        }} />
      </RecordingBlock> : audio ? <BasedButton label="Save again" disabled={blocked} variant="primary" onClick={() => void save()} />
        : <>
          <BasedField label="Idea" labelHidden placeholder="Type or record an idea"
            value={item.text} onChange={edit} autoFocus disabled={!!busy || item.submitted}
            onKeyDown={e => {
              if (e.key === "Enter" && !composing(e) && !e.repeat) { e.preventDefault(); void save(); }
            }} />
          <footer>
            <BasedButton label="Record" onClick={() => void start()} disabled={blocked || !!item.text.trim()} />
            <BasedButton label="Filing" variant="ghost" disabled={!!busy} onClick={() => setFiling(true)} />
            <BasedButton label="Close" keys="Esc" variant="ghost" disabled={!!busy} onClick={leave} />
            <BasedButton label={item.submitted ? "Save again" : "Save"} keys={item.submitted ? undefined : "Enter"} variant="primary" disabled={blocked || !item.text.trim()} onClick={() => void save()} />
          </footer>
        </>}
    </>}
  </section>;
}

export function mountCapture(client: StoreClient, node: string) {
  const panel = document.createElement("div");
  document.body.append(panel);
  createRoot(panel).render(<CaptureWindow client={client} node={node} />);
}
