// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { expect, test } from "vitest";
import { mergeHits } from "./ObjectPicker.js";

test("a contact keeps the rank of its row and appears only once, even at the limit", () => {
  const pages = ["Lou", "A", "B"].map(id => ({ id, type: "page", title: id }));
  const person = { id: "Lou", type: "person", title: "Lou" };
  expect(mergeHits(pages, [person], new Set(), 2)).toEqual([person, pages[1]]);
  expect(mergeHits(pages, [person], new Set(["Lou"]))).toEqual(pages.slice(1));
});
