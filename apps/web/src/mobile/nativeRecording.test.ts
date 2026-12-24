// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mirrorRecording } from "./nativeRecording.js";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it("meldet Start, Pause, Weiter und Ende an das iPhone und nimmt dessen Stop", () => {
  const sent: unknown[] = [];
  const port = { postMessage: (request: unknown) => { sent.push(request); return Promise.resolve(true); } };
  let seconds = 0, paused = false;
  const stop = vi.fn();
  const end = mirrorRecording({ elapsed: () => seconds, paused: () => paused }, stop, port);
  expect(sent).toEqual([{ op: "recording", state: "live", seconds: 0 }]);

  seconds = 12.7;
  vi.advanceTimersByTime(2000);
  expect(sent).toHaveLength(1); // the phone counts by itself, nothing is sent every second

  paused = true;
  vi.advanceTimersByTime(500);
  paused = false;
  seconds = 13;
  vi.advanceTimersByTime(500);
  expect(sent.slice(1)).toEqual([
    { op: "recording", state: "paused", seconds: 12 },
    { op: "recording", state: "live", seconds: 13 },
  ]);

  window.dispatchEvent(new Event("based:recording-stop"));
  expect(stop).toHaveBeenCalledTimes(1);

  end();
  expect(sent.at(-1)).toEqual({ op: "recording", state: "ended", seconds: 13 });
  window.dispatchEvent(new Event("based:recording-stop"));
  vi.advanceTimersByTime(2000);
  expect(stop).toHaveBeenCalledTimes(1);
  expect(sent).toHaveLength(4);
});

it("tut ohne iPhone-Hülle nichts und übersteht eine schlafende Hülle", async () => {
  const stop = vi.fn();
  mirrorRecording({ elapsed: () => 1, paused: () => false }, stop, undefined)();
  window.dispatchEvent(new Event("based:recording-stop"));
  expect(stop).not.toHaveBeenCalled();

  const asleep = { postMessage: () => Promise.reject(new Error("suspended")) };
  const end = mirrorRecording({ elapsed: () => 1, paused: () => false }, stop, asleep);
  end();
  await Promise.resolve();
});
