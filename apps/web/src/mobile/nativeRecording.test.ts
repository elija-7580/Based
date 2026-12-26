// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mirrorRecording } from "./nativeRecording.js";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });
/** Was `stopRecording` in NativeInbox.swift tut: `false` heißt, diese Aufnahme gibt es hier nicht (mehr). */
const stopFrom = (id: unknown) => !window.dispatchEvent(new CustomEvent("based:recording-stop", { cancelable: true, detail: id }));

it("meldet Start, Pause, Weiter und Ende an das iPhone und nimmt dessen Stop", () => {
  const sent: { id: string }[] = [];
  const port = { postMessage: (request: unknown) => { sent.push(request as { id: string }); return Promise.resolve(true); } };
  let seconds = 0, paused = false;
  const stop = vi.fn();
  const end = mirrorRecording({ elapsed: () => seconds, paused: () => paused }, stop, port);
  const id = sent[0]!.id;
  expect(id).toBeTruthy();
  expect(sent).toEqual([{ op: "recording", id, state: "live", seconds: 0 }]);

  seconds = 12.7;
  vi.advanceTimersByTime(2000);
  expect(sent).toHaveLength(1); // the phone counts by itself, nothing is sent every second

  paused = true;
  vi.advanceTimersByTime(500);
  paused = false;
  seconds = 13;
  vi.advanceTimersByTime(500);
  expect(sent.slice(1)).toEqual([
    { op: "recording", id, state: "paused", seconds: 12 },
    { op: "recording", id, state: "live", seconds: 13 },
  ]);

  expect(stopFrom(id)).toBe(true);
  expect(stop).toHaveBeenCalledTimes(1);

  end();
  expect(sent.at(-1)).toEqual({ op: "recording", id, state: "ended", seconds: 13 });
  expect(stopFrom(id)).toBe(false);
  vi.advanceTimersByTime(2000);
  expect(stop).toHaveBeenCalledTimes(1);
  expect(sent).toHaveLength(4);
});

it("ein spätes Stop der vorigen Aufnahme beendet nicht die nächste", () => {
  const ids: string[] = [], port = { postMessage: (request: unknown) => { ids.push((request as { id: string }).id); return Promise.resolve(true); } };
  const clock = { elapsed: () => 1, paused: () => false }, first = vi.fn(), second = vi.fn();
  mirrorRecording(clock, first, port)();
  const old = ids[0]!, end = mirrorRecording(clock, second, port);
  expect(ids.at(-1)).not.toBe(old);
  expect(stopFrom(old)).toBe(false);
  expect(stopFrom(undefined)).toBe(false);
  expect(second).not.toHaveBeenCalled();
  expect(stopFrom(ids.at(-1))).toBe(true);
  expect(second).toHaveBeenCalledTimes(1);
  end();
});

it("tut ohne iPhone-Hülle nichts und übersteht eine schlafende Hülle", async () => {
  const stop = vi.fn();
  mirrorRecording({ elapsed: () => 1, paused: () => false }, stop, undefined)();
  expect(stopFrom("any")).toBe(false);
  expect(stop).not.toHaveBeenCalled();

  const asleep = { postMessage: () => Promise.reject(new Error("suspended")) };
  const end = mirrorRecording({ elapsed: () => 1, paused: () => false }, stop, asleep);
  end();
  await Promise.resolve();
});

it("wiederholt, was das iPhone nicht gehört hat, bis zum Ende der Aufnahme", async () => {
  const heard: string[] = [];
  let deaf = true;
  const port = { postMessage: (request: unknown) => { if (deaf) return Promise.reject(new Error("suspended")); heard.push((request as { state: string }).state); return Promise.resolve(true); } };
  const end = mirrorRecording({ elapsed: () => 1, paused: () => false }, vi.fn(), port);
  await vi.advanceTimersByTimeAsync(600);
  deaf = false;
  await vi.advanceTimersByTimeAsync(2000);
  expect(heard).toEqual(["live"]);
  deaf = true;
  end();
  await vi.advanceTimersByTimeAsync(1500);
  deaf = false;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(heard).toEqual(["live", "ended"]);
});
