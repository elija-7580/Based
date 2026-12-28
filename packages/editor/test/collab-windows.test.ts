// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zwei Fenster eines Geräts auf derselben Seite, ohne Verbindung: Was in einem getippt wird, steht auch im Y.Doc des
// anderen, und keines schreibt den alten Text darüber. Das Zusammenspiel mit Netz und Server: live-text-soak.test.ts.
import { MemoryPersistence, plainText, WorkspaceStore, type Block, type WireRecord } from "@based/core";
import { afterEach, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { CollabBinder, type WindowMessage } from "../src/yjs/collab.js";
import { TEXTS, TextSession, type LiveText } from "../src/yjs/text-session.js";
import { MemoryYDocStore } from "../src/yjs/ydoc-store.js";

const blk = (id: string, type: string, parent: string, extra: Partial<Block> = {}): WireRecord => ({ kind: "block", data: { id, type, parent, sk: "a0", createdAt: 0, updatedAt: 0, ...extra } as Block });
afterEach(() => { vi.useRealTimers(); });

/** Server, der nur ein Y.Doc hat; `tell` erreicht alle anderen Fenster. */
function setup() {
  vi.useFakeTimers({ now: 1000 });
  const server = new Y.Doc();
  server.transact(() => { server.getMap("based").set("origin", "server"); const t = new Y.Text("list"); server.getMap<Y.Text>(TEXTS).set("t", t); });
  const heard = new Set<(m: WindowMessage) => void>();
  const window = async (node: string) => {
    let lost!: () => void, acked!: () => void, listen!: (m: WindowMessage) => void;
    const binder = new CollabBinder({
      docStore: new MemoryYDocStore(),
      windows: { post: (m) => { for (const f of heard) if (f !== listen) f(structuredClone(m)); }, onMessage: (fn) => { listen = fn; heard.add(fn); } },
      connect: (_name, doc) => {
        Y.applyUpdate(doc, Y.encodeStateAsUpdate(server));
        return { synced: Promise.resolve(), destroy: () => undefined, onLost: (fn) => { lost = fn; }, onAcked: (fn) => { acked = fn; },
          resume: async () => { Y.applyUpdate(server, Y.encodeStateAsUpdate(doc)); Y.applyUpdate(doc, Y.encodeStateAsUpdate(server)); } };
      },
    });
    const store = new WorkspaceStore({ persistence: new MemoryPersistence([blk("P", "page", "w:root"), blk("t", "text", "b:P", { text: "list" })]), node });
    const sent: { texts: readonly LiveText[]; confirmed: boolean }[] = [];
    const h = (await binder.open("P"))!, session = new TextSession(store, "P", { doc: h.doc, role: "device", onSent: (texts, confirmed) => sent.push({ texts, confirmed }) });
    h.onAcked?.(() => session.confirmed());
    return { store, binder, sent, lost: () => lost(), acked: () => acked(), text: () => plainText(store.blocks.get("t")!.text), type: (text: string) => store.transact("Typing", (tx) => tx.update("t", (b) => { b.text = text; })) };
  };
  return { server: () => server.getMap<Y.Text>(TEXTS).get("t")!.toString(), window };
}

it("ohne Verbindung: der Record aus dem anderen Fenster wird nicht mit altem Text überschrieben, und nach dem Abgleich steht nichts doppelt da", async () => {
  const s = setup(), a = await s.window("A"), b = await s.window("B");
  vi.advanceTimersByTime(1000);
  a.lost(); b.lost();
  a.type("list one");
  expect(b.text()).toBe("list one");
  b.store.applyRemote([a.store.record("block:t")!], []);
  expect(b.text()).toBe("list one");
  b.type("list one two");
  expect(a.text()).toBe("list one two");
  // Nichts davon hat der Server: Das andere Fenster darf es nicht als bestätigt melden
  expect([...a.sent, ...b.sent].filter((x) => x.confirmed)).toEqual([]);
  await a.binder.settle(false);
  await b.binder.settle(false);
  expect([s.server(), a.text(), b.text()]).toEqual(["list one two", "list one two", "list one two"]);
});

it("hatte ein Fenster beim Abbruch mehr vom Text als das andere, bekommt das andere den Rest", async () => {
  const s = setup(), a = await s.window("A");
  a.type("list one");
  const b = await s.window("B");
  expect(b.text()).toBe("list one");
});

it("ein Fenster, dessen Text inzwischen als Record beim Server ist, mischt ihn nicht in ein neu abgeglichenes", async () => {
  const s = setup(), a = await s.window("A");
  vi.advanceTimersByTime(1000);
  a.lost();
  a.type("list one");
  vi.advanceTimersByTime(1000);
  const b = await s.window("B");
  a.type("list one two");
  expect(b.text()).toBe("list");
});

it("ohne eigenen offenen Text gilt auch ein länger getrenntes Fenster: Neues geht an das verbundene", async () => {
  const s = setup(), a = await s.window("A");
  vi.advanceTimersByTime(1000);
  a.lost();
  vi.advanceTimersByTime(1000);
  const b = await s.window("B");
  a.type("list one");
  expect(b.text()).toBe("list one");
});
