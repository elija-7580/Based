// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Unterzeilen einer Datenbank: eine Relation in beide Richtungen auf sich selbst, eingeschaltet je Ansicht.
import { describe, expect, it } from "vitest";
import {
  addRow, addView, createDatabase, createTaskTracker, deleteProperty, deleteRows, duplicateRow, MemoryPersistence, pv, setRelation, setSubItems, subItemsOf, subtasksProperty, visiblePropertyIDs, WorkspaceStore,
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
