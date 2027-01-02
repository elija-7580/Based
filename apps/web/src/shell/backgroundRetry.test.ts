// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { backgroundRetry, FIRST_RETRY_MS, MAX_RETRY_MS, NUDGE_GAP_MS } from "./backgroundRetry.js";

const HOUR = 60 * 60_000;
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

function failing() {
  const retry = backgroundRetry();
  const run = vi.fn(() => retry.failed());
  const stop = retry.subscribe(run);
  retry.failed();
  return { retry, run, stop };
}

test("gibt nie auf, und der Abstand wächst bis zur Obergrenze", () => {
  const { run } = failing();
  vi.advanceTimersByTime(FIRST_RETRY_MS);
  expect(run).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(HOUR);
  // 5, 10, 20 … 640 s, danach alle 15 Minuten.
  expect(run.mock.calls.length).toBeLessThanOrEqual(12);
  vi.advanceTimersByTime(24 * HOUR);
  const day = run.mock.calls.length;
  vi.advanceTimersByTime(HOUR);
  expect(run.mock.calls.length - day).toBe(HOUR / MAX_RETRY_MS);
});

test("versucht es sofort wieder, wenn das Netz zurück ist oder jemand ins Fenster zurückkehrt", () => {
  for (const back of ["online", "focus"]) {
    const { run, stop } = failing();
    vi.advanceTimersByTime(2 * HOUR);
    const before = run.mock.calls.length;
    vi.advanceTimersByTime(NUDGE_GAP_MS);
    window.dispatchEvent(new Event(back));
    vi.advanceTimersByTime(0);
    expect(run.mock.calls.length).toBe(before + 1);
    stop();
  }
});

test("ein flackerndes Netz löst je Stunde höchstens alle NUDGE_GAP_MS einen Versuch aus", () => {
  const { run } = failing();
  vi.advanceTimersByTime(HOUR);
  const before = run.mock.calls.length;
  for (let i = 0; i < HOUR / 1000; i += 1) { window.dispatchEvent(new Event("online")); vi.advanceTimersByTime(1000); }
  expect(run.mock.calls.length - before).toBeLessThanOrEqual(HOUR / NUDGE_GAP_MS + 1);
});

test("zwei Stellen teilen sich einen Takt, und ohne Stelle läuft nichts weiter", () => {
  const retry = backgroundRetry();
  const a = vi.fn(() => retry.failed()), b = vi.fn(() => retry.failed());
  const stops = [retry.subscribe(a), retry.subscribe(b)];
  retry.failed();
  retry.failed();
  vi.advanceTimersByTime(FIRST_RETRY_MS);
  expect([a.mock.calls.length, b.mock.calls.length]).toEqual([1, 1]);
  for (const stop of stops) stop();
  vi.advanceTimersByTime(HOUR);
  window.dispatchEvent(new Event("online"));
  vi.advanceTimersByTime(HOUR);
  expect(a).toHaveBeenCalledTimes(1);
});
