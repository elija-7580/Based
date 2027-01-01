// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Abbruch, Neustart und unklare Antworten: Was ein Gerät dem Server (oder der Server dem Gerät) noch schuldet, bleibt
// gemerkt, bis es wirklich angekommen ist. Gegen den Test-Server im Prozess, mit erfundenen Daten.
import { describe, expect, it } from "vitest";
import { compareStamps, createDatabase, keyOf, type RecordKeyString, type Stamp, type WireRecord, type WorkspaceStore } from "@based/core";
import {
  approveServerChange, decodeDeletions, FULL_PULL_OWED_KEY, openWorkspace, PUSH_ALL_KEY, PUSH_DEFERRED_KEY, PULL_SKIPPED_KEY, PULLED_KEY, PUSHED_KEY, revertPropertyRecords, SERVER_KEY, SyncClient,
  type SqlDatabase, type SqlitePersistence, type SyncClientOptions,
} from "../src/index.js";
import { openNodeDatabase } from "../src/drivers/node.js";
import { FakeServer } from "./fake-server.js";

const HISTORY_KEY = "sync.v2.history";
type Device = { store: WorkspaceStore; persistence: SqlitePersistence; db: SqlDatabase };
const device = (node: string, db: SqlDatabase = openNodeDatabase()): Device => ({ ...openWorkspace(db, { node }), db });
const url = (input: Parameters<typeof fetch>[0]) => new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
const client = (d: Device, server: FakeServer, opts: Partial<SyncClientOptions> = {}) =>
  new SyncClient(d.store, d.persistence, { baseURL: "https://one.test", token: server.token, fetch: server.fetch, ...opts });
const page = (id: string, parent = "w", stamp?: Stamp): WireRecord => ({ kind: "block", data: { id, type: "page", parent, sk: "a0", text: id, createdAt: 0, updatedAt: 0, ...(stamp ? { stamp } : {}) } } as WireRecord);
const create = (d: Device, id: string, parent = "w") => d.store.transact("New", (tx) => tx.put(page(id, parent)));
const remove = (s: WorkspaceStore, id: string) => s.transact("Delete", (tx) => tx.remove(keyOf("block", id)));
const has = (s: WorkspaceStore, ...ids: string[]) => ids.filter((id) => s.blocks.get(id) !== undefined);
const deferred = (d: Device) => JSON.parse(d.persistence.meta(PUSH_DEFERRED_KEY) ?? "[]") as string[];

/** Antworten des Test-Servers vor der Auslieferung ändern (`hook` gibt den neuen Körper oder eine ganze Antwort zurück). */
const change = (server: FakeServer, hook: (path: string, body: Record<string, unknown>, init: RequestInit | undefined) => unknown): typeof fetch => async (input, init) => {
  const res = await server.fetch(input, init);
  if (!res.ok) return res;
  const body = (await res.json()) as Record<string, unknown>;
  const out = await hook(url(input).pathname, body, init);
  return out instanceof Response ? out : new Response(JSON.stringify(out ?? body), { status: 200, headers: { "content-type": "application/json" } });
};
/** Der Server lehnt Pakete ab, solange `bad` für einen Eintrag darin gilt – wie `decodePush` in apps/server. */
const refusing = (server: FakeServer, bad: (kind: "record" | "deletion", id: string) => boolean): typeof fetch => async (input, init) => {
  if (url(input).pathname === "/sync/v2/push") {
    const body = JSON.parse(String(init!.body)) as { records: { data: { id: string } }[]; deletions: { id: string }[] };
    const r = body.records.findIndex((x) => bad("record", x.data.id)), d = body.deletions.findIndex((x) => bad("deletion", x.id));
    if (r >= 0) return new Response(JSON.stringify({ error: `bad push: record ${r} is invalid` }), { status: 400 });
    if (d >= 0) return new Response(JSON.stringify({ error: `bad push: deletion ${d} is invalid` }), { status: 400 });
  }
  return server.fetch(input, init);
};
/** Der `at`-te Schreibvorgang an `meta` scheitert und alles danach – wie ein Abbruch an dieser Stelle. */
function dieAt(p: SqlitePersistence, at: number) {
  let n = 0;
  const one = p.setMeta.bind(p), many = p.setMetas.bind(p);
  const step = () => { if (n++ >= at) throw new Error("process ended"); };
  p.setMeta = (k, v) => { step(); one(k, v); };
  p.setMetas = (v) => { step(); many(v); };
  return () => n > at;
}
const raw = (d: Device, id: string, data: string) => d.db.run("UPDATE records SET data = ? WHERE kind = 'block' AND id = ?", [new TextEncoder().encode(data), id]);
const text = (d: Device, id: string) => new TextDecoder().decode(d.db.all("SELECT data FROM records WHERE id = ?", [id])[0]!.data as Uint8Array);

describe("Serverstart und Verlauf", () => {
  it("ohne Auskunft des Servers rücken die Cursor nicht an dem Punkt vorbei, den das Gerät geprüft hat", async () => {
    const server = new FakeServer();
    let info = true;
    const f = change(server, (path, body) => path === "/sync/v2/info" ? (info ? { ...body, boot: "one" } : new Response("busy", { status: 503 })) : { ...body, boot: "one" });
    const a = device("A"), b = device("B");
    create(a, "p1");
    await client(a, server).syncOnce();
    const cb = client(b, server, { fetch: f });
    await cb.syncOnce();
    const at = b.persistence.metaInt(PULLED_KEY);
    expect(JSON.parse(b.persistence.meta(HISTORY_KEY)!)).toEqual({ boot: "one", seq: at });
    create(a, "p2");
    await client(a, server).syncOnce();
    info = false;
    await cb.syncNow();
    expect(cb.lastError).toMatch(/503/);
    expect(b.persistence.metaInt(PULLED_KEY)).toBe(at);
    info = true;
    await cb.syncNow();
    expect(has(b.store, "p1", "p2")).toEqual(["p1", "p2"]);
    expect(JSON.parse(b.persistence.meta(HISTORY_KEY)!).seq).toBe(b.persistence.metaInt(PULLED_KEY));
  });

  it("startet der Server mitten im Voll-Pull neu, löscht dessen Antwort hier nichts und bewegt keinen Cursor", async () => {
    const server = new FakeServer();
    const a = device("A"), b = device("B");
    for (const id of ["p1", "p2", "p3"]) create(a, id);
    await client(a, server).syncOnce();
    let boot = "one", swap = false;
    const older = new FakeServer(); // die Sicherung kennt nur p1
    older.store.applyRemote([server.store.record(keyOf("block", "p1"))!]);
    const f: typeof fetch = async (input, init) => {
      const path = url(input).pathname;
      if (swap && path === "/sync/v2/pull") boot = "two";
      const res = await (boot === "two" ? older : server).fetch(input, init);
      return new Response(JSON.stringify({ ...((await res.json()) as object), boot }), { status: 200 });
    };
    const cb = client(b, server, { fetch: f });
    await cb.syncOnce();
    const before = b.persistence.metaInt(PULLED_KEY);
    b.persistence.setMeta(FULL_PULL_OWED_KEY, "1");
    swap = true;
    await expect(client(b, server, { fetch: f }).syncOnce()).rejects.toThrow(/restarted/);
    expect(has(b.store, "p1", "p2", "p3")).toEqual(["p1", "p2", "p3"]);
    expect(b.persistence.metaInt(PULLED_KEY)).toBe(before);
  });

  it("fehlt die Kennung in einer Antwort, obwohl der Server eine genannt hat, löscht der Voll-Pull nichts", async () => {
    const server = new FakeServer(), older = new FakeServer();
    const a = device("A"), b = device("B");
    for (const id of ["p1", "p2"]) create(a, id);
    await client(a, server).syncOnce();
    let swap = false;
    const f: typeof fetch = async (input, init) => {
      const old = swap && url(input).pathname === "/sync/v2/pull";
      const body = (await (await (old ? older : server).fetch(input, init)).json()) as object;
      return new Response(JSON.stringify(old ? body : { ...body, boot: "one" }), { status: 200 });
    };
    await client(b, server, { fetch: f }).syncOnce();
    b.persistence.setMeta(FULL_PULL_OWED_KEY, "1");
    swap = true;
    await expect(client(b, server, { fetch: f }).syncOnce()).rejects.toThrow(/restarted/);
    expect(has(b.store, "p1", "p2")).toEqual(["p1", "p2"]);
  });

  it("ein gewöhnlicher Neustart des Servers während der Runde: dieselbe Runde fängt von selbst noch einmal an", async () => {
    const server = new FakeServer();
    let boot = "one", restart = true;
    const f = change(server, (path, body) => {
      if (path === "/sync/v2/push" && restart) { restart = false; boot = "two"; }
      return { ...body, boot };
    });
    const a = device("A");
    create(a, "p1");
    const c = client(a, server, { fetch: f });
    await c.syncNow();
    expect(c.lastError).toBeUndefined();
    expect(has(server.store, "p1")).toEqual(["p1"]);
  });
});

describe("Serverwechsel", () => {
  /** B hat p1 und p2 von A über den alten Server und wechselt mit Zustimmung zu einem neuen, leeren. */
  async function moving() {
    const old = new FakeServer(), next = new FakeServer();
    const a = device("A"), b = device("B");
    for (const id of ["p1", "p2"]) create(a, id);
    await client(a, old).syncOnce();
    await client(b, old).syncOnce();
    create(b, "own");
    approveServerChange(b.persistence, "https://two.test");
    return { next, b };
  }

  it("ein Abbruch an jeder Stelle: nach dem Neustart hat der neue Server alles, auch was vom alten kam", async () => {
    let at = 0;
    for (; at < 40; at++) {
      const { next, b } = await moving();
      const died = dieAt(b.persistence, at);
      await client(b, next, { baseURL: "https://two.test" }).syncOnce().catch(() => undefined);
      if (!died()) break;
      const again = device("B", b.db);
      // Vor dem Wechsel abgebrochen: die Zustimmung steht noch, sonst ist er schon geschehen.
      await client(again, next, { baseURL: "https://two.test" }).syncOnce();
      expect(has(next.store, "p1", "p2", "own"), `write ${at}`).toEqual(["p1", "p2", "own"]);
      expect(again.persistence.meta(SERVER_KEY)).toBe("https://two.test");
    }
    expect(at).toBeGreaterThan(2);
  });

  it("ein Eintrag vom alten Server, der jetzt nicht lesbar ist, geht nach einem Update noch zum neuen", async () => {
    const { next, b } = await moving();
    const good = text(b, "p2");
    // Der neue Server hat davon einen älteren Stand: er ersetzt die Zeile nicht.
    next.store.applyRemote([{ kind: "block", data: { ...page("p2").data, text: "older", stamp: { millis: 1, counter: 0, node: "x" } } } as WireRecord]);
    raw(b, "p2", good.replace('"type":"page"', '"type":7'));
    let d = device("B", b.db);
    const round = () => client(d, next, { baseURL: "https://two.test" }).syncOnce();
    await round();
    await round();
    expect(has(next.store, "p1", "p2")).toEqual(["p1", "p2"]);
    expect(next.store.blocks.get("p2")?.text).toBe("older");
    expect(deferred(d)).toEqual(["block:p2"]);
    raw(d, "p2", good);
    d = device("B", d.db);
    await round();
    expect(next.store.blocks.get("p2")?.text).toBe("p2");
    expect(deferred(d)).toEqual([]);
    // Danach gilt für neu Angekommenes wieder: nie zurückschicken.
    expect(d.persistence.meta("sync.v2.pushAllLate")).toBeUndefined();
  });

  it("scheitert das Vormerken der Dateien, wird es in der nächsten Runde wiederholt", async () => {
    const { next, b } = await moving();
    const asked: boolean[] = [];
    let full = true;
    const c = client(b, next, { baseURL: "https://two.test", beforePush: async (everything) => { asked.push(everything); if (full) throw new Error("disk full"); } });
    await c.syncOnce();
    expect(b.persistence.meta(PUSH_ALL_KEY)).toBeUndefined();
    full = false;
    await c.syncOnce();
    await c.syncOnce();
    expect(asked).toEqual([true, true, false]);
  });
});

describe("zurückgestellte Einträge", () => {
  it("kommt ein vorgezogenes Elternteil dazu und ein anderer Eintrag weg, wird die neue Liste gespeichert", async () => {
    const server = new FakeServer();
    const a = device("A");
    let bad = new Set(["one", "child"]);
    const c = client(a, server, { fetch: refusing(server, (_k, id) => bad.has(id)) });
    create(a, "parent");
    create(a, "one");
    create(a, "child", "b:parent");
    await c.syncOnce();
    expect(new Set(deferred(a))).toEqual(new Set(["block:one", "block:child"]));
    // Das Elternteil wird neu geändert (liegt wieder hinter dem Cursor) und jetzt abgelehnt; „one“ gilt inzwischen.
    a.store.setText("parent", "renamed");
    bad = new Set(["parent"]);
    await client(a, server, { fetch: refusing(server, (_k, id) => bad.has(id)) }).syncOnce();
    expect(new Set(deferred(a))).toEqual(new Set(["block:parent", "block:child"]));
    bad = new Set();
    await client(a, server, { fetch: refusing(server, () => false) }).syncOnce();
    expect(server.store.blocks.get("parent")?.text).toBe("renamed");
    expect(has(server.store, "one", "child")).toEqual(["one", "child"]);
  });

  it("eine abgelehnte Löschung bleibt vorgemerkt und geht später hinaus", async () => {
    const server = new FakeServer();
    const a = device("A");
    for (const id of ["p1", "p2"]) create(a, id);
    await client(a, server).syncOnce();
    remove(a.store, "p1");
    remove(a.store, "p2");
    await client(a, server, { fetch: refusing(server, (k, id) => k === "deletion" && id === "p1") }).syncOnce();
    expect(has(server.store, "p1", "p2")).toEqual(["p1"]);
    expect(deferred(a)).toEqual(["block:p1"]);
    await client(a, server).syncOnce();
    expect(has(server.store, "p1", "p2")).toEqual([]);
    expect(deferred(a)).toEqual([]);
  });

  it("lässt sich die Liste der gemerkten Bereiche einmal nicht lesen, wird sie nicht durch eine kürzere ersetzt", async () => {
    const server = new FakeServer();
    const a = device("A"), b = device("B");
    for (const id of ["p1", "p2", "p3"]) create(a, id);
    await client(a, server).syncOnce();
    const broken = change(server, (path, body) => path === "/sync/v2/pull" ? { ...body, records: (body.records as { data: { id: string } }[]).map((r) => (r.data.id === "p1" || r.data.id === "p9" ? { kind: "block", data: { id: r.data.id, type: 7 } } : r)) } : undefined);
    await client(b, server, { fetch: broken, pageSize: 1 }).syncOnce();
    const ranges = () => JSON.parse(b.persistence.meta(PULL_SKIPPED_KEY) ?? "[]") as unknown[];
    const before = ranges();
    expect(before).toHaveLength(1);
    create(a, "p9");
    await client(a, server).syncOnce();
    const read = b.persistence.meta.bind(b.persistence);
    let once = true;
    b.persistence.meta = (key) => { if (once && key === PULL_SKIPPED_KEY) { once = false; throw new Error("disk I/O error"); } return read(key); };
    const c = client(b, server, { fetch: broken, pageSize: 1 });
    await c.syncNow();
    expect(c.lastError).toMatch(/I\/O/);
    await c.syncNow();
    expect(ranges()).toEqual([...before, expect.anything()]);
  });
});

describe("Antwort auf einen Push", () => {
  it.each([{}, { newer: "none" }, { newer: [], deleted: 1 }])("%j bestätigt nichts: der Cursor bleibt, die Änderung geht noch einmal hinaus", async (reply) => {
    const server = new FakeServer();
    const a = device("A");
    create(a, "p1");
    const portal: typeof fetch = async (input, init) => (url(input).pathname === "/sync/v2/push" ? new Response(JSON.stringify(reply)) : server.fetch(input, init));
    await expect(client(a, server, { fetch: portal }).syncOnce()).rejects.toThrow(/push/);
    expect(a.persistence.metaInt(PUSHED_KEY)).toBe(0);
    await client(a, server).syncOnce();
    expect(has(server.store, "p1")).toEqual(["p1"]);
  });

  it("eine Ablehnung gilt nur für das Gesendete, nicht für eine neuere Löschung oder einen anderen Record", async () => {
    const server = new FakeServer();
    const a = device("A");
    for (const id of ["p1", "other"]) create(a, id);
    await client(a, server).syncOnce();
    const [p1, other] = ["p1", "other"].map((id) => server.store.record(keyOf("block", id))!);
    remove(a.store, "p1");
    let first = true;
    const f = change(server, (path, body) => {
      if (path !== "/sync/v2/push" || !first) return undefined;
      first = false;
      // Während der Anfrage: „p1“ kommt zurück und wird noch einmal gelöscht, „other“ wird geändert.
      create(a, "p1");
      remove(a.store, "p1");
      a.store.setText("other", "newer here");
      return { ...body, newer: [p1, other], rejected: [{ kind: "block", id: "p1" }, { kind: "block", id: "other" }] };
    });
    await client(a, server, { fetch: f }).syncOnce();
    expect(has(a.store, "p1")).toEqual([]);
    expect(a.store.blocks.get("other")?.text).toBe("newer here");
  });
});

describe("Löschungen mit unlesbarem Stempel", () => {
  it("eine eigene schlägt beim Server keine Bearbeitung", async () => {
    const server = new FakeServer();
    const a = device("A"), b = device("B");
    create(a, "p1");
    await client(a, server).syncOnce();
    await client(b, server).syncOnce();
    remove(a.store, "p1");
    a.db.run("UPDATE changes SET deleted_stamp = '{\"millis\":' WHERE id = 'p1'", []);
    b.store.setText("p1", "edited later");
    await client(b, server).syncOnce();
    await client(a, server).syncOnce();
    await client(b, server).syncOnce();
    expect(server.store.blocks.get("p1")?.text).toBe("edited later");
    expect(b.store.blocks.get("p1")?.text).toBe("edited later");
    expect(a.store.blocks.get("p1")?.text).toBe("edited later");
  });

  it("eine angekommene wird nicht angewendet und später noch einmal gelesen", async () => {
    const server = new FakeServer();
    const a = device("A"), b = device("B");
    create(a, "p1");
    await client(a, server).syncOnce();
    await client(b, server).syncOnce();
    remove(a.store, "p1");
    await client(a, server).syncOnce();
    const broken = change(server, (path, body) => path === "/sync/v2/pull" ? { ...body, deletions: (body.deletions as object[]).map((d) => ({ ...d, stamp: { millis: "x" } })) } : undefined);
    await client(b, server, { fetch: broken }).syncOnce();
    expect(has(b.store, "p1")).toEqual(["p1"]);
    await client(b, server).syncOnce();
    expect(has(b.store, "p1")).toEqual([]);
    // Ohne Stempel (Format v2) gilt sie weiter unbedingt.
    expect(decodeDeletions([{ kind: "block", id: "x" }]).keys).toEqual(["block:x"]);
  });
});

describe("Abbruch während des Pulls", () => {
  it("Blöcke, deren Elternteil fehlt, werden auch gefunden, wenn die Runde vor der letzten Seite endete", async () => {
    const server = new FakeServer();
    server.store.applyRemote([page("lost", "b:never", { millis: 5, counter: 0, node: "x" })]);
    server.store.applyRemote([page("later", "w", { millis: 6, counter: 0, node: "x" })]);
    const b = device("B");
    let pages = 0;
    const cut: typeof fetch = async (input, init) => { if (url(input).pathname === "/sync/v2/pull" && ++pages > 1) throw new TypeError("offline"); return server.fetch(input, init); };
    await expect(client(b, server, { fetch: cut, pageSize: 1 }).syncOnce()).rejects.toThrow();
    expect(b.persistence.metaInt(PULLED_KEY)).toBeGreaterThan(0);
    await client(device("B", b.db), server).syncOnce();
    expect(openWorkspace(b.db, { node: "B" }).store.blocks.get("lost")).toMatchObject({ parent: "w" });
  });

  it("ein unvollständiger Voll-Pull bleibt geschuldet, wo immer er abbricht", async () => {
    for (let at = 0; at < 30; at++) {
      const server = new FakeServer();
      const a = device("A"), b = device("B");
      for (const id of ["p1", "p2"]) create(a, id);
      await client(a, server).syncOnce();
      await client(b, server).syncOnce();
      a.store.setText("p1", "changed");
      remove(a.store, "p2");
      await client(a, server).syncOnce();
      server.compactTombstones();
      const unreadable = change(server, (path, body) => path === "/sync/v2/pull"
        ? { ...body, records: (body.records as { data: { id: string } }[]).map((r) => (r.data.id === "p1" ? { kind: "block", data: { id: "p1", type: 7 } } : r)) } : undefined);
      const died = dieAt(b.persistence, at);
      await client(b, server, { fetch: unreadable }).syncOnce().catch(() => undefined);
      const again = device("B", b.db);
      await client(again, server).syncOnce();
      expect(again.store.blocks.get("p1")?.text, `write ${at}`).toBe("changed");
      if (!died()) return;
    }
    throw new Error("never finished");
  });
});

describe("Ende einer Sitzung", () => {
  it("eine vorgemerkte weitere Runde beginnt nach stop() nicht mehr; die neue Sitzung wartet nur die alte ab", async () => {
    const server = new FakeServer();
    const a = device("A");
    let open!: () => void;
    const held = new Promise<void>((r) => (open = r));
    let infos = 0;
    const c = client(a, server, { fetch: async (input, init) => { if (url(input).pathname === "/sync/v2/info" && ++infos === 1) await held; return server.fetch(input, init); } });
    const first = c.syncNow();
    void c.syncNow();
    await new Promise((r) => setTimeout(r, 0));
    c.stop();
    open();
    await first;
    expect(infos).toBe(1);
    create(a, "p1");
    await c.syncNow();
    expect(has(server.store, "p1")).toEqual(["p1"]);
  });

  it("wer sofort nach stop() neu beginnt, bekommt seine eigene Runde", async () => {
    const server = new FakeServer();
    const a = device("A");
    let open!: () => void;
    const held = new Promise<void>((r) => (open = r));
    let first = true;
    const c = client(a, server, { fetch: async (input, init) => { if (first) { first = false; await held; } return server.fetch(input, init); } });
    void c.syncNow();
    await new Promise((r) => setTimeout(r, 0));
    c.stop();
    create(a, "p1");
    const next = c.syncNow();
    open();
    await next;
    expect(has(server.store, "p1")).toEqual(["p1"]);
  });
});

describe("Speicher", () => {
  it("Echtzeit-Text hebt eine eigene Änderung, die noch auf den Push wartet, nicht auf", async () => {
    const server = new FakeServer();
    const a = device("A");
    create(a, "p1");
    await client(a, server).syncOnce();
    const derive = (value: string) => a.store.transact("Edit", (tx) => tx.update("p1", (b) => { b.text = value; }), { derived: true });
    const pending = () => a.persistence.change("block:p1" as RecordKeyString)!;
    derive("typed");
    expect(pending()).toMatchObject({ local: false, derived: true });
    a.store.transact("Icon", (tx) => tx.update("p1", (b) => { b.props = { ...b.props, icon: "🌱" }; }));
    derive("typed on");
    expect(pending()).toMatchObject({ local: true, derived: false });
    await client(a, server).syncOnce();
    expect(server.store.blocks.get("p1")).toMatchObject({ text: "typed on", props: { icon: "🌱" } });
    derive("typed further");
    expect(pending()).toMatchObject({ local: false, derived: true });
  });

  it.each([true, false])("die Uhr setzt auch hinter gespeicherten Löschungen fort (Laden nach Bedarf: %s)", (lazy) => {
    const db = openNodeDatabase();
    const first = openWorkspace(db, { node: "A", lazy });
    const ahead = Date.now() + 30 * 60_000;
    first.store.transact("New", (tx) => tx.put(page("daily")));
    first.store.applyRemote([], ["block:daily"], new Map([["block:daily" as RecordKeyString, { millis: ahead, counter: 3, node: "Z" }]]));
    const again = openWorkspace(db, { node: "A", lazy });
    again.store.transact("New", (tx) => tx.put(page("daily")));
    expect(compareStamps(again.store.blocks.get("daily")!.stamp as Stamp, { millis: ahead, counter: 3, node: "Z" })).toBeGreaterThan(0);
  });

  it("der Rückweg der Property-Umstellung ändert nichts, solange eine Property nicht lesbar ist", () => {
    const db = openNodeDatabase();
    const { store } = openWorkspace(db, { node: "A", propertyRecords: true });
    createDatabase(store, { parent: "w", title: "Tasks" });
    const count = () => Number(db.all("SELECT count(*) AS n FROM records WHERE kind = 'property'")[0]!.n);
    const id = db.all("SELECT id, data FROM records WHERE kind = 'property' LIMIT 1")[0]!;
    const before = count();
    db.run("UPDATE records SET data = ? WHERE kind = 'property' AND id = ?", [new TextEncoder().encode('{"future":1}'), id.id!]);
    expect(() => revertPropertyRecords(db)).toThrow(/can't be read/);
    expect(count()).toBe(before);
    db.run("UPDATE records SET data = ? WHERE kind = 'property' AND id = ?", [id.data!, id.id!]);
    expect(revertPropertyRecords(db)).toBe(1);
  });

  it("der Rückweg hält an, wenn die Datenbank einer Spalte hier fehlt, aber nicht gelöscht ist", () => {
    const db = openNodeDatabase();
    const { store } = openWorkspace(db, { node: "A", propertyRecords: true });
    const { databaseID } = createDatabase(store, { parent: "w", title: "Tasks" });
    const row = db.all("SELECT data FROM records WHERE kind = 'database'")[0]!;
    db.run("DELETE FROM records WHERE kind = 'database'", []);
    expect(() => revertPropertyRecords(db)).toThrow(/missing on this device/);
    expect(Number(db.all("SELECT count(*) AS n FROM records WHERE kind = 'property'")[0]!.n)).toBeGreaterThan(0);
    db.run("INSERT INTO records VALUES('database', ?, ?)", [databaseID, row.data!]);
    expect(revertPropertyRecords(db)).toBe(1);
  });
});

it("bindet Offline-Änderungen an Workspace und Konto, ohne die Rolle festzuschreiben", async () => {
  const server = new FakeServer(), d = device("scope");
  const initial = { workspaceID: "team", memberID: "one", role: "member" };
  let scope: typeof initial | undefined = initial;
  const paths: string[] = [];
  const f = change(server, (path, body, init) => {
    paths.push(path);
    if (path === "/sync/v2/info") return { ...body, scope };
    expect(new Headers(init?.headers).get("X-Based-Workspace")).toBe("team");
    expect(new Headers(init?.headers).get("X-Based-Member")).toBe("one");
    return body;
  });
  await client(d, server, { fetch: f }).syncOnce();
  create(d, "offline");
  for (scope of [{ ...initial, workspaceID: "other" }, { ...initial, memberID: "two" }, undefined]) {
    paths.length = 0;
    await expect(client(d, server, { fetch: f }).syncOnce()).rejects.toThrow("Workspace or account changed");
    expect(paths).toEqual(["/sync/v2/info"]);
  }
  scope = { ...initial, role: "admin" };
  await client(d, server, { fetch: f }).syncOnce();
  expect(paths).toContain("/sync/v2/push");
  d.db.close();
});
