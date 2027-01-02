// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mehrere Fenster an einem Worker, jede Nachricht einzeln zugestellt: Was ein Fenster schreibt, steht am Ende im Worker
// und in allen Fenstern, egal was sich unterwegs überholt.
import { addRow, createTaskTracker, plainText, recordKey, setRelation, trashPages, type Block, type PropertyValue, type WireRecord, type WorkspaceStore } from "@based/core";
import { openWorkspace, SyncClient } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeServer } from "../../../../packages/sync/test/fake-server.js";
import { StoreClient } from "./client.js";
import "./features.js"; // schon übersetzt, bevor ein Test läuft
import { StoreHost } from "./host.js";
import type { PageReplica } from "./pageReplica.js";
import type { Event, RequestMessage } from "./protocol.js";
import { keepCopy } from "./unsaved.js";

const hosts: StoreHost[] = [];
afterEach(() => hosts.splice(0).forEach((h) => h.stop()));

const APART = 1_000_000;
const turn = () => new Promise<void>((done) => setImmediate(done));
const num = (n: number): PropertyValue => ({ number: { _0: n } }) as PropertyValue;
const idsIn = (v: PropertyValue | undefined): string[] => (v as { relation?: { _0: string[] } } | undefined)?.relation?._0 ?? [];

interface Typed { record: string; stored?: boolean; window: number; request: number; field: string; value: string; ok?: boolean; told?: boolean; over?: boolean }
/** Die Eingaben einer Nachricht, wie eine Kopie sie nennt: Titel und Texte, die Spalten S und W, Tabellenzellen. Ein geleertes Feld hat den Wert "". */
function inputs(upserts: readonly WireRecord[], expected: readonly WireRecord[]): { record: string; field: string; value: string }[] {
  const names: Record<string, string> = { S: "Amount", W0: "W0", W1: "W1", W2: "W2" };
  const fields = (r: WireRecord | undefined): Map<string, string> => {
    const b = r?.kind === "block" ? r.data : undefined, out = new Map([["", plainText(b?.text)]]);
    for (const [k, name] of Object.entries(names)) out.set(k, cells1(b, k) === undefined ? "" : `${name}: ${cells1(b, k)}`);
    b?.props?.cells?.forEach((c, i) => out.set(`/${i}`, plainText(c)));
    return out;
  };
  return upserts.flatMap((r) => {
    const before = fields(expected.find((x) => recordKey(x) === recordKey(r)));
    return [...fields(r)].flatMap(([k, value]) => (value === (before.get(k) ?? "") ? [] : [{ record: r.data.id, field: `${r.data.id}${k}`, value }]));
  });
}
const cells1 = (b: Block | undefined, k: string) => (b?.values?.[k] as { number?: { _0: number } } | undefined)?.number?._0;

async function setup(count: number) {
  const windows = Array.from({ length: count }, () => ({ up: [] as RequestMessage[], down: [] as Event[], hear: new Set<(e: { data: Event }) => void>() }));
  const sent = new Map<number, string[]>();
  /** Was die Fenster eingegeben haben, je Feld, und was daraus wurde. `over`: Danach hat dasselbe Fenster es ersetzt, bevor es von der Ablehnung wusste. */
  const typed: Typed[] = [];
  /** Mit Hinweis abgelehnt: `Fenster/Record`, nur Geschriebenes. Ein abgelehntes Löschen nimmt niemandem etwas weg. */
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
      for (const x of typed) if (x.request === c.id) x.ok = c.ok;
      windows[from]?.down.push({ ...c, id: c.id % APART });
    },
    open: async () => ({ ...workspace, persistent: true }),
    defer: (fn) => setTimeout(fn, 0),
  });
  hosts.push(host);
  /** Die nächste Nachricht eines Fensters kommt im Worker an. */
  const up = async (i: number) => { const m = windows[i]!.up.shift(); if (m) await host.handle(m);
    // Angenommen heißt gespeichert. Titel zweier Fenster können zusammengeführt sein: Dann stehen die Zeichen in dieser Reihenfolge darin.
    const has = (b: Block) => new Map(inputs([{ kind: "block", data: b }], []).map((f) => [f.field, f.value]));
    for (const x of typed) if (m && x.request === m.id && x.ok) {
      const now = [...has((host as unknown as { store: WorkspaceStore }).store.blocks.get(x.record)!)].find(([f]) => f === x.field)?.[1] ?? "";
      let at = 0;
      for (const c of now) if (c === x.value[at]) at++;
      x.stored = now === x.value || (x.field === x.record && at === x.value.length);
    }
    await turn(); };
  /** Die nächste Nachricht des Workers kommt im Fenster an. */
  const down = async (i: number) => { const e = windows[i]!.down.shift(); if (e?.type === "reply") for (const x of typed) if (x.request === e.id + i * APART) x.told = true; if (e) windows[i]!.hear.forEach((f) => f({ data: e })); await turn(); };
  const settle = async () => { while (windows.some((w) => w.up.length + w.down.length)) for (let i = 0; i < count; i++) { await up(i); while (windows[i]!.down.length) await down(i); } };
  const wait = async <T>(p: Promise<T>): Promise<T> => { let over = false; void p.finally(() => { over = true; }); while (!over) { await settle(); await turn(); } return p; };
  const clients = windows.map((w, i) => new StoreClient({
    postMessage: (m) => {
      if (m.type === "applyLocal") {
        sent.set(m.id + i * APART, m.upserts.map(recordKey));
        const fields = inputs(m.upserts, [...(m.expected ?? []), ...(m.restored ?? [])]);
        for (const x of typed) if (x.window === i && !x.told && fields.some((f) => f.field === x.field)) x.over = true;
        if (!m.stepped) for (const f of fields) if (f.value) typed.push({ ...f, window: i, request: m.id + i * APART });
      }
      w.up.push(structuredClone({ ...m, id: m.id + i * APART }));
    },
    addEventListener: (_t, f) => { w.hear.add(f); },
    removeEventListener: (_t, f) => { w.hear.delete(f); },
  }));
  await wait(clients[0]!.init({}));
  const worker = (host as unknown as { store: WorkspaceStore }).store;
  const { databaseID, properties } = createTaskTracker(worker, { parent: "w", title: "Tasks", undoable: false });
  // Namen für Spalten, damit eine Kopie sie nennen kann
  worker.transact("Columns", (tx) => { const d = worker.databases.get(databaseID)!; tx.put({ kind: "database", data: { ...d, properties: [...d.properties, { id: "S", name: "Amount", type: "number" }, { id: "C", name: "Count", type: "number" }, { id: "N", name: "Notes", type: "text" }, ...["W0", "W1", "W2"].map((id) => ({ id, name: id, type: "number" }))] } } as WireRecord); }, { undoable: false });
  const parents = ["Parent", "Other"].map((title) => addRow(worker, databaseID, { title })!);
  const tasks = ["One", "Two", "Three"].map((title) => addRow(worker, databaseID, { title })!);
  const page = worker.databases.get(databaseID)!.blockID, pages: PageReplica[] = [];
  for (const c of clients) pages.push(await wait(c.openPage(page)));
  const stores = pages.map((p) => p.store);
  await settle();
  return { worker, persistence: workspace.persistence, stores, parents, tasks, databaseID, parent: properties.parent, refused, typed, notices, db, clients, up, down, settle, wait, f1Refused: () => pages[1]!.lastError !== undefined, /** Das Fenster ist weg, was noch unterwegs war auch. */ drop: (i: number) => { windows[i]!.up = []; windows[i]!.down = []; windows[i]!.hear.clear(); } };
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

/** Ein zweites Gerät am selben Server wie der Worker. `sync` gleicht erst das andere Gerät ab, dann dieses. */
async function devices(t: Awaited<ReturnType<typeof setup>>) {
  const server = new FakeServer({ propertyRecords: t.worker.propertyRecords });
  const client = (store: WorkspaceStore, persistence: typeof t.persistence) => new SyncClient(store, persistence, { baseURL: "https://based.test/", token: server.token, fetch: server.fetch });
  const here = client(t.worker, t.persistence), b = openWorkspace(openNodeDatabase(":memory:"), { node: "BBBBBBBB", propertyRecords: t.worker.propertyRecords }), there = client(b.store, b.persistence);
  const sync = async (rounds: number) => { for (let n = 0; n < rounds; n++) { await there.syncOnce(); await here.syncOnce(); } };
  await here.syncOnce();
  await sync(1);
  return { server: server.store, b: b.store, sync };
}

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
const later = () => new Promise((done) => setTimeout(done, 3));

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

/** Ein Absatz und eine einfache Tabelle auf der Seite, in jedem Fenster geladen. */
async function onPage(count: number, extra: Partial<Block>[] = []) {
  const t = await setup(count), page = t.worker.databases.get(t.databaseID)!.blockID, at = t.worker.now();
  const blocks = [{ id: "TEXT", type: "text", text: "start" }, { id: "TABLE", type: "table", props: { tableColumns: 2 } }, { id: "ROW", type: "tableRow", parent: "b:TABLE", props: { cells: ["", ""] } }, ...extra];
  t.worker.transact("Blocks", (tx) => blocks.forEach((b, i) => tx.put({ kind: "block", data: { parent: `b:${page}`, sk: `z${i}`, createdAt: at, updatedAt: at, ...b } as Block })), { undoable: false });
  await vi.waitFor(async () => { await t.settle(); expect(t.stores.every((s) => blocks.every((b) => s.blocks.has(b.id!)))).toBe(true); });
  return t;
}
const setProps = (s: WorkspaceStore, id: string, props: Block["props"]) => s.transact("Props", (tx) => tx.update(id, (b) => { b.props = { ...b.props, ...props }; }));
const setCell = (s: WorkspaceStore, id: string, at: number, text: string) => setProps(s, id, { cells: s.blocks.get(id)!.props!.cells!.map((c, i) => (i === at ? text : c)) });
/** Alles, was auf einer Seite steht, die ein Hinweis nennt. */
const named = (t: { worker: WorkspaceStore; notices: string[] }) => [...t.worker.blocks.values()].filter((b) => plainText(b.text).startsWith("Recovered: ") && b.trashedAt === undefined && t.notices.some((n) => n.includes(`“${plainText(b.text)}”`))).flatMap((b) => t.worker.children("b:" + b.id).map((id) => plainText(t.worker.blocks.get(id)?.text)));

describe("Jede abgelehnte Eingabe bleibt erhalten", () => {
  it.each([["Zelle", "Amount: "], ["Titel", ""]])("lehnt der Worker zwei Fenster am selben Stand ab, hat jedes seine Seite (%s)", async (kind, label) => {
    const t = await setup(3), row = t.parents[0]!;
    t.stores.forEach((s, i) => (kind === "Zelle" ? put(s, row, "S", i + 5) : s.setText(row, String(i + 5))));
    await t.settle();
    expect(named(t).sort()).toEqual([`${label}6`, `${label}7`]);
    expect(new Set(t.notices).size).toBe(2);
  });

  it("zwei Geräte lehnen gegen denselben Stand ab: Nach dem Abgleich sind beide Seiten da", async () => {
    const t = await setup(2), d = await devices(t), row = t.parents[0]!;
    const line = { id: `${row}:S`, text: "Amount: 8" };
    put(t.stores[0]!, row, "S", 5);
    put(t.stores[1]!, row, "S", 6);
    await t.settle();
    // Dieselbe Zelle, am anderen Gerät abgelehnt: eigener Stempel, eigene Seite.
    keepCopy(d.b, [{ ...line, stamp: "1:0:BBBBBBBB" }]);
    await d.sync(3);
    expect([t.worker, d.b, d.server].map((s) => copies(s).flat().sort())).toEqual(all(3, ["Amount: 6", "Amount: 8"]));
  });

  it("was jemand auf der Seite geändert hat, überschreibt die nächste Ablehnung nicht", async () => {
    const t = await refusedCell();
    await t.up(0);
    await t.up(1);
    const page = [...t.worker.blocks.values()].find((b) => plainText(b.text).startsWith("Recovered: "))!;
    t.worker.setText(t.worker.children("b:" + page.id)[0]!, "My notes");
    t.worker.setText(page.id, "Recovered: mine");
    put(t.f1, t.row, "S", 7);
    await t.settle();
    expect(copies(t.worker)).toEqual([["My notes", "Amount: 7"]]);
    expect(t.notices.at(-1)).toContain("“Recovered: mine”");
  });

  it("liegt die Seite im Papierkorb, kommt die nächste Ablehnung auf eine neue", async () => {
    const t = await refusedCell();
    await t.up(0);
    await t.up(1);
    const page = [...t.worker.blocks.values()].find((b) => plainText(b.text).startsWith("Recovered: "))!;
    trashPages(t.worker, [page.id]);
    put(t.f1, t.row, "S", 7);
    await t.settle();
    expect(named(t)).toEqual(["Amount: 7"]);
  });

  it("zwei Fenster tippen in verschiedene Zellen derselben Tabellenzeile: beides bleibt", async () => {
    const t = await onPage(2);
    setCell(t.stores[0]!, "ROW", 0, "left");
    setCell(t.stores[1]!, "ROW", 1, "right");
    await t.settle();
    expect([t.worker, ...t.stores].map((s) => s.blocks.get("ROW")?.props?.cells)).toEqual(all(3, ["left", ""]));
    expect(named(t)).toEqual(["right"]);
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

  const asset = (i: number) => ({ asset: { id: `A${i}`, name: `f${i}.png` } });
  it.each([
    ["Datei", (s: WorkspaceStore, i: number) => setProps(s, "TEXT", asset(i)), (s: WorkspaceStore) => s.blocks.get("TEXT")?.props?.asset, asset(1).asset],
    ["Häkchen neben Text", (s: WorkspaceStore, i: number) => s.transact("t", (tx) => tx.update("TEXT", (b) => { b.text = `v${i}`; if (i) b.props = { ...b.props, checked: true }; })), (s: WorkspaceStore) => [plainText(s.blocks.get("TEXT")?.text), s.blocks.get("TEXT")?.props?.checked], ["v1", true]],
    ["Ansicht", (s: WorkspaceStore, i: number) => { const v = [...s.views.values()][0]!; s.transact("t", (tx) => tx.put({ kind: "view", data: { ...v, name: `v${i}` } })); }, (s: WorkspaceStore) => [...s.views.values()][0]!.name, "v1"],
    ["Datenbanktitel", (s: WorkspaceStore, i: number) => { const d = [...s.databases.values()][0]!; s.transact("t", (tx) => tx.put({ kind: "database", data: { ...d, title: `v${i}` } })); }, (s: WorkspaceStore) => [...s.databases.values()][0]!.title, "v1"],
  ] as [string, (s: WorkspaceStore, i: number) => void, (s: WorkspaceStore) => unknown, unknown][])("%s lässt sich nicht als Text sichern: bleibt im Fenster, auch wenn danach noch etwas ankommt", async (_, edit, shown, kept) => {
    const t = await onPage(3), before = JSON.stringify(shown(t.worker));
    edit(t.stores[1]!, 1);
    await later();
    edit(t.stores[0]!, 0);
    t.stores[1]!.setText(t.tasks[0]!, "Elsewhere");
    await t.up(0);
    await t.settle();
    expect(JSON.stringify(shown(t.worker))).not.toBe(before);
    expect(shown(t.stores[1]!)).toEqual(kept);
    expect(shown(t.stores[2]!)).toEqual(shown(t.worker));
    expect(t.notices).toEqual(["Changed in another window. This edit wasn’t saved. Copy your changes before reopening."]);
    await later();
    setProps(t.stores[0]!, "TEXT", { color: "red" } as Block["props"]);
    await t.settle();
    expect(shown(t.stores[1]!)).toEqual(kept);
    expect(plainText(t.worker.blocks.get(t.tasks[0]!)?.text)).toBe("Elsewhere");
  });

  it("bleibt eine Datei im Fenster, überlebt sie auch eine Eingabe, die schon unterwegs war", async () => {
    const t = await onPage(2), f1 = t.stores[1]!;
    setProps(t.stores[0]!, "TEXT", asset(0));
    setProps(f1, "TEXT", asset(1));
    f1.setText("TEXT", "more");
    await t.settle();
    expect(f1.blocks.get("TEXT")).toMatchObject({ text: "more", props: asset(1) });
    expect(t.worker.blocks.get("TEXT")).toMatchObject({ text: "start", props: asset(0) });
    f1.transact("t", (tx) => tx.update("TEXT", (b) => { b.props = { ...b.props, ...asset(0) }; }));
    await t.settle();
    expect([t.worker, ...t.stores].map((s) => [s.blocks.get("TEXT")?.text, s.blocks.get("TEXT")?.props?.asset])).toEqual(all(3, ["more", asset(0).asset]));
  });

  it("bleibt eine Datei im Fenster, auch wenn danach Echtzeit-Text aus demselben Block gespeichert wird", async () => {
    const t = await onPage(2), f1 = t.stores[1]!;
    setProps(t.stores[0]!, "TEXT", asset(0));
    setProps(f1, "TEXT", asset(1));
    await t.settle();
    f1.transact("Live", (tx) => tx.update("TEXT", (b) => { b.text = "live"; }), { derived: true });
    await t.settle();
    await later();
    setProps(t.stores[0]!, "TEXT", { color: "red" } as Block["props"]);
    await t.settle();
    expect(f1.blocks.get("TEXT")?.props?.asset).toEqual(asset(1).asset);
    expect(t.worker.blocks.get("TEXT")).toMatchObject({ text: "live", props: asset(0) });
  });

  it("wiederholt ⇧⌘Z eine Eingabe und wird abgelehnt, liegt sie auf der Seite", async () => {
    const t = await setup(2), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore], row = t.parents[0]!;
    put(f1, row, "S", 6);
    f1.undo();
    await t.settle();
    put(f0, row, "S", 5);
    f1.redo();
    await t.settle();
    expect(named(t)).toEqual(["Amount: 6"]);
  });

  it("abgelehnt, und das Fenster lädt neu, bevor es davon weiß: eine Seite, nicht zwei", async () => {
    const t = await refusedCell(), kept = new Map<string, string>();
    const storage = { get length() { return kept.size; }, key: (i: number) => [...kept.keys()][i] ?? null, getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
    await t.up(0);
    await t.up(1);
    t.clients[1]!.journalUnsaved(storage);
    t.drop(1);
    await t.wait(t.clients[0]!.replayJournal(storage));
    await t.settle();
    expect(copies(t.worker)).toEqual([["Amount: 6"]]);
    expect(t.notices.at(-1)).toContain("“Recovered: Amount: 6”");
  });

  it("nachgeholt nach dem Neuladen: auch eine Tabellenzelle geht nicht verloren", async () => {
    const t = await onPage(2), kept = new Map<string, string>();
    const storage = { get length() { return kept.size; }, key: (i: number) => [...kept.keys()][i] ?? null, getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
    setCell(t.stores[1]!, "ROW", 1, "right");
    await later();
    setCell(t.stores[0]!, "ROW", 0, "left");
    await t.up(0);
    t.clients[1]!.journalUnsaved(storage);
    t.drop(1);
    await t.wait(t.clients[0]!.replayJournal(storage));
    await t.settle();
    expect(t.worker.blocks.get("ROW")?.props?.cells).toEqual(["left", ""]);
    expect(named(t)).toEqual(["right"]);
  });

  it("einem Gast verspricht der Hinweis nicht, dass die Seite das Neuladen übersteht", async () => {
    const t = await refusedCell();
    t.worker.userID = "g-1";
    await t.settle();
    expect(t.notices).toEqual(["Changed in another window. Your version is on the page “Recovered: Amount: 6”, only in this browser. Copy it before you reload."]);
  });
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

it.each([["Felder und Relationen", false, false], ["dazu Rückgängig und Wiederholen", true, false], ["dazu dieselbe Zelle in allen Fenstern", true, true], ["dazu Löschen und gleich zurückholen", true, false, "gleich"], ["alles zusammen", true, true, "gleich"], ["dazu Löschen und später zurückholen", false, false, "später"]] as [string, boolean, boolean, string?][])("drei Fenster durcheinander, %s: Nichts geht still verloren, und alle zeigen dasselbe", async (_, undoing, sameCell, restoring) => {
  const bad: string[] = [];
  let refusedRuns = 0, oneSided = 0;
  for (let seed = 1; seed <= RUNS; seed++) {
    const t = await onPage(3), next = random(seed), pick = <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]!;
    const rows = [...t.parents, ...t.tasks];
    const back: (() => void)[] = [], shown = new Map<string, unknown>(), has = (s: WorkspaceStore) => rows.filter((r) => s.blocks.has(r));
    for (let n = 1; n <= STEPS; n++) {
      const i = Math.floor(next() * 3), s = t.stores[i]!, what = next();
      for (const r of has(s)) shown.set(`${i}/${r}`, cells(s, r, `W${i}`)[0]);
      if (restoring && what > 0.94) {
        const row = pick(rows);
        if (!s.blocks.has(row)) continue;
        s.transact("Delete", (tx) => tx.remove(`block:${row}`));
        const step = s.lastUndoStep!;
        if (restoring === "gleich") s.undoStep(step);
        else back.push(() => s.undoStep(step));
      } else if (restoring === "später" && back.length && what > 0.9) back.shift()!();
      else if (restoring && !(t.parents.some((r) => s.blocks.has(r)) && t.tasks.some((r) => s.blocks.has(r)))) await t.down(i);
      // Alles, was sich Fenster teilen: Titel, und die beiden Zellen einer einfachen Tabelle. Jeder Wert kommt nur einmal vor.
      else if (sameCell && what < 0.03) s.setText(pick(has(s)), String.fromCharCode(97 + i) + n + String.fromCharCode(97 + i));
      else if (sameCell && what < 0.07) setCell(s, "ROW", next() < 0.5 ? 0 : 1, `cell ${i}/${n}`);
      else if (what < 0.25) put(s, pick(restoring ? has(s) : rows), sameCell && what < 0.13 ? "S" : `W${i}`, n);
      else if (what < 0.4) setRelation(s, pick(restoring ? t.tasks.filter((r) => s.blocks.has(r)) : t.tasks), t.parent, next() < 0.25 ? [] : [pick(restoring ? t.parents.filter((r) => s.blocks.has(r)) : t.parents)]);
      else if (what < 0.5 && undoing) { if (next() < 0.7) s.undo(); else s.redo(); }
      else if (what < 0.75) await t.up(i);
      else await t.down(i);
    }
    back.forEach((f) => f());
    // Jede Spalte W0 bis W2 schreibt nur ein Fenster: Was es selbst zuletzt zeigt, muss bleiben.
    const there = t.stores.map((s) => new Set(has(s)));
    const last = t.stores.map((s, i) => rows.map((r) => (there[i]!.has(r) ? cells(s, r, `W${i}`)[0] : shown.get(`${i}/${r}`))));
    await t.settle();
    // Hatte das Fenster die Zeile gerade gelöscht und sie steht am Ende doch (abgelehnt oder woanders zurückgeholt), gilt der Wert davor.
    const own = last.map((xs, i) => xs.map((x, at) => (there[i]!.has(rows[at]!) || t.worker.blocks.has(rows[at]!) ? x : undefined)));
    const all = [t.worker, ...t.stores];
    // Was in den eigenen Spalten steht, muss überall ankommen. Hat ein anderes Fenster die Zeile inzwischen gelöscht, wird
    // es abgelehnt: Dann muss es auf der eigenen Seite stehen.
    const saved = new Set(named(t));
    // Jede abgelehnte Eingabe liegt auf einer Seite, die ein Hinweis nennt, oder steht noch in ihrem Fenster.
    const gone = t.typed.filter((x) => x.stored === false || x.ok === false && !x.over && !saved.has(x.value) && !inputs([...t.stores[x.window]!.blocks.values()].map((data) => ({ kind: "block", data }) as WireRecord), []).some((f) => f.field === x.field && f.value === x.value));
    const lost = t.stores.some((_s, i) => all.some((x) => rows.some((r, at) => cells(x, r, `W${i}`)[0] !== own[i]![at] && !(t.refused.has(`${i}/block:${r}`) && saved.has(`W${i}: ${own[i]![at]}`)))));
    const apart = t.stores.some((s) => rows.some((r) => JSON.stringify(sorted(s.blocks.get(r)?.values)) !== JSON.stringify(sorted(t.worker.blocks.get(r)?.values))));
    if (t.refused.size) refusedRuns++;
    if (lost || apart || gone.length) bad.push(`${seed}:${lost ? " verloren" : ""}${apart ? " verschieden" : ""}${gone.map((x) => ` weg ${x.value}`).join("")}`);
    // Nur gezählt: Ein Fenster kennt manchmal erst eine Seite einer Relation und schreibt dann auch nur diese (#984).
    const links = (r: string) => Object.values(t.worker.blocks.get(r)?.values ?? {}).flatMap(idsIn);
    if (rows.some((r) => links(r).some((to) => !links(to).includes(r)))) oneSided++;
    hosts.splice(0).forEach((h) => h.stop());
  }
  if (process.env.BASED_WINDOW_RUNS) process.stderr.write(`FUZZ ${JSON.stringify({ undoing, sameCell, restoring, runs: RUNS, refusedRuns, oneSided, bad: bad.length, first: bad.slice(0, 15) })}\n`);
  expect(bad).toEqual([]);
}, 120_000);
