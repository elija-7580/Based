// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { nativePort, type CapturePort } from "./nativeInbox.js";

/** What a running voice note offers the Lock Screen: its recorded time and whether the microphone is held. */
export interface RecordingClock { elapsed(): number; paused(): boolean }

/**
 * Shows a running voice note on the iPhone's Lock Screen and in the Dynamic Island (Live Activity of the bundled
 * app) and takes its Stop button. The web app stays the only place that records: the phone gets "live" or "paused"
 * with the recorded seconds and counts on by itself. Outside the iPhone app this does nothing.
 */
export function mirrorRecording(clock: RecordingClock, stop: () => void, port: CapturePort | undefined = nativePort()): () => void {
  if (!port) return () => {};
  let last: boolean | undefined;
  const send = (state: "live" | "paused" | "ended") => {
    // The WebKit process may be suspended. The next change, or the end, reports again.
    void port.postMessage({ op: "recording", state, seconds: Math.max(0, Math.floor(clock.elapsed())) }).catch(() => {});
  };
  const check = () => {
    const paused = clock.paused();
    if (paused === last) return;
    last = paused;
    send(paused ? "paused" : "live");
  };
  check();
  const timer = setInterval(check, 500);
  // Back in front, say the time again: a pause that passed unseen has shifted the clock on the Lock Screen.
  const visible = () => { if (document.visibilityState === "visible") { last = undefined; check(); } };
  window.addEventListener("based:recording-stop", stop);
  document.addEventListener("visibilitychange", visible);
  return () => {
    clearInterval(timer);
    window.removeEventListener("based:recording-stop", stop);
    document.removeEventListener("visibilitychange", visible);
    send("ended");
  };
}
