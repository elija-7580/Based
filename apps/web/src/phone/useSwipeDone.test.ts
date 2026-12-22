// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { swipeAxis } from "./useSwipeDone.js";

describe("swipeAxis", () => {
  it("waits for a clear movement", () => expect(swipeAxis(5, -6)).toBe("wait"));
  it("leaves vertical and diagonal movement to scrolling", () => {
    expect(swipeAxis(-6, 40)).toBe("scroll");
    expect(swipeAxis(-30, 25)).toBe("scroll");
  });
  it("takes a clearly horizontal movement as a swipe", () => expect(swipeAxis(-30, 4)).toBe("swipe"));
});
