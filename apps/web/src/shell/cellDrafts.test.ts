// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { createDatabase, MemoryPersistence, setValue, plainText, pv, valueCase, WorkspaceStore } from "@based/core";
import { beforeEach, expect, it, vi } from "vitest";
import type { StoreClient } from "../worker/client.js";
import { cellDrafts, openCells, restoreCells } from "./cellDrafts.js";

function setup() {
  const store = new WorkspaceStore({ persistence: new MemoryPersistence([]), node: "test" });
  const made = createDatabase(store, { parent: "w", title: "Notes", sampleRows: 1, undoable: false });
  const db = structuredClone(store.databases.get(made.databaseID)!);
  db.properties = [...db.properties.filter((p) => p.type === "title"), { id: "a", name: "Alpha", type: "text" }];
  store.transact("schema", (tx) => tx.put({ kind: "database", data: db }), { undoable: false });
  const row = store.children("d:" + db.id)[0]!;
  // Wie im Worker: Die Seite einer Zeile kennt ihre Datenbank erst, wenn man sie holt.
  const known = store.databases.get(db.id)!, databases = store.databases as Map<string, typeof known>;
  databases.delete(db.id);
  const command = vi.fn(async () => "page"), showNotice = vi.fn(), close = vi.fn();
  const client = {
    openPage: async (id: string) => { if (!store.blocks.has(id)) throw new Error("gone"); return { store, close }; },
    relationTarget: async (_page: string, id: string) => { databases.set(id, known); return true; },
    command, showNotice, settled: async () => undefined,
  } as unknown as StoreClient;
  return { store, row, client, command, showNotice, close, value: () => { const v = valueCase(store.blocks.get(row)?.values?.a)?.[1]; return v === undefined ? undefined : plainText(v as never); } };
}
beforeEach(() => sessionStorage.clear());

it("writes the text of a cell that was open at the end into its cell, once", async () => {
  const s = setup();
  cellDrafts.keep(s.row, "a", "", "a long text");
  await restoreCells(s.client, openCells(false));
  expect([s.value(), openCells(false), s.close.mock.calls.length, s.command.mock.calls.length]).toEqual(["a long text", [], 1, 0]);
});

it("overwrites nothing newer: the text goes to a new page and the notice says where, also when the row is gone", async () => {
  const s = setup();
  cellDrafts.keep(s.row, "a", "", "typed before the end");
  cellDrafts.keep("no-row", "a", "", "another one");
  setValue(s.store, s.row, "a", pv("text", "newer"));
  await restoreCells(s.client, openCells(false));
  expect(s.value()).toBe("newer");
  expect(s.command.mock.calls.map((c) => (c as unknown as [{ text: string }])[0].text).sort()).toEqual(["another one", "typed before the end"]);
  expect(s.showNotice.mock.calls).toEqual([["A table cell changed before your text was saved. Your texts are in 2 new pages in Private."]]);
  expect(openCells(false)).toEqual([]);
});

it("keeps nothing of a closed or unchanged cell, and leaves an open one to the tab this one was copied from", async () => {
  cellDrafts.keep("r", "a", "old", "old and new"); cellDrafts.drop("r", "a");
  cellDrafts.keep("r", "a", "old", "old");
  expect(openCells(false)).toEqual([]);
  cellDrafts.keep("r", "a", "old", "old and new");
  expect(openCells(true)).toEqual([]);
  expect(openCells(false)).toEqual([]);
});

/** Wie im Store-Client: ein Zustand, der sich ändert, und eine Runde auf Verlangen. */
function withServer(s: ReturnType<typeof setup>, state: string) {
  const heard = new Set<() => void>(), status = { state };
  const set = (next: string) => { status.state = next; for (const f of [...heard]) f(); };
  const syncNow = vi.fn(async () => true);
  Object.assign(s.client, { getState: () => ({ status }), subscribe: (f: () => void) => { heard.add(f); return () => heard.delete(f); }, syncNow });
  return { set, syncNow };
}

it("with a server, waits for the first sync: a newer value from another device stays", async () => {
  vi.useFakeTimers();
  try {
    const s = setup(), server = withServer(s, "offline");
    setValue(s.store, s.row, "a", pv("text", "price 100"));
    cellDrafts.keep(s.row, "a", "price 100", "price 100 plus tax");
    const done = restoreCells(s.client, openCells(false), true);
    await vi.advanceTimersByTimeAsync(6000);
    expect(s.value()).toBe("price 100");
    expect(s.showNotice.mock.calls).toEqual([["“price 100 plus tax” isn’t in its table cell yet. Based adds it after the next sync."]]);
    setValue(s.store, s.row, "a", pv("text", "price 250"));
    server.set("synced");
    vi.useRealTimers();
    await done;
    expect([s.value(), s.command.mock.calls.length]).toEqual(["price 250", 1]);
  } finally { vi.useRealTimers(); }
});

it("a sync from before this start does not count", async () => {
  const s = setup(), server = withServer(s, "synced");
  server.syncNow.mockImplementation(async () => { server.set("offline"); return true; });
  cellDrafts.keep(s.row, "a", "", "typed");
  const done = restoreCells(s.client, openCells(false), true);
  await new Promise((r) => setTimeout(r, 20));
  expect(s.value()).toBeUndefined();
  server.set("synced");
  await done;
  expect([s.value(), openCells(false)]).toEqual(["typed", []]);
});

it("while it waits, opening the same cell does not take the text away, also not over two starts", async () => {
  const s = setup();
  cellDrafts.keep(s.row, "a", "", "first");
  openCells(false, 1);
  cellDrafts.keep(s.row, "a", "", "second"); cellDrafts.drop(s.row, "a");
  cellDrafts.keep(s.row, "a", "", "third");
  const left = openCells(false, 2);
  expect(left).toHaveLength(2);
  await restoreCells(s.client, left);
  expect(s.value()).toBe("first");
  expect(s.command.mock.calls.map((c) => (c as unknown as [{ text: string }])[0].text)).toEqual(["third"]);
});
