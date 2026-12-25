// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Der Suchindex rechnet mit einem Wörterbuch statt mit allen Texten (search/words.ts). Hier läuft er gegen die alte,
// lineare Suche (fixtures/search-linear.ts): zufällige Workspaces, zufällige Änderungen, viele Anfragen – jeder Treffer
// muss gleich sein, samt Reihenfolge, Punkten, Blocksprung und Ausschnitt.
import { describe, expect, it } from "vitest";
import {
  MemoryPersistence, prepareSearchIndex, pv, SearchIndex, WorkspaceStore,
  type Block, type Database, type RecordKeyString, type SearchDelta, type SearchFilters, type SearchHit, type SearchSort, type WireRecord,
} from "../src/index.js";
import { WordIndex } from "../src/search/words.js";
import { LinearSearchIndex } from "./fixtures/search-linear.js";

function random(seed: number) {
  let x = seed;
  const next = () => ((x = (Math.imul(x, 1_103_515_245) + 12_345) & 0x7fffffff) >>> 8);
  const int = (n: number) => next() % n;
  return { int, pick: <T>(list: readonly T[]): T => list[int(list.length)]!, chance: (percent: number) => int(100) < percent };
}
type Random = ReturnType<typeof random>;

// Absichtlich enges Vokabular mit gemeinsamen Teilen, Akzenten, Sonderzeichen, Ziffern, CJK und Zeichen jenseits der BMP.
const WORDS = ["budget", "Budgets", "launch", "Relaunch", "pre-launch", "review", "Überblick", "straße", "STRASSE", "Café", "cafe", "notiz", "notizen", "rechnung", "Rechnungen", "a", "an", "plan", "planung",
  "Q3", "2026", "42", "4.2", "c++", "node.js", "x@y.de", "https://based.app/a/b?c=1", "日本語", "日本", "𝒜lpha", "😀", "—", "sync", "architecture", "roadmap", "collection", "collected", "teh", "the"];
const QUERIES = ["b", "a", "p", "4", "pl", "bu", "budget", "budgets", "udge", "launch", "aunc", "pre-launch", "launch pre", "budget launch", "launch review plan", "überblick", "UBERBLICK", "strasse", "straße", "café", "cafe notiz",
  "rechnugn", "budegt", "roadmpa", "budegt lanch", "rechnungsplan", "collecting", "syncarchitecture", "roadmapsync", "launchreview", "q3 2026", "2026", "4.2", ".2", "c++", "+", "node.js", "node js", "x@y", "https://based", "a/b?c", "日本", "本語", "𝒜l", "𝒜", "😀", "—", "- launch",
  "eth", "hte", "zzqx", "budget zzqx launch", "plan zzqx", "offen", "done offen", "budget offen", "17", "row 3", "datei", "datei.pdf budget", "task", "tasks budget", "  budget   plan ", "budget budget", "the plan of the budget", "\ud835", "ue", "n", "untitled"];

const stamp = { millis: 1, counter: 0, node: "x" };
const types = ["paragraph", "toDo", "heading1", "code", "image"];

class World {
  readonly blocks = new Map<string, Block>();
  readonly databases = new Map<string, Database>();
  private n = 0;
  constructor(readonly r: Random) {}

  text(max = 9): string { return Array.from({ length: this.r.int(max) }, () => this.r.pick(WORDS)).join(this.r.pick([" ", " ", " ", ", ", "-"])); }
  private pages() { return [...this.blocks.values()].filter((b) => b.type === "page" || b.type === "databasePage"); }
  private any() { return this.r.pick([...this.blocks.values()]); }
  private parent(): string {
    if (this.blocks.size === 0 || this.r.chance(15)) return "w";
    return this.r.chance(12) && this.databases.size ? "d:" + this.r.pick([...this.databases.keys()]) : "b:" + this.any().id;
  }

  block(): Block {
    const { r } = this, id = "k" + this.n++, parent = this.parent(), row = parent.startsWith("d:");
    const type = row || parent === "w" || r.chance(20) ? "page" : r.pick(types);
    const b = { id, type, parent, sk: "a" + r.int(6), text: this.rich(), createdAt: r.int(50) * 86_400, updatedAt: r.int(50) * 86_400, stamp, createdBy: r.pick(["me", "you"]) } as unknown as Block;
    if (row) b.values = this.values();
    if (type === "image") b.props = { asset: { id: "h", name: r.pick(["datei.pdf", "Budget 2026.png", "foto.jpg"]) }, ...(r.chance(50) ? { url: "https://based.app/" + r.pick(["plan", "review"]) } : {}) } as unknown as NonNullable<Block["props"]>;
    if (type === "page" && r.chance(4)) b.props = { isTemplate: true } as NonNullable<Block["props"]>;
    return b;
  }

  rich(): Block["text"] {
    if (this.r.chance(80) || this.blocks.size === 0) return this.text();
    return [{ t: this.text(3) + " " }, { t: "?", mention: { page: { _0: this.any().id } } }, { t: " " + this.text(2) }] as unknown as Block["text"];
  }

  values(): NonNullable<Block["values"]> {
    const { r } = this, v: Record<string, unknown> = {};
    if (r.chance(60)) v.note = pv("text", this.text(4));
    if (r.chance(60)) v.state = { select: { _0: r.pick(["o1", "o2"]) } };
    if (r.chance(40)) v.count = { number: { _0: r.int(60) } };
    if (r.chance(30) && this.blocks.size) v.rel = { relation: { _0: [this.any().id] } };
    return v as NonNullable<Block["values"]>;
  }

  database(): WireRecord[] {
    const id = "db" + this.n++, host = "k" + this.n++, { r } = this;
    const block = { id: host, type: r.pick(["databasePage", "databaseInline"]), parent: this.blocks.size && r.chance(60) ? "b:" + this.any().id : "w", sk: "b" + r.int(4), props: { databaseID: id }, createdAt: 0, updatedAt: r.int(50) * 86_400, stamp } as unknown as Block;
    const data = { id, blockID: host, title: r.pick(["Tasks", "Budget Plan", "Rechnungen"]), createdAt: 0, updatedAt: 0, stamp, properties: this.properties() } as unknown as Database;
    return [{ kind: "database", data }, { kind: "block", data: block }];
  }

  private properties() {
    return [{ id: "title", name: "Name", type: "title" }, { id: "note", name: "Note", type: "text" }, { id: "count", name: "Count", type: "number" }, { id: "rel", name: "Rel", type: "relation" },
      { id: "state", name: "State", type: "select", options: [{ id: "o1", name: this.r.pick(["Offen", "Planung"]) }, { id: "o2", name: "Done" }] }];
  }

  put(records: WireRecord[]) {
    for (const x of records) if (x.kind === "block") this.blocks.set(x.data.id, x.data); else if (x.kind === "database") this.databases.set(x.data.id, x.data);
  }

  /** Eine zufällige Änderung: tippen, anlegen, verschieben, Papierkorb, löschen, Datenbank ändern – auch mehrere auf einmal. */
  change(): SearchDelta {
    const { r } = this, upserts: WireRecord[] = [], deletions: RecordKeyString[] = [];
    for (let k = 1 + r.int(5); k > 0; k--) {
      const b = this.any(), edit = (patch: Partial<Block>) => { const next = { ...this.blocks.get(b.id)!, ...patch } as Block; for (const [key, v] of Object.entries(patch)) if (v === undefined) delete (next as unknown as Record<string, unknown>)[key]; upserts.push({ kind: "block", data: next }); };
      const what = r.int(13);
      if (what < 3) edit({ text: this.rich(), updatedAt: r.int(60) * 86_400 });
      else if (what < 5) upserts.push({ kind: "block", data: this.block() });
      else if (what === 5) edit({ sk: "a" + r.int(9) });
      else if (what === 6) { const to = this.parent(); if (!this.inside(to, b.id)) edit({ parent: to }); }
      else if (what === 7) edit({ trashedAt: 5 });
      else if (what === 8) { const t = [...this.blocks.values()].find((x) => x.trashedAt !== undefined); if (t) { const { trashedAt: _, ...rest } = t; upserts.push({ kind: "block", data: rest as Block }); } }
      else if (what === 9 && r.chance(40)) { deletions.push(`block:${b.id}`); this.blocks.delete(b.id); }
      else if (what === 10 && b.values) edit({ values: this.values() });
      else if (what === 11 && this.databases.size) {
        const d = r.pick([...this.databases.values()]);
        if (r.chance(15)) { deletions.push(`database:${d.id}`); this.databases.delete(d.id); }
        else upserts.push({ kind: "database", data: { ...d, ...(r.chance(50) ? { title: this.text(3) } : { properties: this.properties() as unknown as Database["properties"] }) } });
      } else if (what === 12 && r.chance(30)) upserts.push(...this.database());
      this.put(upserts);
    }
    // Gelöschtes nicht im selben Schritt wieder anlegen (der Index arbeitet erst alle Änderungen, dann alles Löschen ab).
    for (const key of deletions) { const id = key.slice(key.indexOf(":") + 1); if (key.startsWith("block:")) this.blocks.delete(id); else this.databases.delete(id); }
    return { upserts, deletions };
  }

  private inside(parent: string, id: string): boolean {
    for (let p = parent, n = 0; n < 200; n++) {
      if (p === "w") return false;
      const up = p.startsWith("b:") ? p.slice(2) : this.databases.get(p.slice(2))?.blockID;
      if (up === undefined) return false;
      if (up === id) return true;
      const b = this.blocks.get(up);
      if (!b) return false;
      p = b.parent;
    }
    return true;
  }
}

function world(r: Random, size: number): World {
  const w = new World(r);
  while (w.blocks.size < size) w.put(r.chance(3) ? w.database() : [{ kind: "block", data: w.block() }]);
  return w;
}

const records = (w: World): WireRecord[] => [...[...w.databases.values()].map((data) => ({ kind: "database", data }) as WireRecord), ...[...w.blocks.values()].map((data) => ({ kind: "block", data }) as WireRecord)];
const plain = (hits: SearchHit[] | undefined) => hits?.map((h) => ({ ...h }));

function options(r: Random, w: World) {
  const filters: SearchFilters = {};
  if (r.chance(15)) filters.titleOnly = true;
  if (r.chance(10)) filters.createdBy = "me";
  if (r.chance(10)) filters.editedAfter = 20 * 86_400;
  if (r.chance(10)) filters.editedBefore = 30 * 86_400;
  if (r.chance(10)) filters.inPage = r.pick([...w.blocks.keys()]);
  const sort: SearchSort = r.chance(70) ? "bestMatch" : r.pick(["lastEditedNewest", "lastEditedOldest", "createdNewest", "createdOldest"]);
  return { filters, sort, limit: r.pick([1, 5, 30, 50, 1000]), now: 60 * 86_400, extended: r.chance(75) };
}

/** Anfragen aus der Liste oder zufällig aus Wortstücken. */
function query(r: Random): string {
  if (r.chance(60)) return r.pick(QUERIES);
  return Array.from({ length: 1 + r.int(4) }, () => { const w = r.pick(WORDS), a = r.int(w.length); return r.chance(50) ? w : w.slice(a, a + 1 + r.int(8)); }).join(" ");
}

describe("Suche über das Wörterbuch = lineare Suche", () => {
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    it(`zufälliger Workspace ${seed}: Anfragen, Filter, Sortierungen, Änderungen`, () => {
      const r = random(seed * 7919), w = world(r, 60 + seed * 90);
      const fast = SearchIndex.fromRecords(records(w)), linear = LinearSearchIndex.fromRecords(records(w));
      const compare = (n: number, note: string) => {
        for (let i = 0; i < n; i++) {
          const q = query(r), o = options(r, w);
          expect(plain(fast.run(q, o)), `${note}: ${JSON.stringify(q)} ${JSON.stringify(o)}`).toEqual(plain(linear.run(q, o)));
        }
      };
      for (const q of QUERIES) for (const extended of [true, false]) expect(plain(fast.run(q, { extended, now: 0 })), q).toEqual(plain(linear.run(q, { extended, now: 0 })));
      for (let step = 0; step < 120; step++) {
        const delta = w.change();
        fast.apply(delta);
        linear.apply(delta);
        compare(5, `Schritt ${step}`);
      }
      expect(fast.entryCount).toBe(linear.entryCount);
      expect([...fast.contents].map((e) => [e.blockID, e.page, e.folded]).sort()).toEqual([...linear.contents].map((e) => [e.blockID, e.page, e.folded]).sort());
      for (const t of ["budegt", "rechnugn", "teh", "collecting", "lanch", "planugn"]) expect(fast.alternatives(t), t).toEqual(linear.alternatives(t));
      // Papierkorb und zurück für den größten Teilbaum, dann alles gegen einen Neuaufbau.
      const top = [...w.blocks.values()].filter((b) => b.parent === "w").slice(0, 5);
      for (const patch of [{ trashedAt: 9 }, {}]) {
        const upserts = top.map(({ trashedAt: _, ...b }) => ({ kind: "block", data: { ...b, ...patch } }) as WireRecord);
        w.put(upserts);
        fast.apply({ upserts, deletions: [] });
        linear.apply({ upserts, deletions: [] });
        compare(40, "Papierkorb");
      }
    });
  }

  it("aufgeräumte Nummern ändern nichts: viele Änderungen über der Grenze", () => {
    const r = random(99), w = world(r, 400);
    const fast = SearchIndex.fromRecords(records(w)), linear = LinearSearchIndex.fromRecords(records(w));
    const internal = fast as unknown as { texts: string[]; compact: () => void };
    let before = 0, compacted = 0;
    for (let round = 0; round < 60; round++) {
      const upserts = [...w.blocks.values()].map((b) => ({ kind: "block", data: { ...b, text: w.rich() } }) as WireRecord);
      w.put(upserts);
      before = internal.texts.length;
      fast.apply({ upserts, deletions: [] });
      linear.apply({ upserts, deletions: [] });
      if (internal.texts.length < before) compacted += 1;
      if (round % 6 === 0) for (let i = 0; i < 20; i++) { const q = query(r), o = options(r, w); expect(plain(fast.run(q, o)), q).toEqual(plain(linear.run(q, o))); }
    }
    expect(compacted).toBeGreaterThan(0);
    internal.compact();
    for (const q of QUERIES) expect(plain(fast.run(q, { extended: true, now: 0 })), q).toEqual(plain(linear.run(q, { extended: true, now: 0 })));
    const delta = w.change();
    fast.apply(delta);
    linear.apply(delta);
    for (const q of QUERIES) expect(plain(fast.run(q, { extended: true, now: 0 })), q).toEqual(plain(linear.run(q, { extended: true, now: 0 })));
  });

  it("Text geändert und Elternseite im selben Schritt in den Papierkorb: die Unterblöcke gehen mit", () => {
    const block = (id: string, type: string, parent: string, text: string, more = {}) => ({ kind: "block", data: { id, type, parent, sk: "a0", text, createdAt: 0, updatedAt: 0, stamp, ...more } }) as unknown as WireRecord;
    const index = SearchIndex.fromRecords([block("p", "page", "w", "Seite"), block("t", "toggle", "b:p", "auf"), block("in", "paragraph", "b:t", "versteckt")]);
    index.apply({ upserts: [block("t", "toggle", "b:p", "zu"), block("p", "page", "w", "Seite", { trashedAt: 1 })], deletions: [] });
    expect(index.run("versteckt", { extended: true })).toEqual([]);
    expect(index.entryCount).toBe(0);
  });

  it("in Portionen vorbereitet = am Stück gebaut, auch mit Änderungen dazwischen", () => {
    const r = random(7), w = world(r, 500);
    const store = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" });
    store.transact("seed", (tx) => { for (const x of records(w)) tx.put(x); });
    const p = prepareSearchIndex(store, 20);
    let steps = 0;
    while (!p.step()) {
      steps += 1;
      const b = r.pick([...store.blocks.values()]);
      if (steps % 3 === 0) store.transact("edit", (tx) => tx.update(b.id, (x) => { x.text = "zwischendurch " + steps; if (steps % 2 && x.type !== "page") x.parent = "w"; }));
      if (steps % 7 === 0) store.transact("neu", (tx) => tx.put({ kind: "block", data: { id: "neu" + steps, type: "page", parent: "w", sk: "z", text: "zwischendurch neu", createdAt: 0, updatedAt: 0 } }));
    }
    expect(steps).toBeGreaterThan(10);
    const index = p.finish(), fresh = SearchIndex.fromSource(store);
    // Zusatztexte behalten die Reihenfolge des Einarbeitens; ohne sie ist alles unabhängig vom Weg.
    for (const q of [...QUERIES, "zwischendurch"]) expect(plain(index.run(q, { now: 0, limit: 500 })), q).toEqual(plain(fresh.run(q, { now: 0, limit: 500 })));
    store.transact("danach", (tx) => tx.put({ kind: "block", data: { id: "spät", type: "page", parent: "w", sk: "z", text: "quokka", createdAt: 0, updatedAt: 0 } }));
    expect(index.run("quokka")?.[0]?.pageID).toBe("spät");
    // Wer nicht warten kann, bekommt ihn sofort fertig.
    const early = prepareSearchIndex(store, 20);
    early.step();
    expect(early.finish().run("quokka")?.[0]?.pageID).toBe("spät");
    early.dispose();
    p.dispose();
  });
});

describe("WordIndex", () => {
  it("findet Teilwörter wie `includes`, auch nach Vergessen, neuen Wörtern und Aufräumen", () => {
    const r = random(5), index = new WordIndex(), texts = new Map<number, string>();
    const word = () => Array.from({ length: 1 + r.int(6) }, () => r.pick(["a", "b", "ab", "ü", "9", "日", "𝒜"])).join("");
    let next = 0;
    const check = () => {
      for (let i = 0; i < 60; i++) {
        const part = word().slice(0, 1 + r.int(5));
        if (!/^[\p{L}\p{N}]+$/u.test(part)) continue;
        const bits = new Uint32Array((next + 31) >>> 5);
        index.mark(index.containing(part), bits);
        const got = [...texts.keys()].filter((e) => (bits[e >>> 5]! >>> (e & 31)) & 1);
        expect(got, part).toEqual([...texts].filter(([, t]) => t.includes(part)).map(([e]) => e));
      }
    };
    for (let round = 0; round < 25; round++) {
      for (let i = 0; i < 300; i++) { const t = Array.from({ length: r.int(6) }, word).join(r.pick([" ", "-", "😀"])); texts.set(next, t); index.add(next++, t); }
      for (const [e, t] of [...texts]) if (r.chance(35)) { texts.delete(e); index.forget(t); }
      check();
      if (round % 8 === 7) {
        const to = new Int32Array(next).fill(-1), kept = [...texts];
        texts.clear();
        next = 0;
        for (const [e, t] of kept) { to[e] = next; texts.set(next++, t); }
        index.compact(to);
        check();
      }
    }
  });
});
