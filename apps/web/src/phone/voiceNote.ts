// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { journalRecording } from "../capture/recordingJournal.js";
import { isGuest } from "../shell/guest.js";
import { deviceNode } from "../shell/storage.js";

// A quick note has no meeting, live transcription or system audio. Own the stream from
// permission through the final data event, including cancellation and interrupted recordings.
// Every chunk is written to the device as it arrives (capture/recordingJournal.ts), so a recording survives the app
// being closed before Stop. `finished` gets the id under which those chunks are kept; phone/recovery.ts drops them
// once the note is saved or discarded.
export async function recordNote(signal: AbortSignal, finished: (file: File, seconds: number, id: string) => void) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const release = () => stream.getTracks().forEach(track => track.stop());
  if (signal.aborted || document.hidden) { release(); return; }
  try {
    const recorder = new MediaRecorder(stream);
    const chunks: Blob[] = [];
    let bytes = 0, stopped = false, delivered = false;
    const start = performance.now();
    // The recording keeps running while Based is used, hidden or locked. If the system takes the microphone away
    // (another app, a call, iOS in the background), the recorder waits and goes on when the microphone returns.
    let held: number | undefined, waited = 0;
    const elapsed = () => ((held ?? performance.now()) - start - waited) / 1000;
    const paused = () => held !== undefined;
    const id = crypto.randomUUID();
    let unkept = false;
    const journal = journalRecording(isGuest() ? undefined : deviceNode.get(), id, Date.now(), undefined, () => { unkept = true; });
    const deliver = () => {
      if (delivered) return;
      delivered = true;
      release();
      const mime = (recorder.mimeType || chunks[0]?.type || "audio/webm").split(";")[0]!;
      const ext = mime.includes("mp4") ? "m4a" : mime.includes("ogg") ? "ogg" : mime.includes("wav") ? "wav" : "webm";
      const name = "Voice note · " + new Date().toLocaleTimeString() + "." + ext;
      const file = new File(chunks, name, { type: mime });
      // Nothing recorded: nothing to recover either.
      void (file.size ? journal.close() : journal.discard());
      finished(file, elapsed(), id);
    };
    const stop = () => {
      if (stopped || delivered) return;
      stopped = true;
      try { recorder.stop(); }
      catch { deliver(); }
      finally { release(); }
    };
    recorder.ondataavailable = event => {
      if (!event.data.size) return;
      chunks.push(event.data);
      journal.append(event.data, elapsed());
      bytes += event.data.size;
      if (bytes >= 60 * 1024 * 1024) stop(); // leave room for the last chunk before the Inbox size limit
    };
    const track = stream.getAudioTracks?.()[0];
    track?.addEventListener?.("mute", () => {
      if (recorder.state !== "recording") return;
      recorder.pause();
      held = performance.now();
    });
    const resume = () => {
      if (recorder.state !== "paused" || held === undefined) return;
      waited += performance.now() - held;
      held = undefined;
      recorder.resume();
    };
    track?.addEventListener?.("unmute", resume);
    // "unmute" can get lost while the app sleeps. Back in front, a microphone that is live again goes on.
    const visible = () => { if (!document.hidden && track && !track.muted) resume(); };
    document.addEventListener("visibilitychange", visible);
    const quiet = () => document.removeEventListener("visibilitychange", visible);
    track?.addEventListener?.("ended", () => stop());
    recorder.addEventListener("stop", () => { quiet(); deliver(); }, { once: true });
    recorder.addEventListener("error", () => { quiet(); release(); }, { once: true });
    try { recorder.start(1000); }
    catch (error) {
      // It never ran: no "stop" will come to take these back.
      quiet();
      void journal.discard();
      throw error;
    }
    return { stop, elapsed, paused, unkept: () => unkept };
  } catch (error) {
    release();
    throw error;
  }
}
