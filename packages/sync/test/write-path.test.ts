// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Der Schreibweg in die Datei: eine Zeile und ein Log-Eintrag je Record, keine unnötigen Schreibzugriffe, und die
// Abkürzung „keine Löschungen im Log“ darf nie eine Löschung übersehen.
import { describe, expect, it } from "vitest";
import type { RecordKeyString, Stamp, WireRecord } from "@based/core";
import { SqlitePersistence, type SqlDatabase } from "../src/index.js";
import { openNodeDatabase } from "../src/drivers/node.js";
import { openWasmDatabase } from "../src/drivers/wasm.js";

const stamp = (millis: number): Stamp => ({ millis, counter: 0, node: "dev" });
const block = (id: string, text: string, millis = 1): WireRecord =>
  ({ kind: "block", data: { id, type: "text", parent: "w", sk: id, text, createdAt: 0, updatedAt: 0, stamp: stamp(millis) } }) as WireRecord;
const key = (id: string) => `block:${id}` as RecordKeyString;
const none = new Map<RecordKeyString, Stamp>();

/** Zählt Schreibzugriffe; `fail` lässt passende scheitern. */
function watch(db: SqlDatabase) {
  const seen = { writes: [] as string[], fail: undefined as ((sql: string, params: unknown[]) => boolean) | undefined };
  const run = db.run.bind(db);
  db.run = (sql, params) => {
    if (seen.fail?.(sql, params ?? [])) throw new Error("disk I/O error");
    seen.writes.push(sql);
    run(sql, params);
  };
  return seen;
}

for (const [name, open] of [["node", async () => openNodeDatabase()], ["wasm", () => openWasmDatabase()]] as const) {
  describe(`Schreibweg (${name})`, () => {
    it("sucht wartende Änderungen hinter dem Push-Cursor, nicht über alle Blöcke", async () => {
      const db = await open();
      const p = new SqlitePersistence(db);
      p.setMeta("sync.v2.server", "http://server");
      p.write([block("a", "1"), block("b", "1"), block("c", "1")], [], none, false);
      p.write([block("b", "2")], [], none, true);
      p.write([block("c", "2")], [], none, true);
      const asked: string[] = [], all = db.all.bind(db);
      db.all = (sql, params) => { asked.push(sql); return all(sql, params); };
      expect(p.waitingEdits(0)).toEqual(["b", "c"]);
      expect(p.waitingEdits(4)).toEqual(["c"]);
      expect(p.waitingEdits(5)).toEqual([]);
      const sql = asked.find((x) => x.includes("FROM changes"))!;
      expect(all(`EXPLAIN QUERY PLAN ${sql}`, [0]).map((r) => r.detail).join()).toMatch(/SEARCH changes USING INTEGER PRIMARY KEY/);
    });

    it("ändert Zeilen an ihrem Platz und führt je Record einen Log-Eintrag mit neuer Nummer", async () => {
      const db = await open();
      const p = new SqlitePersistence(db);
      p.write([block("a", "1"), block("b", "1"), block("c", "1")], [], none, true);
      p.write([block("a", "2")], [], none, false);
      expect(db.all("SELECT id FROM records ORDER BY rowid").map((r) => r.id)).toEqual(["a", "b", "c"]);
      expect(p.loadAll().find((r) => r.data.id === "a")!.data).toMatchObject({ text: "2" });
      expect(p.changes(0, 10)).toMatchObject([{ seq: 2, key: key("b"), local: true }, { seq: 3, key: key("c") }, { seq: 4, key: key("a"), local: false, deleted: false }]);

      p.write([], [key("c")], new Map([[key("c"), stamp(5)]]), true);
      p.raiseTombstones(new Map([[key("c"), stamp(9)]]), false);
      expect(p.tombstone(key("c"))).toEqual(stamp(9));
      expect(p.changes(0, 10).map((e) => [e.seq, e.key, e.deleted])).toEqual([[2, key("b"), false], [4, key("a"), false], [6, key("c"), true]]);

      p.write([block("c", "zurück", 10)], [], none, true);
      expect(p.tombstone(key("c"))).toBeUndefined();
      expect(p.changes(0, 10).map((e) => e.seq)).toEqual([2, 4, 7]);
      db.close();
    });

    it("schreibt gleiche Meta-Werte nicht noch einmal, mehrere zusammen ganz oder gar nicht", async () => {
      const db = await open();
      const p = new SqlitePersistence(db);
      const seen = watch(db);
      p.setMeta("a", "1");
      p.setMeta("a", "1");
      p.setMeta("fehlt", undefined);
      expect(seen.writes).toHaveLength(1);
      p.setMetas({ a: "1", fehlt: undefined });
      expect(seen.writes).toHaveLength(1);

      seen.fail = (_sql, params) => params[0] === "b";
      expect(() => p.setMetas({ a: "2", b: "2" })).toThrow(/disk I\/O error/);
      expect([p.meta("a"), p.meta("b")]).toEqual(["1", undefined]);
      seen.fail = undefined;
      p.setMetas({ a: undefined, b: "2" });
      expect([p.meta("a"), p.meta("b")]).toEqual([undefined, "2"]);
      db.close();
    });

    it("findet eine Löschung auch nach vielen Fragen ohne Treffer", async () => {
      const db = await open();
      const p = new SqlitePersistence(db);
      p.write([block("a", "1"), block("b", "1"), block("c", "1")], [], none, true);
      const ask = () => { for (let i = 0; i < 1100; i++) expect(p.tombstone(key("x" + i))).toBeUndefined(); };
      ask();
      p.write([], [key("a")], new Map([[key("a"), stamp(5)]]), true);
      expect(p.tombstone(key("a"))).toEqual(stamp(5));
      // ein neuer Start sieht die Löschung aus der Datei
      const again = new SqlitePersistence(db);
      for (let i = 0; i < 1100; i++) again.tombstone(key("x" + i));
      expect(again.tombstone(key("a"))).toEqual(stamp(5));

      const late = new SqlitePersistence(await open());
      for (let i = 0; i < 1100; i++) late.tombstone(key("x" + i));
      late.raiseTombstones(new Map([[key("nie gesehen"), stamp(7)]]), true);
      expect(late.tombstone(key("nie gesehen"))).toEqual(stamp(7));
      late.db.close();
      db.close();
    });
  });
}
