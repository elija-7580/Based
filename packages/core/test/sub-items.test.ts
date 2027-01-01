// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Unterzeilen einer Datenbank: eine Relation in beide Richtungen auf sich selbst, eingeschaltet je Ansicht.
import { describe, expect, it } from "vitest";
import {
  addProperty, addRow, addView, createDatabase, createTaskTracker, deleteProperty, dbops, deleteRows, duplicateRow, MemoryPersistence, pv, setRelation, setSubItems, subItemsOf, subtasksProperty, visiblePropertyIDs, WorkspaceStore,
} from "../src/index.js";

function make() {
  let t = 1000;
  const s = new WorkspaceStore({ persistence: new MemoryPersistence([]), node: "n", now: () => (t += 60) });
  const { databaseID, blockID } = createDatabase(s, { parent: "w", title: "Trips", sampleRows: 0 });
  const db = () => s.databases.get(databaseID)!;
  const view = () => [...s.views.values()].find((v) => v.databaseID === databaseID)!;
  const ids = (row: string, prop: string) => (s.blocks.get(row)?.values?.[prop] as { relation?: { _0: string[] } } | undefined)?.relation?._0 ?? [];
  return { s, databaseID, blockID, db, view, ids };
}

describe("Unterzeilen", () => {
  it("Einschalten legt ein Spaltenpaar an, das in keiner Tabelle dazwischenfunkt; ein Undo nimmt alles zurück", () => {
    const m = make();
    addView(m.s, m.blockID, "table");
    const before = m.db().properties.length, shown = visiblePropertyIDs(m.view(), m.db());
    expect(subItemsOf(m.db(), m.view())).toBeUndefined();
    setSubItems(m.s, m.view().id, true);
    const pair = subItemsOf(m.db(), m.view())!;
    expect([pair.parent.name, pair.children.name]).toEqual(["Parent item", "Sub-items"]);
    expect(pair.parent.relation).toEqual({ databaseID: m.databaseID, syncedPropertyID: pair.children.id, limitOne: true });
    expect(pair.children.relation).toEqual({ databaseID: m.databaseID, syncedPropertyID: pair.parent.id });
    for (const v of m.s.views.values()) expect(visiblePropertyIDs(v, m.db())).toEqual(shown);
    m.s.undo();
    expect(m.db().properties).toHaveLength(before);
    expect(m.view().subItemsPropertyID).toBeUndefined();
  });

  it("einschalten, dann Spalte hinzufügen: der Name bleibt vorn und die neue Spalte kommt ans Ende, auch nach dem Ausschalten", () => {
    for (const off of [false, true]) {
      const m = make();
      addProperty(m.s, m.databaseID, "Budget", "number");
      expect(m.view().properties).toBeUndefined();
      const shown = visiblePropertyIDs(m.view(), m.db());
      setSubItems(m.s, m.view().id, true);
      if (off) setSubItems(m.s, m.view().id, false);
      const added = addProperty(m.s, m.databaseID, "Notes", "text", { showIn: m.view().id })!;
      expect(visiblePropertyIDs(m.view(), m.db())).toEqual([...shown, added]);
    }
  });

  it("ein Board ohne eigene Spaltenliste behält beim Wechsel zur Tabelle seine Spalten", () => {
    const m = make();
    const all = visiblePropertyIDs(m.view(), m.db());
    const board = addView(m.s, m.blockID, "board")!;
    dbops.updateView(m.s, board, (v) => { delete v.properties; });
    setSubItems(m.s, m.view().id, true);
    dbops.setViewType(m.s, board, "table");
    expect(visiblePropertyIDs(m.s.views.get(board)!, m.db())).toEqual(expect.arrayContaining(all));
  });

  it("Ausschalten lässt Spalten und Werte stehen, erneutes Einschalten nimmt dasselbe Paar, auch in einer anderen Ansicht", () => {
    const m = make();
    setSubItems(m.s, m.view().id, true);
    const pair = subItemsOf(m.db(), m.view())!, n = m.db().properties.length;
    setSubItems(m.s, m.view().id, false);
    expect(m.view().subItemsPropertyID).toBeUndefined();
    const other = addView(m.s, m.blockID, "table")!;
    setSubItems(m.s, other, true);
    expect(subItemsOf(m.db(), m.s.views.get(other)!)!.children.id).toBe(pair.children.id);
    expect(m.db().properties).toHaveLength(n);
  });

  it("der Aufgaben-Tracker nutzt seine vorhandenen Unteraufgaben", () => {
    const m = make();
    const t = createTaskTracker(m.s, { parent: "w" });
    const db = () => m.s.databases.get(t.databaseID)!, n = db().properties.length;
    setSubItems(m.s, t.viewIDs[0]!, true);
    expect(subItemsOf(db(), m.s.views.get(t.viewIDs[0]!)!)!.children.id).toBe(subtasksProperty(db())!.id);
    expect(db().properties).toHaveLength(n);
  });

  it("eine Unterzeile steht auf beiden Seiten; geht die Oberzeile, bleibt sie ohne Oberzeile stehen", () => {
    const m = make();
    setSubItems(m.s, m.view().id, true);
    const { parent, children } = subItemsOf(m.db(), m.view())!;
    const top = addRow(m.s, m.databaseID, { title: "Lisbon" })!;
    const sub = addRow(m.s, m.databaseID, { title: "Flights", values: { [parent.id]: pv("relation", [top]) } })!;
    expect(m.ids(top, children.id)).toEqual([sub]);
    deleteRows(m.s, [top]);
    expect(m.s.blocks.get(sub)?.trashedAt).toBeUndefined();
  });

  it("eine kopierte Oberzeile nimmt dem Original keine Unterzeilen weg und teilt sie nicht", () => {
    const m = make();
    setSubItems(m.s, m.view().id, true);
    const { parent, children } = subItemsOf(m.db(), m.view())!;
    const top = addRow(m.s, m.databaseID, { title: "Lisbon" })!, sub = addRow(m.s, m.databaseID, { title: "Flights" })!;
    setRelation(m.s, sub, parent.id, [top]);
    const copy = duplicateRow(m.s, top)!;
    expect(m.ids(sub, parent.id)).toEqual([top]);
    expect(m.ids(copy, children.id)).toEqual([]);
    const sibling = duplicateRow(m.s, sub)!;
    expect(m.ids(sibling, parent.id)).toEqual([top]);
    expect(m.ids(top, children.id)).toEqual([sub, sibling]);
  });

  it("Ober- und Unterzeile zusammen kopiert: die Kopien gehören zusammen, die Originale bleiben, in jeder Reihenfolge", () => {
    for (const flip of [false, true]) {
      const m = make();
      setSubItems(m.s, m.view().id, true);
      const { parent, children } = subItemsOf(m.db(), m.view())!;
      const [top, sub, other] = ["Lisbon", "Flights", "Hotel"].map((title) => addRow(m.s, m.databaseID, { title })!) as [string, string, string];
      for (const id of [sub, other]) setRelation(m.s, id, parent.id, [top]);
      const before = m.s.blocks.size;
      const copies = dbops.duplicateRows(m.s, flip ? [sub, top] : [top, sub]);
      const [topCopy, subCopy] = (flip ? [...copies].reverse() : copies) as [string, string];
      expect(m.ids(subCopy, parent.id)).toEqual([topCopy]);
      expect(m.ids(topCopy, children.id)).toEqual([subCopy]);
      expect(m.ids(top, children.id)).toEqual([sub, other]);
      expect([m.ids(sub, parent.id), m.ids(other, parent.id)]).toEqual([[top], [top]]);
      m.s.undo();
      expect(m.s.blocks.size).toBe(before);
    }
  });

  it("ohne gültiges Paar gilt die Ansicht als flach: Spalte gelöscht, fremde oder halbe Relation", () => {
    const m = make();
    setSubItems(m.s, m.view().id, true);
    const { parent } = subItemsOf(m.db(), m.view())!;
    deleteProperty(m.s, m.databaseID, parent.id);
    expect(subItemsOf(m.db(), m.view())).toBeUndefined();
    setSubItems(m.s, m.view().id, true);
    expect(subItemsOf(m.db(), m.view())).toBeDefined();
  });
});
