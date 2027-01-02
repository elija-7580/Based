// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zwei gleichnamige Unterzeilen-Paare einer Datenbank werden eines (#959). Wie sie entstehen: packages/sync/test/sub-items-sync.test.ts.
import { describe, expect, it } from "vitest";
import {
  addProperty, addRow, addView, createDatabase, deleteProperty, MemoryPersistence, pv, renameProperty, setRelation, setSubItems, subItemsOf, WorkspaceStore, type PropertySchema,
} from "../src/index.js";
import { uniteSubItems } from "../src/store/sub-items-unite.js";

/** Das Paar eines anderen Geräts (`theirs`) kommt dazu, nachdem hier eines gelöscht und ein neues (`ours`) angelegt wurde. */
function make(theirsArrives = true) {
  let t = 1000;
  const s = new WorkspaceStore({ persistence: new MemoryPersistence([]), node: "n", now: () => (t += 60), propertyRecords: true });
  const { databaseID, blockID } = createDatabase(s, { parent: "w", title: "Trips", sampleRows: 0 });
  const rows = ["Lisbon", "Flights", "Hotel"].map((title) => addRow(s, databaseID, { title })!) as [string, string, string];
  const db = () => s.databases.get(databaseID)!, view = () => [...s.views.values()].find((v) => v.databaseID === databaseID)!;
  const ids = (row: string, p: PropertySchema) => (s.blocks.get(row)?.values?.[p.id] as { relation?: { _0: string[] } } | undefined)?.relation?._0 ?? [];
  const on = () => { setSubItems(s, view().id, true); return subItemsOf(db(), view())!; };
  const theirs = structuredClone(on());
  for (const p of [theirs.parent, theirs.children]) deleteProperty(s, databaseID, p.id);
  const ours = structuredClone(on());
  const arrive = () => s.transact("Arrives", (tx) => tx.put({ kind: "database", data: { ...structuredClone(db()), properties: [...structuredClone(db().properties), theirs.parent, theirs.children] } }));
  if (theirsArrives) arrive();
  const put = (row: string, p: PropertySchema, to: string[]) => s.transact("Arrives", (tx) => tx.update(row, (b) => { b.values = { ...b.values, [p.id]: pv("relation", to) }; }));
  const names = () => db().properties.filter((p) => p.type === "relation").map((p) => p.name);
  return { s, databaseID, blockID, rows, db, view, ids, theirs, ours, arrive, put, names };
}

describe("Unterzeilen-Paare zusammenlegen", () => {
  it("Werte, Ansichten und Rollups ziehen zum neueren Paar um; ein zweiter Lauf ändert nichts", () => {
    const m = make(), [lisbon, flights, hotel] = m.rows, { theirs, ours } = m;
    setRelation(m.s, flights, ours.parent.id, [lisbon]);
    setRelation(m.s, hotel, theirs.parent.id, [lisbon]);
    const other = addView(m.s, m.blockID, "table")!, count = addProperty(m.s, m.databaseID, "Count", "rollup")!;
    m.s.transact("Arrives", (tx) => {
      const condition = { condition: { _0: { propertyID: theirs.parent.id, op: "isEmpty" } } };
      tx.put({ kind: "view", data: {
        ...structuredClone(m.s.views.get(other)!), subItemsPropertyID: theirs.children.id, sorts: [{ propertyID: theirs.parent.id, ascending: true }], calculations: { [theirs.children.id]: "countAll" },
        properties: [{ id: theirs.parent.id, visible: true }, { id: ours.parent.id, visible: false }], filter: condition,
      } as never });
      tx.put({ kind: "database", data: { ...structuredClone(m.db()), properties: m.db().properties.map((p) => (p.id === count ? { ...p, rollup: { relationPropertyID: theirs.children.id, targetPropertyID: "title", function: "countAll" } } : p)) } as never });
    });
    expect(uniteSubItems(m.s)).toEqual([m.databaseID]);
    expect(m.names()).toEqual(["Parent item", "Sub-items"]);
    expect([m.ids(flights, ours.parent), m.ids(hotel, ours.parent), m.ids(lisbon, ours.children)]).toEqual([[lisbon], [lisbon], [flights, hotel]]);
    const text = JSON.stringify(m.s.allRecords());
    for (const id of [theirs.parent.id, theirs.children.id]) expect(text).not.toContain(id);
    const view = m.s.views.get(other)!;
    expect(subItemsOf(m.db(), view)?.children.id).toBe(ours.children.id);
    expect(view.properties).toEqual([{ id: ours.parent.id, visible: true }]);
    expect(m.db().properties.find((p) => p.id === count)?.rollup?.relationPropertyID).toBe(ours.children.id);
    expect(uniteSubItems(m.s)).toEqual([]);
  });

  it("was nach dem Zusammenlegen unter der alten Kennung ankommt, füllt Lücken, ersetzt aber keine andere Oberzeile", () => {
    const m = make(false), [lisbon, flights, hotel] = m.rows, { theirs, ours } = m;
    setRelation(m.s, hotel, ours.parent.id, [lisbon]);
    m.put(flights, theirs.parent, [lisbon]);
    m.put(hotel, theirs.parent, [flights]);
    expect(uniteSubItems(m.s)).toEqual([m.databaseID]);
    expect([m.ids(flights, ours.parent), m.ids(hotel, ours.parent), m.ids(hotel, theirs.parent)]).toEqual([[lisbon], [lisbon], [flights]]);
    expect(uniteSubItems(m.s)).toEqual([]);
    // Eben auf zwei Geräten zugleich verknüpft: Die nachgekommene Wahl kannte die andere Kennung nur noch nicht
    expect(uniteSubItems(m.s, new Set([hotel]))).toEqual([m.databaseID]);
    expect([m.ids(hotel, ours.parent), m.ids(hotel, theirs.parent)]).toEqual([[flights], []]);
    expect([m.ids(lisbon, ours.children), m.ids(flights, ours.children)]).toEqual([[flights], [hotel]]);
  });

  it("nennt nur die Oberzeile eine Unterzeile, kommt der Verweis mit, auch auf eine Zeile, die noch nicht da ist", () => {
    const m = make(false), [lisbon, flights, hotel] = m.rows, { theirs, ours } = m;
    setRelation(m.s, hotel, ours.parent.id, [flights]);
    m.put(lisbon, theirs.children, [flights, hotel, "not-here-yet"]);
    uniteSubItems(m.s);
    expect([m.ids(lisbon, ours.children), m.ids(lisbon, theirs.children)]).toEqual([[flights, "not-here-yet"], []]);
    expect([m.ids(flights, ours.parent), m.ids(hotel, ours.parent)]).toEqual([[lisbon], [flights]]);
  });

  it("Spalten, die noch unterwegs sind, und anders benannte Paare bleiben unberührt", () => {
    const m = make(false), [lisbon, flights] = m.rows;
    const unsent = new MemoryPersistence([]), s = new WorkspaceStore({ persistence: unsent, node: "n", propertyRecords: true });
    s.applyRemote(m.s.allRecords(), []);
    s.transact("Arrives", (tx) => tx.update(flights, (b) => { b.values = { ...b.values, [m.theirs.parent.id]: pv("relation", [lisbon]) }; }));
    expect(uniteSubItems(s)).toEqual([]); // keine Löschmarke: Die Spalte kann noch kommen
    m.arrive();
    renameProperty(m.s, m.databaseID, m.theirs.parent.id, "Waits for");
    expect(uniteSubItems(m.s)).toEqual([]);
    expect(m.names()).toHaveLength(4);
  });

  it("ein drittes, anders benanntes Paar hält die beiden gleichnamigen nicht auf", () => {
    const m = make(false), [lisbon, flights] = m.rows;
    for (const p of [m.ours.parent, m.ours.children]) deleteProperty(m.s, m.databaseID, p.id);
    setSubItems(m.s, m.view().id, true);
    const third = structuredClone(subItemsOf(m.db(), m.view())!);
    renameProperty(m.s, m.databaseID, third.children.id, "Steps");
    m.s.transact("Arrives", (tx) => tx.put({ kind: "database", data: { ...structuredClone(m.db()), properties: [...structuredClone(m.db().properties), m.theirs.parent, m.theirs.children, m.ours.parent, m.ours.children] } }));
    m.put(flights, m.theirs.parent, [lisbon]);
    expect(uniteSubItems(m.s)).toEqual([m.databaseID]);
    expect(m.names()).toEqual(["Parent item", "Steps", "Parent item", "Sub-items"]);
    expect([m.ids(flights, m.ours.parent), m.ids(flights, third.parent)]).toEqual([[lisbon], []]);
    expect(subItemsOf(m.db(), m.view())?.children.id).toBe(third.children.id);
  });

  it("lässt `settled` in Ruhe und macht keinen Undo-Schritt", () => {
    const m = make(), before = m.s.lastUndoStep;
    expect(uniteSubItems(m.s, new Set(), new Set([m.databaseID]))).toEqual([]);
    expect(uniteSubItems(m.s)).toEqual([m.databaseID]);
    expect(m.s.lastUndoStep).toBe(before);
  });
});
