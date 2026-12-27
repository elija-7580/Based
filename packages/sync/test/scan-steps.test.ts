// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Durchläufe über alle Blöcke in Stücken: Zwischen zwei Stücken wird geschrieben, gelöscht und nachgeladen, und am Ende
// steht trotzdem dasselbe da wie nach einer Rechnung über den ganzen Workspace. Voll geladen und mit „Fast start“.
import { describe, expect, it } from "vitest";
import { backlinksTo, buildPageGraph, heldBacklinks, heldLinks, heldMeetings, isPageLike, keysBetween, meetingBlocks, pageGraphSteps, prepareScans, runAtOnce, WorkspaceStore, type Block, type WireRecord } from "@based/core";
import { openWorkspace, SqlitePersistence } from "../src/index.js";
import { openNodeDatabase } from "../src/drivers/node.js";

function rng(seed: number) {
  let s = seed >>> 0;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}
const PAGES = 60, PER = 40;
const mention = (id: string) => [{ t: "see " }, { mention: { page: { _0: id } } }] as unknown as NonNullable<Block["text"]>;

function records(rnd: () => number): WireRecord[] {
  const out: WireRecord[] = [];
  const put = (data: Partial<Block>) => out.push({ kind: "block", data: { createdAt: 0, updatedAt: 0, stamp: { millis: 5, counter: 0, node: "seed" }, ...data } as Block });
  const pages = keysBetween(PAGES, undefined, undefined), keys = keysBetween(PER, undefined, undefined);
  for (let p = 0; p < PAGES; p++) {
    put({ id: `P${p}`, type: "page", parent: "w", sk: pages[p]!, text: `Page ${p}` });
    for (let i = 0; i < PER; i++) {
      const r = rnd();
      put({ id: `P${p}-${i}`, type: r < 0.05 ? "meeting" : "text", parent: `b:P${p}`, sk: keys[i]!, text: r > 0.8 ? mention(`P${Math.floor(rnd() * PAGES)}`) : "Text" });
    }
  }
  return out;
}

function open(seed: number, lazy: boolean) {
  const rnd = rng(seed);
  const db = openNodeDatabase(":memory:");
  const p = new SqlitePersistence(db);
  p.write(records(rnd), [], new Map(), true);
  // Unlesbares und Lücken in den Zeilennummern
  db.run("INSERT INTO records(kind, id, data) VALUES('block', 'broken', ?)", [new TextEncoder().encode('{kaputt "meeting"')]);
  p.write([], ["block:P7-3", "block:P7-4"], new Map(), true);
  return { rnd, p, store: openWorkspace(db, { node: "dev", lazy, propertyRecords: false }).store };
}

let fresh = 0;
function change(s: WorkspaceStore, rnd: () => number) {
  const page = () => `P${Math.floor(rnd() * PAGES)}`;
  const id = `${page()}-${Math.floor(rnd() * PER)}`, r = rnd();
  if (r < 0.1) return s.undo();
  if (r < 0.15) return s.redo();
  s.transact("t", (tx) => {
    if (r < 0.3) tx.put({ kind: "block", data: { id: `N${fresh++}`, type: rnd() < 0.5 ? "meeting" : "text", parent: `b:${page()}`, sk: "z", text: mention(page()), createdAt: 0, updatedAt: 0 } as Block });
    else if (!s.blocks.get(id)) return;
    else if (r < 0.5) tx.remove(`block:${id}`);
    else if (r < 0.7) tx.update(id, (b) => { b.text = mention(page()); });
    else if (r < 0.85) tx.update(id, (b) => { b.text = "kein Verweis"; b.type = "text"; });
    else tx.update(id, (b) => { b.type = "meeting"; });
  });
}

/** Alles aus einem frisch geöffneten Store mit denselben Records: die Rechnung von Grund auf. */
function expectFresh(s: WorkspaceStore) {
  const clean = new WorkspaceStore({ persistence: s.persistence!, node: "check", lazy: false, propertyRecords: false });
  expect(meetingBlocks(s).map((b) => b.id).sort()).toEqual([...clean.blocks.values()].filter((b) => b.type === "meeting").map((b) => b.id).sort());
  let links = 0;
  for (const b of [...clean.blocks.values()].filter(isPageLike)) {
    const want = backlinksTo(clean, b.id).sort();
    links += want.length;
    expect(heldBacklinks(s, b.id).sort(), b.id).toEqual(want);
  }
  expect(links).toBeGreaterThan(100);
}

for (const lazy of [false, true]) {
  describe(`Durchlauf in Stücken, ${lazy ? "nach Bedarf" : "voll"} geladen`, () => {
    for (let seed = 1; seed <= 12; seed++) {
      it(`Änderungen zwischen den Stücken (Saat ${seed})`, () => {
        const { rnd, store: s } = open(seed, lazy);
        // Zwei Aufrufer teilen sich den Durchlauf; einer kommt später dazu und will noch mehr.
        const a = prepareScans(s, [heldLinks]), b = prepareScans(s, [heldLinks, heldMeetings]);
        let steps = 0;
        for (let doneA = false, doneB = false; !doneA || !doneB; steps++) {
          if (!doneA && rnd() < 0.5) doneA = a.next().done === true;
          if (!doneB && rnd() < 0.5) doneB = b.next().done === true;
          change(s, rnd);
          if (lazy && steps === 6 && seed % 3 === 0) s.loadMore(500);
        }
        expect(steps).toBeGreaterThan(5);
        expect(s.isPartial).toBe(lazy);
        expectFresh(s);
        for (let i = 0; i < 20; i++) change(s, rnd);
        expectFresh(s);
      });
    }

    it("wer nicht wartet, bekommt mitten im Durchlauf den fertigen Stand", () => {
      const { rnd, store: s } = open(99, lazy);
      const work = prepareScans(s, [heldLinks, heldMeetings]);
      work.next(); work.next();
      change(s, rnd);
      expectFresh(s);
      expect(runAtOnce(work)).toBeUndefined();
      expectFresh(s);
    });

    it("mitten im Durchlauf ganz geladen: nichts fehlt", () => {
      const { store: s } = open(5, lazy);
      const work = prepareScans(s, [heldLinks, heldMeetings]);
      work.next(); work.next();
      s.ensureComplete("test");
      runAtOnce(work);
      expectFresh(s);
    });

    it("Graph in Stücken: gleich wie am Stück; Löschen dazwischen stört nicht", () => {
      const { store: s } = open(7, lazy);
      const whole = buildPageGraph(s);
      expect(whole.edges.length).toBeGreaterThan(100);
      expect(runAtOnce(pageGraphSteps(s, heldLinks(s)!.index.linkingBlocks()))).toEqual(whole);
      const work = pageGraphSteps(s, heldLinks(s)!.index.linkingBlocks());
      work.next();
      s.transact("t", (tx) => { for (let i = 0; i < PER; i++) tx.remove(`block:P50-${i}`); tx.remove("block:P50"); });
      const ids = new Set(runAtOnce(work).nodes.map((n) => n.id));
      expect(ids.size).toBeGreaterThanOrEqual(PAGES - 1);
      expect(runAtOnce(pageGraphSteps(s)).nodes.some((n) => n.id === "P50")).toBe(false);
    });
  });
}

it("scanBlocksChunk findet über alle Stücke dasselbe wie scanBlocks", () => {
  const { p } = open(3, false);
  for (const [hints, opts] of [[['"meeting"'], {}], [["PAGE 1"], { ignoreCase: true }], [[], {}]] as const) {
    const all: string[] = [], parts: string[] = [];
    p.lazy.scanBlocks(hints, (b) => all.push(b.id), opts);
    for (let after: number | undefined = 0; after !== undefined;) {
      const r: { blocks: Block[]; next: number | undefined } = p.lazy.scanBlocksChunk!(after, 97, hints, opts);
      parts.push(...r.blocks.map((b) => b.id));
      after = r.next;
    }
    expect(parts.length).toBeGreaterThan(5);
    expect(parts.sort()).toEqual(all.sort());
  }
});

it("scheitert der Durchlauf, fängt der nächste von vorn an", () => {
  const { store: s, p } = open(4, true);
  const real = (s.persistence as SqlitePersistence).lazy;
  const chunk = real.scanBlocksChunk;
  let calls = 0;
  real.scanBlocksChunk = (...args) => { if (++calls === 3) throw new Error("disk"); return chunk!(...args); };
  expect(() => runAtOnce(prepareScans(s, [heldLinks, heldMeetings]))).toThrow("disk");
  s.transact("t", (tx) => tx.update("P1-1", (b) => { b.text = mention("P2"); }));
  expectFresh(s);
  expect(p).toBeTruthy();
});
