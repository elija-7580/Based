// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { createPage, MemoryPersistence, WorkspaceStore, type Block } from "../src/index.js";

it("Tippen, Text vom anderen Gerät, weitertippen: Rückgängig nimmt nur das eigene Tippen zurück", () => {
  let now = 1000;
  const store = new WorkspaceStore({ persistence: new MemoryPersistence([]), node: "HERE", now: () => (now += 0.001) });
  const page = createPage(store, { title: "Liste" }), at = store.now();
  store.transact("Neu", (tx) => tx.put({ kind: "block", data: { id: "x", type: "text", parent: "b:" + page, sk: "a0", text: "milk", createdAt: at, updatedAt: at } as Block }), { undoable: false });
  const type = (text: string) => store.transact("Typing", (tx) => tx.update("x", (b) => { b.text = text; }), { coalesce: "text:x" });
  type("milk t");
  type("milk te");
  const theirs = structuredClone(store.record("block:x")!);
  if (theirs.kind !== "block") throw new Error("kein Block");
  store.applyRemote([{ kind: "block", data: { ...theirs.data, text: "eggs milk te", stamp: { ...theirs.data.stamp!, millis: theirs.data.stamp!.millis + 1, node: "OTHER" } } }]);
  type("eggs milk tea");
  store.undo();
  expect(store.blocks.get("x")?.text).toBe("eggs milk te");
  store.undo();
  expect(store.blocks.get("x")?.text).toContain("eggs");
});
