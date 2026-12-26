// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Angefangene Aufgaben: weg darf nur, woran niemand etwas getan hat und worauf nichts zeigt – und dann ganz oder gar nicht.
import { addRow, createDatabase, createTaskTracker, keyBetween, MemoryPersistence, WorkspaceStore, type Block } from "@based/core";
import { describe, expect, it } from "vitest";
import { dropDraft, noteDraft } from "./logic/draftRow.js";

const child = (store: WorkspaceStore, parent: string, more: Partial<Block> = {}) => {
  const now = store.now(), id = crypto.randomUUID().toUpperCase();
  store.transact("t", (tx) => tx.put({ kind: "block", data: { id, type: "text", parent, sk: keyBetween(undefined, undefined), createdAt: now, updatedAt: now, ...more } as Block }), { undoable: false });
  return id;
};
function setup() {
  let t = 1000;
  const store = new WorkspaceStore({ persistence: new MemoryPersistence([]), node: "test", now: () => (t += 60) });
  const { databaseID } = createTaskTracker(store, { parent: "w", title: "Tasks", undoable: false });
  const db = store.databases.get(databaseID)!;
  const rowID = addRow(store, databaseID, {})!;
  noteDraft(store, db, rowID);
  return { store, db, rowID, body: child(store, "b:" + rowID) };
}

describe("dropDraft", () => {
  it("nimmt eine unberührte Aufgabe samt leerem Absatz weg", () => {
    const { store, rowID, body } = setup();
    expect(dropDraft(store, rowID)).toBe(true);
    expect([store.blocks.has(rowID), store.blocks.has(body)]).toEqual([false, false]);
  });

  it.each<[string, (s: WorkspaceStore, id: string) => void]>([
    ["Symbol gesetzt", (s, id) => s.transact("t", (tx) => tx.update(id, (b) => { b.props = { ...b.props, icon: "🍞" }; }))],
    ["verschoben", (s, id) => { const to = createDatabase(s, { parent: "w", title: "Other" }).databaseID; s.transact("t", (tx) => tx.update(id, (b) => { b.parent = "d:" + to; })); }],
    ["Erwähnung auf einer anderen Seite", (s, id) => { child(s, "w", { text: [{ t: "x", mention: { page: { _0: id } } }] as never }); }],
    ["Relation einer anderen Zeile", (s, id) => { child(s, "w", { values: { r: { relation: { _0: [id] } } } as never }); }],
  ])("lässt sie samt Inhalt stehen: %s", (_, touch) => {
    const { store, rowID, body } = setup();
    touch(store, rowID);
    expect(dropDraft(store, rowID)).toBe(false);
    expect([store.blocks.has(rowID), store.blocks.has(body)]).toEqual([true, true]);
  });

  it("eine Vorgabe mit Gegenseite (Teilaufgabe) hält sie nicht fest", () => {
    let t = 1000;
    const store = new WorkspaceStore({ persistence: new MemoryPersistence([]), node: "test", now: () => (t += 60) });
    const { databaseID, properties } = createTaskTracker(store, { parent: "w", title: "Tasks", undoable: false });
    const parent = addRow(store, databaseID, { title: "Parent" })!;
    const rowID = addRow(store, databaseID, { values: { [properties.parent]: { relation: { _0: [parent] } } } })!;
    noteDraft(store, store.databases.get(databaseID)!, rowID);
    expect(JSON.stringify(store.blocks.get(parent))).toContain(rowID);
    expect(dropDraft(store, rowID)).toBe(true);
    expect(JSON.stringify(store.blocks.get(parent))).not.toContain(rowID);
  });

  it("gibt es den Schritt nicht mehr, bleibt alles, auch der Absatz", () => {
    const { store, rowID, body } = setup();
    store.clearUndoHistory();
    expect(dropDraft(store, rowID)).toBe(false);
    expect([store.blocks.has(rowID), store.blocks.has(body)]).toEqual([true, true]);
  });
});
