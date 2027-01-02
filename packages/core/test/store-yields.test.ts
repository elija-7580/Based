// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// `Tx.yields`: Was nicht von Hand kam, gibt einer gleichzeitigen Änderung von Hand nach. Der Stempel liegt direkt hinter dem
// Stand, auf dem es beruht; Rückgängig, `atomic` und Löschen gelten wie sonst.
import { describe, expect, it } from "vitest";
import { compareStamps, keyOf, makeBlock, MemoryPersistence, WorkspaceStore, type Stamp } from "../src/index.js";

const ID = "00000000-0000-5000-8000-0000000000A1";
const KEY = keyOf("block", ID);
const fresh = (node = "AAAAAAAA") => new WorkspaceStore({ node, persistence: new MemoryPersistence() });
const put = (store: WorkspaceStore, text: string, yields = false) => store.transact("Put", (tx) => {
  tx.put({ kind: "block", data: makeBlock({ id: ID, type: "text", parent: "w", sk: "a", text }, store.now()) });
  if (yields) tx.yields(KEY);
});
const edit = (store: WorkspaceStore, text: string, yields = false) => store.transact("Edit", (tx) => {
  tx.update(ID, (b) => { b.text = text; });
  if (yields) tx.yields(KEY);
});
const stamp = (store: WorkspaceStore) => store.blocks.get(ID)!.stamp as Stamp;

describe("Tx.yields", () => {
  it("ein neuer Record trägt den ältesten Stempel, die nächste Änderung einen gewöhnlichen", () => {
    const store = fresh();
    put(store, "Vorschlag", true);
    expect(stamp(store)).toEqual({ millis: 1, counter: 0, node: "AAAAAAAA" });
    edit(store, "von Hand");
    expect(stamp(store).millis).toBeGreaterThan(1_000_000);
  });

  it("eine Änderung liegt direkt hinter ihrem Ausgangsstand und vor jeder gleichzeitigen von Hand", () => {
    const a = fresh("ZZZZZZZZ"), b = fresh("BBBBBBBB");
    put(a, "alt");
    b.applyRemote([a.record(KEY)!], []);
    edit(b, "von Hand");
    const before = stamp(a);
    edit(a, "Vorschlag", true);
    expect(stamp(a)).toEqual({ ...before, node: "ZZZZZZZZ~ZZZZZZZZ" });
    expect(compareStamps(stamp(a), before)).toBe(1);
    expect(compareStamps(stamp(b), stamp(a))).toBe(1);
    expect(b.applyRemote([a.record(KEY)!], []).stale).toEqual([KEY]);
    expect(b.blocks.get(ID)!.text).toBe("von Hand");
  });

  it("gewinnt auch gegen ein Gerät, dessen Uhr nachgeht, nicht; mehrere nacheinander bleiben geordnet", () => {
    const a = fresh("ZZZZZZZZ"), b = fresh("BBBBBBBB");
    a.clock.wallClock = () => 2_000_000;
    b.clock.wallClock = () => 1_000_000;
    put(a, "alt");
    b.applyRemote([a.record(KEY)!], []);
    edit(a, "Vorschlag", true);
    const first = stamp(a);
    edit(a, "zweiter Vorschlag", true);
    expect(compareStamps(stamp(a), first)).toBe(1);
    edit(b, "von Hand");
    expect(compareStamps(stamp(b), stamp(a))).toBe(1);
    edit(a, "danach von Hand");
    expect(compareStamps(stamp(a), stamp(b))).toBe(1);
  });

  it("gilt auch innerhalb von `atomic` und bleibt ein Schritt zum Rückgängigmachen", () => {
    const store = fresh();
    store.atomic("Agent", () => { put(store, "Vorschlag", true); });
    expect(stamp(store).millis).toBe(1);
    expect(store.undo().applied).toBe(1);
    expect(store.blocks.has(ID)).toBe(false);
  });

  it("nach einem Löschen für immer gilt der gewöhnliche Stempel, sonst käme der Record nicht wieder", () => {
    const store = fresh();
    put(store, "erst");
    store.transact("Delete", (tx) => tx.remove(KEY));
    put(store, "wieder", true);
    expect(stamp(store).millis).toBeGreaterThan(1_000_000);
  });

  it("merkt sich nichts für Records, die die Transaktion nicht angefasst hat", () => {
    const store = fresh();
    put(store, "erst");
    const before = stamp(store);
    store.transact("Nothing", (tx) => tx.yields(KEY));
    expect(stamp(store)).toEqual(before);
  });
});
