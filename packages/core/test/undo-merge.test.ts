// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { createPage, MemoryPersistence, WorkspaceStore, type Block, type PropertyValue } from "../src/index.js";

const num = (n: number) => ({ number: { _0: n } }) as PropertyValue;

function setup() {
  let now = 1000;
  const store = new WorkspaceStore({ persistence: new MemoryPersistence([]), node: "HERE", now: () => (now += 5) });
  const page = createPage(store, { title: "Liste" }), at = store.now();
  store.transact("Neu", (tx) => tx.put({ kind: "block", data: { id: "x", type: "text", parent: "b:" + page, sk: "a0", text: "milk", values: { a: num(1), b: num(1) }, createdAt: at, updatedAt: at } as Block }));
  /** Ein anderes Fenster oder Gerät ändert denselben Block. */
  const elsewhere = (fn: (b: Block) => void) => {
    const r = structuredClone(store.record("block:x")!);
    if (r.kind !== "block") throw new Error("kein Block");
    fn(r.data);
    r.data.stamp = { ...r.data.stamp!, millis: r.data.stamp!.millis + 1, node: "OTHER" };
    store.applyRemote([r]);
  };
  const set = (k: string, n: number) => store.transact("Edit property", (tx) => tx.update("x", (b) => { b.values = { ...b.values, [k]: num(n) }; }));
  const block = () => store.blocks.get("x");
  return { store, elsewhere, set, block };
}

describe("Rückgängig, während ein anderes Fenster denselben Block ändert", () => {
  it("andere Spalte: nimmt den eigenen Schritt zurück, nicht einen älteren", () => {
    const { store, elsewhere, set, block } = setup();
    set("a", 2);
    elsewhere((b) => { b.values = { ...b.values, b: num(9) }; });
    expect(store.undo()).toMatchObject({ name: "Edit property", applied: 1, skipped: 0 });
    expect(block()?.values).toEqual({ a: num(1), b: num(9) });
    elsewhere((b) => { b.values = { ...b.values, b: num(10) }; });
    expect(store.redo()).toMatchObject({ name: "Edit property", applied: 1 });
    expect(block()?.values).toEqual({ a: num(2), b: num(10) });
    store.undo();
    expect(block()?.values).toEqual({ a: num(1), b: num(10) });
  });

  it("andere Stelle im Text: das fremde Wort bleibt", () => {
    const { store, elsewhere, block } = setup();
    store.setText("x", "milk tea");
    elsewhere((b) => { b.text = "eggs milk tea"; });
    store.undo();
    expect(block()?.text).toBe("eggs milk");
  });

  it("dieselbe Spalte: der fremde Wert bleibt, der Schritt gilt als übersprungen", () => {
    const { store, elsewhere, set, block } = setup();
    set("a", 2);
    const step = store.lastUndoStep!;
    elsewhere((b) => { b.values = { ...b.values, a: num(7) }; });
    expect(store.undoStep(step)).toMatchObject({ applied: 0, skipped: 1 });
    expect(block()?.values).toEqual({ a: num(7), b: num(1) });
  });

  it("anderswo gelöscht: der Block kommt nicht zurück", () => {
    const { store, set, block } = setup();
    set("a", 2);
    const step = store.lastUndoStep!;
    store.transact("Weg", (tx) => tx.remove("block:x"), { undoable: false });
    expect(store.undoStep(step)).toMatchObject({ applied: 0, skipped: 1 });
    expect(block()).toBeUndefined();
  });

  it("anderswo schon zurückgenommen: nichts ändert sich, und der nächste Aufruf kommt weiter", () => {
    const { store, elsewhere, set, block } = setup();
    set("a", 2);
    set("b", 2);
    elsewhere((b) => { b.values = { ...b.values, b: num(1) }; b.color = "red"; });
    store.undo();
    store.undo();
    expect(block()).toMatchObject({ values: { a: num(1), b: num(1) }, color: "red" });
  });

  it.each([["und ändert den Text", true], ["sonst nichts", false]])("anderswo steckt der alte Ort inzwischen im Block, %s: kein Kreis", (_, edited) => {
    const { store, elsewhere, block } = setup();
    const page = block()!.parent, at = store.now();
    store.transact("Toggle", (tx) => {
      tx.put({ kind: "block", data: { id: "t", type: "toggle", parent: page, sk: "a1", text: "T", createdAt: at, updatedAt: at } as Block });
      tx.update("x", (b) => { b.parent = "b:t"; });
    }, { undoable: false });
    store.transact("Move", (tx) => tx.update("x", (b) => { b.parent = page; }));
    const step = store.lastUndoStep!;
    if (edited) elsewhere((b) => { b.text = "milk!"; });
    store.transact("Move", (tx) => tx.update("t", (b) => { b.parent = "b:x"; }), { undoable: false });
    expect(store.undoStep(step)).toMatchObject({ applied: 0, skipped: 1 });
    expect([block()?.parent, store.blocks.get("t")?.parent]).toEqual([page, "b:x"]);
  });

  it("zwei Blöcke in einem Schritt verschoben: nur der Teil ohne Kreis geht zurück", () => {
    const { store, block } = setup();
    const page = block()!.parent, at = store.now();
    store.transact("Toggle", (tx) => {
      for (const [id, sk] of [["t", "a1"], ["y", "a2"]] as const) tx.put({ kind: "block", data: { id, type: "toggle", parent: page, sk, text: id, createdAt: at, updatedAt: at } as Block });
      tx.update("x", (b) => { b.parent = "b:t"; });
      tx.update("y", (b) => { b.parent = "b:t"; });
    }, { undoable: false });
    store.transact("Move", (tx) => { for (const id of ["x", "y"]) tx.update(id, (b) => { b.parent = page; }); });
    const step = store.lastUndoStep!;
    store.transact("Move", (tx) => tx.update("t", (b) => { b.parent = "b:x"; }), { undoable: false });
    expect(store.undoStep(step)).toMatchObject({ applied: 1, skipped: 1 });
    expect(["x", "t", "y"].map((id) => store.blocks.get(id)?.parent)).toEqual([page, "b:x", "b:t"]);
  });
});
