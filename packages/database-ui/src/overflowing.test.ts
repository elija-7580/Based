// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "vitest";
import { overflowing } from "./DatabaseView.js";

const tabs = ["a", "b", "c", "d"].map((id) => ({ id, width: 100 }));

test("passt alles, bleibt das Menü weg", () => {
  expect(overflowing(tabs, "a", 430, 100, 10)).toEqual([]);
  expect(overflowing(tabs, "a", 0, 100, 10)).toEqual([]);
});

test("die gezeigte Ansicht bleibt immer stehen, der Rest geht der Reihe nach ins Menü", () => {
  expect(overflowing(tabs, "a", 340, 100, 10)).toEqual(["c", "d"]);
  expect(overflowing(tabs, "d", 340, 100, 10)).toEqual(["b", "c"]);
  expect(overflowing(tabs, "d", 150, 100, 10)).toEqual(["a", "b", "c"]);
});
