// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zweite Durchsicht des Abgleichs (Astra E19-001 bis E19-023): Serverwechsel, zurückgestellte Änderungen, zu große
// Pakete, Dateien, Ordner und Teilen. Alles mit erfundenen Daten im Prozess.
import { describe, expect, it, vi } from "vitest";
import { createDatabase, createPage, keyOf, renamePage, WorkspaceStore, type Stamp, type WireRecord } from "@based/core";
import {
  approveServerChange, ASSET_QUEUE_KEY, AssetSync, enablePropertyRecords, FolderSync, MemoryAssetBlobStore, openWorkspace, pendingServerChange, PUSH_DEFERRED_KEY, PUSHED_KEY, revertPropertyRecords,
  segmentName, sha256Hex, ShareAPI, SERVER_KEY, snapshotName, SyncClient, SYNCED_BUT_INCOMPLETE, syncedButWaiting, UPDATE_TO_SYNC,
  type AssetMetaStore, type FolderSyncState, type FolderTarget, type SqlDatabase, type SqlitePersistence, type SyncClientOptions,
} from "../src/index.js";
import { openNodeDatabase } from "../src/drivers/node.js";
import { FakeServer } from "./fake-server.js";

type Device = { store: WorkspaceStore; persistence: SqlitePersistence; db: SqlDatabase };
const device = (node: string, db: SqlDatabase = openNodeDatabase()): Device => ({ ...openWorkspace(db, { node }), db });
const url = (input: Parameters<typeof fetch>[0]) => new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
const client = (d: Device, server: FakeServer, opts: Partial<SyncClientOptions> = {}) =>
  new SyncClient(d.store, d.persistence, { baseURL: "https://a.test", token: server.token, fetch: server.fetch, ...opts });
const page = (id: string, parent = "w", text = id): WireRecord => ({ kind: "block", data: { id, type: "page", parent, sk: "a0", text, createdAt: 0, updatedAt: 0 } } as WireRecord);
const create = (d: Device, id: string, parent?: string, text?: string) => d.store.transact("New", (tx) => tx.put(page(id, parent, text)));
const remove = (d: Device, id: string) => d.store.transact("Delete", (tx) => tx.remove(keyOf("block", id)));
const has = (s: WorkspaceStore, id: string) => s.blocks.get(id) !== undefined;
const deferred = (d: Device) => JSON.parse(d.persistence.meta(PUSH_DEFERRED_KEY) ?? "[]") as string[];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
/** Antworten ersetzen: `hook` gibt eine Antwort zurück oder nichts (dann antwortet der Test-Server). */
const via = (server: FakeServer, hook: (path: string, init: RequestInit | undefined) => Response | undefined | Promise<Response | undefined>): typeof fetch =>
  async (input, init) => (await hook(url(input).pathname, init)) ?? server.fetch(input, init);
type Push = { records: { kind: string; data: { id: string } }[]; deletions: { id: string; stamp?: Stamp }[] };
const pushOf = (init: RequestInit | undefined) => JSON.parse(String(init!.body)) as Push;

describe("Serverwechsel", () => {
  it("E19-001: ohne Auskunft gehört die Datei schon mit dem ersten angenommenen Push zu diesem Server", async () => {
    const a = new FakeServer(), b = new FakeServer(), d = device("D");
    create(d, "bill");
    await expect(client(d, a, { fetch: via(a, (p) => (p.endsWith("/info") ? json({}, 503) : p.endsWith("/pull") ? json({}, 500) : undefined)) }).syncOnce()).rejects.toThrow("500");
    expect(has(a.store, "bill")).toBe(true);
    const again = device("D", d.db);
    expect(again.persistence.meta(SERVER_KEY)).toBe("https://a.test");
    expect(pendingServerChange(again.persistence, "https://b.test")).toMatchObject({ reason: "address" });
    approveServerChange(again.persistence, "https://b.test");
    await client(again, b, { baseURL: "https://b.test" }).syncOnce();
    expect(has(b.store, "bill")).toBe(true);
  });

  it("E19-002: A, dann B ohne Verbindung, dann C: dort kommt auch an, was A gebracht hatte", async () => {
    const a = new FakeServer(), b = new FakeServer(), c = new FakeServer(), other = device("O"), d = device("D");
    create(other, "foreign");
    await client(other, a).syncOnce();
    await client(d, a).syncOnce();
    approveServerChange(d.persistence, "https://b.test");
    b.offline = true;
    await expect(client(d, b, { baseURL: "https://b.test" }).syncOnce()).rejects.toThrow();
    expect(pendingServerChange(d.persistence, "https://c.test")).toMatchObject({ reason: "address" });
    approveServerChange(d.persistence, "https://c.test");
    const beforePush = vi.fn(async () => {});
    await client(d, c, { baseURL: "https://c.test", beforePush }).syncOnce();
    expect(has(c.store, "foreign")).toBe(true);
    expect(beforePush).toHaveBeenCalledWith(true);
  });

  it("E19-008: verlangt schon die erste Auskunft ein Update, geht nichts hinaus", async () => {
    const server = new FakeServer(), d = device("D"), beforePush = vi.fn(async () => {}), status = vi.fn();
    create(d, "local");
    await client(d, server, { beforePush, onStatus: status, fetch: via(server, (p) => (p.endsWith("/info") ? json({}, 426) : undefined)) }).syncNow();
    expect(status).toHaveBeenLastCalledWith(UPDATE_TO_SYNC);
    expect(beforePush).not.toHaveBeenCalled();
    expect(server.requests).toEqual([]);
    expect(d.persistence.metaInt(PUSHED_KEY)).toBe(0);
  });
});

describe("Zurückgestellte Änderungen", () => {
  /** Lehnt Einträge ab, solange `bad` gilt, wie `decodePush` in apps/server. */
  const refusing = (server: FakeServer, bad: (kind: "record" | "deletion", id: string) => boolean) => via(server, (p, init) => {
    if (!p.endsWith("/push")) return undefined;
    const body = pushOf(init), r = body.records.findIndex((x) => bad("record", x.data.id)), x = body.deletions.findIndex((y) => bad("deletion", y.id));
    return r >= 0 ? json({ error: `bad push: record ${r} is invalid` }, 400) : x >= 0 ? json({ error: `bad push: deletion ${x} is invalid` }, 400) : undefined;
  });

  it("E19-003: Echtzeit-Text an einem wartenden Block hebt dessen eigene Änderung nicht auf", async () => {
    const server = new FakeServer(), d = device("D");
    let bad = true;
    const f = refusing(server, (_, id) => bad && id === "plan");
    create(d, "plan");
    create(d, "line", "b:plan", "Montag");
    await client(d, server, { fetch: f }).syncOnce();
    expect(deferred(d)).toContain("block:line");
    d.persistence.write([{ kind: "block", data: { ...page("line", "b:plan", "Montag 9 Uhr").data, stamp: d.store.clock.now() } } as WireRecord], [], new Map(), false, true);
    expect(d.persistence.change("block:line")).toMatchObject({ local: true, derived: false });
    // wie im Store nach dem Einspielen des Texts
    const again = device("D", d.db);
    bad = false;
    await client(again, server, { fetch: f }).syncOnce();
    expect(server.store.blocks.get("line")).toMatchObject({ text: "Montag 9 Uhr", parent: "b:plan" });
  });

  it("E19-004: eine einmal abgelehnte Löschung ohne Zeitstempel wird wieder angeboten", async () => {
    const server = new FakeServer(), d = device("D");
    create(d, "old");
    await client(d, server).syncOnce();
    remove(d, "old");
    d.db.run("UPDATE changes SET deleted_stamp = NULL WHERE id = 'old'", []);
    let bad = true;
    const f = refusing(server, (kind) => bad && kind === "deletion");
    await client(d, server, { fetch: f }).syncOnce();
    expect(deferred(d)).toEqual(["block:old"]);
    bad = false;
    await client(device("D", d.db), server, { fetch: f }).syncOnce();
    expect(has(server.store, "old")).toBe(false);
    expect(deferred(device("D", d.db))).toEqual([]);
  });

  it("E19-005: eine unlesbare Gegenkopie bestätigt nichts; die lesbare setzt die abgelehnte Änderung zurück", async () => {
    const server = new FakeServer(), d = device("D");
    create(d, "shared", "w", "Entwurf");
    await client(d, server).syncOnce();
    const held = server.store.record("block:shared")!;
    d.store.setText("shared", "Fertig");
    let readable = false;
    const f = via(server, (p, init) => {
      if (!p.endsWith("/push") || pushOf(init).records.length === 0) return undefined;
      return json({ newer: [readable ? held : { kind: "block", data: { id: "shared", type: 7 } }], deleted: [], seq: server.persistence.maxSeq(), rejected: [{ kind: "block", id: "shared" }] });
    });
    const status = vi.fn();
    const first = await client(d, server, { fetch: f, onStatus: status }).syncOnce();
    expect(first).toMatchObject({ pushed: 0, waiting: 1 });
    expect(deferred(d)).toEqual(["block:shared"]);
    expect(d.persistence.bases("shared").some((b) => b.record.kind === "block" && b.record.data.text === "Fertig" && !b.open)).toBe(false);
    readable = true;
    await client(d, server, { fetch: f }).syncOnce(); // neue Sitzung, z. B. nach einem Update
    expect(d.store.blocks.get("shared")?.text).toBe("Entwurf");
    expect(deferred(d)).toEqual([]);
  });

  it("E19-006: scheitert das Lesen des Ausgangsstands, endet die Runde und er bleibt", async () => {
    const server = new FakeServer(), a = device("A"), b = device("B");
    create(a, "p", "w", "Mitte");
    await client(a, server).syncOnce();
    await client(b, server).syncOnce();
    a.store.setText("p", "Anfang Mitte");
    const real = a.persistence.meta.bind(a.persistence);
    let fail = 0;
    a.persistence.meta = (k) => { if (fail && k === "sync.base.p" && fail-- > 0) throw new Error("disk I/O error"); return real(k); };
    fail = 1; // genau einmal: Der nächste Schreibzugriff ginge wieder
    await expect(client(a, server).syncOnce()).rejects.toThrow("disk I/O error");
    expect(a.persistence.bases("p").map((x) => x.record.kind === "block" && x.record.data.text)).toEqual(["Mitte"]);
    b.store.setText("p", "Mitte Ende");
    await client(b, server).syncOnce();
    for (const d of [a, b, a]) await client(d, server).syncOnce();
    for (const d of [a, b]) expect(d.store.blocks.get("p")?.text).toBe("Anfang Mitte Ende");
  });

  it("E19-020: der Status nennt, was noch wartet, bis es angekommen ist", async () => {
    const server = new FakeServer(), d = device("D"), said: string[] = [];
    let bad = true, garbled = true;
    const f = refusing(server, (_, id) => bad && id === "red");
    const g: typeof fetch = async (input, init) => {
      const res = await f(input, init);
      if (!garbled || !url(input).pathname.endsWith("/pull")) return res;
      const body = (await res.json()) as { records: unknown[] };
      return json({ ...body, records: [...body.records, { kind: "block", data: { id: "odd", type: 7 } }] });
    };
    create(d, "red");
    create(d, "green");
    await client(d, server, { fetch: g, onStatus: (s) => said.push(s) }).syncNow();
    expect(said.at(-1)).toContain(syncedButWaiting(1));
    expect(said.at(-1)).toContain(SYNCED_BUT_INCOMPLETE);
    bad = garbled = false;
    await client(d, server, { fetch: g, onStatus: (s) => said.push(s) }).syncNow();
    expect(said.at(-1)).not.toContain("not on the server");
    expect(said.at(-1)).not.toContain(SYNCED_BUT_INCOMPLETE);
    expect(has(server.store, "red")).toBe(true);
  });
});

describe("E19-007: zu große Pakete", () => {
  const limited = (server: FakeServer, max: number, sizes: number[] = []) => via(server, (p, init) => {
    if (!p.endsWith("/push")) return undefined;
    sizes.push(String(init!.body).length);
    return String(init!.body).length > max ? json({ error: "too large" }, 413) : undefined;
  });

  it("zwei Texte, die nur einzeln passen, kommen beide an, und Fremdes auch hier", async () => {
    const server = new FakeServer(), a = device("A"), b = device("B");
    create(b, "west");
    await client(b, server).syncOnce();
    create(a, "north", "w", "n".repeat(3000));
    create(a, "south", "w", "s".repeat(3000));
    await client(a, server, { fetch: limited(server, 4000) }).syncOnce();
    expect(has(server.store, "north") && has(server.store, "south") && has(a.store, "west")).toBe(true);
    expect(deferred(a)).toEqual([]);
  });

  it("einer, der allein zu groß ist, wartet sichtbar; sein Kind auch, der Rest samt Löschungen geht hinaus", async () => {
    const server = new FakeServer(), a = device("A");
    create(a, "gone");
    await client(a, server).syncOnce();
    const sizes: number[] = [];
    create(a, "huge", "w", "x".repeat(9000));
    create(a, "child", "b:huge");
    for (let i = 0; i < 40; i++) create(a, `n${i}`);
    remove(a, "gone");
    const r = await client(a, server, { fetch: limited(server, 4000, sizes) }).syncOnce();
    expect(deferred(a).sort()).toEqual(["block:child", "block:huge"]);
    expect(r.waiting).toBe(2);
    for (let i = 0; i < 40; i++) expect(has(server.store, `n${i}`)).toBe(true);
    expect(has(server.store, "gone")).toBe(false);
    expect(sizes.length).toBeLessThan(40);
  });

  it("Löschungen, die mit dem letzten Record nicht zusammenpassen, gehen nach ihm hinaus", async () => {
    const server = new FakeServer(), a = device("A"), order: string[] = [];
    for (let i = 0; i < 20; i++) create(a, `d${i}`);
    await client(a, server).syncOnce();
    create(a, "big", "w", "x".repeat(3000));
    for (let i = 0; i < 20; i++) remove(a, `d${i}`);
    const f = limited(server, 3500);
    await client(a, server, { fetch: async (input, init) => {
      const res = await f(input, init);
      if (res.ok && url(input).pathname.endsWith("/push")) order.push(pushOf(init).records.length > 0 ? "record" : "deletions");
      return res;
    } }).syncOnce();
    expect(order).toEqual(["record", "deletions"]);
    expect(has(server.store, "big") && !has(server.store, "d3")).toBe(true);
  });
});

describe("Dateien", () => {
  const memoryMeta = (values = new Map<string, string>()): AssetMetaStore & { values: Map<string, string> } =>
    ({ values, meta: (k) => values.get(k), setMeta: (k, v) => void (v === undefined ? values.delete(k) : values.set(k, v)) });
  const bytes = (seed: number, n = 50) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) % 251);
  const info = () => json({ protocol: 2, seq: 0, assets: { maxBytes: 1 << 20, chunkBytes: 1 << 20 } });
  const server = (name: string) => ({ baseURL: `https://${name}.test`, token: "t" });
  const slow = { backoff: { minMs: 60_000, maxMs: 60_000 } };
  /** Nimmt Dateien an und gibt sie heraus; `hook` ersetzt eine Antwort. */
  const files = (held: Map<string, Uint8Array>, hook: (u: URL, method: string) => Response | undefined | Promise<Response | undefined> = () => undefined): typeof fetch => async (input, init) => {
    const u = url(input), method = init?.method ?? "GET", hooked = await hook(u, method);
    if (hooked) return hooked;
    if (u.pathname.endsWith("/info")) return info();
    const hash = /asset\/([0-9a-f]{64})/.exec(u.pathname)![1]!, have = held.get(hash);
    if (method === "PUT") {
      held.set(hash, new Uint8Array(init!.body as Uint8Array));
      return json({ complete: true });
    }
    if (u.pathname.endsWith("/status")) return json(have ? { complete: true, size: have.length } : { complete: false, received: 0 });
    return have ? new Response(have as Uint8Array<ArrayBuffer>, { status: 200 }) : json({}, 404);
  };

  it("E19-009: eine beendete Sitzung überschreibt die Warteschlange der nächsten nicht", async () => {
    const meta = memoryMeta(), blobs = new MemoryAssetBlobStore(), list = blobs.list.bind(blobs);
    await blobs.put(await sha256Hex(bytes(1)), bytes(1));
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    blobs.list = async () => { const l = await list(); await gate; return l; };
    const old = new AssetSync(blobs, meta), late = old.enqueueAll();
    old.stop();
    const next = new AssetSync(blobs, meta);
    const b = await next.add(bytes(2), "B.pdf");
    release();
    await expect(late).rejects.toThrow("stopped");
    expect((JSON.parse(meta.values.get(ASSET_QUEUE_KEY)!) as { hash: string }[]).map((q) => q.hash)).toEqual([b.id]);
  });

  it("E19-010: scheitert eine Datei dauerhaft, kommen die anderen trotzdem an, auch hinter mehreren solchen", async () => {
    const held = new Map<string, Uint8Array>(), broken = new Set<string>(), sync = new AssetSync(new MemoryAssetBlobStore(), memoryMeta(), {
      ...slow, fetch: files(held, (u) => ([...broken].some((h) => u.pathname.includes(h)) ? json({}, 500) : undefined)),
    });
    for (const seed of [1, 2, 3, 4]) broken.add((await sync.add(bytes(seed), `${seed}.pdf`)).id);
    const good = await sync.add(bytes(5), "B.pdf");
    sync.configure(server("a"));
    await sync.flush();
    expect(sync.status()).toMatchObject({ pending: 5, lastError: "http" }); // nach dreien in Folge: Pause
    await sync.flush();
    expect(held.has(good.id)).toBe(true);
    expect(sync.status()).toMatchObject({ pending: 4, failed: 0, lastError: "http" });
    broken.clear();
    await sync.flush();
    expect(sync.status().pending).toBe(0);
    sync.stop();
  });

  it("E19-010: ohne Verbindung wird nicht jede Datei einzeln probiert", async () => {
    let asked = 0;
    const sync = new AssetSync(new MemoryAssetBlobStore(), memoryMeta(), { ...slow, fetch: files(new Map(), (u) => { if (u.pathname.endsWith("/status")) { asked++; throw new TypeError("offline"); } return undefined; }) });
    for (const seed of [1, 2, 3]) await sync.add(bytes(seed), "x");
    sync.configure(server("a"));
    await sync.flush();
    expect(asked).toBe(1);
    sync.stop();
  });

  it("E19-011: die schnelle Statusabfrage nimmt dem Herunterladen die verlängerte Frist nicht weg", async () => {
    const data = bytes(9), hash = await sha256Hex(data);
    const sync = new AssetSync(new MemoryAssetBlobStore(), memoryMeta(), {
      requestLimitMs: 100, server: server("a"),
      fetch: files(new Map([[hash, data]]), async (u) => { if (u.pathname.endsWith(hash)) await new Promise((r) => setTimeout(r, 150)); return undefined; }),
    });
    await expect(sync.get(hash)).rejects.toMatchObject({ code: "offline" });
    expect(await sync.get(hash)).toEqual(data);
  });

  it("E19-021: nach einem Serverwechsel gilt, was der neue Server zu einer Datei sagt", async () => {
    const data = bytes(9), hash = await sha256Hex(data);
    let answer!: () => void;
    const gate = new Promise<void>((r) => { answer = r; });
    const sync = new AssetSync(new MemoryAssetBlobStore(), memoryMeta(), {
      server: server("a"),
      fetch: files(new Map([[hash, data]]), async (u) => { if (u.hostname !== "a.test") return undefined; await gate; return json({}, 404); }),
    });
    const first = sync.get(hash);
    await new Promise((r) => setTimeout(r, 5));
    sync.configure(server("b"));
    expect(await sync.get(hash)).toEqual(data);
    answer();
    expect(await first).toEqual(data);
    expect(sync.status().downloading).toBe(0);
    sync.stop();
  });
});

describe("Datei auf dem Gerät", () => {
  const enc = new TextEncoder();
  it("E19-018: eine Zeile, deren Daten eine andere ID nennen, ersetzt den echten Record nicht", () => {
    const d = device("D");
    create(d, "a");
    create(d, "b", "w", "echt");
    const wrong = JSON.stringify({ ...(d.store.record("block:b")!.data), text: "falsch" });
    d.db.run("UPDATE records SET data = ? WHERE id = 'a'", [enc.encode(wrong)]);
    const p = device("D", d.db).persistence;
    const all = p.loadAll().filter((r) => r.kind === "block");
    expect(all.map((r) => [r.data.id, (r.data as { text?: string }).text])).toEqual([["b", "echt"]]);
    expect(p.lazy.loadBlocks(["a", "b"]).map((b) => b.text)).toEqual(["echt"]);
    expect(p.undecodable.map((u) => u.key)).toEqual(["block:a"]);
  });

  it("E19-019: jede Property-Umstellung sichert den Stand von jetzt, und die erste Sicherung bleibt erhalten", () => {
    const db = openNodeDatabase();
    const { store, persistence } = openWorkspace(db, { node: "D", propertyRecords: false });
    createDatabase(store, { parent: "w", title: "Kosten" });
    const current = () => db.all("SELECT data FROM records WHERE kind = 'database'")[0]!.data, saved = () => db.all("SELECT data FROM property_migration_backup ORDER BY length(id), id").map((r) => r.data);
    const first = current();
    enablePropertyRecords(db);
    expect(saved()).toEqual([first]);
    // Unverändert noch einmal: nichts Neues zu sichern.
    revertPropertyRecords(db);
    const again = current();
    enablePropertyRecords(db);
    const kept = saved();
    expect(kept[0]).toEqual(first);
    expect(kept).toContainEqual(again);
    revertPropertyRecords(db);
    const row = JSON.parse(new TextDecoder().decode(current() as Uint8Array)) as { properties: { name: string }[] };
    row.properties[0]!.name = "Budget";
    persistence.write([{ kind: "database", data: row } as unknown as WireRecord], [], new Map(), true);
    enablePropertyRecords(db);
    // Die erste Sicherung bleibt stehen, der spätere Stand liegt daneben.
    expect(saved()[0]).toEqual(first);
    expect(saved()).toHaveLength(kept.length + 1);
    expect(saved().filter((d) => new TextDecoder().decode(d as Uint8Array).includes("Budget"))).toEqual([current()]);
  });
});

describe("Ordner", () => {
  const enc = new TextEncoder(), dec = new TextDecoder();
  function folder() {
    const files = new Map<string, Uint8Array>(), broken = new Set<string>(), removed: string[] = [];
    let lose = 0;
    const target: FolderTarget = {
      async list(dir) {
        if (broken.has(dir)) throw new Error("can't list");
        return [...new Set([...files.keys()].filter((k) => k.startsWith(dir + "/")).map((k) => k.slice(dir.length + 1).split("/")[0]!))];
      },
      async write(p, d) { files.set(p, d.slice()); if (lose > 0 && p.endsWith(".jsonl")) { lose--; throw new Error("lost acknowledgement"); } },
      async read(p) { const d = files.get(p); if (!d) throw new Error("missing"); return d; },
      async remove(p) { removed.push(p); files.delete(p); },
    };
    return { target, files, broken, removed, text: (p: string) => dec.decode(files.get(p)), loseNext: () => { lose = 1; } };
  }
  const mac = (name: string, target: FolderTarget, d = device(name), state?: FolderSyncState, changeLog = true) =>
    ({ ...d, sync: new FolderSync({ store: d.store, target, device: name, enabled: true, ...(changeLog ? { changeLog: d.persistence } : {}), ...(state ? { state } : {}) }) });
  const segment = (name: string, seq: number, lines: string[], snapshot = false) =>
    enc.encode([JSON.stringify({ format: "based-folder-sync", v: 1, device: name, seq, count: lines.length, ...(snapshot ? { snapshot } : {}) }), ...lines, JSON.stringify({ end: true, count: lines.length }), ""].join("\n"));
  const put = (id: string, text: string, millis: number) => JSON.stringify({ op: "put", record: { kind: "block", data: { ...page(id, "w", text).data, stamp: { millis, counter: 0, node: "X" } } } });

  for (const changeLog of [true, false]) {
    it(`E19-012: eine Löschung mit beschädigtem Zeitpunkt schlägt keinen neueren Text (Change-Log: ${changeLog})`, async () => {
      const f = folder(), a = mac("a", f.target, undefined, undefined, changeLog), b = mac("b", f.target);
      create(a, "p", "w", "alt");
      await a.sync.round();
      await b.sync.round();
      b.store.setText("p", "neu");
      remove(a, "p");
      a.db.run("UPDATE changes SET deleted_stamp = '{\"millis\":' WHERE id = 'p'", []);
      await a.sync.push();
      expect(f.text(`devices/a/${segmentName(2)}`)).toContain('"millis":0');
      await b.sync.round();
      expect(b.store.blocks.get("p")?.text).toBe("neu");
    });
  }

  it("E19-013: was beim Schreiben nicht lesbar war, kommt nach dem Update an", async () => {
    const f = folder(), d = device("a");
    create(d, "first");
    create(d, "second");
    const good = d.db.all("SELECT data FROM records WHERE id = 'first'")[0]!.data!;
    d.db.run("UPDATE records SET data = ? WHERE id = 'first'", [enc.encode('{"id":"first","type":7}')]);
    const old = mac("a", f.target, device("a", d.db)), b = mac("b", f.target);
    await old.sync.round();
    await b.sync.round();
    expect([has(b.store, "first"), has(b.store, "second")]).toEqual([false, true]);
    const state = JSON.parse(JSON.stringify(old.sync.state())) as FolderSyncState;
    expect(state.unread).toEqual(["block:first"]);
    d.db.run("UPDATE records SET data = ? WHERE id = 'first'", [good]);
    const next = mac("a", f.target, device("a", d.db), state);
    await next.sync.round();
    await b.sync.round();
    expect(has(b.store, "first")).toBe(true);
    expect(next.sync.state().unread).toBeUndefined();
  });

  it("E19-014: ein wieder aufgetauchtes altes Segment überschreibt den Schnappschuss nicht", async () => {
    const f = folder();
    f.files.set(`devices/a/${snapshotName(2)}`, segment("a", 2, [put("x", "neu", 2)], true));
    f.files.set(`devices/a/${segmentName(1)}`, segment("a", 1, [put("x", "alt", 1)]));
    f.files.set(`devices/a/${segmentName(3)}`, segment("a", 3, [put("y", "Zusatz", 3)]));
    const a = mac("a", f.target, undefined, { nextSeq: 4, seen: {} }), b = mac("b", f.target);
    await a.sync.compact();
    expect([...f.files.keys()]).toEqual([`devices/a/${snapshotName(3)}`]);
    await b.sync.round();
    expect([b.store.blocks.get("x")?.text, b.store.blocks.get("y")?.text]).toEqual(["neu", "Zusatz"]);
  });

  it("E19-015: nach einer verlorenen Bestätigung bekommt die nächste Fassung eine neue Nummer", async () => {
    const f = folder(), a = mac("a", f.target, undefined, undefined, false), b = mac("b", f.target);
    const p = createPage(a.store, { title: "eins" });
    f.loseNext();
    await expect(a.sync.push()).rejects.toThrow("lost");
    const first = f.text(`devices/a/${segmentName(1)}`);
    await b.sync.round();
    renamePage(a.store, p, "zwei");
    await a.sync.push();
    await b.sync.round();
    expect(f.text(`devices/a/${segmentName(1)}`)).toBe(first);
    expect(b.store.blocks.get(p)?.text).toBe("zwei");
  });

  it("E19-016: ist die Geräteliste nicht lesbar, verschwindet nichts, und die Runde meldet den Fehler", async () => {
    const f = folder(), a = mac("a", f.target);
    f.files.set("devices/b/other.txt", enc.encode("b"));
    for (const id of ["one", "two"]) { create(a, id); await a.sync.push(); }
    f.broken.add("devices");
    await expect(a.sync.compact()).rejects.toThrow("can't list");
    await expect(a.sync.round()).rejects.toThrow("can't list");
    expect(f.removed).toEqual([]);
  });

  for (const [where, at] of [["im Kopf", 0], ["im Inhalt", 1], ["am Schluss", 2]] as const) {
    it(`E19-017: „null“ ${where} hält nur dieses Gerät auf`, async () => {
      const f = folder(), lines = dec.decode(segment("a", 1, [put("x", "x", 1)])).split("\n");
      lines[at] = "null";
      f.files.set(`devices/a/${segmentName(1)}`, enc.encode(lines.join("\n")));
      f.files.set(`devices/c/${segmentName(1)}`, segment("c", 1, [put("z", "z", 1)]));
      const b = mac("b", f.target);
      expect(await b.sync.pull()).toMatchObject({ waiting: 1, received: 1 });
      expect(has(b.store, "z")).toBe(true);
    });
  }
});

describe("Teilen", () => {
  const api = (fetcher: typeof fetch) => new ShareAPI({ url: "https://a.test", token: "t", fetch: fetcher, requestLimitMs: 30 });

  it("E19-022: eine abgeschnittene Antwort ist kein Erfolg; wo keine Daten erwartet werden, darf sie leer sein", async () => {
    const cut = api(async () => new Response('{"id":"L', { status: 200 }));
    await expect(cut.createLink("p", "access", "view")).rejects.toThrow("didn't arrive completely");
    await expect(cut.addPageComment("p", "Bitte prüfen")).rejects.toThrow("didn't arrive completely");
    await expect(api(async () => new Response(null, { status: 204 })).revoke("L")).resolves.toBeUndefined();
  });

  it("E19-023: eine Anfrage ohne Ende endet mit einem Fehler und wird nicht noch einmal geschickt", async () => {
    const never = vi.fn(() => new Promise<Response>(() => {}));
    await expect(api(never as unknown as typeof fetch).addPageComment("p", "x")).rejects.toThrow("timed out");
    expect(never).toHaveBeenCalledTimes(1);
    const hanging = vi.fn(async () => new Response(new ReadableStream({ start() {} }), { status: 200 }));
    await expect(api(hanging as unknown as typeof fetch).access("p")).rejects.toThrow("timed out");
  });
});
