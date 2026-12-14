// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test } from "vitest";
import { toggleRows } from "./batchSelection.js";

test("ranges use filtered order, work backwards and never apply to hidden records", () => {
  const order = ["c", "a", "b"];
  const first = toggleRows(order, new Set(["hidden"]), "b");
  expect([...first]).toEqual(["b"]);
  const range = toggleRows(order, first, "c", "b");
  expect(range).toEqual(new Set(order));
  expect(toggleRows(order, range, "a")).toEqual(new Set(["b", "c"]));
});
