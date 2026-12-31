// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { prepareSpeech } from "./dictationAudio.js";
import { isGuest } from "../shell/guest.js";
import { syncConfig } from "../shell/storage.js";
import { transcriptionServers, type TranscriptionServer } from "../meeting/servers.js";


export const languages = [
  { id: "auto", label: "Detect language" }, { id: "de-AT", label: "Deutsch (AT)" },
  { id: "de-DE", label: "Deutsch (DE)" }, { id: "de-CH", label: "Deutsch (CH)" },
  { id: "en", label: "English" }, { id: "fr", label: "Français" }, { id: "it", label: "Italiano" },
  { id: "es", label: "Español" }, { id: "pt", label: "Português" }, { id: "nl", label: "Nederlands" },
];
const key = "based.dictation.language";
export function dictationLanguage() {
  try {
    const stored = localStorage.getItem(key);
    return languages.find(l => l.id === stored)?.id ?? "auto";
  } catch { return "auto"; }
}
export function rememberLanguage(language: string) {
  try { localStorage.setItem(key, language); } catch { /* private browsing */ }
}

export function alternativeServer(local: TranscriptionServer) {
  if (!local.local || isGuest()) return;
  const sync = syncConfig.get();
  if (!sync?.url || sync.url.replace(/\/+$/, "") === local.url.replace(/\/+$/, "")) return;
  return { local: false, url: sync.url, token: sync.token };
}

export async function readyServer(signal: AbortSignal, only?: TranscriptionServer | "local" | "server") {
  if (isGuest()) return;
  const { whisperReady } = await import("../meeting/whisper.js");
  for (const server of await transcriptionServers()) {
    if (typeof only === "string" ? server.local !== (only === "local")
      : only && (only.local !== server.local || only.url !== server.url || only.token !== server.token)) continue;
    if (signal.aborted || isGuest()) return;
    if (!server.local && (syncConfig.get()?.url !== server.url || syncConfig.get()?.token !== server.token)) continue;
    if (await whisperReady(server, (url, init) => fetch(url, { ...init, redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) }))) return server;
  }
}

export const maxDictationSeconds = 15 * 60;
type Events = { preview(text: string, stream?: MediaStream): void; transcribing?(): void; finish(text: string, error?: string): void; valid?(): boolean };
const changed = "Your Based server changed. Start dictation again.";
const failed = "Based could not transcribe this recording. Check the connection and voice model.";

/** Keep audio in memory only. Pin the server chosen before recording. Never fall back to another speech service. */
export function recordDictation(server: TranscriptionServer, language: string, events: Events) {
  const controller = new AbortController();
  const { signal } = controller;
  const chunks: Blob[] = [];
  let stream: MediaStream | undefined;
  let recorder: MediaRecorder | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let started = false, stopping = false;
  const current = () => events.valid?.() !== false && !isGuest() && (server.local || (syncConfig.get()?.url === server.url && syncConfig.get()?.token === server.token));
  const release = () => {
    const owned = stream;
    stream = undefined;
    owned?.getTracks().forEach(track => {
      track.removeEventListener("ended", disconnected);
      track.stop();
    });
  };
  const abort = () => {
    if (signal.aborted) return;
    controller.abort();
    unsubscribe();
    clearTimeout(timer);
    chunks.length = 0;
    if (recorder?.state === "recording") {
      try { recorder.stop(); } catch { /* already ended */ }
    }
    release();
  };
  const finish = (text: string, error?: string) => {
    if (signal.aborted) return;
    abort();
    events.finish(text, error);
  };
  const disconnected = () => finish("", "Your microphone disconnected. Check the audio input and try again.");
  const unsubscribe = syncConfig.subscribe(() => { if (!current()) finish("", changed); });
  const transcribe = async () => {
    if (signal.aborted) return;
    clearTimeout(timer);
    release();
    if (!stopping || !chunks.length) return finish("", "No complete recording. Try again.");
    if (!current()) return finish("", changed);
    events.transcribing?.();
    timer = setTimeout(() => finish("", "The Based server took too long. Try again."), 540_000);
    try {
      const { serverWhisper, decodeInBrowser } = await import("../meeting/whisper.js");
      if (signal.aborted) return;
      const whisper = serverWhisper(server, {
        async decode(data) {
          const { channels, sampleRate } = await decodeInBrowser(data);
          signal.throwIfAborted();
          return prepareSpeech(channels, sampleRate);
        },
        fetcher: (url, init) => {
          signal.throwIfAborted();
          if (!current()) throw new Error(changed);
          return fetch(url, { ...init, signal, redirect: "error" });
        },
      });
      const data = new Blob(chunks, { type: recorder?.mimeType || chunks[0]?.type });
      chunks.length = 0;
      const { segments } = await whisper.final([{ role: "microphone", index: 0, offset: 0, data }],
        { language: language.split("-")[0], vocabulary: [] });
      if (!current()) return finish("", changed);
      const text = segments.map(s => s.t).join(" ").trim();
      finish(text, text ? undefined : "No speech detected. Try again closer to the microphone.");
    } catch { finish("", failed); }
  };
  const stop = () => {
    if (signal.aborted || stopping) return;
    stopping = true;
    if (!recorder || !started) return finish("");
    clearTimeout(timer);
    timer = setTimeout(() => finish("", "Recording did not finish. Try again."), 5000);
    try { recorder.stop(); } catch { finish("", "Could not finish recording."); }
    release();
  };
  const start = async () => {
    if (!current()) return finish("", changed);
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, noiseSuppression: true, echoCancellation: true, autoGainControl: true } });
      if (signal.aborted) return release();
      if (!current()) return finish("", changed);
      for (const track of stream.getTracks()) {
        if (track.readyState === "ended") return disconnected();
        track.addEventListener("ended", disconnected);
      }
      recorder = new MediaRecorder(stream);
      recorder.onstart = () => {
        if (stopping || signal.aborted) return;
        if (!current()) return finish("", changed);
        started = true;
        events.preview("Listening…", stream);
      };
      recorder.ondataavailable = e => { if (!signal.aborted && e.data.size) chunks.push(e.data); };
      recorder.onstop = () => { void transcribe(); };
      recorder.onerror = () => finish("", "Recording stopped unexpectedly. Try again.");
      recorder.start(1000);
      timer = setTimeout(stop, maxDictationSeconds * 1000);
    } catch (e) {
      finish("", e instanceof Error && e.name === "NotAllowedError"
        ? "Allow microphone access to dictate." : "Could not start the microphone. Check the audio input.");
    }
  };
  void start();
  return { stop, abort };
}
