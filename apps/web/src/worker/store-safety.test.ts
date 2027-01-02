// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der Store-Worker sagt nur „gespeichert“ oder „gelöscht“, wenn es stimmt (Astra E18).
import { createPage, plainText, type WorkspaceStore } from "@based/core";
import { openWorkspace, PUSHED_KEY, SERVER_KEY, type SqlitePersistence } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, expect, it, vi } from "vitest";
import { StoreClient } from "./client.js";
import { StoreHost } from "./host.js";
import "./features.js"; // schon übersetzt, bevor die Uhr eines Tests läuft (der Host lädt ihn sonst erst im Test)
import type { HistoryList } from "./protocol.js";
import type { Endpoint, Event, RequestMessage } from "./protocol.js";

const hosts: StoreHost[] = [];
afterEach(() => hosts.splice(0).forEach((h) => h.stop()));

async function setup() {
  const toHost = new Set<(e: { data: RequestMessage }) => void>(), toClient = new Set<(e: { data: Event }) => void>(), notices: string[] = [];
  const db = openNodeDatabase(":memory:");
  const host = new StoreHost({
    post: (e) => { if (e.type === "notice") notices.push(e.message); const c = structuredClone(e); setTimeout(() => toClient.forEach((f) => f({ data: c }))); },
    open: async ({ device }) => ({ ...openWorkspace(db, { device }), persistent: true }),
    defer: (fn) => setTimeout(fn, 0),
  });
  hosts.push(host);
  let queue = Promise.resolve();
  toHost.add((e) => { queue = queue.then(() => host.handle(e.data)); });
  const end: Endpoint<Event, RequestMessage> = {
    postMessage: (m) => setTimeout(() => toHost.forEach((f) => f({ data: structuredClone(m) }))),
    addEventListener: (_t, f) => toClient.add(f),
    removeEventListener: (_t, f) => toClient.delete(f),
  };
  const client = new StoreClient(end);
  const { homePageID } = await client.init({});
  const real = db.run.bind(db);
  let full = false;
  db.run = (sql, params) => { if (full) throw new Error("database or disk is full"); real(sql, params); };
  return { client, host, notices, home: homePageID!, store: (host as unknown as { store: WorkspaceStore }).store, disk: (isFull: boolean) => { full = isFull; } };
}
const versions = async (c: StoreClient, pageID: string) => (await c.request<HistoryList>({ type: "history", action: { op: "list", pageID } } as never)).versions.length;

it("E18-006: scheitert das endgültige Löschen, bleiben Seite und Verlauf; gelingt es, gehen beide", async () => {
  const t = await setup();
  const id = createPage(t.store, { title: "Contract" });
  await t.client.openPage(id);
  await vi.waitFor(async () => expect(await versions(t.client, id)).toBeGreaterThan(0));
  await t.client.command({ op: "trash", ids: [id] });
  t.disk(true);
  await t.client.command({ op: "deleteForever", ids: [id] }).catch(() => undefined);
  t.disk(false);
  expect(t.store.blocks.has(id)).toBe(true);
  expect(await versions(t.client, id)).toBeGreaterThan(0);
  await vi.waitFor(() => expect(t.store.isReadOnly).toBe(false), 6000);
  await t.client.command({ op: "deleteForever", ids: [id] });
  expect(t.store.blocks.has(id)).toBe(false);
  expect(await versions(t.client, id)).toBe(0);
}, 10_000);

it("E18-014: Umbenennen bei vollem Speicher meldet nicht „fertig“", async () => {
  const t = await setup();
  t.disk(true);
  expect(t.host.command({ op: "rename", id: t.home, title: "New" })).toBe(false);
  t.disk(false);
});

it("E18-004: „Saving works again“ nur, wenn alles Wartende gespeichert ist", async () => {
  const t = await setup();
  const page = await t.client.openPage(t.home);
  const [first, second] = page.store.children("b:" + t.home) as [string, string];
  t.disk(true);
  page.store.setText(first, "one");
  await vi.waitFor(() => expect(t.notices.some((n) => n.includes("disk is full"))).toBe(true));
  const edit = (t.host as unknown as { edit(m: unknown): boolean }).edit.bind(t.host);
  let refuse = true;
  (t.host as unknown as { edit(m: unknown): boolean }).edit = (m) => { if (!t.store.isReadOnly && refuse) { refuse = false; throw new Error("changed in another window"); } return edit(m); };
  page.store.setText(second, "two");
  t.disk(false);
  await vi.waitFor(() => expect(refuse).toBe(false), 6000);
  await new Promise((r) => setTimeout(r, 20));
  expect(t.notices.some((n) => n.startsWith("Saving works again"))).toBe(false);
}, 10_000);

it("E18-007: ein anderes Fenster hat die letzte Antwort ersetzt, bei gleicher Länge: die ältere Fassung überschreibt sie nicht", async () => {
  const { ChatHost } = await import("./chat.js").then((m) => m as unknown as { ChatHost: new (s: WorkspaceStore) => { handle(a: object): unknown } });
  const t = await setup();
  const chat = new ChatHost(t.store);
  const made = await chat.handle({ op: "create" }) as { id: string };
  const said = (text: string) => [{ type: "user", text: "Hi", at: 1 }, { type: "text", text, at: 2 }];
  await chat.handle({ op: "save", id: made.id, base: 0, events: said("first") });
  const mine = await chat.handle({ op: "load", id: made.id }) as { events: unknown[]; revision: string };
  await chat.handle({ op: "save", id: made.id, base: 0, events: said("better") });
  await expect((async () => chat.handle({ op: "save", id: made.id, base: 0, events: said("late"), expectedEvents: mine.events.length, revision: mine.revision }))()).rejects.toThrow("changed elsewhere");
  expect(JSON.stringify((await chat.handle({ op: "load", id: made.id }) as { events: unknown[] }).events)).toContain("better");
});

it("volle Platte: Was der Server über Echtzeit-Text bestätigt, gilt danach als gemeinsamer Stand und nicht als eigene Änderung", async () => {
  const t = await setup(), { persistence } = (t.host as unknown as { ws: { persistence: SqlitePersistence } }).ws;
  const page = await t.client.openPage(t.home), block = page.store.children("b:" + t.home)[0]!;
  page.store.setText(block, "milk");
  await t.client.settled();
  // Bis hierher hat der Server alles
  persistence.setMetas({ [SERVER_KEY]: "https://based.test", [PUSHED_KEY]: String(persistence.maxSeq()) });
  const shared = () => { const first = persistence.bases(block)[0]?.record; return first?.kind === "block" ? plainText(first.data.text) : undefined; };

  // Die erste Änderung wartet schon auf Platz, da bestätigt der Server sie
  t.disk(true);
  page.store.setText(block, "milk tea");
  const noted = t.client.liveTextSent([[block, "milk tea"]], true);
  await vi.waitFor(() => expect(t.store.isReadOnly).toBe(true));
  t.disk(false);
  await noted;
  await vi.waitFor(() => expect(t.client.unsavedWrites).toBe(0), 6000);
  expect([plainText(t.store.blocks.get(block)?.text), shared()]).toEqual(["milk tea", "milk tea"]);

  // Voll wird sie genau bei der Bestätigung: Der Store hat davon noch nichts gemerkt
  page.store.setText(block, "milk tea bread");
  await t.client.settled();
  t.disk(true);
  await t.client.liveTextSent([[block, "milk tea bread"]], true);
  t.disk(false);
  expect(shared()).toBe("milk tea bread");
  persistence.setMeta("later", "1");
  expect(shared()).toBe("milk tea bread");
});

it("volle Platte: Solange Getipptes auf Platz wartet, geht kein Echtzeit-Text auf (der Stand des Servers ersetzte es)", async () => {
  const t = await setup();
  const page = await t.client.openPage(t.home), block = page.store.children("b:" + t.home)[0]!;
  // Verbunden und sonst nichts offen
  Object.assign(t.host, { sync: { stop: () => undefined, syncNow: async () => undefined, goneItems: () => undefined, textArriving: () => false }, syncState: "synced" });
  const { persistence } = (t.host as unknown as { ws: { persistence: SqlitePersistence } }).ws;
  persistence.setMeta(PUSHED_KEY, String(persistence.maxSeq()));
  expect(await t.client.pendingLocal(t.home)).toBe(false);

  t.disk(true);
  page.store.setText(block, "not saved yet");
  await vi.waitFor(() => expect(t.store.isReadOnly).toBe(true));
  expect(await t.client.pendingLocal(t.home)).toBe(true);
  t.disk(false);
  await vi.waitFor(() => expect(t.client.unsavedWrites).toBe(0), 6000);
  expect(plainText(t.store.blocks.get(block)?.text)).toBe("not saved yet");
});
