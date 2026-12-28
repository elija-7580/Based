// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { blockCommands as cmd, MemoryPersistence, plainText, WorkspaceStore, type Block, type WireRecord } from "../src/index.js";

const STAMP = { millis: 1, counter: 0, node: "x" };
const blk = (id: string, type: string, parent: string, sk: string, props: Block["props"]): WireRecord => ({ kind: "block", data: { id, type, parent, sk, props, createdAt: 0, updatedAt: 0, stamp: STAMP } as Block });
const make = () => new WorkspaceStore({ persistence: new MemoryPersistence([
  blk("P", "page", "w", "a0", {}), blk("T", "table", "b:P", "a0", { tableColumns: 3, tableHeaderRow: true, tableColumnWidths: [100, 200, 300], tableColumnColors: [null, "red", null] }),
  blk("r1", "tableRow", "b:T", "a0", { cells: ["a", "b", "c"], cellColors: [null, null, "blue"] }), blk("r2", "tableRow", "b:T", "a1", { cells: ["d", "e", "f"] }), blk("r3", "tableRow", "b:T", "a2", { cells: ["g", "h", "i"] }),
]), node: "n" });
const flat = () => new WorkspaceStore({ persistence: new MemoryPersistence([blk("P", "page", "w", "a0", {}), blk("T", "table", "b:P", "a0", { tableColumns: 2, cells: ["a", "b", "c", "d"] })]), node: "n" });
const grid = (s: WorkspaceStore) => cmd.tableModel(s, "T")!.rows.map((r) => r.cells.map((c) => plainText(c)).join("|"));
const ids = (s: WorkspaceStore) => cmd.tableModel(s, "T")!.rows.map((r) => r.id);
const props = (s: WorkspaceStore, id: string) => s.blocks.get(id)!.props!;
const rect = (top: number, left: number, bottom = top, right = left) => ({ top, left, bottom, right });

describe("Zeilen", () => {
  it("verschiebt mehrere auf einmal; jede behält ihren Record und ihre Farbe; ein Undo-Schritt", () => {
    const s = make();
    expect(cmd.moveTableRows(s, "T", 0, 2, 3)).toBe(true);
    expect([grid(s), ids(s)]).toEqual([["g|h|i", "a|b|c", "d|e|f"], ["r3", "r1", "r2"]]);
    s.undo();
    expect(ids(s)).toEqual(["r1", "r2", "r3"]);
    expect(cmd.moveTableRows(s, "T", 2, 1, 0)).toBe(true);
    expect(ids(s)).toEqual(["r3", "r1", "r2"]);
    expect([cmd.moveTableRows(s, "T", 1, 1, 1), cmd.moveTableRows(s, "T", 1, 1, 2), cmd.moveTableRows(s, "T", 2, 5, 0), cmd.moveTableRows(s, "P", 0, 1, 1)]).toEqual([false, false, false, false]);
  });
  it("fügt davor ein, dupliziert mit Farben, löscht mehrere, aber nie alle", () => {
    const s = make();
    cmd.insertTableRows(s, "T", 0, 2);
    expect(grid(s)).toEqual(["||", "||", "a|b|c", "d|e|f", "g|h|i"]);
    cmd.duplicateTableRows(s, "T", 2, 2);
    expect(grid(s).slice(2)).toEqual(["a|b|c", "d|e|f", "a|b|c", "d|e|f", "g|h|i"]);
    expect(props(s, ids(s)[4]!).cellColors).toEqual([null, null, "blue"]);
    expect(cmd.deleteTableRows(s, "T", 0, 6)).toBe(true);
    expect(grid(s)).toEqual(["g|h|i"]);
    expect(cmd.deleteTableRows(s, "T", 0)).toBe(false);
  });
});

describe("Spalten", () => {
  it("Inhalt, Breite und Farben gehen beim Verschieben, Duplizieren, Einfügen und Löschen mit", () => {
    const s = make(), look = () => [grid(s)[0], props(s, "T").tableColumns, props(s, "T").tableColumnWidths, props(s, "T").tableColumnColors, props(s, "r1").cellColors];
    cmd.moveTableColumns(s, "T", 1, 2, 0);
    expect(look()).toEqual(["b|c|a", 3, [200, 300, 100], ["red", null, null], [null, "blue", null]]);
    s.undo();
    cmd.duplicateTableColumns(s, "T", 1);
    expect(look()).toEqual(["a|b|b|c", 4, [100, 200, 200, 300], [null, "red", "red", null], [null, null, null, "blue"]]);
    s.undo();
    cmd.insertTableColumns(s, "T", 0, 2);
    expect(look()).toEqual(["||a|b|c", 5, [100, 100, 100, 200, 300], [null, null, null, "red", null], [null, null, null, null, "blue"]]);
    s.undo();
    cmd.deleteTableColumns(s, "T", 1, 2);
    expect(look()).toEqual(["a", 1, [100], undefined, undefined]);
    expect(cmd.deleteTableColumns(s, "T", 0)).toBe(false);
    s.undo();
    expect(look()).toEqual(["a|b|c", 3, [100, 200, 300], [null, "red", null], [null, null, "blue"]]);
  });
  it("Breiten gelten nur vollständig, nie unter dem Mindestmaß; ohne Breiten wieder nach Inhalt", () => {
    const s = make();
    expect(cmd.setTableWidths(s, "T", [1, 2])).toBe(false);
    expect(cmd.setTableWidths(s, "T", [10, 200.4, 300])).toBe(true);
    expect(props(s, "T").tableColumnWidths).toEqual([cmd.TABLE_COLUMN_MIN, 200, 300]);
    cmd.setTableWidths(s, "T", undefined);
    expect("tableColumnWidths" in props(s, "T")).toBe(false);
  });
});

describe("Zellen", () => {
  it("setzt Text mit Formatierung; Tippen in einer Zelle ist ein Undo-Schritt", () => {
    const s = make();
    for (const t of ["x", "xy", "xyz"]) cmd.setTableCellRuns(s, "T", 1, 0, [{ t, m: { b: true } }], { coalesce: true });
    expect(props(s, "r2").cells).toEqual([[{ t: "xyz", m: { b: true } }], "e", "f"]);
    expect(cmd.setTableCellRuns(s, "T", 1, 0, [{ t: "xyz", m: { b: true } }])).toBe(false);
    s.undo();
    expect(grid(s)[1]).toBe("d|e|f");
  });
  it("leert und färbt einen Bereich; ganze Spalten tragen ihre Farbe selbst", () => {
    const s = make(), look = () => ids(s).map((id) => [0, 1, 2].map((c) => cmd.tableCellColor(props(s, "T"), props(s, id!), c) ?? "-").join(" "));
    cmd.clearTableCells(s, "T", rect(2, 1, 1, 0));
    expect(grid(s)).toEqual(["a|b|c", "||f", "||i"]);
    cmd.colorTableCells(s, "T", rect(0, 0, 1, 1), "greenBackground");
    expect(look()).toEqual(["greenBackground greenBackground blue", "greenBackground greenBackground -", "- red -"]);
    cmd.colorTableCells(s, "T", rect(0, 1, 0, 1), undefined);
    expect(look()[0]).toBe("greenBackground - blue");
    cmd.colorTableCells(s, "T", rect(0, 1, 2, 2), "pink", { columns: true });
    expect(look()).toEqual(["greenBackground pink pink", "greenBackground pink pink", "- pink pink"]);
    cmd.insertTableRows(s, "T", 3);
    expect(look()[3]).toBe("- pink pink");
  });
  it("Einfügen lässt die Tabelle wachsen und füllt eine Auswahl mit einer Zelle, in je einem Schritt", () => {
    const s = make();
    expect(cmd.pasteTableCells(s, "T", rect(2, 2), [["1", "2"], ["3", "4"]])).toEqual(rect(2, 2, 3, 3));
    expect(grid(s)).toEqual(["a|b|c|", "d|e|f|", "g|h|1|2", "||3|4"]);
    s.undo();
    expect(grid(s)).toEqual(["a|b|c", "d|e|f", "g|h|i"]);
    cmd.pasteTableCells(s, "T", rect(0, 0, 1, 1), [["x"]]);
    expect(grid(s)).toEqual(["x|x|c", "x|x|f", "g|h|i"]);
  });
  it("alte flache Tabelle: jeder Befehl gibt ihr Zeilen, nichts geht verloren", () => {
    for (const [run, want] of [
      [(s: WorkspaceStore) => cmd.moveTableRows(s, "T", 1, 1, 0), ["c|d", "a|b"]], [(s: WorkspaceStore) => cmd.moveTableColumns(s, "T", 0, 1, 2), ["b|a", "d|c"]],
      [(s: WorkspaceStore) => cmd.setTableCellRuns(s, "T", 1, 1, [{ t: "D", m: {} }]), ["a|b", "c|D"]], [(s: WorkspaceStore) => !!cmd.pasteTableCells(s, "T", rect(1, 1), [["1"], ["2"]]), ["a|b", "c|1", "|2"]],
    ] as const) {
      const s = flat();
      expect(run(s)).toBe(true);
      expect(grid(s)).toEqual(want);
      s.undo();
      expect(grid(s)).toEqual(["a|b", "c|d"]);
    }
  });
});

describe("Zwischenablage", () => {
  const texts = (g: ReturnType<typeof cmd.parseTableCells>) => g?.map((r) => r.map((c) => plainText(c)));
  it("liest Excel/Sheets (Tabs, eingefasste Zellen), HTML-Tabellen und Markdown-Tabellen; anderer Text ist kein Raster", () => {
    expect(texts(cmd.parseTableCells({ text: 'a\t"two\nlines ""q"""\r\n\tb\r\n' }))).toEqual([["a", 'two\nlines "q"'], ["", "b"]]);
    expect(texts(cmd.parseTableCells({ text: 'say "hi"\tb' }))).toEqual([['say "hi"', "b"]]);
    expect(cmd.parseTableCells({ html: "<table><tr><td><b>a</b></td><td>b</td></tr></table>", text: "a\tb" })).toEqual([[[{ t: "a", m: { b: true } }], "b"]]);
    expect(texts(cmd.parseTableCells({ text: "| a | b |\n|---|---|\n| c | d |" }))).toEqual([["a", "b"], ["c", "d"]]);
    expect(cmd.parseTableCells({ text: "one\ntwo" })).toBeUndefined();
    expect(cmd.parseTableCells({ html: "<p>intro</p><table><tr><td>a</td></tr></table>", text: "intro a" })).toBeUndefined();
    expect(cmd.parseTableCells({ text: "a\tb", plainOnly: true })).toBeUndefined();
    expect(cmd.parseTableCells({ cells: "[1]", text: "x" })).toBeUndefined();
  });
  it("kopiert als Text, HTML und eigene Form; hin und zurück bleibt alles", () => {
    const cells = [[[{ t: "R", mention: { page: { _0: "p" } } }], 'q"\tx'], ["", [{ t: "l", m: { link: "https://based.dev/?a=1&b" } }]]] as never as Parameters<typeof cmd.copyTableCells>[0];
    const out = cmd.copyTableCells(cells, { header: true });
    expect(out.text).toBe('R\t"q""\tx"\n\tl');
    expect(out.html).toContain('<th>R</th>');
    expect(out.html).toContain('<a href="https://based.dev/?a=1&amp;b">l</a>');
    expect(cmd.parseTableCells(out)).toEqual(cells);
    expect(texts(cmd.parseTableCells({ text: out.text }))).toEqual([["R", 'q"\tx'], ["", "l"]]);
    expect(cmd.copyTableCells([['a\n"b"']]).text).toBe('a\n"b"');
  });
});

describe("Text in Zellen", () => {
  it("Formatierung für einen Bereich: erst überall an, dann überall aus; leere Zellen bleiben leer", () => {
    const s = make();
    cmd.setTableCellRuns(s, "T", 0, 1, [{ t: "b", m: { b: true } }]);
    expect(cmd.formatTableCells(s, "T", rect(0, 0, 1, 1), "b")).toBe(true);
    expect(cmd.tableCells(s, "T", rect(0, 0, 1, 1)).flat().map((c) => cmd.inlineHTML(c))).toEqual(["<strong>a</strong>", "<strong>b</strong>", "<strong>d</strong>", "<strong>e</strong>"]);
    expect(cmd.formatTableCells(s, "T", rect(0, 0, 1, 1), "b")).toBe(true);
    expect(cmd.tableCells(s, "T", rect(0, 0, 1, 1)).flat()).toEqual(["a", "b", "d", "e"]);
    cmd.clearTableCells(s, "T", rect(0, 0));
    expect(cmd.formatTableCells(s, "T", rect(0, 0), "b"), "nichts zu formatieren").toBe(false);
  });
  it("Eingefügter Text: Absätze werden Zeilen, Fett und Links bleiben, ohne HTML gilt der reine Text", () => {
    const text = (r: ReturnType<typeof cmd.parseCellText>) => r.map((x) => x.t).join("");
    const runs = cmd.parseCellText({ text: "x", html: '<p>One <b>two</b></p><p><a href="https://example.com/">three</a></p>' });
    expect(text(runs)).toBe("One two\nthree");
    expect(runs.find((r) => r.t === "two")!.m.b).toBe(true);
    expect(runs.find((r) => r.t === "three")!.m.link).toContain("https://example.com");
    expect(text(cmd.parseCellText({ text: "a\r\nb" }))).toBe("a\nb");
    expect(text(cmd.parseCellText({ text: "plain", html: "<b>rich</b>", plainOnly: true }))).toBe("plain");
    expect(cmd.parseCellText({})).toEqual([]);
  });
  it("melden auch innerhalb einer gemeinsamen Transaktion, ob sich etwas geändert hat", () => {
    const s = make();
    const got = s.atomic("Agent", () => [cmd.insertTableRows(s, "T", 0), cmd.moveTableColumns(s, "T", 0, 1, 2), cmd.colorTableCells(s, "T", rect(1, 0), "blue"), cmd.colorTableCells(s, "T", rect(1, 0), "blue")]);
    expect(got).toEqual([true, true, true, false]);
    s.undo();
    expect(grid(s)).toEqual(["a|b|c", "d|e|f", "g|h|i"]);
  });
});
