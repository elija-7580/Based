// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Meeting-Aufnahme in der Mac-App (14.12.2026): Systemton über die Hülle (apps/desktop/src-tauri/src/system_audio.rs,
// Core-Audio-Tap). WKWebView hat kein getDisplayMedia mit Ton, deshalb fehlte in der Mac-App bisher alles, was die
// anderen im Call sagen. Die Hülle liefert 16 kHz mono i16; hier wird daraus je Sekunde ein WAV-Stück für die
// Live-Transkription und nach dem Stop eine WAV-Datei als Spur „system“.
import { isTauri } from "../desktop.js";
import { productName } from "../shell/beta.js";

export type NativeSystemAudioStatus = "ok" | "old-macos" | "unsupported";

let status: NativeSystemAudioStatus | undefined;

async function invoke<T>(cmd: string): Promise<T> {
  const { invoke: call } = await import("@tauri-apps/api/core");
  return call<T>(cmd);
}

/** Fragt die Hülle einmal, ob sie Systemton aufnehmen kann (macOS 14.2+). */
export async function probeNativeSystemAudio(): Promise<NativeSystemAudioStatus> {
  if (status !== undefined) return status;
  if (!isTauri()) return (status = "unsupported");
  try {
    const s = await invoke<string>("system_audio_status");
    status = s === "ok" || s === "old-macos" ? s : "unsupported";
  } catch {
    status = "unsupported";
  }
  return status;
}

/** Synchron für die Oberfläche: erst nach `probeNativeSystemAudio` wahr. */
export function nativeSystemAudioReady(): boolean {
  return status === "ok";
}

/** Nur für Tests. */
export function setNativeSystemAudioStatusForTest(s: NativeSystemAudioStatus | undefined): void {
  status = s;
}

/** WAV-Datei (PCM 16 bit, mono) aus i16-Stücken. */
export function wavBlob(parts: readonly Int16Array[], rate: number): Blob {
  const samples = parts.reduce((n, p) => n + p.length, 0);
  const header = new DataView(new ArrayBuffer(44));
  const text = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) header.setUint8(at + i, s.charCodeAt(i));
  };
  text(0, "RIFF");
  header.setUint32(4, 36 + samples * 2, true);
  text(8, "WAVE");
  text(12, "fmt ");
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true); // PCM
  header.setUint16(22, 1, true); // mono
  header.setUint32(24, rate, true);
  header.setUint32(28, rate * 2, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  text(36, "data");
  header.setUint32(40, samples * 2, true);
  return new Blob([header.buffer, ...parts.map((p) => p.slice().buffer)], { type: "audio/wav" });
}

/**
 * Eine Datei fasst höchstens so viel (≈ 27,5 MiB). Als eine Datei war der Systemton ab etwa 55 Minuten größer, als der
 * Server annimmt (100 MiB, zwischen zwei Servern 32 MiB), und blieb auf dem Mac.
 */
export const PIECE_SECONDS = 15 * 60;
/** So weit vor der Grenze wird die leiseste Stelle gesucht, damit der Schnitt nicht in ein Wort fällt. */
const QUIET_WINDOW = 20;

/** Ein abgeholtes Stück Systemton (Sekunden ab Beginn der Aufnahme, ohne Pausen). */
export interface PcmChunk { start: number; end: number; pcm: Int16Array }
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Abgeholte Stücke → WAV-Dateien von höchstens `limit` Sekunden. Gleiche Stücke ergeben immer dieselben Dateien. */
export function wavPieces(chunks: readonly PcmChunk[], rate: number, limit = PIECE_SECONDS): { data: Blob; start: number; duration: number }[] {
  // Wie laut es am Übergang vor Stück `i` ist (je 50 ms davor und danach).
  const loudness = (i: number) => {
    const n = Math.floor(rate / 20);
    const mean = (p: Int16Array) => p.reduce((sum, x) => sum + Math.abs(x), 0) / Math.max(1, p.length);
    return mean(chunks[i - 1]!.pcm.subarray(-n)) + mean(chunks[i]!.pcm.subarray(0, n));
  };
  const cuts = [0];
  let samples = 0;
  for (let i = 0; i < chunks.length; i++) {
    const from = cuts[cuts.length - 1]!;
    if (samples + chunks[i]!.pcm.length > limit * rate && i > from) {
      let best = i, quiet = loudness(i), back = 0;
      for (let j = i - 1; j > from; j--) {
        back += chunks[j]!.pcm.length;
        if (back > Math.min(QUIET_WINDOW, limit / 2) * rate) break;
        const l = loudness(j);
        if (l < quiet) { quiet = l; best = j; }
      }
      cuts.push(best);
      samples = 0;
      for (let j = best; j < i; j++) samples += chunks[j]!.pcm.length;
    }
    samples += chunks[i]!.pcm.length;
  }
  return chunks.length === 0 ? [] : cuts.map((from, k) => {
    const to = cuts[k + 1] ?? chunks.length;
    const start = round2(chunks[from]!.start);
    const end = to < chunks.length ? chunks[to]!.start : chunks[to - 1]!.end;
    return { data: wavBlob(chunks.slice(from, to).map((c) => c.pcm), rate), start, duration: Math.max(0.01, round2(end - start)) };
  });
}

/** Sekunden ohne jedes Signal, nach denen die Aufnahme auf die macOS-Freigabe hinweist. */
export const SILENT_HINT_AFTER = 20;
export const SILENT_HINT =
  `No sound from your Mac so far. If others are talking, allow ${productName()} under System Settings → Privacy & Security → Screen & System Audio Recording (System Audio Recording Only), then start again.`;

/** Es kommt seit `SILENT_HINT_AFTER` Sekunden gar nichts mehr an (auch keine Stille). */
export const LOST_HINT = "Based no longer gets the sound of your Mac, so only your microphone is recorded right now. Stop and start again to record the others.";

export interface NativeSystemTrack {
  pause(): void;
  resume(): void;
  /** Die Aufnahme als eine oder mehrere Dateien (`wavPieces`). */
  stop(): Promise<{ data: Blob; mime: string; start: number; duration: number }[]>;
}

export interface NativeSystemOptions {
  /** Aufnahmezeit ohne Pausen (gleiche Uhr wie das Mikrofon). */
  seconds: () => number;
  onChunk: (c: { start: number; end: number; data: Blob; mime: string }) => void;
  onWarning?: ((message: string) => void) | undefined;
  /** Abholtakt in ms (Tests kürzer). */
  intervalMs?: number;
}

/** Startet den Systemton in der Hülle. Wirft mit einer lesbaren Meldung, wenn es nicht geht. */
export async function startNativeSystemAudio(o: NativeSystemOptions): Promise<NativeSystemTrack> {
  const rate = await invoke<number>("system_audio_start");
  const parts: PcmChunk[] = [];
  let paused = false;
  let lastEnd = o.seconds();
  let heard = false;
  let silentSamples = 0;
  let warned = false;
  /** Aufnahmezeit, bis zu der zuletzt etwas ankam. */
  let arrived = lastEnd;
  let lost = false;
  const missing = (end: number) => {
    if (lost || end - arrived < SILENT_HINT_AFTER) return;
    lost = true;
    // Kam noch nie etwas, fehlt meist die Freigabe von macOS.
    if (!parts.length) { if (!warned) o.onWarning?.(SILENT_HINT); warned = true; } else o.onWarning?.(LOST_HINT);
  };
  let busy: Promise<void> = Promise.resolve();

  // Zustand und Zeit beim Aufruf festhalten: pause() holt erst ab und schaltet dann um.
  const pull = () => {
    const skip = paused;
    const end = o.seconds();
    busy = busy.then(async () => {
      let bytes: ArrayBuffer;
      try {
        bytes = await invoke<ArrayBuffer>("system_audio_take");
      } catch {
        if (!skip) missing(end);
        return;
      }
      if (skip || bytes.byteLength < 2) {
        lastEnd = end;
        if (!skip) missing(end);
        return;
      }
      arrived = end;
      lost = false;
      const pcm = new Int16Array(bytes.slice(0, bytes.byteLength - (bytes.byteLength % 2)));
      parts.push({ start: lastEnd, end, pcm });
      if (!heard) {
        if (pcm.some((s) => s !== 0)) heard = true;
        else {
          silentSamples += pcm.length;
          if (!warned && silentSamples >= SILENT_HINT_AFTER * rate) {
            warned = true;
            o.onWarning?.(SILENT_HINT);
          }
        }
      }
      o.onChunk({ start: lastEnd, end, data: wavBlob([pcm], rate), mime: "audio/wav" });
      lastEnd = end;
    });
  };
  const timer = setInterval(pull, o.intervalMs ?? 1000);

  return {
    pause() {
      pull();
      paused = true;
    },
    resume() {
      pull();
      paused = false;
    },
    async stop() {
      clearInterval(timer);
      pull();
      await busy;
      await invoke("system_audio_stop").catch(() => undefined);
      return wavPieces(parts, rate).map((p) => ({ ...p, mime: "audio/wav" }));
    },
  };
}
