// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { test } from "node:test";
import assert from "node:assert/strict";
import { pickWinner } from "../lib/merge-queue.mjs";

test("die höhere Uhr gewinnt", () => {
  assert.equal(pickWinner({ clock: 2, device: "a" }, { clock: 1, device: "b" }).device, "a");
});
