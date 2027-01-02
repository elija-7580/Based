// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der neueste Stempel aller Löschungen: Jeder Start suchte ihn über das ganze Log (440 000 Löschungen: die Hälfte der
// Rechenzeit beim Öffnen). Jetzt steht in `meta`, bis wohin das Log schon durchgesehen ist. Der Wert muss derselbe sein.
import { recordKey, type RecordKeyString, type Stamp } from "@based/core";
import { describe, expect, it } from "vitest";
import { openWorkspace, SqlitePersistence } from "../src/index.js";
import { openNodeDatabase } from "../src/drivers/node.js";

const MANY = 1500, LATER = 1e9, KEY = "clock.deletions";
const stamp = (millis: number, counter = 0): Stamp => ({ millis, counter, node: "n1" });
const key = (id: string) => `block:${id}` as RecordKeyString;

function setup() {
  const db = openNodeDatabase(":memory:");
  const file = new SqlitePersistence(db);
  const remove = (entries: [string, Stamp][]) => file.write([], entries.map(([id]) => key(id)), new Map(entries.map(([id, s]) => [key(id), s])), true);
  /** Viele alte Löschungen; die neueste steht mittendrin. */
  const many = () => remove(Array.from({ length: MANY }, (_, i) => [`old${i}`, i === 700 ? stamp(5000, 3) : stamp(1000 + i)]));
  const again = () => new SqlitePersistence(db).deletionFloor(LATER);
  return { db, file, remove, many, again };
}

describe("Neuester Stempel aller Löschungen", () => {
  it("bleibt über mehrere Starts derselbe, und alte Einträge werden nicht noch einmal gelesen", () => {
    const { db, many, again } = setup();
    expect(again()).toBeUndefined();
    many();
    expect(again()).toEqual(stamp(5000, 3));
    // Nur ein Test darf das: Ein alter Eintrag ändert sich hinter dem Rücken. Wer neu sucht, fände ihn.
    db.run("UPDATE changes SET deleted_stamp = ? WHERE id = 'old1'", ['{"millis":9000,"counter":0,"node":"n1"}']);
    expect(again()).toEqual(stamp(5000, 3));
  });

  it("nimmt danach neuere Löschungen auf und lässt sich von älteren nicht senken", () => {
    const { remove, many, again } = setup();
    many();
    again();
    remove([["a", stamp(2)]]);
    expect(again()).toEqual(stamp(5000, 3));
    remove([["b", stamp(5000, 4)]]);
    expect(again()).toEqual(stamp(5000, 4));
    remove([["c", stamp(7000)], ["d", stamp(6000)]]);
    expect(again()).toEqual(stamp(7000));
  });

  it("bemerkt, wenn ausgerechnet der letzte gemerkte Eintrag einen neueren Stempel bekommt", () => {
    const { file, many, again } = setup();
    many();
    again();
    file.raiseTombstones(new Map([[key(`old${MANY - 1}`), stamp(8000)]]), false);
    expect(again()).toEqual(stamp(8000));
  });

  it("zählt einen Stempel aus der Zukunft erst, wenn die Zeit ihn eingeholt hat", () => {
    const { db, remove, many } = setup();
    many();
    remove([["ahead", stamp(50_000)]]);
    const floor = (max: number) => new SqlitePersistence(db).deletionFloor(max);
    expect(floor(10_000)).toEqual(stamp(5000, 3));
    expect(floor(10_000)).toEqual(stamp(5000, 3));
    expect(floor(60_000)).toEqual(stamp(50_000));
    // Uhr zurückgestellt: Der gemerkte Stempel liegt jetzt selbst in der Zukunft
    expect(floor(10_000)).toEqual(stamp(5000, 3));
  });

  it("merkt sich den Stand bis vor die erste Löschung aus der Zukunft", () => {
    const { db, remove, many } = setup();
    many();
    remove([["ahead", stamp(50_000)], ["after", stamp(6000)]]);
    const floor = (max: number) => new SqlitePersistence(db).deletionFloor(max);
    expect(floor(10_000)).toEqual(stamp(6000));
    db.run("UPDATE changes SET deleted_stamp = ? WHERE id = 'old1'", ['{"millis":9000,"counter":0,"node":"n1"}']);
    expect(floor(10_000)).toEqual(stamp(6000));
    expect(floor(60_000)).toEqual(stamp(50_000));
  });

  it("merkt sich nichts, solange der neueste Stempel zwar JSON, aber keiner ist", () => {
    for (const [millis, before] of [[9e12, stamp(5000, 3)], [9000, undefined]] as const) {
      const { db, remove, many, again } = setup();
      many();
      remove([["odd", stamp(1)]]);
      db.run("UPDATE changes SET deleted_stamp = ? WHERE id = 'odd'", [JSON.stringify({ millis })]);
      expect(again()).toEqual(before);
      remove([["odd", stamp(2)]]);
      expect(again()).toEqual(stamp(5000, 3));
    }
  });

  it("vergisst den gemerkten Stand, wenn der Server einen Stempel berichtigt", () => {
    const { db, file, remove, many, again } = setup();
    many();
    remove([["fast", stamp(8000)]]);
    expect(again()).toEqual(stamp(8000));
    file.correctTombstone(key("fast"), file.change(key("fast"))!.seq, stamp(1500));
    expect(again()).toEqual(stamp(5000, 3));
    expect(db.all("SELECT 1 FROM meta WHERE key = ?", [KEY])).toHaveLength(1);
  });

  it("sucht bei unlesbarem oder unmöglichem Merkzettel von vorn, und unlesbare Stempel zählen nie", () => {
    const { db, file, remove, many, again } = setup();
    many();
    remove([["broken", stamp(9000)], ["none", stamp(9500)]]);
    db.run("UPDATE changes SET deleted_stamp = '{\"millis\":' WHERE id = 'broken'", []);
    db.run("UPDATE changes SET deleted_stamp = NULL WHERE id = 'none'", []);
    for (const bad of ["{", "null", "[]", '"x"', '{"seq":-1}', '{"seq":1.5,"stamp":"x"}', '{"seq":"9","stamp":null}', JSON.stringify({ seq: 1e6 }), JSON.stringify({ seq: 1501, stamp: "junk" })]) {
      file.setMeta(KEY, bad);
      expect(again(), bad).toEqual(stamp(5000, 3));
    }
  });

  it("schreibt beim Öffnen einer kleinen Datei nichts und kommt ohne Schreibrecht aus", () => {
    const small = setup();
    small.remove([["a", stamp(10)]]);
    expect(small.again()).toEqual(stamp(10));
    expect(small.db.all("SELECT 1 FROM meta WHERE key = ?", [KEY])).toEqual([]);
    const locked = setup();
    locked.many();
    locked.db.exec("PRAGMA query_only = 1");
    expect(locked.again()).toEqual(stamp(5000, 3));
  });

  it("was nach dem Neustart unter derselben ID entsteht, gewinnt gegen die Löschung", () => {
    const ahead = Date.now() + 60_000;
    for (const lazy of [false, true]) {
      const { db, remove, many } = setup();
      many();
      remove([["P", stamp(ahead, 7)]]);
      openWorkspace(db, { node: "n2", lazy });
      const { store } = openWorkspace(db, { node: "n2", lazy });
      store.transact("t", (tx) => tx.put({ kind: "block", data: { id: "P", type: "page", parent: "w", sk: "a", text: "Wieder da", createdAt: 0, updatedAt: 0 } } as never));
      const made = store.record(key("P"))! as { data: { stamp: Stamp } };
      expect(recordKey(made as never)).toBe("block:P");
      expect([made.data.stamp.millis, made.data.stamp.counter > 7 || made.data.stamp.millis > ahead]).toEqual([expect.any(Number), true]);
      expect(made.data.stamp.millis).toBeGreaterThanOrEqual(ahead);
    }
  });
});
