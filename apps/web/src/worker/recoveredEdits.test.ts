// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Fünf Regeln für Eingaben, die der Worker nicht speichern konnte (#1008, #1011): Seiten „Recovered: …“ löscht niemand
// automatisch. Eine fertige Seite wird nie weiter benutzt. Jede Bearbeitung hat ihre eigene Kennung. Gespeichert ist nur,
// was der Worker als diese Bearbeitung bestätigt hat. Der Platz eines Blocks wird am gespeicherten Stand geprüft.
import { blockCommands, createPage, plainText, setPageFormat, type Block, type WireRecord, type WorkspaceStore } from "@based/core";
import type { SqlitePersistence } from "@based/sync";
import { afterEach, describe, expect, it, vi } from "vitest";
import { JOURNAL_PREFIX } from "./client.js";
import { all, cells, copies, devices, isShown, later, named, onPage, put, refusedCell, setup, stopHosts, unnamed } from "./windowsHarness.js";

afterEach(() => { stopHosts(); vi.useRealTimers(); });

const { deleteBlocks, moveBlocks, splitBlock } = blockCommands;
const KEY = `${JOURNAL_PREFIX}a`;
const pagesOf = (s: WorkspaceStore): Block[] => [...s.blocks.values()].filter((b) => plainText(b.text).startsWith("Recovered: ") && b.type === "page");
const textOf = (s: WorkspaceStore, id: string): string => plainText(s.blocks.get(id)?.text);
const lineWith = (s: WorkspaceStore, text: string): Block | undefined => [...s.blocks.values()].find((b) => b.type === "text" && plainText(b.text) === text);
describe("Gespeicherte Seiten löscht niemand automatisch", () => {
  it("solange das Fenster nicht entschieden hat, entsteht keine Seite, die ein anderes Gerät schon bearbeiten könnte", async () => {
    const t = await refusedCell(), d = await devices(t);
    await t.up(0); await t.up(1);
    await d.sync(2);
    const line = lineWith(d.b, "Amount: 6");
    if (line) d.b.setText(line.id, "Edited there");
    const there = copies(d.b);
    t.f1.undo();
    await t.settle();
    await d.sync(3);
    expect([t.worker, d.b, d.server].map((s) => copies(s))).toEqual(all(3, there));
    expect(there).toEqual([]);
  });

  it("nimmt das Fenster seine Eingabe nach dem Hinweis zurück, bleiben Seite, Name, Platz und Änderungen anderer Geräte", async () => {
    const t = await refusedCell(), d = await devices(t);
    await t.settle();
    await d.sync(2);
    const [page] = pagesOf(d.b), parent = createPage(d.b, { title: "Folder" });
    d.b.setText(lineWith(d.b, "Amount: 6")!.id, "Edited there");
    d.b.transact("Move", (tx) => tx.update(page!.id, (b) => { b.parent = `b:${parent}`; b.text = "My page"; }));
    put(t.f1, t.row, "S", 7);
    t.f1.undo();
    await t.settle();
    await d.sync(3);
    expect([t.worker, d.b, d.server].map((s) => [textOf(s, page!.id), s.blocks.get(page!.id)?.parent, s.children(`b:${page!.id}`).map((id) => textOf(s, id))])).toEqual(all(3, ["My page", `b:${parent}`, ["Edited there"]]));
  });
});

describe("Solange nichts entschieden ist, zeigt das Fenster die Eingabe", () => {
  it("auch wenn ein anderes Fenster den Block inzwischen löscht: Er geht erst, wenn die Seite da ist", async () => {
    const t = await onPage(2), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore];
    f0.setText("TEXT", "theirs");
    f1.setText("TEXT", "mine");
    await t.up(0); await t.up(1);
    deleteBlocks(f0, ["TEXT"]);
    await t.up(0);
    await t.hears(1);
    expect([textOf(f1, "TEXT"), copies(t.worker)]).toEqual(["mine", []]);
    await t.settle();
    expect([t.worker, ...t.stores].map((s) => s.blocks.has("TEXT"))).toEqual(all(3, false));
    expect(named(t)).toEqual(["mine"]);
  });
});

describe("Eine fertige Seite wird nie weiter benutzt", () => {
  /** `blue` liegt auf einer Seite. Mit der geschieht `change`, dann schreiben dieselben Fenster `dog` und `cat`, und das zweite lädt neu. */
  async function again(change: (t: Awaited<ReturnType<typeof setup>>, page: string) => void, reloads: boolean) {
    const t = await onPage(2), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore];
    f0.setText("TEXT", "red");
    f1.setText("TEXT", "blue");
    await t.settle();
    const page = pagesOf(t.worker)[0]!.id;
    change(t, page);
    await t.settle();
    await later();
    t.stores[0]!.setText("TEXT", "dog");
    t.stores[1]!.setText("TEXT", "cat");
    await t.up(0);
    if (reloads) await t.reload(1);
    await t.settle();
    return { t, page };
  }

  it.each([["nach dem Neuladen", true], ["ohne Neuladen", false]])("liegt sie unter einer freigegebenen, kommt die nächste Eingabe auf eine private (%s)", async (_, reloads) => {
    const { ShareService } = await vi.importActual<{ ShareService: new (s: WorkspaceStore, p: SqlitePersistence) => {
      createLink(kind: string, page: string, role: string, by: { kind: "owner" }): { link: unknown }; canRead(p: unknown, r: WireRecord): boolean; close(): void;
    } }>("../../../server/src/share.ts");
    let canRead = (_id: string): boolean => false, close = (): void => undefined;
    const { t, page } = await again((w, id) => {
      const open = createPage(w.worker, { title: "Open" }), share = new ShareService(w.worker, w.persistence), { link } = share.createLink("access", open, "view", { kind: "owner" });
      w.worker.transact("Move", (tx) => tx.update(id, (b) => { b.parent = `b:${open}`; }));
      canRead = (block) => share.canRead({ kind: "link", link }, { kind: "block", data: w.worker.blocks.get(block)! });
      close = () => share.close();
    }, reloads);
    expect([canRead(page), canRead(lineWith(t.worker, "blue")!.id)]).toEqual([true, true]);
    expect(canRead(lineWith(t.worker, "cat")!.id)).toBe(false);
    expect(named(t).sort()).toEqual(["blue", "cat"]);
    close();
  });

  it.each([["nach dem Neuladen", true], ["ohne Neuladen", false]])("eine gesperrte, umbenannte Seite bekommt keine weiteren Zeilen (%s)", async (_, reloads) => {
    const { t, page } = await again((w, id) => { setPageFormat(w.worker, id, { locked: true }); w.worker.setText(id, "Recovered: mine"); }, reloads);
    expect([textOf(t.worker, page), t.worker.children(`b:${page}`).map((id) => textOf(t.worker, id))]).toEqual(["Recovered: mine", ["blue"]]);
    expect(copies(t.worker).sort()).toEqual([["blue"], ["cat"]]);
  });
});

describe("Jede Bearbeitung hat ihre eigene Kennung", () => {
  it("tragen zwei Eingaben zweier Fenster denselben Stempel, liegt jede auf ihrer Seite", async () => {
    const t = await onPage(3), [a, b, c] = t.stores as [WorkspaceStore, WorkspaceStore, WorkspaceStore], start = Date.now() + 60_000;
    vi.useFakeTimers({ toFake: ["Date"], now: start });
    a.setText("TEXT", "red");
    vi.setSystemTime(start + 1);
    b.setText("TEXT", "bl");
    vi.setSystemTime(start + 2);
    b.setText("TEXT", "blue");
    c.setText("TEXT", "green");
    expect(c.blocks.get("TEXT")?.stamp).toEqual(b.blocks.get("TEXT")?.stamp);
    await t.up(0);
    await t.reload(1);
    await t.reload(2);
    await t.settle();
    expect(textOf(t.worker, "TEXT")).toBe("red");
    expect(named(t).sort()).toEqual(["blue", "green"]);
    expect(t.storage.length).toBe(0);
  });

  it("lädt das Fenster nochmals neu, bevor der Hinweis ankam, kommt er danach, und es bleibt bei einer Seite", async () => {
    const t = await onPage(2), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore];
    f0.setText("TEXT", "theirs");
    await t.up(0);
    await later();
    f1.setText("TEXT", "mine");
    t.clients[1]!.journalUnsaved(t.storage, KEY);
    t.drop(1);
    await t.boot(1);
    await t.up(1);
    expect(copies(t.worker)).toEqual([["mine"]]);
    await t.reload(1);
    await t.settle();
    expect(copies(t.worker)).toEqual([["mine"]]);
    expect(t.heard[1]!.filter((n) => n.includes("“Recovered: mine”"))).toHaveLength(1);
    expect([named(t), unnamed(t), t.storage.length]).toEqual([["mine"], [], 0]);
  });
});

describe("Gespeichert ist nur, was der Worker als diese Bearbeitung bestätigt hat", () => {
  it.each([["nach dem Neuladen", true], ["ohne Neuladen", false]])("fängt ein fremder Text genauso an, ist die eigene Eingabe trotzdem nicht gespeichert (%s)", async (_, reloads) => {
    const t = await onPage(2), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore];
    f0.setText("TEXT", "1000");
    f1.setText("TEXT", "1");
    f1.setText("TEXT", "10");
    await t.up(0);
    if (reloads) await t.reload(1);
    await t.settle();
    expect([t.worker, ...t.stores].map((s) => textOf(s, "TEXT"))).toEqual(all(3, "1000"));
    expect(named(t)).toEqual(["10"]);
  });

  it("kam die Eingabe noch an, und jemand schrieb danach weiter, steht sie nach dem Neuladen weder doppelt noch auf einer Seite", async () => {
    const t = await onPage(2), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore];
    f1.setText("TEXT", "start here");
    t.clients[1]!.journalUnsaved(t.storage, KEY);
    await t.up(1);
    await t.hears(0);
    f0.setText("TEXT", "start here and there");
    await t.up(0);
    await t.reload(1);
    await t.settle();
    expect([t.worker, ...t.stores].map((s) => textOf(s, "TEXT"))).toEqual(all(3, "start here and there"));
    expect([copies(t.worker), t.notices]).toEqual([[], []]);
  });
});

describe("Der Platz eines Blocks wird am gespeicherten Stand geprüft", () => {
  it.each([["deleteBlocks", (s: WorkspaceStore) => void deleteBlocks(s, ["TARGET"])], ["Papierkorb", (s: WorkspaceStore) => s.transact("Trash", (tx) => tx.update("TARGET", (b) => { b.trashedAt = s.now(); }))]])(
    "ist das Ziel inzwischen weg (%s), bleibt der fremde Text, wo er war", async (_, remove) => {
      // Kein Aufklappblock: Den klappt das Verschieben auf und ändert ihn damit selbst.
      const t = await onPage(2, [{ id: "TARGET", type: "bulletedList", text: "Target" }]), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore];
      moveBlocks(f1, ["TEXT"], "TARGET", "inside");
      f1.setText("TEXT", "mine");
      expect(f1.blocks.get("TEXT")?.parent).toBe("b:TARGET");
      remove(f0);
      f0.setText("TEXT", "theirs");
      while (t.waiting(0)) await t.up(0);
      await t.reload(1);
      await t.settle();
      expect([t.worker, ...t.stores].map((s) => [textOf(s, "TEXT"), isShown(s, "TEXT")])).toEqual(all(3, ["theirs", true]));
      expect(named(t)).toEqual(["mine"]);
    });

  it("lägen zwei Blöcke danach ineinander, bleibt jeder sichtbar", async () => {
    const t = await onPage(2, [{ id: "A", type: "toggle", text: "A" }, { id: "B", type: "toggle", text: "B" }]), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore];
    moveBlocks(f1, ["A"], "B", "inside");
    f1.setText("A", "mine");
    moveBlocks(f0, ["B"], "A", "inside");
    f0.setText("A", "theirs");
    while (t.waiting(0)) await t.up(0);
    await t.reload(1);
    await t.settle();
    expect(t.worker.blocks.get("B")?.parent).toBe("b:A");
    expect(t.worker.blocks.get("A")?.parent).not.toBe("b:B");
    expect([textOf(t.worker, "A"), named(t)]).toEqual(["theirs", ["mine"]]);
  });
});

describe("Auf der Seite steht jede Eingabe vollständig", () => {
  it("teilt Enter einen Text in zwei gleiche Absätze, stehen beide da", async () => {
    const t = await onPage(2), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore];
    f1.setText("TEXT", "repeatrepeat");
    splitBlock(f1, "TEXT", 6);
    f0.setText("TEXT", "theirs");
    while (t.waiting(0)) await t.up(0);
    await t.reload(1);
    await t.settle();
    expect(textOf(t.worker, "TEXT")).toBe("theirs");
    expect(named(t)).toEqual(["repeat", "repeat"]);
  });

  it("lässt das Format der Spalte die Uhrzeit weg, steht der ganze Zeitpunkt dahinter", async () => {
    const t = await setup(2), row = t.parents[0]!, at = (start: number) => ({ date: { _0: { start, includeTime: true } } });
    t.worker.transact("Columns", (tx) => { const db = t.worker.databases.get(t.databaseID)!; tx.put({ kind: "database", data: { ...db, properties: [...db.properties, { id: "X", name: "When", type: "date", dateFormat: "YYYY-MM-DD" }] } } as WireRecord); }, { undoable: false });
    await t.settle();
    const noon = new Date(2025, 9, 9, 12, 5).getTime() / 1000 - 978_307_200;
    const write = (s: WorkspaceStore, start: number) => s.transact("Edit", (tx) => tx.update(row, (b) => { b.values = { ...b.values, X: at(start) } as unknown as NonNullable<Block["values"]>; }));
    write(t.stores[0]!, noon + 7200);
    write(t.stores[1]!, noon);
    await t.up(0);
    await t.reload(1);
    await t.settle();
    expect(named(t)).toHaveLength(1);
    expect(named(t)[0]).toMatch(/^When: 2025-10-09 \(.*12:05.*\)$/);
  });
});

describe("Der Speicher nimmt beim Nachholen nichts an", () => {
  it("bleibt das Journal unverändert, und der nächste Start bringt alles", async () => {
    const t = await setup(2), row = t.parents[0]!, real = t.db.run.bind(t.db);
    put(t.stores[0]!, row, "S", 5);
    await t.up(0);
    await later();
    put(t.stores[1]!, row, "S", 6);
    put(t.stores[1]!, row, "C", 1);
    t.clients[1]!.journalUnsaved(t.storage, KEY);
    t.drop(1);
    await t.boot(1);
    const journal = t.storage.getItem(KEY)!;
    let tries = 0;
    t.db.run = () => { tries++; throw new Error("database or disk is full"); };
    while (t.waiting(1)) await t.up(1);
    await t.hears(1);
    t.db.run = real;
    expect(tries).toBeGreaterThan(0);
    expect(t.storage.getItem(KEY)).toBe(journal);
    expect(t.heard[1]!.filter((n) => n.includes("Recovered"))).toEqual([]);
    await t.reload(1);
    await t.settle();
    expect([t.worker, ...t.stores].map((s) => cells(s, row, "S", "C"))).toEqual(all(3, [5, 1]));
    expect([named(t), t.storage.length]).toEqual([["Amount: 6"], 0]);
  });
});
