// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Genau zwischen dem letzten Nachsehen eines Geräts und seinem Push ändert jemand anderes dieselbe Zeile. Der neuere
// Stempel überschriebe sie; `seen` im Push (docs/sync-protocol.md) verhindert das.
import { createPage, plainText, type Block, type RecordKeyString, type WireRecord } from "@based/core";
import { openWorkspace, SyncClient } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, expect, it } from "vitest";
import { get, post, startApp, TOKEN } from "./helpers.js";

let cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanup.reverse()) await c();
  cleanup = [];
});
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function setup() {
  const app = await startApp();
  cleanup.push(() => app.close());
  const store = app.sync.store, page = createPage(store, { title: "Liste" }), now = store.now();
  store.transact("t", (tx) => tx.put({ kind: "block", data: { id: "x", type: "text", parent: "b:" + page, sk: "a0", text: "milk", createdAt: now, updatedAt: now } as Block }));
  const pushes: { seen?: unknown; reply: { unseen?: unknown; newer: unknown[] } }[] = [];
  /** Läuft, sobald ein Push unterwegs ist, also nach dem letzten Nachsehen. */
  let before: ((n: number) => void) | undefined;
  const fetcher: typeof fetch = async (input, init) => {
    if (!String(input).includes("/sync/v2/push")) return fetch(input, init);
    before?.(pushes.length);
    const body = typeof init?.body === "string" ? JSON.parse(init.body) as { seen?: unknown } : {};
    const r = await fetch(input, init);
    pushes.push({ seen: body.seen, reply: await r.clone().json() as never });
    return r;
  };
  const ws = openWorkspace(openNodeDatabase(":memory:"), { node: "AAAA0001" });
  const sync = new SyncClient(ws.store, ws.persistence, { baseURL: app.url, token: TOKEN, fetch: fetcher });
  await sync.syncOnce();
  await wait(5);
  pushes.length = 0;
  return { app, store, page, ws, sync, pushes, race: (fn: typeof before) => { before = fn; }, at: () => plainText(store.blocks.get("x")?.text), here: () => plainText(ws.store.blocks.get("x")?.text) };
}

it("kommt etwas zwischen Nachsehen und Push, bleiben beide Änderungen", async () => {
  const t = await setup();
  t.race((n) => { if (n === 0) t.store.setText("x", "eggs milk"); });
  t.ws.store.setText("x", "milk tea");
  await wait(5);
  t.ws.store.setText("x", "milk tea!"); // neuerer Stempel als der des Servers ist nicht nötig, nur ein anderer
  await t.sync.syncOnce();
  await t.sync.syncOnce();
  expect(t.at()).toBe("eggs milk tea!");
  expect(t.here()).toBe("eggs milk tea!");
});

it("der Server gibt den Block zurück, statt ihn zu überschreiben, und das Gerät schickt ihn zusammengeführt", async () => {
  const t = await setup();
  t.ws.store.setText("x", "milk tea");
  const mine = t.ws.store.blocks.get("x")!;
  // Der Server ändert mit einem Stempel, der älter ist als der des Geräts
  t.race((n) => {
    if (n > 0) return;
    const b = t.store.blocks.get("x")!;
    t.store.applyRemote([{ kind: "block", data: { ...b, text: "eggs milk", stamp: { ...mine.stamp!, millis: mine.stamp!.millis - 1, node: "BBBB0002" } } } as WireRecord]);
  });
  await t.sync.syncOnce();
  await t.sync.syncOnce();
  expect(t.pushes[0]!.reply.unseen).toEqual([{ kind: "block", id: "x" }]);
  expect(t.pushes.at(-1)!.reply.unseen).toBeUndefined();
  expect(t.at()).toBe("eggs milk tea");
  expect(t.here()).toBe("eggs milk tea");
  const seq = t.app.sync.persistence.maxSeq();
  await t.sync.syncOnce();
  expect(t.app.sync.persistence.maxSeq()).toBe(seq);
});

it("ändert sich der Block bei jedem Versuch, hängt der Push nicht fest", async () => {
  const t = await setup();
  t.ws.store.setText("x", "milk tea");
  t.race((n) => {
    const b = t.store.blocks.get("x")!, mine = t.ws.store.blocks.get("x")!;
    t.store.applyRemote([{ kind: "block", data: { ...b, text: `${n} ${plainText(b.text)}`, stamp: { ...mine.stamp!, millis: mine.stamp!.millis - 1, counter: n, node: "BBBB0002" } } } as WireRecord]);
  });
  for (let i = 0; i < 30 && !t.at().includes("tea"); i++) await t.sync.syncOnce();
  expect(t.pushes.filter((p) => p.reply.unseen).length).toBe(20);
  expect(t.at()).toContain("tea");
});

it("Geräte einer älteren Version (ohne `seen`): der neuere Stempel gewinnt wie bisher", async () => {
  const t = await setup();
  const b = t.store.record("block:x" as RecordKeyString)!;
  const r = await post(`${t.app.url}/sync/v2/push`, { records: [{ ...b, data: { ...b.data, text: "old app", stamp: { millis: Date.now() + 5, counter: 0, node: "OLD00001" } } }], deletions: [] });
  expect(r.status).toBe(200);
  expect(r.body).not.toHaveProperty("unseen");
  expect(t.at()).toBe("old app");
  // Unlesbares `seen` zählt wie keines
  const odd = await post(`${t.app.url}/sync/v2/push`, { records: [{ ...b, data: { ...b.data, text: "odd", stamp: { millis: Date.now() + 50, counter: 0, node: "OLD00001" } } }], deletions: [], seen: { x: ["?"], y: 3 } });
  expect(odd.status).toBe(200);
  expect(t.at()).toBe("odd");
  expect((await get(`${t.app.url}/sync/v2/info`)).status).toBe(200);
});

// MARK: mehrere Geräte

async function devices(...skew: number[]) {
  const t = await setup();
  let drop = false;
  const all = await Promise.all(skew.map(async (ms, i) => {
    const ws = openWorkspace(openNodeDatabase(":memory:"), { node: `DEVICE0${i}` });
    ws.store.clock.wallClock = () => Date.now() + ms;
    const during: (() => void)[] = [];
    const sync = new SyncClient(ws.store, ws.persistence, { baseURL: t.app.url, token: TOKEN, fetch: async (input, init) => {
      const r = await fetch(input, init);
      if (String(input).includes("/push")) {
        if (drop) { drop = false; throw new TypeError("connection lost"); }
        during.shift()?.();
      }
      return r;
    } });
    await sync.syncOnce();
    return { ...ws, sync, during, type: (text: string, id = "x") => ws.store.setText(id, text), text: (id = "x") => plainText(ws.store.blocks.get(id)?.text) };
  }));
  await wait(5);
  const settle = async (id = "x") => {
    for (let i = 0; i < 4; i++) for (const d of all) await d.sync.syncOnce().catch(() => undefined);
    const text = plainText(t.store.blocks.get(id)?.text);
    for (const d of all) expect(d.text(id)).toBe(text);
    return text;
  };
  return { ...t, all, settle, loseNextReply: () => { drop = true; } };
}

for (const skew of [-30_000, -2000, -300, 5000]) {
  it(`die Uhr des anderen Geräts geht ${skew} ms falsch: nichts steht doppelt da`, async () => {
    const { all: [a, b], settle } = await devices(0, skew);
    a!.type("milk tea and coffee");
    await wait(5);
    await a!.sync.syncOnce();
    await b!.sync.syncOnce();
    await wait(5);
    b!.type("milk and cold coffee");
    await b!.sync.syncOnce();
    a!.type("milk tea and coffee please");
    expect(await settle()).toBe("milk and cold coffee please");
  });
}

const line = (page: string, text: string) => ({ kind: "block", data: { id: "n", type: "text", parent: "b:" + page, sk: "a5", text, createdAt: 0, updatedAt: 0 } }) as unknown as WireRecord;

it("neue Zeile, während des ersten Pushs weitergetippt: die Änderung des anderen bleibt", async () => {
  const { all, settle, page } = await devices(0, 0), a = all[0]!, b = all[1]!;
  a.store.transact("New", (tx) => tx.put(line(page, "hello")));
  a.during.push(() => a.type("hello world", "n"));
  await a.sync.syncOnce();
  await b.sync.syncOnce();
  b.type(`${b.text("n")} BOB`, "n");
  await b.sync.syncOnce();
  a.type("hello world again", "n");
  const text = await settle("n");
  for (const w of ["hello", "world", "again", "BOB"]) expect(text.split(/\s+/).filter((x) => x === w)).toHaveLength(1);
});

it("neue Zeile, die Antwort auf den ersten Push geht verloren", async () => {
  const { all, settle, page, loseNextReply } = await devices(0, 0), a = all[0]!, b = all[1]!;
  a.store.transact("New", (tx) => tx.put(line(page, "hello")));
  loseNextReply();
  await expect(a.sync.syncOnce()).rejects.toThrow();
  await b.sync.syncOnce();
  b.type("hello BOB", "n");
  await b.sync.syncOnce();
  a.type("ALICE hello", "n");
  expect(await settle("n")).toBe("ALICE hello BOB");
});

it("gilt das Gerät noch als verbunden, wartet sein Text, statt nach fünf Versuchen verloren zu gehen", async () => {
  const t = await setup();
  let live = true;
  t.app.sync.isLive = (_id, node) => live && node === "AAAA0001";
  t.ws.store.setText("x", "milk tea");
  for (let i = 0; i < 8; i++) await t.sync.syncOnce();
  expect(t.at()).toBe("milk");
  expect(t.here()).toBe("milk tea");
  live = false;
  await t.sync.syncOnce();
  expect(t.at()).toBe("milk tea");
});

it("bestätigter Echtzeit-Text setzt nur den Text, nicht die übrigen Felder zurück", async () => {
  const { all, settle, store } = await devices(0, 0), a = all[0]!, b = all[1]!;
  const check = (d: typeof a, on: boolean) => d.store.transact("Check", (tx) => tx.update("x", (x) => { x.props = { ...x.props, checked: on }; }));
  check(a, true);
  await a.sync.syncOnce();
  await b.sync.syncOnce();
  a.persistence.sentLive([["x", "milk"]], true);
  await wait(5);
  check(b, false);
  await b.sync.syncOnce();
  a.type("milk tea");
  expect(await settle()).toBe("milk tea");
  expect(store.blocks.get("x")?.props?.checked).toBe(false);
});

it("ein älteres Gerät überschreibt ungesehen: die eigene Änderung kommt zurück", async () => {
  const { all, settle, app, store } = await devices(0), a = all[0]!;
  const old = store.record("block:x" as RecordKeyString)!, at = Date.now() - 1;
  a.type("milk tea");
  await wait(20);
  await a.sync.syncOnce();
  // Getippt, bevor „tea“ dort sein konnte, mit einem Stempel zwischen Tippen und Push
  const mine = a.store.blocks.get("x")!.stamp!;
  expect(mine.millis).toBeGreaterThan(at);
  await post(`${app.url}/sync/v2/push`, { records: [{ ...old, data: { ...old.data, text: "eggs milk", stamp: { ...mine, counter: mine.counter + 1, node: "OLD00001" } } }], deletions: [] });
  expect(await settle()).toBe("eggs milk tea");
});

for (const [what, first, theirs, more, expected] of [
  ["fügt darin ein Wort ein", "milk and fresh bread", "milk and very fresh bread", undefined, "milk and very fresh bread"],
  ["fügt ein, und hier geht es weiter", "milk and fresh bread", "milk and very fresh bread", "milk and fresh bread now", "milk and very fresh bread now"],
  ["löscht darin etwas", "milk and fresh bread", "milk and bread", undefined, "milk and bread"],
  ["löscht alles davon", "milk and fresh bread", "milk", undefined, "milk"],
] as const) {
  it(`die Antwort auf den Push geht verloren, und ein anderes Gerät ${what}`, async () => {
    const { all, settle, loseNextReply } = await devices(0, 0), a = all[0]!, b = all[1]!;
    a.type(first);
    await wait(5);
    loseNextReply();
    await expect(a.sync.syncOnce()).rejects.toThrow();
    await b.sync.syncOnce();
    b.type(theirs);
    await b.sync.syncOnce();
    if (more) a.type(more);
    expect(await settle()).toBe(expected);
  });
}

it("Echtzeit-Text bricht ab: Kam mehr an, als bestätigt wurde, steht nichts doppelt da", async () => {
  const { all, settle, store } = await devices(0, 0), a = all[0]!, b = all[1]!;
  const typed = "milk the quick brown fox jumps";
  a.type(typed);
  a.persistence.sentLive(Array.from({ length: typed.length - 4 }, (_, i) => ["x", typed.slice(0, 5 + i)] as const), false);
  store.setText("x", typed.slice(0, 16)); // so weit kam es über Yjs
  await b.sync.syncOnce();
  b.type(`${b.text()} BOB`);
  await b.sync.syncOnce();
  const text = await settle();
  for (const w of ["milk", "the", "quick", "fox", "jumps", "BOB"]) expect(text.split(w)).toHaveLength(2);
});

it("fällt die Auskunft des Servers einmal aus, gilt weiter, was er zuletzt konnte", async () => {
  const t = await setup();
  const ws = openWorkspace(openNodeDatabase(":memory:"), { node: "DEVICE09" }), seen: unknown[] = [];
  let info = true;
  const sync = new SyncClient(ws.store, ws.persistence, { baseURL: t.app.url, token: TOKEN, fetch: async (input, init) => {
    if (!info && String(input).includes("/info")) throw new TypeError("offline");
    if (String(input).includes("/push") && typeof init?.body === "string") seen.push((JSON.parse(init.body) as { seen?: unknown }).seen);
    return fetch(input, init);
  } });
  await sync.syncOnce();
  info = false;
  ws.store.setText("x", "milk tea");
  await sync.syncOnce().catch(() => undefined);
  info = true;
  await sync.syncOnce();
  // Ob die Runde ohne Auskunft schon sendet oder abbricht: Nie geht etwas hinaus, ohne den bekannten Stand zu nennen.
  expect(seen.length).toBeGreaterThan(0);
  for (const s of seen) expect(s).toHaveProperty("x");
  expect(t.app.sync.store.blocks.get("x")?.text).toBe("milk tea");
});

it("kam nach dem letzten Push noch etwas über Yjs an, beruht der Stand des Servers darauf: nichts steht doppelt da", async () => {
  const t = await setup();
  const ws = openWorkspace(openNodeDatabase(":memory:"), { node: "DEVICE10" });
  const sync = new SyncClient(ws.store, ws.persistence, { baseURL: t.app.url, token: TOKEN });
  await sync.syncOnce();
  ws.store.setText("x", "milk tea");
  ws.store.setText("x", "milk tea!");
  await sync.syncOnce();
  ws.store.setText("x", "milk tea! sugar");
  // Der Server hat es schon aus dem Y.Doc, die Verbindung brach ab, bevor er es bestätigte
  ws.persistence.sentLive([["x", "milk tea! sugar"]], false);
  t.app.sync.store.setText("x", "milk tea! sugar");
  ws.store.setText("x", "milk tea! suXgar");
  await sync.syncOnce();
  await sync.syncOnce();
  expect(ws.store.blocks.get("x")?.text).toBe("milk tea! suXgar");
  expect(t.app.sync.store.blocks.get("x")?.text).toBe("milk tea! suXgar");
});

it("kam nur ein Teil des über Yjs Geschickten an, bleibt auch der Rest", async () => {
  const t = await setup();
  t.ws.store.setText("x", "milk tea");
  await t.sync.syncOnce();
  // Alles ging über Yjs hinaus, der Server bekam vor dem Abriss nur einen Teil
  t.ws.store.setText("x", "milk tea sugar Q");
  t.ws.persistence.sentLive([["x", "milk tea sugar Q"]], false);
  t.store.setText("x", "milk tea sugar");
  t.ws.store.setText("x", "my milk tea sugar Q");
  await t.sync.syncOnce();
  await t.sync.syncOnce();
  expect(t.here()).toBe("my milk tea sugar Q");
  expect(t.at()).toBe("my milk tea sugar Q");
});

it("Uhr geht Stunden vor, die Antwort auf den ersten Push ging verloren: Die Änderung des anderen bleibt", async () => {
  const { all, settle, loseNextReply } = await devices(0, 3 * 3600_000), a = all[0]!, b = all[1]!;
  b.store.transact("New", (tx) => tx.put({ kind: "block", data: { ...b.store.blocks.get("x")!, id: "y", text: "milk" } }));
  loseNextReply();
  await b.sync.syncOnce().catch(() => undefined);
  await a.sync.syncOnce();
  a.type("milk tea", "y");
  await a.sync.syncOnce();
  b.type("oat milk", "y");
  expect(await settle("y")).toBe("oat milk tea");
});
