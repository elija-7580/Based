// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine leere neue Aufgabe verschwindet beim Verlassen. Das Fenster kennt nur die offene Seite: Ob anderswo etwas auf die
// Aufgabe zeigt, weiß erst der Worker.
import { addRow, createTaskTracker, keyBetween, type Block, type WorkspaceStore } from "@based/core";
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
  const db = openNodeDatabase(":memory:");
  let asleep = false;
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
  const row = addRow(store, databaseID, { values: { [properties.parent]: { relation: { _0: [parentRow] } } } })!;
  noteDraft(store, store.databases.get(databaseID)!, row);
  store.transact("t", (tx) => tx.put({ kind: "block", data: { id: body, type: "text", parent: "b:" + row, sk: keyBetween(undefined, undefined), createdAt: now, updatedAt: now } as Block }), { undoable: false });
  await client.settled();
  return {
    client, worker, store, row, body, 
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

it.each([["erwähnt: bleibt", true], ["nicht erwähnt: weg", false]])("beim Schließen noch unterwegs, %s", async (_, mentioned) => {
  const t = await setup(), saved = new Map<string, string>();
  const storage: JournalStorage = { get length() { return saved.size; }, key: (i) => [...saved.keys()][i] ?? null, getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => void saved.set(k, v), removeItem: (k) => void saved.delete(k) };
  if (mentioned) t.mention();
  t.sleep();
  dropDraft(t.store, t.row);
  expect(t.client.journalUnsaved(storage, JOURNAL_PREFIX + "t")).toBeGreaterThan(0);

  await t.reopen().replayJournal(storage);
  expect([t.worker.blocks.has(t.row), t.worker.blocks.has(t.body)]).toEqual([mentioned, mentioned]);
});
