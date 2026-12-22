// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { addMeetingTrack, appendTranscript, createMeeting, meetingInfo, MemoryPersistence, setMeetingStatus, WorkspaceStore } from "@based/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { activeMeetings } from "../shell/storage.js";
import { holdMeeting, RECORDING_LOST, recoverMeetings, settleInterrupted } from "./interrupted.js";

/** Web Locks über „Tabs“ hinweg, ohne Warteschlange. */
function fakeLocks() {
  const held = new Set<string>();
  const request = async (name: string, a: unknown, b?: unknown) => {
    const fn = (b ?? a) as (lock: unknown) => unknown;
    if (held.has(name)) return fn(null);
    held.add(name);
    try { return await fn({ name }); } finally { held.delete(name); }
  };
  return { request, held } as unknown as Pick<LockManager, "request"> & { held: Set<string> };
}

beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
});

describe("Unterbrochene Aufnahme", () => {
  it("nur, was kein anderer Tab mehr hält, wird beim nächsten Start in Ordnung gebracht, einmal", async () => {
    const locks = fakeLocks();
    const a = { page: "p", meeting: "a" }, b = { page: "p", meeting: "b" };
    holdMeeting(a, locks);
    const done = holdMeeting(b, locks);
    const heal = vi.fn(async () => undefined);
    await recoverMeetings(heal, locks);
    expect(heal).not.toHaveBeenCalled(); // beide laufen noch
    done();
    expect(activeMeetings.get()).toEqual([a]);
    locks.held.clear(); // Tab neu geladen
    await recoverMeetings(heal, locks);
    await recoverMeetings(heal, locks);
    expect(heal.mock.calls).toEqual([[a]]);
    expect(activeMeetings.get()).toEqual([]);
  });

  it("sagt, was fehlt: Ton verloren, Transkript nachzuholen oder nichts", () => {
    const s = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() });
    const track = { role: "upload" as const, asset: { id: "x", name: "a.wav" }, offset: 0, duration: 5 };
    const make = (status: "recording" | "paused" | "processing" | "failed" | "done", tracks: boolean, text = false) => {
      const m = createMeeting(s, { parent: "w", title: "Call" });
      if (tracks) addMeetingTrack(s, m, track);
      if (text) appendTranscript(s, m, [{ id: "1", s: 0, e: 1, t: "Hi" }]);
      setMeetingStatus(s, m, status);
      const again = settleInterrupted(s, m);
      const i = meetingInfo(s, m)!;
      return [i.status, i.error, i.transcribePending, again];
    };
    expect(make("recording", false)).toEqual(["failed", RECORDING_LOST, undefined, false]);
    expect(make("paused", true)).toEqual(["done", RECORDING_LOST, undefined, false]);
    expect(make("processing", true)).toEqual(["done", undefined, true, true]);
    expect(make("processing", true, true)).toEqual(["done", undefined, undefined, false]);
    expect(make("failed", true)).toEqual(["done", undefined, true, true]); // Neuladen hat die Anfrage abgebrochen
    expect(make("done", true)).toEqual(["done", undefined, undefined, false]);
  });
});
