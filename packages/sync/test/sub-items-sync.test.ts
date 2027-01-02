// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Unterzeilen auf zwei Geräten: gleichzeitig eingeschaltet entsteht ein Spaltenpaar; gelöscht und wieder eingeschaltet bleibt es da.
// #959: Nimmt eines das Einschalten zurück, findet das nächste Einschalten die Werte; zwei gleichnamige Paare werden eines.
import { describe, expect, it } from "vitest";
import { addRow, addView, createDatabase, deleteProperty, plainText, renameProperty, renameView, setRelation, setSubItems, subItemsOf, visiblePropertyIDs, type PropertySchema, type WorkspaceStore } from "@based/core";
import { openWorkspace, SyncClient } from "../src/index.js";
import { openNodeDatabase } from "../src/drivers/node.js";
import { FakeServer } from "./fake-server.js";

/** Zufallsabläufe je Format. Für eine längere Suche höher stellen. */
const SEEDS = 40;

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
    const settle = async (devices = [a, b]) => { for (let i = 0; i < 5; i++) for (const d of devices) { clock += 60_000; await d.sync.syncOnce(); } };
    await settle();
    const db = (s: WorkspaceStore) => s.databases.get(databaseID)!;
    const view = (s: WorkspaceStore) => [...s.views.values()].find((v) => v.databaseID === databaseID)!;
    const relations = (s: WorkspaceStore) => db(s).properties.filter((p) => p.type === "relation");
    const ids = (s: WorkspaceStore, row: string, p: PropertySchema) => (s.blocks.get(row)?.values?.[p.id] as { relation?: { _0: string[] } } | undefined)?.relation?._0 ?? [];
    const on = (d: typeof a) => { setSubItems(d.store, view(d.store).id, true); return subItemsOf(db(d.store), view(d.store))!; };
    /** A hat ein Paar angelegt und gelöscht, B nie davon gehört. Jetzt schalten beide ein: A nimmt die nächste Kennung, B die erste. */
    const unaware = async () => {
      const old = on(a);
      await settle([a]);
      for (const p of [old.parent, old.children]) deleteProperty(a.store, databaseID, p.id);
      return [on(a), on(b)] as const;
    };
    return { a, b, device, server, databaseID, rows, settle, db, view, relations, ids, on, unaware };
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

  it("#959: einer nimmt das Einschalten zurück, der andere schaltet wieder ein: seine Verknüpfungen sind noch da", async () => {
    const m = await pair(), [lisbon, flights, hotel] = m.rows;
    setRelation(m.a.store, flights, m.on(m.a).parent.id, [lisbon]);
    m.on(m.b);
    await m.settle();
    m.b.store.undo();
    await m.settle();
    expect([m.relations(m.a.store), m.relations(m.b.store)]).toEqual([[], []]);
    const again = m.on(m.a);
    setRelation(m.a.store, hotel, again.parent.id, [lisbon]);
    await m.settle();
    for (const { store } of [m.a, m.b]) {
      expect(m.relations(store).map((p) => p.name)).toEqual(["Parent item", "Sub-items"]);
      const now = subItemsOf(m.db(store), m.view(store))!;
      expect([m.ids(store, flights, now.parent), m.ids(store, hotel, now.parent)]).toEqual([[lisbon], [lisbon]]);
      expect(m.ids(store, lisbon, now.children)).toEqual([flights, hotel]);
    }
  });

  it("#959: nur eines kannte das gelöschte Paar, beide schalten ein: ein Paar mit den Werten beider", async () => {
    const m = await pair(), [lisbon, flights, hotel] = m.rows;
    const [ofA, ofB] = await m.unaware();
    setRelation(m.a.store, flights, ofA.parent.id, [lisbon]);
    setRelation(m.b.store, hotel, ofB.parent.id, [lisbon]);
    await m.settle();
    for (const { store } of [m.a, m.b]) {
      expect(m.relations(store).map((p) => p.name)).toEqual(["Parent item", "Sub-items"]);
      const now = subItemsOf(m.db(store), m.view(store))!;
      expect([m.ids(store, flights, now.parent), m.ids(store, hotel, now.parent)]).toEqual([[lisbon], [lisbon]]);
      expect(m.ids(store, lisbon, now.children).sort()).toEqual([flights, hotel].sort());
      // Nichts bleibt unter der alten Kennung liegen
      expect(Object.keys(store.blocks.get(hotel)!.values!).filter((id) => id !== "title")).toEqual([now.parent.id]);
    }
  });

  it("#959: im früheren Paar verknüpft, während ein anderes Gerät beide zusammenlegt: die Verknüpfung zieht nach", async () => {
    const m = await pair(), [lisbon, flights, hotel] = m.rows;
    const [, ofB] = await m.unaware();
    setRelation(m.b.store, hotel, ofB.parent.id, [lisbon]);
    await m.b.sync.syncOnce();
    await m.a.sync.syncOnce();
    await m.a.sync.syncOnce();
    // B weiß vom Zusammenlegen nichts: eine neue Verknüpfung, und die alte zeigt jetzt woandershin
    setRelation(m.b.store, flights, ofB.parent.id, [lisbon]);
    setRelation(m.b.store, hotel, ofB.parent.id, [flights]);
    await m.settle();
    for (const { store } of [m.a, m.b]) {
      expect(m.relations(store)).toHaveLength(2);
      const now = subItemsOf(m.db(store), m.view(store))!;
      expect([m.ids(store, flights, now.parent), m.ids(store, hotel, now.parent)]).toEqual([[lisbon], [flights]]);
      expect([m.ids(store, lisbon, now.children), m.ids(store, flights, now.children)]).toEqual([[flights], [hotel]]);
    }
  });

  // Zwei Paare entstehen nur mit Spalten als eigenen Records: Im alten Format gibt es für sie keine Löschmarke
  it.runIf(propertyRecords)("#959: beide Paare geben einer Zeile eine andere Oberzeile: keine der beiden geht verloren", async () => {
    const m = await pair(), [lisbon, flights, hotel] = m.rows;
    const [ofA, ofB] = await m.unaware();
    setRelation(m.a.store, hotel, ofA.parent.id, [lisbon]);
    setRelation(m.b.store, hotel, ofB.parent.id, [flights]);
    setRelation(m.b.store, flights, ofB.parent.id, [lisbon]);
    await m.settle();
    for (const { store } of [m.a, m.b]) {
      expect(m.relations(store)).toHaveLength(4);
      expect(subItemsOf(m.db(store), m.view(store))!.parent.id).toBe(ofA.parent.id);
      expect([m.ids(store, hotel, ofA.parent), m.ids(store, hotel, ofB.parent)]).toEqual([[lisbon], [flights]]);
      expect([m.ids(store, flights, ofA.parent), m.ids(store, flights, ofB.parent)]).toEqual([[lisbon], []]);
    }
    setRelation(m.b.store, hotel, ofB.parent.id, []);
    await m.settle();
    for (const { store } of [m.a, m.b]) {
      expect(m.relations(store).map((p) => p.id)).toEqual([ofA.parent.id, ofA.children.id]);
      expect(m.ids(store, lisbon, ofA.children).sort()).toEqual([flights, hotel].sort());
    }
  });

  it.runIf(propertyRecords)("#959: ein umbenanntes Paar ist kein doppeltes", async () => {
    const m = await pair(), [lisbon, flights, hotel] = m.rows;
    const [ofA, ofB] = await m.unaware();
    renameProperty(m.b.store, m.databaseID, ofB.parent.id, "Waits for");
    setRelation(m.a.store, flights, ofA.parent.id, [lisbon]);
    setRelation(m.b.store, hotel, ofB.parent.id, [lisbon]);
    await m.settle();
    for (const { store } of [m.a, m.b]) {
      expect(m.relations(store).map((p) => p.name).sort()).toEqual(["Parent item", "Sub-items", "Sub-items", "Waits for"]);
      expect([m.ids(store, hotel, ofB.parent), m.ids(store, hotel, ofA.parent)]).toEqual([[lisbon], []]);
    }
  });

  it.runIf(propertyRecords)("#959: nach dem Zusammenlegen nimmt Undo niemandem das Paar, und Redo bringt kein zweites", async () => {
    const m = await pair(), [lisbon, flights] = m.rows;
    const [ofA] = await m.unaware();
    setRelation(m.a.store, flights, ofA.parent.id, [lisbon]);
    await m.settle();
    for (const step of ["undo", "redo"] as const) {
      m.b.store[step]();
      await m.settle();
      for (const { store } of [m.a, m.b]) {
        expect(m.relations(store).map((p) => p.id)).toEqual([ofA.parent.id, ofA.children.id]);
        expect(m.ids(store, flights, ofA.parent)).toEqual([lisbon]);
      }
    }
  });

  it("#959: zufällige Abläufe auf drei Geräten enden überall gleich und ohne Hin und Her; zwei gleichnamige Paare bleiben nur bei zwei Oberzeilen", async () => {
    for (let seed = 1; seed <= SEEDS; seed++) {
      let n = seed * 7919;
      const pick = (max: number) => { n = (Math.imul(n, 1_103_515_245) + 12_345) >>> 0; return (n >>> 16) % max; };
      // A hat die Datenbank angelegt und gleicht nur ab: Sein Undo nähme sonst die Zeilen mit
      const m = await pair(), devices = [m.b, m.device("CCCCCCCC"), m.device("DDDDDDDD")], all = [m.a, ...devices];
      await m.settle(all);
      for (let step = 0; step < 24; step++) {
        const d = devices[pick(3)]!, now = subItemsOf(m.db(d.store), m.view(d.store)), what = pick(8);
        if (what === 0) setSubItems(d.store, m.view(d.store).id, pick(4) > 0);
        else if (what === 1) d.store.undo();
        else if (what === 2) d.store.redo();
        else if (what === 3 && now) for (const p of [now.parent, now.children]) deleteProperty(d.store, m.databaseID, p.id);
        else if (what < 6) setRelation(d.store, m.rows[pick(3)]!, (now ?? m.on(d)).parent.id, pick(4) ? [m.rows[pick(3)]!] : []);
        else await d.sync.syncOnce();
      }
      for (let i = 0; i < 2; i++) await m.settle(all);
      const seq = m.server.persistence.maxSeq(), state = (s: WorkspaceStore) => [m.db(s).properties, m.view(s).subItemsPropertyID, m.rows.map((id) => s.blocks.get(id)!.values)];
      await m.settle(all);
      expect([seed, m.server.persistence.maxSeq()]).toEqual([seed, seq]);
      for (const d of devices) expect([seed, state(d.store)]).toEqual([seed, state(m.a.store)]);
      const named = (name: string) => m.relations(m.a.store).filter((p) => p.name === name);
      const parents = named("Parent item").filter((p) => named("Sub-items").some((q) => q.id === p.relation?.syncedPropertyID && q.relation?.syncedPropertyID === p.id));
      if (parents.length > 1) expect([seed, m.rows.some((id) => parents.filter((p) => m.ids(m.a.store, id, p).length > 0).length > 1)]).toEqual([seed, true]);
    }
  });
});
