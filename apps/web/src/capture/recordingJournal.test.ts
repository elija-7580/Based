// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, expect, it, vi } from "vitest";
import { journalRecording, RECORDING_UNKEPT } from "./recordingJournal.js";
import { tapeCapture } from "../meeting/interrupted.js";

afterEach(() => vi.unstubAllGlobals());
const chunk = new Blob(["a"], { type: "audio/webm" });
/** Eine Datenbank, die nichts mehr annimmt. */
const fullDisk = () => vi.stubGlobal("indexedDB", { open: () => {
  const req = { error: new DOMException("full", "QuotaExceededError"), onerror: undefined as (() => void) | undefined };
  setTimeout(() => req.onerror?.());
  return req;
} });

it("says once that a recording is no longer kept on the device", async () => {
  fullDisk();
  const lost = vi.fn();
  const journal = journalRecording("device", "one", 1, undefined, lost);
  journal.append(chunk, 1);
  journal.append(chunk, 2);
  await journal.close();
  expect(lost).toHaveBeenCalledOnce();
});

it("a meeting shows it as its warning", async () => {
  fullDisk();
  const onWarning = vi.fn();
  const capture = tapeCapture(async (opts) => { opts.onChunk({ role: "microphone", start: 0, end: 1, data: chunk, mime: "audio/webm" }); return {} as never; },
    () => ({ device: "device", page: "p" }), () => undefined);
  await capture({ systemAudio: false, meeting: { id: "m", offset: 0 }, onChunk: () => undefined, onWarning });
  await vi.waitFor(() => expect(onWarning).toHaveBeenCalledWith(RECORDING_UNKEPT));
});
