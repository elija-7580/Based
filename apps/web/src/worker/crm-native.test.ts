// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { MemoryPersistence, WorkspaceStore, buildOutline, buildOutlineByWalk, createPage, dbops, setFavorite, setPageFormat, trashPages } from "@based/core";
import { describe, expect, it } from "vitest";
import { COMPANIES_DB_ID, PEOPLE_BLOCK_ID, PEOPLE_DB_ID, createPipeline, customersRequest, hasSpace, overview } from "./customers.js";

const fresh = () => new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() });

describe("CRM as native databases", () => {
  it("initializes on explicit open, stars individual sources without duplicating the tree", () => {
    const store = fresh();
    overview(store);
    expect(hasSpace(store)).toBe(false);
    const id = customersRequest(store, { op: "openDatabase", databaseID: PEOPLE_DB_ID });
    expect(id).toBe(PEOPLE_BLOCK_ID);
    const pipeline = createPipeline(store, "Sponsors", "company");
    const ids = [PEOPLE_BLOCK_ID, pipeline.blockID];
    setFavorite(store, ids, true);
    for (const outline of [buildOutline(store), buildOutlineByWalk(store)]) {
      expect(outline.favorites).toEqual(ids);
      expect(outline.nodes[PEOPLE_BLOCK_ID]?.kind).toBe("database");
      expect(Object.values(outline.children).flat()).not.toContain(PEOPLE_BLOCK_ID);
    }
    setFavorite(store, [PEOPLE_BLOCK_ID], false);
    expect(buildOutline(store).favorites).toEqual([pipeline.blockID]);
    expect(store.databases.has(PEOPLE_DB_ID)).toBe(true);
    trashPages(store, [pipeline.blockID]);
    expect(buildOutline(store).favorites).toEqual([]);
  });

  it("shares rows and custom properties with an independently editable embedded view", () => {
    const store = fresh();
    const pageID = createPage(store, { title: "Follow-up" });
    const databaseID = COMPANIES_DB_ID;
    const block = customersRequest(store, { op: "embedDatabase", databaseID, pageID }) as string;
    expect(store.blocks.get(block)).toMatchObject({ parent: "b:" + pageID, props: { databaseID } });
    const original = store.databases.get(databaseID)!.blockID;
    dbops.addProperty(store, databaseID, "Soil", "text");
    dbops.addRow(store, databaseID, { title: "Juniper" });
    dbops.addView(store, block, "gallery", "Plants");
    expect(overview(store).companies[0]?.name).toBe("Juniper");
    expect(store.databases.get(databaseID)?.properties.some(p => p.name === "Soil")).toBe(true);
    expect(dbops.viewsForBlock(store, original)).toHaveLength(1);
    expect(dbops.viewsForBlock(store, block)).toHaveLength(2);
    expect(store.databases.size).toBe(2);
  });

  it("rejects invalid, locked or trashed destinations before creating anything", () => {
    const store = fresh();
    const pageID = createPage(store, { title: "Locked" });
    const embed = (id: string) => customersRequest(store, { op: "embedDatabase", databaseID: PEOPLE_DB_ID, pageID: id });
    expect(() => embed("missing")).toThrow("editable");
    setPageFormat(store, pageID, { locked: true });
    expect(() => embed(pageID)).toThrow("editable");
    setPageFormat(store, pageID, { locked: false });
    trashPages(store, [pageID]);
    expect(() => embed(pageID)).toThrow("editable");
    expect(hasSpace(store)).toBe(false);
  });
});
