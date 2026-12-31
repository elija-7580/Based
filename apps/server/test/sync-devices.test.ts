// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Getrennte SQLite-Dateien für Geräte und Server. Nur der Transport läuft im Prozess, durch denselben
// Router wie HTTP, einschließlich Kopplung, Gerätekennung, Protokollprüfung und komprimiertem Push.
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { createPage, deleteForever, plainText, type WorkspaceStore } from "@based/core";
import { openWorkspace, PULLED_KEY, PUSHED_KEY, SyncClient } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, expect, it } from "vitest";
import { createApp, type App } from "../src/app.js";
import { silentLogger } from "../src/log.js";
import { TOKEN } from "./helpers.js";

const cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); });

function workspace(propertyRecords = true) {
  const dir = mkdtempSync(join(tmpdir(), "based-devices-"));
  const start = () => createApp({
    db: join(dir, "server.sqlite"), token: TOKEN, propertyRecords, log: silentLogger,
    compactEvery: false, scheduleEvery: false, mail: false, caldav: false, web: false, ptySpawn: null,
  });
  let app: App | undefined = start();
  const stop = async () => { await app?.close(); app = undefined; };
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }), stop);
  const baseURL = "https://workspace.test";
  const fetcher: typeof fetch = async (input, init) => {
    if (!app) throw new TypeError("fetch failed: offline");
    const request = new Request(input, init);
    const url = new URL(request.url);
    expect(url.origin).toBe(baseURL);
    const req = Object.assign(Readable.from([Buffer.from(await request.arrayBuffer())]), {
      method: request.method, url: url.pathname + url.search, headers: Object.fromEntries(request.headers),
    });
    let status = 0, body = "";
    const res = Object.assign(new EventEmitter(), {
      setHeader() {}, writeHead(code: number) { status = code; }, end(data?: Buffer) { body = data?.toString() ?? ""; },
    });
    await app.router.handle(req as unknown as IncomingMessage, res as unknown as ServerResponse);
    return new Response(body, { status });
  };
  const pair = async (name: string) => {
    const post = async (path: string, data: object, owner = false) => {
      const response = await fetcher(baseURL + "/pairing/" + path, {
        method: "POST", body: JSON.stringify(data), headers: owner ? { Authorization: "Bearer " + TOKEN } : {},
      });
      expect(response.ok, path).toBe(true);
      return response.json() as Promise<Record<string, string>>;
    };
    const { ticket } = await post("start", { name }, true);
    const { receipt, code } = await post("claim", { ticket, name });
    await post("approve", { ticket, code, picked: true }, true);
    const { token } = await post("redeem", { receipt });
    expect(token).toMatch(/^bdo_/);
    return token!;
  };
  const device = (node: string, token = TOKEN, format = propertyRecords) => {
    const db = openNodeDatabase(join(dir, node + ".sqlite"));
    const { store, persistence } = openWorkspace(db, { node, propertyRecords: format });
    const client = new SyncClient(store, persistence, { baseURL, token, fetch: fetcher });
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      client.stop();
      db.close();
    };
    cleanup.push(close);
    return { store, persistence, close, sync: () => client.syncOnce() };
  };
  return { device, pair, stop, restart: () => (app = start()), server: () => app!.sync };
}

function plan(store: WorkspaceStore) {
  const page = createPage(store, { title: "Plan" });
  store.transact("Two paragraphs", (tx) => {
    for (const [id, sk, text] of [["one", "a0", "North"], ["two", "a1", "South"]] as const) {
      tx.put({ kind: "block", data: { id, type: "text", parent: "b:" + page, sk, text, createdAt: 0, updatedAt: 0 } });
    }
  });
  return (s: WorkspaceStore) => s.children("b:" + page).map((id) => plainText(s.blocks.get(id)?.text));
}

it.each([false, true])("zwei gekoppelte Geräte und ein getrennter Workspace nach Neustart (Property-Records %s)", async (format) => {
  const shared = workspace(format), separate = workspace(format);
  const mac = await shared.pair("Mac"), phone = await shared.pair("Phone");
  expect(mac).not.toBe(phone);
  let a = shared.device("A", mac), b = shared.device("B", phone);
  const c = separate.device("C");
  const privatePage = createPage(c.store, { title: "Other workspace" });
  await c.sync();
  const lines = plan(a.store);
  await a.sync();
  await b.sync();
  expect(lines(b.store)).toEqual(["North", "South"]);
  await shared.stop();
  a.store.setText("one", "North from A");
  b.store.setText("two", "South from B");
  for (const d of [a, b]) {
    await expect(d.sync()).rejects.toThrow("offline");
    d.close();
  }
  a = shared.device("A", mac);
  b = shared.device("B", phone);
  expect(lines(a.store)).toEqual(["North from A", "South"]);
  expect(lines(b.store)).toEqual(["North", "South from B"]);
  const { sync } = shared.restart();
  await b.sync();
  expect(lines(sync.store)).toEqual(["North", "South from B"]);
  await a.sync();
  await b.sync();
  await a.sync();
  await c.sync();
  for (const store of [a.store, b.store, sync.store]) {
    expect(lines(store)).toEqual(["North from A", "South from B"]);
    expect(store.blocks.has(privatePage)).toBe(false);
  }
  for (const store of [c.store, separate.server().store]) {
    expect([...store.blocks.values()].map((block) => plainText(block.text))).toEqual(["Other workspace"]);
  }
});

it("ein Schreibfehler am Server oder im Gerät verbraucht keine ausstehende Änderung", async () => {
  const w = workspace(), a = w.device("A"), b = w.device("B");
  const lines = plan(a.store);
  await a.sync();
  await b.sync();
  const pushed = a.persistence.metaInt(PUSHED_KEY), pulled = b.persistence.metaInt(PULLED_KEY);
  const blockWrite = "CREATE TEMP TRIGGER full BEFORE INSERT ON records BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END";
  a.store.setText("one", "Waiting");
  w.server().db.exec(blockWrite);
  await expect(a.sync()).rejects.toMatchObject({ status: 507 });
  expect(a.persistence.metaInt(PUSHED_KEY)).toBe(pushed);
  expect(lines(w.server().store)).toEqual(["North", "South"]);
  w.server().db.exec("DROP TRIGGER full");
  await a.sync();
  b.persistence.db.exec(blockWrite);
  await expect(b.sync()).rejects.toThrow(/full/);
  expect(b.persistence.metaInt(PULLED_KEY)).toBe(pulled);
  expect(lines(b.store)).toEqual(["North", "South"]);
  b.persistence.db.exec("DROP TRIGGER full");
  expect(b.store.retryWrites()).toBe(true);
  await b.sync();
  for (const store of [a.store, b.store, w.server().store]) expect(lines(store)).toEqual(["Waiting", "South"]);
});

it("spätere Löschung gewinnt gegen ältere Änderung und spätere Änderung gegen ältere Löschung", async () => {
  const w = workspace(), a = w.device("A"), b = w.device("B");
  const deleted = createPage(a.store, { title: "Before" });
  const edited = createPage(a.store, { title: "Before" });
  await a.sync();
  await b.sync();
  const now = Date.now();
  a.store.clock.wallClock = () => now + 1000;
  b.store.clock.wallClock = () => now + 2000;
  a.store.setText(deleted, "Older");
  deleteForever(a.store, [edited]);
  b.store.setText(edited, "Newer");
  deleteForever(b.store, [deleted]);
  await b.sync();
  await a.sync();
  await b.sync();
  for (const store of [a.store, b.store, w.server().store]) {
    expect(store.blocks.has(deleted)).toBe(false);
    expect(store.blocks.get(edited)?.text).toBe("Newer");
  }
});

it.each([false, true])("inkompatibles Gerät ändert weder Server noch Cursor (Server mit Property-Records %s)", async (format) => {
  const w = workspace(format), a = w.device("A", TOKEN, !format);
  const id = createPage(a.store, { title: "Waiting" });
  await expect(a.sync()).rejects.toMatchObject({ status: format ? 426 : 409 });
  expect(w.server().store.blocks.size).toBe(0);
  expect(a.persistence.metaInt(PUSHED_KEY)).toBe(0);
  expect(a.persistence.metaInt(PULLED_KEY)).toBe(0);
  expect(a.store.blocks.get(id)?.text).toBe("Waiting");
});
