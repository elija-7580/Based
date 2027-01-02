// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { type Block, type SearchFilters, type SearchSort, type WireRecord, ZERO_STAMP } from "@based/core";
import { openWorkspace, SqlitePersistence } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { expect, it } from "vitest";
import { StoreHost } from "./host.js";
import { SearchIndexes } from "./searchIndexes.js";
import type { Request, SearchResult } from "./protocol.js";

const block = (id: string, type: string, parent: string, text?: Block["text"], rest?: Partial<Block>): Extract<WireRecord, { kind: "block" }> => ({
  kind: "block", data: { id, type, parent, text, sk: id, createdAt: 0, updatedAt: 0, stamp: ZERO_STAMP, ...rest } as Block,
});
const database: Extract<WireRecord, { kind: "database" }> = {
  kind: "database", data: {
    id: "D", blockID: "db", title: "Flight Inventory", createdAt: 0, updatedAt: 0, stamp: ZERO_STAMP,
    properties: [
      { id: "choice", name: "Color", type: "select", options: [{ id: "green", name: "Verde", color: "green" }] },
      { id: "amount", name: "Amount", type: "number" },
      { id: "note", name: "Note", type: "text" },
    ],
  },
};
const seed = [
  block("home", "page", "w", "Project Headquarters"),
  block("toggle", "toggle", "b:home", "ancestorquartz"),
  block("inside", "page", "b:toggle", "Northern Lights"),
  block("first", "text", "b:inside", "harbor zeppelin"),
  block("later", "text", "b:inside", "cirrus zeppelin"),
  block("column", "column", "b:toggle", "column wrapping"),
  block("nested", "page", "b:column", "Silent Archive"),
  block("spare", "toggle", "b:home", "spare toggle"),
  block("switch", "text", "b:home", "Convertible Ledger"),
  block("db", "databasePage", "w", "", { props: { databaseID: "D", tracker: "tasks" } }),
  database,
  block("row", "page", "d:D", "Cargo Record", { values: { choice: { select: { _0: "green" } }, amount: { number: { _0: 2468 } }, note: { text: { _0: "transfer invoice" } } } }),
  block("template", "page", "d:D", "Archive Template", { props: { isTemplate: true } }),
  block("trashed", "page", "w", "Trashed Archive", { trashedAt: 10 }),
  block("mention", "text", "b:home", [{ t: "go to " }, { t: "Old title", mention: { page: { _0: "inside" } } }]),
  ...Array.from({ length: 600 }, (_, i) => block(`filler-${i}`, "text", "b:home", "ordinary filler")),
];

async function open(lazy: boolean) {
  const db = openNodeDatabase(":memory:");
  new SqlitePersistence(db).write(seed, [], new Map(), true);
  const replies = new Map<number, (event: { ok: boolean; result?: unknown; error?: string }) => void>();
  const host = new StoreHost({
    open: async ({ device }) => ({ ...openWorkspace(db, { device, lazy }), persistent: true }),
    prepareDelayMs: false, migrateDelayMs: 1e9,
    post: (e) => { if (e.type === "reply") replies.get(e.id)?.(e); },
  });
  let seq = 0;
  const call = <T>(request: Request): Promise<T> => new Promise((resolve, reject) => {
    const id = ++seq;
    replies.set(id, (e) => { replies.delete(id); if (e.ok) resolve(e.result as T); else reject(new Error(e.error)); });
    void host.handle({ ...request, id });
  });
  await call({ type: "init" });
  await host.loadFeatures(); // Hier fragen Tests den Index direkt, am Warten der Anfragen vorbei
  return { host, call, store: host.ws!.store };
}

it("Fast start: vollständige Treffer und Titel entsprechen dem vollen Store, auch nach Änderungen", async () => {
  const lazy = await open(true), full = await open(false);
  const queries: [string, SearchFilters?, SearchSort?][] = [
    ["Northern Lights"], ["North"], ["nl"], ["northernlights"], ["nortern"], ["zeppelin"], ["harbor cirrus"],
    ["harbr"], ["go to northern"], ["silent"], ["archive"], ["cargo"], ["invoice"], ["verde"], ["2468"],
    ["transfer verde"], ["Flight"], ["Flight Inventory"], ["template"], ["trashed"], ["ancestorquartz"],
    ["archive", { titleOnly: true }], ["zeppelin", { titleOnly: true }], ["zeppelin", { inPage: "inside" }],
    ["archive", { inPage: "home" }], ["cargo", { pageKind: "page" }], ["cargo", { pageKind: "task" }],
    ["archive", {}, "createdNewest"], ["archive", {}, "createdOldest"], ["archive", {}, "lastEditedNewest"],
    ["archive", {}, "lastEditedOldest"], ["conv"], ["new cabin"], ["marzipan"], ["8080"],
  ];
  const parity = async () => {
    for (const [query, filters, sort] of queries) {
      const request = { type: "search", query, filters, sort } as const;
      const a = await lazy.call<SearchResult>(request), b = await full.call<SearchResult>(request);
      expect(a.hits, query).toEqual(b.hits);
      expect(a).not.toHaveProperty("contentPending");
      expect(await lazy.call({ type: "findPages", query }), query).toEqual(await full.call({ type: "findPages", query }));
    }
    expect(await lazy.call({ type: "command", command: { op: "storeInfo" } })).toMatchObject({ partial: true, fullLoads: [] });
  };
  const titleHits = async (query: string) => {
    const req = { type: "findPages", query } as const;
    const hits = await lazy.call<{ id: string }[]>(req);
    expect(hits).toEqual(await full.call(req));
    return hits.map((h) => h.id);
  };
  const mutate = (fn: Parameters<typeof lazy.store.transact>[1]) => {
    for (const { store } of [lazy, full]) store.transact("t", fn);
  };
  try {
    expect(await titleHits("Northern Lights")).toEqual(["inside"]);
    expect(await titleHits("Silent Archive")).toEqual(["nested"]);
    const early = await lazy.call<SearchResult>({ type: "search", query: "ancestorquartz", early: true });
    expect(early).toMatchObject({ hits: [], contentPending: true });
    const complete = await full.call<SearchResult>({ type: "search", query: "ancestorquartz", early: true });
    expect(complete).not.toHaveProperty("contentPending");
    expect(complete.hits).toMatchObject([{ pageID: "home", blockID: "toggle", snippet: "ancestorquartz" }]);
    expect((await lazy.call<SearchResult>({ type: "search", query: "2468" })).hits).toMatchObject([{ pageID: "row", task: true }]);
    expect((await lazy.call<SearchResult>({ type: "search", query: "Verde" })).hits).toMatchObject([{ pageID: "row" }]);
    expect((await lazy.call<SearchResult>({ type: "search", query: "nortern" })).hits[0]).toMatchObject({ pageID: "inside", approx: true });
    expect((await lazy.call<SearchResult>({ type: "search", query: "harbor cirrus" })).hits).toMatchObject([{ pageID: "inside", blockID: "first" }]);
    await parity();

    mutate(tx => tx.put(block("new", "page", "b:spare", "New Cabin")));
    expect(await titleHits("New Cabin")).toEqual(["new"]);
    mutate(tx => tx.update("inside", b => { b.parent = "b:spare"; }));
    expect(await titleHits("Northern Lights")).toEqual(["inside"]);
    mutate(tx => tx.update("toggle", b => { b.trashedAt = 12; }));
    expect(await titleHits("Silent Archive")).toEqual([]);
    mutate(tx => tx.update("toggle", b => { delete b.trashedAt; }));
    expect(await titleHits("Silent Archive")).toEqual(["nested"]);
    mutate(tx => tx.update("inside", b => { b.parent = "w"; }));
    mutate(tx => tx.remove("block:spare"));
    expect(await titleHits("New Cabin")).toEqual([]);
    expect(await titleHits("Northern Lights")).toEqual(["inside"]);
    mutate(tx => tx.update("switch", b => { b.type = "page"; }));
    expect(await titleHits("Convertible Ledger")).toEqual(["switch"]);
    mutate(tx => tx.update("switch", b => { b.type = "text"; }));
    expect(await titleHits("Convertible Ledger")).toEqual([]);
    mutate(tx => {
      tx.put({ ...database, data: { ...database.data, title: "Marzipan Inventory" } });
      tx.update("row", b => { b.values!.amount = { number: { _0: 8080 } }; });
    });
    expect(await titleHits("Marzipan")).toEqual(["db"]);
    expect((await lazy.call<SearchResult>({ type: "search", query: "8080" })).hits).toMatchObject([{ pageID: "row" }]);
    await parity();
  } finally { lazy.host.stop(); full.host.stop(); }
}, 20_000);

it("hält beim Tippen nur Titel, Zeilenwerte und benötigte Vorfahren", async () => {
  const { host, store } = await open(true);
  try {
    const indexes = new SearchIndexes(store);
    store.observe(change => indexes.note(change));
    expect(indexes.titles().run("2468", { extended: true })?.map(h => h.pageID)).toEqual(["row"]);
    expect(indexes.titles().run("ancestorquartz", { extended: true })).toEqual([]);
    const size = indexes.titles().blocks.size;
    for (let i = 0; i < 10; i++) store.transact("t", tx => tx.update(`filler-${i}`, b => { b.text = "typingjustnow"; }));
    store.transact("t", tx => tx.update("toggle", b => { b.text = "typingjustnow"; }));
    expect(indexes.titles().blocks.size).toBe(size);
    expect(indexes.titles().run("typingjustnow", { extended: true })).toEqual([]);
    store.transact("t", tx => {
      tx.put({ ...database, data: { ...database.data, title: "Flight Inventory", properties: [
        { id: "choice", name: "Color", type: "select", options: [{ id: "green", name: "Olivine", color: "green" }] },
      ] } });
      tx.update("row", b => { b.values!.amount = { number: { _0: 8080 } }; });
    });
    expect(indexes.titles().run("Olivine 8080", { extended: true })?.map(h => h.pageID)).toEqual(["row"]);
  } finally { host.stop(); }
});

it.each([false, true])("übernimmt Löschungen und Änderungen ab der ersten Scan-Portion (Export: %s)", async (complete) => {
  const lazy = await open(true), full = await open(false);
  try {
    const indexes = new SearchIndexes(lazy.store);
    lazy.store.observe(change => indexes.note(change));
    expect(indexes.contentStep()).toBe(false);
    for (const { store } of [lazy, full]) store.transact("t", tx => {
      tx.remove("block:first");
      tx.update("later", b => { b.text = "fomalhaut"; });
      tx.put(block("added", "text", "b:home", "serendipity"));
    });
    if (complete) lazy.store.ensureComplete("test export");
    for (const query of ["harbor", "zeppelin", "fomalhaut", "serendipity"]) {
      expect(indexes.content().run(query, { extended: true })).toEqual(full.host.searchIndex().run(query, { extended: true }));
    }
    expect(indexes.content().run("harbor")).toEqual([]);
    expect(lazy.store.isPartial).toBe(!complete);
  } finally { lazy.host.stop(); full.host.stop(); }
});
