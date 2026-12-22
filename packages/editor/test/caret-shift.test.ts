// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { shiftOffset, textDelta } from "../src/blocks/controller.js";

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
  it("ohne Änderung bleibt sie", () => {
    expect(caret("gleich", "gleich", 3)).toBe(3);
  });
});
