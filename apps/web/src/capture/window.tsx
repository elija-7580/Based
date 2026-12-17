// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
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

  const available = status?.persistent && status.state !== "readonly" && !error;
  const blocked = !available || !!busy || saved;
  const message = error || status?.state === "readonly" ? "Speichern gesperrt. Prüfe den Speicherplatz in Based."
    : status.state === "starting" ? "Öffne den lokalen Speicher…" : !available ? "Kein dauerhafter Speicher. Öffne Based im normalen Fenster."
    : status.state === "local" ? "Bleibt auf diesem Gerät." : status.state === "offline" || status.state === "error"
      ? "Offline. Based synchronisiert später." : "Wird zuerst auf diesem Gerät gesichert.";

  function edit(text: string) {
    const next = { ...item, id: crypto.randomUUID(), text };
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
      const entry = recording ? { bytes: await recording.arrayBuffer() } : { text: item.text.trim() };
      const at = recording || item.submitted ? item.at : Date.now();
      if (!recording && !item.submitted) {
        const submitted = { ...item, at, submitted: true };
        setItem(submitted);
        try {
          if (JSON.parse(localStorage.getItem(key) ?? "null")?.id === item.id) localStorage.setItem(key, JSON.stringify(submitted));
        } catch { /* IndexedDB still persists the submission before delivery. */ }
      }
      await submitIdea(client, { node, id: item.id, at, ...entry });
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
      <p className="idea-hint" role={problem ? "alert" : "status"}>{problem || busy || (item.submitted ? "Speichern nicht bestätigt. Versuche es erneut." : message)}</p>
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
            value={item.text} onChange={edit} autoFocus disabled={!!busy || item.submitted}
            onKeyDown={e => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing && !e.repeat) { e.preventDefault(); void save(); }
            }} />
          <footer>
            <BasedButton label="Aufnehmen" onClick={() => void start()} disabled={blocked || !!item.text.trim()} />
            <BasedButton label="Ablage" variant="ghost" disabled={!!busy} onClick={() => setFiling(true)} />
            <BasedButton label="Schließen" keys="Esc" variant="ghost" disabled={!!busy} onClick={() => void closePanel().catch(() => undefined)} />
            <BasedButton label={item.submitted ? "Erneut speichern" : "Speichern"} keys={item.submitted ? undefined : "Enter"} variant="primary" disabled={blocked || !item.text.trim()} onClick={() => void save()} />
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
