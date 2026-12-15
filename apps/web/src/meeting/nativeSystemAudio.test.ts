// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Meeting-Aufnahme 14.12.2026: Systemton aus der Mac-App-Hülle – WAV, Pause, Hinweis bei Stille, Stop.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls: string[] = [];
let next: ArrayBuffer[] = [];
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (cmd: string) => {
    calls.push(cmd);
    if (cmd === "system_audio_start") return 16_000;
    if (cmd === "system_audio_take") return next.shift() ?? new ArrayBuffer(0);
    return undefined;
  },
}));

const { SILENT_HINT, SILENT_HINT_AFTER, startNativeSystemAudio, wavBlob } = await import("./nativeSystemAudio.js");

const pcm = (n: number, v: number) => new Int16Array(n).fill(v).buffer;

describe("wavBlob", () => {
  it("schreibt einen gültigen WAV-Kopf (16 kHz, mono, 16 bit) vor die Samples", async () => {
    const b = wavBlob([new Int16Array([1, 2]), new Int16Array([3])], 16_000);
    const v = new DataView(await b.arrayBuffer());
    expect(b.type).toBe("audio/wav");
    expect(v.byteLength).toBe(44 + 6);
    expect(String.fromCharCode(v.getUint8(0), v.getUint8(1), v.getUint8(2), v.getUint8(3))).toBe("RIFF");
    expect(v.getUint16(22, true)).toBe(1);
    expect(v.getUint32(24, true)).toBe(16_000);
    expect(v.getUint32(40, true)).toBe(6);
    expect([v.getInt16(44, true), v.getInt16(46, true), v.getInt16(48, true)]).toEqual([1, 2, 3]);
  });
});

describe("startNativeSystemAudio", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    calls.length = 0;
    next = [];
  });
  afterEach(() => vi.useRealTimers());

  it("liefert je Abholung ein WAV-Stück, lässt Pausen weg und schreibt beim Stop eine Datei", async () => {
    let now = 0;
    const chunks: { start: number; end: number; mime: string }[] = [];
    const t = await startNativeSystemAudio({ seconds: () => now, onChunk: (c) => chunks.push(c) });
    next = [pcm(100, 5)];
    now = 1;
    await vi.advanceTimersByTimeAsync(1000);
    expect(chunks).toEqual([expect.objectContaining({ start: 0, end: 1, mime: "audio/wav" })]);
    next = [pcm(50, 9)]; // kam vor der Pause an → bleibt
    t.pause();
    await vi.advanceTimersByTimeAsync(0);
    next = [pcm(70, 7)]; // während der Pause → fällt weg
    t.resume();
    await vi.advanceTimersByTimeAsync(0);
    next = [pcm(30, 3)];
    const r = await t.stop();
    expect(calls).toContain("system_audio_stop");
    expect(r.mime).toBe("audio/wav");
    expect((await r.data.arrayBuffer()).byteLength).toBe(44 + (100 + 50 + 30) * 2);
  });

  it("weist nach längerer völliger Stille auf die macOS-Freigabe hin, nur einmal", async () => {
    const warnings: string[] = [];
    const t = await startNativeSystemAudio({ seconds: () => 0, onChunk: () => undefined, onWarning: (w) => warnings.push(w) });
    for (let i = 0; i < SILENT_HINT_AFTER + 5; i++) {
      next = [pcm(16_000, 0)];
      await vi.advanceTimersByTimeAsync(1000);
    }
    expect(warnings).toEqual([SILENT_HINT]);
    await t.stop();
  });

  it("schweigt, sobald einmal Ton kam", async () => {
    const warnings: string[] = [];
    const t = await startNativeSystemAudio({ seconds: () => 0, onChunk: () => undefined, onWarning: (w) => warnings.push(w) });
    next = [pcm(16_000, 300)];
    await vi.advanceTimersByTimeAsync(1000);
    for (let i = 0; i < SILENT_HINT_AFTER + 5; i++) {
      next = [pcm(16_000, 0)];
      await vi.advanceTimersByTimeAsync(1000);
    }
    expect(warnings).toEqual([]);
    await t.stop();
  });
});
