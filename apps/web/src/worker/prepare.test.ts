// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der Suchindex entsteht nach dem Start im Hintergrund, in kurzen Stücken: Anfragen kommen dazwischen dran, Änderungen
// währenddessen gehen nicht verloren, und eine Suche vor dem Ende findet trotzdem alles. Mit „Fast start“ kommt der
// Volltextindex erst bei Bedarf hinzu, der Store bleibt beim Gerüst.
import { heldLinks, keysBetween, type Block, type SearchIndex, type WireRecord } from "@based/core";
import { openWorkspace, SqlitePersistence } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, describe, expect, it } from "vitest";
import { StoreClient } from "./client.js";
import { StoreHost, type HostOptions } from "./host.js";
import { Relay } from "./leader.js";
import type { Event, RequestMessage, SearchResult } from "./protocol.js";

const hosts: StoreHost[] = [];
afterEach(() => { for (const h of hosts.splice(0)) h.stop(); });

const PAGES = 400, PER = 20;
function records(): WireRecord[] {
  const out: WireRecord[] = [];
  const put = (data: Partial<Block>) => out.push({ kind: "block", data: { createdAt: 0, updatedAt: 0, stamp: { millis: 5, counter: 0, node: "seed" }, ...data } as Block });
  const pages = keysBetween(PAGES, undefined, undefined), keys = keysBetween(PER, undefined, undefined);
  for (let p = 0; p < PAGES; p++) {
    put({ id: `P${p}`, type: "page", parent: "w", sk: pages[p]!, text: `Page ${p}` });
    for (let i = 0; i < PER; i++) put({ id: `P${p}-${i}`, type: "text", parent: `b:P${p}`, sk: keys[i]!, text: `Absatz ${i} über topic${p}x mit etwas Text` });
  }
  return out;
}

async function setup(opts: Partial<HostOptions> & { lazy?: boolean } = {}) {
  const { lazy = false, post, ...rest } = opts;
  const events: Event[] = [];
  const db = openNodeDatabase(":memory:");
  new SqlitePersistence(db).write(records(), [], new Map(), true);
  const host = new StoreHost({ post: (e) => { events.push(e); post?.(e); }, open: async ({ device }) => ({ ...openWorkspace(db, { device, lazy }), persistent: true }), migrateDelayMs: 1e9, prepareDelayMs: 0, ...rest });
  hosts.push(host);
  let seq = 0;
  const call = async <T>(m: object): Promise<T> => {
    const id = ++seq;
    void host.handle({ ...m, id } as RequestMessage);
    for (;;) {
      const r = events.find((e) => e.type === "reply" && e.id === id) as { ok: boolean; result?: T; error?: string } | undefined;
      if (r) { if (!r.ok) throw new Error(r.error); return r.result as T; }
      await new Promise((f) => setTimeout(f, 1));
    }
  };
  await call({ type: "init" });
  const state = () => (host as unknown as { indexes?: { contentState?: { index: SearchIndex; steps?: unknown; dirty: Set<string> } } }).indexes?.contentState;
  const index = () => state()?.index;
  /** Der Index ist begonnen, aber noch nicht fertig. */
  const building = () => state()?.steps !== undefined;
  const until = async (what: () => boolean) => { for (let i = 0; !what(); i++) { if (i > 3000) throw new Error("dauert zu lange"); await new Promise((f) => setTimeout(f, 2)); } };
  return { host, call, index, building, until, state, store: host.ws!.store };
}
const find = async (call: <T>(m: object) => Promise<T>, query: string) => (await call<SearchResult>({ type: "search", query })).hits.map((h) => h.pageID);

// Der erste Test lädt die Bereiche des Workers mit: unter Last mehr als die üblichen 5 s.
describe("Vorbereitung im Hintergrund", { timeout: 20_000 }, () => {
  it("der Index entsteht ohne Suche; danach nur noch Änderungen", async () => {
    const { host, call, index, building, until } = await setup();
    await until(() => index() !== undefined && !building());
    const built = index();
    expect(await find(call, "topic17x")).toEqual(["P17"]);
    expect(host.searchIndex()).toBe(built);
  });

  it("Anfragen und Änderungen kommen während des Aufbaus dran; die Änderungen stehen danach im Index", async () => {
    const { call, building, until, store } = await setup();
    await until(() => building());
    // mitten im Aufbau: Text ändern, Seite in den Papierkorb, neue Seite, Block löschen
    store.transact("t", (tx) => tx.update("P3-4", (b) => { b.text = "zeppelin"; }));
    store.transact("t", (tx) => { for (let i = 0; i < PER; i++) tx.remove(`block:P9-${i}`); });
    const created = call<string>({ type: "command", command: { op: "createPage", title: "Kohlrabi" } });
    await call({ type: "command", command: { op: "trash", ids: ["P5"] } });
    expect(building(), "der Aufbau läuft neben den Anfragen weiter").toBe(true);
    const fresh = await created;
    await until(() => !building());
    expect(await find(call, "zeppelin")).toEqual(["P3"]);
    expect(await find(call, "topic5x")).toEqual([]);
    expect(await find(call, "topic9x")).toEqual([]);
    expect(await find(call, "kohlrabi")).toEqual([fresh]);
  });

  it("eine Suche vor dem Ende macht den Rest fertig und findet alles", async () => {
    const { call, building, until } = await setup();
    await until(() => building());
    expect(await find(call, `topic${PAGES - 1}x`)).toEqual([`P${PAGES - 1}`]);
    expect(building()).toBe(false);
  });

  it("Quick Find geht auf (warmSearch): Antwort, sobald der Index steht – auch ohne die Wartezeit nach dem Start", async () => {
    const { call, index, building } = await setup({ prepareDelayMs: false });
    expect(index()).toBeUndefined();
    expect(await call({ type: "warmSearch" })).toBe(true);
    expect(building()).toBe(false);
  });

  it("nach einer großen Änderung (Import, Abgleich) ist der Index ohne Suche wieder auf dem Stand", async () => {
    const { call, index, building, until, store, state } = await setup();
    await until(() => index() !== undefined && !building());
    const dirty = () => state()?.dirty.size ?? 0;
    const more = Array.from({ length: 9000 }, (_, i) => ({ kind: "block", data: { id: `N${i}`, type: "text", parent: "b:P1", sk: `z${i}`, text: `import nummer${i}y`, createdAt: 0, updatedAt: 0, stamp: { millis: 9, counter: 0, node: "x" } } }) as WireRecord);
    store.applyRemote(more);
    expect(dirty()).toBe(9000);
    await until(() => dirty() === 0 && !building());
    expect(await find(call, "nummer8999y")).toEqual(["P1"]);
  });

  it("Fast start: Titel stehen vor dem Volltext bereit, der Inhalt bleibt in der Datei", async () => {
    const { call, index, until, store } = await setup({ lazy: true });
    await until(() => heldLinks.entries.has(store) && heldLinks.entries.get(store)!.pass === undefined);
    expect([store.isPartial, store.blocks.loadedSize, index()]).toEqual([true, PAGES, undefined]);
    let answered = false;
    const warm = call({ type: "warmSearch" }).then(() => { answered = true; });
    expect(await call({ type: "search", query: "Page 399", early: true })).toMatchObject({
      contentPending: true, hits: [{ pageID: "P399" }],
    });
    expect([answered, store.isPartial]).toEqual([false, true]);
    store.transact("t", (tx) => tx.update("P2-1", (b) => { b.text = "zeppelin"; }));
    expect(await call({ type: "pageInfo", ids: ["P1"] })).toBeTruthy();
    await warm;
    expect(store.isPartial).toBe(true);
    expect(store.blocks.size).toBe(PAGES * (PER + 1));
    expect(await find(call, "zeppelin")).toEqual(["P2"]);
    expect(await find(call, "topic399x")).toEqual(["P399"]);
    // Eine Änderung nebenbei (Abgleich, Agent) macht aus der nächsten Antwort keine zwei
    store.transact("t", (tx) => tx.update("P3-1", (b) => { b.text = "dirigible"; }));
    const again = await call<{ hits: { pageID: string }[] }>({ type: "search", query: "dirigible", early: true });
    expect(again.hits.map((h) => h.pageID)).toEqual(["P3"]);
    expect(again).not.toHaveProperty("contentPending");
    const info = await call<{ loadedBlocks: number; totalBlocks: number }>({ type: "command", command: { op: "storeInfo" } });
    expect(info).toMatchObject({ partial: true, fullLoads: [] });
    expect(info.loadedBlocks).toBeLessThan(info.totalBlocks / 5);
  });

  it("Fast start: bei kurzer Frist bleibt die erste Suche im Aufbau und der Volltext verfällt danach", async () => {
    const { call, store } = await setup({ lazy: true, prepareDelayMs: false, indexIdleMs: 1 });
    const scan = store.scanSteps.bind(store);
    let restart = false;
    store.scanSteps = function* (terms, each, opts) {
      if (terms.length === 0) {
        if (restart) throw new Error("Volltext wurde während der Suche verworfen");
        restart = true;
      }
      yield* scan(terms, each, opts);
    };
    expect(await find(call, "topic399x")).toEqual(["P399"]);
    await new Promise((f) => setTimeout(f, 30));
    expect(await call({ type: "findPages", query: "Page 399" })).toMatchObject([{ id: "P399" }]);
    store.scanSteps = scan;
    expect(await call({ type: "search", query: "Page 399", early: true })).toMatchObject({
      contentPending: true, hits: [{ pageID: "P399" }],
    });
    expect(await find(call, "topic399x")).toEqual(["P399"]);
    expect(await call({ type: "command", command: { op: "storeInfo" } })).toMatchObject({ partial: true, fullLoads: [] });
  });

  it("Fast start: leere Suche und Abbruch bleiben sofort möglich", async () => {
    const deferred: (() => void)[] = [];
    const { call, host, until } = await setup({ lazy: true, prepareDelayMs: false, defer: (fn) => deferred.push(fn) });
    await host.loadFeatures();
    const old = call({ type: "search", query: "Page 1", early: true, tab: "a" });
    const rejected = expect(old).rejects.toThrow("cancelled");
    const blank = call({ type: "search", query: "  ", early: true, tab: "a" });
    await until(() => deferred.length >= 1);
    for (const fn of deferred.splice(0)) fn();
    await rejected;
    const result = await blank;
    expect(result).toMatchObject({ hits: [] });
    expect(result).not.toHaveProperty("contentPending");
  });

  it("Fast start: unverlinkte Erwähnungen warten auf Ruhe, teilen die Suche und lassen andere Anfragen vor", async () => {
    const lazy = await setup({ lazy: true, prepareDelayMs: false });
    const full = await setup({ prepareDelayMs: false });
    const seed = ({ store }: typeof lazy) => store.transact("t", (tx) => tx.update("P1-1", (b) => {
      b.text = "Page 7, Page 8, Page 9, Page 10, Page 11";
    }));
    seed(lazy);
    seed(full);
    const scan = lazy.store.scanSteps.bind(lazy.store);
    let scanning = false, release = false;
    lazy.store.scanSteps = function* (terms, each, opts) {
      if (terms[0] !== "Page 8") return yield* scan(terms, each, opts);
      scanning = true;
      while (!release) yield;
      yield* scan(terms, each, opts);
      lazy.store.transact("t", tx => tx.put({
        kind: "block", data: { id: "after-scan", type: "text", parent: "b:P1", sk: "zz", text: "Another note about Page 8", createdAt: 0, updatedAt: 0 },
      }));
    };
    await lazy.host.loadFeatures();
    const ask = (p: number) => lazy.call({ type: "unlinkedMentions", pageID: `P${p}` });
    const cancelled = expect(ask(7)).rejects.toThrow("cancelled");
    const eight = ask(8), nine = ask(9), ten = ask(10), again = ask(8), eleven = ask(11);
    let reported = false, renamed: Promise<unknown> | undefined;
    void eight.then(() => { reported = true; });
    expect(scanning).toBe(false);
    try {
      await lazy.until(() => scanning);
      expect(await lazy.call({ type: "pageInfo", ids: ["P1"] })).toBeTruthy();
      expect(reported).toBe(false);
      // Umbenannt, während der Durchlauf noch den alten Titel sucht: Die neue Anfrage braucht einen eigenen.
      lazy.store.transact("t", (tx) => tx.update("P8", (b) => { b.text = "Page 9"; }));
      renamed = ask(8);
    } finally { release = true; }
    await cancelled;
    const results = await Promise.all([eight, nine, ten, again, eleven]);
    for (const [i, p] of [8, 9, 10, 8, 11].entries()) {
      expect(results[i]).toEqual(await full.call({ type: "unlinkedMentions", pageID: `P${p}` }));
      expect(results[i]).toMatchObject([{ blockID: "P1-1", pageTitle: "Page 1" }]);
    }
    full.store.transact("t", (tx) => tx.update("P8", (b) => { b.text = "Page 9"; }));
    const fresh = await renamed;
    expect(fresh).toEqual(await full.call({ type: "unlinkedMentions", pageID: "P8" }));
    expect(fresh).not.toEqual(results[0]);
    expect(await lazy.call({ type: "command", command: { op: "storeInfo" } })).toMatchObject({ partial: true, fullLoads: [] });
  });

  it("Fast start: ein Folgefenster erhält über den Relay frühe und vollständige Treffer", async () => {
    type Receive = (event: { data: Event }) => void;
    const workerListeners = new Set<Receive>(), followerListeners = new Set<Receive>();
    const { host } = await setup({
      lazy: true, prepareDelayMs: false,
      post: e => { for (const receive of workerListeners) receive({ data: structuredClone(e) }); },
    });
    const relay = new Relay({
      postMessage: m => { void host.handle(structuredClone(m)); },
      addEventListener: (_, f) => { workerListeners.add(f); },
      removeEventListener: (_, f) => { workerListeners.delete(f); },
    }, (tab, e) => { if (tab === "follower") for (const receive of followerListeners) receive({ data: structuredClone(e) }); });
    const follower = new StoreClient({
      postMessage: m => { void relay.handle("follower", structuredClone(m)); },
      addEventListener: (_, f) => { followerListeners.add(f); },
      removeEventListener: (_, f) => { followerListeners.delete(f); },
    });
    try {
      expect(await follower.search("Page 2", 1, { early: true })).toMatchObject({ contentPending: true, hits: [{ pageID: "P2" }] });
      const result = await follower.search("topic399x");
      expect(result).toMatchObject({ hits: [{ pageID: "P399", blockID: "P399-0" }] });
      expect(result).not.toHaveProperty("contentPending");
    } finally { follower.dispose(); relay.dispose(); }
  });

  it("liefert Volltext, wenn ein Export den Store während der Titelvorbereitung vollständig lädt", async () => {
    const { call, store } = await setup({ lazy: true, prepareDelayMs: false });
    const skeleton = store.skeletonBlocks.bind(store);
    store.skeletonBlocks = function* () {
      store.ensureComplete("test export");
      yield* skeleton();
    };
    const result = await call<SearchResult>({ type: "search", query: "topic399x", early: true });
    expect(result.hits).toMatchObject([{ pageID: "P399", blockID: "P399-0" }]);
    expect(result).not.toHaveProperty("contentPending");
  });

  it("Fast start: ein Lesefehler erreicht alle Wartenden, danach lässt sich erneut suchen", async () => {
    const { call, host, store } = await setup({ lazy: true, prepareDelayMs: false });
    await host.loadFeatures();
    const scan = store.scanSteps;
    store.scanSteps = () => { throw new Error("Cannot read the file"); };
    await expect(call({ type: "warmSearch" })).rejects.toThrow("Cannot read the file");
    await expect(find(call, "topic399x")).rejects.toThrow("Cannot read the file");
    store.scanSteps = scan;
    expect(await find(call, "topic399x")).toEqual(["P399"]);
  });

  it("Fast start: beim Schließen erhalten Titel- und Volltextanfragen eine Antwort", async () => {
    const deferred: (() => void)[] = [];
    const { call, host } = await setup({ lazy: true, prepareDelayMs: false, defer: (fn) => deferred.push(fn) });
    await host.loadFeatures();
    const content = expect(call({ type: "warmSearch" })).rejects.toThrow("closed this workspace");
    const titles = call({ type: "findPages", query: "Page 399" }).catch((e: unknown) => e);
    const search = expect(call({ type: "search", query: "Page 399", early: true })).rejects.toThrow("closed this workspace");
    host.stop();
    await Promise.all([content, titles, search]);
  });
});

describe("Lange Arbeit neben den Anfragen der Oberfläche", { timeout: 20_000 }, () => {
  /** Reihenfolge der Antworten: `slow` zuerst gestellt, dann eine kurze Anfrage nach der anderen, bis `slow` fertig ist. */
  async function between(lazy: boolean, slow: object) {
    const { host, call } = await setup({ lazy, prepareDelayMs: false });
    await host.loadFeatures();
    let done = false, answered = 0;
    const result = call(slow).finally(() => { done = true; });
    while (!done) {
      await new Promise((f) => setImmediate(f)); // jede Nachricht kommt im Worker als eigene Aufgabe an
      expect(await call({ type: "pageInfo", ids: ["P1"] })).toBeTruthy();
      if (!done) answered += 1;
    }
    return { answered, result: await result };
  }

  for (const lazy of [false, true]) {
    it(`Sicherung und Archiv (${lazy ? "Fast start" : "voll geladen"})`, async () => {
      const { answered, result } = await between(lazy, { type: "exportWorkspace", format: "archive" });
      expect(result).toMatchObject({ mime: "application/zip", summary: `Archived ${PAGES * (PER + 1) + 1} records.` });
      expect(answered).toBeGreaterThan(1);
    });
  }

  it("die erste Suche hält nichts auf, auch wenn der Index noch fehlt, und findet alles", async () => {
    for (const lazy of [false, true]) {
      const { answered, result } = await between(lazy, { type: "search", query: "topic399x" });
      expect((result as SearchResult).hits.map((h) => h.pageID)).toEqual(["P399"]);
      expect(answered).toBeGreaterThan(1);
    }
    const { result } = await between(false, { type: "findPages", query: "Page 399" });
    expect((result as { id: string }[]).map((p) => p.id)).toEqual(["P399"]);
  });

  it("Graph und Backlinks mit Fast start: kein Durchlauf am Stück, und der Inhalt bleibt in der Datei", async () => {
    const { host, call, store } = await setup({ lazy: true, prepareDelayMs: false });
    await host.loadFeatures();
    const order: string[] = [];
    await Promise.all([
      call<{ totalNodes: number }>({ type: "graph" }).then((g) => { order.push("graph"); expect(g.totalNodes).toBe(PAGES); }),
      call({ type: "backlinks", pageID: "P1" }).then((b) => { order.push("backlinks"); expect(b).toEqual([]); }),
      call({ type: "pageInfo", ids: ["P1"] }).then(() => order.push("pageInfo")),
    ]);
    expect(order).toHaveLength(3);
    expect(store.isPartial).toBe(true);
  });

  it("Fast start: Verweise sind nach dem Start schon gesucht, ohne den Inhalt zu laden", async () => {
    const { until, store } = await setup({ lazy: true });
    await until(() => heldLinks.entries.has(store) && heldLinks.entries.get(store)!.pass === undefined);
    expect([store.isPartial, store.blocks.loadedSize]).toEqual([true, PAGES]);
  });

  it("Umbenennen einer Aufnahme behält seinen Platz vor einem Undo, auch wenn der Durchlauf noch läuft", async () => {
    const { host, call, store } = await setup({ lazy: true, prepareDelayMs: false });
    await host.loadFeatures();
    store.transact("t", (tx) => tx.put({ kind: "block", data: { id: "M1", type: "meeting", parent: "b:P1", sk: "zz", text: "Alt", props: { meeting: {} }, createdAt: 0, updatedAt: 0 } } as never));
    await Promise.all([
      call({ type: "calls", q: { op: "rename", id: "M1", title: "Neu" } }),
      call({ type: "history", action: { op: "list", pageID: "P1" } }).catch(() => undefined),
      call({ type: "command", command: { op: "undo" } }),
    ]);
    expect(store.blocks.get("M1")?.text).toBe("Alt");
  });

  it("Verweise gehen auch, wenn sich die übrigen Teile des Workers nicht laden lassen", async () => {
    const { host, call } = await setup({ prepareDelayMs: false });
    Object.assign(host, { features: undefined, loadFeatures: () => Promise.reject(new Error("offline")) });
    expect(await call({ type: "backlinks", pageID: "P1" })).toEqual([]);
  });

  it("endet der Worker mittendrin, kommt ein Fehler statt einer halben Sicherung", async () => {
    const { host, call } = await setup({ prepareDelayMs: false });
    await host.loadFeatures();
    const result = call({ type: "exportWorkspace", format: "archive" });
    host.stop();
    await expect(result).rejects.toThrow("closed this workspace");
  });
});
