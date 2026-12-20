// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { MemoryPersistence, WorkspaceStore, buildOutline, createPage, dbops, filterLibrary, libraryItems, libraryTypeFor, setLibraryType, structureSignature, trashPages } from "@based/core";
import { describe, expect, it } from "vitest";
import { addEntry, createCompany, createContact, createPipeline, overview } from "./customers.js";

const fresh = () => new WorkspaceStore({ node: "types", persistence: new MemoryPersistence() });
const plant = { name: "Pflanze", color: "green" } as const;

describe("Library types", () => {
  it("shares a source label across rows, linked views, search and the outline without adding CRM data", () => {
    const store = fresh();
    const db = dbops.createDatabase(store, { title: "Plants", parent: "w", sampleRows: 0 });
    const page = createPage(store, { title: "Daily notes" });
    const linked = dbops.createLinkedView(store, db.databaseID, "b:" + page)!;
    dbops.addProperty(store, db.databaseID, "Erde", "text");
    const row = dbops.addRow(store, db.databaseID, { title: "Basil" })!;
    const type = (id: string) => libraryTypeFor(store, store.blocks.get(id));
    const before = structureSignature(store.blocks.get(db.blockID));
    setLibraryType(store, db.databaseID, plant);
    expect(structureSignature(store.blocks.get(db.blockID))).not.toBe(before);
    expect(buildOutline(store).nodes[db.blockID]?.libraryType).toEqual(plant);
    expect(type(row)).toEqual(plant);
    expect(type(linked.blockID)).toEqual(plant);
    const matches = filterLibrary(libraryItems(store, true), { text: "pflanze", sort: "title", ascending: true });
    expect(matches.map(m => m.title)).toEqual(["Basil", "Plants"]);
    expect(matches[1]?.source?.properties).toContain("Erde");
    setLibraryType(store, db.databaseID, { name: "Person", color: "purple" });
    expect(overview(store).people).toEqual([]);
    store.undo();
    expect(type(row)).toEqual(plant);
    setLibraryType(store, db.databaseID, undefined);
    expect(type(row)).toBeUndefined();
  });

  it("indexes actual CRM sources and separates the Lead stage from other deals", () => {
    const store = fresh();
    const company = createCompany(store, { name: "Acme" });
    const person = createContact(store, { name: "Lucy" });
    const pipeline = createPipeline(store, "Sales", "company");
    addEntry(store, pipeline.id, company.id);
    addEntry(store, pipeline.id, company.id, pipeline.stages[1]!.id);
    expect(libraryItems(store)).toEqual([]);
    const all = libraryItems(store, true);
    expect(all.find(i => i.id === company.id)?.libraryType?.name).toBe("Company");
    expect(all.find(i => i.id === person.id)?.libraryType?.name).toBe("Person");
    expect(all.filter(i => i.parentID === pipeline.blockID).map(i => i.libraryType?.name).sort()).toEqual(["Deal", "Lead"]);
  });

  it("resets to the tracker default and rejects malformed types and locked or deleted databases", () => {
    const store = fresh();
    const db = dbops.createTaskTracker(store, { parent: "w" });
    setLibraryType(store, db.databaseID, false);
    expect(libraryTypeFor(store, store.blocks.get(db.blockID))).toBeUndefined();
    setLibraryType(store, db.databaseID, undefined);
    expect(libraryTypeFor(store, store.blocks.get(db.blockID))?.name).toBe("Task");
    expect(() => setLibraryType(store, db.databaseID, { ...plant, name: "  " })).toThrow("name");
    dbops.setDatabaseLocked(store, db.databaseID, true);
    expect(() => setLibraryType(store, db.databaseID, plant)).toThrow("Unlock");
    trashPages(store, [db.blockID]);
    expect(() => setLibraryType(store, db.databaseID, plant)).toThrow("unavailable");
  });
});
