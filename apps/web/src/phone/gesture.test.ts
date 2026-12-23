// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { lockGesture, progress, type Zone } from "./gesture.js";

function lock(zone: Zone, x: number, y = 0, atTop = true, formatting = false) {
  return lockGesture({ zone, width: 390, atTop, formatting }, x, y);
}

describe("gesture intent", () => {
  it("leaves taps and ordinary scrolling alone", () => {
    expect(lock("tabs", 5, 4)).toBe("wait");
    expect(lock("agenda", -9, 8)).toBeUndefined();
    expect(lock("ask", 2, -25)).toBeUndefined();
    expect(lock("pages", 0, 10, false)).toBeUndefined();
    expect(lock("page", -100)).toBeUndefined();
    expect(lock("writing", 65)).toBeUndefined();
    expect(lock("writing", 65, 0, false, true)).toMatchObject({ action: "blocks" });
  });
  it("never wraps sections or reverses edge direction", () => {
    expect(lock("pages", 30)).toBeUndefined();
    expect(lock("ask", -30)).toBeUndefined();
    expect(lock("back", -30)).toBeUndefined();
    expect(lock("forward", 30)).toBeUndefined();
    expect(lock("agenda", -30)).toMatchObject({ action: "ask" });
    expect(lock("agenda", 30)).toMatchObject({ action: "pages" });
  });
  it("accepts a deliberate flick but ignores noise and reversal", () => {
    const slide = lock("pages", -12);
    if (!slide || slide === "wait") throw new Error("Expected slide");
    expect(progress(slide, -46, 0, 55)).toBe(1);
    expect(progress(slide, -46, 0, 400)).toBeLessThan(1);
    expect(progress(slide, -36, 0, 40)).toBeLessThan(1);
    expect(progress(slide, 35, 0, 120)).toBe(0);
    expect(progress(slide, -100, 93, 120)).toBe(0);
  });
  it("requires a full vertical pull regardless of speed", () => {
    const pull = lock("page", 2, 15);
    if (!pull || pull === "wait") throw new Error("Expected pull");
    expect(progress(pull, 0, 48, 40)).toBeLessThan(1);
    expect(progress(pull, 0, 76, 500)).toBe(1);
    expect(progress(pull, 0, -80, 500)).toBe(0);
  });
  it("hides the keyboard when the writing bar is pulled down, never when it is pushed up", () => {
    const pull = lock("writing", 2, 15);
    if (!pull || pull === "wait") throw new Error("Expected pull");
    expect(pull).toMatchObject({ action: "close" });
    expect(progress(pull, 0, 44, 300)).toBe(1);
    expect(lock("writing", 2, -15)).toBeUndefined();
  });
});
