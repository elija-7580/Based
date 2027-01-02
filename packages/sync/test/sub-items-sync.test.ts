// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Unterzeilen auf zwei Geräten: gleichzeitig eingeschaltet entsteht ein Spaltenpaar; gelöscht und wieder eingeschaltet bleibt es da.
import { describe, expect, it } from "vitest";
import { addRow, addView, createDatabase, deleteProperty, plainText, renameView, setRelation, setSubItems, subItemsOf, visiblePropertyIDs, type PropertySchema, type WorkspaceStore } from "@based/core";
import { openWorkspace, SyncClient } from "../src/index.js";
import { openNodeDatabase } from "../src/drivers/node.js";
import { FakeServer } from "./fake-server.js";

for (const propertyRecords of [true, false]) describe(`Unterzeilen abgleichen (Spalten ${propertyRecords ? "als Records" : "im Datenbank-Record"})`, () => {
  async function pair() {
    let clock = 1_800_000_000_000;
    const server = new FakeServer({ propertyRecords });
    server.store.clock.wallClock = () => (clock += 1);
    const device = (node: string) => {
      const { store, persistence } = openWorkspace(openNodeDatabase(), { node, propertyRecords });
      store.clock.wallClock = () => (clock += 1);
      return { store, sync: new SyncClient(store, persistence, { baseURL: "https://based.test/", token: server.token, fetch: server.fetch, pageSize: 500 }) };
    };
    const a = device("AAAAAAAA"), b = device("BBBBBBBB");
    const { databaseID } = createDatabase(a.store, { parent: "w", title: "Trips", sampleRows: 0 });
    const rows = ["Lisbon", "Flights", "Hotel"].map((title) => addRow(a.store, databaseID, { title })!) as [string, string, string];
    const settle = async () => { for (let i = 0; i < 5; i++) for (const d of [a, b]) { clock += 60_000; await d.sync.syncOnce(); } };
    await settle();
    const db = (s: WorkspaceStore) => s.databases.get(databaseID)!;
    const view = (s: WorkspaceStore) => [...s.views.values()].find((v) => v.databaseID === databaseID)!;
    const relations = (s: WorkspaceStore) => db(s).properties.filter((p) => p.type === "relation");
    const ids = (s: WorkspaceStore, row: string, p: PropertySchema) => (s.blocks.get(row)?.values?.[p.id] as { relation?: { _0: string[] } } | undefined)?.relation?._0 ?? [];
    return { a, b, databaseID, rows, settle, db, view, relations, ids };
  }

  it("gleichzeitig eingeschaltet: ein Paar, die Werte beider Geräte stehen darin", async () => {
    const m = await pair();
    for (const [d, row] of [[m.a, m.rows[1]], [m.b, m.rows[2]]] as const) {
      setSubItems(d.store, m.view(d.store).id, true);
      setRelation(d.store, row, subItemsOf(m.db(d.store), m.view(d.store))!.parent.id, [m.rows[0]]);
    }
    await m.settle();
    for (const { store } of [m.a, m.b]) {
      expect(m.relations(store).map((p) => p.name)).toEqual(["Parent item", "Sub-items"]);
      const now = subItemsOf(m.db(store), m.view(store))!;
      expect([m.ids(store, m.rows[1], now.parent), m.ids(store, m.rows[2], now.parent)]).toEqual([[m.rows[0]], [m.rows[0]]]);
      expect(m.ids(store, m.rows[0], now.children).map((id) => plainText(store.blocks.get(id)!.text)).sort()).toEqual(["Flights", "Hotel"]);
    }
  });

  it("gleichzeitig in zwei Ansichten eingeschaltet, eine dritte umbenannt: beide Schalter und der Name bleiben", async () => {
    const m = await pair(), { blockID } = m.view(m.a.store), first = m.view(m.a.store).id;
    const [second, third] = [addView(m.a.store, blockID, "table")!, addView(m.a.store, blockID, "table")!];
    await m.settle();
    renameView(m.a.store, third, "Packing list");
    setSubItems(m.a.store, first, true);
    setSubItems(m.b.store, second, true);
    await m.settle();
    for (const { store } of [m.a, m.b]) {
      const on = (id: string) => subItemsOf(m.db(store), store.views.get(id)!) !== undefined;
      expect([on(first), on(second), on(third)]).toEqual([true, true, false]);
      expect(store.views.get(third)!.name).toBe("Packing list");
      const pairIDs = m.relations(store).map((p) => p.id);
      for (const id of [first, second, third]) expect(visiblePropertyIDs(store.views.get(id)!, m.db(store)).filter((p) => pairIDs.includes(p))).toEqual([]);
    }
  });

  it("gelöscht oder zurückgenommen, dann wieder eingeschaltet: das neue Paar bleibt auf beiden Geräten", async () => {
    for (const end of ["delete", "undo"] as const) {
      const m = await pair();
      const on = (d: typeof m.a) => { setSubItems(d.store, m.view(d.store).id, true); return subItemsOf(m.db(d.store), m.view(d.store))!; };
      const old = on(m.a);
      await m.settle();
      if (end === "undo") m.a.store.undo();
      else for (const p of [old.parent, old.children]) deleteProperty(m.a.store, m.databaseID, p.id);
      expect(m.relations(m.a.store)).toEqual([]);
      await m.settle();
      const fresh = on(m.b);
      setRelation(m.b.store, m.rows[1], fresh.parent.id, [m.rows[0]]);
      await m.settle();
      for (const { store } of [m.a, m.b]) {
        expect(m.relations(store)).toHaveLength(2);
        const now = subItemsOf(m.db(store), m.view(store))!;
        expect(now.parent.id).toBe(fresh.parent.id);
        expect(m.ids(store, m.rows[1], now.parent)).toEqual([m.rows[0]]);
      }
    }
  });

  it("ein Paar mit zufälligen Kennungen gilt weiter, auch umbenannt, solange eine Ansicht es zeigt", async () => {
    const m = await pair(), parent = crypto.randomUUID(), children = crypto.randomUUID(), s = m.a.store;
    s.transact("Old pair", (tx) => {
      tx.put({ kind: "database", data: { ...structuredClone(m.db(s)), properties: [...structuredClone(m.db(s).properties),
        { id: parent, name: "Above", type: "relation", relation: { databaseID: m.databaseID, syncedPropertyID: children, limitOne: true } },
        { id: children, name: "Below", type: "relation", relation: { databaseID: m.databaseID, syncedPropertyID: parent } }] } });
      tx.put({ kind: "view", data: { ...structuredClone(m.view(s)), subItemsPropertyID: children } });
    });
    await m.settle();
    setSubItems(m.b.store, m.view(m.b.store).id, true);
    await m.settle();
    expect(subItemsOf(m.db(s), m.view(s))!.children.id).toBe(children);
    expect(m.relations(s)).toHaveLength(2);
  });
});
