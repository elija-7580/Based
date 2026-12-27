// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { plainNumber } from "../src/query/value.js";

it("zeigt Zahlen ohne überflüssige Nullen, aber nie ohne die des Exponenten (F115)", () => {
  expect([0, -0, 12, 1.5, 0.1 + 0.2, 1e15, 1.25e20].map(plainNumber)).toEqual(["0", "0", "12", "1.5", "0.3", "1000000000000000", "125000000000000000000"]);
  expect([1e21, 1e30, -1e30, 1.5e300].map(plainNumber)).toEqual(["1e+21", "1e+30", "-1e+30", "1.5e+300"]);
});
