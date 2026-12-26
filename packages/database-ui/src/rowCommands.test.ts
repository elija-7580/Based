// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { MemoryPersistence, pv, WorkspaceStore, type Database, type WireRecord } from "@based/core";
import { rowCommands, stopWaiting } from "./logic/rowCommands.js";

const stamp = { millis: 1, counter: 0, node: "x" };

it("„Stop waiting“ nimmt nur diese Aufgabe heraus, auch wenn andere nicht geladen sind", () => {
  const dep = { id: "dep", name: "Blocked by", type: "relation", relation: { databaseID: "db" } };
  const db = { id: "db", blockID: "blk", title: "T", createdAt: 0, updatedAt: 0, stamp, dependencyPropertyID: "dep", properties: [{ id: "title", name: "Name", type: "title" }, dep] };
  const row = (id: string, values = {}): WireRecord => ({ kind: "block", data: { id, type: "page", parent: "d:db", sk: id, text: id, values, createdAt: 0, updatedAt: 0, stamp } }) as WireRecord;
  const store = new WorkspaceStore({ persistence: new MemoryPersistence([{ kind: "database", data: db } as WireRecord, row("a"), row("r", { dep: pv("relation", ["a", "far"]) })]), node: "n" });
  const { waits } = rowCommands(store, store.databases.get("db") as Database, store.blocks.get("r")!, false);
  expect(waits?.ids).toEqual(["a"]);
  stopWaiting(store, "r", waits!, "a");
  expect(store.blocks.get("r")!.values!.dep).toEqual(pv("relation", ["far"]));
});
