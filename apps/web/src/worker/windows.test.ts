// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mehrere Fenster an einem Worker, jede Nachricht einzeln zugestellt: Was ein Fenster schreibt, steht am Ende im Worker
// und in allen Fenstern, egal was sich unterwegs überholt.
import { addRow, createTaskTracker, plainText, recordKey, setRelation, type Block, type PropertyValue, type WireRecord, type WorkspaceStore } from "@based/core";
import { openWorkspace, SyncClient } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeServer } from "../../../../packages/sync/test/fake-server.js";
import { StoreClient } from "./client.js";
import "./features.js"; // schon übersetzt, bevor ein Test läuft
import { StoreHost } from "./host.js";
import type { PageReplica } from "./pageReplica.js";
import type { Event, RequestMessage } from "./protocol.js";

const hosts: StoreHost[] = [];
afterEach(() => hosts.splice(0).forEach((h) => h.stop()));

const APART = 1_000_000;
const turn = () => new Promise<void>((done) => setImmediate(done));
const num = (n: number): PropertyValue => ({ number: { _0: n } }) as PropertyValue;
const idsIn = (v: PropertyValue | undefined): string[] => (v as { relation?: { _0: string[] } } | undefined)?.relation?._0 ?? [];

async function setup(count: number) {
  const windows = Array.from({ length: count }, () => ({ up: [] as RequestMessage[], down: [] as Event[], hear: new Set<(e: { data: Event }) => void>() }));
  const sent = new Map<number, string[]>();
  /** Mit Hinweis abgelehnt: `Fenster/Record`. */
  const refused = new Set<string>();
  const notices: string[] = [];
  const db = openNodeDatabase(":memory:");
  const workspace = openWorkspace(db, { node: "AAAAAAAA" });
  const host = new StoreHost({
    post: (e) => {
      const c = structuredClone(e);
      if (c.type === "notice") notices.push(c.message);
      if (c.type !== "reply") { for (const w of windows) w.down.push(c); return; }
      const from = Math.floor(c.id / APART);
      if (!c.ok) for (const key of sent.get(c.id) ?? []) refused.add(`${from}/${key}`);
      windows[from]?.down.push({ ...c, id: c.id % APART });
    },
    open: async () => ({ ...workspace, persistent: true }),
    defer: (fn) => setTimeout(fn, 0),
  });
  hosts.push(host);
  /** Die nächste Nachricht eines Fensters kommt im Worker an. */
  const up = async (i: number) => { const m = windows[i]!.up.shift(); if (m) await host.handle(m); await turn(); };
  /** Die nächste Nachricht des Workers kommt im Fenster an. */
  const down = async (i: number) => { const e = windows[i]!.down.shift(); if (e) windows[i]!.hear.forEach((f) => f({ data: e })); await turn(); };
  const settle = async () => { while (windows.some((w) => w.up.length + w.down.length)) for (let i = 0; i < count; i++) { await up(i); while (windows[i]!.down.length) await down(i); } };
  const wait = async <T>(p: Promise<T>): Promise<T> => { let over = false; void p.finally(() => { over = true; }); while (!over) { await settle(); await turn(); } return p; };
  const clients = windows.map((w, i) => new StoreClient({
    postMessage: (m) => {
      if (m.type === "applyLocal") sent.set(m.id + i * APART, [...m.upserts.map(recordKey), ...m.deletions]);
      w.up.push(structuredClone({ ...m, id: m.id + i * APART }));
    },
    addEventListener: (_t, f) => { w.hear.add(f); },
    removeEventListener: (_t, f) => { w.hear.delete(f); },
  }));
  await wait(clients[0]!.init({}));
  const worker = (host as unknown as { store: WorkspaceStore }).store;
  const { databaseID, properties } = createTaskTracker(worker, { parent: "w", title: "Tasks", undoable: false });
  // Namen für zwei der Spalten, damit eine Kopie sie nennen kann
  worker.transact("Columns", (tx) => { const d = worker.databases.get(databaseID)!; tx.put({ kind: "database", data: { ...d, properties: [...d.properties, { id: "S", name: "Amount", type: "number" }, { id: "C", name: "Count", type: "number" }] } } as WireRecord); }, { undoable: false });
  const parents = ["Parent", "Other"].map((title) => addRow(worker, databaseID, { title })!);
  const tasks = ["One", "Two", "Three"].map((title) => addRow(worker, databaseID, { title })!);
  const page = worker.databases.get(databaseID)!.blockID, pages: PageReplica[] = [];
  for (const c of clients) pages.push(await wait(c.openPage(page)));
  const stores = pages.map((p) => p.store);
  await settle();
  return { worker, persistence: workspace.persistence, stores, parents, tasks, databaseID, parent: properties.parent, refused, notices, db, clients, up, down, settle, wait, f1Refused: () => pages[1]!.lastError !== undefined, /** Das Fenster ist weg, was noch unterwegs war auch. */ drop: (i: number) => { windows[i]!.up = []; windows[i]!.down = []; windows[i]!.hear.clear(); } };
}

const put = (s: WorkspaceStore, id: string, column: string, n: number) => s.transact("t", (tx) => { const b = s.blocks.get(id)!; tx.put({ kind: "block", data: { ...b, values: { ...b.values, [column]: num(n) } } as Block }); });
const cells = (s: WorkspaceStore, id: string, ...columns: string[]) => columns.map((c) => (s.blocks.get(id)?.values?.[c] as { number?: { _0: number } } | undefined)?.number?._0);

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

/** Beide Fenster ändern S: Das zweite wird abgelehnt. */
async function refusedCell(count = 2) {
  const t = await setup(count), row = t.parents[0]!;
  put(t.stores[0]!, row, "S", 1);
  await t.settle();
  put(t.stores[0]!, row, "S", 5);
  put(t.stores[1]!, row, "S", 6);
  return { ...t, row, f1: t.stores[1]!, shows: (...columns: string[]) => [t.worker, ...t.stores].map((s) => cells(s, row, ...columns)) };
}
const all = <T,>(n: number, v: T): T[] => Array.from({ length: n }, () => v);
const copies = (s: WorkspaceStore) => [...s.blocks.values()].filter((b) => plainText(b.text).startsWith("Recovered: ")).map((b) => s.children("b:" + b.id).map((id) => plainText(s.blocks.get(id)?.text)));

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

  it.each([["bevor der neue Stand da ist", false], ["danach", true]])("überschreibt ⌘Z den fremden Wert nicht (%s), und die Kopie behält das Getippte", async (_, settled) => {
    const t = await refusedCell();
    if (settled) await t.settle();
    t.f1.undo();
    await t.settle();
    expect(t.shows("S")).toEqual(all(3, [5]));
    expect(copies(t.worker)).toEqual([["Amount: 6"]]);
  });

  it("steht beim Weitertippen am selben Wert nur die letzte Fassung auf der Seite", async () => {
    const t = await refusedCell();
    put(t.f1, t.row, "S", 67);
    await t.settle();
    expect(t.shows("S")).toEqual(all(3, [5]));
    expect(copies(t.worker)).toEqual([["Amount: 67"]]);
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

  it("wird beim Neuladen nachgeholt, was noch unterwegs war; der fremde Wert bleibt", async () => {
    const t = await refusedCell(), kept = new Map<string, string>();
    const storage = { get length() { return kept.size; }, key: (i: number) => [...kept.keys()][i] ?? null, getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
    put(t.f1, t.row, "C", 1);
    await t.up(0);
    put(t.stores[0]!, t.row, "D", 9);
    await t.up(0);
    t.clients[1]!.journalUnsaved(storage);
    t.drop(1);
    await t.wait(t.clients[0]!.replayJournal(storage));
    await t.settle();
    expect(cells(t.worker, t.row, "S", "C", "D")).toEqual([5, 1, 9]);
    expect(copies(t.worker)).toEqual([["Amount: 6"]]);
  });
});

it("gelöscht und gleich zurückgeholt, während ein anderes Fenster die Zeile vorher geändert hat: dessen Wert bleibt", async () => {
  const t = await setup(2), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore], row = t.tasks[0]!;
  put(f0, row, "D", 9);
  await new Promise((done) => setTimeout(done, 3));
  f1.transact("Delete", (tx) => tx.remove(`block:${row}`));
  f1.undo();
  await t.settle();
  expect([t.worker, f0, f1].map((s) => cells(s, row, "D"))).toEqual([[9], [9], [9]]);
});

it("gelöscht und zurückgeholt, während ein anderes Gerät die Zeile ändert: dessen Wert bleibt auf allen Geräten", async () => {
  const t = await setup(1), f = t.stores[0]!, row = t.tasks[0]!;
  const server = new FakeServer({ propertyRecords: t.worker.propertyRecords });
  const sync = (store: WorkspaceStore, persistence: typeof t.persistence) => new SyncClient(store, persistence, { baseURL: "https://based.test/", token: server.token, fetch: server.fetch });
  const here = sync(t.worker, t.persistence), b = openWorkspace(openNodeDatabase(":memory:"), { node: "BBBBBBBB", propertyRecords: t.worker.propertyRecords }), there = sync(b.store, b.persistence);
  await here.syncOnce();
  await there.syncOnce();
  f.transact("Delete", (tx) => tx.remove(`block:${row}`));
  f.undo();
  await new Promise((done) => setTimeout(done, 3));
  put(b.store, row, "D", 9);
  await there.syncOnce();
  await here.syncOnce();
  expect(cells(t.worker, row, "D")).toEqual([9]);
  await t.settle();
  for (let n = 0; n < 2; n++) { await here.syncOnce(); await there.syncOnce(); }
  await t.settle();
  expect([t.worker, server.store, b.store].map((s) => cells(s, row, "D"))).toEqual([[9], [9], [9]]);
});

/** Immer dieselbe Folge zu einem Startwert (mulberry32). */
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
};
const sorted = (v: object | undefined) => Object.entries(v ?? {}).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, idsIn(x as PropertyValue).length ? [...idsIn(x as PropertyValue)].sort() : x]);
const RUNS = Number(process.env.BASED_WINDOW_RUNS ?? 40), STEPS = 40;

it.each([["Felder und Relationen", false, false], ["dazu Rückgängig und Wiederholen", true, false], ["dazu dieselbe Zelle in allen Fenstern", true, true]])("drei Fenster durcheinander, %s: Nichts geht still verloren, und alle zeigen dasselbe", async (_, undoing, sameCell) => {
  const bad: string[] = [];
  let refusedRuns = 0, oneSided = 0;
  for (let seed = 1; seed <= RUNS; seed++) {
    const t = await setup(3), next = random(seed), pick = <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]!;
    const rows = [...t.parents, ...t.tasks];
    for (let n = 1; n <= STEPS; n++) {
      const i = Math.floor(next() * 3), s = t.stores[i]!, what = next();
      if (what < 0.25) put(s, pick(rows), sameCell && what < 0.05 ? "S" : `W${i}`, n);
      else if (what < 0.4) setRelation(s, pick(t.tasks), t.parent, next() < 0.25 ? [] : [pick(t.parents)]);
      else if (what < 0.5 && undoing) { if (next() < 0.7) s.undo(); else s.redo(); }
      else if (what < 0.75) await t.up(i);
      else await t.down(i);
    }
    // Jede Spalte W0 bis W2 schreibt nur ein Fenster: Was es selbst zuletzt zeigt, muss bleiben.
    const own = t.stores.map((s, i) => rows.map((r) => cells(s, r, `W${i}`)[0]));
    await t.settle();
    const all = [t.worker, ...t.stores];
    // Abgelehnt wird nur die Zelle S, die alle ändern. Was in den eigenen Spalten steht, muss überall ankommen.
    const lost = t.stores.some((_s, i) => all.some((x) => rows.some((r, at) => cells(x, r, `W${i}`)[0] !== own[i]![at])));
    const apart = t.stores.some((s) => rows.some((r) => JSON.stringify(sorted(s.blocks.get(r)?.values)) !== JSON.stringify(sorted(t.worker.blocks.get(r)?.values))));
    if (t.refused.size) refusedRuns++;
    if (lost || apart) bad.push(`${seed}:${lost ? " verloren" : ""}${apart ? " verschieden" : ""}`);
    // Nur gezählt: Ein Fenster kennt manchmal erst eine Seite einer Relation und schreibt dann auch nur diese (#984).
    const links = (r: string) => Object.values(t.worker.blocks.get(r)?.values ?? {}).flatMap(idsIn);
    if (rows.some((r) => links(r).some((to) => !links(to).includes(r)))) oneSided++;
    hosts.splice(0).forEach((h) => h.stop());
  }
  if (process.env.BASED_WINDOW_RUNS) process.stderr.write(`FUZZ ${JSON.stringify({ undoing, sameCell, runs: RUNS, refusedRuns, oneSided, bad: bad.length, first: bad.slice(0, 15) })}\n`);
  expect(bad).toEqual([]);
}, 120_000);
