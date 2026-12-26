// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Tippen darf nicht mit der Zahl der Blöcke teurer werden. Ohne Uhr: gezählt wird, wen eine Änderung weckt und wie oft
// die Gliederung die Seite durchläuft; ein Zufallslauf prüft, dass dabei niemand vergessen wird.
import { describe, expect, it } from "vitest";
import { blockCommands as cmd, createPage, headingOutline, MemoryPersistence, WorkspaceStore, type Block } from "@based/core";
import { BlockSubs } from "../src/blocks/blockSubs.js";
import { HostRenders } from "../src/blocks/hostRenders.js";
import { OutlineHeadings } from "../src/ui/outlineHeadings.js";

function page(n: number, type: (i: number) => string = () => "text") {
  const store = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" });
  const id = createPage(store, { title: "Big" });
  const now = store.now();
  store.transact("t", (tx) => {
    for (let i = 0; i < n; i++) tx.put({ kind: "block", data: { id: "b" + i, type: type(i), parent: "b:" + id, sk: "a" + (10_000 + i) + "5", text: "Line " + i, createdAt: now, updatedAt: now } as Block });
  });
  return { store, id };
}

/** Wie der Editor: je Block ein Abo auf ihn und eines auf seine Kinder. `log` sammelt, wer geweckt wurde. */
function watchAll(store: WorkspaceStore, ids: string[]) {
  const subs = new BlockSubs(store), log: string[] = [], offs: (() => void)[] = [];
  for (const id of ids) {
    offs.push(subs.onBlock(id, () => log.push("self " + id)));
    offs.push(subs.onKids(id, () => log.push("kids " + id)));
  }
  return { log, close: () => offs.forEach((f) => f()) };
}

describe("Abos je Block", () => {
  it("eine Taste weckt auf 2 000 Blöcken nur den Block, in dem getippt wird", () => {
    const { store, id } = page(2000);
    const w = watchAll(store, [id, ...store.children("b:" + id)]);
    cmd.replaceText(store, { blockId: "b1000", from: 2, to: 2 }, "x");
    expect(w.log).toEqual(["self b1000"]);
    w.log.length = 0;
    store.undo();
    expect(w.log).toEqual(["self b1000"]);
  });

  it("Enter, Löschen, Typwechsel und Papierkorb wecken die Liste, in der der Block steht", () => {
    const { store, id } = page(20);
    const w = watchAll(store, [id, ...store.children("b:" + id)]);
    const wakes = (f: () => void) => { w.log.length = 0; f(); return [...w.log].sort(); };
    expect(wakes(() => cmd.splitBlock(store, "b3", 2))).toEqual(["kids " + id, "self b3"]);
    expect(wakes(() => store.transact("x", (tx) => tx.remove("block:b5")))).toEqual(["kids " + id, "self b5"]);
    expect(wakes(() => store.transact("x", (tx) => tx.update("b6", (b) => { b.type = "numberedList"; })))).toEqual(["kids " + id, "self b6"]);
    expect(wakes(() => store.transact("x", (tx) => tx.update("b7", (b) => { b.trashedAt = store.now(); })))).toEqual(["kids " + id, "self b7"]);
    expect(wakes(() => store.transact("x", (tx) => tx.update("b9", (b) => { b.parent = "b:b8"; })))).toEqual(["kids " + id, "kids b8", "self b9"].sort());
  });

  it("ein gelöschter Block, der an derselben Stelle zurückkommt, weckt die Liste wieder", () => {
    const { store, id } = page(5);
    const w = watchAll(store, [id, ...store.children("b:" + id)]);
    store.transact("x", (tx) => tx.remove("block:b2"));
    w.log.length = 0;
    store.undo();
    expect([...w.log].sort()).toEqual(["kids " + id, "self b2"]);
  });

  it("ein entfernter Block ohne eigenes Abo (zugeklappter Toggle) weckt die Liste seines Elternteils trotzdem", () => {
    const { store, id } = page(5);
    store.transact("x", (tx) => tx.update("b4", (b) => { b.parent = "b:b3"; }));
    const w = watchAll(store, [id, "b0", "b1", "b2", "b3"]);
    store.transact("x", (tx) => tx.remove("block:b4"));
    expect(w.log).toContain("kids b3");
  });

  it("nach dem Abmelden hört niemand mehr am Store", () => {
    const { store, id } = page(5);
    const before = (store as unknown as { observers: Set<unknown> }).observers.size;
    const w = watchAll(store, [id, "b0", "b1"]);
    expect((store as unknown as { observers: Set<unknown> }).observers.size).toBe(before + 1);
    w.close();
    expect((store as unknown as { observers: Set<unknown> }).observers.size).toBe(before);
    cmd.replaceText(store, { blockId: "b0", from: 0, to: 0 }, "x");
    expect(w.log).toEqual([]);
  });
});

describe("Gliederung", () => {
  it("was sich zwischen dem ersten Zeichnen und dem Abo ändert, geht nicht verloren", () => {
    const { store, id } = page(20, (i) => (i % 5 === 0 ? "heading2" : "text"));
    const o = new OutlineHeadings(store, id);
    o.get();
    cmd.replaceText(store, { blockId: "b5", from: 0, to: 0 }, "New ");
    const off = o.subscribe(() => undefined);
    expect(o.get()[1]!.title).toBe("New Line 5");
    off();
  });

  it("Tippen im Text läuft nicht über die Seite, in einer Überschrift schon", () => {
    const { store, id } = page(500, (i) => (i % 50 === 0 ? "heading2" : "text"));
    const o = new OutlineHeadings(store, id);
    const off = o.subscribe(() => undefined);
    const first = o.get();
    expect([first.length, o.walks]).toEqual([10, 1]);
    for (const ch of "hello") cmd.replaceText(store, { blockId: "b77", from: 0, to: 0 }, ch);
    expect(o.get()).toBe(first);
    expect(o.walks).toBe(1);
    cmd.replaceText(store, { blockId: "b50", from: 0, to: 0 }, "New ");
    expect(o.get()[1]!.title).toBe("New Line 50");
    expect(o.walks).toBe(2);
    // Enter in einem Absatz: neu gelaufen, aber dieselbe Liste (nichts zeichnet neu)
    const same = o.get();
    cmd.splitBlock(store, "b77", 3);
    expect(o.get()).toBe(same);
    off();
  });
});

describe("Zufallslauf: niemand wird vergessen", () => {
  it("jede sichtbare Änderung weckt ihren Leser, die Gliederung stimmt immer", () => {
    let seed = 7;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    const { store, id } = page(40, (i) => (["text", "heading1", "toggle", "numberedList", "heading3"][i % 5]!));
    const subs = new BlockSubs(store);
    const outline = new OutlineHeadings(store, id);
    outline.subscribe(() => undefined);
    outline.get();
    const kidsKey = (x: string) => store.children("b:" + x).map((k) => { const b = store.blocks.get(k)!; return b.trashedAt === undefined ? k + b.type : ""; }).join();
    const woken = new Set<string>();
    const live = new Map<string, () => void>();
    const watch = () => {
      for (const x of [id, ...store.descendants(id)]) if (!live.has(x) && rnd(4) > 0) {
        const a = subs.onBlock(x, () => woken.add("self " + x)), b = subs.onKids(x, () => woken.add("kids " + x));
        live.set(x, () => { a(); b(); });
      }
    };
    watch();
    const any = () => { const all = store.descendants(id); return all[rnd(all.length)]!; };
    for (let n = 0; n < 600; n++) {
      const before = new Map([...live.keys()].map((x) => [x, [store.blocks.get(x), kidsKey(x)] as const]));
      woken.clear();
      const x = any(), op = rnd(9);
      if (op === 0) store.transact("t", (tx) => { for (const k of [...store.descendants(x), x]) tx.remove(`block:${k}`); });
      else if (op === 1) store.transact("t", (tx) => tx.update(x, (b) => { if (b.trashedAt === undefined) b.trashedAt = 1; else delete b.trashedAt; }));
      else if (op === 2) { const to = any(); if (to !== x && !store.descendants(x).includes(to)) store.transact("t", (tx) => tx.update(x, (b) => { b.parent = "b:" + to; })); }
      else if (op === 3) store.transact("t", (tx) => tx.update(x, (b) => { b.type = ["text", "heading2", "toggle"][rnd(3)]!; }));
      else if (op === 4) store.undo();
      else if (op === 5) store.redo();
      else if (op === 6) store.transact("t", (tx) => { for (let i = 0; i < 3; i++) tx.put({ kind: "block", data: { id: `n${n}-${i}`, type: "heading2", parent: "b:" + (rnd(2) ? id : x), sk: "a" + rnd(9) + "5", text: "New", createdAt: 1, updatedAt: 1 } as Block }); });
      else store.transact("t", (tx) => tx.update(x, (b) => { b.text = "T" + n; }));
      for (const [k, [b, kids]] of before) {
        if (JSON.stringify(store.blocks.get(k)) !== JSON.stringify(b)) expect(woken, `${n}: ${op}`).toContain("self " + k);
        if (kidsKey(k) !== kids) expect(woken, `${n}: ${op}`).toContain("kids " + k);
      }
      expect(outline.get(), `${n}: ${op}`).toEqual(headingOutline(store, id));
      if (rnd(5) === 0) for (const [k, off] of [...live]) if (rnd(3) === 0) { off(); live.delete(k); }
      watch();
    }
  });
});

it("HostRenders meldet neue props der Hülle, nicht das erste Zeichnen und nicht dieselben props", () => {
  const h = new HostRenders(), p = {}, q = {};
  let n = 0;
  h.subscribe(() => { n += 1; });
  h.drawn(p); h.drawn(p);
  expect([n, h.get()]).toEqual([0, 0]);
  h.drawn(q); h.drawn(q);
  expect([n, h.get()]).toEqual([1, 1]);
});
