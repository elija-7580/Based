// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mehrere Fenster an einem Worker, jede Nachricht einzeln zugestellt: Was ein Fenster schreibt, steht am Ende im Worker
// und in allen Fenstern, egal was sich unterwegs überholt.
import { addRow, blockCommands, createPage, plainText, setRelation, trashPages, type Block, type PropertyValue, type WireRecord, type WorkspaceStore } from "@based/core";
import { dropDraft, noteDraft } from "@based/database-ui/draft-row";
import { afterEach, describe, expect, it, vi } from "vitest";
import { all, cells, copies, COPY_IT, devices, idsIn, isShown, later, named, num, onPage, put, random, refusedCell, setCell, setProps, setup, stopHosts, unnamed } from "./windowsHarness.js";

afterEach(() => { vi.useRealTimers(); stopHosts(); });

describe.each([false, true])("Zwei Fenster, Property-Records %s", (propertyRecords) => {
  it.each(["undo", "redo"] as const)("%s über eine wieder angelegte Spalte lässt alle Blöcke erreichbar", async (direction) => {
    const t = await setup(2, { propertyRecords }), [a, b] = t.stores as [WorkspaceStore, WorkspaceStore];
    const root = t.worker.databases.get(t.databaseID)!.blockID, at = a.now();
    a.transact("Blocks", (tx) => ["p", "x"].forEach((id, i) => tx.put({ kind: "block", data: { id, type: "toggle", parent: "b:" + root, sk: "a" + i, createdAt: at, updatedAt: at } as Block })));
    a.transact("Wrap", (tx) => {
      tx.put({ kind: "block", data: { id: "col", type: "column", parent: "b:p", sk: "a0", createdAt: at, updatedAt: at } as Block });
      tx.update("x", (x) => { x.parent = "b:col"; });
    });
    if (direction === "redo") a.undo();
    else a.transact("Unwrap", (tx) => {
      tx.update("x", (x) => { x.parent = "b:" + root; });
      tx.remove("block:col");
    });
    await t.settle();
    b.transact("Move", (tx) => tx.update("p", (p) => { p.parent = "b:x"; }));
    await t.settle();
    expect(a.blocks.get("p")?.parent).toBe("b:x");
    a[direction]();
    await t.settle();
    for (const s of [t.worker, a, b]) expect(s.descendants(root)).toEqual(["x", "p", "col"]);
    expect(t.notices).toEqual([]);
  });

  it.each([false, true])("Limit to 1 page: nach der Rücknahme ersetzt U den erwähnten Entwurf T in einer Änderung (Schreibfehler %s)", async (failure) => {
    const t = await setup(2, { single: true, propertyRecords }), [a, b] = t.stores as [WorkspaceStore, WorkspaceStore];
    const p = t.parents[0]!, db = a.databases.get(t.databaseID)!;
    const children = db.properties.find((c) => c.id === t.parent)!.relation!.syncedPropertyID!;
    const values = { [t.parent]: { relation: { _0: [p] } } };
    const old = addRow(a, t.databaseID, { values })!;
    noteDraft(a, db, old);
    await t.settle();
    const elsewhere = createPage(t.worker, { title: "Notes" }), at = t.worker.now();
    t.worker.transact("Mention", (tx) => tx.put({ kind: "block", data: { id: "MENTION", type: "text", parent: "b:" + elsewhere, sk: "a0", createdAt: at, updatedAt: at, text: [{ t: "T", mention: { page: { _0: old } } }] } as Block }));
    expect(a.blocks.has("MENTION")).toBe(false);
    put(b, p, "S", 7);
    put(b, old, "C", 8);
    const other = t.parents[1]!;
    if (failure) setRelation(b, old, t.parent, [p, other]);
    await t.up(1);
    await t.up(1);
    if (failure) await t.up(1);
    expect(dropDraft(a, old)).toBe(true);
    const next = addRow(a, t.databaseID, { values, title: "U" })!;
    await t.up(0);
    expect(idsIn(t.worker.blocks.get(p)?.values?.[children])).toEqual([old]);
    const writes: string[][] = [];
    const stop = t.worker.observe((c) => writes.push(c.keys));
    if (failure) {
      const run = t.db.run.bind(t.db);
      t.db.run = () => { throw new Error("database or disk is full"); };
      await t.up(0);
      t.db.run = run;
      expect(t.worker.isReadOnly).toBe(true);
      expect(t.worker.blocks.has(next)).toBe(false);
      expect(idsIn(t.worker.blocks.get(p)?.values?.[children])).toEqual([old]);
      expect(idsIn(t.worker.blocks.get(old)?.values?.[t.parent])).toEqual([p, other]);
      t.worker.retryWrites();
    }
    await t.settle();
    stop();
    if (!failure) expect(t.notices).toEqual([]);
    expect(t.refused.size).toBe(0);
    expect(writes.map((keys) => new Set(keys))).toEqual([new Set([p, old, next].map((id) => "block:" + id))]);
    for (const s of [t.worker, a, b]) {
      expect(idsIn(s.blocks.get(p)?.values?.[children])).toEqual([next]);
      expect(idsIn(s.blocks.get(next)?.values?.[t.parent])).toEqual([p]);
      expect(idsIn(s.blocks.get(old)?.values?.[t.parent])).toEqual(failure ? [other] : []);
      if (failure) expect(idsIn(s.blocks.get(other)?.values?.[children])).toEqual([old]);
      expect(cells(s, old, "C")).toEqual([8]);
      expect(cells(s, p, "S")).toEqual([7]);
    }
  });

  it.each(["anderes Fenster", "andere Wahl"])("Limit to 1 page: keine fremde Wahl ablösen (%s)", async (why) => {
    const t = await setup(2, { single: true, propertyRecords }), [a, b] = t.stores as [WorkspaceStore, WorkspaceStore];
    const p = t.parents[0]!, db = a.databases.get(t.databaseID)!;
    const children = db.properties.find((c) => c.id === t.parent)!.relation!.syncedPropertyID!;
    const values = { [t.parent]: { relation: { _0: [p] } } };
    const old = addRow(a, t.databaseID, { values })!;
    noteDraft(a, db, old);
    if (why === "anderes Fenster") await t.up(0); // b kennt T noch nicht
    else await t.settle();
    t.worker.setText(p, [{ t: "T", mention: { page: { _0: old } } }]);
    expect(dropDraft(a, old)).toBe(true);
    await t.up(0);
    const chosen = why === "anderes Fenster" ? old : t.tasks[0]!;
    if (chosen !== old) {
      setRelation(b, p, children, [chosen]);
      await t.up(1);
    }
    const next = addRow(chosen === old ? b : a, t.databaseID, { values, title: "U" })!;
    await t.settle();
    expect(t.notices).toContain(COPY_IT);
    expect(t.worker.blocks.has(next)).toBe(false);
    expect(idsIn(t.worker.blocks.get(p)?.values?.[children])).toEqual([chosen]);
    expect(idsIn(t.worker.blocks.get(chosen)?.values?.[t.parent])).toEqual([p]);
  });
});

it("kommt eine ältere Änderung nach einer neueren an, zeigt jedes Fenster sie, und die nächste nimmt sie nicht zurück", async () => {
  const t = await setup(2), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore], row = t.parents[0]!;
  put(f0, row, "A", 1);
  put(f0, row, "B", 1);
  await t.settle();
  put(f0, row, "A", 2);
  await new Promise((done) => setTimeout(done, 3));
  put(f1, row, "B", 2);
  put(f1, row, "B", 1);
  await t.up(1);
  await t.up(1);
  await t.settle();
  expect([t.worker, f0, f1].map((s) => cells(s, row, "A", "B"))).toEqual([[2, 1], [2, 1], [2, 1]]);
  put(f1, row, "C", 1);
  await t.settle();
  expect([t.worker, f0, f1].map((s) => cells(s, row, "A", "B", "C"))).toEqual([[2, 1, 1], [2, 1, 1], [2, 1, 1]]);
});

it("abgelehnt, und eine etwas ältere Änderung eines anderen Fensters kommt danach: die nächste Eingabe überschreibt sie nicht still", async () => {
  const t = await setup(2), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore], row = t.parents[0]!;
  put(f0, row, "A", 1);
  put(f0, row, "S", 1);
  await t.settle();
  put(f0, row, "S", 5);
  await t.up(0);
  put(f0, row, "A", 2);
  await new Promise((done) => setTimeout(done, 3));
  put(f1, row, "S", 6);
  await t.up(1);
  for (let n = 0; n < 10; n++) await t.down(1);
  expect([...t.refused]).toEqual([`1/block:${row}`]);
  await t.settle();
  put(f1, row, "C", 1);
  await t.settle();
  expect([t.worker, f0, f1].map((s) => cells(s, row, "A", "S", "C"))).toEqual([[2, 5, 1], [2, 5, 1], [2, 5, 1]]);
});

describe("Nach einem Widerspruch in einer Zelle", () => {
  it("zeigen alle Fenster den gespeicherten Wert, der getippte liegt auf einer eigenen Seite, und der Hinweis nennt sie", async () => {
    const t = await refusedCell(3);
    await t.settle();
    expect(t.shows("S")).toEqual(all(4, [5]));
    expect(copies(t.worker)).toEqual([["Amount: 6"]]);
    expect(t.notices).toEqual(["Changed in another window. Your version is on the page “Recovered: Amount: 6”."]);
  });

  it("speichert das Fenster an dieser Zeile alles Weitere: andere Spalten, Titel, Relation, Unteraufgabe und dieselbe Zelle", async () => {
    const t = await refusedCell(3);
    await t.settle();
    put(t.f1, t.row, "C", 1);
    t.f1.setText(t.row, "Renamed");
    setRelation(t.f1, t.tasks[0]!, t.parent, [t.row]);
    const sub = addRow(t.f1, t.databaseID, { title: "Sub" })!;
    setRelation(t.f1, sub, t.parent, [t.row]);
    put(t.f1, t.row, "S", 7);
    await t.settle();
    expect(t.shows("S", "C")).toEqual(all(4, [7, 1]));
    for (const s of [t.worker, ...t.stores]) {
      expect(plainText(s.blocks.get(t.row)?.text)).toBe("Renamed");
      expect([t.tasks[0]!, sub].map((id) => idsIn(s.blocks.get(id)?.values?.[t.parent]))).toEqual([[t.row], [t.row]]);
    }
    expect(t.notices).toHaveLength(1);
  });

  it("kommen auch Eingaben an, die schon unterwegs waren", async () => {
    const t = await refusedCell();
    put(t.f1, t.row, "C", 1);
    t.f1.setText(t.row, "Renamed");
    await t.settle();
    expect(t.shows("S", "C")).toEqual(all(3, [5, 1]));
    expect(t.stores.map((s) => plainText(s.blocks.get(t.row)?.text))).toEqual(["Renamed", "Renamed"]);
  });

  it("kommt auch an, was zwischen Ablehnung und neuem Stand entsteht", async () => {
    const t = await refusedCell();
    await t.up(0);
    await t.up(1);
    while (!t.f1Refused()) await t.down(1);
    put(t.f1, t.row, "C", 1);
    await t.settle();
    expect(t.shows("S", "C")).toEqual(all(3, [5, 1]));
  });

  it.each([["bevor der neue Stand da ist", false], ["danach", true]])("überschreibt ⌘Z den fremden Wert nicht (%s)", async (_, settled) => {
    const t = await refusedCell();
    if (settled) await t.settle();
    t.f1.undo();
    await t.settle();
    expect(cells(t.worker, t.row, "S")).toEqual([5]);
    // Vorher zurückgenommen ist wieder der Ausgangsstand: nichts zu sichern, nichts zu melden.
    expect([t.shows("S"), named(t), t.notices.length]).toEqual([all(3, [5]), settled ? ["Amount: 6"] : [], settled ? 1 : 0]);
  });

  it("Weitertippen, bevor die Ablehnung da ist: Nur das Fertige liegt auf der Seite, und die nächste Ablehnung kommt dazu", async () => {
    const t = await refusedCell();
    put(t.f1, t.row, "S", 67);
    await t.settle();
    expect(t.shows("S")).toEqual(all(3, [5]));
    expect(copies(t.worker)).toEqual([["Amount: 67"]]);
    expect([named(t), t.notices.length]).toEqual([["Amount: 67"], 1]);
    put(t.stores[0]!, t.row, "S", 8);
    put(t.f1, t.row, "S", 678);
    await t.settle();
    expect(t.shows("S")).toEqual(all(3, [8]));
    expect(named(t)).toEqual(["Amount: 67", "Amount: 678"]);
  });

  it("war der Speicher voll, gilt danach dasselbe", async () => {
    const t = await refusedCell(), real = t.db.run.bind(t.db);
    t.db.run = () => { throw new Error("database or disk is full"); };
    put(t.f1, t.row, "C", 1);
    await t.up(1); await t.up(0); await t.up(1);
    t.db.run = real;
    await vi.waitFor(async () => { await t.settle(); expect(t.shows("S", "C")).toEqual(all(3, [6, 1])); }, 6000);
    expect(copies(t.worker)).toEqual([["Amount: 5"]]);
  }, 10_000);
});

it("gelöscht und zurückgeholt, während ein anderes Gerät die Zeile ändert: dessen Wert bleibt auf allen Geräten", async () => {
  const t = await setup(1), f = t.stores[0]!, row = t.tasks[0]!;
  const d = await devices(t);
  f.transact("Delete", (tx) => tx.remove(`block:${row}`));
  f.undo();
  await new Promise((done) => setTimeout(done, 3));
  put(d.b, row, "D", 9);
  await d.sync(1);
  expect(cells(t.worker, row, "D")).toEqual([9]);
  await t.settle();
  expect(cells(t.worker, row, "D")).toEqual([9]);
  await d.sync(2);
  expect([t.worker, d.server, d.b].map((s) => cells(s, row, "D"))).toEqual([[9], [9], [9]]);
});

const everywhere = (t: Awaited<ReturnType<typeof setup>>, row: string, ...columns: string[]) => [t.worker, ...t.stores].map((s) => cells(s, row, ...columns));

it.each([["vor dem Löschen", true], ["nach dem Löschen", false]])("zwei Fenster, eins löscht und holt zurück, das andere ändert die Zeile %s: dessen Wert bleibt, auch nach einer weiteren Änderung", async (_, before) => {
  for (const next of [0, 1]) {
    const t = await setup(2), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore], row = t.tasks[0]!;
    if (before) { put(f1, row, "D", 9); await later(); }
    f0.transact("Delete", (tx) => tx.remove(`block:${row}`));
    f0.undo();
    if (!before) { await later(); put(f1, row, "D", 9); }
    await t.up(1);
    await t.settle();
    expect(everywhere(t, row, "D")).toEqual([[9], [9], [9]]);
    put(t.stores[next]!, row, "C", 1);
    await t.settle();
    expect(everywhere(t, row, "D", "C")).toEqual([[9, 1], [9, 1], [9, 1]]);
  }
});

it.each([[0], [1]])("ein anderes Gerät ändert die Zeile, während sie gelöscht und zurückgeholt wird: dessen Wert bleibt, auch wenn Fenster %i gleich weiterschreibt", async (next) => {
  const t = await setup(2), f0 = t.stores[0]!, row = t.tasks[0]!, d = await devices(t);
  f0.transact("Delete", (tx) => tx.remove(`block:${row}`));
  f0.undo();
  await later();
  put(d.b, row, "D", 9);
  await d.sync(1);
  await t.settle();
  expect(everywhere(t, row, "D")).toEqual([[9], [9], [9]]);
  put(t.stores[next]!, row, "C", 1);
  await t.settle();
  expect(everywhere(t, row, "D", "C")).toEqual([[9, 1], [9, 1], [9, 1]]);
  await d.sync(2);
  await t.settle();
  expect([...everywhere(t, row, "D", "C"), ...[d.server, d.b].map((s) => cells(s, row, "D", "C"))]).toEqual(Array.from({ length: 5 }, () => [9, 1]));
});

it.each([["ohne fremde Änderung", false], ["und ein anderes Gerät ändert sie dazwischen", true]])("das Löschen ist schon abgeglichen, dann kommt die Zeile zurück (%s): sie bleibt auf allen Geräten", async (_, changed) => {
  const t = await setup(2), f0 = t.stores[0]!, row = t.tasks[0]!, d = await devices(t);
  f0.transact("Delete", (tx) => tx.remove(`block:${row}`));
  f0.undo();
  await t.up(0);
  if (changed) { await later(); put(d.b, row, "D", 9); }
  await later();
  await d.sync(1);
  await t.settle();
  await d.sync(3);
  await t.settle();
  expect([t.worker, ...t.stores, d.server, d.b].map((s) => s.blocks.has(row))).toEqual([true, true, true, true, true]);
});

it("zwei Fenster löschen dieselbe Zeile und holen sie zurück, das eine kennt den letzten Wert nicht: er bleibt", async () => {
  const t = await setup(3), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore], row = t.tasks[0]!;
  put(f1, row, "D", 7);
  f0.transact("Delete", (tx) => tx.remove(`block:${row}`));
  f1.transact("Delete", (tx) => tx.remove(`block:${row}`));
  await t.up(1);
  await t.up(0);
  await t.up(1);
  f0.undo();
  await t.up(0);
  f1.undo();
  await t.settle();
  expect(everywhere(t, row, "D")).toEqual([[7], [7], [7], [7]]);
});

it("gelöscht und zurückgeholt, während ein inhaltsgleicher, neuerer Stand ankam: Das Fenster nimmt danach weiter alles an", async () => {
  const t = await setup(3), [f0, f1, f2] = t.stores as [WorkspaceStore, WorkspaceStore, WorkspaceStore], row = t.tasks[0]!;
  f1.transact("Delete", (tx) => tx.remove(`block:${row}`));
  f1.undo();
  await later();
  put(f2, row, "D", 7);
  await later();
  put(f0, row, "C", 1);
  f0.undo();
  for (let n = 0; n < 2; n++) await t.up(0);
  for (let n = 0; n < 10; n++) await t.down(1);
  for (let n = 0; n < 2; n++) await t.up(1);
  await t.settle();
  expect(everywhere(t, row, "D")).toEqual([[7], [7], [7], [7]]);
});

describe("Jede abgelehnte Eingabe bleibt erhalten", () => {
  it.each([["Zelle", "Amount: "], ["Titel", ""]])("lehnt der Worker zwei Fenster am selben Stand ab, hat jedes seine Seite (%s)", async (kind, label) => {
    const t = await setup(3), row = t.parents[0]!;
    t.stores.forEach((s, i) => (kind === "Zelle" ? put(s, row, "S", i + 5) : s.setText(row, String(i + 5))));
    await t.settle();
    expect(named(t).sort()).toEqual([`${label}6`, `${label}7`]);
    expect(new Set(t.notices).size).toBe(2);
  });

  it("was jemand auf der Seite geändert hat, bleibt, und die nächste Ablehnung bekommt ihre eigene Seite", async () => {
    const t = await refusedCell();
    await t.up(0);
    await t.up(1);
    await t.settle();
    const page = [...t.worker.blocks.values()].find((b) => plainText(b.text).startsWith("Recovered: "))!;
    t.worker.setText(t.worker.children("b:" + page.id)[0]!, "My notes");
    t.worker.setText(page.id, "Recovered: mine");
    put(t.stores[0]!, t.row, "S", 9);
    put(t.f1, t.row, "S", 7);
    await t.settle();
    expect(copies(t.worker)).toEqual([["My notes"], ["Amount: 7"]]);
    expect(t.notices.at(-1)).toContain("“Recovered: Amount: 7”");
  });

  it("liegt die Seite im Papierkorb, kommt die nächste Ablehnung auf eine neue", async () => {
    const t = await refusedCell();
    await t.up(0);
    await t.up(1);
    await t.settle();
    const page = [...t.worker.blocks.values()].find((b) => plainText(b.text).startsWith("Recovered: "))!;
    trashPages(t.worker, [page.id]);
    put(t.stores[0]!, t.row, "S", 9);
    put(t.f1, t.row, "S", 7);
    await t.settle();
    expect(named(t)).toEqual(["Amount: 7"]);
  });

  it("ein zweites Gerät ändert die Seite, und das ist noch nicht abgeglichen: Die nächste Ablehnung nimmt die Änderung nicht zurück", async () => {
    const t = await refusedCell(), d = await devices(t);
    await t.settle();
    await d.sync(2);
    const line = [...d.b.blocks.values()].find((b) => plainText(b.text) === "Amount: 6" && b.type === "text")!;
    d.b.setText(line.id, "Edited there");
    put(t.stores[0]!, t.row, "S", 9);
    put(t.f1, t.row, "S", 7);
    await t.settle();
    await d.sync(3);
    expect([t.worker, d.b, d.server].map((s) => copies(s))).toEqual(all(3, [["Edited there"], ["Amount: 7"]]));
  });

  it("zwei Fenster geben abwechselnd in dieselbe Zelle ein: jede abgelehnte Eingabe hat ihre eigene Seite, und nichts fehlt", async () => {
    const t = await setup(2), row = t.parents[0]!;
    for (let n = 1; n <= 12; n += 2) {
      put(t.stores[0]!, row, "S", n);
      put(t.stores[1]!, row, "S", n + 1);
      if (n % 4 === 1) await t.up(1);
      await t.settle();
    }
    expect(copies(t.worker).map((lines) => lines.length)).toEqual(all(6, 1));
    expect([t.broken, t.undecided(), unnamed(t)]).toEqual([[], [], []]);
  });

  it("zwei Fenster tippen in verschiedene Zellen derselben Tabellenzeile: beides bleibt", async () => {
    const t = await onPage(2);
    setCell(t.stores[0]!, "ROW", 0, "left");
    setCell(t.stores[1]!, "ROW", 1, "right");
    await t.settle();
    expect([t.worker, ...t.stores].map((s) => s.blocks.get("ROW")?.props?.cells)).toEqual(all(3, ["left", "right"]));
    expect([t.notices, copies(t.worker)]).toEqual([[], []]);
  });

  it.each([["Bildunterschrift", "caption", "Caption: "], ["Formel", "expression", "Formula: "], ["Linkziel", "url", "Link: "], ["Symbol", "icon", "Icon: "]])("%s: liegt auf der Seite, die der Hinweis nennt", async (_, prop, label) => {
    const t = await onPage(2);
    t.stores.forEach((s, i) => setProps(s, "TEXT", { [prop]: `v${i}` }));
    await t.settle();
    expect([t.worker, ...t.stores].map((s) => s.blocks.get("TEXT")?.props?.[prop as "url"])).toEqual(all(3, "v0"));
    expect(named(t)).toEqual([`${label}v1`]);
  });

  it("Formatierung und Links bleiben in der Kopie", async () => {
    const t = await setup(2), row = t.parents[0]!, text = [{ t: "Site", m: { link: "https://example.com" } }];
    t.stores.forEach((s, i) => s.transact("t", (tx) => tx.update(row, (b) => { b.values = { ...b.values, N: { text: { _0: i ? text : "other" } } as PropertyValue }; })));
    await t.settle();
    const copy = [...t.worker.blocks.values()].find((b) => plainText(b.text) === "Notes: Site" && b.type === "text")!;
    expect(copy.text).toEqual([{ t: "Notes: " }, ...text]);
  });

  it("Häkchen neben Text: Das Häkchen ist gespeichert, der Text liegt auf der Seite", async () => {
    const t = await onPage(2);
    t.stores.forEach((s, i) => s.transact("t", (tx) => tx.update("TEXT", (b) => { b.text = `v${i}`; if (i) b.props = { ...b.props, checked: true }; })));
    await t.settle();
    expect([t.worker, ...t.stores].map((s) => [plainText(s.blocks.get("TEXT")?.text), s.blocks.get("TEXT")?.props?.checked])).toEqual(all(3, ["v0", true]));
    expect(named(t)).toEqual(["v1"]);
  });

  const asset = (i: number) => ({ asset: { id: `A${i}`, name: `f${i}.png` } });
  it.each([
    ["Datei", (s: WorkspaceStore, i: number) => setProps(s, "TEXT", asset(i)), (s: WorkspaceStore) => s.blocks.get("TEXT")?.props?.asset, asset(1).asset],
    ["Ansicht", (s: WorkspaceStore, i: number) => { const v = [...s.views.values()][0]!; s.transact("t", (tx) => tx.put({ kind: "view", data: { ...v, name: `v${i}` } })); }, (s: WorkspaceStore) => [...s.views.values()][0]!.name, "v1"],
    ["Datenbanktitel", (s: WorkspaceStore, i: number) => { const d = [...s.databases.values()][0]!; s.transact("t", (tx) => tx.put({ kind: "database", data: { ...d, title: `v${i}` } })); }, (s: WorkspaceStore) => [...s.databases.values()][0]!.title, "v1"],
  ] as [string, (s: WorkspaceStore, i: number) => void, (s: WorkspaceStore) => unknown, unknown][])("%s lässt sich nicht als Text sichern: bleibt im Fenster", async (_, edit, shown, kept) => {
    const t = await onPage(3), before = JSON.stringify(shown(t.worker));
    edit(t.stores[0]!, 0);
    await later();
    edit(t.stores[1]!, 1);
    t.stores[1]!.setText(t.tasks[0]!, "Elsewhere");
    await t.up(0);
    await t.settle();
    expect(JSON.stringify(shown(t.worker))).not.toBe(before);
    expect(shown(t.stores[1]!)).toEqual(kept);
    expect(shown(t.stores[2]!)).toEqual(shown(t.worker));
    expect(t.notices).toEqual(["Changed in another window. This edit wasn’t saved. Copy your changes before reopening."]);
    expect(plainText(t.worker.blocks.get(t.tasks[0]!)?.text)).toBe("Elsewhere");
  });

  it("eine zweite Eingabe derselben Zelle, deren erste schon gespeichert war, liegt auf der Seite, auch wenn sie dasselbe sagt wie früher", async () => {
    const t = await setup(2), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore], row = t.parents[0]!;
    put(f1, row, "S", 1);
    await t.settle();
    put(f1, row, "S", 2);
    await t.settle();
    put(f0, row, "S", 9);
    put(f1, row, "S", 1);
    await t.settle();
    expect(named(t)).toEqual(["Amount: 1"]);
    expect(t.broken).toEqual([]);
  });

  it("ein Feld geleert, das andere geändert: Das Leeren stünde nicht auf der Seite, also bleibt alles im Fenster", async () => {
    const t = await onPage(2), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore];
    t.worker.setText("TEXT", "start");
    f0.transact("t", (tx) => tx.update("TEXT", (b) => { b.text = "theirs"; b.props = { caption: "theirs" }; }));
    f1.transact("t", (tx) => tx.update("TEXT", (b) => { b.text = ""; b.props = { caption: "mine" }; }));
    await t.settle();
    expect([plainText(f1.blocks.get("TEXT")?.text), f1.blocks.get("TEXT")?.props?.caption]).toEqual(["", "mine"]);
    expect(t.notices).toEqual([COPY_IT]);
  });

  it("für einen Gast und ohne dauerhaften Speicher gibt es keine eigene Seite: alles bleibt im Fenster", async () => {
    const t = await refusedCell();
    t.worker.userID = "g-1";
    await t.settle();
    expect(cells(t.f1, t.row, "S")).toEqual([6]);
    expect([t.notices, copies(t.worker)]).toEqual([[COPY_IT], []]);
  });
});

const PICTURE = { id: "X", type: "image", props: { asset: { id: "A", name: "photo.png" } } } as unknown as Partial<Block>;
const PARAGRAPH = { id: "X", type: "text", text: "keep me" } as Partial<Block>;

describe("Was nicht nachweislich ganz auf der Seite steht, bleibt im Fenster, und der Hinweis rät zum Kopieren", () => {
  it.each([["Absatz", PARAGRAPH], ["Bild", PICTURE]])("⌘Z holt einen gelöschten Block zurück und wird abgelehnt (%s)", async (_, extra) => {
    const t = await onPage(2, [extra]), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore], before = f1.blocks.get("X")!;
    f1.transact("Replace", (tx) => { tx.update("TEXT", (b) => { b.text = "new"; }); tx.remove("block:X"); });
    await t.settle();
    f0.setText("TEXT", "first");
    f1.undo();
    await t.settle();
    expect(f1.blocks.get("X")).toMatchObject({ type: before.type, ...(before.text === undefined ? {} : { text: before.text }), ...(before.props ? { props: before.props } : {}) });
    expect(plainText(t.worker.blocks.get("TEXT")?.text)).toBe("first");
    expect(t.notices).toEqual([COPY_IT]);
  });

  it.each([["Absatz", PARAGRAPH], ["Bild", PICTURE]])("⇧⌘Z fügt einen Block wieder ein und wird abgelehnt (%s)", async (_, extra) => {
    const t = await onPage(2), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore], at = f1.now();
    f1.transact("Insert", (tx) => { tx.update("TEXT", (b) => { b.text = "new"; }); tx.put({ kind: "block", data: { parent: f1.blocks.get("TEXT")!.parent, sk: "zz", createdAt: at, updatedAt: at, ...extra } as Block }); });
    f1.undo();
    await t.settle();
    f0.setText("TEXT", "first");
    f1.redo();
    await t.settle();
    expect(f1.blocks.get("X")).toMatchObject(extra);
    expect(t.notices).toEqual([COPY_IT]);
  });

  it("⌘Z an einer einzelnen Zelle wird abgelehnt", async () => {
    const t = await setup(2), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore], row = t.parents[0]!;
    put(f1, row, "S", 1);
    await t.settle();
    put(f1, row, "S", 6);
    await t.settle();
    put(f0, row, "S", 5);
    f1.undo();
    await t.settle();
    expect([t.worker, f1].map((s) => cells(s, row, "S"))).toEqual([[5], [5]]);
    expect([named(t), t.notices.length]).toEqual([["Amount: 1"], 1]);
  });

  it("zusammengeführt gespeichert, und das Fenster weiß es noch nicht: Die nächste, abgelehnte Eingabe setzt es nicht zurück", async () => {
    const t = await setup(2), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore], row = t.parents[0]!;
    f0.transact("t", (tx) => tx.update(row, (b) => { b.text = "Parent, theirs"; b.values = { ...b.values, S: num(5) }; }));
    await t.up(0);
    f1.setText(row, "mine, Parent");
    await t.up(1);
    while (f1.blocks.get(row)!.text === "mine, Parent" && !t.f1Saved(row)) await t.down(1);
    put(f1, row, "S", 6);
    await t.up(1);
    await t.settle();
    expect([t.worker, f1].map((s) => [plainText(s.blocks.get(row)?.text), ...cells(s, row, "S")])).toEqual(all(2, ["mine, Parent, theirs", 5]));
    expect([named(t), t.notices.length]).toEqual([["Amount: 6"], 1]);
  });

  it("eine neue Zeile neben einer abgelehnten Datei, eine weitere Zelle ist schon unterwegs: Die nächste Eingabe speichert sie", async () => {
    const t = await onPage(2), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore], at = f1.now();
    const file = (i: number) => ({ asset: { id: `A${i}`, name: `f${i}.png` } }) as unknown as Block["props"];
    setProps(f0, "TEXT", file(0));
    f1.transact("Paste", (tx) => {
      tx.update("TEXT", (b) => { b.props = { ...b.props, ...file(1) }; });
      tx.put({ kind: "block", data: { id: "NEW", type: "page", parent: `d:${t.databaseID}`, sk: "zz", text: "Fresh", values: { N: { text: { _0: "note" } }, S: num(3) }, createdAt: at, updatedAt: at } as unknown as Block });
    });
    put(f1, "NEW", "C", 4);
    await t.settle();
    expect(f1.blocks.get("NEW")).toMatchObject({ text: "Fresh", values: { N: { text: { _0: "note" } }, S: num(3), C: num(4) } });
    expect(f1.blocks.get("TEXT")?.props).toMatchObject(file(1)!);
    expect(new Set(t.notices)).toEqual(new Set([COPY_IT]));
    put(f1, "NEW", "W0", 5);
    await t.settle();
    for (const s of [t.worker, ...t.stores]) expect(s.blocks.get("NEW")).toMatchObject({ text: "Fresh", values: { N: { text: { _0: "note" } }, S: num(3), C: num(4), W0: num(5) } });
  });

  it("ein Absatz kommt in einen neuen Umschalter und wird abgelehnt: Gespeichert ist danach kein leerer Umschalter", async () => {
    const t = await onPage(2), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore], at = f1.now(), parent = f1.blocks.get("TEXT")!.parent;
    f0.setText("TEXT", "theirs");
    f1.transact("Wrap", (tx) => { tx.put({ kind: "block", data: { id: "TOGGLE", type: "toggle", parent, sk: "zz", text: "Title", createdAt: at, updatedAt: at } as Block }); tx.update("TEXT", (b) => { b.parent = "b:TOGGLE"; b.text = "mine"; }); });
    await t.settle();
    expect(t.worker.blocks.has("TOGGLE")).toBe(false);
    expect([f1.blocks.get("TOGGLE")?.text, f1.blocks.get("TEXT")?.text]).toEqual(["Title", "mine"]);
    expect(t.notices).toEqual([COPY_IT]);
  });

  it("nur das erste von mehreren Zeichen wird abgelehnt: Das ganze Wort liegt auf der Seite, bevor ein Hinweis sie nennt", async () => {
    const t = await onPage(2), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore];
    f0.setText("TEXT", "other words");
    for (const text of ["v", "ve", "ver", "vers"]) f1.setText("TEXT", text);
    await t.settle();
    expect([t.worker, f0, f1].map((s) => s.blocks.get("TEXT")?.text)).toEqual(all(3, "other words"));
    expect([copies(t.worker), named(t), t.notices.length]).toEqual([[["vers"]], ["vers"], 1]);
  });
});

const sorted = (v: object | undefined) => Object.entries(v ?? {}).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, idsIn(x as PropertyValue).length ? [...idsIn(x as PropertyValue)].sort() : x]);
/** `BASED_WINDOW_SEED`: bei welchem Startwert es losgeht, zum Nachstellen und zum Aufteilen langer Läufe. */
const RUNS = Number(process.env.BASED_WINDOW_RUNS ?? 40), FIRST = Number(process.env.BASED_WINDOW_SEED ?? 1), STEPS = 40;

/** Eine Bearbeitung über mehrere Blöcke: ersetzen und löschen, einfügen, oder eine Datei samt neuer Zeile. */
function severalBlocks(s: WorkspaceStore, databaseID: string, kind: number, tag: string, n: number) {
  const at = s.now(), parent = s.blocks.get("TEXT")!.parent, extra = [...s.blocks.values()].filter((b) => b.parent === parent && b.id.startsWith("P"));
  const add = (b: Partial<Block>) => ({ kind: "block", data: { createdAt: at, updatedAt: at, ...b } as Block }) as WireRecord;
  s.transact("Several", (tx) => {
    if (kind < 0.35 && extra.length) { tx.update("TEXT", (b) => { b.text = `text ${tag}`; }); tx.remove(`block:${extra[n % extra.length]!.id}`); }
    else if (kind < 0.7) { tx.update("TEXT", (b) => { b.text = `text ${tag}`; }); tx.put(add({ id: `P${tag}`, type: "text", parent, sk: `zz${n}`, text: `paragraph ${tag}` })); }
    else {
      tx.update("TEXT", (b) => { b.props = { ...b.props, asset: { id: `A${tag}`, name: `${tag}.png` } } as unknown as Block["props"]; });
      tx.put(add({ id: `R${tag}`, type: "page", parent: `d:${databaseID}`, sk: `zz${n}`, text: `row ${tag}`, values: { N: { text: { _0: `note ${tag}` } } as PropertyValue, C: num(1000 + n) } }));
    }
  });
}

const { deleteBlocks, moveBlocks, splitBlock } = blockCommands;
/** Absätze teilen, unter einen anderen schieben und das Ziel löschen; dazu Text, der mit dem eines anderen Fensters gleich beginnt. */
function structure(s: WorkspaceStore, kind: number, tag: string, n: number) {
  const parent = s.blocks.get("PAGE-END")!.parent, lines = [...s.blocks.values()].filter((b) => b.type === "text" && b.id !== "PAGE-END" && isShown(s, b.id) && (b.parent === parent || s.blocks.get(b.parent.slice(2))?.type === "text"));
  const line = lines[n % lines.length], target = lines[(n * 7 + 3) % lines.length];
  if (!line || !target) return;
  const text = plainText(line.text);
  if (kind < 0.3 && text.length > 3) splitBlock(s, line.id, Math.floor(text.length / 2));
  else if (kind < 0.5 && target.id !== line.id) moveBlocks(s, [line.id], target.id, "inside");
  else if (kind < 0.6 && lines.length > 3) deleteBlocks(s, [target.id]);
  else s.setText(line.id, `same start ${"1".repeat(1 + (n % 3))} ${tag}`);
}

it.each([["Felder und Relationen", {}], ["dazu Rückgängig und Wiederholen", { undoing: true }], ["dazu dieselbe Zelle in allen Fenstern", { undoing: true, sameCell: true }], ["dazu Löschen und gleich zurückholen", { undoing: true, restoring: "gleich" }], ["dazu mehrere Blöcke, neue Zeilen und Dateien", { undoing: true, sameCell: true, several: true }], ["alles zusammen", { undoing: true, sameCell: true, several: true, restoring: "gleich" }], ["Löschen und später zurückholen", { restoring: "später" }], ["dieselben Zellen, und Fenster laden neu", { sameCell: true, reloading: true }], ["alles zusammen, und Fenster laden neu", { undoing: true, sameCell: true, several: true, restoring: "gleich", reloading: true }], ["dieselben Zellen, und der Worker wechselt", { undoing: true, sameCell: true, switching: true }], ["Teilen, Verschieben und Löschen, gleiche Uhren, und Fenster laden neu", { splitting: true, sameCell: true, reloading: true }]] as [string, { splitting?: boolean; undoing?: boolean; sameCell?: boolean; several?: boolean; restoring?: string; reloading?: boolean; switching?: boolean }][])("drei Fenster durcheinander, %s: Kein Fenster gibt etwas auf, das nicht gespeichert ist oder auf der genannten Seite steht", async (_, mode) => {
  const { undoing, sameCell, several, restoring, reloading, switching, splitting } = mode, bad: string[] = [];
  let refusedRuns = 0, oneSided = 0, promises = 0, stuck = 0;
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    // Gleiche Uhren: Die Zeit steht, bis der Lauf sie weiterstellt.
    if (splitting) { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(1_800_000_000_000); }
    const t = await onPage(3, splitting ? [...[0, 1, 2, 3].map((x) => ({ id: `P${x}`, type: "text", text: `paragraph ${x}` }) as Partial<Block>), { id: "PAGE-END", type: "text", text: "end" }] : several ? [{ id: "P0", type: "text", text: "paragraph 0" }, { id: "P1", type: "text", text: "paragraph 1" }] : []), next = random(seed), pick = <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]!;
    const rows = [...t.parents, ...t.tasks];
    const back: (() => void)[] = [], shown = new Map<string, unknown[]>(), has = (s: WorkspaceStore) => rows.filter((r) => s.blocks.has(r));
    for (let n = 1; n <= STEPS; n++) {
      const i = Math.floor(next() * 3), s = t.stores[i]!, what = next(), tag = `${i}-${n}`;
      if (splitting && next() < 0.3) vi.setSystemTime(Date.now() + 1);
      if (switching && what > 0.98) { await t.failover(); continue; }
      if (reloading && what < 0.02) { await t.reload(i, Math.floor(next() * 4)); continue; }
      for (const r of has(s)) shown.set(`${i}/${r}`, t.stores.map((_s, w) => cells(s, r, `W${w}`)[0]));
      if (restoring && what > 0.94) {
        const row = pick(rows);
        if (!s.blocks.has(row)) continue;
        s.transact("Delete", (tx) => tx.remove(`block:${row}`));
        const step = s.lastUndoStep!;
        if (restoring === "gleich") s.undoStep(step);
        else back.push(() => s.undoStep(step));
      } else if (restoring === "später" && back.length && what > 0.9) back.shift()!();
      else if (restoring && !(t.parents.some((r) => s.blocks.has(r)) && t.tasks.some((r) => s.blocks.has(r)))) await t.down(i);
      // Was sich Fenster teilen. Jeder Wert kommt nur einmal vor.
      else if (sameCell && what < 0.03) s.setText(pick(has(s)), `title ${tag}`);
      else if (sameCell && what < 0.07) setCell(s, "ROW", next() < 0.5 ? 0 : 1, `cell ${tag}`);
      else if (splitting && what < 0.22) structure(s, next(), tag, n);
      else if (several && what < 0.14) severalBlocks(s, t.databaseID, next(), tag, n);
      else if (several && what < 0.16) put(s, pick([...s.blocks.values()].filter((b) => b.id.startsWith("R") && b.type === "page" && b.parent === `d:${t.databaseID}`).map((b) => b.id).concat(has(s))), "S", n);
      else if (what < 0.25) put(s, pick(restoring ? has(s) : rows), sameCell && what < 0.19 ? "S" : `W${i}`, n);
      else if (what < 0.4) setRelation(s, pick(restoring ? t.tasks.filter((r) => s.blocks.has(r)) : t.tasks), t.parent, next() < 0.25 ? [] : [pick(restoring ? t.parents.filter((r) => s.blocks.has(r)) : t.parents)]);
      else if (what < 0.5 && undoing) { if (next() < 0.7) s.undo(); else s.redo(); }
      else if (what < 0.75) await t.up(i);
      else await t.down(i);
    }
    back.forEach((f) => f());
    // Jede Spalte W0 bis W2 schreibt nur ein Fenster: Was es selbst zuletzt zeigt, muss bleiben.
    const there = t.stores.map((s) => new Set(has(s)));
    const last = t.stores.map((s, i) => rows.map((r) => (there[i]!.has(r) ? cells(s, r, `W${i}`)[0] : shown.get(`${i}/${r}`)?.[i])));
    await t.settle();
    // Hatte das Fenster die Zeile gerade gelöscht und sie steht am Ende doch (abgelehnt oder woanders zurückgeholt), gilt der Wert davor.
    // Ist sie am Ende weg, zählt das nur, wenn dieses Fenster sie gelöscht hatte oder ein anderes, das diesen Wert kannte.
    const deleted = (i: number, r: string, value: unknown) => !t.worker.blocks.has(r) && there.some((x, by) => !x.has(r) && (by === i || shown.get(`${by}/${r}`)?.[i] === value));
    const own = last.map((xs, i) => xs.map((x, at) => (deleted(i, rows[at]!, x) ? undefined : x)));
    const all = [t.worker, ...t.stores];
    // Mit Hinweis abgelehnt: Diese Zeile darf in diesem Fenster anders stehen. Alles Übrige muss trotzdem stimmen.
    const told = (i: number, r: string) => t.refused.has(`${i}/block:${r}`) || (!t.stores[i]!.blocks.has(r) && t.kept.has(`${i}/block:${r}`));
    const lost = t.stores.some((_s, i) => all.some((x, n) => rows.some((r, at) => !told(i, r) && !(n > 0 && told(n - 1, r)) && cells(x, r, `W${i}`)[0] !== own[i]![at])));
    const differs = (s: WorkspaceStore, r: string) => JSON.stringify(sorted(s.blocks.get(r)?.values)) !== JSON.stringify(sorted(t.worker.blocks.get(r)?.values));
    const apart = t.stores.some((s, i) => rows.some((r) => !told(i, r) && differs(s, r)));
    const silent = t.gone();
    const secret = [...unnamed(t), ...t.undecided()];
    if (t.refused.size) refusedRuns++;
    promises += t.notices.filter((n) => n.includes("Your version")).length;
    stuck += t.stores.reduce((n, s) => n + rows.filter((r) => differs(s, r)).length, 0);
    if (lost || apart || silent.length || t.broken.length || secret.length) bad.push(`${seed}:${lost ? " verloren" : ""}${apart ? " verschieden" : ""}${secret.map((x) => ` nennt niemand ${x}`).join("")}${silent.map((x) => ` still weg ${x.window}/${x.field}=${x.value}`).join("")} ${t.broken.join("; ")}`);
    // Nur gezählt: Ein Fenster kennt manchmal erst eine Seite einer Relation und schreibt dann auch nur diese (#984).
    const links = (r: string) => Object.values(t.worker.blocks.get(r)?.values ?? {}).flatMap(idsIn);
    if (rows.some((r) => links(r).some((to) => !links(to).includes(r)))) oneSided++;
    stopHosts();
    vi.useRealTimers();
  }
  // `stuck`: Zeilen, die am Ende in einem Fenster anders stehen als gespeichert.
  if (process.env.BASED_WINDOW_RUNS) process.stderr.write(`FUZZ ${JSON.stringify({ ...mode, runs: RUNS, refusedRuns, oneSided, promises, stuck, bad: bad.length, first: bad.slice(0, 8) })}\n`);
  expect(bad).toEqual([]);
}, 120_000);
