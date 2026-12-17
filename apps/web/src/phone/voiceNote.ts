// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// A quick note has no meeting, live transcription or system audio. Own the stream from
// permission through the final data event, including cancellation and interrupted recordings.
export async function recordNote(signal: AbortSignal, finished: (file: File, seconds: number) => void) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const release = () => stream.getTracks().forEach(track => track.stop());
  if (signal.aborted || document.hidden) { release(); return; }
  try {
    const recorder = new MediaRecorder(stream);
    const chunks: Blob[] = [];
    let bytes = 0, stopped = false, delivered = false;
    const start = performance.now();
    const elapsed = () => (performance.now() - start) / 1000;
    const deliver = () => {
      if (delivered) return;
      delivered = true;
      release();
      const mime = (recorder.mimeType || chunks[0]?.type || "audio/webm").split(";")[0]!;
      const ext = mime.includes("mp4") ? "m4a" : mime.includes("ogg") ? "ogg" : mime.includes("wav") ? "wav" : "webm";
      const name = "Voice note · " + new Date().toLocaleTimeString() + "." + ext;
      finished(new File(chunks, name, { type: mime }), elapsed());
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
      bytes += event.data.size;
      if (bytes >= 60 * 1024 * 1024) stop(); // leave room for the last chunk before the Inbox size limit
    };
    recorder.addEventListener("stop", deliver, { once: true });
    recorder.addEventListener("error", release, { once: true });
    recorder.start(1000);
    return { stop, elapsed };
  } catch (error) {
    release();
    throw error;
  }
}
