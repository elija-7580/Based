// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { nextRow } from "./areaKeys.js";

describe("Tasten der Bereichslisten", () => {
  it("j/k und Pfeile wandern, bleiben an den Enden stehen; Home/End springen", () => {
    expect(nextRow("j", -1, 5, false)).toBe(0);
    expect(nextRow("j", 1, 5, false)).toBe(2);
    expect(nextRow("k", 1, 5, false)).toBe(0);
    expect(nextRow("k", 0, 5, false)).toBe(0);
    expect(nextRow("ArrowDown", 4, 5, false)).toBe(4);
    expect(nextRow("End", 0, 5, false)).toBe(4);
    expect(nextRow("Home", 3, 5, false)).toBe(0);
  });
  it("im Suchfeld zählen nur die Pfeile; ohne Zeilen und bei anderen Tasten passiert nichts", () => {
    expect(nextRow("j", -1, 5, true)).toBe(-1);
    expect(nextRow("ArrowDown", -1, 5, true)).toBe(0);
    expect(nextRow("Home", 2, 5, true)).toBe(-1);
    expect(nextRow("j", -1, 0, false)).toBe(-1);
    expect(nextRow("x", 1, 5, false)).toBe(-1);
    expect(nextRow("k", -1, 5, false)).toBe(-1);
  });
});
