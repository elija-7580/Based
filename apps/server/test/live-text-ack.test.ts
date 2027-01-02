// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der Server bestätigt Echtzeit-Text sofort, schreibt ihn aber erst kurz danach als Record. Holt das Gerät genau
// dazwischen die Records, darf sein eigener Text darin nicht fehlen: Es hielte ihn für anderswo gelöscht, und
// später stünde er doppelt da.
import { HocuspocusProvider } from "@hocuspocus/provider";
import { createPage, plainText, type Block } from "@based/core";
import { TEXTS, textDocName } from "@based/editor/headless";
import { openWorkspace, SyncClient } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, expect, it } from "vitest";
import * as Y from "yjs";
import { startApp, TOKEN } from "./helpers.js";

let cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanup.reverse()) await c();
  cleanup = [];
});

for (const who of ["eigenes Gerät", "eingeladen"]) {
  it(`eben bestätigter Text steht in den nächsten Records (${who})`, async () => {
    const app = await startApp();
    cleanup.push(() => app.close());
    const store = app.sync.store, page = createPage(store, { title: "Liste" }), now = store.now();
    store.transact("t", (tx) => tx.put({ kind: "block", data: { id: "x", type: "text", parent: "b:" + page, sk: "a0", text: "milk", createdAt: now, updatedAt: now } as Block }));
    const token = who === "eingeladen" ? app.share.createLink("access", page, "edit", { kind: "owner" }).secret! : TOKEN;
    const ws = openWorkspace(openNodeDatabase(":memory:"), { node: "AAAA0001" });
    const sync = new SyncClient(ws.store, ws.persistence, { baseURL: app.url, token });
    await sync.syncOnce();
    const here = () => plainText(ws.store.blocks.get("x")?.text), there = () => plainText(store.blocks.get("x")?.text);

    // Getrennt getippt; inzwischen schrieb jemand anderes dieselbe Zeile
    ws.store.setText("x", "milk tea");
    store.setText("x", "eggs milk");
    const doc = new Y.Doc();
    const provider = new HocuspocusProvider({ url: app.url.replace("http", "ws") + "/collab", name: textDocName(page), token, document: doc });
    cleanup.push(() => provider.destroy());
    provider.awareness!.setLocalStateField("node", "AAAA0001");
    await expect.poll(() => doc.getMap<Y.Text>(TEXTS).get("x")?.toString()).toBe("eggs milk");
    await expect.poll(() => app.collab.isLive("x", "AAAA0001") || who === "eingeladen").toBe(true);

    // Wieder verbunden: Der Text geht über Yjs hinaus und wird bestätigt
    const acked = new Promise<void>((done) => provider.on("unsyncedChanges", ({ number }: { number: number }) => { if (number === 0) done(); }));
    doc.getMap<Y.Text>(TEXTS).get("x")!.insert(9, " tea");
    await acked;
    ws.store.setText("x", "eggs milk tea");
    ws.persistence.sentLive([["x", "eggs milk tea"]], true);

    await sync.syncOnce();
    expect(here()).toBe("eggs milk tea");
    await expect.poll(there).toBe("eggs milk tea");
    await sync.syncOnce();
    expect([here(), there(), doc.getMap<Y.Text>(TEXTS).get("x")!.toString()]).toEqual(["eggs milk tea", "eggs milk tea", "eggs milk tea"]);
  });
}

it("bestätigt der Server Text erst, während seine Antwort unterwegs ist, gilt er nicht als gelöscht", async () => {
  const app = await startApp();
  cleanup.push(() => app.close());
  const store = app.sync.store, page = createPage(store, { title: "Liste" }), now = store.now();
  store.transact("t", (tx) => tx.put({ kind: "block", data: { id: "x", type: "text", parent: "b:" + page, sk: "a0", text: "milk", createdAt: now, updatedAt: now } as Block }));
  const ws = openWorkspace(openNodeDatabase(":memory:"), { node: "AAAA0001" });
  let during: (() => void) | undefined;
  const sync = new SyncClient(ws.store, ws.persistence, { baseURL: app.url, token: TOKEN, fetch: async (input, init) => {
    const reply = await fetch(input, init);
    if (String(input).includes("/pull")) { during?.(); during = undefined; }
    return reply;
  } });
  await sync.syncOnce();
  const here = () => plainText(ws.store.blocks.get("x")?.text);
  ws.store.setText("x", "milk tea");
  store.setText("x", "eggs milk");
  let merged: string | undefined;
  ws.store.observe((c) => { if (c.name === "Merge") merged ??= here(); });
  during = () => {
    ws.store.setText("x", "eggs milk tea");
    ws.persistence.sentLive([["x", "eggs milk tea"]], true);
  };
  await sync.syncOnce();
  expect(during).toBeUndefined();
  expect(merged ?? here()).toBe("eggs milk tea");
  await sync.syncOnce();
  expect([here(), plainText(store.blocks.get("x")?.text)]).toEqual(["eggs milk tea", "eggs milk tea"]);
});

it("steht im Record nur ein Teil dessen, was über Yjs schon da war, steht dieser Teil danach nicht zweimal da", async () => {
  const app = await startApp();
  cleanup.push(() => app.close());
  const store = app.sync.store, page = createPage(store, { title: "Liste" }), now = store.now();
  store.transact("t", (tx) => tx.put({ kind: "block", data: { id: "x", type: "text", parent: "b:" + page, sk: "a0", text: "milk", createdAt: now, updatedAt: now } as Block }));
  const ws = openWorkspace(openNodeDatabase(":memory:"), { node: "AAAA0001" });
  const sync = new SyncClient(ws.store, ws.persistence, { baseURL: app.url, token: TOKEN });
  await sync.syncOnce();
  // Hier getippt (AB), mitten im Wort kam von anderswo cd dazu; der Server konnte nur cd noch schreiben, bevor er neu startete
  store.setText("x", "milkcd");
  ws.store.setText("x", "milkABcd");
  ws.persistence.sentLive([["x", "milk"], ["x", "milkAB"], ["x", "milkABcd"]], false);
  await sync.syncOnce();
  await sync.syncOnce();
  expect([plainText(ws.store.blocks.get("x")?.text), plainText(store.blocks.get("x")?.text)]).toEqual(["milkABcd", "milkABcd"]);
});

// #781: Woanders wurde das eine eben gesendete Zeichen gelöscht und neben dem anderen weitergeschrieben. Der Stand mit
// beiden liegt dann gleich weit weg wie der ohne beide. Die Bestätigung blieb wegen des Netzabbruchs aus.
it.each([
  ["ein Zeichen", ["1milk tea", "1milk !tea"], "milk2 !tea", "1milk !3tea"],
  ["absichtlich zweimal dasselbe", ["14milk tea", "14milk !tea", "14milk !!tea"], "milk2 !!tea", "14milk !!3tea"],
])("löscht jemand einen Teil des über Yjs Gesendeten, steht der Rest nach einem Netzabbruch nicht doppelt da (%s)", async (_, sent, record, here) => {
  const app = await startApp();
  cleanup.push(() => app.close());
  const store = app.sync.store, page = createPage(store, { title: "Liste" }), now = store.now();
  store.transact("t", (tx) => tx.put({ kind: "block", data: { id: "x", type: "text", parent: "b:" + page, sk: "a0", text: "milk tea", createdAt: now, updatedAt: now } as Block }));
  const ws = openWorkspace(openNodeDatabase(":memory:"), { node: "AAAA0001" });
  const sync = new SyncClient(ws.store, ws.persistence, { baseURL: app.url, token: TOKEN });
  await sync.syncOnce();
  // Beim Server kam alles an, von dort stammt der Record; hier ging es ohne Netz weiter
  store.setText("x", record);
  ws.store.setText("x", here);
  ws.persistence.sentLive(["milk tea", ...sent].map((text) => ["x", text] as const), false);
  await sync.syncOnce();
  await sync.syncOnce();
  const texts = [ws.store, store].map((s) => plainText(s.blocks.get("x")?.text));
  const count = (text: string, c: string) => text.split(c).length - 1;
  for (const text of texts) expect({ text, sent: count(text, "!"), there: count(text, "2"), offline: count(text, "3") }).toEqual({ text, sent: count(record, "!"), there: 1, offline: 1 });
  expect(texts[0]).toBe(texts[1]);
});

// #781: Beim Trennen nennt das Fenster auch, was schon vor dem zuletzt Bestätigten bestätigt war (für einen Neustart des Servers).
it.each([
  ["ein Zeichen", ["14milk tea", "14milk !tea"], "milk2 !tea", "14milk !3tea"],
  ["absichtlich zweimal dasselbe", ["145milk tea", "145milk !!tea"], "milk2 !!tea", "145milk !!3tea"],
  ["dort steht es inzwischen an anderer Stelle", ["milk tea", "milk !tea"], "!2milk tea", "milk !3tea"],
])("ein Stand von vor dem bestätigten gilt nicht als späterer: Das Zeichen steht nicht doppelt da (%s)", async (_, sent, record, here) => {
  const app = await startApp();
  cleanup.push(() => app.close());
  const store = app.sync.store, page = createPage(store, { title: "Liste" }), now = store.now();
  store.transact("t", (tx) => tx.put({ kind: "block", data: { id: "x", type: "text", parent: "b:" + page, sk: "a0", text: "milk tea", createdAt: now, updatedAt: now } as Block }));
  const ws = openWorkspace(openNodeDatabase(":memory:"), { node: "AAAA0001" });
  const sync = new SyncClient(ws.store, ws.persistence, { baseURL: app.url, token: TOKEN });
  await sync.syncOnce();
  for (const text of sent) {
    ws.store.setText("x", text);
    ws.persistence.sentLive([["x", text]], true);
  }
  // Danach löscht dort jemand den Anfang und schreibt daneben; hier geht es ohne Netz weiter
  store.setText("x", record);
  ws.store.setText("x", here);
  ws.persistence.sentLive(["milk tea", ...sent, here].map((text) => ["x", text] as const), false);
  await sync.syncOnce();
  await sync.syncOnce();
  const want = record.replace("tea", "3tea");
  expect([ws.store, store].map((s) => plainText(s.blocks.get("x")?.text))).toEqual([want, want]);
});

// #781: Ist die Platte des Servers voll, steht Bestätigtes nur in seinem Speicher, und seine Records kennen es nicht.
it.each([
  ["genau der Stand davor", ["milk 1tea"], "milk 1tea", "milk !3 1tea"],
  ["daneben schrieb jemand weiter", ["milk 1tea"], "2milk 1tea", "2milk !3 1tea"],
  ["ein gelöschtes Wort", ["milk 1tea jam"], "2milk 1tea jam", "2milk !3 1tea"],
])("fehlt Bestätigtes in den Records des Servers, gilt es nicht als dort gelöscht (%s)", async (_, sent, record, want) => {
  const app = await startApp();
  cleanup.push(() => app.close());
  const store = app.sync.store, page = createPage(store, { title: "Liste" }), now = store.now();
  store.transact("t", (tx) => tx.put({ kind: "block", data: { id: "x", type: "text", parent: "b:" + page, sk: "a0", text: "milk tea", createdAt: now, updatedAt: now } as Block }));
  const ws = openWorkspace(openNodeDatabase(":memory:"), { node: "AAAA0001" });
  const sync = new SyncClient(ws.store, ws.persistence, { baseURL: app.url, token: TOKEN });
  await sync.syncOnce();
  for (const text of [...sent, "milk ! 1tea"]) {
    ws.store.setText("x", text);
    ws.persistence.sentLive([["x", text]], true);
  }
  store.setText("x", record);
  ws.store.setText("x", "milk !3 1tea");
  ws.persistence.sentLive(["milk tea", ...sent, "milk ! 1tea"].map((text) => ["x", text] as const), false);
  await sync.syncOnce();
  await sync.syncOnce();
  expect([ws.store, store].map((s) => plainText(s.blocks.get("x")?.text))).toEqual([want, want]);
});

for (const { name, from, record, here, sent, want } of [
  { name: "Der Text gilt nicht als dort gelöscht", from: "milk", record: "apples and pears and milk", here: "apples and pears and milk tea", sent: ["milk", "milk tea"], want: "apples and pears and milk tea" },
  { name: "Was davon doch ankam, steht nicht doppelt da", from: "milk", record: "milk tea bread", here: "milk with lots of soda tea", sent: ["milk"], want: "milk with lots of soda tea bread" },
  // #781: Bei einem einzelnen Zeichen entscheidet schon ein Leerzeichen daneben, welcher Stand als angekommen gilt.
  // Von den zwei getippten Leerzeichen steht beim Server nur eines: Das andere bleibt.
  { name: "Ein einzelnes Zeichen vor zwei Leerzeichen steht nicht doppelt da", from: "milk bread", record: "milk!? 2bread", here: "milk!  bread", sent: ["milk bread"], want: "milk!? 2 bread" },
  { name: "Absichtlich zweimal Getipptes bleibt zweimal", from: "milk bread", record: "milk!!? 2bread", here: "milk!!  bread", sent: ["milk bread"], want: "milk!!? 2 bread" },
]) it(`der Server startet neu, bevor er bestätigten Text gespeichert hat: ${name}`, async () => {
  // Zwei Starte auf derselben Datei
  const file = openNodeDatabase(), db = new Proxy(file, { get: (t, k) => { const v = Reflect.get(t, k) as unknown; return k === "close" ? () => undefined : typeof v === "function" ? v.bind(t) as unknown : v; } });
  const one = await startApp({ db }), page = createPage(one.sync.store, { title: "Liste" }), now = one.sync.store.now();
  one.sync.store.transact("t", (tx) => tx.put({ kind: "block", data: { id: "x", type: "text", parent: "b:" + page, sk: "a0", text: from, createdAt: now, updatedAt: now } as Block }));
  const ws = openWorkspace(openNodeDatabase(":memory:"), { node: "AAAA0001" });
  let url = one.url, close = () => {};
  const sync = new SyncClient(ws.store, ws.persistence, { baseURL: "https://based.test", token: TOKEN, beforePush: async () => close(), fetch: (input, init) => fetch(String(input).replace("https://based.test", url), init) });
  await sync.syncOnce();
  // Woanders kam viel dazu; hier getippt, alles über Yjs bestätigt. Als Record steht beim Neustart nur der Text von woanders.
  one.sync.store.setText("x", record);
  ws.store.setText("x", here);
  ws.persistence.sentLive([["x", here]], true);
  await one.close();
  const two = await startApp({ db });
  cleanup.push(() => two.close());
  url = two.url;
  // Das Fenster gibt erst in der Runde auf und nennt, was es zuletzt hatte
  close = () => { close = () => {}; ws.persistence.sentLive([...sent, here].map((text) => ["x", text] as const), false); };
  await sync.syncOnce().catch(() => undefined);
  await sync.syncOnce();
  expect([plainText(ws.store.blocks.get("x")?.text), plainText(two.sync.store.blocks.get("x")?.text)]).toEqual([want, want]);
});

// #604: Der Server bestätigte die Löschung eines Worts und stürzte ab, bevor er sie speicherte.
it.each([["sonst nichts", "milk tea bread", "milk bread"], ["jemand hängte etwas an", "milk tea bread jam", "milk bread jam"]])("ein gelöschtes Wort bleibt nach einem Neustart des Servers gelöscht (%s)", async (_, saved, want) => {
  const file = openNodeDatabase();
  const db = new Proxy(file, { get: (t, k) => { const v = Reflect.get(t, k) as unknown; return k === "close" ? () => undefined : typeof v === "function" ? v.bind(t) as unknown : v; } });
  const before = await startApp({ db }), store = before.sync.store, page = createPage(store, { title: "Liste" }), now = store.now();
  store.transact("t", (tx) => tx.put({ kind: "block", data: { id: "x", type: "text", parent: "b:" + page, sk: "a0", text: "milk tea bread", createdAt: now, updatedAt: now } as Block }));
  const ws = openWorkspace(openNodeDatabase(":memory:"), { node: "AAAA0001" });
  let url = before.url, disconnected = () => {};
  const sync = new SyncClient(ws.store, ws.persistence, {
    baseURL: "https://based.test", token: TOKEN,
    beforePush: () => { disconnected(); return Promise.resolve(); },
    fetch: (input, init) => fetch(String(input).replace("https://based.test", url), init),
  });
  await sync.syncOnce();
  ws.store.setText("x", "milk bread");
  ws.persistence.sentLive([["x", "milk bread"]], true);
  if (saved !== "milk tea bread") store.setText("x", saved);
  await before.close();

  const after = await startApp({ db });
  cleanup.push(() => after.close());
  url = after.url;
  // Beim Trennen nennt das Fenster auch den Stand vor dem zuletzt bestätigten (TextSession)
  disconnected = () => { disconnected = () => {}; ws.persistence.sentLive([["x", "milk tea bread"], ["x", "milk bread"]], false); };
  const shown: string[] = [];
  ws.store.observe(() => { shown.push(plainText(ws.store.blocks.get("x")?.text)); });
  await sync.syncOnce();
  await sync.syncOnce();
  expect([ws.store, after.sync.store].map((s) => plainText(s.blocks.get("x")?.text))).toEqual([want, want]);
  expect(shown.filter((text) => text.includes("tea"))).toEqual([]);
});
