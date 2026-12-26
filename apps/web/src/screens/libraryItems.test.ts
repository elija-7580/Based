// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { LibraryItem } from "@based/core";
import { expect, test } from "vitest";
import { keepItems, lastItems } from "./libraryItems.js";

const item = (id: string, x: Partial<LibraryItem> = {}): LibraryItem => ({ id, title: "Page " + id, kind: "page", location: "Private", section: "private", created: 1, edited: 1, favorite: false, ...x });

test("unveränderter Stand bleibt dieselbe Liste, jede Änderung gibt die neue", () => {
  const ws = {};
  expect(lastItems(ws)).toBeUndefined();
  const type = { name: "Task" } as NonNullable<LibraryItem["libraryType"]>;
  const first = keepItems(ws, [item("a"), item("b", { libraryType: type })]);
  expect(keepItems(ws, [item("a"), item("b", { libraryType: { ...type } })])).toBe(first);
  expect(lastItems(ws)).toBe(first);
  for (const next of [
    [item("a", { edited: 2 }), item("b", { libraryType: type })],
    [item("a", { icon: "x" }), item("b", { libraryType: type })],
    [item("a"), item("b", { libraryType: { ...type, name: "Person" } })],
    [item("a")], [item("b"), item("a")],
  ]) expect(keepItems(ws, next)).toBe(next);
  expect(lastItems({})).toBeUndefined();
});

test("sehr große Listen bleiben nicht im Speicher", () => {
  const ws = {};
  keepItems(ws, Array.from({ length: 20_001 }, (_, i) => item(String(i))));
  expect(lastItems(ws)).toBeUndefined();
});
