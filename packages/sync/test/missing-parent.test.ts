// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Gerät sieht eine Unterseite, aber nicht die Seite, in der sie liegt: weil der Server die Elternseite ablehnt oder
// weil diese Version sie nicht lesen kann. Vorher legte es die Unterseite für alle Geräte in den Papierkorb.
import { describe, expect, it } from "vitest";
import {
  addRow, canonicalStringify, createDatabase, createPage, cyclicBlocks, keyOf, movePages, trashedPages, type WorkspaceStore,
} from "@based/core";
import { openWorkspace, SyncClient } from "../src/index.js";
import { openNodeDatabase } from "../src/drivers/node.js";
import { FakeServer } from "./fake-server.js";

type Wire = { kind: string; data: { id: string; text?: string; title?: string; stamp?: unknown } };
const addText = (s: WorkspaceStore, parent: string) => {
  const id = `text-${parent}`;
  s.transact("Type", (tx) => tx.put({ kind: "block", data: { id, type: "paragraph", parent: "b:" + parent, sk: "a0", text: "Text", createdAt: 0, updatedAt: 0 } }));
  return id;
};
const deleteForever = (s: WorkspaceStore, id: string) => s.transact("Delete forever", (tx) => tx.remove(keyOf("block", id)));
const snapshot = (s: WorkspaceStore) => s.allRecords().filter((r) => r.kind !== "workspace").map((r) => canonicalStringify(r)).sort();

describe.each([{ propertyRecords: false }, { propertyRecords: true }])("fehlende Elternseite (Property-Records: $propertyRecords)", ({ propertyRecords }) => {
  const setup = () => {
    const server = new FakeServer({ propertyRecords });
    /** Der Server ist älter: Er lehnt jedes Paket mit einer Seite ab, deren Titel mit „new“ beginnt. */
    const strict = { on: true };
    const refusing: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      if (strict.on && url.pathname === "/sync/v2/push" && typeof init?.body === "string") {
        const i = (JSON.parse(init.body) as { records: Wire[] }).records.findIndex((r) => String(r.data.text ?? r.data.title ?? "").startsWith("new"));
        if (i >= 0) return new Response(JSON.stringify({ error: `bad push: record ${i} is invalid` }), { status: 400 });
      }
      return server.fetch(input, init);
    };
    /** Das Gerät ist älter: Seiten, deren Titel mit „future“ beginnt, kommen in einer Form an, die es nicht liest. */
    const outdated = { on: true };
    const unreadable: typeof fetch = async (input, init) => {
      const reply = await server.fetch(input, init);
      if (!outdated.on || !String(input).includes("/v2/pull")) return reply;
      const page = (await reply.json()) as { records: Wire[] };
      for (const r of page.records) if (String(r.data.text ?? "").startsWith("future")) r.data = { id: r.data.id, stamp: r.data.stamp, type: 7 } as never;
      return new Response(JSON.stringify(page), { status: 200 });
    };
    const device = (node: string, fetch: typeof globalThis.fetch = server.fetch, pageSize?: number) => {
      const w = openWorkspace(openNodeDatabase(), { node, propertyRecords });
      const client = () => new SyncClient(w.store, w.persistence, { baseURL: "https://based.test", token: server.token, fetch, ...(pageSize ? { pageSize } : {}) });
      let current = client();
      return { store: w.store, sync: () => current.syncOnce(), restart: () => { current = client(); } };
    };
    return { server, strict, refusing, outdated, unreadable, device };
  };

  it.each([500, 2])("der Server lehnt die Seite ab: alles darin wartet mit, bis er sie nimmt (Pakete zu %i)", async (pageSize) => {
    const { server, strict, refusing, device } = setup();
    const a = device("A", refusing, pageSize), b = device("B");
    const page = createPage(a.store, { title: "Plan" });
    const child = createPage(a.store, { title: "Child", parent: page });
    const text = addText(a.store, child);
    const other = createPage(a.store, { title: "Other" });
    // Zuletzt geändert: Im Change-Log steht die Elternseite damit hinter ihrem Inhalt.
    a.store.transact("Rename", (tx) => tx.update(page, (x) => { x.text = "new Plan"; }));
    for (let i = 0; i < 2; i++) { await a.sync(); await b.sync(); }
    expect([...server.store.blocks.keys()]).toEqual([other]);
    // Auch was erst später darin entsteht oder nach einem Neustart geändert wird.
    a.restart();
    const late = createPage(a.store, { title: "Late", parent: page });
    a.store.transact("Rename", (tx) => tx.update(child, (x) => { x.text = "Child 2"; }));
    for (let i = 0; i < 2; i++) { await a.sync(); await b.sync(); }
    expect([...server.store.blocks.keys()]).toEqual([other]);
    for (const id of [child, late]) expect(a.store.blocks.get(id)).toMatchObject({ parent: "b:" + page });
    strict.on = false;
    a.restart();
    await a.sync();
    await b.sync();
    await a.sync();
    expect(snapshot(b.store)).toEqual(snapshot(a.store));
    expect(b.store.blocks.get(text)?.parent).toBe("b:" + child);
    for (const d of [a, b]) expect(trashedPages(d.store)).toEqual([]);
  });

  it("eine geänderte, jetzt gültige Seite geht mit ihrem Inhalt sofort hinaus", async () => {
    const { refusing, device } = setup();
    const a = device("A", refusing), b = device("B");
    const page = createPage(a.store, { title: "new Plan" });
    createPage(a.store, { title: "Child", parent: page });
    await a.sync();
    a.store.transact("Rename", (tx) => tx.update(page, (x) => { x.text = "Plan"; }));
    await a.sync();
    await b.sync();
    expect(b.store.blocks.size).toBe(2);
    expect(snapshot(b.store)).toEqual(snapshot(a.store));
  });

  it("dieses Gerät kann die Seite nicht lesen: nichts kommt in den Papierkorb, nach dem Update stimmt alles", async () => {
    const { outdated, unreadable, device } = setup();
    const a = device("A"), b = device("B", unreadable);
    const page = createPage(a.store, { title: "future Plan" });
    const child = createPage(a.store, { title: "Child", parent: page });
    const text = addText(a.store, page);
    for (let i = 0; i < 2; i++) { await a.sync(); await b.sync(); }
    b.restart();
    for (let i = 0; i < 2; i++) { await b.sync(); await a.sync(); }
    for (const id of [child, text]) for (const d of [a, b]) expect(d.store.blocks.get(id)?.parent).toBe("b:" + page);
    for (const d of [a, b]) expect(trashedPages(d.store)).toEqual([]);
    outdated.on = false;
    b.restart();
    await b.sync();
    await a.sync();
    expect(b.store.blocks.has(page)).toBe(true);
    expect(snapshot(b.store)).toEqual(snapshot(a.store));
  });

  it("wirklich verwaiste Seiten kommen in den Papierkorb, sobald der Stand vollständig ist", async () => {
    const { outdated, unreadable, device } = setup();
    const a = device("A"), b = device("B", unreadable);
    const page = createPage(a.store, { title: "Plan" });
    const child = createPage(a.store, { title: "Child", parent: page });
    await a.sync();
    await b.sync();
    createPage(a.store, { title: "future Page" });
    deleteForever(a.store, page);
    b.store.transact("Rename", (tx) => tx.update(child, (x) => { x.text = "Child 2"; }));
    await a.sync();
    await b.sync();
    b.restart();
    await b.sync();
    expect(b.store.blocks.get(child)?.parent).toBe("b:" + page);
    outdated.on = false;
    b.restart();
    await b.sync();
    expect(trashedPages(b.store).map((p) => p.id)).toEqual([child]);
  });

  it("ein Kreis, den eine unlesbare neuere Fassung schon löst, bleibt unangetastet", async () => {
    const { outdated, unreadable, device } = setup();
    const a = device("A"), b = device("B", unreadable);
    const x = createPage(a.store, { title: "X" }), y = createPage(a.store, { title: "Y" });
    await a.sync();
    await b.sync();
    movePages(a.store, [x], { kind: "page", id: y });
    await a.sync();
    await b.sync();
    // C holt X heraus (diese Fassung kann B nicht lesen) und schiebt Y hinein: Für B liegen beide ineinander.
    const c = device("C");
    await c.sync();
    const home = createPage(c.store, { title: "Home" });
    c.store.transact("Move", (tx) => tx.update(x, (p) => { p.parent = "b:" + home; p.text = "future X"; }));
    movePages(c.store, [y], { kind: "page", id: x });
    await c.sync();
    await b.sync();
    outdated.on = false;
    b.restart();
    for (let i = 0; i < 2; i++) { await b.sync(); await a.sync(); await c.sync(); }
    for (const d of [a, b, c]) {
      expect(d.store.blocks.get(x)?.parent).toBe("b:" + home);
      expect(d.store.blocks.get(y)?.parent).toBe("b:" + x);
      expect(cyclicBlocks(d.store, [x, y])).toEqual([]);
    }
  });

  it("Zeilen einer abgelehnten Datenbank warten ebenso", async () => {
    const { server, device, refusing } = setup();
    const a = device("A", refusing), b = device("B");
    const db = createDatabase(a.store, { parent: "w", title: "new Tasks" });
    const row = addRow(a.store, db.databaseID, { title: "Row" })!;
    await a.sync();
    await b.sync();
    await b.sync();
    await a.sync();
    expect(a.store.blocks.get(row)).toMatchObject({ parent: "d:" + db.databaseID });
    expect(a.store.blocks.get(row)?.trashedAt).toBeUndefined();
    expect(server.store.databases.has(db.databaseID)).toBe(false);
    expect(server.store.blocks.has(row)).toBe(false);
  });
});
