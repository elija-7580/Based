// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { locateQuote } from "../src/blocks/comments.js";

describe("Textstelle eines Kommentars", () => {
  it("nimmt das Vorkommen, das der alten Stelle am nächsten ist", () => {
    const text = "one two one two one";
    expect(locateQuote(text, "one", 0)).toBe(0);
    expect(locateQuote(text, "one", 9)).toBe(8);
    expect(locateQuote(text, "one", 99)).toBe(16);
  });
  it("findet nichts, wenn der Wortlaut weg ist", () => {
    expect(locateQuote("one two", "three", 0)).toBeUndefined();
    expect(locateQuote("one", "", 0)).toBeUndefined();
  });
});
