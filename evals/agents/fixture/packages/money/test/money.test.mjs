// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { test } from "node:test";
import assert from "node:assert/strict";
import { formatAmount, roundCents } from "../src/index.mjs";

test("rundet kaufmännisch", () => {
  assert.equal(roundCents(2.5), 3);
  assert.equal(roundCents(-2.5), -3);
});
test("zeigt zwei Nachkommastellen", () => {
  assert.equal(formatAmount(1234), "12.34");
  assert.equal(formatAmount(-5), "-0.05");
});
