// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { addMeetingTrack, appendTranscript, createMeeting, meetingInfo, MemoryPersistence, recordingCutNote, setMeetingStatus, WorkspaceStore, type MeetingStatus } from "@based/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { activeMeetings } from "../shell/storage.js";
import { holdMeeting, RECORDING_KEPT, RECORDING_LOST, recoverMeetings, restoreTracks, settleInterrupted } from "./interrupted.js";
import type { RecoveredTrack } from "../capture/recordingJournal.js";

/** Web Locks über „Tabs“ hinweg, mit Warteschlange wie im Browser. */
function fakeLocks() {
  const held = new Map<string, () => void>(), queue: { name: string; go: () => void }[] = [];
  const free = (name: string) => {
    held.delete(name);
    const next = queue.findIndex((q) => q.name === name);
    if (next >= 0) queue.splice(next, 1)[0]!.go();
  };
  const request = (name: string, a: unknown, b?: unknown) => new Promise((resolve, reject) => {
    const fn = (b ?? a) as (lock: unknown) => unknown;
    const { signal } = (b ? a : {}) as { signal?: AbortSignal };
    const go = () => {
      held.set(name, () => free(name));
      void Promise.resolve(fn({ name })).then(resolve, reject).finally(() => free(name));
    };
    if (!held.has(name)) return go();
    const waiting = { name, go };
    queue.push(waiting);
    signal?.addEventListener("abort", () => {
      const at = queue.indexOf(waiting);
      if (at >= 0) { queue.splice(at, 1); reject(new Error("AbortError")); }
    });
  });
  /** Der Browser hat die alte Seite abgeräumt. */
  const drop = () => { for (const name of [...held.keys()]) free(name); };
  return { request, drop } as unknown as Pick<LockManager, "request"> & { drop: () => void };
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
    await recoverMeetings(heal, locks, [], 5);
    expect(heal).not.toHaveBeenCalled(); // beide laufen noch
    done();
    expect(activeMeetings.get()).toEqual([a]);
    locks.drop(); // Tab neu geladen
    await recoverMeetings(heal, locks);
    await recoverMeetings(heal, locks);
    expect(heal.mock.calls).toEqual([[a]]);
    expect(activeMeetings.get()).toEqual([]);
  });

  it("hängt die Sperre der alten Seite beim Start noch nach, wird darauf gewartet statt bis zum nächsten Start", async () => {
    const locks = fakeLocks();
    const a = { page: "p", meeting: "a" };
    holdMeeting(a, locks);
    const heal = vi.fn(async () => undefined);
    const recovering = recoverMeetings(heal, locks);
    await new Promise((r) => setTimeout(r, 20));
    expect(heal).not.toHaveBeenCalled();
    locks.drop();
    await recovering;
    expect(heal.mock.calls).toEqual([[a]]);
    expect(activeMeetings.get()).toEqual([]);
  });

  it("ein Mitschnitt auf dem Gerät zählt auch ohne Eintrag in der Liste, jedes Meeting einmal", async () => {
    const locks = fakeLocks();
    const a = { page: "p", meeting: "a" }, b = { page: "p", meeting: "b" };
    activeMeetings.set([a]);
    const heal = vi.fn(async () => undefined);
    await recoverMeetings(heal, locks, [a, b]);
    expect(heal.mock.calls).toEqual([[a], [b]]);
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

  const tape = (id: string, role: "microphone" | "system", duration: number, offset = 0): RecoveredTrack =>
    ({ id, role, offset, duration, page: "p", meeting: "m", mime: "audio/webm", name: role + ".webm", data: new Blob([id]) });
  const setup = (status: MeetingStatus) => {
    const s = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() });
    const m = createMeeting(s, { parent: "w", title: "Call" });
    setMeetingStatus(s, m, status);
    return { s, m, info: () => meetingInfo(s, m)! };
  };
  const save = async (t: RecoveredTrack) => ({ id: "hash-" + t.id, name: t.name });

  it("legt beide Spuren bis zum letzten gesicherten Stück in den Block und sagt, bis wohin", async () => {
    const { s, m, info } = setup("recording");
    const r = await restoreTracks(s, m, [tape("a", "microphone", 754.4), tape("b", "system", 753.9)], save);
    expect(r).toEqual({ added: 2, saved: ["a", "b"], failed: false });
    expect(settleInterrupted(s, m, r)).toBe(true);
    expect(info().tracks?.map((t) => [t.role, t.offset, t.duration])).toEqual([["microphone", 0, 754.4], ["system", 0, 753.9]]);
    expect([info().status, info().error, info().transcribePending]).toEqual(["done", recordingCutNote("12:34"), true]);
  });

  it("nach Abbruch zwischen Speichern und Aufräumen kommt keine zweite Spur dazu und kein falscher Hinweis", async () => {
    const { s, m, info } = setup("recording");
    addMeetingTrack(s, m, { role: "microphone", asset: { id: "hash-a", name: "a" }, offset: 0, duration: 5 });
    const r = await restoreTracks(s, m, [tape("a", "microphone", 5)], save);
    expect(r).toEqual({ added: 0, saved: ["a"], failed: false });
    expect(settleInterrupted(s, m, r)).toBe(true);
    expect([info().tracks?.length, info().status, info().error]).toEqual([1, "done", undefined]);
  });

  it("eine Spur aus zwei Dateien ist erst gespeichert, wenn beide es sind", async () => {
    const { s, m, info } = setup("processing");
    const pieces = [tape("a", "system", 900), { ...tape("a", "system", 600, 900), data: new Blob(["b"]) }];
    const second = (ok: boolean) => async (t: RecoveredTrack) => {
      if (t.offset && !ok) throw new Error("quota");
      return { id: "hash-" + t.offset, name: t.name };
    };
    expect(await restoreTracks(s, m, pieces, second(false))).toEqual({ added: 1, saved: [], failed: true });
    expect(await restoreTracks(s, m, pieces, second(true))).toEqual({ added: 1, saved: ["a"], failed: false });
    expect(info().tracks?.map((t) => t.offset)).toEqual([0, 900]);
  });

  it("gleicher Inhalt ist nicht dieselbe Spur: zwei stumme Aufnahmen haben dieselbe Datei", async () => {
    const { s, m, info } = setup("recording");
    const silent = async () => ({ id: "hash-silent", name: "system.wav" });
    await restoreTracks(s, m, [tape("a", "microphone", 5), tape("b", "system", 5), tape("c", "system", 5, 5)], silent);
    expect(info().tracks?.map((t) => [t.role, t.offset])).toEqual([["microphone", 0], ["system", 0], ["system", 5]]);
  });

  it("lässt sich der Ton nicht ablegen, bleibt er liegen; der zweite Versuch räumt die Meldung weg", async () => {
    const { s, m, info } = setup("recording");
    const full = await restoreTracks(s, m, [tape("a", "microphone", 60)], () => Promise.reject(new Error("quota")));
    expect(full).toEqual({ added: 0, saved: [], failed: true });
    expect(settleInterrupted(s, m, full)).toBe(false);
    // „Continue recording“ beginnt hinter der Minute, die noch nachkommt
    expect([info().status, info().error, info().duration]).toEqual(["failed", RECORDING_KEPT, 60]);
    const again = await restoreTracks(s, m, [tape("a", "microphone", 60)], save);
    expect(settleInterrupted(s, m, again)).toBe(true);
    expect([info().status, info().error, info().tracks?.length]).toEqual(["done", undefined, 1]);
  });
});
