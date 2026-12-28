// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Meeting-Aufnahme 14.12.2026: Systemton aus der Mac-App-Hülle – WAV, Pause, Hinweis bei Stille, Stop.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls: string[] = [];
let next: ArrayBuffer[] = [];
let refuse = false;
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (cmd: string) => {
    calls.push(cmd);
    if (cmd === "system_audio_start") return 16_000;
    if (cmd === "system_audio_take" && refuse) throw new Error("gone");
    if (cmd === "system_audio_take") return next.shift() ?? new ArrayBuffer(0);
    return undefined;
  },
}));

const { LOST_HINT, SILENT_HINT, SILENT_HINT_AFTER, PIECE_SECONDS, startNativeSystemAudio, wavBlob, wavPieces } = await import("./nativeSystemAudio.js");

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

describe("wavPieces", () => {
  const second = (i: number, loud = 1000) => ({ start: i, end: i + 1, pcm: new Int16Array(100).fill(loud) });

  it("zwei Stunden werden Dateien, die der Server annimmt; nichts fehlt, nichts überlappt", () => {
    const rate = 16_000;
    const all = Array.from({ length: 7200 }, (_, i) => ({ start: i, end: i + 1, pcm: new Int16Array(rate) }));
    const pieces = wavPieces(all, rate);
    expect(pieces.length).toBeGreaterThanOrEqual(8);
    for (const p of pieces) expect(p.data.size).toBeLessThanOrEqual(32 * 1024 * 1024);
    expect(pieces.reduce((n, p) => n + p.data.size - 44, 0)).toBe(7200 * rate * 2);
    let at = 0;
    for (const p of pieces) { expect(p.start).toBe(at); expect(p.duration).toBeLessThanOrEqual(PIECE_SECONDS); at += p.duration; }
    expect(at).toBe(7200);
  });

  it("schneidet an der leisesten Stelle kurz vor der Grenze", () => {
    const all = Array.from({ length: 50 }, (_, i) => second(i, i === 37 || i === 38 ? 0 : 1000));
    expect(wavPieces(all, 100, 45).map((p) => [p.start, p.duration])).toEqual([[0, 38], [38, 12]]);
  });

  it("eine kurze Aufnahme bleibt eine Datei, keine Aufnahme keine", () => {
    expect(wavPieces([second(0), second(1)], 100)).toHaveLength(1);
    expect(wavPieces([], 100)).toEqual([]);
  });
});

describe("startNativeSystemAudio", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    calls.length = 0;
    next = [];
    refuse = false;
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
    expect(r).toEqual([expect.objectContaining({ mime: "audio/wav", start: 0, duration: 1 })]);
    expect((await r[0]!.data.arrayBuffer()).byteLength).toBe(44 + (100 + 50 + 30) * 2);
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

  it.each([false, true])("kommt gar nichts mehr an (Fehler: %s), warnt es nach 20 s, in der Pause nicht (E6-013)", async (error) => {
    const warnings: string[] = [];
    let now = 0;
    const t = await startNativeSystemAudio({ seconds: () => now, onChunk: () => undefined, onWarning: (w) => warnings.push(w) });
    const run = async (seconds: number, clock = true) => { for (let i = 0; i < seconds; i++) { if (clock) now++; await vi.advanceTimersByTimeAsync(1000); } };
    next = [pcm(16_000, 300)];
    await run(1);
    refuse = error;
    t.pause();
    await run(40, false); // die Uhr der Aufnahme steht in der Pause
    t.resume();
    await run(SILENT_HINT_AFTER - 1);
    expect(warnings).toEqual([]);
    await run(6);
    expect(warnings).toEqual([LOST_HINT]);
    refuse = false;
    expect(await t.stop()).toHaveLength(1);
  });

  it("kam von Anfang an nichts, fehlt wohl die Freigabe (E6-013)", async () => {
    const warnings: string[] = [];
    let now = 0;
    const t = await startNativeSystemAudio({ seconds: () => now, onChunk: () => undefined, onWarning: (w) => warnings.push(w) });
    for (let i = 0; i < 25; i++) { now++; await vi.advanceTimersByTimeAsync(1000); }
    expect(warnings).toEqual([SILENT_HINT]);
    await t.stop();
  });
});
