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
  /** Whether the phone heard it. */
  const send = (state: "live" | "paused" | "ended") =>
    port.postMessage({ op: "recording", id, state, seconds: Math.max(0, Math.floor(clock.elapsed())) }).then(() => true, () => false);
  // Until the phone hears of the end its clock runs on and nothing can be read aloud. An end that comes late can't
  // reach the next recording: it names its own.
  const finish = (wait = 1000) => {
    void send("ended").then((heard) => { if (!heard) setTimeout(() => finish(Math.min(wait * 2, 30_000)), wait); });
  };
  const check = () => {
    const paused = clock.paused();
    if (paused === last) return;
    last = paused;
    // Not heard: the next check says it again.
    void send(paused ? "paused" : "live").then((heard) => { if (!heard && last === paused) last = undefined; });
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
    finish();
  };
}
