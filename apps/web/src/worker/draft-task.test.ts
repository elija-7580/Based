// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine leere neue Aufgabe verschwindet beim Verlassen. Das Fenster kennt nur die offene Seite: Ob anderswo etwas auf die
// Aufgabe zeigt, weiß erst der Worker.
import { addRow, createTaskTracker, keyBetween, plainText, type Block, type WireRecord, type WorkspaceStore } from "@based/core";
import { dropDraft, noteDraft } from "@based/database-ui/draft-row";
import { openWorkspace } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, expect, it, vi } from "vitest";
import { JOURNAL_PREFIX, StoreClient, type JournalStorage } from "./client.js";
import "./features.js"; // schon übersetzt, bevor die Uhr eines Tests läuft (der Host lädt ihn sonst erst im Test)
import { StoreHost } from "./host.js";
import type { Endpoint, Event, RequestMessage } from "./protocol.js";

const hosts: StoreHost[] = [];
afterEach(() => hosts.splice(0).forEach((h) => h.stop()));

async function setup() {
  const toHost = new Set<(e: { data: RequestMessage }) => void>(), toClient = new Set<(e: { data: Event }) => void>();
  const db = openNodeDatabase(":memory:"), real = db.run.bind(db);
  let asleep = false, full = false, foreign = 9000;
  db.run = (sql, params) => { if (full) throw new Error("database or disk is full"); real(sql, params); };
  const host = new StoreHost({
    post: (e) => { const c = structuredClone(e); setTimeout(() => toClient.forEach((f) => f({ data: c }))); },
    open: async ({ device }) => ({ ...openWorkspace(db, { device }), persistent: true }),
    defer: (fn) => setTimeout(fn, 0),
  });
  hosts.push(host);
  let queue = Promise.resolve();
  toHost.add((e) => { queue = queue.then(() => host.handle(e.data)); });
  const end: Endpoint<Event, RequestMessage> = {
    postMessage: (m) => { if (!asleep) { const c = structuredClone(m); setTimeout(() => toHost.forEach((f) => f({ data: c }))); } },
    addEventListener: (_t, f) => toClient.add(f),
    removeEventListener: (_t, f) => toClient.delete(f),
  };
  const client = new StoreClient(end);
  await client.init({});
  const worker = (host as unknown as { store: WorkspaceStore }).store;
  const { databaseID, properties } = createTaskTracker(worker, { parent: "w", title: "Tasks", undoable: false });
  const parentRow = addRow(worker, databaseID, { title: "Parent" })!;
  const elsewhere = await client.command<string>({ op: "createPage", title: "Notes" });
  const page = await client.openPage(worker.databases.get(databaseID)!.blockID);

  // Die Aufgabe entsteht im Fenster, mit einer Vorgabe samt Gegenseite und einem leeren Absatz
  const store = page.store, now = store.now(), body = "BODY";
  const draft = () => {
    const id = addRow(store, databaseID, { values: { [properties.parent]: { relation: { _0: [parentRow] } } } })!;
    noteDraft(store, store.databases.get(databaseID)!, id);
    return id;
  };
  const row = draft();
  store.transact("t", (tx) => tx.put({ kind: "block", data: { id: body, type: "text", parent: "b:" + row, sk: keyBetween(undefined, undefined), createdAt: now, updatedAt: now } as Block }), { undoable: false });
  await client.settled();
  return {
    client, worker, store, row, body, parentRow, draft,
    disk: (isFull: boolean) => { full = isFull; },
    /** Ein zweites Fenster mit derselben Aufgabe schreibt; es weiß noch nichts von der Zurücknahme. */
    second: (data: Block, extra: Partial<Extract<RequestMessage, { type: "applyLocal" }>> = {}) => {
      const before = worker.record(`block:${data.id}`);
      return host.handle({ type: "applyLocal", id: ++foreign, pageID: row, upserts: [{ kind: "block", data: { ...data, stamp: worker.clock.now() } }], deletions: [], ...(before ? { expected: [before] } : {}), ...extra });
    },
    /** Eine neue Unteraufgabe derselben Aufgabe, wie `draft`, aber mit Titel. */
    subtask: (s: WorkspaceStore, title: string) => {
      const id = addRow(s, databaseID, { values: { [properties.parent]: { relation: { _0: [parentRow] } } } })!;
      s.setText(id, title);
      return id;
    },
    /** Was das Fenster jetzt noch schickt, kommt nicht mehr an. */
    sleep: () => { asleep = true; },
    /** Der nächste Start: ein neues Fenster am selben Worker. */
    reopen: () => { asleep = false; return new StoreClient(end); },
    /** Ein anderes Fenster oder ein Agent erwähnt sie auf einer Seite, die hier nicht offen ist. */
    mention: () => worker.transact("t", (tx) => tx.put({ kind: "block", data: { id: "MENTION", type: "text", parent: "b:" + elsewhere, sk: "a0", createdAt: now, updatedAt: now, text: [{ t: "x", mention: { page: { _0: row } } }] } as unknown as Block })),
    here: (s: WorkspaceStore) => [s.blocks.has(row), s.blocks.has(body), JSON.stringify(s.blocks.get(parentRow)).includes(row)],
  };
}

it("eine leere neue Aufgabe geht samt Absatz und Gegenseite weg, wenn nirgends etwas auf sie zeigt", async () => {
  const t = await setup();
  dropDraft(t.store, t.row);
  await t.client.settled();
  expect([t.here(t.worker), t.here(t.store)]).toEqual([[false, false, false], [false, false, false]]);
});

it("ist sie nur in einem Text erwähnt, den das Fenster nicht hat, bleibt sie stehen", async () => {
  const t = await setup();
  t.mention();
  expect(t.store.blocks.has("MENTION")).toBe(false);
  dropDraft(t.store, t.row);
  await t.client.settled();
  expect(t.here(t.worker)).toEqual([true, true, true]);
  await vi.waitFor(() => expect(t.here(t.store)).toEqual([true, true, true]));
  // Danach ist sie eine gewöhnliche Aufgabe und lässt sich löschen
  t.store.transact("Delete", (tx) => t.store.deleteBlocksIn(tx, [t.body]));
  await t.client.settled();
  expect(t.worker.blocks.has(t.body)).toBe(false);
});

const memory = (): JournalStorage => {
  const saved = new Map<string, string>();
  return { get length() { return saved.size; }, key: (i) => [...saved.keys()][i] ?? null, getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => void saved.set(k, v), removeItem: (k) => void saved.delete(k) };
};

it.each([["erwähnt: bleibt samt Gegenseite", true], ["nicht erwähnt: weg", false]])("beim Schließen noch unterwegs, %s", async (_, mentioned) => {
  const t = await setup(), storage = memory();
  if (mentioned) t.mention();
  t.sleep();
  dropDraft(t.store, t.row);
  expect(t.client.journalUnsaved(storage, JOURNAL_PREFIX + "t")).toBeGreaterThan(0);

  await t.reopen().replayJournal(storage);
  expect(t.here(t.worker)).toEqual([mentioned, mentioned, mentioned]);
});

/** Zwei Entwürfe unter derselben Aufgabe; nur der erste ist anderswo erwähnt. Dazwischen und danach schreibt jemand am Titel. */
it.each([["sofort", false], ["erst beim nächsten Start", true]])("zwei Entwürfe zugleich, %s: Nur der nicht erwähnte geht, und der Titel der übergeordneten Aufgabe bleibt", async (_, closing) => {
  const t = await setup(), storage = memory(), other = t.draft();
  await t.client.settled();
  t.mention();
  if (closing) t.sleep();
  t.store.setText(t.parentRow, "Parent one");
  dropDraft(t.store, t.row);
  t.store.setText(t.parentRow, "Parent one two");
  dropDraft(t.store, other);
  t.store.setText(t.parentRow, "Parent one two three");
  if (closing) {
    t.client.journalUnsaved(storage, JOURNAL_PREFIX + "t");
    await t.reopen().replayJournal(storage);
  } else await t.client.settled();
  expect([...t.here(t.worker), t.worker.blocks.has(other), JSON.stringify(t.worker.blocks.get(t.parentRow)).includes(other)]).toEqual([true, true, true, false, false]);
  expect(plainText(t.worker.blocks.get(t.parentRow)?.text)).toBe("Parent one two three");
  expect([...t.worker.blocks.values()].filter((b) => plainText(b.text).startsWith("Recovered"))).toEqual([]);
});

it("kam beim Schließen doch alles noch an, ändert das Nachholen nichts mehr", async () => {
  const t = await setup(), storage = memory(), other = t.draft();
  await t.client.settled();
  t.mention();
  t.store.setText(t.parentRow, "Parent one");
  dropDraft(t.store, t.row);
  t.store.setText(t.parentRow, "Parent one two");
  dropDraft(t.store, other);
  t.client.journalUnsaved(storage, JOURNAL_PREFIX + "t");
  await t.client.settled();
  await t.reopen().replayJournal(storage);
  expect([...t.here(t.worker), t.worker.blocks.has(other), plainText(t.worker.blocks.get(t.parentRow)?.text)]).toEqual([true, true, true, false, "Parent one two"]);
  expect([...t.worker.blocks.values()].filter((b) => plainText(b.text).startsWith("Recovered"))).toEqual([]);
});

it("hat die übergeordnete Aufgabe seit dem Anlegen einen anderen Titel, verschwindet der Verweis trotzdem", async () => {
  const t = await setup();
  t.store.setText(t.parentRow, "Parent renamed");
  dropDraft(t.store, t.row);
  await t.client.settled();
  expect([...t.here(t.worker), plainText(t.worker.blocks.get(t.parentRow)?.text)]).toEqual([false, false, false, "Parent renamed"]);
});

it("hat inzwischen jemand der Aufgabe einen Namen gegeben, bleibt sie beim Nachholen samt Gegenseite und Absatz", async () => {
  const t = await setup(), storage = memory();
  t.sleep();
  dropDraft(t.store, t.row);
  t.client.journalUnsaved(storage, JOURNAL_PREFIX + "t");
  t.worker.setText(t.row, "Named elsewhere");
  await t.reopen().replayJournal(storage);
  expect([...t.here(t.worker), plainText(t.worker.blocks.get(t.row)?.text)]).toEqual([true, true, true, "Named elsewhere"]);
});

/** Fenster und Worker haben dieselbe Gerätekennung: In derselben Millisekunde tragen ihre Änderungen denselben Stempel. */
it.each([["an der Aufgabe", "row"], ["an der übergeordneten Aufgabe", "parentRow"]] as const)("eine fremde Änderung mit dem Stempel einer eigenen gilt nicht als eigene: %s", async (_, which) => {
  const t = await setup(), storage = memory();
  t.sleep();
  if (which === "parentRow") t.store.setText(t.parentRow, "Mine");
  dropDraft(t.store, t.row);
  const stamp = t.store.blocks.get(t.parentRow)!.stamp!;
  if (which === "parentRow") t.store.setText(t.parentRow, "Mine too");
  t.client.journalUnsaved(storage, JOURNAL_PREFIX + "t");
  const b = t.worker.blocks.get(t[which])!;
  t.worker.transact("t", (tx) => tx.put({ kind: "block", data: { ...b, icon: "star", ...(which === "row" ? { text: "Named elsewhere" } : {}), stamp } as unknown as Block }), { keepStamps: true, undoable: false });
  await t.reopen().replayJournal(storage);
  expect(t.worker.blocks.get(t[which])).toMatchObject({ icon: "star", text: which === "row" ? "Named elsewhere" : expect.anything() });
  if (which === "parentRow") expect(plainText(t.worker.blocks.get(t.parentRow)?.text)).toBe("Mine too");
  const left = which === "row";
  expect(t.here(t.worker)).toEqual([left, left, left]);
});

it.each([["sofort", false], ["beim Nachholen", true]])("schrieb inzwischen ein Agent in den leeren Absatz, bleibt die Aufgabe mit dem Text, %s", async (_, closing) => {
  const t = await setup(), storage = memory();
  if (closing) t.sleep();
  t.worker.setText(t.body, "From the agent");
  dropDraft(t.store, t.row);
  if (closing) {
    t.client.journalUnsaved(storage, JOURNAL_PREFIX + "t");
    await t.reopen().replayJournal(storage);
  } else await t.client.settled();
  expect([...t.here(t.worker), plainText(t.worker.blocks.get(t.body)?.text)]).toEqual([true, true, true, "From the agent"]);
  if (!closing) await vi.waitFor(() => expect([...t.here(t.store), plainText(t.store.blocks.get(t.body)?.text)]).toEqual([true, true, true, "From the agent"]));
});

it("reicht der Platz nur für das Geschriebene, bleibt die Aufgabe mit beiden Seiten der Relation, und der Titel kommt an", async () => {
  const t = await setup(), storage = memory(), tight: JournalStorage = { ...storage, get length() { return storage.length; }, setItem: (k, v) => { if (v.includes('"edits"')) throw new Error("quota"); storage.setItem(k, v); } };
  t.sleep();
  dropDraft(t.store, t.row);
  t.store.setText(t.parentRow, "Parent one");
  expect(t.client.journalUnsaved(tight, JOURNAL_PREFIX + "t")).toBeGreaterThan(0);
  await t.reopen().replayJournal(storage);
  expect([...t.here(t.worker), plainText(t.worker.blocks.get(t.parentRow)?.text)]).toEqual([true, true, true, "Parent one"]);
});

it("scheitert die Zurücknahme am vollen Speicher, bleibt im Worker alles ganz, und sie wird nachgeholt", async () => {
  const t = await setup();
  t.disk(true);
  dropDraft(t.store, t.row);
  await vi.waitFor(() => expect(t.worker.isReadOnly).toBe(true));
  expect(t.here(t.worker)).toEqual([true, true, true]);
  t.disk(false);
  expect(t.worker.retryWrites()).toBe(true);
  await t.client.settled();
  expect([t.here(t.worker), t.here(t.store)]).toEqual([[false, false, false], [false, false, false]]);
});

const text = (id: string, parent: string): Block => ({ id, type: "text", parent: "b:" + parent, sk: "a5", createdAt: 0, updatedAt: 0, text: "From the other window" });
it.each<[string, (row: string, t: Awaited<ReturnType<typeof setup>>) => Block]>([
  ["in den leeren Absatz", (row) => ({ ...text("BODY", row) })],
  ["in einen neuen Absatz", (row) => text("NEW", row)],
  ["den Titel", (row, t) => ({ ...t.worker.blocks.get(row)!, text: "From the other window" })],
])("schreibt ein anderes Fenster %s, während die Zurücknahme auf Speicher wartet, bleiben Aufgabe und Text", async (_, write) => {
  const t = await setup();
  t.disk(true);
  dropDraft(t.store, t.row);
  await vi.waitFor(() => expect(t.worker.isReadOnly).toBe(true));
  const typed = write(t.row, t);
  await t.second(typed);
  t.disk(false);
  t.worker.retryWrites();
  await t.client.settled();
  expect(t.here(t.worker)).toEqual([true, true, true]);
  expect(plainText(t.worker.blocks.get(typed.id)?.text)).toBe("From the other window");
  await vi.waitFor(() => expect([...t.here(t.store), plainText(t.store.blocks.get(typed.id)?.text)]).toEqual([true, true, true, "From the other window"]));
});

type Setup = Awaited<ReturnType<typeof setup>>;
const edited = (s: WorkspaceStore, id: string, change: (b: Block) => Partial<Block>) => s.transact("t", (tx) => { const b = s.blocks.get(id)!; tx.put({ kind: "block", data: { ...b, ...change(b) } }); });
const field = (s: WorkspaceStore, id: string) => edited(s, id, (b) => ({ values: { ...b.values, FIELD: { number: { _0: 7 } } } }));
const fieldOf = (s: WorkspaceStore, id: string) => s.blocks.get(id)?.values?.FIELD;
/** Die Unteraufgabe steht da, und beide Seiten nennen sich. */
const linked = (s: WorkspaceStore, t: Setup, title: string) => {
  const row = [...s.blocks.values()].find((b) => plainText(b.text) === title);
  return !!row && JSON.stringify(row.values).includes(t.parentRow) && JSON.stringify(s.blocks.get(t.parentRow)?.values).includes(row.id);
};

/**
 * Über die Gegenseite entscheidet der Worker. Was das Fenster gleich nach der Zurücknahme an der anderen Zeile ändert,
 * beruht noch auf seinem eigenen Stand und gilt trotzdem.
 */
it.each([
  ["der Entwurf ist erwähnt und bleibt", true, (t: Setup) => t.mention()],
  ["in den Entwurf ist geschrieben, er bleibt", true, (t: Setup) => t.worker.setText(t.body, "From the agent")],
  ["der Entwurf geht, und die andere Zeile hatte seither einen neuen Titel", false, (t: Setup) => t.store.setText(t.parentRow, "Parent renamed")],
  ["der Entwurf geht, und die andere Zeile hatte seither eine weitere Unteraufgabe", false, (t: Setup) => void t.subtask(t.store, "Earlier")],
].flatMap(([name, stays, before]) => (["sofort", "Fenster schließt vorher", "Speicher voll"] as const).map((when) => [name, when, stays, before] as [string, typeof when, boolean, (t: Setup) => void])))("gleich nach der Zurücknahme ein Feld, ein Titel und eine Unteraufgabe der anderen Zeile: %s, %s", async (_, when, stays, before) => {
  for (const write of [(t: Setup) => field(t.store, t.parentRow), (t: Setup) => void t.subtask(t.store, "Typed"), (t: Setup) => { field(t.store, t.parentRow); t.store.setText(t.parentRow, "Parent typed"); t.subtask(t.store, "Typed"); }]) {
    const t = await setup(), storage = memory();
    before(t);
    if (when !== "sofort") await t.client.settled();
    if (when === "Fenster schließt vorher") t.sleep();
    t.disk(when === "Speicher voll");
    dropDraft(t.store, t.row);
    write(t);
    const typed = [!!fieldOf(t.store, t.parentRow), linked(t.store, t, "Typed"), plainText(t.store.blocks.get(t.parentRow)?.text)];
    if (when === "Fenster schließt vorher") {
      t.client.journalUnsaved(storage, JOURNAL_PREFIX + "t");
      await t.reopen().replayJournal(storage);
    }
    if (when === "Speicher voll") {
      await vi.waitFor(() => expect(t.worker.isReadOnly).toBe(true));
      await new Promise((done) => setTimeout(done, 10));
      t.disk(false);
      t.worker.retryWrites();
    }
    if (when !== "Fenster schließt vorher") await t.client.settled();
    const state = (s: WorkspaceStore) => [!!fieldOf(s, t.parentRow), linked(s, t, "Typed"), plainText(s.blocks.get(t.parentRow)?.text)];
    expect(state(t.worker)).toEqual(typed);
    // Bei vollem Speicher bleibt auch ein leerer Entwurf stehen, solange danach noch etwas wartet, das ihn nennt.
    const left = when === "Speicher voll" ? t.worker.blocks.has(t.row) : stays;
    expect(t.here(t.worker)).toEqual([left, left, left]);
    if (when !== "Fenster schließt vorher") await vi.waitFor(() => expect([...state(t.store), ...t.here(t.store)]).toEqual([...typed, left, left, left]));
    expect([...t.worker.blocks.values()].filter((b) => plainText(b.text).startsWith("Recovered"))).toEqual([]);
  }
});

it("schließen beide Fenster bei vollem Speicher, geht der Text des zweiten beim nächsten Start nicht verloren", async () => {
  const t = await setup(), storage = memory();
  const typed = { kind: "block", data: { ...t.worker.blocks.get(t.body)!, text: "From the other window", stamp: t.worker.clock.now() } } as WireRecord;
  await new Promise((done) => setTimeout(done, 5));
  t.sleep();
  dropDraft(t.store, t.row);
  t.client.journalUnsaved(storage, JOURNAL_PREFIX + "a");
  storage.setItem(JOURNAL_PREFIX + "b", JSON.stringify({ v: 1, at: Date.now(), upserts: [typed], edits: [{ expected: [t.worker.record(`block:${t.body}`)], upserts: [`block:${t.body}`], deletions: [], seen: [] }] }));
  await t.reopen().replayJournal(storage);
  expect([...t.worker.blocks.values()].map((b) => plainText(b.text))).toContain("From the other window");
});
