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
