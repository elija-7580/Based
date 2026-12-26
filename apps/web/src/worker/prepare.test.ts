// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der Suchindex entsteht nach dem Start im Hintergrund, in kurzen Stücken: Anfragen kommen dazwischen dran, Änderungen
// währenddessen gehen nicht verloren, und eine Suche vor dem Ende findet trotzdem alles. Mit „Fast start“ kommt der
// übrige Inhalt erst dann auf demselben Weg in den Speicher, wenn jemand suchen will.
import { heldLinks, keysBetween, type Block, type SearchIndex, type WireRecord } from "@based/core";
import { openWorkspace, SqlitePersistence } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, describe, expect, it } from "vitest";
import { StoreHost, type HostOptions } from "./host.js";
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
  const { lazy = false, ...rest } = opts;
  const events: Event[] = [];
  const db = openNodeDatabase(":memory:");
  new SqlitePersistence(db).write(records(), [], new Map(), true);
  const host = new StoreHost({ post: (e) => events.push(e), open: async ({ device }) => ({ ...openWorkspace(db, { device, lazy }), persistent: true }), migrateDelayMs: 1e9, prepareDelayMs: 0, ...rest });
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
  const index = () => (host as unknown as { index?: SearchIndex }).index;
  /** Der Index ist begonnen, aber noch nicht fertig. */
  const building = () => (host as unknown as { indexSteps?: unknown }).indexSteps !== undefined;
  const until = async (what: () => boolean) => { for (let i = 0; !what(); i++) { if (i > 3000) throw new Error("dauert zu lange"); await new Promise((f) => setTimeout(f, 2)); } };
  return { host, call, index, building, until, store: host.ws!.store };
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
    const { host, call, index, building, until, store } = await setup();
    await until(() => index() !== undefined && !building());
    const dirty = () => (host as unknown as { indexDirty: Set<string> }).indexDirty.size;
    const more = Array.from({ length: 9000 }, (_, i) => ({ kind: "block", data: { id: `N${i}`, type: "text", parent: "b:P1", sk: `z${i}`, text: `import nummer${i}y`, createdAt: 0, updatedAt: 0, stamp: { millis: 9, counter: 0, node: "x" } } }) as WireRecord);
    store.applyRemote(more);
    expect(dirty()).toBe(9000);
    await until(() => dirty() === 0 && !building());
    expect(await find(call, "nummer8999y")).toEqual(["P1"]);
  });

  it("Fast start: von selbst bleibt es beim Gerüst; geht Quick Find auf, kommen Inhalt und Index in Stücken nach", async () => {
    const { call, index, until, store } = await setup({ lazy: true });
    await new Promise((f) => setTimeout(f, 250));
    expect([store.isPartial, store.blocks.loadedSize, index()]).toEqual([true, PAGES, undefined]);
    let answered = false;
    void call({ type: "warmSearch" }).then(() => { answered = true; });
    // Dazwischen kommen Änderungen und Anfragen dran
    await until(() => store.blocks.loadedSize > PAGES);
    expect([answered, store.isPartial]).toEqual([false, true]);
    store.transact("t", (tx) => tx.update("P2-1", (b) => { b.text = "zeppelin"; }));
    expect(await call({ type: "pageInfo", ids: ["P1"] })).toBeTruthy();
    await until(() => answered);
    expect(store.isPartial).toBe(false);
    expect(store.blocks.size).toBe(PAGES * (PER + 1));
    expect(await find(call, "zeppelin")).toEqual(["P2"]);
    expect(await find(call, "topic399x")).toEqual(["P399"]);
    expect(await call({ type: "command", command: { op: "storeInfo" } })).toMatchObject({ partial: false, fullLoads: [] });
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
