// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Echtzeit-Text, wenn der Server nicht speichern kann (Platte voll): Niemand bleibt verbunden und hält Text für
// gespeichert, der nur im Speicher des Servers steht. Ist wieder Platz, steht alles einmal da.
import { HocuspocusProvider } from "@hocuspocus/provider";
import { createPage, plainText, type Block, type WireRecord } from "@based/core";
import { TEXTS } from "@based/editor/headless";
import type { SqlDatabase } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { get, post, startApp, TOKEN } from "./helpers.js";

let cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanup.reverse()) await c();
  cleanup = [];
});

/** Eine Datenbank, die wie auf einer vollen Platte nichts Neues mehr annimmt. */
function onDisk(disk: { full: boolean }, db: SqlDatabase = openNodeDatabase()): SqlDatabase {
  const check = (sql: string) => { if (disk.full && /^\s*(insert|update|delete|replace)/i.test(sql)) throw new Error("database or disk is full"); };
  return new Proxy(db, { get: (t, k) => {
    if (k === "run") return (sql: string, params?: never[]) => { check(sql); t.run(sql, params); };
    const v = Reflect.get(t, k) as unknown;
    return typeof v === "function" ? v.bind(t) : v;
  } });
}

async function setup(full: "both" | "live text only" | "records only") {
  const texts = { full: false }, records = { full: false };
  const fill = (on: boolean) => { if (full !== "records only") texts.full = on; if (full !== "live text only") records.full = on; };
  const app = await startApp({ collabDebounce: 50, collabRetryMs: 100, firstPull: true, db: onDisk(records), collabDb: onDisk(texts) });
  cleanup.push(() => { fill(false); return app.close(); });
  const store = app.sync.store, page = createPage(store, { title: "Offer" }), now = store.now();
  store.transact("t", (tx) => tx.put({ kind: "block", data: { id: "h", type: "text", parent: "b:" + page, sk: "a0", text: "alpha", createdAt: now, updatedAt: now } as Block }));
  const open = (token: string) => {
    const seen = { closed: 0, denied: 0, synced: 0 }, doc = new Y.Doc();
    const p = new HocuspocusProvider({ url: app.url.replace("http", "ws") + "/collab", name: `text:${page}`, token, document: doc, onSynced: () => { seen.synced++; }, onDisconnect: () => { seen.closed++; p.disconnect(); }, onAuthenticationFailed: () => { seen.denied++; } });
    cleanup.push(() => p.destroy());
    return { p, seen, text: () => doc.getMap<Y.Text>(TEXTS).get("h") };
  };
  return { app, store, page, open, fill, saved: () => plainText(store.blocks.get("h")?.text), guest: () => app.share.createLink("access", page, "edit", { kind: "owner" }).secret! };
}
const soon = { timeout: 5000 };

describe("Echtzeit-Text auf voller Platte", () => {
  it.each([["both", "owner"], ["both", "guest"], ["live text only", "owner"], ["live text only", "guest"], ["records only", "owner"], ["records only", "guest"]] as const)("%s, %s: getrennt und abgewiesen, bis wieder gespeichert wird; der Text bleibt da", async (full, who) => {
    const { app, open, fill, saved, guest } = await setup(full);
    const token = who === "owner" ? TOKEN : guest(), a = open(token);
    await expect.poll(() => a.text()?.toString(), soon).toBe("alpha");
    fill(true);
    a.text()!.insert(5, " written");
    await expect.poll(() => a.seen.closed, soon).toBeGreaterThan(0);
    const again = open(token);
    await expect.poll(() => again.seen.denied, soon).toBeGreaterThan(0);
    expect(again.seen.synced).toBe(0);
    a.p.destroy();
    again.p.destroy();
    await new Promise((r) => setTimeout(r, 300));
    // Niemand hängt mehr daran, der Text ist trotzdem nicht weg.
    expect(app.collab.hocuspocus.documents.size).toBe(1);
    fill(false);
    app.sync.store.retryWrites();
    await expect.poll(saved, soon).toBe("alpha written");
    await expect.poll(() => app.collab.hocuspocus.documents.size, soon).toBe(0);
    expect(app.collab.sessions.size).toBe(0);
    const later = open(token);
    await expect.poll(() => later.text()?.toString(), soon).toBe("alpha written");
  });

  it("volle Platte schon beim Öffnen: abgewiesen, nichts bleibt hängen", async () => {
    const { app, open, fill } = await setup("both");
    fill(true);
    const a = open(TOKEN);
    await expect.poll(() => a.seen.denied, soon).toBeGreaterThan(0);
    expect([app.collab.sessions.size, app.collab.hocuspocus.documents.size]).toEqual([0, 0]);
  });

  it("der Record desselben Geräts kommt nicht an wartendem Text vorbei: 507 statt doppelt", async () => {
    const { app, store, open, fill, saved } = await setup("live text only");
    const a = open(TOKEN);
    await expect.poll(() => a.text()?.toString(), soon).toBe("alpha");
    fill(true);
    a.text()!.insert(5, " written");
    await expect.poll(() => a.seen.closed, soon).toBeGreaterThan(0);
    const now = store.record("block:h")!, record = { kind: "block", data: { ...now.data, text: "alpha written more", stamp: { millis: Date.now() + 1000, counter: 0, node: "DEVICE01" } } } as WireRecord;
    const push = () => post(`${app.url}/sync/v2/push`, { records: [record], deletions: [], seen: { h: [now.data.stamp] } });
    expect((await push()).status).toBe(507);
    fill(false);
    await expect.poll(saved, soon).toBe("alpha written");
    const reply = await push();
    expect([reply.status, reply.body?.unseen]).toEqual([200, [{ kind: "block", id: "h" }]]);
  });

  it.each(["records only", "live text only"] as const)("%s: eine Zeile, deren bestätigter Text noch fehlt, geht nicht hinaus (507); anderes schon", async (full) => {
    const { app, store, page, open, fill } = await setup(full);
    const a = open(TOKEN);
    await expect.poll(() => a.text()?.toString(), soon).toBe("alpha");
    const pull = async (after = 0) => { const r = await get(`${app.url}/sync/v2/pull?after=${after}`); return { status: r.status, text: (r.body as { records?: WireRecord[] } | undefined)?.records?.flatMap((x) => (x.data.id === "h" ? [plainText((x.data as Block).text)] : [])) }; };
    const seq = app.sync.persistence.maxSeq();
    fill(true);
    const acked = new Promise<void>((done) => a.p.on("unsyncedChanges", ({ number }: { number: number }) => { if (number === 0) done(); }));
    a.text()!.insert(5, " written");
    await acked;
    expect((await pull()).status).toBe(507);
    expect((await get(`${app.url}/sync/v2/first?page=${page}`)).status).toBe(507);
    expect(await pull(seq)).toEqual({ status: 200, text: [] });
    fill(false);
    store.retryWrites();
    await expect.poll(async () => (await pull()).text, soon).toEqual(["alpha written"]);
  });

  it("Neustart, bevor der bestätigte Text als Record stand: Er kommt vom Gerät wieder, statt überall zu verschwinden", async () => {
    const texts = openNodeDatabase(), records = openNodeDatabase(), disk = { full: false };
    // Zwei Starte auf denselben Dateien; der erste stirbt, ohne noch etwas zu schreiben
    const boot = async (gone: { full: boolean }) => startApp({ collabDebounce: 50, collabRetryMs: 100, db: keep(onDisk(disk, records), gone), collabDb: keep(texts, gone) });
    const keep = (db: SqlDatabase, gone: { full: boolean }) => { const on = onDisk(gone, db); return new Proxy(on, { get: (t, k) => (k === "close" ? () => undefined : Reflect.get(t, k) as unknown) }); };
    const gone = { full: false }, one = await boot(gone);
    const page = createPage(one.sync.store, { title: "Offer" }), now = one.sync.store.now();
    one.sync.store.transact("t", (tx) => tx.put({ kind: "block", data: { id: "h", type: "text", parent: "b:" + page, sk: "a0", text: "alpha", createdAt: now, updatedAt: now } as Block }));
    const doc = new Y.Doc(), text = () => doc.getMap<Y.Text>(TEXTS).get("h")?.toString();
    const connect = (url: string) => new HocuspocusProvider({ url: url.replace("http", "ws") + "/collab", name: `text:${page}`, token: TOKEN, document: doc });
    const first = connect(one.url);
    await expect.poll(text, soon).toBe("alpha");
    disk.full = true;
    doc.getMap<Y.Text>(TEXTS).get("h")!.insert(5, " written");
    await expect.poll(() => one.collab.unwritten().size, soon).toBe(1);
    await new Promise((r) => setTimeout(r, 300));
    first.destroy();
    gone.full = true;
    await one.close();
    disk.full = false;
    const two = await boot({ full: false });
    cleanup.push(() => two.close());
    const again = connect(two.url);
    cleanup.push(() => again.destroy());
    await expect.poll(() => plainText(two.sync.store.blocks.get("h")?.text), soon).toBe("alpha written");
    expect(text()).toBe("alpha written");
  });
});
