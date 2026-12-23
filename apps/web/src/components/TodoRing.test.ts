// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { MemoryPersistence, WorkspaceStore, type WireRecord } from "@based/core";
import { countTodos } from "./TodoRing.js";

const block = (id: string, type: string, parent: string, more: object = {}): WireRecord =>
  ({ kind: "block", data: { id, type, parent, sk: id, createdAt: 0, updatedAt: 0, stamp: { millis: 1, counter: 0, node: "x" }, ...more } }) as WireRecord;

describe("countTodos", () => {
  it("counts nested to-dos, but not those of a subpage or in the trash", () => {
    const store = new WorkspaceStore({ node: "n", now: () => 1000, persistence: new MemoryPersistence([
      block("p", "page", "w"), block("a", "todo", "b:p", { props: { checked: true } }), block("b", "todo", "b:p"),
      block("c", "todo", "b:b"), block("d", "text", "b:p"), block("e", "todo", "b:p", { trashedAt: 5 }),
      block("sub", "page", "b:p"), block("f", "todo", "b:sub"),
    ]) });
    expect(countTodos(store, "p")).toEqual({ done: 1, total: 3 });
    expect(countTodos(store, "d")).toEqual({ done: 0, total: 0 });
  });
});
