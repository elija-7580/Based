// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mehrere Fenster an einem Worker, jede Nachricht einzeln zugestellt: Was ein Fenster schreibt, steht am Ende im Worker
// und in allen Fenstern, egal was sich unterwegs überholt.
import { addRow, blockCommands, createPage, createTaskTracker, plainText, recordKey, setRelation, setRelationLimitOne, trashPages, type Block, type PropertyValue, type WireRecord, type WorkspaceStore } from "@based/core";
import { dropDraft, noteDraft } from "@based/database-ui/draft-row";
import { openWorkspace, SyncClient } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeServer } from "../../../../packages/sync/test/fake-server.js";
import { JOURNAL_PREFIX, StoreClient, type JournalStorage } from "./client.js";
import "./features.js"; // schon übersetzt, bevor ein Test läuft
import { StoreHost } from "./host.js";
import type { PageReplica } from "./pageReplica.js";
import type { Event, RequestMessage } from "./protocol.js";

const COPY_IT = "Changed in another window. This edit wasn’t saved. Copy your changes before reopening.";
const hosts: StoreHost[] = [];
afterEach(() => hosts.splice(0).forEach((h) => h.stop()));

const APART = 1_000_000;
const turn = () => new Promise<void>((done) => setImmediate(done));
const num = (n: number): PropertyValue => ({ number: { _0: n } }) as PropertyValue;
const idsIn = (v: PropertyValue | undefined): string[] => (v as { relation?: { _0: string[] } } | undefined)?.relation?._0 ?? [];

/** Alles, was jemand in diesem Fenster lesen kann, je Feld: Texte, Werte, Eigenschaften, und dass es den Block gibt. */
function contents(blocks: Iterable<Block>): Map<string, string> {
  const out = new Map<string, string>();
  for (const b of blocks) {
    out.set(`${b.id}`, "there");
    out.set(`${b.id} text`, plainText(b.text));
    for (const [k, v] of Object.entries(b.values ?? {})) out.set(`${b.id} ${k}`, JSON.stringify(idsIn(v).length ? [...idsIn(v)].sort() : v));
    for (const [k, v] of Object.entries(b.props ?? {})) if (k === "cells") (v as string[]).forEach((c, i) => out.set(`${b.id} /${i}`, plainText(c))); else out.set(`${b.id} .${k}`, JSON.stringify(v));
  }
  return out;
}
/** So steht ein Inhalt aus `contents` auf einer Seite: Zahlen und Texte einer Spalte hinter deren Namen. */
const shownOn = (lines: string[], value: string) => { const n = (/^\{"number":\{"_0":(.*)\}\}$/.exec(value) ?? [])[1]; return lines.some((l) => (n === undefined ? l === value : l.endsWith(`: ${n}`))); };

const memory = (): JournalStorage => {
  const saved = new Map<string, string>();
  return { get length() { return saved.size; }, key: (i) => [...saved.keys()][i] ?? null, getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => void saved.set(k, v), removeItem: (k) => void saved.delete(k) };
};

async function setup(count: number, options: { single?: boolean; propertyRecords?: boolean } = {}) {
  const windows = Array.from({ length: count }, () => ({ up: [] as RequestMessage[], down: [] as Event[], hear: new Set<(e: { data: Event }) => void>() }));
  const sent = new Map<number, string[]>();
  /** Wann ein Inhalt zuletzt im Worker stand, und wann ein Fenster ihn zuletzt selbst eingegeben oder zurückgeholt hat. */
  const stored = new Map<string, number>(), entered = new Map<string, number>();
  let clock = 0;
  /** Was jedes Fenster je Feld zuletzt selbst eingegeben hat. Geleert oder gelöscht zählt nicht. */
  const latest = new Map<string, { window: number; field: string; value: string }>();
  const safe = (i: number, k: string, v: string) => (stored.get(`${k}=${v}`) ?? -1) >= (entered.get(`${i}/${k}=${v}`) ?? 0);
  /** Was ein Fenster aufgegeben oder versprochen hat, ohne dass es nach der Eingabe gespeichert war oder auf der genannten Seite steht. */
  const broken: string[] = [];
  /** Mit Hinweis abgelehnt: `Fenster/Record`, nur Geschriebenes. Ein abgelehntes Löschen nimmt niemandem etwas weg. */
  const refused = new Set<string>();
  /** Abgelehntes Löschen: In diesem Fenster fehlt die Zeile, sonst steht sie überall. */
  const kept = new Set<string>(), dropping = new Map<number, string[]>();
  const notices: string[] = [];
  /** Ablehnungen, zu denen das Fenster noch nichts gesagt hat. */
  const untold = new Set<number>();
  const db = openNodeDatabase(":memory:");
  const format = { node: "AAAAAAAA", ...(options.propertyRecords === undefined ? {} : { propertyRecords: options.propertyRecords }) }, workspace = openWorkspace(db, format);
  /** Anfragen ohne Antwort, wie `StoreLink.unacked`, und das wievielte Mal dieses Fenster geladen ist. */
  const open = windows.map(() => new Map<number, RequestMessage>()), loads = windows.map(() => 0);
  const start = (ws: typeof workspace) => new StoreHost({
    post: (e) => {
      const c = structuredClone(e);
      if (c.type === "notice") notices.push(c.message);
      if (c.type !== "reply") { for (const w of windows) w.down.push(c); return; }
      const from = Math.floor(c.id / APART);
      if (!c.ok) for (const key of dropping.get(c.id) ?? []) kept.add(`${from}/${key}`);
      if (!c.ok) for (const key of sent.get(c.id) ?? []) refused.add(`${from}/${key}`);
      if (!c.ok && c.aside) untold.add(c.id);
      windows[from]?.down.push({ ...c, id: c.id % APART });
    },
    open: async () => ({ ...ws, persistent: true }),
    defer: (fn) => setTimeout(fn, 0),
  });
  let host = start(workspace);
  hosts.push(host);
  /** Die nächste Nachricht eines Fensters kommt im Worker an. */
  const up = async (i: number) => { const m = windows[i]!.up.shift(); if (m) await host.handle(m); await turn(); remember(); };
  const remember = () => { clock++; for (const [k, v] of contents((host as unknown as { store: WorkspaceStore }).store.blocks.values())) stored.set(`${k}=${v}`, clock); };
  /** Die nächste Nachricht des Workers kommt im Fenster an. */
  const down = async (i: number) => {
    const e = windows[i]!.down.shift(), aside = e?.type === "reply" && !e.ok && e.aside, before = aside ? contents(pages[i]!.store.blocks.values()) : undefined, told = notices.length;
    if (e?.type === "reply") open[i]!.delete(e.id);
    if (e) windows[i]!.hear.forEach((f) => f({ data: e }));
    await turn();
    if (!before || !aside) return;
    untold.delete((e as { id: number }).id + i * APART);
    const now = contents(pages[i]!.store.blocks.values()), lines = linesOn(aside.title), rest = new Set<string>(aside.rest?.gone.map((k) => k.slice("block:".length)));
    // Ein abgetrennter Absatz verschwindet, sein Text steht auf der Seite.
    const gone = [...before].filter(([k, v]) => v !== "" && !(v === "there" && rest.has(k)) && now.get(k) !== v && !safe(i, k, v) && !shownOn(lines, v));
    if (notices.length !== told + 1) broken.push(`Fenster ${i} sagt nichts`);
    for (const [k, v] of gone) broken.push(`Fenster ${i} verliert ${k}=${v}`);
    // Ein Versprechen ohne Verlust ist auch falsch, wenn auf der Seite fehlt, was das Fenster weiter zeigt.
    if (notices.at(-1)!.includes("Your version")) for (const [k, v] of before) if (v !== "" && k.startsWith(aside.record.data.id) && !safe(i, k, v) && !shownOn(lines, v)) broken.push(`Fenster ${i} verspricht ${k}=${v}`);
  };
  /** Eingaben, die weder gespeichert wurden noch in ihrem Fenster oder auf einer Seite stehen. Zusammengeführte Texte und Relationen zählen nicht. */
  const gone = () => {
    const shown = pages.map((p) => contents(p.store.blocks.values())), saved = copies((host as unknown as { store: WorkspaceStore }).store).flat();
    return [...latest.values()].filter(({ window: i, field: k, value: v }) => v !== "" && !k.endsWith(" text") && !v.startsWith("[") && !safe(i, k, v) && shown[i]!.get(k) !== v && !shownOn(saved, v));
  };
  const linesOn = (title: string) => { const w = (host as unknown as { store: WorkspaceStore }).store; return [...w.blocks.values()].filter((b) => plainText(b.text) === title).flatMap((b) => w.children("b:" + b.id).map((id) => plainText(w.blocks.get(id)?.text))); };
  const settle = async () => { while (windows.some((w) => w.up.length + w.down.length)) for (let i = 0; i < count; i++) { await up(i); while (windows[i]!.down.length) await down(i); } };
  const wait = async <T>(p: Promise<T>): Promise<T> => { let over = false; void p.finally(() => { over = true; }); while (!over) { await settle(); await turn(); } return p; };
  const connect = (w: (typeof windows)[number], i: number) => new StoreClient({
    postMessage: (m) => {
      if (m.type === "applyLocal") {
        sent.set(m.id + i * APART, m.upserts.map(recordKey));
        dropping.set(m.id + i * APART, m.deletions);
        const blocks = (rs: WireRecord[] = []) => contents(rs.flatMap((r) => (r.kind === "block" ? [r.data] : []))), before = blocks(m.expected);
        clock++;
        const after = blocks(m.upserts), back = blocks(m.restored);
        for (const k of before.keys()) if (!after.has(k)) latest.delete(`${i}/${k}`);
        for (const [k, v] of after) if (before.get(k) !== v) {
          entered.set(`${i}/${k}=${v}`, clock);
          // Mit einer Zeile zurückgeholt ist nicht eingegeben: Es kann ein alter Wert eines anderen Fensters sein.
          if (back.get(k) === v) latest.delete(`${i}/${k}`);
          else latest.set(`${i}/${k}`, { window: i, field: k, value: v });
        }
      }
      const named = structuredClone({ ...m, id: m.id + i * APART, ...(m.type === "applyLocal" ? { edit: `${i}.${loads[i]!}:${m.id}` } : {}) });
      open[i]!.set(m.id, named);
      w.up.push(named);
    },
    addEventListener: (_t, f) => { w.hear.add(f); },
    removeEventListener: (_t, f) => { w.hear.delete(f); },
  });
  const told = (c: StoreClient) => { const show = c.showNotice.bind(c); c.showNotice = (message) => { notices.push(message); show(message); }; return c; };
  const clients = windows.map((w, i) => told(connect(w, i)));
  const pages: PageReplica[] = [];
  await wait(clients[0]!.init({}));
  const worker = (host as unknown as { store: WorkspaceStore }).store;
  const { databaseID, properties } = createTaskTracker(worker, { parent: "w", title: "Tasks", undoable: false });
  if (options.single) setRelationLimitOne(worker, databaseID, properties.subtasks, true);
  // Namen für Spalten, damit eine Kopie sie nennen kann
  worker.transact("Columns", (tx) => { const d = worker.databases.get(databaseID)!; tx.put({ kind: "database", data: { ...d, properties: [...d.properties, { id: "S", name: "Amount", type: "number" }, { id: "C", name: "Count", type: "number" }, { id: "N", name: "Notes", type: "text" }, ...["W0", "W1", "W2"].map((id) => ({ id, name: id, type: "number" }))] } } as WireRecord); }, { undoable: false });
  const parents = ["Parent", "Other"].map((title) => addRow(worker, databaseID, { title })!);
  const tasks = ["One", "Two", "Three"].map((title) => addRow(worker, databaseID, { title })!);
  const page = worker.databases.get(databaseID)!.blockID;
  for (const c of clients) pages.push(await wait(c.openPage(page)));
  const stores = pages.map((p) => p.store);
  await settle();
  const drop = (i: number) => { windows[i]!.up = []; windows[i]!.down = []; windows[i]!.hear.clear(); open[i]!.clear(); loads[i]!++; };
  /**
   * Der Tab, der den Store hielt, schließt: Was noch unterwegs war, auch jede Antwort, ist weg. Ein neuer Worker öffnet
   * dieselbe Datei, und jedes Fenster schickt ihm alles Unbeantwortete der Reihe nach noch einmal (`StoreLink.resend`).
   */
  const handOver = async () => {
    host.stop();
    host = start(openWorkspace(db, format));
    hosts.push(host);
    await host.handle({ type: "init", id: count * APART });
    windows.forEach((w, i) => { w.down = []; w.up = [...open[i]!.values()].map((m) => structuredClone(m)); void clients[i]!.resync(); });
  };
  /** Das Fenster lädt neu. Was noch unterwegs war, steht im Journal; `arrives`: und kommt außerdem noch an. `restart`: Der Worker beginnt auch neu und weiß nichts mehr davon. */
  const reload = async (i: number, arrives = false, restart = false) => {
    const storage = memory();
    clients[i]!.journalUnsaved(storage, JOURNAL_PREFIX + "t");
    if (arrives) while (windows[i]!.up.length) await up(i);
    drop(i);
    if (restart) (host as unknown as { taken?: { records: Map<string, unknown> } }).taken?.records.clear();
    clients[i] = told(connect(windows[i]!, i));
    await wait(clients[i]!.init({}));
    await wait(clients[i]!.replayJournal(storage));
    pages[i] = await wait(clients[i]!.openPage(page));
    stores[i] = pages[i]!.store;
    await settle();
  };
  return { reload, handOver, get worker() { return (host as unknown as { store: WorkspaceStore }).store; }, persistence: workspace.persistence, stores, parents, tasks, databaseID, parent: properties.parent, refused, kept, broken, untold, gone, notices, db, clients, up, down, settle, wait, f1Saved: (id: string) => !(pages[1] as unknown as { inflight: Map<string, number> }).inflight.has(`block:${id}`), f1Refused: () => pages[1]!.lastError !== undefined, /** Das Fenster ist weg, was noch unterwegs war auch. */ drop };
}

const put = (s: WorkspaceStore, id: string, column: string, n: number) => s.transact("t", (tx) => { const b = s.blocks.get(id)!; tx.put({ kind: "block", data: { ...b, values: { ...b.values, [column]: num(n) } } as Block }); });
const cells = (s: WorkspaceStore, id: string, ...columns: string[]) => columns.map((c) => (s.blocks.get(id)?.values?.[c] as { number?: { _0: number } } | undefined)?.number?._0);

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

  it.each([["bevor der neue Stand da ist", false], ["danach", true]])("überschreibt ⌘Z den fremden Wert nicht (%s)", async (_, settled) => {
    const t = await refusedCell();
    if (settled) await t.settle();
    t.f1.undo();
    await t.settle();
    expect(cells(t.worker, t.row, "S")).toEqual([5]);
    if (settled) expect([t.shows("S"), named(t)]).toEqual([all(3, [5]), ["Amount: 6"]]);
    else expect(new Set(t.notices)).toEqual(new Set([COPY_IT]));
  });

  it("Weitertippen, bevor die Ablehnung da ist: Das Fenster behält es, und die nächste Eingabe bringt alles auf die Seite", async () => {
    const t = await refusedCell();
    put(t.f1, t.row, "S", 67);
    await t.settle();
    expect([cells(t.worker, t.row, "S"), cells(t.f1, t.row, "S")]).toEqual([[5], [67]]);
    expect(new Set(t.notices)).toEqual(new Set([COPY_IT]));
    put(t.stores[0]!, t.row, "D", 1); // der Worker schickt den Record wieder: Ab da steht im Fenster, was er hat
    await t.settle();
    put(t.stores[0]!, t.row, "S", 8);
    put(t.f1, t.row, "S", 678);
    await t.settle();
    expect(t.shows("S")).toEqual(all(3, [8]));
    expect(named(t)).toContain("Amount: 678");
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

  it("was jemand auf der Seite geändert hat, überschreibt die nächste Ablehnung nicht", async () => {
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
    expect(copies(t.worker)).toEqual([["My notes", "Amount: 7"]]);
    expect(t.notices.at(-1)).toContain("“Recovered: mine”");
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
    expect([t.worker, d.b, d.server].map((s) => copies(s))).toEqual(all(3, [["Edited there", "Amount: 7"]]));
  });

  it("zwei Fenster geben abwechselnd in dieselbe Zelle ein: höchstens eine Seite je Fenster, und nichts fehlt", async () => {
    const t = await setup(2), row = t.parents[0]!;
    for (let n = 1; n <= 12; n += 2) {
      put(t.stores[0]!, row, "S", n);
      put(t.stores[1]!, row, "S", n + 1);
      if (n % 4 === 1) await t.up(1);
      await t.settle();
    }
    expect(copies(t.worker)).toHaveLength(2);
    expect(copies(t.worker).flat()).toHaveLength(6);
    expect([t.broken, [...t.untold]]).toEqual([[], []]);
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
    expect([t.worker, f1].map((s) => cells(s, row, "S"))).toEqual([[5], [1]]);
    expect([t.notices, copies(t.worker)]).toEqual([[COPY_IT], []]);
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
    expect(plainText(t.worker.blocks.get(row)?.text)).toBe("mine, Parent, theirs");
    await t.settle();
    expect([t.notices, copies(t.worker)]).toEqual([[COPY_IT], []]);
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

  it("nur das erste von mehreren Zeichen wird abgelehnt: kein Versprechen für das ganze Wort", async () => {
    const t = await onPage(2), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore];
    f0.setText("TEXT", "other words");
    for (const text of ["v", "ve", "ver", "vers"]) f1.setText("TEXT", text);
    await t.settle();
    expect(t.notices.length).toBeGreaterThan(0);
    expect(t.notices.filter((n) => n !== COPY_IT)).toEqual([]);
  });
});

describe("Zwei Fenster schreiben im selben Text", () => {
  const LINE = "one two three four five";
  const typed = async (count = 2) => {
    const t = await onPage(count);
    t.stores[0]!.setText("TEXT", LINE);
    await t.settle();
    return t;
  };
  const texts = (t: { worker: WorkspaceStore; stores: WorkspaceStore[] }) => [t.worker, ...t.stores].map((s) => plainText(s.blocks.get("TEXT")?.text));

  it.each([[1, "one A two X three four B five"], [2, "one A two X three four B five Y"]])("an mehreren Stellen hier, dazwischen dort, %i Eingaben hintereinander: alles bleibt", async (chain, both) => {
    const t = await typed(), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore];
    f0.setText("TEXT", "one A two three four five");
    f0.setText("TEXT", "one A two three four B five");
    f1.setText("TEXT", "one two X three four five");
    if (chain === 2) f1.setText("TEXT", "one two X three four five Y");
    await t.up(0);
    await t.up(0);
    await t.settle();
    expect(texts(t)).toEqual([both, both, both]);
    expect(t.notices).toEqual([]);
  });

  it("dieselbe Stelle ersetzt und gleich weitergeschrieben: Die zweite Eingabe nimmt die erste nicht mit weg", async () => {
    const t = await typed(), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore];
    f0.setText("TEXT", "one two left four five");
    f1.setText("TEXT", "one two right four five");
    f1.setText("TEXT", "one two right four five Y");
    await t.up(0);
    await t.settle();
    expect(texts(t)[2]).toBe("one two right four five Y");
    // Etwas Späteres von dort überschreibt es auch nicht still
    f0.setText("TEXT", "one two left four five six");
    await t.settle();
    expect([...named(t), texts(t)[2]]).toContain("one two right four five Y");
  });

  it("abgelehnt ohne eigene Seite (Gast): Was danach ankommt, überschreibt es nicht, und passt es wieder, wird es gespeichert", async () => {
    const t = await typed(), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore];
    t.worker.userID = "g-1";
    f0.setText("TEXT", "one two left four five");
    f1.setText("TEXT", "one two right four five");
    await t.up(0);
    await t.settle();
    expect(t.notices).toEqual([COPY_IT]);
    f0.setText("TEXT", "zero one two left four five");
    await t.settle();
    expect(texts(t)[2]).toBe("one two right four five");
    f0.setText("TEXT", "zero one two three four five");
    await t.settle();
    expect(texts(t)).toEqual(Array(3).fill("zero one two right four five"));
  });

  it("abgelehnt ohne eigene Seite (Gast), und der andere nimmt seine Änderung zurück: Die Eingabe wird gespeichert", async () => {
    const t = await typed(), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore];
    t.worker.userID = "g-1";
    f0.setText("TEXT", "one two left four five");
    f1.setText("TEXT", "one two right four five");
    await t.up(0);
    await t.settle();
    f0.setText("TEXT", LINE);
    await t.settle();
    expect(texts(t)).toEqual(Array(3).fill("one two right four five"));
  });

  /** Gast: Das zweite Fenster ersetzt, was das erste gerade ändert und gleich zurücknimmt. Seine Fassung ist abgelehnt. */
  const refusedGuest = async (end = "") => {
    const t = await onPage(2), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore];
    f0.setText("TEXT", `Start${end}`);
    await t.settle();
    t.worker.userID = "g-1";
    f0.setText("TEXT", `Stxrt${end}`);
    f0.setText("TEXT", `Start${end}`);
    await new Promise((done) => setTimeout(done, 3)); // dieselbe Gerätekennung: Erst der Zeitpunkt ordnet die Fassungen
    f1.setText("TEXT", `Steins${end}`);
    await t.up(0);
    await t.up(1);
    expect(t.refused.size).toBe(1);
    await t.up(0);
    return t;
  };

  it("abgelehnt, dann doch angenommen: Weitergeschriebenes wird auch gespeichert", async () => {
    const t = await refusedGuest();
    await t.settle();
    expect(texts(t)).toEqual(Array(3).fill("Steins"));
    for (const text of ["Steins zwei", "Steins zwei drei"]) {
      t.stores[1]!.setText("TEXT", text);
      await t.settle();
      expect(texts(t)).toEqual(Array(3).fill(text));
    }
  });

  it("abgelehnt, dann mit der Änderung des anderen zusammengeführt: Weitergeschriebenes wird auch gespeichert", async () => {
    const t = await refusedGuest(" Ende");
    for (let n = 0; n < 9; n++) await t.down(1); // Das Fenster erfährt beides und schickt seine Fassung noch einmal
    t.stores[0]!.setText("TEXT", "Start Ende vier");
    await t.up(0);
    await t.up(1); // Gespeichert wird eine zusammengeführte Fassung mit neuem Stempel, nicht die gesendete
    expect(plainText(t.worker.blocks.get("TEXT")!.text)).toBe("Steins Ende vier");
    t.stores[1]!.setText("TEXT", "Steins drei Ende");
    await t.settle();
    expect(texts(t)).toEqual(Array(3).fill("Steins drei Ende vier"));
  });

  it.each(["über den Abgleich", "aus dem Journal nach dem Neuladen"])("abgelehnt, und dieselbe Fassung kommt %s doch an: Danach ist sie der gemeinsame Stand", async (way) => {
    const t = await refusedGuest(), mine = structuredClone(t.stores[1]!.record("block:TEXT")!);
    if (way === "über den Abgleich") {
      t.worker.transact("Merge", (tx) => tx.put(mine), { keepStamps: true });
      await t.settle();
    } else await t.reload(1);
    t.stores[0]!.setText("TEXT", "eins Steins");
    await t.up(0);
    t.stores[1]!.setText("TEXT", "Steins zwei");
    await t.settle();
    expect(texts(t)).toEqual(Array(3).fill("eins Steins zwei"));
  });

  /** Alle Absätze der Seite in ihrer Reihenfolge. */
  const paragraphs = (s: WorkspaceStore) => s.children(s.blocks.get("TEXT")!.parent).map((id) => s.blocks.get(id)!).filter((b) => b.type === "text").map((b) => plainText(b.text));
  const two = async (first: string, second?: string) => {
    const t = await onPage(2, second === undefined ? [] : [{ id: "NEXT", type: "text", sk: "z00", text: second }]);
    t.stores[0]!.setText("TEXT", first);
    await t.settle();
    return { ...t, shown: () => [t.worker, ...t.stores].map(paragraphs) };
  };

  it("geteilt und abgelehnt: Beide Hälften liegen auf der genannten Seite, und die nächste Änderung des anderen kürzt nichts", async () => {
    const t = await two("one two three"), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore];
    f0.setText("TEXT", "one two tree");
    blockCommands.splitBlock(f1, "TEXT", "one two ".length);
    await t.up(0);
    await t.settle();
    expect(copies(t.worker)).toEqual([["one two ", "three"]]);
    expect(t.notices).toEqual(["Changed in another window. Your version is on the page “Recovered: one two”."]);
    expect(t.shown()).toEqual(all(3, ["one two tree"]));
    f0.setText("TEXT", "zero one two three");
    await t.settle();
    expect(t.shown()).toEqual(all(3, ["zero one two three"]));
    await t.reload(1);
    expect(t.shown()).toEqual(all(3, ["zero one two three"]));
  });

  it("geteilt und abgelehnt als Gast: Der Hinweis bittet ums Kopieren, und gespeichert wird keine Hälfte allein", async () => {
    const t = await two("one two three"), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore];
    t.worker.userID = "g-1";
    f0.setText("TEXT", "one two tree");
    blockCommands.splitBlock(f1, "TEXT", "one two ".length);
    await t.up(0);
    await t.settle();
    expect([t.notices, copies(t.worker)]).toEqual([[COPY_IT], []]);
    f0.setText("TEXT", "zero one two three");
    await t.settle();
    expect([t.worker, f0].map(paragraphs)).toEqual(all(2, ["zero one two three"]));
  });

  it("verbunden und abgelehnt: Der zweite Absatz steht danach nicht doppelt da", async () => {
    const t = await two("one two three", "four five"), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore];
    f0.setText("NEXT", "four five six");
    blockCommands.mergeBackward(f1, "NEXT");
    await t.up(0);
    await t.settle();
    f0.setText("TEXT", "zero one two three");
    await t.settle();
    expect(t.shown()).toEqual(all(3, ["zero one two three", "four five six"]));
    expect(copies(t.worker)).toEqual([["one two threefour five"]]);
    await t.reload(1);
    expect(t.shown()).toEqual(all(3, ["zero one two three", "four five six"]));
  });

  it.each([["kommt nicht mehr an", false, false], ["kommt noch an", true, false], ["kommt noch an, und der Worker beginnt neu", true, true]])("mehrere Einfügungen im selben Absatz sind beim Neuladen offen, was unterwegs war, %s: Nichts steht doppelt im Absatz", async (_, arrives, restart) => {
    const t = await two(LINE), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore];
    f0.setText("TEXT", "one A two three four B five");
    await t.up(0);
    f1.setText("TEXT", "one two X three four five");
    f1.setText("TEXT", "one two X three Y four five");
    await t.reload(1, arrives, restart);
    const text = t.shown()[0]!.join(), everything = [text, ...copies(t.worker).flat()].join();
    for (const word of ["A", "B", "X", "Y"]) { expect(text.split(word).length, word).toBeLessThanOrEqual(2); expect(everything).toContain(word); }
    expect(t.shown()).toEqual(all(3, t.shown()[0]!));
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

it.each([["Felder und Relationen", {}], ["dazu Rückgängig und Wiederholen", { undoing: true }], ["dazu dieselbe Zelle in allen Fenstern", { undoing: true, sameCell: true }], ["dazu Löschen und gleich zurückholen", { undoing: true, restoring: "gleich" }], ["dazu mehrere Blöcke, neue Zeilen und Dateien", { undoing: true, sameCell: true, several: true }], ["alles zusammen", { undoing: true, sameCell: true, several: true, restoring: "gleich" }], ["Löschen und später zurückholen", { restoring: "später" }]] as [string, { undoing?: boolean; sameCell?: boolean; several?: boolean; restoring?: string }][])("drei Fenster durcheinander, %s: Kein Fenster gibt etwas auf, das nicht gespeichert ist oder auf der genannten Seite steht", async (_, mode) => {
  const { undoing, sameCell, several, restoring } = mode, bad: string[] = [];
  let refusedRuns = 0, oneSided = 0, promises = 0, stuck = 0, goneAfterNotice = 0;
  for (let seed = 1; seed <= RUNS; seed++) {
    const t = await onPage(3, several ? [{ id: "P0", type: "text", text: "paragraph 0" }, { id: "P1", type: "text", text: "paragraph 1" }] : []), next = random(seed), pick = <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]!;
    const rows = [...t.parents, ...t.tasks];
    const back: (() => void)[] = [], shown = new Map<string, unknown>(), has = (s: WorkspaceStore) => rows.filter((r) => s.blocks.has(r));
    for (let n = 1; n <= STEPS; n++) {
      const i = Math.floor(next() * 3), s = t.stores[i]!, what = next(), tag = `${i}-${n}`;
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
      // Was sich Fenster teilen. Jeder Wert kommt nur einmal vor.
      else if (sameCell && what < 0.03) s.setText(pick(has(s)), `title ${tag}`);
      else if (sameCell && what < 0.07) setCell(s, "ROW", next() < 0.5 ? 0 : 1, `cell ${tag}`);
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
    const last = t.stores.map((s, i) => rows.map((r) => (there[i]!.has(r) ? cells(s, r, `W${i}`)[0] : shown.get(`${i}/${r}`))));
    await t.settle();
    // Hatte das Fenster die Zeile gerade gelöscht und sie steht am Ende doch (abgelehnt oder woanders zurückgeholt), gilt der Wert davor.
    const own = last.map((xs, i) => xs.map((x, at) => (there[i]!.has(rows[at]!) || t.worker.blocks.has(rows[at]!) ? x : undefined)));
    const all = [t.worker, ...t.stores];
    // Mit Hinweis abgelehnt: Diese Zeile darf in diesem Fenster anders stehen. Alles Übrige muss trotzdem stimmen.
    const told = (i: number, r: string) => t.refused.has(`${i}/block:${r}`) || (!t.stores[i]!.blocks.has(r) && t.kept.has(`${i}/block:${r}`));
    const lost = t.stores.some((_s, i) => all.some((x, n) => rows.some((r, at) => !told(i, r) && !(n > 0 && told(n - 1, r)) && cells(x, r, `W${i}`)[0] !== own[i]![at])));
    const differs = (s: WorkspaceStore, r: string) => JSON.stringify(sorted(s.blocks.get(r)?.values)) !== JSON.stringify(sorted(t.worker.blocks.get(r)?.values));
    const apart = t.stores.some((s, i) => rows.some((r) => !told(i, r) && differs(s, r)));
    const gone = t.gone(), silent = gone.filter((x) => !t.refused.has(`${x.window}/block:${x.field.split(" ")[0]}`));
    if (t.refused.size) refusedRuns++;
    promises += t.notices.filter((n) => n.includes("Your version")).length;
    stuck += t.stores.reduce((n, s) => n + rows.filter((r) => differs(s, r)).length, 0);
    goneAfterNotice += gone.length - silent.length;
    if (lost || apart || silent.length || t.broken.length || t.untold.size) bad.push(`${seed}:${lost ? " verloren" : ""}${apart ? " verschieden" : ""}${t.untold.size ? " ohne Hinweis" : ""}${silent.map((x) => ` still weg ${x.window}/${x.field}=${x.value}`).join("")} ${t.broken.join("; ")}`);
    // Nur gezählt: Ein Fenster kennt manchmal erst eine Seite einer Relation und schreibt dann auch nur diese (#984).
    const links = (r: string) => Object.values(t.worker.blocks.get(r)?.values ?? {}).flatMap(idsIn);
    if (rows.some((r) => links(r).some((to) => !links(to).includes(r)))) oneSided++;
    hosts.splice(0).forEach((h) => h.stop());
  }
  // `stuck`: Zeilen, die am Ende in einem Fenster anders stehen als gespeichert. `goneAfterNotice`: abgelehnt, und danach kam im Fenster etwas Neueres an.
  if (process.env.BASED_WINDOW_RUNS) process.stderr.write(`FUZZ ${JSON.stringify({ ...mode, runs: RUNS, refusedRuns, oneSided, promises, stuck, goneAfterNotice, bad: bad.length, first: bad.slice(0, 8) })}\n`);
  expect(bad).toEqual([]);
}, 120_000);

describe("Eine Eingabe kommt ein zweites Mal an (#1033)", () => {
  const text = (s: WorkspaceStore) => plainText(s.blocks.get("TEXT")?.text);
  const CASES = [["am Ende", "Start", "Start eins"], ["in der Mitte", "Start Ende", "Start neu Ende"], ["im leeren Absatz", "", "Hallo Welt"]];
  const typed = async (before: string) => {
    const t = await onPage(2);
    t.stores[0]!.setText("TEXT", before);
    await t.settle();
    return t;
  };

  it.each(CASES)("nach dem Abgleich mit einem anderen Gerät, %s: Sie steht einmal da", async (_name, before, after) => {
    const t = await typed(before), d = await devices(t);
    t.stores[0]!.setText("TEXT", after);
    await t.up(0);
    await d.sync(2);
    expect(text(d.b)).toBe(after);
    await t.handOver();
    await t.settle();
    await d.sync(2);
    expect([t.worker, ...t.stores, d.b, d.server].map(text)).toEqual(Array(5).fill(after));
  });

  it.each(CASES)("kam dieselbe Fassung nur über den Abgleich an, %s: Sie bleibt, wie sie ist", async (_name, before, after) => {
    const t = await typed(before), d = await devices(t);
    t.stores[0]!.setText("TEXT", after);
    const mine = structuredClone(t.stores[0]!.record("block:TEXT")!);
    d.b.transact("Arrives", (tx) => tx.put(mine), { keepStamps: true });
    await d.sync(2);
    expect(text(t.worker)).toBe(after);
    await t.settle();
    await d.sync(2);
    expect([t.worker, ...t.stores, d.b, d.server].map(text)).toEqual(Array(5).fill(after));
  });

  it("tippen zwei Fenster wirklich dasselbe Wort, steht es zweimal da, auch wenn der Store-Tab wechselt", async () => {
    const t = await typed("Start");
    t.stores[0]!.setText("TEXT", "Start eins");
    await new Promise((done) => setTimeout(done, 3)); // dieselbe Gerätekennung: Erst der Zeitpunkt unterscheidet die Fassungen
    t.stores[1]!.setText("TEXT", "Start eins");
    await t.up(0);
    await t.up(1);
    await t.handOver();
    await t.settle();
    expect([t.worker, ...t.stores].map(text)).toEqual(Array(3).fill("Start eins eins"));
  });
});

/** Was Fenster tun. `words`: echte Wörter, die mehrfach vorkommen, sonst lauter verschiedene Zeichen. */
interface Writing { split?: boolean; join?: boolean; reload?: boolean; /** der Worker beginnt beim Neuladen auch neu */ restart?: boolean; guest?: boolean; words?: boolean; /** der Tab mit dem Store schließt, ein anderer übernimmt */ tabs?: boolean }
const WRITING: [string, Writing][] = [["tippen", {}], ["teilen", { split: true }], ["verbinden", { join: true }], ["neu laden", { reload: true }], ["neu laden samt Worker", { reload: true, restart: true }], ["als Gast", { guest: true }], ["alles", { split: true, join: true, reload: true }], ["alles als Gast", { split: true, join: true, reload: true, guest: true }],
  ["Store-Tab wechselt", { tabs: true }], ["alles, Store-Tab wechselt", { split: true, join: true, reload: true, tabs: true }]];
const WORDS = ["pepper", "milk", "butter", "tea", "tee", "honey", "and", "mit"], START = ["salt bread rice", "oats corn figs"];
/**
 * Teilen beide Fenster gleichzeitig denselben Absatz, steht das Ende wie schon vor #1033 manchmal doppelt: etwa ein Lauf von
 * zehn, in zwölf Läufen einer oder zwei. Neue Kennungen sind zufällig, daher einer mehr. Ohne Teilen steht nichts doppelt.
 */
const TWICE_WHEN_SPLIT = 3;
const WRITING_RUNS = Number(process.env.BASED_WRITING_RUNS ?? 12), WRITING_FROM = Number(process.env.BASED_WRITING_FROM ?? 0);

/** Zwei Fenster schreiben in zwei Absätzen, niemand löscht ein Wort. Danach laden beide neu: Es zählt, was gespeichert ist. */
async function writing(seed: number, mode: Writing) {
  const t = await onPage(2, [{ id: "NEXT", type: "text", sk: "z00", text: START[1]! }]), next = random(seed), page = t.worker.blocks.get("TEXT")!.parent;
  t.stores[0]!.setText("TEXT", START[0]!);
  await t.settle();
  if (mode.guest) t.worker.userID = "g-1";
  const written = START.join(" ").split(" "), ours = (s: WorkspaceStore) => s.children(page).map((id) => s.blocks.get(id)!).filter((b) => b.type === "text");
  for (let n = 0; n < 24; n++) {
    const i = next() < 0.5 ? 0 : 1, s = t.stores[i]!, what = next(), blocks = ours(s), at = Math.floor(next() * blocks.length), b = blocks[at]!, text = plainText(b.text);
    const gaps = [...text].flatMap((c, k) => (c === " " ? [k + 1] : [])), gap = gaps[Math.floor(next() * gaps.length)];
    if (mode.reload && what < 0.05) await t.reload(i, next() < 0.5, mode.restart);
    else if (mode.split && what < 0.12) { if (gap) blockCommands.splitBlock(s, b.id, gap); }
    else if (mode.join && what < 0.2) {
      if (at === 0) continue;
      // Ein Leerzeichen zwischen den Absätzen, sonst entstünde aus zwei Wörtern ein neues
      if (!plainText(blocks[at - 1]!.text).endsWith(" ")) s.setText(blocks[at - 1]!.id, `${plainText(blocks[at - 1]!.text)} `);
      blockCommands.mergeBackward(s, b.id);
    } else if (what < 0.55) {
      const word = mode.words ? WORDS[Math.floor(next() * WORDS.length)]! : `q${String.fromCodePoint(0x4e00 + n)}`, to = gap ?? 0;
      // Alle Fenster haben dieselbe Gerätekennung: Nach dem Wechsel unterscheidet dasselbe Wort nur noch die Millisekunde.
      if (mode.tabs) for (const now = Date.now(); Date.now() === now;);
      s.setText(b.id, `${text.slice(0, to)}${word} ${text.slice(to)}`);
      written.push(word);
    } else if (what < 0.78) await t.up(i);
    else if (mode.tabs && what > 0.94) await t.handOver();
    else await t.down(i);
  }
  await t.settle();
  await t.reload(0, false, mode.restart);
  await t.reload(1, false, mode.restart);
  const count = (lines: string[], word: string) => lines.join(" ").split(word).length - 1, body = ours(t.worker).map((b) => plainText(b.text)), saved = copies(t.worker).flat();
  const words = [...new Set(written)], times = (w: string) => words.reduce((n, x) => n + written.filter((y) => y === x).length * (x.split(w).length - 1), 0);
  const lost = words.filter((w) => count([...body, ...saved], w) < times(w)), twice = words.filter((w) => count(body, w) > times(w));
  return { lost, twice, extra: twice.reduce((n, w) => n + count(body, w) - times(w), 0), pages: copies(t.worker).length, asked: t.notices.includes(COPY_IT), broken: t.broken, body, saved };
}

it.each(WRITING.flatMap(([name, mode]) => [[name, "Zeichen", mode], [name, "Wörter", { ...mode, words: true }]] as [string, string, Writing][]))("zwei Fenster schreiben Absätze, %s (%s): Nichts fehlt ohne Seite oder Hinweis, doppelt steht höchstens gleichzeitig Geteiltes", async (name, kind, mode) => {
  const sum = { lost: 0, silent: 0, twice: 0, extra: 0, pages: 0, asked: 0, broken: 0 }, bad: string[] = [];
  for (let seed = 1 + WRITING_FROM; seed <= WRITING_FROM + WRITING_RUNS; seed++) {
    const r = await writing(seed, mode), silent = r.lost.length > 0 && !r.asked;
    sum.lost += +(r.lost.length > 0); sum.silent += +silent; sum.twice += +(r.twice.length > 0); sum.extra += r.extra; sum.pages += r.pages; sum.asked += +r.asked; sum.broken += +(r.broken.length > 0);
    if (silent || r.twice.length || r.broken.length) bad.push(`${seed}: ${JSON.stringify(r)}`);
    hosts.splice(0).forEach((h) => h.stop());
  }
  if (process.env.BASED_WRITING_RUNS) process.stderr.write(`WRITING ${name}/${kind} ${JSON.stringify(sum)}\n${process.env.BASED_WRITING_SHOW ? bad.slice(0, 3).join("\n") + "\n" : ""}`);
  else expect([sum.silent, sum.broken, sum.twice > (mode.split ? TWICE_WHEN_SPLIT : 0)], bad.join("\n")).toEqual([0, 0, false]);
}, 600_000);

it("als Gast: Ein Fenster ändert ein Wort und nimmt es gleich zurück, das andere ersetzt es und schreibt weiter. Am Ende steht überall, was das andere schrieb", async () => {
  const bad: string[] = [];
  for (let seed = 1 + WRITING_FROM; seed <= WRITING_FROM + Math.max(40, WRITING_RUNS); seed++) {
    const t = await onPage(2), next = random(seed), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore];
    const some = async () => { for (let n = Math.floor(next() * 4); n > 0; n--) await (next() < 0.6 ? t.up : t.down)(next() < 0.5 ? 0 : 1); };
    const later = () => new Promise((done) => setTimeout(done, 2)); // dieselbe Gerätekennung: Erst der Zeitpunkt ordnet die Fassungen
    f0.setText("TEXT", "Start");
    await t.settle();
    t.worker.userID = "g-1";
    f0.setText("TEXT", "Stxrt");
    f0.setText("TEXT", "Start");
    await later();
    let text = "Steins";
    f1.setText("TEXT", text);
    for (const word of ["zwei", "drei", "vier"]) {
      await some();
      if (next() < 0.5) await t.settle();
      await later();
      f1.setText("TEXT", (text += ` ${word}`));
    }
    await t.settle();
    const shown = [t.worker, f0, f1].map((s) => plainText(s.blocks.get("TEXT")?.text));
    if (shown.some((x) => x !== text)) bad.push(`${seed}: ${shown.join(" | ")}`);
    hosts.splice(0).forEach((h) => h.stop());
  }
  if (process.env.BASED_WRITING_RUNS) process.stderr.write(`REVERT ${bad.length}\n`);
  expect(bad).toEqual([]);
}, 120_000);
