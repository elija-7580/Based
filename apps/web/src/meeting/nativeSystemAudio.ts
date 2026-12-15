// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Meeting-Aufnahme in der Mac-App (14.12.2026): Systemton über die Hülle (apps/desktop/src-tauri/src/system_audio.rs,
// Core-Audio-Tap). WKWebView hat kein getDisplayMedia mit Ton, deshalb fehlte in der Mac-App bisher alles, was die
// anderen im Call sagen. Die Hülle liefert 16 kHz mono i16; hier wird daraus je Sekunde ein WAV-Stück für die
// Live-Transkription und nach dem Stop eine WAV-Datei als Spur „system“.
import { isTauri } from "../desktop.js";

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

/** Sekunden ohne jedes Signal, nach denen die Aufnahme auf die macOS-Freigabe hinweist. */
export const SILENT_HINT_AFTER = 20;
export const SILENT_HINT =
  "No sound from your Mac so far. If others are talking, allow Based Next under System Settings → Privacy & Security → Screen & System Audio Recording (System Audio Recording Only), then start again.";

export interface NativeSystemTrack {
  pause(): void;
  resume(): void;
  stop(): Promise<{ data: Blob; mime: string }>;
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
  const parts: Int16Array[] = [];
  let paused = false;
  let lastEnd = o.seconds();
  let heard = false;
  let silentSamples = 0;
  let warned = false;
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
        return;
      }
      if (skip || bytes.byteLength < 2) {
        lastEnd = end;
        return;
      }
      const pcm = new Int16Array(bytes.slice(0, bytes.byteLength - (bytes.byteLength % 2)));
      parts.push(pcm);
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
      return { data: wavBlob(parts, rate), mime: "audio/wav" };
    },
  };
}
