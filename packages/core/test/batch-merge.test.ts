// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Große Merges sortieren lange Kinderlisten erst am Ende um (`Tx.batch`). Das Ergebnis muss dasselbe sein wie Eintrag
// für Eintrag: Vergleich mit einem Store, der dieselben Records einzeln bekommt (dort greift das Zurückstellen nie).
import { describe, expect, it } from "vitest";
import { compareStamps, keysBetween, MemoryPersistence, parseKey, recordKey, WorkspaceStore, type RecordKeyString, type Stamp, type StoreChange, type WireRecord } from "../src/index.js";

function random(seed: number) {
  let s = seed;
  return (n: number) => {
    s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
    return s % n;
  };
}

const PARENTS = ["d:big", "b:page", "w"];
const keys = keysBetween(6000, undefined, undefined);
const block = (id: string, parent: string, sk: string, millis: number, text = "t"): WireRecord => ({
  kind: "block", data: { id, type: "page", parent, sk, text, createdAt: 0, updatedAt: 0, stamp: { millis, counter: 0, node: "far" } },
});

/** Kinderlisten, wie sie nach den Blöcken selbst sein müssen – unabhängig vom Index gerechnet. */
function expected(s: WorkspaceStore, parent: string): string[] {
  return [...s.blocks.values()].filter((b) => b.parent === parent)
    .sort((a, b) => (a.sk !== b.sk ? (a.sk < b.sk ? -1 : 1) : a.id < b.id ? -1 : 1)).map((b) => b.id);
}
const checkIndex = (s: WorkspaceStore) => { for (const p of PARENTS) expect(s.children(p)).toEqual(expected(s, p)); };

const open = (lazy: boolean, persistence = new MemoryPersistence()) => new WorkspaceStore({ node: "here", persistence, lazy });

/** Ein Stapel wie von einem anderen Gerät: neu, geändert, verschoben, veraltet, gelöscht – auch derselbe Record zweimal. */
function page(rnd: (n: number) => number, ids: number, size: number, millis: number) {
  const records: WireRecord[] = [], deletions = new Map<RecordKeyString, Stamp>();
  for (let i = 0; i < size; i++) {
    const id = `r${rnd(ids)}`;
    records.push(block(id, PARENTS[rnd(10) < 7 ? 0 : 1 + rnd(2)]!, keys[rnd(keys.length)]!, millis - 500 + rnd(1000), `t${rnd(50)}`));
  }
  for (let i = 0; i < size / 8; i++) deletions.set(`block:r${rnd(ids)}`, { millis: millis - 500 + rnd(1000), counter: 0, node: "far" });
  return { records, deletions };
}

describe("Merge in großen Stapeln", () => {
  for (const lazy of [false, true]) {
    it(`gleich wie Eintrag für Eintrag${lazy ? " (Laden nach Bedarf)" : ""}`, () => {
      for (const seed of [1, 2, 3]) {
        const rnd = random(seed);
        const files = [new MemoryPersistence(), new MemoryPersistence()] as const;
        let [many, single] = [open(lazy, files[0]), open(lazy, files[1])];
        for (let round = 0; round < 6; round++) {
          const { records, deletions } = page(rnd, 5000, 2500, 10_000 * (round + 1));
          const stamps = new Map(deletions);
          const r = many.applyRemote(records, [...deletions.keys()], stamps);
          const stale: RecordKeyString[] = [], tombstoned = new Map<RecordKeyString, Stamp>();
          const one = (rs: WireRecord[], ds: RecordKeyString[]) => {
            const x = single.applyRemote(rs, ds, stamps);
            stale.push(...x.stale);
            for (const [k, s] of x.tombstoned) tombstoned.set(k, s);
          };
          for (const rec of records) one([rec], []);
          for (const k of deletions.keys()) one([], [k]);
          expect(r.stale).toEqual(stale);
          expect(r.tombstoned).toEqual(tombstoned);
          checkIndex(many);
          for (const p of PARENTS) expect(many.children(p)).toEqual(single.children(p));
          // neu öffnen: dieselben Records und Löschungen in der Datei
          if (round === 3) [many, single] = [open(lazy, files[0]), open(lazy, files[1])];
        }
        const dump = (s: WorkspaceStore) => new Map(s.allRecords().filter((x) => x.kind === "block").map((x) => [recordKey(x), x.data]));
        expect(dump(many)).toEqual(dump(single));
        expect(many.children("d:big").length).toBeGreaterThan(1024);
      }
    });
  }

  it("meldet Beobachtern dieselben Schlüssel, neuen und umgezogenen Blöcke wie aus Vorher/Nachher gerechnet", () => {
    const rnd = random(9);
    const s = open(false);
    const seen: StoreChange[] = [];
    s.observe((c) => seen.push(c));
    for (let round = 0; round < 4; round++) {
      const before = new Map([...s.blocks.values()].map((b) => [b.id, b]));
      const { records, deletions } = page(rnd, 3000, 2000, 10_000 * (round + 1));
      seen.length = 0;
      s.applyRemote(records, [...deletions.keys()], deletions);
      expect(seen).toHaveLength(1);
      const c = seen[0]!;
      expect(new Set(c.keys).size).toBe(c.keys.length);
      const id = (k: RecordKeyString) => parseKey(k).id;
      const changed = [...new Set([...before.keys(), ...s.blocks.keys()])].filter((x) => before.get(x) !== s.blocks.get(x));
      expect(c.keys.map(id).sort()).toEqual(changed.sort());
      expect([...(c.created ?? [])].map(id).sort()).toEqual(changed.filter((x) => !before.has(x)).sort());
      expect((c.moved ?? []).map(id).sort()).toEqual(changed.filter((x) => s.blocks.has(x) && before.has(x) && before.get(x)!.parent !== s.blocks.get(x)!.parent).sort());
      expect(c).toMatchObject({ origin: "remote", name: "Sync" });
      expect(c.notified).toBeUndefined();
    }
  });

  it("scheitert das Speichern, steht alles wieder wie vorher, auch die Reihenfolge", () => {
    const rnd = random(4);
    const file = new MemoryPersistence();
    const s = open(false, file);
    s.applyRemote(page(rnd, 5000, 4000, 10_000).records);
    const lists = PARENTS.map((p) => [...s.children(p)]);
    const blocks = new Map([...s.blocks.values()].map((b) => [b.id, b]));
    file.write = () => { throw new Error("disk full"); };
    const next = page(rnd, 5000, 3000, 20_000);
    expect(() => s.applyRemote(next.records, [...next.deletions.keys()], next.deletions)).toThrow(/disk full/);
    expect(PARENTS.map((p) => s.children(p))).toEqual(lists);
    expect(new Map([...s.blocks.values()].map((b) => [b.id, b]))).toEqual(blocks);
    checkIndex(s);
  });

  it("Undo und Redo eines großen Löschens und Umsortierens stellen die Reihenfolge her", () => {
    const s = open(false);
    s.applyRemote(Array.from({ length: 4000 }, (_, i) => block(`r${i}`, "d:big", keys[i]!, 1000 + i)));
    const start = [...s.children("d:big")];
    const rnd = random(5);
    s.transact("Sort and delete", (tx) => {
      for (let i = 0; i < 1500; i++) tx.update(`r${rnd(4000)}`, (b) => { b.sk = keys[4000 + rnd(2000)]!; });
      for (let i = 0; i < 1500; i++) tx.remove(`block:r${rnd(4000)}`);
    });
    const end = [...s.children("d:big")];
    checkIndex(s);
    s.undo();
    expect(s.children("d:big")).toEqual(start);
    s.redo();
    expect(s.children("d:big")).toEqual(end);
    checkIndex(s);
  });

  it("legt das Angekommene als eigene Kopie ab", () => {
    const s = open(false);
    const r = block("mine", "w", "a", 1000);
    s.applyRemote([r]);
    r.data.text = "changed by the caller";
    expect(s.blocks.get("mine")!.text).toBe("t");
  });

  it("fragt nur nach Löschungen, wenn die Datei welche hat", () => {
    const file = new MemoryPersistence();
    let asked = 0;
    const lookup = file.tombstone.bind(file);
    file.tombstone = (k) => { asked += 1; return lookup(k); };
    const s = open(false, file);
    s.applyRemote([block("a", "w", "a", 1000), block("b", "w", "b", 1000)]);
    expect(asked).toBe(0);
    s.applyRemote([], ["block:a"], new Map([["block:a", { millis: 5000, counter: 0, node: "far" }]]));
    const r = s.applyRemote([block("a", "w", "a", 4000)]);
    expect(asked).toBe(1);
    expect([...r.tombstoned.keys()]).toEqual(["block:a"]);
    expect(compareStamps(r.tombstoned.get("block:a")!, { millis: 5000, counter: 0, node: "far" })).toBe(0);
  });
});
