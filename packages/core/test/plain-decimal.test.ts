// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { plainDecimal } from "../src/index.js";

it("Komma und Punkt: das letzte Zeichen trennt Dezimalen, Dreiergruppen sind Tausender", () => {
  for (const [typed, value] of [["2,5", 2.5], ["0,75", 0.75], ["1.234,50", 1234.5], ["1,234.50", 1234.5], ["1,234", 1234], ["1.234.567", 1234567], ["-3,2", -3.2], ["12.5", 12.5], ["42", 42]] as const)
    expect(Number(plainDecimal(typed)), typed).toBe(value);
});
