// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Wie viel eine Sync-Runde schreibt und anfragt – und dass ein Abbruch an jeder Stelle nichts verliert. Echter Server.
import { gunzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { openWorkspace, PULLED_KEY, PUSHED_KEY, SyncClient, type SqlDatabase } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { startApp, TOKEN } from "./helpers.js";

type Server = Awaited<ReturnType<typeof startApp>>;
let open: { close(): unknown }[] = [];
afterEach(async () => {
  await Promise.all(open.map((a) => a.close()));
  open = [];
});
const start = async () => {
  const app = await startApp();
  open.push(app);
  return app;
};

/** Ein Gerät, das seine Transaktionen und Anfragen zählt; `failAt`: die so-vielte Transaktion ab jetzt bricht ab wie ein Absturz. */
function device(app: Server, node: string, db: SqlDatabase = openNodeDatabase(), fetcher: typeof fetch = fetch) {
  const counts = { commits: 0, failAt: 0, urls: [] as string[] };
  const { exec, run } = db;
  let inside = false;
  const commit = () => {
    counts.commits += 1;
    if (counts.failAt > 0 && counts.commits >= counts.failAt) throw new Error("crash");
  };
  const wrapped: SqlDatabase = {
    ...db,
    exec: (sql) => {
      if (/^COMMIT/.test(sql)) commit();
      exec(sql);
      if (/^BEGIN/.test(sql)) inside = true;
      if (/^(COMMIT|ROLLBACK)/.test(sql)) inside = false;
    },
    run: (sql, params) => {
      if (!inside) commit();
      run(sql, params);
    },
  };
  const ws = openWorkspace(wrapped, { node });
  const client = new SyncClient(ws.store, ws.persistence, { baseURL: app.url, token: TOKEN, fetch: (input, init) => { counts.urls.push(String(input)); return fetcher(input, init); } });
  const reset = () => { counts.commits = 0; counts.urls = []; };
  const of = (part: string) => counts.urls.filter((u) => u.includes(part)).length;
  return { ...ws, db, client, counts, reset, of };
}

const fill = (d: ReturnType<typeof device>, from: number, n: number, text = "note") =>
  d.store.transact("Add", (tx) => {
    for (let i = from; i < from + n; i++) {
      tx.put({ kind: "block", data: { id: `p${i}`, type: "page", parent: "w", sk: `a${String(i).padStart(6, "0")}`, text: `${text} ${i}`, createdAt: 0, updatedAt: 0 } } as never);
    }
  });
const texts = (d: { store: ReturnType<typeof device>["store"] }) => new Map([...d.store.blocks.values()].map((b) => [b.id, b.text]));

describe("Sync-Runden: wenig schreiben, nichts verlieren", () => {
  it("eine Runde ohne Neues schreibt nichts; eine Änderung kostet drei Transaktionen", async () => {
    const app = await start();
    const a = device(app, "aaaa");
    fill(a, 0, 1200);
    await a.client.syncOnce();
    await a.client.syncOnce();
    a.reset();
    await a.client.syncOnce();
    expect(a.counts.commits).toBe(0);
    a.store.transact("Edit", (tx) => tx.update("p3", (b) => { b.text = "changed"; }));
    a.reset();
    await a.client.syncOnce();
    // Verlauf des Servers, der hinausgehende Stand (zum Zusammenführen), der Cursor
    expect(a.counts.commits).toBe(3);
  });

  it("große Pakete, wenn der Server sie ankündigt; nach 413 wieder kleine, und alles kommt an", async () => {
    const app = await start();
    const a = device(app, "aaaa");
    fill(a, 0, 6000);
    await a.client.syncOnce();
    expect(a.of("/push")).toBeLessThanOrEqual(4); // vorher 12 bis 13 zu je 500
    // ein Proxy davor, der große Körper abweist
    const small: typeof fetch = async (input, init) => {
      if (String(input).includes("/push") && gunzipSync(init?.body as Uint8Array).length > 200_000) return new Response("too large", { status: 413 });
      return fetch(input, init);
    };
    const b = device(app, "bbbb", openNodeDatabase(), small);
    fill(b, 10_000, 4000);
    await b.client.syncOnce();
    await a.client.syncOnce();
    expect(b.of("/push")).toBeGreaterThan(8);
    expect(texts(a).size).toBe(10_000);
    expect(texts(a)).toEqual(texts(b));
  });

  it("nach 413 kommt auch ein Elternteil an, das mit dem abgewiesenen Paket vorgezogen war", async () => {
    const app = await start();
    const small: typeof fetch = async (input, init) => {
      if (String(input).includes("/push") && gunzipSync(init?.body as Uint8Array).length > 200_000) return new Response("too large", { status: 413 });
      return fetch(input, init);
    };
    const a = device(app, "aaaa", openNodeDatabase(), small);
    fill(a, 0, 1);
    a.store.transact("Children", (tx) => {
      for (let i = 0; i < 3000; i++) tx.put({ kind: "block", data: { id: `c${i}`, type: "text", parent: "b:p0", sk: `a${String(i).padStart(6, "0")}`, text: `child ${i}`, createdAt: 0, updatedAt: 0 } } as never);
    });
    // Der Eintrag der Seite liegt jetzt hinter allen Kindern.
    a.store.transact("Rename", (tx) => tx.update("p0", (b) => { b.text = "renamed"; }));
    await a.client.syncOnce();
    const b = device(app, "bbbb");
    await b.client.syncOnce();
    expect(b.store.blocks.get("p0")?.text).toBe("renamed");
    expect(texts(b)).toEqual(texts(a));
  });

  it("die nächste Seite ist unterwegs, bevor die vorige angewendet ist; ein Fehler dort lässt den Cursor hinter der angewendeten stehen", async () => {
    const app = await start();
    const a = device(app, "aaaa");
    fill(a, 0, 9000, "x".repeat(400));
    await a.client.syncOnce();
    const had: number[] = [];
    let broken = true;
    const watch: typeof fetch = async (input, init) => {
      if (String(input).includes("/pull")) {
        had.push(b.store.blocks.size);
        if (broken && had.length === 2) throw new TypeError("fetch failed");
      }
      return fetch(input, init);
    };
    const b = device(app, "bbbb", openNodeDatabase(), watch);
    await expect(b.client.syncOnce()).rejects.toThrow("fetch failed");
    expect(had).toEqual([0, 0]);
    const first = b.store.blocks.size;
    expect(first).toBeGreaterThan(0);
    expect(b.persistence.metaInt(PULLED_KEY)).toBeLessThanOrEqual(first + 1);
    broken = false;
    await b.client.syncOnce();
    expect(texts(b)).toEqual(texts(a));
  });

  it("Absturz bei jeder einzelnen Transaktion: nach dem Neustart fehlt nichts", async () => {
    for (let failAt = 1; failAt < 40; failAt++) {
      const app = await start();
      const a = device(app, "aaaa");
      fill(a, 0, 5200, "y".repeat(300));
      await a.client.syncOnce();
      // b hat Eigenes und holt Fremdes; a ändert danach noch einmal
      const file = openNodeDatabase();
      const b = device(app, "bbbb", file);
      fill(b, 20_000, 2500, "z".repeat(300));
      b.reset();
      b.counts.failAt = failAt;
      let crashed = false;
      await b.client.syncOnce().catch(() => { crashed = true; });
      // Was auf der Platte steht, zählt: der Cursor nie weiter als die Daten und der Punkt im Verlauf nie dahinter.
      const again = device(app, "bbbb", file);
      const pulled = again.persistence.metaInt(PULLED_KEY), pushed = again.persistence.metaInt(PUSHED_KEY);
      const history = JSON.parse(again.persistence.meta("sync.v2.history") ?? "null") as { seq: number } | null;
      if (pulled > 0 || pushed > 0) expect(history!.seq).toBeGreaterThanOrEqual(pulled);
      for (const e of app.sync.persistence.changes(0, 100_000)) {
        if (e.seq <= pulled) expect(again.store.record(e.key), `${failAt}: ${e.key}`).toBeDefined();
      }
      for (const e of again.persistence.changes(0, 100_000)) {
        if (e.local && e.seq <= pushed) expect(app.sync.store.record(e.key), `${failAt}: ${e.key}`).toBeDefined();
      }
      await again.client.syncOnce();
      await a.client.syncOnce();
      expect(texts(again).size).toBe(7700);
      expect(texts(again)).toEqual(texts(a));
      await app.close();
      open = open.filter((x) => x !== app);
      if (!crashed) return void expect(failAt).toBeGreaterThan(5);
    }
    throw new Error("the round never finished");
  }, 60_000);

  it("der eigene Push löst keine zweite Runde aus", async () => {
    const app = await start();
    const a = device(app, "aaaa");
    fill(a, 0, 10);
    a.client.start({ pushDelayMs: 1, intervalMs: 60_000 });
    try {
      await expect.poll(() => a.client.lastSync).toBeDefined();
      await expect.poll(() => a.of("/wait")).toBeGreaterThan(0);
      await new Promise((r) => setTimeout(r, 200));
      for (let i = 0; i < 5; i++) {
        a.reset();
        a.store.transact("Edit", (tx) => tx.update("p3", (b) => { b.text = `own ${i}`; }));
        await expect.poll(() => a.of("/wait"), { timeout: 5000 }).toBeGreaterThan(0);
        await new Promise((r) => setTimeout(r, 100));
        expect(a.of("/push")).toBe(1);
        expect(a.of("/info")).toBe(1);
      }
    } finally {
      a.client.stop();
    }
  });

  it("scheitert die Runde, fragt das Gerät mit Abstand nach statt ohne Pause", async () => {
    const app = await start();
    const a = device(app, "aaaa");
    fill(a, 0, 10);
    await a.client.syncOnce();
    const full: typeof fetch = async (input, init) => (String(input).includes("/pull") ? new Response("full", { status: 507 }) : fetch(input, init));
    const b = device(app, "bbbb", openNodeDatabase(), full);
    b.client.start({ intervalMs: 60_000 });
    await new Promise((r) => setTimeout(r, 700));
    b.client.stop();
    expect(b.counts.urls.length).toBeLessThan(10);
  });
});
