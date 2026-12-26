// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { nativePort, type CapturePort } from "./nativeInbox.js";

/** What a running voice note offers the Lock Screen: its recorded time and whether the microphone is held. */
export interface RecordingClock { elapsed(): number; paused(): boolean }

/**
 * Shows a running voice note on the iPhone's Lock Screen and in the Dynamic Island (Live Activity of the bundled
 * app) and takes its Stop button. The web app stays the only place that records: the phone gets "live" or "paused"
 * with the recorded seconds and counts on by itself. Outside the iPhone app this does nothing.
 *
 * Every recording has an id. A Stop names the one it was tapped for, so a late one can't end the next recording; taking
 * the event (`preventDefault`) tells the phone that this recording really ends.
 */
export function mirrorRecording(clock: RecordingClock, stop: () => void, port: CapturePort | undefined = nativePort()): () => void {
  if (!port) return () => {};
  const id = crypto.randomUUID();
  let last: boolean | undefined;
  const send = (state: "live" | "paused" | "ended") => {
    // The WebKit process may be suspended. The next change, or the end, reports again.
    void port.postMessage({ op: "recording", id, state, seconds: Math.max(0, Math.floor(clock.elapsed())) }).catch(() => {});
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
  const halt = (event: Event) => {
    if ((event as CustomEvent<unknown>).detail !== id) return;
    stop();
    event.preventDefault();
  };
  window.addEventListener("based:recording-stop", halt);
  document.addEventListener("visibilitychange", visible);
  return () => {
    clearInterval(timer);
    window.removeEventListener("based:recording-stop", halt);
    document.removeEventListener("visibilitychange", visible);
    send("ended");
  };
}
