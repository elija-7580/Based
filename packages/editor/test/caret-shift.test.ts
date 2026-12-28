// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { rebaseRange, shiftOffset, textDelta, typedAt } from "../src/blocks/controller.js";

describe("Schreibmarke, wenn ein anderer im selben Block schreibt", () => {
  const caret = (old: string, next: string, pos: number) => shiftOffset(pos, textDelta(old, next), true);
  it("davor eingefügt oder gelöscht: wandert mit, dahinter: bleibt", () => {
    expect(caret("eins zwei", "null eins zwei", 9)).toBe(14);
    expect(caret("eins zwei", "zwei", 9)).toBe(4);
    expect(caret("eins zwei", "eins zwei drei", 4)).toBe(4);
    expect(caret("eins", "eins zwei", 4)).toBe(4);
  });
  it("steht sie im gelöschten Stück, landet sie an dessen Anfang", () => {
    expect(caret("eins zwei drei", "eins drei", 7)).toBe(5);
  });
  it("mehrere Änderungen auf einmal zählen im alten Text, nicht im neuen", () => {
    const both = [{ insert: "XYZ" }, { retain: 1 }, { insert: "Q" }]; // abcd → XYZaQbcd
    expect([2, 3].map((p) => shiftOffset(p, both, true))).toEqual([6, 7]);
    expect(shiftOffset(4, [{ delete: 2 }, { retain: 3 }, { insert: "X" }], true)).toBe(2);
    expect(shiftOffset(4, [{ delete: 4 }, { insert: "neu" }], true)).toBe(3);
  });
  it("ohne Änderung bleibt sie", () => {
    expect(caret("gleich", "gleich", 3)).toBe(3);
  });
});

describe("gemerkte Stelle nach einer fremden Änderung", () => {
  it("Auswahl: wandert mit; ist ihr Text ein anderer, gibt es sie nicht mehr", () => {
    expect(rebaseRange("eins zwei drei", "null eins zwei drei", 5, 9)).toEqual({ from: 10, to: 14 });
    expect(rebaseRange("zwei drei", "eins zwei drei", 0, 4)).toEqual({ from: 5, to: 9 });
    expect(rebaseRange("eins zwei drei", "eins zwei drei vier", 5, 9)).toEqual({ from: 5, to: 9 });
    expect(rebaseRange("eins zwei drei", "eins zwo drei", 5, 9)).toBeUndefined();
    expect(rebaseRange("eins zwei drei", "", 5, 9)).toBeUndefined();
    expect(rebaseRange("eins", "null eins", 4, 4)).toEqual({ from: 9, to: 9 });
  });
  it("Getipptes eines Menüs: an der Schreibmarke, sonst an der gemerkten Stelle, sonst weg", () => {
    expect(typedAt("a /ta", 2, "/ta", 5)).toBe(2);
    expect(typedAt("xx a /ta", 2, "/ta", 8)).toBe(5);
    expect(typedAt("a /ta", 2, "/ta", undefined)).toBe(2);
    expect(typedAt("fremder Text", 2, "/ta", 5)).toBeUndefined();
  });
});
