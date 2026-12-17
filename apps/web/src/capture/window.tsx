// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { BasedButton, BasedField } from "@based/ui/astryx";
import { RecordingBlock, RecordingControls } from "@based/editor";
import { timecode } from "@based/core";
import { encodeWav, toMono16k, WHISPER_RATE } from "@based/brain/localmodels";
import type { AudioCapture } from "@based/brain";
import { isTauri } from "../desktop.js";
import { startBrowserCapture } from "../meeting/capture.js";
import { saveCapture } from "../inbox/capture.js";
import type { StoreClient } from "../worker/client.js";
import { Filing } from "./filing.js";
import "./window.css";

const key = "based.idea.draft.v1";
type Draft = { id: string; at: number; text: string };
function draft(): Draft {
  try {
    const d: Draft = JSON.parse(localStorage.getItem(key) ?? "null");
    if (d && typeof d.text === "string" && typeof d.id === "string" && Number.isFinite(d.at)) return d;
  } catch { /* Storage disabled. The workspace write still needs its own receipt. */ }
  return { id: crypto.randomUUID(), at: Date.now(), text: "" };
}

async function wav(blob: Blob) {
  const ctx = new OfflineAudioContext(1, 1, WHISPER_RATE);
  const audio = await ctx.decodeAudioData(await blob.arrayBuffer());
  const samples = toMono16k(Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i)), audio.sampleRate);
  if (!samples.length) throw new Error("Empty recording");
  const bytes = encodeWav(samples);
  const stamp = new Date().toTimeString().slice(0, 8).replaceAll(":", "-");
  return { file: new File([new Uint8Array(bytes)], "Idee " + stamp + ".wav", { type: "audio/wav" }), duration: samples.length / WHISPER_RATE };
}

async function closePanel() {
  if (isTauri()) {
    const { getCurrentWebviewWindow } = await import("@tauri-apps/api/webviewWindow");
    await getCurrentWebviewWindow().close();
  } else window.close();
}

function CaptureWindow({ client }: { client: StoreClient }) {
  const { status, error } = useSyncExternalStore(client.subscribe, client.getState);
  const [item, setItem] = useState(draft);
  const [filing, setFiling] = useState(false);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState("");
  const [saved, setSaved] = useState(false);
  const [paused, setPaused] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [mic, setMic] = useState<AudioCapture>();
  const [audio, setAudio] = useState<Blob>();
  const locked = useRef(false);

  const available = status?.persistent && status.state !== "readonly" && !error;
  const blocked = !available || !!busy || saved;
  const message = error || status?.state === "readonly" ? "Speichern gesperrt. Prüfe den Speicherplatz in Based."
    : status.state === "starting" ? "Öffne den lokalen Speicher…" : !available ? "Kein dauerhafter Speicher. Öffne Based im normalen Fenster."
    : status.state === "local" ? "Bleibt auf diesem Gerät." : status.state === "offline" || status.state === "error"
      ? "Offline. Based synchronisiert später." : "Wird zuerst auf diesem Gerät gesichert.";

  function edit(text: string) {
    const next = { ...item, text };
    setItem(next);
    setProblem("");
    try { localStorage.setItem(key, JSON.stringify(next)); }
    catch { setProblem("Entwurf nicht gesichert. Speichere die Idee vor dem Schließen."); }
  }

  async function start() {
    if (blocked || locked.current || mic || item.text.trim()) return;
    locked.current = true;
    setProblem("");
    setBusy("Warte auf die Mikrofonfreigabe…");
    try {
      const capture = await startBrowserCapture({ systemAudio: false, onChunk() {} });
      setMic(capture);
      setItem({ id: crypto.randomUUID(), at: Date.now(), text: "" });
    } catch { setProblem("Mikrofon nicht verfügbar. Erlaube Based den Zugriff und versuche es erneut."); }
    finally { locked.current = false; setBusy(""); }
  }

  async function save() {
    if (locked.current || saved || (!mic && (blocked || (!audio && !item.text.trim())))) return;
    locked.current = true;
    setBusy("Speichere auf diesem Gerät…");
    setProblem("");
    let recording = audio;
    try {
      if (mic) {
        setMic(undefined);
        const [track] = await mic.stop();
        if (!(track?.data instanceof Blob) || !track.data.size) throw new Error("Empty audio");
        recording = track.data;
        setAudio(recording);
      }
      if (!available) throw new Error("No persistent workspace");
      const entry = recording ? await wav(recording) : { text: item.text.trim() };
      const receipt = await saveCapture(client, { id: item.id, source: "inbox", at: recording ? item.at : Date.now(), ...entry });
      if (!receipt) throw new Error("Missing receipt");
      try { localStorage.removeItem(key); } catch { /* The stable ID also protects a replay. */ }
      setSaved(true);
      setAudio(undefined);
      setTimeout(() => { void closePanel().catch(() => undefined); }, 400);
    } catch {
      setProblem(mic && !recording ? "Aufnahme leer. Prüfe das Mikrofon und versuche es erneut."
        : "Speichern nicht bestätigt. Lass das Fenster offen und versuche es erneut.");
      locked.current = false;
    } finally { setBusy(""); }
  }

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
      else void closePanel().catch(() => undefined);
    }
    function warn(e: BeforeUnloadEvent) { if (!saved && (mic || audio || busy)) e.preventDefault(); }
    window.addEventListener("keydown", keydown, true);
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("keydown", keydown, true);
      window.removeEventListener("beforeunload", warn);
    };
  });

  return <section className="idea-window" aria-label="Idee festhalten" onKeyDown={e => e.stopPropagation()}>
    {filing ? <Filing client={client} back={() => setFiling(false)} /> : saved ? <p role="status">Auf diesem Gerät gespeichert. Du findest die Idee im Eingang.</p> : <>
      <p className="idea-hint" role={problem ? "alert" : "status"}>{problem || busy || message}</p>
      {mic ? <RecordingBlock recording compact status="recording">
        <span className="t-desc">{paused ? "Pausiert" : "Mikrofon läuft"}</span>
        <span className="t-meta">{timecode(seconds)} / 5:00</span>
        <RecordingControls paused={paused} stop={() => void save()} toggle={() => {
          if (paused) mic.resume(); else mic.pause();
          setPaused(!paused);
        }} />
      </RecordingBlock> : audio ? <BasedButton label="Erneut speichern" disabled={blocked} variant="primary" onClick={() => void save()} />
        : <>
          <BasedField label="Idee" labelHidden placeholder="Idee eingeben oder aufnehmen"
            value={item.text} onChange={edit} autoFocus disabled={!!busy}
            onKeyDown={e => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing && !e.repeat) { e.preventDefault(); void save(); }
            }} />
          <footer>
            <BasedButton label="Aufnehmen" onClick={() => void start()} disabled={blocked || !!item.text.trim()} />
            <BasedButton label="Ablage" variant="ghost" disabled={!!busy} onClick={() => setFiling(true)} />
            <BasedButton label="Schließen" keys="Esc" variant="ghost" disabled={!!busy} onClick={() => void closePanel().catch(() => undefined)} />
            <BasedButton label="Speichern" keys="Enter" variant="primary" disabled={blocked || !item.text.trim()} onClick={() => void save()} />
          </footer>
        </>}
    </>}
  </section>;
}

export function mountCapture(client: StoreClient) {
  const panel = document.createElement("div");
  document.body.append(panel);
  createRoot(panel).render(<CaptureWindow client={client} />);
}
