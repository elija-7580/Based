// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// GitHub #1066: Wer in Based nur das Zahlen- oder Datumsformat einer importierten Spalte ändert, hat ihren Typ nicht gewählt.
// Wechselt die Spalte in der Quelle den Typ, geht beim erneuten Import kein Wert still verloren: Die Spalte nimmt ihn auf, oder
// der Bericht nennt ihn. Alle Daten sind erfunden.
import { describe, expect, it } from "vitest";
import {
  changePropertyType, commitImport, ImportBuilder, makeBlock, MemoryPersistence, plainText, setValue, updateProperty, WorkspaceStore,
  type Block, type Database, type DatabaseView, type PropertySchema, type PropertyValue,
} from "../src/index.js";
import { shownText } from "../src/interop/shown-value.js";
import { parseDate } from "../src/query/value.js";
import { FORMATS, inTrash, liveRows, type WorldRow } from "./fixtures/notion-world.js";

const C = "10000000-0000-4000-8000-000000000001", D = "20000000-0000-4000-8000-000000000001", V = "30000000-0000-4000-8000-000000000001";
const R = (n: number) => `40000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const NAMES = ["Ottilie", "Hera", "Rolf"];
const T = 784_000_000;
const stamp = { millis: 0, counter: 0, node: "" };

const value = (kind: string, x: unknown) => ({ [kind]: { _0: x } }) as unknown as PropertyValue;
const num = (n: number) => value("number", n), txt = (t: string) => value("text", t), date = (t: string) => value("date", parseDate(t));

/** Was der Export über die Spalte „Legs“ sagt: ihr Typ und je Zeile ein Wert. */
interface Legs { column: Partial<PropertySchema>; values: readonly (PropertyValue | undefined)[] }
const numbers = (...n: number[]): Legs => ({ column: { type: "number" }, values: n.map(num) });
const texts = (...t: string[]): Legs => ({ column: { type: "text" }, values: t.map(txt) });

/** Ein Import der Tabelle „Animals“. `rows` beschränkt ihn auf einige Zeilen: dann ist die Liste nicht vollständig. */
function run(store: WorkspaceStore, legs: Legs, rows?: readonly number[]) {
  const b = new ImportBuilder({ now: () => T });
  b.add(makeBlock({ id: C, type: "databasePage", parent: "w", text: "Animals", props: { databaseID: D, viewIDs: [V] }, createdAt: T }, T), true);
  const properties = [{ id: "title", name: "Name", type: "title" }, { id: "legs", name: "Legs", ...structuredClone(legs.column) }] as PropertySchema[];
  b.addDatabase({ id: D, blockID: C, title: "Animals", properties, createdAt: T, updatedAt: T, stamp } as Database);
  b.addView({ id: V, databaseID: D, blockID: C, name: "All", type: "table", sortKey: "a0", createdAt: T, updatedAt: T, stamp } as DatabaseView);
  legs.values.forEach((v, i) => {
    if (rows && !rows.includes(i + 1)) return;
    b.append("page", "d:" + D, { id: R(i + 1), text: NAMES[i]!, ...(v === undefined ? {} : { values: { legs: structuredClone(v) } }), createdAt: T });
  });
  if (!rows) {
    b.markComplete("d:" + D);
    b.markProven({ database: D, rows: legs.values.length, byID: true });
  }
  return commitImport(store, b);
}

/** Alle Records ohne das, was jedes Schreiben ändert. */
const records = (s: WorkspaceStore) => [...s.blocks.values(), ...s.databases.values(), ...s.views.values()].map((r) => {
  const { stamp: _stamp, updatedAt: _updatedAt, ...rest } = r as unknown as Record<string, unknown>;
  return rest;
});
const LEFT_OUT = /^Left out /, DROPPED = /^Dropped the number or date format /, KEPT = /^Kept the Based version of /, RESTORED = /^Restored from the Trash /;
const lines = (r: { warnings: string[] }, what: RegExp) => r.warnings.filter((w) => what.test(w));

describe.each([false, true])("erneuter Import nach eigenem Format (Spalten als Records: %s)", (propertyRecords) => {
  const first = (legs: Legs) => { const s = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t", propertyRecords }); run(s, legs); return s; };
  const column = (s: WorkspaceStore) => s.databases.get(D)!.properties.find((p) => p.id === "legs")!;
  const format = (s: WorkspaceStore, f: Partial<PropertySchema>) => updateProperty(s, D, "legs", (p) => { Object.assign(p, f); });
  /** Die Werte der Spalte, wie sie dastehen, mit Einheit; `undefined` = leer. */
  const cells = (s: WorkspaceStore, n = 3) => Array.from({ length: n }, (_, i) => { const v = s.blocks.get(R(i + 1))?.values?.legs; return v && shownText(v, column(s)); });
  const rowIDs = (s: WorkspaceStore) => [...s.children("d:" + D)];
  const forgetMarks = (s: WorkspaceStore) => s.transact("strip", (tx) => {
    const d = structuredClone(s.databases.get(D)!) as Record<string, unknown>;
    delete d.importedSchema;
    tx.put({ kind: "database", data: d as unknown as Database });
  });
  /** Derselbe Export noch zweimal: dieselben Records, und Hinweise auf eine Änderung kommen nicht wieder. */
  const staysTheSame = (s: WorkspaceStore, legs: Legs) => {
    const before = records(s);
    for (let n = 0; n < 2; n++) {
      const r = run(s, legs);
      expect(records(s)).toEqual(before);
      expect([lines(r, DROPPED), lines(r, RESTORED)]).toEqual([[], []]);
    }
  };

  it("die Quelle wird zu Text mit gemischten Werten: die Spalte nimmt alle auf, der Bericht nennt das Format", () => {
    const s = first(numbers(5, 7, 9)), ids = rowIDs(s);
    format(s, { numberFormat: "dollar" });
    const next = texts("5", "siehe a/b", "3 bis 4"), r = run(s, next);
    expect(column(s)).toEqual({ id: "legs", name: "Legs", type: "text" });
    expect(cells(s)).toEqual(["5", "siehe a/b", "3 bis 4"]);
    expect(rowIDs(s)).toEqual(ids);
    const line = "Dropped the number or date format chosen in Based for 1 column that changed type in the source: “Animals / Legs” (Number → Text).";
    expect(lines(r, DROPPED)).toEqual([line]);
    expect(r.places?.[line]).toEqual([{ kind: "column", id: "legs", databaseID: D, title: "" }]);
    expect([lines(r, LEFT_OUT), lines(r, KEPT)]).toEqual([[], []]);
    staysTheSame(s, next);
  });

  it("die Quelle wird zu Text, in dem nur Zahlen stehen: das eigene Format bleibt, bis ein Wert nicht mehr passt", () => {
    const s = first(numbers(5, 7, 9));
    format(s, { numberFormat: "dollar" });
    const next = texts("5", "8", "10"), r = run(s, next);
    expect(column(s)).toMatchObject({ type: "number", numberFormat: "dollar" });
    expect(cells(s)).toEqual(["$5", "$8", "$10"]);
    expect([lines(r, LEFT_OUT), lines(r, DROPPED), lines(r, KEPT).length]).toEqual([[], [], 1]);
    staysTheSame(s, next);
    expect(lines(run(s, texts("5", "acht", "10")), DROPPED)).toHaveLength(1);
    expect([column(s).type, cells(s)]).toEqual(["text", ["5", "acht", "10"]]);
  });

  it("die Spalte ist in der Quelle unverändert: Werte folgen ihr, das eigene Format gilt auch gegen ein neues der Quelle", () => {
    const s = first(numbers(5, 7, 9));
    format(s, { numberFormat: "dollar" });
    run(s, numbers(5, 8, 9));
    expect(cells(s)).toEqual(["$5", "$8", "$9"]);
    const euro: Legs = { column: { type: "number", numberFormat: "euro" }, values: [num(6), num(8), num(9)] };
    const r = run(s, euro);
    expect([column(s).numberFormat, cells(s)]).toEqual(["dollar", ["$6", "$8", "$9"]]);
    expect([lines(r, LEFT_OUT), lines(r, DROPPED)]).toEqual([[], []]);
    staysTheSame(s, euro);
  });

  it("ohne eigene Änderung folgt die Spalte der Quelle, ohne Hinweis", () => {
    const s = first(numbers(5, 7, 9)), next = texts("5", "siehe a/b", "9"), r = run(s, next);
    expect([column(s).type, cells(s)]).toEqual(["text", ["5", "siehe a/b", "9"]]);
    expect([lines(r, LEFT_OUT), lines(r, DROPPED), lines(r, KEPT)]).toEqual([[], [], []]);
    staysTheSame(s, next);
  });

  it("eine in Based geänderte Zeile behält ihren Wert samt Einheit, daneben stehen die Texte der Quelle", () => {
    const s = first(numbers(5, 7, 9)), ids = rowIDs(s);
    format(s, { numberFormat: "dollar" });
    setValue(s, R(1), "legs", num(8));
    const next = texts("5", "siehe a/b", "9"), r = run(s, next);
    expect([column(s).type, cells(s)]).toEqual(["text", ["$8", "siehe a/b", "9"]]);
    expect(rowIDs(s)).toEqual(ids);
    expect([lines(r, LEFT_OUT), lines(r, DROPPED).length, r.keptLocalChanges]).toEqual([[], 1, 1]);
    staysTheSame(s, next);
  });

  it("weder passt der bleibende Wert in den neuen Typ noch die Quelle in den alten: Text nimmt beide auf", () => {
    const s = first(numbers(5, 7, 9));
    format(s, { numberFormat: "dollar" });
    setValue(s, R(1), "legs", num(8));
    const next: Legs = { column: { type: "checkbox" }, values: [true, true, false].map((x) => value("checkbox", x)) };
    expect(lines(run(s, next), DROPPED)).toHaveLength(1);
    expect([column(s).type, cells(s)]).toEqual(["text", ["$8", "Yes", "No"]]);
    staysTheSame(s, next);
  });

  it("die Quelle wird zur Auswahl: ihre Optionen kommen an und werden nicht mehr", () => {
    const s = first(numbers(5, 7, 9));
    format(s, { numberFormat: "dollar" });
    const options = [{ id: "o1", name: "few", color: "blue" }, { id: "o2", name: "many", color: "red" }];
    const next: Legs = { column: { type: "select", options }, values: ["o1", "o2", "o2"].map((o) => value("select", o)) };
    expect(lines(run(s, next), DROPPED)).toHaveLength(1);
    expect([column(s).options, cells(s)]).toEqual([options, ["few", "many", "many"]]);
    staysTheSame(s, next);
  });

  it("ein Teilexport mit Text: Zeilen, die er nicht nennt, behalten ihren Wert samt Einheit", () => {
    const s = first(numbers(5, 7, 9));
    format(s, { numberFormat: "dollar" });
    for (let n = 0; n < 2; n++) {
      const r = run(s, texts("", "siehe a/b", ""), [2]);
      expect([column(s).type, cells(s)]).toEqual(["text", ["$5", "siehe a/b", "$9"]]);
      expect(lines(r, LEFT_OUT)).toEqual([]);
    }
  });

  it("dasselbe gilt für ein eigenes Datumsformat", () => {
    const dates: Legs = { column: { type: "date" }, values: ["2026-01-05", "2026-02-01"].map(date) };
    const s = first(dates);
    format(s, { dateFormat: "DD.MM.YYYY" });
    run(s, texts("2026-01-05", "2026-02-02"));
    expect([column(s), cells(s, 2)]).toMatchObject([{ type: "date", dateFormat: "DD.MM.YYYY" }, ["2026-01-05", "2026-02-02"]]);
    const next = texts("2026-01-05", "irgendwann"), r = run(s, next);
    expect([column(s).type, cells(s, 2)]).toEqual(["text", ["2026-01-05", "irgendwann"]]);
    expect(lines(r, DROPPED)).toEqual([expect.stringContaining("“Animals / Legs” (Date → Text)")]);
    staysTheSame(s, next);
  });

  it("was zu jedem Typ passt, hält den alten nicht fest und geht mit", () => {
    const s = first(numbers(5, 7, 9));
    format(s, { hideByDefault: true, description: "Per animal" });
    const next = texts("5", "siehe a/b", "9"), r = run(s, next);
    expect(column(s)).toMatchObject({ type: "text", hideByDefault: true, description: "Per animal" });
    expect([cells(s), lines(r, LEFT_OUT), lines(r, DROPPED)]).toEqual([["5", "siehe a/b", "9"], [], []]);
    staysTheSame(s, next);
  });

  it("ein in Based gewählter Typ bleibt: der Bericht nennt jeden Wert, der nicht hineinpasst, auch beim nächsten Mal", () => {
    const s = first({ column: { type: "text" }, values: [txt("12"), undefined, undefined] });
    changePropertyType(s, D, "legs", "number");
    const next = texts("12", "viele", "1,50"), line = "Left out 1 value that does not fully fit the type of the column in Based: “Hera” (Legs: “viele”).";
    for (let n = 0; n < 3; n++) {
      const r = run(s, next);
      expect([column(s).type, cells(s)]).toEqual(["number", ["12", undefined, "1.5"]]);
      expect(lines(r, LEFT_OUT)).toEqual([line]);
      expect(r.places?.[line]).toEqual([{ kind: "block", id: R(2), title: "" }]);
    }
    staysTheSame(s, next);
  });

  it("eine in Based gewählte Auswahl nimmt nur den ersten Namen: der ganze Text steht im Bericht, Optionen wachsen nicht", () => {
    const s = first({ column: { type: "text" }, values: [txt("swims"), undefined] });
    changePropertyType(s, D, "legs", "select");
    const next = texts("swims", "dives, sleeps");
    for (let n = 0; n < 3; n++) {
      expect(lines(run(s, next), LEFT_OUT)).toEqual(["Left out 1 value that does not fully fit the type of the column in Based: “Hera” (Legs: “dives, sleeps”)."]);
      expect([column(s).type, cells(s, 2), column(s).options!.map((o) => o.name)]).toEqual(["select", ["swims", "dives"], ["swims", "dives", "sleeps"]]);
    }
  });

  it("Bestand ohne Merkfelder: ohne geänderte Zeile folgt die Spalte, sonst nennt der Bericht, was nicht passt", () => {
    const next = texts("5", "siehe a/b", "9");
    const s = first(numbers(5, 7, 9));
    format(s, { numberFormat: "dollar" });
    forgetMarks(s);
    expect(lines(run(s, next), LEFT_OUT)).toEqual([]);
    expect([column(s).type, cells(s)]).toEqual(["text", ["5", "siehe a/b", "9"]]);
    const t = first(numbers(5, 7, 9));
    format(t, { numberFormat: "dollar" });
    setValue(t, R(1), "legs", num(8));
    forgetMarks(t);
    expect(lines(run(t, next), LEFT_OUT)).toEqual(["Left out 1 value that does not fully fit the type of the column in Based: “Hera” (Legs: “siehe a/b”)."]);
    expect([column(t).type, cells(t)]).toEqual(["number", ["$8", undefined, "$9"]]);
  });

  it.each([["eine Zeile", R(2), "Hera"], ["die Datenbank auf oberster Ebene", C, "Animals"]])("%s aus dem Papierkorb kommt zurück, wenn der Export sie nennt, mit eigenem Hinweis", (_name, id, title) => {
    const s = first(numbers(5, 7, 9));
    s.transact("trash", (tx) => tx.update(id, (b) => { b.trashedAt = T + 1; }));
    const line = `Restored from the Trash because this export has it: 1 page, row or database: “${title}”.`, r = run(s, numbers(5, 7, 9));
    expect(s.blocks.get(id)!.trashedAt).toBeUndefined();
    expect(lines(r, RESTORED)).toEqual([line]);
    expect(r.places?.[line]).toEqual([{ kind: "block", id, title: "" }]);
    staysTheSame(s, numbers(5, 7, 9));
  });
});

// Nur Markdown mit CSV: Wie HTML Zahlen schreibt, prüfen die Tests des HTML-Imports.
describe("Notion-Export als Markdown nach eigenem Zahlenformat", () => {
  const [, tree, load] = FORMATS[0];
  const row = (k: number, title: string, info: string): WorldRow => ({ k, title, info, page: false });
  const world = (...rows: WorldRow[]) => tree({ home: "Hello", tables: [{ n: 10, title: "Tasks", rows, inline: true, column: "Info" }] });
  const find = (s: WorkspaceStore, title: string): Block => liveRows(s).find((b) => plainText(b.text) === title)!;
  const info = (s: WorkspaceStore, title: string) => { const b = find(s, title); return { b, p: s.databases.get(b.parent.slice(2))!.properties.find((x) => x.name === "Info")! }; };
  const shown = (s: WorkspaceStore, title: string) => {
    const { b, p } = info(s, title), v = b.values?.[p.id];
    return v && shownText(v, p);
  };
  const inDollars = () => {
    const { s } = load(world(row(1, "Fern", "5"), row(2, "Oak", "7")));
    const { b, p } = info(s, "Fern");
    updateProperty(s, b.parent.slice(2), p.id, (x) => { Object.assign(x, { numberFormat: "dollar" }); });
    return s;
  };

  it("Zahl und Text gemischt: beide Werte kommen an, auch beim zweiten Mal", () => {
    const s = inDollars(), ids = liveRows(s).map((b) => b.id).sort();
    for (let n = 0; n < 2; n++) {
      load(world(row(1, "Fern", "5"), row(2, "Oak", "siehe a/b")), s);
      expect([shown(s, "Fern"), shown(s, "Oak"), inTrash(s)]).toEqual(["5", "siehe a/b", []]);
      expect(liveRows(s).map((b) => b.id).sort()).toEqual(ids);
    }
  });

  it("weiter nur Zahlen: neue Werte stehen im eigenen Format da", () => {
    const s = inDollars();
    for (let n = 0; n < 2; n++) {
      load(world(row(1, "Fern", "5"), row(2, "Oak", "8")), s);
      expect([shown(s, "Fern"), shown(s, "Oak"), inTrash(s)]).toEqual(["$5", "$8", []]);
    }
  });
});
