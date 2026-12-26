// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AwayClock } from "./awayClock.js";

describe("AwayClock", () => {
  let asleep = 0;
  beforeEach(() => { vi.useFakeTimers(); asleep = 0; });
  afterEach(() => { vi.useRealTimers(); });
  // Im Ruhezustand läuft die Uhr weiter, die Zeitgeber nicht.
  const now = () => performance.now() + asleep;

  it("eine lange Anfrage bei laufendem Tab zählt ganz", () => {
    const clock = new AwayClock(now, () => true);
    const start = clock.start();
    vi.advanceTimersByTime(8_000);
    expect(clock.since(start)).toBe(0);
  });

  it("Ruhezustand zählt nicht, egal ob zuerst die Antwort oder der Zeitgeber ankommt", () => {
    const clock = new AwayClock(now, () => true);
    const start = clock.start();
    vi.advanceTimersByTime(3_500);
    asleep = 1_800_000;
    const before = clock.since(start);
    expect(before).toBeGreaterThanOrEqual(1_800_000);
    vi.advanceTimersByTime(4_000);
    expect(clock.since(start)).toBeGreaterThanOrEqual(before);
    expect(clock.since(start)).toBeLessThanOrEqual(1_801_000);
    // Wer erst danach fragt, war nicht dabei.
    expect(clock.since(clock.start())).toBe(0);
  });

  it("ohne offene Anfrage hält der Takt an", () => {
    let open = true;
    const clock = new AwayClock(now, () => open);
    clock.start();
    open = false;
    vi.advanceTimersByTime(2_000);
    expect(vi.getTimerCount()).toBe(0);
    asleep = 60_000;
    expect(clock.since(clock.start())).toBe(0);
  });
});
