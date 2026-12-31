// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it, vi } from "vitest";
import { blockCommands as cmd, createPage, MemoryPersistence, WorkspaceStore, type Block } from "../src/index.js";
import { cpuTime } from "./perf-budget.js";

function bigPage(propertyRecords: boolean, lazy: boolean) {
  const persistence = new MemoryPersistence();
  const store = new WorkspaceStore({ persistence, node: "t", propertyRecords, lazy: false });
  const page = createPage(store, { title: "Big" });
  const now = store.now();
  const ids = Array.from({ length: 5000 }, (_, i) => "b" + i);
  store.transact("t", (tx) => {
    for (let i = 0; i < ids.length; i++) {
      tx.put({ kind: "block", data: {
        id: ids[i]!, type: "text", parent: "b:" + page, sk: "a" + String(i).padStart(4, "0"), text: "Block " + i,
        createdAt: now, updatedAt: now,
      } as Block });
    }
    tx.put({ kind: "block", data: { id: "child", type: "text", parent: "b:b4000", sk: "a0", text: "Child", createdAt: now, updatedAt: now } as Block });
  });
  const opened = lazy ? new WorkspaceStore({ persistence, node: "t", propertyRecords, lazy: true }) : store;
  if (lazy) {
    expect(opened.isPartial).toBe(true);
    expect(opened.blocks.loadedSize).toBeLessThan(ids.length);
  }
  return { store: opened, ids, page };
}

describe("Dokumentreihenfolge großer Blockauswahlen (#607)", () => {
  it.each([[false, false], [false, true], [true, false], [true, true]])("sortiert 5000 Blöcke in Dokumentreihenfolge (propertyRecords=%s, lazy=%s)", (propertyRecords, lazy) => {
    const { store, ids } = bigPage(propertyRecords!, lazy!);
    const reversed = ["child", ...ids.slice().reverse()];
    let sorted: string[] = [];
    const cpu = cpuTime(() => { sorted = cmd.topLevel(store, reversed); });
    expect(sorted).toEqual(ids); // Kind ausgewählter Vorfahren geht ohnehin mit.
    const children = vi.spyOn(store, "children");
    expect(cmd.topLevel(store, reversed)).toEqual(ids);
    const calls = children.mock.calls.length;
    children.mockRestore();
    console.info("Auswahl 5000 Blöcke (ms CPU, children-Aufrufe)", { cpu: +cpu.toFixed(2), calls });
    expect(calls).toBeLessThanOrEqual(2);

    // Unterblöcke folgen ihren Eltern, auch wenn sie in anderer Reihenfolge ausgewählt wurden.
    expect(cmd.sortByDocument(store, ["b4999", "child", "b4000", "b0"])).toEqual(["b0", "b4000", "child", "b4999"]);
    // Kein Cache über Aufrufe hinweg: Nach dem Verschieben gilt die aktuelle Position.
    expect(cmd.moveBlocks(store, ["b0"], "b1", "after")).toBeDefined();
    expect(cmd.topLevel(store, reversed)).toEqual([ids[1], ids[0], ...ids.slice(2)]);
    expect(cmd.sortByDocument(store, ["b0", "child", "b1"])).toEqual(["b1", "b0", "child"]);
    expect(store.fullLoads).toBe(0);
  });

  it("behält bei wiederholten IDs den ersten Index der Kinderliste bei", () => {
    const { store, ids, page } = bigPage(false, false);
    const selected = [...ids.slice(0, 40).reverse(), ids[0]!];
    const expected = [ids[0], ...ids.slice(0, 40)];
    expect(cmd.sortByDocument(store, selected)).toEqual(expected);
    // Auch bei einer beschädigten Kinderliste muss das Ergebnis indexOf entsprechen, unabhängig vom Cache-Schwellenwert.
    const original = store.children.bind(store);
    const duplicates = [ids[0]!, ids[1]!, ids[0]!, ...ids.slice(2)];
    const children = vi.spyOn(store, "children").mockImplementation((parent) => parent === "b:" + page ? duplicates : original(parent));
    try {
      expect(cmd.sortByDocument(store, selected)).toEqual(expected);
    } finally { children.mockRestore(); }
  });
});
