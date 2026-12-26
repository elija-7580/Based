// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Große Datenbanken ohne Uhr (25.12.2026): Eine geänderte Zelle ordnet nur ihre Zeile neu ein, und die Reihenfolge ist
// dabei immer genau die einer vollen Sortierung (gleiche Werte, leere Zellen, neue, gelöschte und verschobene Zeilen).
import { describe, expect, it, vi } from "vitest";
import {
  layoutLanes, MemoryPersistence, pv, QueryEngine, WorkspaceStore, type Block, type DatabaseView, type PropertyValue, type RowSpan, type WireRecord,
} from "../src/index.js";

const stamp = { millis: 1, counter: 0, node: "x" };
/** Kleiner Zufallsgenerator mit festem Start, damit jeder Lauf gleich ist. */
function random(seed: number) {
  let s = seed;
  return (n: number) => { s = (s * 1103515245 + 12345) % 2147483648; return Math.floor((s / 2147483648) * n); };
}
const row = (id: string, sk: string, values: Record<string, PropertyValue>, text = id): Block =>
  ({ id, type: "page", parent: "d:db", sk, text, createdAt: 0, updatedAt: 0, stamp, values }) as unknown as Block;

const TAGS = ["a", "b", "c"];
function setup(count: number) {
  const pick = random(7);
  const values = (): Record<string, PropertyValue> => ({
    ...(pick(6) ? { n: pv("number", pick(9)) } : {}),
    ...(pick(6) ? { d: pv("date", { start: pick(12) * 86400, includeTime: false }) } : {}),
    ...(pick(4) ? { t: pv("multiSelect", TAGS.filter(() => pick(2) === 1)) } : {}),
    c: pv("checkbox", pick(2) === 1),
  });
  const title = () => ["Zeile 2", "Zeile 10", "ähnlich", "Apfel", ""][pick(5)]!;
  const records: WireRecord[] = [
    { kind: "block", data: { id: "blk", type: "databasePage", parent: "w", sk: "a0", props: { databaseID: "db" }, createdAt: 0, updatedAt: 0, stamp } },
    { kind: "database", data: { id: "db", blockID: "blk", title: "T", createdAt: 0, updatedAt: 0, stamp, properties: [
      { id: "title", name: "Name", type: "title" }, { id: "n", name: "N", type: "number" }, { id: "d", name: "D", type: "date" }, { id: "c", name: "C", type: "checkbox" },
      { id: "t", name: "T", type: "multiSelect", options: TAGS.map((id) => ({ id, name: id, color: "gray" })) },
    ] } },
    ...Array.from({ length: count }, (_, i) => ({ kind: "block", data: row("r" + i, "a" + String(i).padStart(4, "0"), values(), title()) }) as WireRecord),
  ] as WireRecord[];
  const store = new WorkspaceStore({ persistence: new MemoryPersistence(records), node: "n" });
  return { store, pick, values, title };
}
const view = (sorts: { propertyID: string; ascending: boolean }[], extra: object = {}) =>
  ({ id: "v", databaseID: "db", blockID: "blk", name: "V", type: "table", sortKey: "a0", createdAt: 0, updatedAt: 0, stamp, sorts, ...extra }) as unknown as DatabaseView;
const ids = (e: QueryEngine, v: DatabaseView) => e.run(v).rows.map((r) => r.id);

describe("Sortierung baut auf der letzten auf", () => {
  const cases = [
    [{ propertyID: "n", ascending: true }],
    [{ propertyID: "title", ascending: false }],
    [{ propertyID: "d", ascending: false }, { propertyID: "title", ascending: true }],
    [{ propertyID: "t", ascending: true }, { propertyID: "c", ascending: false }],
  ];
  it.each(cases.map((sorts) => [sorts.map((s) => s.propertyID + (s.ascending ? "↑" : "↓")).join(" "), sorts] as const))("%s: nach jeder Änderung wie voll sortiert", (_, sorts) => {
    const { store, pick, values, title } = setup(300);
    const engine = new QueryEngine(store, { now: 0 }), v = view(sorts);
    const full = vi.spyOn(engine, "sorted");
    const same = () => { engine.reset(0); expect(ids(engine, v)).toEqual(ids(new QueryEngine(store, { now: 0 }), v)); };
    same();
    expect(full).toHaveBeenCalledTimes(1);
    const live = Array.from({ length: 300 }, (_x, i) => "r" + i);
    for (let i = 0; i < 80; i++) {
      const at = pick(live.length), id = live[at]!;
      store.transact("t", (tx) => {
        const kind = pick(5);
        if (kind === 0) { const fresh = "neu" + i; tx.put({ kind: "block", data: row(fresh, "a" + String(pick(300)).padStart(4, "0") + "V", values(), title()) }); live.push(fresh); }
        else if (kind === 1) { tx.update(id, (b) => { b.trashedAt = 1; }); live.splice(at, 1); }
        else if (kind === 2) tx.update(id, (b) => { b.text = title(); });
        else tx.update(id, (b) => { b.values = values(); });
      });
      same();
    }
    // 80 Änderungen, keine weitere volle Sortierung.
    expect(full).toHaveBeenCalledTimes(1);
  });

  it("andere Regel, viele Änderungen und umbenannte Felder sortieren ganz neu", () => {
    const { store, values } = setup(300);
    const engine = new QueryEngine(store, { now: 0 }), v = view(cases[0]!);
    const full = vi.spyOn(engine, "sorted");
    const same = (w: DatabaseView) => { engine.reset(0); expect(ids(engine, w)).toEqual(ids(new QueryEngine(store, { now: 0 }), w)); };
    same(v);
    same(view([{ propertyID: "n", ascending: false }]));
    expect(full).toHaveBeenCalledTimes(2);
    store.transact("t", (tx) => { for (let i = 0; i < 300; i++) tx.update("r" + i, (b) => { b.values = values(); }); });
    same(v);
    expect(full).toHaveBeenCalledTimes(3);
  });
});

it("viele geänderte Zeilen mit gleichen Werten suchen ihre Stelle nicht je Vergleich in der ganzen Liste", () => {
  const { store } = setup(2000);
  const engine = new QueryEngine(store, { now: 0 });
  const v = view([{ propertyID: "c", ascending: true }]);
  engine.run(v);
  store.transact("t", (tx) => { for (let i = 900; i < 940; i++) tx.update("r" + i, (b) => { b.values = { ...b.values, c: pv("checkbox", true) }; }); });
  engine.reset(0);
  const search = vi.spyOn(Array.prototype, "indexOf");
  const got = ids(engine, v);
  const long = search.mock.contexts.filter((list) => (list as unknown[]).length >= 2000).length;
  search.mockRestore();
  expect(long).toBe(0);
  expect(got).toEqual(ids(new QueryEngine(store, { now: 0 }), v));
});

describe("Datumsfilter und Datumsgruppen", () => {
  it("rechnen die Grenzen einmal je Abfrage, nicht je Zeile", () => {
    const { store } = setup(300);
    const engine = new QueryEngine(store, { now: 0 });
    const bounds = vi.spyOn(engine as unknown as { dateBounds(v: unknown): unknown }, "dateBounds");
    const filter = { combinator: "and", items: [{ condition: { _0: { id: "c", propertyID: "d", op: "onOrAfter", value: { date: { _0: 5 * 86400 } } } } }] };
    const rows = engine.run(view([], { filter })).rows;
    expect(rows.length).toBeGreaterThan(50);
    expect(rows.length).toBeLessThan(250);
    expect(bounds.mock.calls.length).toBeLessThanOrEqual(1);
  });
});

it("layoutLanes: viele Balken bekommen dieselben Spuren wie bei der einfachen Suche", () => {
  const pick = random(3);
  const spans = Array.from({ length: 1500 }, (_, i) => {
    const start = pick(60) - 5;
    return { row: { id: "s" + i } as Block, start, end: start + (pick(4) ? 0 : pick(12)) } as RowSpan;
  });
  const { placements } = layoutLanes(spans, 0, 42);
  const taken: boolean[][] = [];
  for (const p of placements) {
    let lane = 0;
    while (Array.from({ length: p.to - p.from + 1 }, (_, k) => taken[lane]?.[p.from + k]).some(Boolean)) lane++;
    for (let d = p.from; d <= p.to; d++) (taken[lane] ??= [])[d] = true;
    expect(p.lane).toBe(lane);
  }
  expect(placements.length).toBeGreaterThan(1000);
});
