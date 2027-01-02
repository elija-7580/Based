// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { countSearchFail, SEARCH_FAIL_GAP_MS, type SearchFails } from "../src/index.js";

it("zählt beim Tippen einen Fehlschlag, nicht einen je Buchstabe", () => {
  let s: SearchFails = { fails: 0 };
  for (let i = 0; i < 30; i++) s = countSearchFail(s, { now: 1_000 + i * 400, retried: false });
  expect(s.fails).toBe(1);
});

it("zählt einen ausdrücklichen neuen Versuch sofort und einen Fehlschlag nach einer Pause", () => {
  const first = countSearchFail({ fails: 0 }, { now: 1_000, retried: false });
  expect(countSearchFail(first, { now: 1_100, retried: true }).fails).toBe(2);
  expect(countSearchFail(first, { now: 1_000 + SEARCH_FAIL_GAP_MS, retried: false }).fails).toBe(2);
});
