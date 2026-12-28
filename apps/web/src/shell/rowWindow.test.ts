// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { rowParts } from "./rowWindow.js";

const height = (parts: ReturnType<typeof rowParts>) => parts.reduce((n, p) => n + p.to - p.from, 0);

describe("rowParts", () => {
  it("vertritt, was nicht im Fenster steht, durch Lücken; die Höhe bleibt die der ganzen Liste", () => {
    expect(rowParts(1000, { start: 100, end: 140 })).toEqual([{ gap: 100, from: 0, to: 100 }, { from: 100, to: 140 }, { gap: 860, from: 140, to: 1000 }]);
    expect(rowParts(50, { start: 0, end: 50 })).toEqual([{ from: 0, to: 50 }]);
    expect(rowParts(0, { start: 0, end: 0 })).toEqual([]);
  });

  it("behält die benutzte Zeile über und unter dem Fenster", () => {
    for (const pinned of [0, 5, 99, 100, 139, 140, 999]) {
      const parts = rowParts(1000, { start: 100, end: 140 }, pinned);
      expect(parts.some((p) => !p.gap && p.from <= pinned && pinned < p.to), String(pinned)).toBe(true);
      expect(height(parts)).toBe(1000);
    }
    expect(rowParts(1000, { start: 100, end: 140 }, 5000)).toHaveLength(3);
  });

  it("zeigt nach dem Filtern weiter eine Zeile, auch wenn das Fenster dahinter lag", () => {
    expect(rowParts(3, { start: 800, end: 840 })).toEqual([{ gap: 2, from: 0, to: 2 }, { from: 2, to: 3 }]);
  });
});
