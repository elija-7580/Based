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
