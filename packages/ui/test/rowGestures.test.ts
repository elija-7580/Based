// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { edgeSpeed, swipeAxis } from "../src/native/rowGestures.js";

describe("swipeAxis", () => {
  it("waits for a clear movement", () => expect(swipeAxis(5, -6)).toBe("wait"));
  it("leaves vertical and diagonal movement to scrolling", () => {
    expect(swipeAxis(-6, 40)).toBe("scroll");
    expect(swipeAxis(-30, 25)).toBe("scroll");
  });
  it("takes a clearly horizontal movement as a swipe", () => expect(swipeAxis(-30, 4)).toBe("swipe"));
});

describe("edgeSpeed", () => {
  it("rests in the middle and speeds up towards the edges", () => {
    expect(edgeSpeed(400, 0, 800)).toBe(0);
    expect(edgeSpeed(60, 0, 800)).toBeLessThan(0);
    expect(edgeSpeed(5, 0, 800)).toBeLessThan(edgeSpeed(60, 0, 800));
    expect(edgeSpeed(795, 0, 800)).toBeGreaterThan(edgeSpeed(740, 0, 800));
  });
  it("never runs away when the finger leaves the list", () => {
    expect(edgeSpeed(-500, 0, 800)).toBe(-14);
    expect(edgeSpeed(5000, 0, 800)).toBe(14);
  });
});
