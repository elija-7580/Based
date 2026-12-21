// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { describe, expect, it } from "vitest";
import { MemoryPersistence, WorkspaceStore, QueryEngine, buildRowMatcher, dbops, previewRowMatch, setRowMatch, clearRowMatch, rowMatch, setRelation, trashPages } from "../src/index.js";

function databases(propertyRecords: boolean) {
  const persistence = new MemoryPersistence();
  const store = new WorkspaceStore({ node: "match", persistence, propertyRecords });
  const plants = dbops.createDatabase(store, { parent: "w", title: "Plants" });
  const soils = dbops.createDatabase(store, { parent: "w", title: "Soils" });
  const sourceID = dbops.addProperty(store, plants.databaseID, "Soil", "text")!;
  const basil = dbops.addRow(store, plants.databaseID, { title: "Basil" })!;
  dbops.setValue(store, basil, sourceID, { text: { _0: "  CLAY  " } });
  const clay = dbops.addRow(store, soils.databaseID, { title: "Clay" })!;
  const peat = dbops.addRow(store, soils.databaseID, { title: "Peat" })!;
  const draft = { databaseID: plants.databaseID, sourceID, targetDatabaseID: soils.databaseID, targetID: "title", mode: "exact" as const };
  return { store, persistence, plants, soils, sourceID, basil, clay, peat, draft };
}

describe.each([false, true])("Live row matching (property records: %s)", propertyRecords => {
  it("indexes once, uses stable field IDs, drives relations, filters and rollups, persists without updating any row", () => {
    const { store, persistence, draft, plants, soils, basil, clay, sourceID } = databases(propertyRecords);
    const row = store.blocks.get(basil)!;
    const before = store.revision;
    expect(previewRowMatch(store, draft)).toEqual({ matched: 1, unmatched: 0, ambiguous: 0, manual: 0, examples: [{ from: "Basil", to: "Clay" }] });
    expect(store.revision).toBe(before);
    const relation = setRowMatch(store, draft);
    expect(store.blocks.get(basil)).toBe(row);
    const rollup = dbops.addProperty(store, plants.databaseID, "Count", "rollup")!;
    dbops.setRollup(store, plants.databaseID, rollup, { relationPropertyID: relation, targetPropertyID: "title", function: "countAll" });
    dbops.renameProperty(store, plants.databaseID, sourceID, "Substrate");
    dbops.renameProperty(store, soils.databaseID, "title", "Material");
    const db = store.databases.get(plants.databaseID)!;
    const engine = new QueryEngine(store);
    const expected = { t: "list", v: [{ t: "page", v: clay }] };
    expect(engine.valueById(basil, relation)).toEqual(expected);
    expect(engine.valueById(basil, rollup)).toEqual({ t: "number", v: 1 });
    expect(engine.matchesCondition(row, { id: "m", propertyID: relation, op: "contains", value: { options: { _0: [clay] } } }, db)).toBe(true);
    const reopened = new WorkspaceStore({ node: "second", persistence, propertyRecords });
    expect(new QueryEngine(reopened).valueById(basil, relation)).toEqual(expected);
    expect(new QueryEngine(store, { canRead: id => id !== clay }).valueById(basil, relation)).toEqual({ t: "list", v: [] });
    expect(dbops.makeRelationTwoWay(store, plants.databaseID, relation)).toBeUndefined();
    const duplicate = dbops.addRow(store, soils.databaseID, { title: "cLaY" })!;
    expect(previewRowMatch(store, draft).ambiguous).toBe(1);
    expect(engine.matchesCondition(row, { id: "m", propertyID: relation, op: "contains", value: { options: { _0: [clay] } } }, db)).toBe(false);
    expect(engine.valueById(basil, relation)).toEqual({ t: "list", v: [] });
    trashPages(store, [duplicate]);
    expect(engine.valueById(basil, relation)).toEqual(expected);
    dbops.setRowTitle(store, clay, "Sand");
    expect(engine.valueById(basil, relation)).toEqual({ t: "list", v: [] });
  });

  it("keeps manual overrides, clearing the rule never deletes links and undo restores it", () => {
    const { store, plants, basil, peat, draft } = databases(propertyRecords);
    const relationID = setRowMatch(store, draft);
    setRelation(store, basil, relationID, [peat]);
    expect(previewRowMatch(store, { ...draft, relationID })).toMatchObject({ manual: 1, matched: 0 });
    const saved = () => rowMatch(store.databases.get(plants.databaseID)!.properties.find(p => p.id === relationID)!);
    clearRowMatch(store, plants.databaseID, relationID);
    expect(saved()).toBeUndefined();
    expect(new QueryEngine(store).valueById(basil, relationID)).toMatchObject({ v: [{ v: peat }] });
    store.undo();
    expect(saved()).toMatchObject({ mode: "exact" });
  });

  it("cannot turn a self link or an existing mirrored relation into an automatic field", () => {
    const { store, plants, soils, draft } = databases(propertyRecords);
    expect(() => setRowMatch(store, { ...draft, targetDatabaseID: plants.databaseID })).toThrow("different");
    const relationID = dbops.addProperty(store, plants.databaseID, "Group", "relation")!;
    dbops.setRelationTarget(store, plants.databaseID, relationID, soils.databaseID);
    const back = dbops.makeRelationTwoWay(store, plants.databaseID, relationID);
    expect(back).toBeTruthy();
    expect(() => setRowMatch(store, { ...draft, relationID })).toThrow("one-way");
    expect(store.databases.get(plants.databaseID)!.properties.find(p => p.id === relationID)?.relation?.syncedPropertyID).toBe(back);
  });

  it("recognizes work domains without matching personal mail or duplicate keys", () => {
    const { store, plants, soils, basil, clay, peat, sourceID, draft } = databases(propertyRecords);
    const domain = { ...draft, mode: "domain" as const };
    dbops.setValue(store, basil, sourceID, { text: { _0: "jane@acme.org" } });
    dbops.setRowTitle(store, clay, "acme.com, https://www.Acme.org/info");
    expect(previewRowMatch(store, domain).matched).toBe(1);
    dbops.setRowTitle(store, peat, "ACME.ORG");
    expect(previewRowMatch(store, domain).ambiguous).toBe(1);
    dbops.setRowTitle(store, peat, "gmail.com");
    dbops.setValue(store, basil, sourceID, { text: { _0: "jane@gmail.com" } });
    expect(previewRowMatch(store, domain).unmatched).toBe(1);
    expect(buildRowMatcher(store, store.databases.get(plants.databaseID)!, store.databases.get(soils.databaseID)!, domain)(store.blocks.get(basil)!)).toEqual([]);
  });

  it("rejects incompatible, locked, missing and trashed fields without adding relations", () => {
    const { store, plants, soils, draft } = databases(propertyRecords);
    const before = store.revision;
    expect(() => setRowMatch(store, { ...draft, sourceID: "missing" })).toThrow("compatible");
    expect(() => setRowMatch(store, { ...draft, relationID: "title" })).toThrow("one-way");
    expect(store.revision).toBe(before);
    dbops.setDatabaseLocked(store, plants.databaseID, true);
    expect(() => setRowMatch(store, draft)).toThrow("Unlock");
    dbops.setDatabaseLocked(store, plants.databaseID, false);
    trashPages(store, [soils.blockID]);
    expect(() => setRowMatch(store, draft)).toThrow("available");
  });
});
