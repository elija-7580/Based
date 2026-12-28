// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// BSD-226: Aufnahme im Browser/Tauri – Mikrofon über getUserMedia + MediaRecorder, optional Tab-/Systemton über
// getDisplayMedia (nur Chromium liefert dort Ton). Mikrofon und geteilter Ton sind getrennte Spuren (Me / Others).
// Live-Stücke gehen jede Sekunde an den Transcriber; nach dem Stop gibt es je Spur eine Datei.
import type { AudioCapture, CaptureOptions, CapturedTrack } from "@based/brain";
import type { AudioTrackRole } from "@based/core";
import { trackName } from "../capture/recordingJournal.js";
import { isTauri } from "../desktop.js";
import { nativeSystemAudioReady, startNativeSystemAudio, type NativeSystemTrack } from "./nativeSystemAudio.js";

const media = (): MediaDevices | undefined => (typeof navigator === "undefined" ? undefined : navigator.mediaDevices);

export function canRecordAudio(): boolean {
  return typeof MediaRecorder !== "undefined" && typeof media()?.getUserMedia === "function";
}

/**
 * Tab-/Systemton gibt es im Browser nur in Chromium über getDisplayMedia (Firefox und Safari liefern dort keinen Ton).
 * In der Mac-App nimmt die Hülle den Systemton selbst auf (macOS 14.2+, nativeSystemAudio.ts).
 */
export function canCaptureSystemAudio(): boolean {
  if (!canRecordAudio()) return false;
  if (isTauri()) return nativeSystemAudioReady();
  if (typeof media()?.getDisplayMedia !== "function") return false;
  const ua = navigator.userAgent;
  return /Chrome\/|Chromium\/|Edg\//.test(ua) && !/Firefox\//.test(ua);
}

function pickMime(): string | undefined {
  for (const m of ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"]) {
    if (MediaRecorder.isTypeSupported(m)) return m;
  }
  return undefined;
}

/** Reicht für Sprache und hält auch drei Stunden unter der Dateigrenze des Servers (100 MiB; ohne Angabe sind es ~128 kbit/s). */
const SPEECH_BITS = 64_000;

/** Uhr ohne Pausen. */
class Clock {
  private startedAt = performance.now();
  private pausedAt: number | undefined;
  private pausedTotal = 0;
  pause() {
    this.pausedAt ??= performance.now();
  }
  resume() {
    if (this.pausedAt !== undefined) this.pausedTotal += performance.now() - this.pausedAt;
    this.pausedAt = undefined;
  }
  seconds(): number {
    const now = this.pausedAt ?? performance.now();
    return Math.max(0, (now - this.startedAt - this.pausedTotal) / 1000);
  }
}

interface Track {
  role: AudioTrackRole;
  recorder: MediaRecorder;
  parts: Blob[];
  lastEnd: number;
  /** Aufnahmezeit, zu der die Spur von selbst endete (Kopfhörer weg, Teilen beendet). */
  endedAt?: number;
  /** Der Rekorder ist fertig und hat sein letztes Stück geliefert (auch wenn der Browser ihn anhält). */
  closed: Promise<void>;
}

class BrowserCapture implements AudioCapture {
  readonly roles: AudioTrackRole[];
  private readonly clock = new Clock();
  private stopped = false;

  constructor(private readonly tracks: Track[], private readonly streams: MediaStream[], readonly warning: string | undefined, { onChunk, onWarning, onEnded }: Pick<CaptureOptions, "onChunk" | "onWarning" | "onEnded">, private readonly native?: NativeSystemTrack) {
    this.roles = [...tracks.map((t) => t.role), ...(this.native ? ["system" as const] : [])];
    for (const t of tracks) {
      t.recorder.ondataavailable = (e) => {
        if (e.data.size === 0) return;
        t.parts.push(e.data);
        const end = this.clock.seconds();
        onChunk({ role: t.role, start: t.lastEnd, end, data: e.data, mime: t.recorder.mimeType });
        t.lastEnd = end;
      };
      t.recorder.start(1000);
    }
    // Kopfhörer abgezogen, Gerät weg, „Stop sharing“: die Spur endet, ohne dass jemand Stop drückt. Der Browser meldet das
    // nur hier; ohne diese Meldung liefe die Uhr weiter und das Meeting endete mit Stille.
    const live = new Set<AudioTrackRole>(this.roles);
    this.tracks.forEach((t) => {
      for (const audio of t.recorder.stream?.getAudioTracks() ?? []) audio.addEventListener("ended", () => {
        if (this.stopped || !live.delete(t.role)) return;
        t.endedAt = this.clock.seconds();
        if (live.size === 0) { this.clock.pause(); onEnded?.(); }
        else onWarning?.(t.role === "microphone" ? "The microphone was disconnected. Only the other people are recorded from now on." : "Sharing ended, so only your microphone is recorded from now on.");
      });
    });
  }

  pause() {
    this.native?.pause();
    this.clock.pause();
    for (const t of this.tracks) if (t.recorder.state === "recording") t.recorder.pause();
  }

  resume() {
    this.clock.resume();
    this.native?.resume();
    for (const t of this.tracks) if (t.recorder.state === "paused") t.recorder.resume();
  }

  elapsed() {
    return this.clock.seconds();
  }

  async stop(): Promise<CapturedTrack[]> {
    if (this.stopped) return [];
    this.stopped = true;
    const duration = this.clock.seconds();
    // Hat der Browser den Rekorder schon angehalten, kann sein letztes Stück noch unterwegs sein: kurz darauf warten.
    const done = this.tracks.map((t) => {
      if (t.recorder.state !== "inactive") { t.recorder.stop(); return t.closed; }
      return Promise.race([t.closed, new Promise<void>((resolve) => setTimeout(resolve, 1000))]);
    });
    const system = this.native?.stop();
    await Promise.all(done);
    for (const s of this.streams) for (const tr of s.getTracks()) tr.stop();
    const round = (seconds: number) => Math.round(seconds * 100) / 100;
    const out: CapturedTrack[] = this.tracks.map((t) => {
      const mime = (t.recorder.mimeType || "audio/webm").split(";")[0]!;
      return { role: t.role, data: new Blob(t.parts, { type: mime }), mime, duration: round(t.endedAt ?? duration), name: trackName(t.role, mime) };
    });
    if (system) {
      for (const p of await system) out.push({ role: "system", data: p.data, mime: p.mime, offset: p.start, duration: p.duration, name: trackName("system", p.mime) });
    }
    return out;
  }
}

/** Startet die Aufnahme (fragt nach dem Mikrofon und ggf. nach dem geteilten Tab/Bildschirm). */
export async function startBrowserCapture(opts: CaptureOptions): Promise<AudioCapture> {
  const devices = media();
  if (!devices || !canRecordAudio()) throw new Error("Recording isn't available on this device.");
  // Die Uhr gehört der Aufnahme, die erst nach dem Start des Systemtons entsteht; bis dahin zählt 0.
  const clockRef: { seconds?: () => number } = {};
  const mic = await devices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  const streams = [mic];
  let native: NativeSystemTrack | undefined;
  try {
    return await begin();
  } catch (e) {
    // Scheitert der Rekorder, darf das Mikrofon (und der geteilte Ton) nicht weiterlaufen: niemand hielte es mehr an.
    for (const s of streams) for (const tr of s.getTracks()) tr.stop();
    void native?.stop().catch(() => undefined);
    throw e;
  }

  async function begin(): Promise<AudioCapture> {
    const mime = pickMime();
    const recorder = (s: MediaStream) => new MediaRecorder(s, { audioBitsPerSecond: SPEECH_BITS, ...(mime ? { mimeType: mime } : {}) });
    const track = (role: AudioTrackRole, s: MediaStream): Track => {
      const r = recorder(s);
      return { role, recorder: r, parts: [], lastEnd: 0, closed: new Promise((resolve) => r.addEventListener("stop", () => resolve(), { once: true })) };
    };
    const tracks: Track[] = [track("microphone", mic)];
    let warning: string | undefined;
    if (opts.systemAudio && isTauri()) {
      // Mac-App: Systemton aus der Hülle (Core-Audio-Tap), kein Teilen-Dialog.
      try {
        native = await startNativeSystemAudio({
          seconds: () => clockRef.seconds?.() ?? 0,
          onChunk: (c) => opts.onChunk({ role: "system", ...c }),
          onWarning: opts.onWarning,
        });
      } catch (e) {
        const why = e instanceof Error ? e.message : typeof e === "string" ? e : "System audio couldn't start.";
        warning = `${why} Only your microphone is recorded.`;
      }
    } else if (opts.systemAudio) {
      try {
        const shared = await devices!.getDisplayMedia({ video: true, audio: true });
        streams.push(shared);
        const audio = shared.getAudioTracks();
        if (audio.length === 0) {
          for (const tr of shared.getTracks()) tr.stop();
          warning = "No audio was shared, so only your microphone is recorded. Tick “Share audio” when choosing the tab.";
        } else {
          tracks.push(track("system", new MediaStream(audio)));
        }
      } catch {
        for (const s of streams.splice(1)) for (const tr of s.getTracks()) tr.stop();
        warning = "Sharing was cancelled, so only your microphone is recorded.";
      }
    }
    const capture = new BrowserCapture(tracks, streams, warning, opts, native);
    clockRef.seconds = () => capture.elapsed();
    return capture;
  }
}
