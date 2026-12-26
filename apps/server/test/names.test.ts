// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, it } from "vitest";
import { NAME_MAX, shortName } from "../src/names.js";

it("cuts names between whole characters only", () => {
  expect(shortName("  Maria  ")).toBe("Maria");
  expect(shortName("x".repeat(100))).toBe("x".repeat(NAME_MAX));
  // Vorher blieb am Ende ein halbes Zeichen stehen
  const family = "👨‍👩‍👧‍👦";
  for (const name of ["a" + "😀".repeat(60), "a" + family.repeat(20), "a" + "🇦🇹".repeat(40), "a" + "👍🏽".repeat(40)]) {
    const cut = shortName(name);
    expect(cut.length).toBeLessThanOrEqual(NAME_MAX);
    expect(() => encodeURIComponent(cut)).not.toThrow(); // kein halbes Surrogatpaar
    expect(name.startsWith(cut)).toBe(true);
  }
  expect(shortName("a" + family.repeat(20))).toBe("a" + family.repeat(7));
});
