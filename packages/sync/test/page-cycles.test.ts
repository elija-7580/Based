// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zwei Geräte schieben ohne Verbindung zwei Seiten ineinander. Vorher waren danach beide Seiten samt Inhalt überall
// unsichtbar, und wer durch sie lief (`subtree`), kam nicht mehr heraus: App und Server blieben stehen.
import { describe, expect, it } from "vitest";
import { addRow, buildOutline, createDatabase, createPage, cyclicBlocks, movePages, RECOVERED_BLOCKS_PAGE_ID, subtree, trashedPages, type WorkspaceStore } from "@based/core";
import { openWorkspace, SyncClient } from "../src/index.js";
import { openNodeDatabase } from "../src/drivers/node.js";
import { FakeServer } from "./fake-server.js";

describe.each([{ lazy: false }, { lazy: true }])("ineinander geschobene Seiten (Laden nach Bedarf: $lazy)", ({ lazy }) => {
  const setup = () => {
    const server = new FakeServer({ propertyRecords: true });
    const device = (node: string) => {
      const w = openWorkspace(openNodeDatabase(), { node, propertyRecords: true, lazy });
      const client = () => new SyncClient(w.store, w.persistence, { baseURL: "https://based.test", token: server.token, fetch: server.fetch });
      const current = client();
      return { store: w.store, sync: () => current.syncOnce(), restart: () => client().syncOnce() };
    };
    return { a: device("A"), b: device("B") };
  };
  type Device = ReturnType<typeof setup>["a"];
  const settle = async (a: Device, b: Device) => { for (let i = 0; i < 3; i++) { await a.sync(); await b.sync(); } };
  const shape = (s: WorkspaceStore) => JSON.stringify([...s.blocks.values()].map((b) => [b.id, b.parent, b.sk, b.trashedAt ?? null]).sort());

  it("X in Y und Y in X: beide bleiben sichtbar, auf beiden Geräten gleich, nichts im Papierkorb", async () => {
    const { a, b } = setup();
    const x = createPage(a.store, { title: "X" }), y = createPage(a.store, { title: "Y" });
    const child = createPage(a.store, { title: "Child", parent: x });
    await settle(a, b);
    expect(movePages(a.store, [x], { kind: "page", id: y })).toBe(true);
    expect(movePages(b.store, [y], { kind: "page", id: x })).toBe(true);
    await settle(a, b);
    for (const d of [a, b]) {
      const { nodes } = buildOutline(d.store);
      expect(Object.keys(nodes).sort()).toEqual([x, y, child].sort());
      expect([x, y].filter((id) => d.store.blocks.get(id)!.parent === "w")).toEqual([[x, y].sort()[0]]);
      expect(trashedPages(d.store)).toEqual([]);
    }
    expect(shape(b.store)).toBe(shape(a.store));
  });

  it("drei Seiten und eine Datenbank im Kreis lösen sich ebenso", async () => {
    const { a, b } = setup();
    const p = createPage(a.store, { title: "P" }), q = createPage(a.store, { title: "Q" });
    const db = createDatabase(a.store, { parent: "w", title: "Tasks" });
    const row = addRow(a.store, db.databaseID, { title: "Row" })!;
    movePages(a.store, [q], { kind: "page", id: p });
    await settle(a, b);
    movePages(a.store, [p], { kind: "page", id: row });
    movePages(b.store, [db.blockID], { kind: "page", id: q });
    await settle(a, b);
    for (const d of [a, b]) {
      // Welche der drei Seiten nach oben kommt, hängt an der kleinsten ID; erreichbar sind danach alle.
      expect([p, q, db.blockID].filter((id) => d.store.blocks.get(id)!.parent === "w")).toEqual([[p, q, db.blockID].sort()[0]]);
      expect(d.store.blocks.get(row)!.parent).toBe("d:" + db.databaseID);
      for (const id of [p, q, row]) expect(cyclicBlocks(d.store, [id])).toEqual([]);
    }
    expect(shape(b.store)).toBe(shape(a.store));
  });

  it("ein Kreis nur aus Blöcken landet in „Recovered blocks“", async () => {
    const { a, b } = setup();
    const page = createPage(a.store, { title: "Page" });
    const block = (id: string, sk: string) => ({ kind: "block" as const, data: { id, type: "toggle", parent: "b:" + page, sk, text: id, createdAt: 0, updatedAt: 0 } });
    a.store.transact("add", (tx) => { tx.put(block("t1", "a0")); tx.put(block("t2", "a1")); });
    await settle(a, b);
    a.store.transact("move", (tx) => tx.update("t1", (x) => { x.parent = "b:t2"; }));
    b.store.transact("move", (tx) => tx.update("t2", (x) => { x.parent = "b:t1"; }));
    await settle(a, b);
    for (const d of [a, b]) {
      expect(d.store.blocks.get("t1")!.parent).toBe("b:" + RECOVERED_BLOCKS_PAGE_ID);
      expect(d.store.blocks.get("t2")!.parent).toBe("b:t1");
    }
  });

  it("ein Kreis aus der Zeit vor dieser Regel verschwindet beim nächsten Start; bis dahin bleibt nichts hängen", async () => {
    const { a } = setup();
    const x = createPage(a.store, { title: "X" }), y = createPage(a.store, { title: "Y" });
    await a.sync();
    a.store.transact("old", (tx) => { tx.update(x, (b) => { b.parent = "b:" + y; }); tx.update(y, (b) => { b.parent = "b:" + x; }); }, { undoable: false });
    expect(subtree(a.store, x)).toEqual([y]);
    expect(a.store.descendants(x)).toEqual([y]);
    await a.restart();
    expect(Object.keys(buildOutline(a.store).nodes).sort()).toEqual([x, y].sort());
  });
});
