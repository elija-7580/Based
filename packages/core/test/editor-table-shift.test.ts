// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { blockCommands as cmd, MemoryPersistence, plainText, WorkspaceStore, type Block, type WireRecord } from "../src/index.js";

const STAMP = { millis: 1, counter: 0, node: "x" };
const blk = (id: string, type: string, parent: string, sk: string, props: Block["props"]): WireRecord => ({ kind: "block", data: { id, type, parent, sk, props, createdAt: 0, updatedAt: 0, stamp: STAMP } as Block });
const make = () => new WorkspaceStore({ persistence: new MemoryPersistence([
  blk("P", "page", "w", "a0", {}), blk("T", "table", "b:P", "a0", { tableColumns: 3, tableHeaderRow: true, tableColumnWidths: [100, 200, 300], tableColumnColors: [null, "red", null] }),
  blk("r1", "tableRow", "b:T", "a0", { cells: ["a", "b", "c"], cellColors: [null, null, "blue"] }), blk("r2", "tableRow", "b:T", "a1", { cells: ["d", "e", "f"] }),
]), node: "n" });
const grid = (s: WorkspaceStore) => cmd.tableModel(s, "T")!.rows.map((r) => r.cells.map((c) => plainText(c)).join("|"));

describe("Zeilen und Spalten mitten in einer Tabelle", () => {
  it("fügt hinter der gewählten Zeile ein, die anderen behalten ihren Record", () => {
    const s = make();
    cmd.addTableRow(s, "T", 0);
    expect(grid(s)).toEqual(["a|b|c", "||", "d|e|f"]);
    expect(cmd.tableModel(s, "T")!.rows.map((r) => r.id)).toMatchObject(["r1", expect.any(String), "r2"]);
    cmd.addTableRow(s, "T", 2);
    cmd.addTableRow(s, "T");
    expect(grid(s)).toEqual(["a|b|c", "||", "d|e|f", "||", "||"]);
    s.undo(); s.undo(); s.undo();
    expect(grid(s)).toEqual(["a|b|c", "d|e|f"]);
  });

  it("nimmt Breiten und Farben mit, wenn eine Spalte dazukommt oder geht", () => {
    const s = make(), props = (id: string) => s.blocks.get(id)!.props!;
    cmd.addTableColumn(s, "T", 0);
    expect(grid(s)).toEqual(["a||b|c", "d||e|f"]);
    expect([props("T").tableColumnWidths, props("T").tableColumnColors, props("r1").cellColors]).toEqual([[100, 100, 200, 300], [null, null, "red", null], [null, null, null, "blue"]]);
    cmd.deleteTableColumn(s, "T", 2);
    expect(grid(s)).toEqual(["a||c", "d||f"]);
    expect([props("T").tableColumnWidths, props("T").tableColumnColors, props("r1").cellColors]).toEqual([[100, 100, 300], [null, null, null], [null, null, "blue"]]);
    cmd.addTableColumn(s, "T");
    expect(grid(s)).toEqual(["a||c|", "d||f|"]);
  });
});
