// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Fenster lädt neu, während Eingaben noch unterwegs sind, und ein anderes war an derselben Stelle schneller (#1008,
// #1011): Was niemandem widerspricht, ist danach gespeichert. Der Rest liegt auf einer Seite „Recovered: …“, die ein
// Hinweis nennt.
import { plainText, setRelation, setRelationLimitOne, type Block, type PropertyValue, type RichText, type WireRecord, type WorkspaceStore } from "@based/core";
import { afterEach, describe, expect, it } from "vitest";
import { JOURNAL_PREFIX } from "./client.js";
import { all, cells, copies, COPY_IT, idsIn, later, named, onPage, put, refusedCell, setCell, setProps, setup, stopHosts, unnamed } from "./windowsHarness.js";

afterEach(stopHosts);

type Windows = Awaited<ReturnType<typeof setup>>;
const setValue = (s: WorkspaceStore, id: string, column: string, v: unknown) => s.transact("Edit", (tx) => tx.update(id, (b) => { b.values = { ...b.values, [column]: v as PropertyValue }; }));
/** Die Blöcke auf allen Seiten „Recovered: …“. */
const linesOn = (s: WorkspaceStore) => [...s.blocks.values()].filter((b) => plainText(b.text).startsWith("Recovered: ")).flatMap((page) => s.children("b:" + page.id).map((id) => s.blocks.get(id)!));
/** Weitere Spalten der Datenbank. */
const addColumns = (t: Windows, columns: object[]) => t.worker.transact("Columns", (tx) => { const d = t.worker.databases.get(t.databaseID)!; tx.put({ kind: "database", data: { ...d, properties: [...d.properties, ...columns] } } as WireRecord); }, { undoable: false });
/** Fenster 0 speichert `theirs`, Fenster 1 hat `ours` noch unterwegs und lädt neu. `first`: wer zuerst geschrieben hat. */
async function race(t: Windows, first: "theirs" | "ours", theirs: (s: WorkspaceStore) => void, ours: (s: WorkspaceStore) => void, arrives = 0) {
  const [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore];
  for (const turn of first === "theirs" ? [0, 1] : [1, 0]) { if (turn) ours(f1); else theirs(f0); await later(); }
  while (t.waiting(0)) await t.up(0);
  await t.reload(1, arrives);
  await t.settle();
}

describe.each([["das andere Fenster schrieb zuerst", "theirs"], ["dieses Fenster schrieb zuerst", "ours"]] as const)("Nach dem Neuladen, %s", (_, first) => {
  it("ist die widerspruchsfreie Spalte gespeichert, die widersprüchliche liegt auf der genannten Seite (#1008)", async () => {
    const t = await setup(2), row = t.parents[0]!;
    await race(t, first, (s) => { put(s, row, "S", 5); put(s, row, "D", 9); }, (s) => { put(s, row, "S", 6); put(s, row, "C", 1); });
    expect([t.worker, ...t.stores].map((s) => cells(s, row, "S", "D", "C"))).toEqual([[5, 9, 1], [5, 9, 1], [5, 9, 1]]);
    expect(named(t)).toEqual(["Amount: 6"]);
  });

  it("bleiben beide Tabellenzellen einer Zeile, und die doppelt geschriebene liegt auf der Seite", async () => {
    const t = await onPage(2);
    await race(t, first, (s) => setCell(s, "ROW", 0, "theirs"), (s) => { setCell(s, "ROW", 0, "mine"); setCell(s, "ROW", 1, "right"); });
    expect([t.worker, ...t.stores].map((s) => s.blocks.get("ROW")?.props?.cells)).toEqual([["theirs", "right"], ["theirs", "right"], ["theirs", "right"]]);
    expect(named(t)).toEqual(["mine"]);
  });

  it("liegt eine widersprüchliche Bildunterschrift auf der Seite, und der Text daneben ist gespeichert", async () => {
    const t = await onPage(2);
    await race(t, first, (s) => setProps(s, "TEXT", { caption: "theirs" }), (s) => { setProps(s, "TEXT", { caption: "mine" }); s.setText("TEXT", "typed"); });
    expect([t.worker, ...t.stores].map((s) => [s.blocks.get("TEXT")?.text, s.blocks.get("TEXT")?.props?.caption])).toEqual([["typed", "theirs"], ["typed", "theirs"], ["typed", "theirs"]]);
    expect(named(t)).toEqual(["Caption: mine"]);
  });

  it("ist neben einem widersprüchlichen Titel die Zelle derselben Zeile gespeichert", async () => {
    const t = await setup(2), row = t.parents[0]!;
    await race(t, first, (s) => s.setText(row, "Theirs"), (s) => { s.setText(row, "Mine"); put(s, row, "C", 1); });
    expect([t.worker, ...t.stores].map((s) => [plainText(s.blocks.get(row)?.text), cells(s, row, "C")[0]])).toEqual([["Theirs", 1], ["Theirs", 1], ["Theirs", 1]]);
    expect(named(t)).toEqual(["Mine"]);
  });

  it("nennt der Hinweis jede Seite, wenn mehrere Zeilen widersprechen", async () => {
    const t = await setup(2), [a, b] = t.parents as [string, string];
    await race(t, first, (s) => { put(s, a, "S", 1); put(s, b, "S", 2); }, (s) => { put(s, a, "S", 3); put(s, b, "S", 4); });
    expect([a, b].map((row) => cells(t.worker, row, "S")[0])).toEqual([1, 2]);
    expect(named(t).sort()).toEqual(["Amount: 3", "Amount: 4"]);
  });
});

const OPTIONS = [{ id: "o1", name: "Red" }, { id: "o2", name: "Blue" }, { id: "o3", name: "Green" }];
const FILE = { id: "A1", name: "plan.pdf" };
describe("Nach dem Neuladen steht jede Art Eingabe auf der Seite", () => {
  it.each([
    ["Text mit Format", { type: "text" }, { text: { _0: "theirs" } }, { text: { _0: [{ t: "bold", b: true }] } }, ["Column: bold"]],
    ["Auswahl", { type: "select", options: OPTIONS }, { select: { _0: "o1" } }, { select: { _0: "o2" } }, ["Column: Blue"]],
    ["Mehrfachauswahl", { type: "multiSelect", options: OPTIONS }, { multiSelect: { _0: ["o1"] } }, { multiSelect: { _0: ["o2", "o3"] } }, ["Column: Blue, Green"]],
    ["Auswahl, deren Eintrag fehlt", { type: "select", options: OPTIONS }, { select: { _0: "o1" } }, { select: { _0: "gone" } }, ["Column: gone"]],
    ["Haken", { type: "checkbox" }, { checkbox: { _0: false } }, { checkbox: { _0: true } }, ["Column: Yes"]],
    ["Link", { type: "url" }, { url: { _0: "https://a.example" } }, { url: { _0: "https://b.example" } }, ["Column: https://b.example"]],
    ["Datei", { type: "files" }, { files: { _0: [] } }, { files: { _0: [{ name: "plan.pdf", asset: FILE }] } }, ["Column: plan.pdf", ""]],
  ])("%s", async (_, column, theirs, ours, lines) => {
    const t = await setup(2), row = t.parents[0]!;
    addColumns(t, [{ id: "X", name: "Column", ...column }]);
    await t.settle();
    await race(t, "theirs", (s) => setValue(s, row, "X", theirs), (s) => setValue(s, row, "X", ours));
    expect([t.worker, ...t.stores].map((s) => s.blocks.get(row)?.values?.X)).toEqual(all(3, theirs));
    expect(named(t)).toEqual(lines);
    if (lines.length > 1) expect(linesOn(t.worker)[1]).toMatchObject({ type: "pdf", props: { asset: FILE } });
  });

  it("ein Datum steht dort wie in der Zelle", async () => {
    const t = await setup(2), row = t.parents[0]!, day = (start: number) => ({ date: { _0: { start, includeTime: false } } });
    addColumns(t, [{ id: "X", name: "When", type: "date", dateFormat: "YYYY-MM-DD" }]);
    await t.settle();
    await race(t, "theirs", (s) => setValue(s, row, "X", day(771_692_800)), (s) => setValue(s, row, "X", day(781_692_800)));
    expect(named(t)).toEqual(["When: 2025-10-09"]);
  });

  it("ein Bild, das zwei Fenster am selben Block tauschen, liegt als Bild auf der Seite", async () => {
    const t = await onPage(2, [{ id: "PIC", type: "image", props: { asset: { id: "A0", name: "old.png" } } } as unknown as Partial<Block>]), asset = (n: number) => ({ id: `A${n}`, name: `new${n}.png`, mime: "image/png" });
    await race(t, "theirs", (s) => setProps(s, "PIC", { asset: asset(1) } as Block["props"]), (s) => setProps(s, "PIC", { asset: asset(2) } as Block["props"]));
    expect([t.worker, ...t.stores].map((s) => s.blocks.get("PIC")?.props?.asset)).toEqual(all(3, asset(1)));
    expect(linesOn(t.worker)).toMatchObject([{ type: "image", props: { asset: asset(2) } }]);
    expect(unnamed(t)).toEqual([]);
  });

  it("eine Unteraufgabe mit zwei Eltern behält den gespeicherten, beide Seiten passen zusammen, und die Seite verweist auf den anderen", async () => {
    const t = await setup(2), [a, b] = t.parents as [string, string], task = t.tasks[0]!;
    setRelationLimitOne(t.worker, t.databaseID, t.parent, true);
    await t.settle();
    await race(t, "theirs", (s) => setRelation(s, task, t.parent, [a]), (s) => setRelation(s, task, t.parent, [b]));
    const links = (s: WorkspaceStore, id: string) => Object.values(s.blocks.get(id)?.values ?? {}).flatMap(idsIn);
    expect([t.worker, ...t.stores].map((s) => [links(s, task), links(s, a), links(s, b)])).toEqual(all(3, [[a], [task], []]));
    expect(unnamed(t)).toEqual([]);
    expect(named(t).some((line) => line.endsWith("Other"))).toBe(true);
  });

  it("hat ein anderes Fenster die Zeile vorher gelöscht, liegt die Eingabe auf der Seite, und die Zeile bleibt weg", async () => {
    const t = await setup(2), row = t.parents[0]!;
    await race(t, "theirs", (s) => s.transact("Delete", (tx) => tx.remove(`block:${row}`)), (s) => put(s, row, "S", 6));
    expect([t.worker, ...t.stores].map((s) => s.blocks.has(row))).toEqual([false, false, false]);
    expect(named(t)).toEqual(["Amount: 6"]);
  });
});

describe("Ein geteilter Absatz nach dem Neuladen", () => {
  /** Enter mitten im Absatz: Der hintere Teil ist ein neuer Block. */
  const split = (s: WorkspaceStore, more: (tx: Parameters<Parameters<WorkspaceStore["transact"]>[1]>[0], base: Partial<Block>) => void = () => undefined) => s.transact("Split", (tx) => {
    const { parent } = s.blocks.get("TEXT")!, at = s.now(), base = { parent, sk: "z0V", createdAt: at, updatedAt: at };
    tx.update("TEXT", (b) => { b.text = "first"; });
    tx.put({ kind: "block", data: { ...base, id: "NEW", type: "text", text: "second" } as Block });
    more(tx, base);
  });

  it("liegt ganz auf der Seite, wenn ein anderes Fenster den Absatz geändert hat: Kein Teil steht doppelt oder fehlt", async () => {
    const t = await onPage(2);
    await race(t, "theirs", (s) => s.setText("TEXT", "theirs"), (s) => split(s));
    expect([t.worker, ...t.stores].map((s) => [s.blocks.get("TEXT")?.text, s.blocks.has("NEW")])).toEqual(all(3, ["theirs", false]));
    expect(named(t)).toEqual(["first", "second"]);
  });

  it("eine dabei angelegte Zeile und eine neue Datenbank sind trotzdem gespeichert", async () => {
    const t = await onPage(2);
    await race(t, "theirs", (s) => s.setText("TEXT", "theirs"), (s) => split(s, (tx, base) => {
      const { kind, data } = s.record(`database:${t.databaseID}`) as Extract<WireRecord, { kind: "database" }>;
      tx.put({ kind: "block", data: { ...base, id: "DBBLOCK", type: "database", props: { databaseID: "DB2" } } as Block });
      tx.put({ kind, data: { ...data, id: "DB2", blockID: "DBBLOCK", title: "New database" } });
      tx.put({ kind: "block", data: { ...base, id: "NEWROW", type: "page", parent: `d:${t.databaseID}`, text: "New row", values: { S: { number: { _0: 7 } } } } as Block });
    }));
    expect([plainText(t.worker.blocks.get("NEWROW")?.text), cells(t.worker, "NEWROW", "S"), t.worker.blocks.has("DBBLOCK"), t.worker.databases.has("DB2")]).toEqual(["New row", [7], true, true]);
    expect(named(t)).toEqual(["first", "second"]);
  });
});

describe("Nachholen ist wiederholbar", () => {
  it("starten zwei Fenster mit demselben Journal, gibt es eine Seite und einen Hinweis, und niemand nimmt Späteres zurück", async () => {
    const t = await setup(2), row = t.parents[0]!, key = `${JOURNAL_PREFIX}a`;
    await race(t, "theirs", (s) => put(s, row, "S", 5), (s) => { put(s, row, "S", 6); put(s, row, "C", 1); });
    put(t.stores[1]!, row, "S", 6);
    put(t.stores[1]!, row, "C", 1);
    t.clients[1]!.journalUnsaved(t.storage, key);
    const journal = t.storage.getItem(key)!;
    await t.reload(1, 0, key);
    await t.settle();
    const notices = t.notices.length, lines = copies(t.worker);
    put(t.stores[0]!, row, "C", 7);
    await t.settle();
    t.storage.setItem(key, journal);
    expect(await t.reload(0)).toBeUndefined();
    await t.settle();
    expect([copies(t.worker), t.notices.length]).toEqual([lines, notices]);
    expect(cells(t.worker, row, "C")).toEqual([7]);
    expect(t.storage.length).toBe(0);
  });

  it("weiß das Fenster schon von der Ablehnung und tippt weiter, steht nach dem Neuladen alles richtig", async () => {
    const t = await refusedCell();
    await t.up(0); await t.up(1);
    put(t.f1, t.row, "C", 1); // noch unterwegs, als die Ablehnung kommt
    await t.hearsRefusal(1);
    await t.reload(1);
    await t.settle();
    expect([t.worker, ...t.stores].map((s) => cells(s, t.row, "S", "C"))).toEqual(all(3, [5, 1]));
    expect([named(t), unnamed(t)]).toEqual([["Amount: 6"], []]);
  });

  it("war ⌘Z noch unterwegs, gilt es nach dem Neuladen in jedem Fenster", async () => {
    const t = await setup(2), row = t.parents[0]!, f1 = t.stores[1]!;
    put(f1, row, "S", 1);
    await t.settle();
    f1.transact("Clear", (tx) => tx.update(row, (b) => { b.values = {}; }));
    await t.settle();
    f1.undo();
    await t.reload(1);
    await t.settle();
    expect([t.worker, ...t.stores].map((s) => cells(s, row, "S"))).toEqual(all(3, [1]));
    expect(t.notices).toEqual([]);
  });

  it("gilt ⌘Z auch, wenn ein anderes Fenster die Zeile danach berührt, aber nichts daran geändert hat", async () => {
    const t = await setup(2), row = t.parents[0]!, [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore];
    put(f1, row, "S", 1);
    await t.settle();
    f1.transact("Clear", (tx) => tx.update(row, (b) => { b.values = {}; }));
    await t.settle();
    f1.undo();
    await later();
    put(f0, row, "C", 7);
    f0.undo();
    while (t.waiting(0)) await t.up(0);
    await t.reload(1);
    await t.settle();
    expect([t.worker, ...t.stores].map((s) => cells(s, row, "S", "C"))).toEqual(all(3, [1, undefined]));
  });

  it("holte ⌘Z eine gelöschte Zeile zurück, ist sie nach dem Neuladen in jedem Fenster wieder da", async () => {
    const t = await setup(2), row = t.parents[0]!, f1 = t.stores[1]!;
    put(f1, row, "S", 1);
    await t.settle();
    f1.transact("Delete", (tx) => tx.remove(`block:${row}`));
    await t.settle();
    f1.undo();
    await t.reload(1);
    await t.settle();
    expect([t.worker, ...t.stores].map((s) => cells(s, row, "S"))).toEqual(all(3, [1]));
  });

  it("kam nur das Löschen noch an und ⌘Z nicht mehr, ist die Zeile trotzdem wieder da", async () => {
    const t = await setup(2), row = t.parents[0]!, f1 = t.stores[1]!;
    put(f1, row, "S", 1);
    await t.settle();
    f1.transact("Delete", (tx) => tx.remove(`block:${row}`));
    f1.undo();
    await t.reload(1, 1);
    await t.settle();
    expect([t.worker, ...t.stores].map((s) => cells(s, row, "S"))).toEqual(all(3, [1]));
    expect(t.notices).toEqual([]);
  });

  it.each([["⌘Z", 1], ["eine zweite Eingabe", 7]] as const)("kam eine Eingabe noch an, ein anderes Fenster schrieb daneben, und %s kam nicht mehr an, gilt, was zuletzt dastand", async (_, last) => {
    const t = await setup(2), row = t.parents[0]!, [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore];
    put(f1, row, "S", 1);
    await t.settle();
    put(f1, row, "S", 6);
    if (last === 1) f1.undo();
    else put(f1, row, "S", last);
    await t.up(1);
    put(f0, row, "C", 9);
    await t.up(0);
    await t.reload(1);
    await t.settle();
    expect([t.worker, ...t.stores].map((s) => cells(s, row, "S", "C"))).toEqual(all(3, [last, 9]));
    expect([copies(t.worker), t.notices]).toEqual([[], []]);
  });
});

describe("Überzählige und doppelte Seiten (#1011)", () => {
  it("schnelles Tippen in zwei Fenstern: Das ganze Wort steht auf einer Seite, die der Hinweis nennt, und nichts davon im fremden Text", async () => {
    const t = await onPage(2), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore];
    f0.setText("TEXT", "other words");
    for (const text of ["M", "Mi", "Min", "Mine"]) f1.setText("TEXT", text);
    await t.settle();
    expect([t.worker, f0, f1].map((s) => s.blocks.get("TEXT")?.text)).toEqual(["other words", "other words", "other words"]);
    expect(copies(t.worker)).toEqual([["Mine"]]);
    expect(named(t)).toEqual(["Mine"]);
    expect(t.notices).toHaveLength(1);
  });

  it("lädt das Fenster neu, bevor es von der Ablehnung weiß, gibt es den Text einmal, und ein Hinweis nennt die Seite", async () => {
    const t = await onPage(2), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore];
    f0.setText("TEXT", "theirs");
    f1.setText("TEXT", "mine");
    await t.up(0);
    await t.reload(1, 1);
    await t.settle();
    expect(copies(t.worker)).toEqual([["mine"]]);
    expect(named(t)).toEqual(["mine"]);
  });

  it("nimmt jemand seine Eingabe zurück, bevor die Ablehnung da ist, entsteht keine Seite", async () => {
    const t = await onPage(2), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore];
    f0.setText("TEXT", "theirs");
    f1.setText("TEXT", "mine");
    await t.up(0); await t.up(1);
    expect(copies(t.worker)).toEqual([]);
    f1.undo();
    await t.settle();
    expect([copies(t.worker), t.notices.filter((n) => n.includes("Recovered"))]).toEqual([[], []]);
    expect([t.worker, f0].map((s) => s.blocks.get("TEXT")?.text)).toEqual(all(2, "theirs"));
  });

  it("wechselt mitten im Tippen der Worker, gibt es trotzdem eine Seite mit dem ganzen Wort", async () => {
    const t = await onPage(2), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore];
    f0.setText("TEXT", "other words");
    for (const text of ["M", "Mi", "Min"]) f1.setText("TEXT", text);
    await t.up(0); await t.up(1); await t.up(1);
    await t.failover();
    await t.settle();
    expect([t.worker, f0, f1].map((s) => s.blocks.get("TEXT")?.text)).toEqual(all(3, "other words"));
    expect([copies(t.worker), unnamed(t), t.undecided()]).toEqual([[["Min"]], [], []]);
  });
});

describe("Wechselt der Worker zwischen Ablehnung und Entscheidung (#1011)", () => {
  it("und die Eingabe passt beim zweiten Mal, entsteht keine Seite mit dem gespeicherten Wert", async () => {
    const t = await refusedCell();
    await t.up(0); await t.up(1);
    expect(copies(t.worker)).toEqual([]);
    t.stores[0]!.undo();
    await t.up(0);
    await t.failover();
    while (t.waiting(0)) await t.up(0); // der fremde Wert und sein ⌘Z sind beim neuen Worker, bevor die 6 kommt
    await t.settle();
    expect([t.worker, ...t.stores].map((s) => cells(s, t.row, "S"))).toEqual(all(3, [6]));
    expect([copies(t.worker), t.undecided()]).toEqual([[], []]);
  });

  it("und lehnt er die Fassung eines anderen Fensters ab, gilt trotzdem, was dieses Fenster darauf schon gespeichert hatte", async () => {
    const t = await setup(3), row = t.parents[0]!, [f0, f1, f2] = t.stores as [WorkspaceStore, WorkspaceStore, WorkspaceStore];
    put(f0, row, "S", 1);
    await t.up(0);
    await t.hears(1);
    put(f1, row, "S", 16);
    await t.up(1);
    put(f2, row, "D", 9);
    await t.up(2);
    await t.failover(); // alle schicken noch einmal: Die 1 passt nicht mehr zur gespeicherten 16
    f1.undo();
    await t.settle();
    expect([t.worker, ...t.stores].map((s) => cells(s, row, "S", "D"))).toEqual(all(4, [1, 9]));
    expect([t.heard[1], t.undecided()]).toEqual([[], []]);
  });

  it("und das Fenster zeigt die Eingabe nicht mehr, entsteht keine Seite", async () => {
    const t = await onPage(2), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore];
    f0.setText("TEXT", "theirs");
    f1.setText("TEXT", "mine");
    await t.up(0); await t.up(1);
    f1.undo();
    await t.hearsRefusal(1);
    await t.failover();
    await t.settle();
    expect([copies(t.worker), unnamed(t), t.undecided()]).toEqual([[], [], []]);
  });
});

describe("Testlücken aus #1015 (#1011)", () => {
  const change = (s: WorkspaceStore, id: string, text: RichText) => s.transact("Edit", (tx) => tx.update(id, (b) => { b.text = text; }));
  it("Formatierung und Links bleiben auch in Text ohne Spaltennamen", async () => {
    const t = await onPage(2), text = [{ t: "bold", b: true }, { t: " and " }, { t: "site", m: { link: "https://example.com" } }] as RichText;
    change(t.stores[0]!, "TEXT", "theirs");
    change(t.stores[1]!, "TEXT", text);
    await t.settle();
    expect(linesOn(t.worker).map((b) => b.text)).toEqual([text]);
    expect(named(t)).toEqual(["bold and site"]);
  });

  it("nimmt der Speicher die Seite nicht an, behält das Fenster die Eingabe, und der Hinweis nennt den Platzmangel", async () => {
    const t = await refusedCell(), real = t.db.run.bind(t.db);
    let tries = 0;
    await t.up(0); await t.up(1);
    await t.hears(1);
    t.db.run = () => { tries++; throw new Error("database or disk is full"); };
    await t.up(1);
    t.db.run = real;
    await t.hears(1);
    expect([tries > 0, t.notices]).toEqual([true, [expect.stringContaining("the disk is full")]]);
    expect([cells(t.f1, t.row, "S"), copies(t.worker)]).toEqual([[6], []]);
    await t.reload(1);
    await t.settle();
    expect([t.shows("S"), named(t)]).toEqual([all(3, [5]), ["Amount: 6"]]);
  });

  it("eine Auswahl, deren Eintrag es nicht gibt, lässt sich nicht als Text sichern: Sie bleibt im Fenster", async () => {
    const t = await setup(2), row = t.parents[0]!;
    addColumns(t, [{ id: "X", name: "Column", type: "select", options: OPTIONS }]);
    await t.settle();
    t.stores.forEach((s, i) => setValue(s, row, "X", { select: { _0: i ? "gone" : "o1" } }));
    await t.settle();
    expect(t.stores[1]!.blocks.get(row)?.values?.X).toEqual({ select: { _0: "gone" } });
    expect([t.notices, copies(t.worker)]).toEqual([[COPY_IT], []]);
  });

  it("speichert der Worker nicht dauerhaft, gibt es keine eigene Seite", async () => {
    const t = await refusedCell();
    t.lasting(false);
    await t.settle();
    expect(cells(t.f1, t.row, "S")).toEqual([6]);
    expect([t.notices, copies(t.worker)]).toEqual([[COPY_IT], []]);
  });
});

describe("Zahlen stehen auf der Seite wie in ihrer Spalte (#1011)", () => {
  it.each([["percent", 0.25, "25%"], ["percent", 0.256789, "25.68% (25.6789%)"], ["euro", 1234.5, "€1,234.50"], ["numberWithCommas", 1234567, "1,234,567"], ["number", 0.25, "0.25"]])("%s: %d wird %s", async (format, n, shown) => {
    const t = await setup(2), row = t.parents[0]!;
    t.worker.transact("Format", (tx) => { const d = t.worker.databases.get(t.databaseID)!; tx.put({ kind: "database", data: { ...d, properties: d.properties.map((p) => (p.id === "S" ? { ...p, numberFormat: format } : p)) } } as WireRecord); }, { undoable: false });
    await t.settle();
    put(t.stores[0]!, row, "S", 9);
    put(t.stores[1]!, row, "S", n);
    await t.settle();
    expect(copies(t.worker)).toEqual([[`Amount: ${shown}`]]);
    expect(named(t)).toEqual([`Amount: ${shown}`]);
  });
});
