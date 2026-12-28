// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Scheitert der Rekorder beim Start, bleibt kein Mikrofon und kein geteilter Bildschirm an.
import { afterEach, expect, it, vi } from "vitest";
import { startBrowserCapture } from "./capture.js";

const stream = () => {
  const tracks = [{ stop: vi.fn() }];
  return { tracks, getTracks: () => tracks, getAudioTracks: () => tracks } as unknown as MediaStream & { tracks: { stop: ReturnType<typeof vi.fn> }[] };
};
function setup(fail: "construct" | "start" | "second") {
  const mic = stream(), shared = stream();
  let made = 0;
  vi.stubGlobal("navigator", { userAgent: "Chrome/140", mediaDevices: { getUserMedia: async () => mic, getDisplayMedia: async () => shared } });
  vi.stubGlobal("MediaStream", class { constructor(readonly parts: unknown) {} });
  vi.stubGlobal("MediaRecorder", class {
    static isTypeSupported() { return true; }
    state = "inactive";
    mimeType = "audio/webm";
    constructor() { made++; if (fail === "construct" || (fail === "second" && made === 2)) throw new Error("NotSupportedError"); }
    start() { if (fail === "start") throw new Error("InvalidStateError"); this.state = "recording"; }
    stop() { this.state = "inactive"; }
    addEventListener(_: string, fn: () => void) { fn(); }
  });
  return { mic, shared };
}
afterEach(() => vi.unstubAllGlobals());

it.each(["construct", "start"] as const)("Rekorder scheitert (%s): jede geholte Spur wird angehalten", async (fail) => {
  const { mic, shared } = setup(fail);
  await expect(startBrowserCapture({ systemAudio: true, onChunk: () => {} })).rejects.toThrow();
  expect(mic.tracks[0]!.stop).toHaveBeenCalled();
  if (fail === "start") expect(shared.tracks[0]!.stop).toHaveBeenCalled();
});

it("scheitert nur der geteilte Ton, endet das Teilen und das Mikrofon nimmt weiter auf", async () => {
  const { mic, shared } = setup("second");
  const capture = await startBrowserCapture({ systemAudio: true, onChunk: () => {} });
  expect(capture.roles).toEqual(["microphone"]);
  expect(shared.tracks[0]!.stop).toHaveBeenCalled();
  expect(mic.tracks[0]!.stop).not.toHaveBeenCalled();
});

/** Tonspur, die von selbst enden kann, und ein Rekorder, der sein letztes Stück erst danach liefert. */
function live() {
  const stream = () => {
    const track = Object.assign(new EventTarget(), { stop: vi.fn() });
    return { track, getTracks: () => [track], getAudioTracks: () => [track] };
  };
  const mic = stream(), shared = stream(), recorders: { stream: unknown; state: string; finish: () => void }[] = [];
  vi.stubGlobal("navigator", { userAgent: "Chrome/140", mediaDevices: { getUserMedia: async () => mic, getDisplayMedia: async () => shared } });
  vi.stubGlobal("MediaStream", class { constructor(readonly parts: unknown[]) {} getAudioTracks() { return this.parts; } });
  vi.stubGlobal("MediaRecorder", class extends EventTarget {
    static isTypeSupported() { return true; }
    state = "inactive"; mimeType = "audio/webm"; ondataavailable: ((e: { data: Blob }) => void) | undefined;
    constructor(readonly stream: unknown) { super(); recorders.push(this as never); }
    start() { this.state = "recording"; }
    pause() { this.state = "paused"; }
    stop() { this.state = "inactive"; queueMicrotask(() => this.finish()); }
    finish() { this.state = "inactive"; this.ondataavailable?.({ data: new Blob(["last"]) }); this.dispatchEvent(new Event("stop")); }
  });
  return { mic, shared, recorders };
}

it("Mikrofon abgezogen: gemeldet, die Uhr steht, das letzte Stück ist noch dabei", async () => {
  const { mic, recorders } = live(), onEnded = vi.fn();
  const capture = await startBrowserCapture({ systemAudio: false, onChunk: () => {}, onEnded });
  recorders[0]!.state = "inactive";
  mic.track.dispatchEvent(new Event("ended"));
  expect(onEnded).toHaveBeenCalledOnce();
  const at = capture.elapsed();
  await new Promise((r) => setTimeout(r, 30));
  expect(capture.elapsed()).toBe(at);
  const stopped = capture.stop();
  recorders[0]!.finish();
  expect((await stopped)[0]!.data).toMatchObject({ size: 4 });
});

it("läuft noch eine andere Spur, geht die Aufnahme mit einem Hinweis weiter", async () => {
  const { mic, shared } = live(), onEnded = vi.fn(), onWarning = vi.fn();
  const capture = await startBrowserCapture({ systemAudio: true, onChunk: () => {}, onEnded, onWarning });
  mic.track.dispatchEvent(new Event("ended"));
  expect(onEnded).not.toHaveBeenCalled();
  expect(onWarning).toHaveBeenCalledWith(expect.stringContaining("microphone was disconnected"));
  shared.track.dispatchEvent(new Event("ended"));
  expect(onEnded).toHaveBeenCalledOnce();
  await capture.stop();
});

it("jede Spur bekommt ihre eigene Länge: das Mikrofon endete früher (E6-012)", async () => {
  const { mic } = live();
  let now = 0;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
  const capture = await startBrowserCapture({ systemAudio: true, onChunk: () => {} });
  now = 10_000;
  mic.track.dispatchEvent(new Event("ended"));
  now = 60_000;
  expect((await capture.stop()).map((t) => [t.role, t.duration])).toEqual([["microphone", 10], ["system", 60]]);
  clock.mockRestore();
});
