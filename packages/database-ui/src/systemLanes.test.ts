// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bahnen und Tabelle für die iPhone-App: dieselbe Aufteilung wie im Browser, nur so viel, wie auf den Schirm passt.
import { describe, expect, it } from "vitest";
import { MemoryPersistence, pv, QueryEngine, WorkspaceStore, type Block, type Database, type DatabaseView, type PropertySchema, type PropertyValue, type WireRecord } from "@based/core";
import { CELL, describeLanes, shutLanes, toggleLane } from "./layouts/SystemLanes.js";
import { tableCell, tableColumns } from "./layouts/SystemTable.js";
import { boardLanes, cellID, cellOf, laneProperty, withLane } from "./logic/lanes.js";

const stamp = { millis: 1, counter: 0, node: "x" }, base = { createdAt: 0, updatedAt: 0, stamp };
const options = (n: number, name: string) => Array.from({ length: n }, (_, i) => ({ id: name[0]!.toLowerCase() + i, name: `${name} ${i}`, color: "gray" }));
const properties: PropertySchema[] = [
  { id: "title", name: "Name", type: "title" },
  { id: "st", name: "Stage", type: "status", options: options(6, "Stage") },
  { id: "tm", name: "Team", type: "select", options: options(20, "Team") },
  { id: "tg", name: "Tags", type: "multiSelect", options: [{ id: "x", name: "Home", color: "blue" }, { id: "y", name: "Work", color: "red" }] },
  { id: "eu", name: "Price", type: "number", numberFormat: "euro" },
  { id: "ok", name: "Paid", type: "checkbox" },
];
const db: Database = { id: "db", blockID: "blk", title: "T", properties, ...base };
const view: DatabaseView = { id: "v", databaseID: "db", name: "Board", type: "board", groupBy: { propertyID: "st" }, swimlanePropertyID: "tm", ...base } as DatabaseView;
type Values = Record<string, PropertyValue>;
const row = (i: number, values: Values): Block => ({ id: "r" + i, type: "page", parent: "d:db", sk: "a" + String(i).padStart(5, "0"), text: "Row " + i, values: values as never, createdAt: 0, updatedAt: 0 });

function open(rows: Values[]) {
  const records: WireRecord[] = [{ kind: "database", data: db }, ...rows.map((v, i): WireRecord => ({ kind: "block", data: row(i, v) }))];
  const store = new WorkspaceStore({ persistence: new MemoryPersistence(records), node: "n" }), engine = new QueryEngine(store);
  const lanes = (v = view) => boardLanes(engine, v, undefined, laneProperty(db, v)!, engine.run(v, "").groups ?? []);
  return { store, engine, lanes };
}
const plain = { closed: new Set<string>(), limit: 150, cells: new Map<string, number>(), laneState: () => undefined, state: () => undefined, row: (r: Block) => ({ id: r.id, title: r.id, commands: [] }) };

describe("Bahnen eines Boards in der iPhone-App", () => {
  it("teilt jede Spalte auf die Bahnen auf, leere Bahnen fallen weg, „No …“ bleibt", () => {
    const { lanes } = open([{ st: pv("status", "s0"), tm: pv("select", "t1") }, { st: pv("status", "s2"), tm: pv("select", "t1") }, { st: pv("status", "s0") }]);
    const told = describeLanes(lanes(), plain).lanes;
    expect(told.map((l) => [l.title, l.count])).toEqual(expect.arrayContaining([["Team 1", 2], ["No Team", 1]]));
    expect(told).toHaveLength(2);
    const team = told.find((l) => l.title === "Team 1")!;
    expect(team.groups.map((g) => g.rows.map((r) => r.id))).toEqual([["r0"], [], ["r1"], [], [], []]);
    expect(cellOf(team.groups[2]!.id)).toEqual({ lane: "t1", group: "s2" });
  });

  it("hat keine Bahnen, wenn das Board schon nach dieser Property gruppiert ist", () => {
    expect(laneProperty(db, { ...view, swimlanePropertyID: "st" })).toBeUndefined();
    expect(laneProperty(db, { ...view, swimlanePropertyID: "gone" })).toBeUndefined();
  });

  it("setzt die Bahn einer neuen Karte, in „No …“ keine", () => {
    const team = properties[2]!;
    expect(withLane({ st: pv("status", "s1") }, team, "t3")).toEqual({ st: pv("status", "s1"), tm: pv("select", "t3") });
    expect(withLane({ st: pv("status", "s1"), tm: pv("select", "t3") }, team, "")).toEqual({ st: pv("status", "s1") });
    expect(cellOf("s1")).toBeUndefined();
  });

  it("merkt sich zugeklappte Bahnen je Ansicht", () => {
    expect([...toggleLane({ id: "one" }, "t1")]).toEqual(["t1"]);
    expect(shutLanes({ id: "two" }).size).toBe(0);
    expect(shutLanes({ id: "one" }).has("t1")).toBe(true);
    expect(toggleLane({ id: "one" }, "t1").size).toBe(0);
  });

  it("20 Bahnen × 6 Spalten × 1.000 Zeilen: höchstens fünf Karten je Zelle, und nach 150 ist fürs Erste Schluss", () => {
    const { lanes } = open(Array.from({ length: 1000 }, (_, i) => ({ st: pv("status", "s" + (i % 6)), tm: pv("select", "t" + (Math.floor(i / 6) % 20)) })));
    const all = lanes();
    expect(all).toHaveLength(20);
    const cards = (l: ReturnType<typeof describeLanes>) => l.lanes.flatMap((x) => x.groups).flatMap((g) => g.rows).length;
    const first = describeLanes(all, plain);
    expect(first.more).toBe(true);
    expect(first.lanes.flatMap((l) => l.groups).every((g) => g.rows.length <= CELL)).toBe(true);
    // Die letzte Bahn steht ganz da, deshalb darf es um eine Bahn mehr sein.
    expect(cards(first)).toBeLessThanOrEqual(150 + 6 * CELL);
    expect(first.lanes.reduce((n, l) => n + l.count, 0)).toBeGreaterThan(cards(first));
    // Zugeklappt kostet eine Bahn nichts: Alle Köpfe stehen da.
    const shut = describeLanes(all, { ...plain, closed: new Set(all.map((l) => l.group.id)) });
    expect([shut.more, shut.lanes.length, cards(shut)]).toEqual([false, 20, 0]);
    const cell = cellID("t0", "s0"), grown = describeLanes(all, { ...plain, cells: new Map([[cell, 25]]) });
    expect(grown.lanes[0]!.groups[0]!.rows.length).toBeGreaterThan(CELL);
    expect(grown.lanes[0]!.groups[1]!.rows).toHaveLength(CELL);
  });
});

describe("„Show as table“ in der iPhone-App", () => {
  it("nennt den Namen zuerst, Zahlen rechts, eigene Breiten in Grenzen und die Berechnung darunter", () => {
    const { engine, store } = open([{ eu: pv("number", 480) }, { eu: pv("number", 20) }]);
    const table = { ...view, type: "table", properties: [{ id: "tm", visible: true, width: 900 }], calculations: { eu: "sum" } } as DatabaseView;
    const columns = tableColumns(engine, db, table, properties.slice(2), [...store.blocks.values()]);
    expect(columns.map((c) => c.id)).toEqual(["title", "tm", "tg", "eu", "ok"]);
    expect(columns.find((c) => c.id === "tm")!.width).toBe(280);
    expect(columns.find((c) => c.id === "eu")).toMatchObject({ end: true, foot: { label: "Sum", text: expect.stringContaining("500") as string } });
    expect(columns.find((c) => c.id === "tg")).not.toHaveProperty("foot");
  });

  it("beschreibt Zellen: Text, Marken, Stand und Kästchen, das nur entsperrt umschaltet", () => {
    const { engine, store } = open([{ st: pv("status", "s0"), tg: pv("multiSelect", ["x", "y"]), eu: pv("number", 480), ok: pv("checkbox", true) }, {}]);
    const cell = (at: number, id: string, locked = false) => tableCell(engine, db, store.blocks.get("r" + at)!, properties.find((p) => p.id === id)!, locked);
    expect(cell(0, "tg").pills).toEqual([{ label: "Home", color: "blue" }, { label: "Work", color: "red" }]);
    expect(cell(0, "st")).toMatchObject({ text: "Stage 0", state: expect.any(String) as string });
    expect(cell(0, "eu").text).toContain("480");
    expect(cell(0, "ok")).toEqual({ on: true, check: true });
    expect(cell(1, "ok", true)).toEqual({ on: false });
    expect(cell(1, "eu")).toEqual({});
  });
});
