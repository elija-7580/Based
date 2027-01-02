// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// #677: Aus einer einfachen Tabelle wird eine Datenbank, ohne dass Inhalt verloren geht; ein Undo-Schritt.
import { describe, expect, it } from "vitest";
import { backlinksTo, blockCommands as cmd, editMentions, MemoryPersistence, plainText, rowsOf, valueCase, viewsForBlock, WorkspaceStore, type Block, type RichText, type WireRecord } from "../src/index.js";

const STAMP = { millis: 1, counter: 0, node: "x" };
const blk = (id: string, type: string, parent: string, sk: string, props: Block["props"] = {}, more: Partial<Block> = {}): WireRecord => ({ kind: "block", data: { id, type, parent, sk, props, createdAt: 0, updatedAt: 0, stamp: STAMP, ...more } as Block });
function make(rows: RichText[][], props: Block["props"] = {}, rowProps: Block["props"][] = []) {
  return new WorkspaceStore({ persistence: new MemoryPersistence([
    blk("P", "page", "w", "a0"), blk("Q", "page", "w", "a1", {}, { text: "Atlas" }),
    blk("before", "text", "b:P", "a0", {}, { text: "Before" }), blk("T", "table", "b:P", "a1", { tableColumns: rows[0]!.length, tableHeaderRow: true, ...props }), blk("after", "text", "b:P", "a2", {}, { text: "After" }),
    ...rows.map((cells, i) => blk("r" + i, "tableRow", "b:T", "a" + i, { cells, ...rowProps[i] })),
  ]), node: "n" });
}
const dump = (s: WorkspaceStore) => JSON.stringify([[...s.blocks.values()], [...s.databases.values()], [...s.views.values()]].map((l) => (l as { id: string }[]).map((r) => { const { stamp: _s, updatedAt: _u, updatedBy: _b, ...rest } = r as never as Record<string, unknown>; return rest; }).sort((a, b) => String(a.id).localeCompare(String(b.id)))));
function read(s: WorkspaceStore) {
  const db = s.databases.get(s.blocks.get("T")!.props!.databaseID!)!;
  return { db, names: db.properties.map((p) => p.name), types: db.properties.map((p) => p.type), rows: rowsOf(s, db.id), cells: rowsOf(s, db.id).map((r) => [r.text, ...db.properties.slice(1).map((p) => valueCase(r.values?.[p.id])?.[1])]) };
}

describe("Tabelle → Datenbank", () => {
  it("Kopfzeile wird zu Spalten, die erste Spalte zum Titel; derselbe Block an derselben Stelle", () => {
    const s = make([["Title", "Author"], ["Glass", "Mira"], ["Harbours", "Jon"]]);
    expect(cmd.turnTableIntoDatabase(s, "T")).toEqual({ blockId: "T", selected: true });
    const r = read(s);
    expect([r.names, r.types]).toEqual([["Title", "Author"], ["title", "text"]]);
    expect(r.cells).toEqual([["Glass", "Mira"], ["Harbours", "Jon"]]);
    expect(s.children("b:P")).toEqual(["before", "T", "after"]);
    expect(s.blocks.get("T")).toMatchObject({ type: "databaseInline", props: { databaseID: r.db.id } });
    expect(r.db.blockID).toBe("T");
    const views = viewsForBlock(s, "T");
    expect([views.map((v) => v.type), s.blocks.get("T")!.props!.viewIDs]).toEqual([["table"], views.map((v) => v.id)]);
    // Von der Tabelle bleibt nichts liegen
    expect(s.children("b:T")).toEqual([]);
    expect(Object.keys(s.blocks.get("T")!.props!).filter((k) => /^table|^cells$/.test(k))).toEqual([]);
  });

  it("ein Undo stellt die Tabelle genau wieder her, Redo die Datenbank", () => {
    const s = make([["A", "B"], ["1", [{ t: "x", m: { b: true } }]]], { tableColumnWidths: [120, 240] }, [{}, { cellColors: ["red", null] }]);
    const before = dump(s);
    cmd.turnTableIntoDatabase(s, "T");
    const after = dump(s);
    s.undo();
    expect(dump(s)).toBe(before);
    s.redo();
    expect(dump(s)).toBe(after);
  });

  it("alle Spalten sind ausdrücklich sichtbar: am Telefon steht die Tabelle als Liste, und die zeigt nur solche", () => {
    const s = make([["A", "B", "C"], ["1", "2", "3"]]);
    cmd.turnTableIntoDatabase(s, "T");
    const view = viewsForBlock(s, "T")[0]!, db = s.databases.get(view.databaseID)!;
    expect(view.properties).toEqual(db.properties.map((p) => ({ id: p.id, visible: true })));
  });
  it("doppelte und fehlende Spaltennamen werden eindeutig", () => {
    const s = make([["", "Status", "status", "", "Column 4"], ["a", "b", "c", "d", "e"]]);
    cmd.turnTableIntoDatabase(s, "T");
    const { names, cells } = read(s);
    expect(names).toEqual(["Name", "Status", "status 2", "Column 4 2", "Column 4"]);
    expect(cells).toEqual([["a", "b", "c", "d", "e"]]);
  });

  it("ohne Kopfzeile bleibt jede Zeile Inhalt", () => {
    const s = make([["a", "b"], ["c", "d"]], { tableHeaderRow: false });
    cmd.turnTableIntoDatabase(s, "T");
    expect([read(s).names, read(s).cells]).toEqual([["Name", "Column 2"], [["a", "b"], ["c", "d"]]]);
  });

  it("leere Zellen und leere Zeilen bleiben leer und an ihrem Platz; kurze Zeilen gehen auch", () => {
    const s = make([["A", "B", "C"], ["", "x", ""], ["", "", ""], ["z"]]);
    cmd.turnTableIntoDatabase(s, "T");
    const r = read(s);
    expect(r.cells).toEqual([[undefined, "x", undefined], [undefined, undefined, undefined], ["z", undefined, undefined]]);
    expect(r.rows[1]!.values).toBeUndefined();
  });

  it("Formatierung, Links, Erwähnungen und Formeln in Zellen bleiben, wie sie sind", () => {
    const rich: RichText = [{ t: "see " }, { t: "site", m: { b: true, link: "https://example.com" } }, { t: " " }, { t: "Atlas", mention: { page: { _0: "Q" } } }, { t: " " }, { t: "x^2", eq: "x^2" }];
    const s = make([["A", "B"], ["r", rich]]);
    cmd.turnTableIntoDatabase(s, "T");
    expect(read(s).cells[0]![1]).toEqual(rich);
    // Der Rückverweis der erwähnten Seite bleibt
    expect(backlinksTo(s, "Q").length).toBeGreaterThan(0);
  });

  it("was ein Seitentitel nicht zeigt (Link, Erwähnung, Umbruch), steht im Inhalt der Zeile", () => {
    const linked: RichText = [{ t: "Guide", m: { link: "https://example.com/g" } }], lines = "one\ntwo", bold: RichText = [{ t: "Loud", m: { b: true } }];
    const s = make([["A"], [linked], [lines], [bold], ["plain"]]);
    cmd.turnTableIntoDatabase(s, "T");
    const { rows } = read(s);
    expect(rows.map((r) => r.text)).toEqual(["Guide", "one two", bold, "plain"]);
    expect(rows.map((r) => s.children("b:" + r.id).map((id) => s.blocks.get(id)!.text))).toEqual([[linked], [lines], [], []]);
  });

  it("Links und Erwähnungen in der Kopfzeile stehen in der Beschreibung der Spalte", () => {
    const s = make([["A", [{ t: "Spec", m: { link: "https://example.com/s" } }], [{ t: "Two\nlines" }]], ["1", "2", "3"]]);
    cmd.turnTableIntoDatabase(s, "T");
    expect(read(s).db.properties.map((p) => [p.name, p.description])).toEqual([["A", undefined], ["Spec", "Spec: https://example.com/s"], ["Two lines", undefined]]);
  });

  it("Farben der Zellen werden zur Farbe ihres Textes, Breiten bleiben", () => {
    const s = make([["A", "B"], ["1", [{ t: "own", m: { color: "blue" } }, { t: " rest" }]], ["2", "x"]], { tableColumnWidths: [120, 240], tableColumnColors: [null, "redBackground"] }, [{}, {}, { cellColors: [null, "default"] }]);
    cmd.turnTableIntoDatabase(s, "T");
    const r = read(s);
    expect(r.cells.map((c) => c[1])).toEqual([[{ t: "own", m: { color: "blue" } }, { t: " rest", m: { color: "redBackground" } }], "x"]);
    expect(viewsForBlock(s, "T")[0]!.properties!.map((p) => p.width)).toEqual([120, 240]);
  });

  it("alte flache Tabellen und eine reine Kopfzeile gehen auch; anderes bleibt unberührt", () => {
    const flat = new WorkspaceStore({ persistence: new MemoryPersistence([blk("P", "page", "w", "a0"), blk("T", "table", "b:P", "a0", { tableColumns: 2, cells: ["a", "b", "c", "d"] })]), node: "n" });
    cmd.turnTableIntoDatabase(flat, "T");
    expect(read(flat).cells).toEqual([["a", "b"], ["c", "d"]]);
    const head = make([["A", "B"]]);
    cmd.turnTableIntoDatabase(head, "T");
    expect([read(head).names, read(head).cells]).toEqual([["A", "B"], []]);
    const other = make([["A"]]);
    expect([cmd.turnTableIntoDatabase(other, "P"), cmd.turnTableIntoDatabase(other, "gone")]).toEqual([undefined, undefined]);
  });
});

describe("Textzelle bearbeiten, ohne ihre Formatierung zu verlieren", () => {
  const rich: RichText = [{ t: "see " }, { t: "site", m: { link: "https://example.com" } }, { t: " and " }, { t: "Atlas", mention: { page: { _0: "Q" } } }];
  const source = "see site and [Atlas](based://page/Q)";
  it("nur die geänderte Stelle ändert sich", () => {
    expect(editMentions(rich, source)).toEqual(rich);
    expect(editMentions(rich, "now " + source)).toEqual([{ t: "now see " }, ...(rich as object[]).slice(1)]);
    expect(editMentions(rich, "see site and ")).toEqual((rich as object[]).slice(0, 3));
    expect(plainText(editMentions(rich, source + "!"))).toBe("see site and Atlas!");
  });
  it("neue Erwähnungen werden Links, reiner Text bleibt String", () => {
    expect(editMentions("a ", "a [B](based://page/B)")).toEqual([{ t: "a " }, { t: "B", m: { link: "based://page/B" } }]);
    expect(editMentions("a", "ab")).toBe("ab");
    expect(editMentions(undefined, "x")).toBe("x");
    expect(editMentions([{ t: "fat", m: { b: true } }], "fat [B](based://page/B)")).toEqual([{ t: "fat ", m: { b: true } }, { t: "B", m: { b: true, link: "based://page/B" } }]);
  });
});
