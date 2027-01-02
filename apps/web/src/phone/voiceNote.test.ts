// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, expect, it, vi } from "vitest";

const journal = vi.hoisted(() => ({ append: vi.fn(), close: vi.fn(async () => undefined), discard: vi.fn(async () => undefined) }));
vi.mock("../shell/guest.js", () => ({ isGuest: () => false }));
vi.mock("../shell/storage.js", () => ({ deviceNode: { get: () => "device" } }));
vi.mock("../capture/recordingJournal.js", () => ({ journalRecording: () => journal }));
const { recordNote } = await import("./voiceNote.js");

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

/** Seite, Mikrofon und Rekorder; `fails`: Der Rekorder startet nicht. */
function stage(fails: boolean) {
  const listening = new Set<unknown>(), stop = vi.fn();
  vi.stubGlobal("document", {
    hidden: false,
    addEventListener: (_: string, run: unknown) => listening.add(run),
    removeEventListener: (_: string, run: unknown) => listening.delete(run),
  });
  const track = Object.assign(new EventTarget(), { stop, muted: false });
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [track], getAudioTracks: () => [track] }) } });
  vi.stubGlobal("MediaRecorder", class extends EventTarget {
    state = "inactive";
    mimeType = "audio/mp4";
    start() { if (fails) throw new DOMException("busy", "NotSupportedError"); this.state = "recording"; }
    stop() { this.state = "inactive"; this.dispatchEvent(new Event("stop")); }
  });
  return { listening, stop };
}

it("startet der Rekorder nicht, bleiben weder Listener noch Mikrofon noch Mitschrift zurück (#609)", async () => {
  const { listening, stop } = stage(true), finished = vi.fn();
  await expect(recordNote(new AbortController().signal, finished)).rejects.toThrow("busy");
  expect(listening.size).toBe(0);
  expect(stop).toHaveBeenCalledOnce();
  expect(journal.discard).toHaveBeenCalledOnce();
  expect(finished).not.toHaveBeenCalled();
});

it("nach Stop ist der Listener weg", async () => {
  const { listening } = stage(false), finished = vi.fn();
  const take = await recordNote(new AbortController().signal, finished);
  expect(listening.size).toBe(1);
  take!.stop();
  expect(listening.size).toBe(0);
  expect(finished).toHaveBeenCalledOnce();
});
