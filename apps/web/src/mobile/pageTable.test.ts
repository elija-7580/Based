// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { blockCommands as cmd, MemoryPersistence, plainText, WorkspaceStore, type Block, type WireRecord } from "@based/core";
import { slashItemsFor } from "@based/editor";
import { describe, expect, it } from "vitest";
import { unnamedRow, type NativeTableRow, type TablePatch } from "./pageTable.js";
import { PageText, type NativeLine, type PageEdit, type PagePatch } from "./pageText.js";

const block = (id: string, type: string, parent: string, sk: string, more: Partial<Block> = {}): WireRecord =>
  ({ kind: "block", data: { id, type, parent, sk, createdAt: 0, updatedAt: 0, stamp: { millis: 1, counter: 0, node: "x" }, ...more } as Block });
const key = (n: number) => "a" + String(n).padStart(4, "0").replace(/0$/, "0V");

/** Seite und die Hülle daran: Sie setzt Zeilen und Tabellen aus den Stücken zusammen. */
function open(records: WireRecord[]) {
  let now = 1000;
  const store = new WorkspaceStore({ persistence: new MemoryPersistence([block("P", "page", "w", "a0", { text: "Page" }), ...records]), node: "n", now: () => (now += 10) });
  const got: PagePatch[] = [], tables = new Map<string, Omit<TablePatch, "at" | "gone">>();
  let lines: NativeLine[] = [], seq = 0;
  const page = new PageText({
    store, pageID: "P", page: () => ({ title: "Other", lead: { symbol: "doc.text" } }), slash: slashItemsFor(false).filter((i) => !i.linkDatabase && !i.inline), slashLead: () => ({ symbol: "circle" }),
    mentions: async () => ({ items: [], failed: false }), mentionLead: () => ({ symbol: "plus" }), open: () => undefined,
    send: (sent) => {
      const p = structuredClone(sent);
      got.push(p);
      lines = p.first ? p.lines : lines.toSpliced(p.at, p.gone, ...p.lines);
      for (const { at, gone, ...t } of p.tables ?? []) tables.set(t.id, { ...t, rows: (t.first ? [] : tables.get(t.id)!.rows).toSpliced(at, gone, ...t.rows) });
    },
  });
  page.start();
  const words = (rows: NativeTableRow[]) => rows.map((r) => r.cells.map((c) => c.map((x) => x.t).join("")).join("|"));
  return {
    store, page, got, lines: () => lines.map((l) => l.thing ? l.thing.title : l.runs!.map((r) => r.t).join("")), marks: () => lines.map((l) => l.mark ?? ""),
    table: (id: string) => tables.get(id)!, shown: (id: string) => words(tables.get(id)!.rows), last: () => got.at(-1)!,
    edit: (e: PageEdit) => { const { feed, rev } = got.at(-1)!; page.edit(feed, rev, ++seq, e); return got.at(-1)!; },
  };
}
const grid = (store: WorkspaceStore, id: string) => cmd.tableModel(store, id)!.rows.map((r) => r.cells.map((c) => plainText(c)).join("|"));
const small = () => [
  block("a", "text", "b:P", "a0", { text: "Before" }), block("T", "table", "b:P", "a1", { props: { tableColumns: 2, tableHeaderRow: true, tableHeaderColumn: true, tableColumnColors: ["default", "red"] } }),
  block("r1", "tableRow", "b:T", "a0", { props: { cells: ["Name", [{ t: "Bold", m: { b: true } }, { t: " x" }]], cellColors: [null, "blueBackground"] } }), block("r2", "tableRow", "b:T", "a1", { props: { cells: ["Two\nlines"] } }),
];

describe("Tabelle in der Seite der iPhone-App", () => {
  it("beschreibt Kopf, Farben, Formate und kurze Zeilen", () => {
    const p = open(small());
    expect(p.lines()).toEqual(["Before", "Table"]);
    expect(p.table("T")).toEqual({
      id: "T", first: true, cols: 2, headerRow: true, headerColumn: true, colors: [null, "red"],
      rows: [{ id: "r1", cells: [[{ t: "Name" }], [{ t: "Bold", m: "b" }, { t: " x" }]], colors: [null, "blueBackground"] }, { id: "r2", cells: [[{ t: "Two\nlines" }]] }],
    });
  });

  it("schickt bei tausend Zellen nur die Zeile, in der geschrieben wird, und beim Text daneben keine", () => {
    const rows = Array.from({ length: 100 }, (_, i) => block("r" + i, "tableRow", "b:T", key(i), { props: { cells: Array.from({ length: 10 }, (_, j) => `${i}/${j}`) } }));
    const p = open([block("a", "text", "b:P", "a0", { text: "Before" }), block("T", "table", "b:P", "a1", { props: { tableColumns: 10 } }), ...rows]);
    expect(p.table("T").rows).toHaveLength(100);
    const sent = p.edit({ op: "cell", id: "T", row: 70, rid: "r70", col: 3, text: "new" });
    expect(sent.lines).toEqual([]);
    expect(sent.tables).toMatchObject([{ id: "T", at: 70, gone: 1, rows: [{ id: "r70" }] }]);
    expect(sent.tables![0]!.first).toBeUndefined();
    expect(JSON.stringify(sent).length).toBeLessThan(700);
    expect(grid(p.store, "T")[70]).toBe("70/0|70/1|70/2|new|70/4|70/5|70/6|70/7|70/8|70/9");
    expect(p.edit({ op: "text", from: 6, to: 6, insert: "!" }).tables).toBeUndefined();
    expect(p.shown("T")).toEqual(grid(p.store, "T"));
  });

  it("schreibt in Zellen, legt an, löscht und schaltet den Kopf, alles rückgängig", () => {
    const p = open(small());
    p.edit({ op: "cell", id: "T", row: 0, rid: "r1", col: 1, text: "Bolder x" });
    expect(p.table("T").rows[0]!.cells[1]).toEqual([{ t: "Bolder", m: "b" }, { t: " x" }]);
    const row = p.edit({ op: "table", id: "T", do: "row", row: 0, rid: "r1", col: 0, write: true });
    expect(row.cell).toEqual({ id: "T", row: 1, col: 0 });
    expect(p.shown("T").slice(1)).toEqual(["|", "Two\nlines|"]);
    expect(p.edit({ op: "table", id: "T", do: "column", row: 0, rid: "r1", col: 1 }).cell).toBeUndefined();
    expect(p.table("T").cols).toBe(3);
    p.edit({ op: "table", id: "T", do: "deleteColumn", row: 0, rid: "r1", col: 0 });
    expect(p.shown("T")[0]).toBe("Bolder x|");
    expect(p.table("T").colors).toEqual(["red", null]);
    // Die gemeinte Zeile gilt, auch wenn sie inzwischen woanders steht.
    p.edit({ op: "table", id: "T", do: "deleteRow", row: 0, rid: "r2", col: 0 });
    expect(p.table("T").rows.map((r) => r.id)).toEqual(["r1", expect.any(String)]);
    p.edit({ op: "table", id: "T", do: "headerRow", row: 0, col: 0 });
    p.edit({ op: "table", id: "T", do: "headerColumn", row: 0, col: 0 });
    expect([p.table("T").headerRow, p.table("T").headerColumn]).toEqual([undefined, undefined]);
    for (let i = 0; i < 7; i++) p.edit({ op: "undo" });
    expect(p.shown("T")).toEqual(["Name|Bold x", "Two\nlines"]);
    expect(p.table("T")).toMatchObject({ headerRow: true, headerColumn: true, cols: 2 });
    // Weg und wieder da: Dann kommt sie ganz.
    expect(p.edit({ op: "table", id: "T", do: "delete", row: 0, col: 0 }).tables).toBeUndefined();
    expect(p.lines()).toEqual(["Before"]);
    expect(p.edit({ op: "undo" }).tables).toMatchObject([{ id: "T", first: true, at: 0, gone: 0 }]);
    // Eine Zeile, die ein anderes Gerät gelöscht hat, bekommt nichts mehr.
    p.edit({ op: "cell", id: "T", row: 0, rid: "gone", col: 0, text: "lost" });
    expect(grid(p.store, "T")[0]).toBe("Name|Bold x");
  });

  it("ändert neben Link, Farbe und Erwähnung einen Buchstaben, und alles andere bleibt, wie es war", () => {
    const cell = [{ t: "Site", m: { link: "https://x.org" } }, { t: " red", m: { color: "red" } }, { t: "Plan", m: {}, mention: { page: { _0: "p1" } } }, { t: " end", m: { i: true } }];
    const p = open([block("T", "table", "b:P", "a0", { props: { tableColumns: 1 } }), block("r1", "tableRow", "b:T", "a0", { props: { cells: [cell] } } as Partial<Block>)]);
    p.edit({ op: "cell", id: "T", row: 0, rid: "r1", col: 0, cols: 1, text: "Site redPlan ends" });
    expect(cmd.runsOf(cmd.tableModel(p.store, "T")!.rows[0]!.cells[0])).toEqual([...cell.slice(0, 3), { t: " ends", m: { i: true } }]);
    p.edit({ op: "cell", id: "T", row: 0, rid: "r1", col: 0, cols: 1, text: "Site rudPlan ends" });
    expect(p.table("T").rows[0]!.cells[0]).toEqual([{ t: "Site", link: "https://x.org" }, { t: " rud", color: "red" }, { t: "Plan", link: "based://page/p1", atom: true }, { t: " ends", m: "i" }]);
  });

  it("färbt eine Zelle, ihre Zeile oder ihre Spalte, und nur was sich ändert geht hinüber", () => {
    const p = open(small()), at = { op: "table", id: "T", do: "color", row: 1, rid: "r2", cols: 2 } as const;
    expect(p.edit({ ...at, col: 0, color: "greenBackground", write: true })).toMatchObject({ cell: { id: "T", row: 1, col: 0 }, tables: [{ at: 1, gone: 1, rows: [{ id: "r2", colors: ["greenBackground", null] }] }] });
    // Spalte 2 ist rot: „Default“ hebt das für diese eine Zelle auf.
    p.edit({ ...at, col: 1 });
    expect(p.table("T").rows[1]!.colors).toEqual(["greenBackground", "default"]);
    p.edit({ ...at, col: 1, color: "blue", whole: "row" });
    expect(p.table("T").rows[1]!.colors).toEqual(["blue", "blue"]);
    p.edit({ ...at, col: 1, whole: "column" });
    expect([p.table("T").colors, p.table("T").rows.map((r) => r.colors)]).toEqual([undefined, [undefined, ["blue", null]]]);
    // Inzwischen eine Spalte mehr: Gemeint war womöglich eine andere.
    p.edit({ ...at, col: 1, cols: 3, color: "red" });
    expect(p.table("T").rows[1]!.colors).toEqual(["blue", null]);
  });

  it("liest alte Tabellen ohne Zeilen und lässt in leere schreiben", () => {
    const p = open([block("T", "table", "b:P", "a0", { props: { tableColumns: 2, cells: ["a", "b", "c", "d"] } }), block("E", "table", "b:P", "a1", { props: { tableColumns: 2 } })]);
    expect(p.shown("T")).toEqual(["a|b", "c|d"]);
    expect(p.shown("E")).toEqual([""]);
    p.edit({ op: "cell", id: "T", row: 1, col: 0, text: "C" });
    p.edit({ op: "cell", id: "E", row: 0, col: 1, text: "x" });
    expect([p.shown("T"), p.shown("E")]).toEqual([["a|b", "C|d"], ["|x"]]);
  });

  it("„/table“ legt eine an und stellt die Marke in die erste Zelle, unter ihr geht es im Text weiter", () => {
    const p = open([block("a", "text", "b:P", "a0", { text: "" })]);
    for (const [i, c] of [..."/table"].entries()) p.edit({ op: "text", from: i, to: i, insert: c });
    const rows = p.got.findLast((g) => g.suggest)!.suggest!, made = p.edit({ op: "pick", id: rows.find((s) => s.title === "Simple table")!.id });
    expect(made).toMatchObject({ cell: { row: 0, col: 0 }, tables: [{ first: true, cols: 2, headerRow: true, rows: [{ cells: [[], []] }, { cells: [[], []] }] }] });
    const id = made.cell!.id;
    expect(p.edit({ op: "table", id, do: "leave", row: 1, col: 1 }).caret).toEqual({ from: 2, to: 2 });
    expect(p.lines()).toEqual(["Table", ""]);
    expect(p.edit({ op: "table", id, do: "leave", row: 1, col: 1 }).caret).toEqual({ from: 2, to: 2 });
    expect(p.lines()).toEqual(["Table", ""]);
    expect(p.edit({ op: "text", from: 0, to: 0, insert: "x" }).lines).toHaveLength(1);
    expect(p.page.copy(2, 3, p.last().rev).text).toMatch(/^\|.*\|/);
  });
});

describe("Spalten in der Seite der iPhone-App", () => {
  const cols = () => [
    block("n", "numberedList", "b:P", "a0", { text: "First" }), block("L", "columnList", "b:P", "a1"), block("c1", "column", "b:L", "a0"), block("c2", "column", "b:L", "a1"),
    block("x", "numberedList", "b:c1", "a0", { text: "Left" }), block("y", "numberedList", "b:c1", "a1", { text: "Left too" }), block("z", "numberedList", "b:c2", "a0", { text: "Right" }),
  ];
  it("stehen untereinander, jede zählt für sich, und darunter geht die Seite weiter", () => {
    const p = open(cols());
    expect(p.lines()).toEqual(["First", "Left", "Left too", "Right"]);
    expect(p.marks()).toEqual(["1.", "1.", "2.", "1."]);
    p.edit({ op: "end" });
    expect(p.store.children("b:P").at(-1)).not.toBe("L");
    expect(p.lines()).toEqual(["First", "Left", "Left too", "Right", ""]);
  });

  it("rücken ein, tauschen und kopieren in ihrer Spalte; ganz gewählt sind sie die Spalten", () => {
    const p = open(cols());
    p.edit({ op: "up", from: 20, to: 20 });
    expect(p.lines()).toEqual(["First", "Left", "Left too", "Right"]);
    p.edit({ op: "indent", from: 12, to: 12 });
    expect(p.store.blocks.get("y")!.parent).toBe("b:x");
    p.edit({ op: "outdent", from: 12, to: 12 });
    expect(p.store.blocks.get("y")!.parent).toBe("b:c1");
    p.edit({ op: "up", from: 12, to: 12 });
    expect(p.lines()).toEqual(["First", "Left too", "Left", "Right"]);
    const copy = p.page.copy(6, 25, p.last().rev);
    expect(JSON.parse(copy.based!)).toMatchObject({ roots: ["L"] });
    p.edit({ op: "delete", from: 20, to: 20 });
    expect(p.lines()).toEqual(["First", "Left too", "Left"]);
    expect(p.store.blocks.has("L")).toBe(false);
    p.edit({ op: "undo" });
    expect(p.store.children("b:L")).toEqual(["c1", "c2"]);
  });

  it("„/“ legt sie an, die Marke steht in der ersten", () => {
    const p = open([block("a", "text", "b:P", "a0", { text: "" })]);
    for (const [i, c] of [..."/2 col"].entries()) p.edit({ op: "text", from: i, to: i, insert: c });
    const rows = p.got.findLast((g) => g.suggest)!.suggest!;
    expect(p.edit({ op: "pick", id: rows.find((s) => s.title === "2 columns")!.id }).caret).toEqual({ from: 0, to: 0 });
    p.edit({ op: "text", from: 0, to: 0, insert: "L" });
    p.edit({ op: "text", from: 2, to: 2, insert: "R" });
    const list = p.store.children("b:P")[0]!;
    expect(p.store.blocks.get(list)!.type).toBe("columnList");
    expect(p.store.children("b:" + list).map((c) => p.store.children("b:" + c).map((t) => plainText(p.store.blocks.get(t)!.text)))).toEqual([["L"], ["R"]]);
  });

  it("schreibt nicht in eine fremde Spalte, wenn inzwischen eine dazukam", () => {
    const p = open(small());
    cmd.addTableColumn(p.store, "T", 0);
    const before = grid(p.store, "T");
    p.edit({ op: "cell", id: "T", row: 0, rid: "r1", col: 1, cols: 2, text: "wrong" });
    p.edit({ op: "table", id: "T", do: "deleteColumn", row: 0, rid: "r1", col: 1, cols: 2 });
    expect(grid(p.store, "T")).toEqual(before);
    p.edit({ op: "cell", id: "T", row: 0, rid: "r1", col: 2, cols: 3, text: "right" });
    expect(grid(p.store, "T")[0]).toBe("Name||right");
    p.edit({ op: "table", id: "T", do: "deleteRow", row: 1, rid: "r2", col: 0, cols: 2 });
    expect(grid(p.store, "T")).toHaveLength(1);
  });

  it("schickt nach einem Stück, das nicht passte, die ganze Seite neu", () => {
    const p = open(small());
    p.edit({ op: "cell", id: "T", row: 0, rid: "r1", col: 0, text: "New" });
    p.page.again();
    expect(p.last()).toMatchObject({ first: true, ack: 0, tables: [{ id: "T", first: true }] });
  });

  it("schreibt in einer alten Tabelle ohne Zeilen-Kennung in die Zeile, die die Hand sah", () => {
    const flat = () => open([block("T", "table", "b:P", "a1", { props: { tableColumns: 2, cells: ["A", "1", "B", "2", "", "", "", ""] } as never })]);
    const type = (p: ReturnType<typeof open>, row: number, was: string[], text: string) => p.edit({ op: "cell", id: "T", row, col: 0, cols: 2, rows: 4, was, text });
    const p = flat();
    cmd.addTableRow(p.store, "T", 0);
    type(p, 1, ["B", "2"], "BX");
    type(p, 1, ["BX", "2"], "BXY");
    expect(grid(p.store, "T")).toEqual(["A|1", "|", "BXY|2", "|", "|"]);
    // Zwei gleiche Zeilen: Niemand weiß, welche es war. Dann bleibt die Tabelle, wie sie ist.
    type(p, 2, ["", ""], "Z");
    p.edit({ op: "table", id: "T", do: "deleteRow", row: 2, col: 0, cols: 2, rows: 4, was: ["", ""] });
    expect(grid(p.store, "T")).toEqual(["A|1", "|", "BXY|2", "|", "|"]);
    const q = flat();
    type(q, 2, ["", ""], "Z");
    expect(grid(q.store, "T")).toEqual(["A|1", "B|2", "Z|", "|"]);
    const e = open([block("T", "table", "b:P", "a1", { props: { tableColumns: 1 } })]);
    e.edit({ op: "cell", id: "T", row: 0, col: 0, rows: 1, was: [""], text: "First" });
    expect(grid(e.store, "T")).toEqual(["First"]);
  });

  it("hält eine kurze Zeile nicht für eine längere, und eine leere Tabelle hat eine erste Zeile (B2-013)", () => {
    const table = (...rows: string[][]) => ({ cols: 2, rows: rows.map((cells) => ({ cells })) }) as unknown as cmd.TableModel;
    // Dieselbe Zeile, nur verschieden lang geschrieben: Was fehlt, ist leer.
    expect(unnamedRow(table(["A", "1"], ["B"]), { row: 1, rows: 2, was: ["B", ""] })).toBe(1);
    expect(unnamedRow(table(["A", "1"], ["B", ""]), { row: 1, rows: 2, was: ["B"] })).toBe(1);
    // In der zweiten Zelle stand etwas, das diese nicht hat.
    expect(unnamedRow(table(["A", "1"], ["B"]), { row: 1, rows: 2, was: ["B", "2"] })).toBe(-1);
    expect(unnamedRow(table(), { row: 3, rows: 4, was: ["B", "2"] })).toBe(0);
    // Ein anderes Gerät hat alle Zeilen gelöscht: Was hier geschrieben wurde, geht nicht verloren.
    const p = open([block("T", "table", "b:P", "a1", { props: { tableColumns: 2 } })]);
    p.edit({ op: "cell", id: "T", row: 2, col: 0, cols: 2, rows: 3, was: ["B", "2"], text: "BX" });
    expect(grid(p.store, "T")).toEqual(["BX|"]);
  });

  it("nimmt eine Zelle an, wo sie nach dem Befehl davor steht (B2-011, B2-014)", () => {
    const p = open([block("T", "table", "b:P", "a1", { props: { tableColumns: 2, cells: ["A", "1", "B", "2", "C", "3"] } as never })]);
    p.edit({ op: "table", id: "T", do: "column", row: 1, col: 0, cols: 2, rows: 3, was: ["B", "2"], write: true });
    p.edit({ op: "cell", id: "T", row: 1, col: 0, cols: 3, rows: 3, was: ["B", "", "2"], text: "BX" });
    p.edit({ op: "table", id: "T", do: "deleteRow", row: 0, col: 0, cols: 3, rows: 3, was: ["A", "", "1"], write: true });
    p.edit({ op: "cell", id: "T", row: 0, col: 0, cols: 3, rows: 2, was: ["BX", "", "2"], text: "BXY" });
    expect(grid(p.store, "T")).toEqual(["BXY||2", "C||3"]);
  });
});
