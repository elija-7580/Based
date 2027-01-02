// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Ein Gerät löscht einen Record und holt ihn zurück, ein anderes hat ihn inzwischen geändert (Issue 999): Nach dem
// Zurückholen steht die fremde Änderung wieder darin. Ein gewolltes Löschen gilt weiter.
import { describe, expect, it, vi } from "vitest";
import { addProperty, addRow, createDatabase, deleteProperty, keyOf, renameProperty, setSubItems, type PropertyValue, type WireRecord } from "@based/core";
import { openWorkspace, SyncClient, type SqlDatabase } from "../src/index.js";
import { DELETED_KEEP_MS } from "../src/deleted-records.js";
import { openNodeDatabase } from "../src/drivers/node.js";
import { FakeServer } from "./fake-server.js";

const DELETED = "sync.deleted.";
let clock = 1_800_000_000_000;

function device(server: FakeServer, node: string, db: SqlDatabase = openNodeDatabase()) {
  const { store, persistence } = openWorkspace(db, { node, propertyRecords: server.store.propertyRecords });
  store.clock.wallClock = () => (clock += 1);
  const line = { loseReply: false };
  const sync = new SyncClient(store, persistence, {
    baseURL: "https://based.test/", token: server.token, pageSize: 500,
    fetch: async (input, init) => {
      const reply = await server.fetch(input, init);
      if (line.loseReply && init?.method === "POST") throw new TypeError("reply lost");
      return reply;
    },
  });
  return { store, persistence, db, sync, line };
}
type Device = ReturnType<typeof device>;

describe.each([
  { name: "Spalten im Datenbank-Record (Protokoll 2)", propertyRecords: false },
  { name: "Spalten als eigene Records (Protokoll 3)", propertyRecords: true },
])("Gelöscht, anderswo geändert, zurückgeholt · $name", ({ propertyRecords }) => {
  async function setup() {
    const server = new FakeServer({ propertyRecords });
    server.store.clock.wallClock = () => (clock += 1);
    const a = device(server, "AAAAAAAA"), b = device(server, "BBBBBBBB");
    const { databaseID } = createDatabase(a.store, { parent: "w", title: "Aufgaben" });
    const row = addRow(a.store, databaseID)!;
    a.store.transact("Text", (tx) => tx.put({ kind: "block", data: { id: "text", type: "paragraph", parent: `b:${row}`, sk: "a", text: "eins zwei drei", createdAt: 0, updatedAt: 0 } } as WireRecord));
    set(a, row, "C", 1);
    for (const d of [a, b, a]) await d.sync.syncOnce();
    clock += 60_000;
    return { server, a, b, row };
  }
  const set = (d: Device, row: string, property: string, n: number) => {
    clock += 1000;
    d.store.transact("Set", (tx) => tx.setCell(row, property, { number: { _0: n } } as unknown as PropertyValue));
  };
  const remove = (d: Device, ...ids: string[]) => {
    clock += 1000;
    d.store.transact("Delete", (tx) => { for (const id of ids) tx.remove(keyOf("block", id)); });
  };
  const cells = (d: { store: Device["store"] }, row: string) => {
    const b = d.store.blocks.get(row);
    return b && Object.fromEntries(Object.entries(b.values ?? {}).map(([k, v]) => [k, (v as { number?: { _0: number } }).number?._0]));
  };
  /** Jeder gleicht ab, bis nichts mehr dazukommt; dann zeigen alle dasselbe. */
  async function settle(server: FakeServer, ...all: Device[]) {
    for (let quiet = 0, i = 0; quiet < 2; i++) {
      expect(i).toBeLessThan(12); // kein Hin und Her
      const seq = server.persistence.maxSeq();
      for (const d of all) { clock += 50; await d.sync.syncOnce(); }
      quiet = server.persistence.maxSeq() === seq ? quiet + 1 : 0;
    }
    for (const d of all) expect(d.store.allRecords().filter((r) => r.data.stamp?.millis !== 0).length).toBe(server.store.allRecords().filter((r) => r.data.stamp?.millis !== 0).length);
  }

  it("B ändert, A löscht ohne es zu wissen, gleicht ab und holt zurück", async () => {
    const { server, a, b, row } = await setup();
    set(b, row, "D", 9);
    await b.sync.syncOnce();
    remove(a, row);
    await a.sync.syncOnce();
    expect(cells(server, row)).toBeUndefined();
    clock += 1000;
    a.store.undo();
    await settle(server, a, b);
    for (const d of [a, b, server]) expect(cells(d, row)).toEqual({ C: 1, D: 9 });
    expect(a.persistence.metaKeys(DELETED)).toEqual([]);
  });

  it("A holt zurück, bevor das Löschen abgeglichen ist", async () => {
    const { server, a, b, row } = await setup();
    set(b, row, "D", 9);
    await b.sync.syncOnce();
    remove(a, row);
    a.store.undo();
    await settle(server, a, b);
    for (const d of [a, b, server]) expect(cells(d, row)).toEqual({ C: 1, D: 9 });
  });

  it("das Löschen ist schon beim Server, B ändert danach, A holt zurück, bevor es davon erfährt", async () => {
    const { server, a, b, row } = await setup();
    remove(a, row);
    await a.sync.syncOnce();
    set(b, row, "D", 9);
    await b.sync.syncOnce();
    clock += 1000;
    a.store.undo();
    await settle(server, a, b);
    for (const d of [a, b, server]) expect(cells(d, row)).toEqual({ C: 1, D: 9 });
  });

  it("B hat offline geändert und verliert die Zeile beim Abgleich: Nach dem Zurückholen steht seine Änderung wieder darin", async () => {
    const { server, a, b, row } = await setup();
    set(b, row, "D", 9);
    remove(a, row);
    await a.sync.syncOnce();
    await b.sync.syncOnce();
    expect(cells(b, row)).toBeUndefined();
    clock += 1000;
    a.store.undo();
    await settle(server, a, b);
    for (const d of [a, b, server]) expect(cells(d, row)).toEqual({ C: 1, D: 9 });
    expect(b.persistence.metaKeys(DELETED)).toEqual([]);
  });

  it("eigene, noch nicht abgeglichene Änderungen und fremde stehen danach beide darin", async () => {
    const { server, a, b, row } = await setup();
    set(b, row, "D", 9);
    await b.sync.syncOnce();
    set(a, row, "E", 5);
    remove(a, row);
    await a.sync.syncOnce();
    a.store.undo();
    await settle(server, a, b);
    for (const d of [a, b, server]) expect(cells(d, row)).toEqual({ C: 1, D: 9, E: 5 });
  });

  it("Text: Was B hineinschrieb, steht nach dem Zurückholen wieder im Absatz", async () => {
    const { server, a, b } = await setup();
    clock += 1000;
    b.store.setText("text", "eins zwei drei vier");
    await b.sync.syncOnce();
    remove(a, "text");
    await a.sync.syncOnce();
    a.store.undo();
    await settle(server, a, b);
    for (const d of [a, b, server]) expect(d.store.blocks.get("text")?.text).toBe("eins zwei drei vier");
  });

  it("nach einem Neustart zurückgeholt", async () => {
    const { server, a, b, row } = await setup();
    const before = a.store.record(keyOf("block", row))!;
    set(b, row, "D", 9);
    await b.sync.syncOnce();
    remove(a, row);
    await a.sync.syncOnce();
    const again = device(server, "AAAAAAAA", a.db);
    clock += 1000;
    again.store.transact("Undo", (tx) => tx.put(structuredClone(before)));
    await settle(server, again, b);
    for (const d of [again, b, server]) expect(cells(d, row)).toEqual({ C: 1, D: 9 });
  });

  it("ein gewolltes Löschen gilt weiter, auch gegen eine Änderung kurz davor", async () => {
    const { server, a, b, row } = await setup();
    set(b, row, "D", 9);
    await b.sync.syncOnce();
    remove(a, "text", row);
    await settle(server, a, b);
    for (const d of [a, b, server]) expect(cells(d, row)).toBeUndefined();
  });

  it("hat nach dem Zurückholen schon jemand weitergearbeitet, bleibt es dabei", async () => {
    const { server, a, b, row } = await setup();
    set(b, row, "C", 2);
    remove(a, row);
    await a.sync.syncOnce();
    await b.sync.syncOnce();
    a.store.undo();
    set(a, row, "C", 3);
    await settle(server, a, b);
    for (const d of [a, b, server]) expect(cells(d, row)).toEqual({ C: 3 });
  });

  it("geht B die Antwort verloren und A schreibt nach dem Zurückholen weiter, steht nichts doppelt da", async () => {
    const { server, a, b } = await setup();
    clock += 1000;
    b.store.setText("text", "eins zwei drei vier");
    b.line.loseReply = true;
    await expect(b.sync.syncOnce()).rejects.toThrow("reply lost");
    b.line.loseReply = false;
    remove(a, "text");
    await a.sync.syncOnce();
    a.store.undo();
    await a.sync.syncOnce();
    clock += 1000;
    a.store.setText("text", a.store.blocks.get("text")!.text + " fünf");
    await settle(server, a, b);
    for (const d of [a, b, server]) expect(d.store.blocks.get("text")?.text).toBe("eins zwei drei vier fünf");
  });

  it("ein drittes Gerät belebt die Zeile mit einer späteren Änderung: Die verdrängte kommt dazu", async () => {
    const { server, a, b, row } = await setup();
    const c = device(server, "CCCCCCCC");
    await c.sync.syncOnce();
    set(b, row, "D", 9);
    await b.sync.syncOnce();
    remove(a, row);
    await a.sync.syncOnce();
    set(c, row, "E", 5);
    await settle(server, c, a, b);
    for (const d of [a, b, c, server]) expect(cells(d, row)).toEqual({ C: 1, D: 9, E: 5 });
  });

  it.each([{ undo: false }, { undo: true }])("selbst geändert und gelöscht, ohne abzugleichen, dann belebt B die Zeile: Beide Änderungen stehen darin (⌘Z: $undo)", async ({ undo }) => {
    const { server, a, b, row } = await setup();
    set(a, row, "E", 5);
    a.store.setText("text", "null eins zwei drei");
    remove(a, row, "text");
    set(b, row, "D", 9);
    clock += 1000;
    b.store.setText("text", "eins zwei drei vier");
    await b.sync.syncOnce();
    if (undo) a.store.undo();
    await settle(server, a, b);
    for (const d of [a, b, server]) {
      expect(cells(d, row)).toEqual({ C: 1, D: 9, E: 5 });
      expect(d.store.blocks.get("text")?.text).toBe("null eins zwei drei vier");
    }
  });

  it("eigene Änderung, verdrängte und belebende: Alle drei stehen danach in der Zeile", async () => {
    const { server, a, b, row } = await setup();
    const c = device(server, "CCCCCCCC");
    await c.sync.syncOnce();
    set(b, row, "D", 9);
    await b.sync.syncOnce();
    set(a, row, "F", 6);
    remove(a, row);
    await a.sync.syncOnce();
    set(c, row, "E", 5);
    await settle(server, c, a, b);
    for (const d of [a, b, c, server]) expect(cells(d, row)).toEqual({ C: 1, D: 9, E: 5, F: 6 });
  });

  it("dieselbe Zelle: Was nach dem Löschen geschrieben wurde, gilt auch nach ⌘Z gegen das ältere Verdrängte", async () => {
    const { server, a, b, row } = await setup(), c = device(server, "CCCCCCCC");
    await c.sync.syncOnce();
    set(b, row, "D", 9);
    await b.sync.syncOnce();
    remove(a, row);
    await a.sync.syncOnce();
    set(c, row, "D", 14); // kennt weder das Löschen noch die 9
    await c.sync.syncOnce();
    a.store.undo();
    set(b, row, "E", 3); // offline, mit der 9 davor
    await settle(server, a, b, c);
    for (const d of [a, b, c, server]) expect(cells(d, row)).toEqual({ C: 1, D: 14, E: 3 });
  });

  it("C belebt die Zeile und löscht sie dann selbst: Das gilt, auch wenn A dazwischen das Verdrängte einarbeitet", async () => {
    const { server, a, b, row } = await setup(), c = device(server, "CCCCCCCC");
    await c.sync.syncOnce();
    set(b, row, "D", 9);
    await b.sync.syncOnce();
    remove(a, row);
    await a.sync.syncOnce();
    set(c, row, "E", 5);
    await c.sync.syncOnce();
    remove(c, row); // danach, als Letztes
    await a.sync.syncOnce(); // A bekommt C's Zeile und arbeitet die 9 ein
    expect(cells(a, row)).toEqual({ C: 1, D: 9, E: 5 });
    await settle(server, a, b, c);
    for (const d of [a, b, c, server]) expect(cells(d, row)).toBeUndefined();
  });

  it("zurückgeholt und noch einmal gelöscht: Es bleibt gelöscht, und ein weiteres Zurückholen bringt alles wieder", async () => {
    const { server, a, b, row } = await setup();
    set(b, row, "D", 9);
    await b.sync.syncOnce();
    remove(a, row);
    await a.sync.syncOnce();
    a.store.undo();
    remove(a, row);
    await settle(server, a, b);
    for (const d of [a, b, server]) expect(cells(d, row)).toBeUndefined();
    a.store.undo();
    await settle(server, a, b);
    for (const d of [a, b, server]) expect(cells(d, row)).toEqual({ C: 1, D: 9 });
  });

  it("nach einem Tag ist nichts mehr gemerkt", async () => {
    const { server, a, b, row } = await setup();
    set(b, row, "D", 9);
    await b.sync.syncOnce();
    remove(a, row);
    await a.sync.syncOnce();
    expect(a.persistence.metaKeys(DELETED)).toHaveLength(1);
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + DELETED_KEEP_MS + 1);
    try {
      await a.sync.syncOnce();
    } finally {
      now.mockRestore();
    }
    expect(a.persistence.metaKeys(DELETED)).toEqual([]);
    a.store.undo();
    await settle(server, a, b);
    for (const d of [a, b, server]) expect(cells(d, row)).toEqual({ C: 1 });
  });

  it("gelöscht, ohne dass jemand etwas geändert hat: Zurückgeholt ist alles wie vorher, und nichts bleibt gemerkt", async () => {
    const { server, a, b, row } = await setup();
    remove(a, row, "text");
    await settle(server, a, b);
    a.store.undo();
    await settle(server, a, b);
    for (const d of [a, b, server]) expect([cells(d, row), d.store.blocks.get("text")?.text]).toEqual([{ C: 1 }, "eins zwei drei"]);
    for (const d of [a, b]) expect(d.persistence.metaKeys(DELETED)).toEqual([]);
  });

  it("gelöscht, was nie beim Server war: Beim ersten Verbinden liest niemand vor dem Push erst den ganzen Workspace", async () => {
    const { server } = await setup();
    const { store, persistence } = openWorkspace(openNodeDatabase(), { node: "CCCCCCCC", propertyRecords });
    store.clock.wallClock = () => (clock += 1);
    store.transact("Start", (tx) => { for (const id of ["start", "hint"]) tx.put({ kind: "block", data: { id, type: "text", parent: "w", sk: id, text: id, createdAt: 0, updatedAt: 0 } } as WireRecord); });
    const asked: string[] = [];
    const sync = new SyncClient(store, persistence, {
      baseURL: "https://based.test/", token: server.token, pageSize: 1,
      // Mit dem ersten Server weicht die unberührte Startseite
      beforePush: async () => { store.transact("Clear", (tx) => { for (const id of ["start", "hint"]) tx.remove(keyOf("block", id)); }, { undoable: false }); },
      fetch: async (input, init) => {
        asked.push(new URL(String(input)).pathname.split("/").at(-1)!);
        return server.fetch(input, init);
      },
    });
    await sync.syncOnce();
    expect(persistence.metaKeys(DELETED).length).toBeGreaterThan(0);
    expect(asked.indexOf("push")).toBeGreaterThan(-1);
    expect(asked.slice(0, asked.indexOf("push"))).not.toContain("pull");
    expect(cells({ store }, [...server.store.blocks.values()].find((b) => b.values)!.id)).toEqual({ C: 1 });
  });

  it("ein anderer Server weiß von alldem nichts: Das Gemerkte ist weg", async () => {
    const { a, row } = await setup();
    remove(a, row);
    expect(a.persistence.metaKeys(DELETED)).toHaveLength(1);
    a.persistence.clearBases();
    expect(a.persistence.metaKeys(DELETED)).toEqual([]);
  });

  it("eine beschädigte oder neuere Notiz hält den Abgleich nicht auf", async () => {
    const { server, a, b, row } = await setup();
    remove(a, row, "text");
    await a.sync.syncOnce();
    a.persistence.setMetas({ [DELETED + row]: "{kaputt", [`${DELETED}text`]: JSON.stringify({ at: Date.now(), lost: { base: 1 }, später: true }) });
    const again = device(server, "AAAAAAAA", a.db);
    await settle(server, again, b);
    for (const d of [again, b, server]) expect(cells(d, row)).toBeUndefined();
  });
});

it("Spalte (Protokoll 3): Ein anderswo geänderter Name steht nach dem Zurückholen wieder da", async () => {
  const server = new FakeServer({ propertyRecords: true });
  server.store.clock.wallClock = () => (clock += 1);
  const a = device(server, "AAAAAAAA"), b = device(server, "BBBBBBBB");
  const { databaseID } = createDatabase(a.store, { parent: "w", title: "Aufgaben" });
  for (const d of [a, b, a]) await d.sync.syncOnce();
  const column = a.store.databases.get(databaseID)!.properties.find((p) => p.type !== "title")!;
  const nameOf = (d: { store: Device["store"] }) => d.store.databases.get(databaseID)!.properties.find((p) => p.id === column.id)?.name;
  clock += 1000;
  renameProperty(b.store, databaseID, column.id, "Von B");
  await b.sync.syncOnce();
  clock += 1000;
  deleteProperty(a.store, databaseID, column.id);
  await a.sync.syncOnce();
  expect(nameOf(a)).toBeUndefined();
  clock += 1000;
  a.store.undo();
  for (const d of [a, b, a, b]) await d.sync.syncOnce();
  expect([nameOf(a), nameOf(b), nameOf(server)]).toEqual(["Von B", "Von B", "Von B"]);
});

describe("Spaltenpaar (Protokoll 3): Wer beide Spalten löscht, löst dabei auch ihren Verweis aufeinander", () => {
  async function setup() {
    const server = new FakeServer({ propertyRecords: true });
    server.store.clock.wallClock = () => (clock += 1);
    const a = device(server, "AAAAAAAA"), b = device(server, "BBBBBBBB");
    const { databaseID } = createDatabase(a.store, { parent: "w", title: "Aufgaben" });
    setSubItems(a.store, [...a.store.views.values()].find((v) => v.databaseID === databaseID)!.id, true);
    const schema = (d: { store: Device["store"] }) => d.store.databases.get(databaseID)!.properties;
    const [parent, children] = schema(a).filter((p) => p.type === "relation").map((p) => p.id) as [string, string];
    const sum = addProperty(a.store, databaseID, "Summe", "rollup")!;
    a.store.transact("Rollup", (tx) => {
      const db = structuredClone(a.store.databases.get(databaseID)!);
      tx.put({ kind: "database", data: { ...db, properties: db.properties.map((p) => (p.id === sum ? { ...p, rollup: { relationPropertyID: parent, targetPropertyID: "title", function: "countAll" } } : p)) } } as WireRecord);
    });
    for (const d of [a, b, a]) await d.sync.syncOnce();
    clock += 1000;
    const columns = (d: { store: Device["store"] }) => [parent, children, sum].map((id) => {
      const p = schema(d).find((x) => x.id === id);
      return p && [p.name, p.relation?.syncedPropertyID ?? p.rollup?.relationPropertyID];
    });
    const remove = (d: Device, ...ids: string[]) => { for (const id of ids) deleteProperty(d.store, databaseID, id); clock += 1000; };
    return { server, a, b, databaseID, parent, children, sum, columns, remove };
  }

  it("ein anderes Gerät benennt sie danach um: Sie sind wieder ein Paar, und der Rollup rechnet darüber", async () => {
    const { server, a, b, databaseID, parent, children, sum, columns, remove } = await setup();
    remove(a, parent, children, sum);
    await a.sync.syncOnce();
    for (const [id, name] of [[parent, "Oben"], [children, "Unten"], [sum, "Zahl"]] as const) renameProperty(b.store, databaseID, id, name);
    for (const d of [b, a, b, a]) { clock += 1000; await d.sync.syncOnce(); }
    for (const d of [a, b, server]) expect(columns(d)).toEqual([["Oben", children], ["Unten", parent], ["Zahl", parent]]);
  });

  it("beide löschen, eines holt zurück: Auch das Gerät, dessen Löschen noch nicht beim Server war, lässt das Paar ganz", async () => {
    const { server, a, b, parent, children, sum, columns, remove } = await setup(), before = columns(a);
    remove(b, parent);
    remove(a, parent, children, sum);
    for (const d of [a, b]) await d.sync.syncOnce();
    expect(columns(b)).toEqual([undefined, undefined, undefined]);
    clock += 1000;
    for (let i = 0; i < 3; i++) a.store.undo();
    for (const d of [a, b, a, b]) { clock += 1000; await d.sync.syncOnce(); }
    for (const d of [a, b, server]) expect(columns(d)).toEqual(before);
  });
});
