// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { addRow, createPage, createTaskTracker, MemoryPersistence, setRelation, WorkspaceStore, type Block, type PropertyValue } from "../src/index.js";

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

  it.each(["undo", "redo"] as const)("%s über eine wieder angelegte Spalte: x bleibt erreichbar, die Spalte kommt trotzdem zurück", (direction) => {
    const { store, block } = setup();
    const page = block()!.parent, at = store.now();
    store.transact("Parent", (tx) => tx.put({ kind: "block", data: { id: "p", type: "toggle", parent: page, sk: "a1", createdAt: at, updatedAt: at } as Block }), { undoable: false });
    store.transact("Wrap", (tx) => {
      tx.put({ kind: "block", data: { id: "col", type: "column", parent: "b:p", sk: "a0", createdAt: at, updatedAt: at } as Block });
      tx.update("x", (b) => { b.parent = "b:col"; });
    });
    if (direction === "redo") store.undo();
    else store.transact("Unwrap", (tx) => {
      tx.update("x", (b) => { b.parent = page; });
      tx.remove("block:col");
    });
    store.transact("Elsewhere", (tx) => tx.update("p", (b) => { b.parent = "b:x"; }), { undoable: false });
    expect(store[direction]()).toMatchObject({ applied: 1, skipped: 1 });
    expect(["x", "p", "col"].map((id) => store.blocks.get(id)?.parent)).toEqual([page, "b:x", "b:p"]);
    expect(store.descendants(page.slice(2))).toEqual(["x", "p", "col"]);
  });

  it("Wiederholen lässt den Rahmen stehen, wenn ein anderes Fenster inzwischen etwas hineingelegt hat", () => {
    const { store, block } = setup();
    const page = block()!.parent, at = store.now();
    store.transact("Insert", (tx) => tx.put({ kind: "block", data: { id: "col", type: "column", parent: page, sk: "a1", createdAt: at, updatedAt: at } as Block }), { undoable: false });
    store.deleteBlocks(["col"]);
    store.undo();
    store.transact("Move", (tx) => tx.update("x", (b) => { b.parent = "b:col"; }), { undoable: false });
    expect(store.redo()).toMatchObject({ applied: 0, skipped: 1 });
    expect(store.descendants(page.slice(2))).toEqual(["col", "x"]);
  });

  it.each(["undo", "redo"] as const)("%s bleibt beim eigenen Schritt stehen, wenn der seinen Rahmen nicht wegnehmen darf: kein anderer Schritt geht mit", (direction) => {
    const { store, block } = setup();
    const page = block()!.parent, at = store.now();
    const put = (id: string, parent: string, undoable = true) => store.transact("Insert " + id, (tx) => tx.put({ kind: "block", data: { id, type: "toggle", parent, sk: "a" + id, createdAt: at, updatedAt: at } as Block }), { undoable });
    const remove = (id: string) => store.transact("Delete " + id, (tx) => tx.remove(`block:${id}`));
    store.clearUndoHistory();
    if (direction === "redo") for (const id of ["old", "frame"]) put(id, page, false);
    // Je Richtung nimmt der zuerst fällige Schritt den Rahmen weg, der danach „old“.
    if (direction === "undo") { put("old", page); put("frame", page); }
    else { remove("frame"); remove("old"); store.undo(); store.undo(); }
    put("kid", "b:frame", false);
    const name = (id: string) => `${direction === "undo" ? "Insert" : "Delete"} ${id}`;
    expect(store[direction]()).toMatchObject({ name: name("frame"), applied: 0, skipped: 1, droppedSteps: 1 });
    expect(["old", "frame", "kid"].filter((id) => store.blocks.has(id))).toEqual(["old", "frame", "kid"]);
    expect(store[direction]()).toMatchObject({ name: name("old"), applied: 1 });
    expect(["old", "frame", "kid"].filter((id) => store.blocks.has(id))).toEqual(["frame", "kid"]);
  });

  it("⌘Z bleibt beim eigenen Schritt stehen, wenn der einen Kreis ergäbe", () => {
    const { store, set, block } = setup();
    const page = block()!.parent, at = store.now();
    store.transact("Toggle", (tx) => {
      tx.put({ kind: "block", data: { id: "t", type: "toggle", parent: page, sk: "a1", createdAt: at, updatedAt: at } as Block });
      tx.update("x", (b) => { b.parent = "b:t"; });
    }, { undoable: false });
    set("a", 2);
    store.transact("Move", (tx) => tx.update("x", (b) => { b.parent = page; }));
    store.transact("Elsewhere", (tx) => tx.update("t", (b) => { b.parent = "b:x"; }), { undoable: false });
    expect(store.undo()).toMatchObject({ name: "Move", applied: 0, skipped: 1 });
    expect(block()).toMatchObject({ parent: page, values: { a: num(2) } });
    expect(store.undo()).toMatchObject({ name: "Edit property", applied: 1 });
    expect(block()?.values).toEqual({ a: num(1), b: num(1) });
  });
});

it("Verschieben, Löschen, ⌘Z und ⇧⌘Z: keine Kreise oder unerreichbaren Blöcke", () => {
  let cycles = 0, unreachable = 0;
  for (let seed = 1; seed <= 120; seed++) {
    let state = seed;
    const pick = <T>(a: T[]) => a[((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) * a.length / 2 ** 32) | 0]!;
    const store = new WorkspaceStore({ node: "HERE" });
    const page = createPage(store, { title: "Test" }), root = "b:" + page, at = store.now();
    const ids = Array.from({ length: 12 }, (_, i) => String(i));
    store.transact("Tree", (tx) => ids.forEach((id, i) => {
      const parent = pick([root, ...ids.slice(0, i).map((x) => "b:" + x)]);
      tx.put({ kind: "block", data: { id, type: "toggle", parent, sk: "a" + i, createdAt: at, updatedAt: at } as Block });
    }));
    store.clearUndoHistory();
    for (let n = 0; n < 60; n++) {
      const live = ids.filter((id) => store.blocks.has(id)), op = pick(["move", "other", "other", "delete", "undo", "redo"]);
      if (op === "undo" || op === "redo") store[op]();
      else if (live.length) {
        const id = pick(live);
        if (op === "delete") store.transact("Unwrap", (tx) => {
          for (const child of [...store.children("b:" + id)]) tx.update(child, (b) => { b.parent = root; });
          tx.remove(`block:${id}`);
        });
        else {
          const inside = new Set([id, ...store.descendants(id)]);
          const parent = pick([root, ...live.filter((x) => !inside.has(x)).map((x) => "b:" + x)]);
          store.transact("Move", (tx) => tx.update(id, (b) => { b.parent = parent; }), { undoable: op === "move" });
        }
      }
      const reached = new Set(store.descendants(page)), checked = new Set<string>();
      for (const id of ids) {
        if (!store.blocks.has(id) || reached.has(id)) continue;
        unreachable++;
        if (checked.has(id)) continue;
        const seen = new Set<string>();
        let b = store.blocks.get(id);
        while (b && !checked.has(b.id)) {
          if (seen.has(b.id)) { cycles++; break; }
          seen.add(b.id);
          b = store.blocks.get(b.parent.slice(2));
        }
        for (const x of seen) checked.add(x);
      }
      if (checked.size) break; // Den ersten Fehler pro Folge zählen, keine Folgefehler.
    }
  }
  expect({ cycles, unreachable }).toEqual({ cycles: 0, unreachable: 0 });
});

describe("Rückgängig an der übergeordneten Aufgabe", () => {
  const ids = (s: WorkspaceStore, row: string, p: string) => (s.blocks.get(row)?.values?.[p] as { relation?: { _0: string[] } } | undefined)?.relation?._0 ?? [];
  function tracker() {
    let now = 1000;
    const store = new WorkspaceStore({ persistence: new MemoryPersistence([]), node: "HERE", now: () => (now += 5) });
    const { databaseID, properties: { parent } } = createTaskTracker(store, { parent: "w", title: "Tasks", undoable: false });
    const mirror = store.databases.get(databaseID)!.properties.find((c) => c.id === parent)!.relation!.syncedPropertyID!;
    const [x, p, q, r] = ["X", "P", "Q", "R"].map((title) => addRow(store, databaseID, { title })!) as [string, string, string, string];
    setRelation(store, x, parent, [p]);
    setRelation(store, x, parent, [q]);
    const step = store.lastUndoStep!;
    /** Ein anderes Fenster wählt: dieselben Zeilen, aber kein eigener Schritt hier. */
    const elsewhere = (targets: string[]) => {
      const other = new WorkspaceStore({ persistence: new MemoryPersistence([...store.allRecords()]), node: "OTHER", now: () => (now += 5), propertyRecords: store.propertyRecords });
      other.clock.observe(store.clock.now());
      setRelation(other, x, parent, targets);
      store.applyRemote([x, p, q, r].map((id) => other.record(`block:${id}`)!));
    };
    const shown = () => ({ x: ids(store, x, parent), p: ids(store, p, mirror), q: ids(store, q, mirror), r: ids(store, r, mirror) });
    return { store, step, elsewhere, shown, x, p, q, r };
  }

  it("anderswo inzwischen eine andere gewählt: deren Wahl bleibt, auf beiden Seiten", () => {
    const t = tracker();
    t.elsewhere([t.r]);
    expect(t.store.undoStep(t.step)).toMatchObject({ applied: 0 });
    expect(t.shown()).toEqual({ x: [t.r], p: [], q: [], r: [t.x] });
  });

  it("anderswo nur eine ergänzt: die eigene Wahl geht zurück, die ergänzte bleibt", () => {
    const t = tracker();
    t.elsewhere([t.q, t.r]);
    expect(t.store.undoStep(t.step).applied).toBeGreaterThan(0);
    expect(t.shown()).toEqual({ x: [t.r, t.p], p: [t.x], q: [], r: [t.x] });
  });
});
