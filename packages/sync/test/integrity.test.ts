// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Sync-Datenintegrität: Regressionstests zu fünf Fehlerbildern (je ein `describe`), jeweils mit Gegenbeispielen.
// 1. Voll-Pull mit unlesbaren oder unvollständigen Antworten löscht nichts Gültiges und bestätigt nichts Halbes.
// 2. Beim Push fehlende Records werden nicht dauerhaft übersprungen (und nicht endlos wiederholt).
// 3. Nach Stop oder Serverwechsel ändert eine verspätete Antwort weder Store noch Cursor, Uhr oder Status.
// 5. Ungültige oder stehende Pull-Cursor beenden die Runde mit einem Fehler statt einer Schleife.
// (4, Dateien: test/assets-integrity.test.ts.)
// Alles läuft gegen den Test-Server im Prozess, in beiden Datenformaten (Properties im Datenbank-Record und als
// eigene Records) und – über die Suite – auch mit Laden nach Bedarf.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { canonicalStringify, createDatabase, keyOf, type RecordKeyString, type WireRecord, type WorkspaceStore } from "@based/core";
import {
  approveServerChange, FULL_PULL_OWED_KEY, openWorkspace, pendingServerChange, PULL_SKIPPED_KEY, PULLED_KEY, PUSH_DEFERRED_KEY, PUSHED_KEY,
  SERVER_CHANGE_PAUSED, SERVER_CONSENT_KEY, SERVER_KEY, SyncClient, SyncServerChangeError, SyncStoppedError,
  type SqlDatabase, type SqlitePersistence, type SyncClientOptions,
} from "../src/index.js";
import { openNodeDatabase } from "../src/drivers/node.js";
import { FakeServer } from "./fake-server.js";

type Device = { store: WorkspaceStore; persistence: SqlitePersistence; db: SqlDatabase };

const block = (id: string, text = id, millis = 1): WireRecord => ({
  kind: "block",
  data: { id, type: "page", parent: "w", sk: "a0", text, createdAt: 0, updatedAt: 0, stamp: { millis, counter: 0, node: "x" } },
});
const createPage = (s: WorkspaceStore, id: string, text = id) => s.transact("New page", (tx) => tx.put(block(id, text)));
const setText = (s: WorkspaceStore, id: string, text: string) => s.setText(id, text);
const deleteForever = (s: WorkspaceStore, id: string) => s.transact("Delete forever", (tx) => tx.remove(keyOf("block", id)));
const pageIDs = (s: WorkspaceStore, ids: string[]) => ids.filter((id) => s.blocks.get(id) !== undefined);
const snapshot = (s: WorkspaceStore) =>
  s.allRecords().filter((r) => r.kind !== "workspace").map((r) => canonicalStringify(r)).sort();

type Reply = { status: number; body: unknown; headers?: Record<string, string> };
/**
 * Ein `fetch`, das die Antwort des Test-Servers vor der Auslieferung verändern oder aufhalten kann. `hook` bekommt
 * Pfad und fertige Antwort (der Server hat die Anfrage dann schon verarbeitet – wie eine Antwort, die unterwegs ist).
 */
function tamper(server: FakeServer, hook: (path: string, reply: Reply, url: URL) => Promise<Reply | void> | Reply | void): typeof fetch {
  return async (input, init) => {
    const res = await server.fetch(input, init);
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const reply: Reply = { status: res.status, body: res.status === 200 ? await res.json() : await res.text() };
    const out = (await hook(url.pathname, reply, url)) ?? reply;
    return new Response(typeof out.body === "string" ? out.body : JSON.stringify(out.body), { status: out.status, headers: { "content-type": "application/json", ...(out.headers ?? {}) } });
  };
}

/** Ein Tor: `wait()` hält an, bis `open()` gerufen wird; `reached` löst sich, sobald jemand wartet. */
function gate() {
  let open!: () => void, arrive!: () => void;
  const opened = new Promise<void>((r) => (open = r));
  const reached = new Promise<void>((r) => (arrive = r));
  return { open, reached, wait: () => { arrive(); return opened; } };
}

describe.each([
  { name: "Properties im Datenbank-Record (Protokoll 2)", propertyRecords: false },
  { name: "Property-Records (Protokoll 3)", propertyRecords: true },
])("Sync-Integrität · $name", ({ propertyRecords }) => {
  const device = (db: SqlDatabase = openNodeDatabase()): Device => ({ ...openWorkspace(db, { propertyRecords }), db });
  const newServer = () => new FakeServer({ propertyRecords });
  const client = (d: Device, server: FakeServer, opts: Partial<SyncClientOptions> = {}) =>
    new SyncClient(d.store, d.persistence, { baseURL: "https://based.test", token: server.token, fetch: server.fetch, ...opts });

  /** Zwei Geräte mit p1–p3 und einer Datenbank; danach löscht A p2 endgültig und der Server räumt die Tombstones ab. */
  async function behindCompaction() {
    const server = newServer();
    const a = device(), b = device();
    for (const id of ["p1", "p2", "p3"]) createPage(a.store, id);
    createDatabase(a.store, { parent: "w", title: "Tasks" });
    await client(a, server).syncOnce();
    await client(b, server).syncOnce();
    deleteForever(a.store, "p2");
    createPage(a.store, "p4");
    await client(a, server).syncOnce();
    server.compactTombstones();
    return { server, a, b };
  }

  describe("1 · Voll-Pull", () => {
    it.each(["records", "deletions", "more"] as const)("rejects an incomplete page without %s before deleting or advancing", async (field) => {
      const { server, b } = await behindCompaction();
      const before = b.persistence.metaInt(PULLED_KEY);
      const original = snapshot(b.store);
      const half = tamper(server, (path, reply) => {
        if (path === "/sync/v2/pull") delete (reply.body as Record<string, unknown>)[field];
      });
      const c = client(b, server, { fetch: half, pageSize: field === "more" ? 1 : 100 });
      await c.syncNow();
      expect(snapshot(b.store)).toEqual(original);
      expect(b.persistence.metaInt(PULLED_KEY)).toBe(before);
      expect(c.lastError).toMatch(/pull/);
    });

    it("Gegenbeispiel: lesbarer Voll-Pull löscht, was der Server nicht mehr hat, und bleibt nichts schuldig", async () => {
      const { server, a, b } = await behindCompaction();
      createPage(b.store, "offline"); // B hat in der Zwischenzeit selbst geschrieben
      const r = await client(b, server).syncOnce();
      expect(r.fullPull).toBe(true);
      expect(pageIDs(b.store, ["p1", "p2", "p3", "p4", "offline"])).toEqual(["p1", "p3", "p4", "offline"]);
      expect(b.persistence.meta(FULL_PULL_OWED_KEY)).toBeUndefined();
      await client(a, server).syncOnce();
      expect(snapshot(b.store)).toEqual(snapshot(a.store));
    });

    it("ein Record, den dieses Gerät nicht lesen kann, löscht die gültige lokale Kopie nicht", async () => {
      const { server, b } = await behindCompaction();
      const unreadable = tamper(server, (path, reply) => {
        if (path !== "/sync/v2/pull") return;
        const page = reply.body as { records: { kind: string; data: { id: string } }[] };
        page.records = page.records.map((r) => (r.data.id === "p1" ? { kind: "block", data: { id: "p1", type: 7, future: true } as never } : r));
      });
      const r = await client(b, server, { fetch: unreadable }).syncOnce();
      expect(r.fullPull).toBe(true);
      // p1 bleibt (der Server hat es, nur nicht lesbar), p2 ist weg (der Server hat es nicht mehr), p4 ist angekommen.
      expect(pageIDs(b.store, ["p1", "p2", "p3", "p4"])).toEqual(["p1", "p3", "p4"]);
      // Der Cursor geht weiter (sonst liefe jede Runde ein Voll-Pull), aber der Voll-Pull bleibt geschuldet …
      expect(b.persistence.metaInt(PULLED_KEY)).toBeGreaterThan(0);
      expect(b.persistence.meta(FULL_PULL_OWED_KEY)).toBe("1");
      // … und wird je Sitzung einmal nachgeholt: mit lesbarer Antwort ist die Schuld beglichen.
      const again = await client(b, server).syncOnce();
      expect(again.fullPull).toBe(true);
      expect(b.persistence.meta(FULL_PULL_OWED_KEY)).toBeUndefined();
      expect(pageIDs(b.store, ["p1", "p2", "p3", "p4"])).toEqual(["p1", "p3", "p4"]);
    });

    it("ein Eintrag ohne erkennbaren Schlüssel: nichts wird gelöscht, die Sitzung wiederholt den Voll-Pull nicht endlos", async () => {
      const { server, b } = await behindCompaction();
      const broken = tamper(server, (path, reply) => {
        if (path !== "/sync/v2/pull") return;
        const page = reply.body as { records: unknown[] };
        page.records = page.records.map((r) => ((r as { data: { id: string } }).data.id === "p1" ? { kind: "block", data: "kaputt" } : r));
      });
      const c = client(b, server, { fetch: broken });
      expect((await c.syncOnce()).fullPull).toBe(true);
      expect(pageIDs(b.store, ["p1", "p2", "p3", "p4"])).toEqual(["p1", "p2", "p3", "p4"]); // auch p2 bleibt: keine Löschung auf Verdacht
      expect(b.persistence.meta(FULL_PULL_OWED_KEY)).toBe("1");
      expect((await c.syncOnce()).fullPull).toBe(false); // dieselbe Sitzung: kein Voll-Pull in jeder Runde
      // Neustart mit lesbarer Antwort: der geschuldete Voll-Pull läuft und räumt p2 ab.
      const restarted = device(b.db);
      expect((await client(restarted, server).syncOnce()).fullPull).toBe(true);
      expect(pageIDs(restarted.store, ["p1", "p2", "p3", "p4"])).toEqual(["p1", "p3", "p4"]);
      expect(restarted.persistence.meta(FULL_PULL_OWED_KEY)).toBeUndefined();
    });

    it("eine Seite ohne Record-Liste (halbe Antwort) bricht die Runde ab: nichts gelöscht, Cursor unverändert", async () => {
      const { server, b } = await behindCompaction();
      const before = b.persistence.metaInt(PULLED_KEY);
      for (const records of [null, { not: "a list" }, "text", 5]) {
        const half = tamper(server, (path, reply) => {
          if (path === "/sync/v2/pull") (reply.body as { records: unknown }).records = records;
        });
        await expect(client(b, server, { fetch: half }).syncOnce()).rejects.toThrow(/pull/);
        expect(pageIDs(b.store, ["p1", "p2", "p3"])).toEqual(["p1", "p2", "p3"]);
        expect(b.persistence.metaInt(PULLED_KEY)).toBe(before);
      }
    });

    it("bricht die Verbindung mitten im Voll-Pull ab, bleibt alles stehen; der nächste Versuch holt ihn ganz nach", async () => {
      const { server, b } = await behindCompaction();
      const before = b.persistence.metaInt(PULLED_KEY);
      let pulls = 0;
      const flaky = tamper(server, (path) => {
        if (path === "/sync/v2/pull" && ++pulls === 2) throw new TypeError("fetch failed");
      });
      await expect(client(b, server, { fetch: flaky, pageSize: 2 }).syncOnce()).rejects.toThrow("fetch failed");
      expect(pageIDs(b.store, ["p1", "p2", "p3"])).toEqual(["p1", "p2", "p3"]);
      expect(b.persistence.metaInt(PULLED_KEY)).toBe(before);
      expect((await client(b, server, { pageSize: 2 }).syncOnce()).fullPull).toBe(true);
      expect(pageIDs(b.store, ["p1", "p2", "p3", "p4"])).toEqual(["p1", "p3", "p4"]);
    });
  });

  describe("2 · beim Push fehlende Records", () => {
    /** Eine Zeile, die diese Version nicht lesen kann, mit einer lokalen, noch nicht gepushten Änderung. */
    const addUnreadable = (d: Device, id: string) => {
      d.db.run("INSERT INTO records VALUES('block', ?, ?)", [id, new TextEncoder().encode(JSON.stringify({ id, type: 7 }))]);
      d.db.run("INSERT INTO changes(kind, id, deleted, local) VALUES('block', ?, 0, 1)", [id]);
    };
    /** „Nach dem Update“: dieselbe Zeile ist jetzt lesbar (das Change-Log bleibt, wie es ist). */
    const makeReadable = (d: Device, id: string, text = id) =>
      d.db.run("UPDATE records SET data = ? WHERE kind = 'block' AND id = ?", [new TextEncoder().encode(JSON.stringify(block(id, text, 5).data)), id]);
    const deferred = (d: Device) => JSON.parse(d.persistence.meta(PUSH_DEFERRED_KEY) ?? "[]") as string[];

    it("does not advance past an unreadable change when the deferred queue is full", async () => {
      const server = newServer();
      const d = device();
      d.db.run("BEGIN");
      for (let i = 0; i <= 10_000; i++) addUnreadable(d, "future" + i);
      d.db.run("COMMIT");
      const c = client(d, server, { pageSize: 1000 });
      await c.syncNow();
      expect(d.persistence.metaInt(PUSHED_KEY)).toBeLessThan(d.persistence.maxSeq());
      expect(c.lastError).toMatch(/unreadable/);
    });

    it("unbekanntes Format: bleibt vorgemerkt, hält nichts auf – und geht nach dem Update (und einem Neustart) doch raus", async () => {
      const path = join(mkdtempSync(join(tmpdir(), "based-int-")), "based.sqlite");
      const server = newServer();
      let d = device(openNodeDatabase(path));
      createPage(d.store, "before");
      addUnreadable(d, "future");
      d = device(d.db);
      createPage(d.store, "after");
      const first = await client(d, server).syncOnce();
      expect(first.pushed).toBe(2);
      expect(server.keys()).toEqual(expect.arrayContaining(["block:before", "block:after"]));
      expect(server.keys()).not.toContain("block:future");
      expect(deferred(d)).toEqual(["block:future"]);
      // Keine Schleife: weitere Runden pushen nichts und fragen den Server nicht nach der Zeile.
      const pushes = () => server.requests.filter((r) => r === "POST /sync/v2/push").length;
      const n = pushes();
      for (let i = 0; i < 3; i++) expect((await client(d, server).syncOnce()).pushed).toBe(0);
      expect(pushes()).toBe(n);
      expect(deferred(d)).toEqual(["block:future"]);
      // Update: die Zeile ist lesbar. Neustart (neue Datei-Verbindung, neuer Client) – sie wird nachgereicht, einmal.
      makeReadable(d, "future", "Now readable");
      d.db.close();
      d = device(openNodeDatabase(path));
      expect((await client(d, server).syncOnce()).pushed).toBe(1);
      expect(server.store.blocks.get("future")?.text).toBe("Now readable");
      expect(deferred(d)).toEqual([]);
      expect((await client(d, server).syncOnce()).pushed).toBe(0);
    });

    it("Laden nach Bedarf: ein Record, der nur in der Datei liegt, wird gepusht (kein Vormerken)", async () => {
      const path = join(mkdtempSync(join(tmpdir(), "based-int-")), "based.sqlite");
      const server = newServer();
      const first = device(openNodeDatabase(path));
      createPage(first.store, "page");
      first.store.transact("Text", (tx) => tx.put({ kind: "block", data: { id: "para", type: "text", parent: "b:page", sk: "a0", text: "nur in der Datei", createdAt: 0, updatedAt: 0, stamp: { millis: 2, counter: 0, node: "x" } } }));
      first.db.close();
      const lazy = { ...openWorkspace(openNodeDatabase(path), { propertyRecords, lazy: true }) };
      expect(lazy.store.blocks.peek("para")).toBeUndefined(); // Inhaltsblock: nicht im Speicher
      const r = await new SyncClient(lazy.store, lazy.persistence, { baseURL: "https://based.test", token: server.token, fetch: server.fetch }).syncOnce();
      expect(r.pushed).toBe(2);
      expect(server.store.blocks.get("para")?.text).toBe("nur in der Datei");
      expect(lazy.persistence.meta(PUSH_DEFERRED_KEY)).toBeUndefined();
    });

    it("neuere Änderung desselben Schlüssels während des Pushs: der Cursor bleibt davor stehen, die nächste Runde reicht sie nach", async () => {
      const server = newServer();
      const d = device();
      createPage(d.store, "p", "v1");
      let edited = false;
      const slow = tamper(server, (path) => {
        if (path === "/sync/v2/push" && !edited) { edited = true; setText(d.store, "p", "v2"); }
      });
      await client(d, server, { fetch: slow }).syncOnce();
      expect(d.store.blocks.get("p")?.text).toBe("v2");
      // Der Log-Eintrag der neuen Änderung liegt hinter dem Cursor: nicht übersprungen.
      expect(d.persistence.change("block:p" as RecordKeyString)?.seq).toBeGreaterThan(d.persistence.metaInt(PUSHED_KEY) - 1);
      await client(d, server).syncOnce();
      expect(server.store.blocks.get("p")?.text).toBe("v2");
      expect(d.persistence.metaInt(PUSHED_KEY)).toBe(d.persistence.maxSeq());
    });

    it("vom Server erzwungene Kopie (rejected/restamped) überschreibt keine Änderung, die während des Pushs entstand", async () => {
      for (const field of ["rejected", "restamped"]) {
        const server = newServer();
        const d = device();
        createPage(d.store, "p", "v1");
        let first = true;
        const forcing = tamper(server, (path, reply) => {
          if (path !== "/sync/v2/push" || !first) return;
          first = false;
          setText(d.store, "p", "typed during the push");
          const body = reply.body as Record<string, unknown>;
          body.newer = [server.store.record("block:p")];
          body[field] = [{ kind: "block", id: "p" }];
        });
        await client(d, server, { fetch: forcing }).syncOnce();
        expect(d.store.blocks.get("p")?.text, field).toBe("typed during the push");
        await client(d, server).syncOnce(); // die nächste Runde bringt die Änderung zum Server
        expect(server.store.blocks.get("p")?.text, field).toBe("typed during the push");
      }
    });

    it("Gegenbeispiel: ohne neue lokale Änderung gilt die erzwungene Server-Kopie weiter", async () => {
      const server = newServer();
      const d = device();
      createPage(d.store, "p", "mine");
      const serverCopy = block("p", "server says", 0);
      const forcing = tamper(server, (path, reply) => {
        // Der Test-Server kennt keine Freigaben: seine Antwort wird so umgeschrieben, als hätte er abgelehnt.
        if (path === "/sync/v2/pull") (reply.body as { records: unknown[] }).records = [];
        if (path !== "/sync/v2/push") return;
        const body = reply.body as Record<string, unknown>;
        body.newer = [serverCopy];
        body.rejected = [{ kind: "block", id: "p" }];
      });
      await client(d, server, { fetch: forcing }).syncOnce();
      expect(d.store.blocks.get("p")?.text).toBe("server says");
    });

    it("vorgemerkt, dann gelöscht oder vom Server ersetzt: die Vormerkung verschwindet, die Löschung geht als Tombstone raus", async () => {
      const server = newServer();
      let d = device();
      addUnreadable(d, "gone");
      addUnreadable(d, "replaced");
      // Älter als das, was das andere Gerät gleich schreibt – nur dann darf der Server-Stand die Zeile ersetzen (Abschnitt 7).
      d.db.run("UPDATE records SET data = ? WHERE id = 'replaced'", [new TextEncoder().encode(JSON.stringify({ id: "replaced", type: 7, stamp: { millis: 1, counter: 0, node: "old" } }))]);
      d = device(d.db);
      await client(d, server).syncOnce();
      expect(deferred(d).sort()).toEqual(["block:gone", "block:replaced"]);
      // „gone“: nach dem Update lesbar und sofort endgültig gelöscht (neuer Log-Eintrag hinter dem Cursor).
      makeReadable(d, "gone");
      d = device(d.db);
      deleteForever(d.store, "gone");
      // „replaced“: ein anderes Gerät hat denselben Schlüssel inzwischen geschrieben.
      const other = device();
      other.store.transact("x", (tx) => tx.put(block("replaced", "from the other device", 9)));
      await client(other, server).syncOnce();
      const r = await client(d, server).syncOnce();
      expect(r.pushed).toBe(1); // nur die Löschung
      expect(deferred(d)).toEqual(["block:replaced"]); // kam erst im Pull dieser Runde an
      expect((await client(d, server).syncOnce()).pushed).toBe(0);
      expect(deferred(d)).toEqual([]);
      expect(d.store.blocks.get("replaced")?.text).toBe("from the other device");
      expect(server.store.blocks.get("replaced")?.text).toBe("from the other device");
      expect(server.store.blocks.get("gone")).toBeUndefined();
      // Seit 24.12.2026 merkt sich der Server auch Löschungen von etwas, das er nie hatte (deletion-order.test.ts).
      expect(server.persistence.tombstone("block:gone" as RecordKeyString)).toBeDefined();
    });

    it("scheitert der Push, bleibt der Cursor stehen und nach dem Neustart geht alles noch einmal raus (offline bearbeitet)", async () => {
      const path = join(mkdtempSync(join(tmpdir(), "based-int-")), "based.sqlite");
      const server = newServer();
      let d = device(openNodeDatabase(path));
      createPage(d.store, "offline-1");
      createDatabase(d.store, { parent: "w", title: "Offline DB" });
      server.offline = true;
      await expect(client(d, server).syncOnce()).rejects.toThrow();
      expect(d.persistence.metaInt(PUSHED_KEY)).toBe(0);
      setText(d.store, "offline-1", "edited offline");
      d.db.close();
      d = device(openNodeDatabase(path));
      server.offline = false;
      await client(d, server).syncOnce();
      const other = device();
      await client(other, server).syncOnce();
      expect(other.store.blocks.get("offline-1")?.text).toBe("edited offline");
      expect(snapshot(other.store)).toEqual(snapshot(d.store));
    });
  });

  describe("3 · Stop und Serverwechsel", () => {
    it("Antwort eines Pulls kommt nach stop(): Store, Cursor, Status und Fehlerfeld bleiben, wie sie waren", async () => {
      const server = newServer();
      const a = device(), b = device();
      createPage(a.store, "late");
      await client(a, server).syncOnce();
      const g = gate();
      const statuses: string[] = [];
      const c = client(b, server, { fetch: tamper(server, async (path) => { if (path === "/sync/v2/pull") await g.wait(); }), onStatus: (s) => statuses.push(s) });
      const round = c.syncNow();
      await g.reached;
      c.stop();
      g.open();
      await round;
      expect(b.store.blocks.get("late")).toBeUndefined();
      expect(b.persistence.metaInt(PULLED_KEY)).toBe(0);
      expect(statuses).toEqual([]);
      expect(c.lastError).toBeUndefined();
      expect(c.lastSync).toBeUndefined();
    });

    it("Antwort eines Pushs kommt nach stop(): `newer` wird nicht eingespielt, der Push-Cursor bleibt (später noch einmal)", async () => {
      const server = newServer();
      const a = device(), b = device();
      createPage(b.store, "p", "mine, older");
      a.store.clock.wallClock = () => Date.now() + 60_000; // A schreibt (nach seiner Uhr) später
      createPage(a.store, "p", "server is newer");
      await client(a, server).syncOnce();
      const g = gate();
      const c = client(b, server, { fetch: tamper(server, async (path) => { if (path === "/sync/v2/push") await g.wait(); }) });
      const round = c.syncOnce();
      await g.reached;
      c.stop();
      g.open();
      await expect(round).rejects.toBeInstanceOf(SyncStoppedError);
      expect(b.store.blocks.get("p")?.text).toBe("mine, older");
      expect(b.persistence.metaInt(PUSHED_KEY)).toBe(0);
      // Die nächste Sitzung holt es nach.
      await client(b, server).syncOnce();
      expect(b.store.blocks.get("p")?.text).toBe("server is newer");
    });

    it("eine verspätete Antwort stellt die Uhr nicht mehr um", async () => {
      const server = newServer();
      const d = device();
      const g = gate();
      const skews: (number | undefined)[] = [];
      const wall = d.store.clock.wallClock;
      const farOff = tamper(server, async (path, reply) => {
        if (path !== "/sync/v2/info") return;
        await g.wait();
        return { ...reply, headers: { date: new Date(Date.now() + 3 * 3_600_000).toUTCString() } };
      });
      const c = client(d, server, { fetch: farOff, onClockSkew: (s) => skews.push(s) });
      const round = c.syncNow();
      await g.reached;
      c.stop();
      g.open();
      await round;
      expect(skews).toEqual([]);
      expect(c.clockSkew).toBeUndefined();
      expect(d.store.clock.wallClock).toBe(wall);
    });

    it("Serverwechsel auf demselben Store: die alte Sitzung schreibt nichts mehr, die neue synct vollständig", async () => {
      const oldServer = newServer(), newer = newServer();
      const seedOld = device(), seedNew = device();
      createPage(seedOld.store, "only-on-old");
      await client(seedOld, oldServer).syncOnce();
      createPage(seedNew.store, "only-on-new");
      await client(seedNew, newer).syncOnce();
      const d = device();
      createPage(d.store, "mine");
      const g = gate();
      const oldStatuses: string[] = [];
      const first = client(d, oldServer, { baseURL: "https://old.test", fetch: tamper(oldServer, async (path) => { if (path === "/sync/v2/pull") await g.wait(); }), onStatus: (s) => oldStatuses.push(s) });
      const round = first.syncNow();
      await g.reached;
      first.stop(); // wie StoreHost.startSync beim Wechsel
      const second = client(d, newer, { baseURL: "https://new.test" });
      second.approveServerChange(); // der Nutzer hat dem Wechsel zugestimmt
      await second.syncOnce();
      const cursor = d.persistence.metaInt(PULLED_KEY);
      g.open();
      await round;
      expect(d.store.blocks.get("only-on-old")).toBeUndefined();
      expect(d.store.blocks.get("only-on-new")).toBeDefined();
      expect(d.persistence.metaInt(PULLED_KEY)).toBe(cursor);
      expect(oldStatuses).toEqual([]);
      // Der neue Server hat alles Eigene dieses Geräts bekommen, obwohl es schon an den alten gepusht war.
      expect(newer.store.blocks.get("mine")).toBeDefined();
      expect(d.persistence.meta(SERVER_KEY)).toBe("https://new.test");
    });

    it("Serverwechsel ohne Zustimmung: nichts geht an den neuen Server, nichts kommt von ihm, die Cursor bleiben", async () => {
      const oldServer = newServer(), other = newServer();
      const d = device();
      for (const id of ["p1", "p2", "p3"]) createPage(d.store, id);
      await client(d, oldServer, { baseURL: "https://old.test" }).syncOnce();
      createPage(d.store, "unpushed");
      const seed = device();
      createPage(seed.store, "theirs");
      await client(seed, other).syncOnce();
      other.oldestSeq = 1_000; // ohne Schutz: Voll-Pull gegen den falschen Server
      const cursors = [d.persistence.metaInt(PUSHED_KEY), d.persistence.metaInt(PULLED_KEY)];
      const before = other.requests.length;
      const statuses: string[] = [];
      const changes: unknown[] = [];
      const c = client(d, other, { baseURL: "https://other.test", onStatus: (s) => statuses.push(s), onServerChange: (ch) => changes.push(ch) });
      expect(pendingServerChange(d.persistence, "https://other.test")).toEqual({ from: "https://old.test", to: "https://other.test", reason: "address" });
      await expect(c.syncOnce()).rejects.toBeInstanceOf(SyncServerChangeError);
      await c.syncNow();
      // Nur `info` wurde gefragt – kein Push, kein Pull.
      expect(other.requests.slice(before).filter((r) => !r.endsWith("/sync/v2/info"))).toEqual([]);
      expect(other.keys()).not.toContain("block:p1");
      expect(pageIDs(d.store, ["p1", "p2", "p3", "unpushed", "theirs"])).toEqual(["p1", "p2", "p3", "unpushed"]);
      expect([d.persistence.metaInt(PUSHED_KEY), d.persistence.metaInt(PULLED_KEY)]).toEqual(cursors);
      expect(d.persistence.meta(SERVER_KEY)).toBe("https://old.test");
      expect(statuses.at(-1)).toBe(SERVER_CHANGE_PAUSED);
      expect(c.serverChange).toEqual({ from: "https://old.test", to: "https://other.test", reason: "address" });
      expect(changes.at(-1)).toEqual(c.serverChange);
      // Ablehnen heißt: zurück zum alten Server. Dort geht es weiter, als wäre nichts gewesen.
      const back = await client(d, oldServer, { baseURL: "https://old.test" }).syncOnce();
      expect(back.pushed).toBe(1);
      expect(oldServer.keys()).toContain("block:unpushed");
    });

    it("Serverwechsel mit Zustimmung: gilt genau für diese Adresse und genau einmal; dann wird zusammengeführt, nichts gelöscht", async () => {
      const oldServer = newServer(), other = newServer(), third = newServer();
      const d = device();
      for (const id of ["p1", "p2", "p3"]) createPage(d.store, id);
      await client(d, oldServer, { baseURL: "https://old.test" }).syncOnce();
      const seed = device();
      createPage(seed.store, "theirs");
      await client(seed, other).syncOnce();
      other.oldestSeq = 1_000;
      // Zustimmung für eine andere Adresse zählt nicht.
      approveServerChange(d.persistence, "https://third.test");
      await expect(client(d, other, { baseURL: "https://other.test" }).syncOnce()).rejects.toBeInstanceOf(SyncServerChangeError);
      approveServerChange(d.persistence, "https://other.test/");
      const r = await client(d, other, { baseURL: "https://other.test" }).syncOnce();
      expect(r.fullPull).toBe(false);
      expect(pageIDs(d.store, ["p1", "p2", "p3", "theirs"])).toEqual(["p1", "p2", "p3", "theirs"]);
      expect(other.keys()).toEqual(expect.arrayContaining(["block:p1", "block:p2", "block:p3"]));
      expect(d.persistence.meta(SERVER_KEY)).toBe("https://other.test");
      expect(d.persistence.meta(SERVER_CONSENT_KEY)).toBeUndefined(); // verbraucht
      // Gegenbeispiel: derselbe Server noch einmal – die Cursor bleiben, nichts wird neu gepusht.
      expect((await client(d, other, { baseURL: "https://other.test/" }).syncOnce()).pushed).toBe(0);
      // Der nächste Wechsel fragt wieder.
      await expect(client(d, third, { baseURL: "https://third.test" }).syncOnce()).rejects.toBeInstanceOf(SyncServerChangeError);
      expect(third.keys()).not.toContain("block:p1");
    });

    it("erste Verbindung überhaupt und Dateien von vor dieser Regel: keine Rückfrage", async () => {
      const server = newServer();
      const fresh = device();
      createPage(fresh.store, "p");
      expect(pendingServerChange(fresh.persistence, "https://first.test")).toBeUndefined();
      await client(fresh, server, { baseURL: "https://first.test" }).syncOnce();
      expect(fresh.persistence.meta(SERVER_KEY)).toBe("https://first.test");
      // Eine Datei, die schon synchronisiert hat, aber noch keine Bindung kennt: übernimmt die Adresse, Cursor bleiben.
      const old = device();
      createPage(old.store, "q");
      await client(old, server, { baseURL: "https://first.test" }).syncOnce();
      old.persistence.setMeta(SERVER_KEY, undefined);
      const cursor = old.persistence.metaInt(PULLED_KEY);
      expect((await client(old, server, { baseURL: "https://first.test" }).syncOnce()).pushed).toBe(0);
      expect(old.persistence.metaInt(PULLED_KEY)).toBe(cursor);
    });

    it("start() nach stop(): genau eine Lauschschleife, die Sitzung synct wieder", async () => {
      const server = newServer();
      const a = device(), b = device();
      const c = client(b, server);
      const timing = { intervalMs: 60_000, pushDelayMs: 10, waitTimeoutSeconds: 1 };
      c.start(timing);
      c.stop();
      c.start(timing);
      try {
        await new Promise((r) => setTimeout(r, 80));
        const waits = () => server.requests.filter((r) => r === "GET /sync/v2/wait").length;
        const before = waits();
        createPage(a.store, "live");
        await client(a, server).syncOnce();
        await expect.poll(() => b.store.blocks.get("live") !== undefined, { timeout: 3000 }).toBe(true);
        await new Promise((r) => setTimeout(r, 100));
        // Eine Schleife fragt nach der Änderung einmal neu; zwei Schleifen fragten doppelt.
        expect(waits() - before).toBeLessThanOrEqual(2);
      } finally {
        c.stop();
      }
    });
  });

  describe("5 · Pull-Cursor", () => {
    async function withRemoteChange() {
      const server = newServer();
      const a = device(), b = device();
      createPage(a.store, "p1");
      await client(a, server).syncOnce();
      await client(b, server).syncOnce();
      createPage(a.store, "p2");
      await client(a, server).syncOnce();
      return { server, b, cursor: b.persistence.metaInt(PULLED_KEY) };
    }

    it.each([
      ["keine Zahl", "12"], ["NaN", null], ["negativ", -1], ["gebrochen", 2.5], ["zu groß", 2 ** 60],
    ])("ungültiges next (%s): Fehler, Cursor bleibt, nichts eingespielt", async (_name, next) => {
      const { server, b, cursor } = await withRemoteChange();
      const bad = tamper(server, (path, reply) => { if (path === "/sync/v2/pull") (reply.body as { next: unknown }).next = next; });
      await expect(client(b, server, { fetch: bad }).syncOnce()).rejects.toThrow(/next/);
      expect(b.persistence.metaInt(PULLED_KEY)).toBe(cursor);
      expect(b.store.blocks.get("p2")).toBeUndefined();
      // Der Fehler ist sichtbar, und eine spätere Runde mit gesunder Antwort holt alles nach.
      const c = client(b, server, { fetch: bad });
      await c.syncNow();
      expect(c.lastError).toMatch(/next/);
      await client(b, server).syncOnce();
      expect(b.store.blocks.get("p2")).toBeDefined();
    });

    it("stehender Cursor mit more = true: die Runde endet mit einem Fehler statt endlos zu fragen", async () => {
      const { server, b, cursor } = await withRemoteChange();
      let pulls = 0;
      const stuck = tamper(server, (path, reply, url) => {
        if (path !== "/sync/v2/pull") return;
        pulls += 1;
        if (pulls > 20) throw new Error("test: client keeps asking");
        const page = reply.body as { next: number; more: boolean };
        page.next = Number(url.searchParams.get("after"));
        page.more = true;
      });
      await expect(client(b, server, { fetch: stuck }).syncOnce()).rejects.toThrow(/did not advance/);
      expect(pulls).toBe(1);
      expect(b.persistence.metaInt(PULLED_KEY)).toBe(cursor);
    });

    it("rückwärts laufender Cursor: Fehler, der gespeicherte Cursor geht nie zurück", async () => {
      const { server, b, cursor } = await withRemoteChange();
      const back = tamper(server, (path, reply) => { if (path === "/sync/v2/pull") (reply.body as { next: number }).next = cursor - 1; });
      await expect(client(b, server, { fetch: back }).syncOnce()).rejects.toThrow(/backwards/);
      expect(b.persistence.metaInt(PULLED_KEY)).toBe(cursor);
    });

    it("Gegenbeispiel: mehrere Seiten mit wachsendem Cursor laufen durch (auch Seitengröße 1)", async () => {
      const server = newServer();
      const a = device(), b = device();
      for (let i = 0; i < 7; i++) createPage(a.store, `p${i}`);
      createDatabase(a.store, { parent: "w", title: "DB" });
      await client(a, server).syncOnce();
      await client(b, server, { pageSize: 1 }).syncOnce();
      expect(snapshot(b.store)).toEqual(snapshot(a.store));
    });

    it("oberste Server-Änderung war ein abgeräumter Tombstone: ein Voll-Pull genügt (keine Voll-Pull-Schleife)", async () => {
      const server = newServer();
      const a = device(), b = device();
      for (const id of ["p1", "p2"]) createPage(a.store, id);
      await client(a, server).syncOnce();
      await client(b, server).syncOnce();
      createPage(a.store, "p3");
      deleteForever(a.store, "p2"); // die jüngste Änderung des Servers ist eine Löschung …
      await client(a, server).syncOnce();
      server.compactTombstones(); // … und die räumt er ab: oldestSeq liegt über der höchsten verbliebenen Nummer
      expect(server.oldestSeq).toBeGreaterThan(server.persistence.maxSeq());
      const c = client(b, server);
      expect((await c.syncOnce()).fullPull).toBe(true);
      expect(pageIDs(b.store, ["p1", "p2", "p3"])).toEqual(["p1", "p3"]);
      expect((await c.syncOnce()).fullPull).toBe(false);
      expect((await client(b, server).syncOnce()).fullPull).toBe(false);
      // Spätere Änderungen kommen weiter an (ihre Nummern liegen über oldestSeq).
      createPage(a.store, "p4");
      await client(a, server).syncOnce();
      await client(b, server).syncOnce();
      expect(b.store.blocks.get("p4")).toBeDefined();
    });

    it("a missing info response cannot bypass a pending restore decision, even after restart", async () => {
      const d = device();
      const original = newServer();
      createPage(d.store, "local");
      await client(d, original).syncOnce();
      const restored = newServer();
      const c = client(d, restored);
      await expect(c.syncOnce()).rejects.toBeInstanceOf(SyncServerChangeError);
      createPage(d.store, "not-approved");
      const unavailable = tamper(restored, (path) => {
        if (path === "/sync/v2/info") return { status: 503, body: "unavailable" };
      });
      const restarted = client(d, restored, { fetch: unavailable });
      await restarted.syncNow();
      expect(restored.keys()).not.toContain("block:not-approved");
      expect(restarted.serverChange?.reason).toBe("behind");
    });

    it("Server steht hinter dem Cursor (aus einer Sicherung zurückgespielt): erst nach Zustimmung geht alles Eigene erneut hin", async () => {
      const server = newServer();
      const d = device();
      for (const id of ["p1", "p2", "p3"]) createPage(d.store, id);
      await client(d, server, { baseURL: "https://same.test" }).syncOnce();
      // Derselbe Server (gleiche Adresse), aber mit einem älteren, leeren Stand.
      const restored = newServer();
      const c = client(d, restored, { baseURL: "https://same.test" });
      await expect(c.syncOnce()).rejects.toBeInstanceOf(SyncServerChangeError);
      expect(c.serverChange).toMatchObject({ to: "https://same.test", reason: "behind" });
      expect(restored.keys()).not.toContain("block:p1");
      expect(pageIDs(d.store, ["p1", "p2", "p3"])).toEqual(["p1", "p2", "p3"]);
      c.approveServerChange();
      const r = await c.syncOnce();
      expect(r.pushed).toBe(3);
      expect(c.serverChange).toBeUndefined();
      expect(restored.keys()).toEqual(expect.arrayContaining(["block:p1", "block:p2", "block:p3"]));
      // Gegenbeispiel: danach ist Ruhe, und eine liegen gebliebene Zustimmung gibt es nicht.
      expect((await client(d, restored, { baseURL: "https://same.test" }).syncOnce()).pushed).toBe(0);
      expect(d.persistence.meta(SERVER_CONSENT_KEY)).toBeUndefined();
    });

    it("eine Zustimmung, die nicht gebraucht wurde, verfällt (sie erlaubt keinen späteren Wechsel)", async () => {
      const server = newServer();
      const d = device();
      createPage(d.store, "p");
      await client(d, server, { baseURL: "https://same.test" }).syncOnce();
      approveServerChange(d.persistence, "https://same.test");
      await client(d, server, { baseURL: "https://same.test" }).syncOnce();
      expect(d.persistence.meta(SERVER_CONSENT_KEY)).toBeUndefined();
    });
  });

  describe("6 · im Pull Unlesbares nachholen", () => {
    const ranges = (d: Device) => JSON.parse(d.persistence.meta(PULL_SKIPPED_KEY) ?? "[]") as { after: number; next: number }[];
    const pulls = (server: FakeServer) => server.requests.filter((r) => r === "GET /sync/v2/pull").length;
    /** Ein Gerät, das `p2` vom Server nur in einer Form bekommt, die es (noch) nicht lesen kann. */
    async function skipped() {
      const server = newServer();
      const a = device(), b = device();
      createPage(a.store, "p1");
      await client(a, server).syncOnce();
      await client(b, server).syncOnce();
      createPage(a.store, "p2", "from the newer app");
      createPage(a.store, "p3");
      await client(a, server).syncOnce();
      const future = tamper(server, (path, reply) => {
        if (path !== "/sync/v2/pull") return;
        const page = reply.body as { records: { kind: string; data: { id: string } }[] };
        page.records = page.records.map((r) => (r.data.id === "p2" ? { kind: "block", data: { id: "p2", type: 7 } as never } : r));
      });
      return { server, a, b, future };
    }

    it("übersprungen heißt gemerkt: nach dem Update (neue Sitzung) kommt der Record an, ohne dass er sich ändern muss", async () => {
      const { server, b, future } = await skipped();
      const old = client(b, server, { fetch: future });
      await old.syncOnce();
      expect(pageIDs(b.store, ["p1", "p2", "p3"])).toEqual(["p1", "p3"]);
      expect(ranges(b)).toHaveLength(1);
      // Dieselbe Sitzung fragt nicht in jeder Runde nach.
      const n = pulls(server);
      await old.syncOnce();
      await old.syncOnce();
      expect(pulls(server)).toBe(n + 2);
      // Update: neue Sitzung, die Antwort ist lesbar.
      const r = await client(b, server).syncOnce();
      expect(b.store.blocks.get("p2")?.text).toBe("from the newer app");
      expect(r.received).toBeGreaterThan(0);
      expect(ranges(b)).toEqual([]);
      const m = pulls(server);
      await client(b, server).syncOnce();
      expect(pulls(server)).toBe(m + 1); // nichts mehr nachzuholen
    });

    it("bleibt der Record unlesbar, bleibt er gemerkt: ein Versuch je Sitzung, auch über einen Neustart der Datei", async () => {
      const { server, b, future } = await skipped();
      await client(b, server, { fetch: future }).syncOnce();
      const first = ranges(b);
      const again = device(b.db);
      const c = client(again, server, { fetch: future });
      const n = pulls(server);
      await c.syncOnce();
      expect(pulls(server)).toBe(n + 2); // der normale Pull und einmal der gemerkte Bereich
      await c.syncOnce();
      expect(pulls(server)).toBe(n + 3);
      expect(ranges(again)).toEqual(first);
      expect(again.store.blocks.get("p2")).toBeUndefined();
    });

    it("Nachholen überschreibt nichts Neueres: eine lokale Änderung an einem Nachbarn im selben Bereich bleibt", async () => {
      const { server, b, future } = await skipped();
      await client(b, server, { fetch: future }).syncOnce();
      b.store.setText("p3", "edited here afterwards");
      await client(b, server).syncOnce();
      expect(b.store.blocks.get("p2")).toBeDefined();
      expect(b.store.blocks.get("p3")?.text).toBe("edited here afterwards");
      expect(server.store.blocks.get("p3")?.text).toBe("edited here afterwards");
    });

    it("der Server meldet selbst Unlesbares (`unreadable`, `incomplete`): gemerkt und später nachgeholt", async () => {
      for (const field of ["unreadable", "incomplete"]) {
        const server = newServer();
        const a = device(), b = device();
        createPage(a.store, "p1");
        await client(a, server).syncOnce();
        await client(b, server).syncOnce();
        createPage(a.store, "p2");
        await client(a, server).syncOnce();
        // Der Server kann p2 (noch) nicht lesen: er lässt es aus und sagt das dazu.
        const serverCannot = tamper(server, (path, reply) => {
          if (path !== "/sync/v2/pull") return;
          const page = reply.body as Record<string, unknown> & { records: { data: { id: string } }[] };
          const had = page.records.length;
          page.records = page.records.filter((r) => r.data.id !== "p2");
          if (page.records.length === had) return;
          if (field === "unreadable") page.unreadable = [{ kind: "block", id: "p2" }];
          else page.incomplete = true;
        });
        await client(b, server, { fetch: serverCannot }).syncOnce();
        expect(b.store.blocks.get("p2"), field).toBeUndefined();
        expect(ranges(b), field).toHaveLength(1);
        await client(b, server).syncOnce(); // der Server ist aktualisiert
        expect(b.store.blocks.get("p2"), field).toBeDefined();
        expect(ranges(b), field).toEqual([]);
      }
    });

    it("Voll-Pull: vom Server gemeldete Schlüssel schützen die lokale Kopie, `incomplete` verhindert jede Löschung", async () => {
      for (const field of ["unreadable", "incomplete"]) {
        const { server, b } = await behindCompaction();
        const serverCannot = tamper(server, (path, reply) => {
          if (path !== "/sync/v2/pull") return;
          const page = reply.body as Record<string, unknown> & { records: { data: { id: string } }[] };
          const had = page.records.length;
          page.records = page.records.filter((r) => r.data.id !== "p1");
          if (page.records.length === had) return;
          if (field === "unreadable") page.unreadable = [{ kind: "block", id: "p1" }];
          else page.incomplete = true;
        });
        const r = await client(b, server, { fetch: serverCannot }).syncOnce();
        expect(r.fullPull).toBe(true);
        expect(pageIDs(b.store, ["p1", "p2", "p3", "p4"]), field).toEqual(field === "unreadable" ? ["p1", "p3", "p4"] : ["p1", "p2", "p3", "p4"]);
        expect(b.persistence.meta(FULL_PULL_OWED_KEY), field).toBe("1");
      }
    });
  });

  describe("7 · lokal unlesbare, ungepushte Zeile gegen den Stand des Servers", () => {
    const raw = (d: Device, id: string) => new TextDecoder().decode(d.db.all("SELECT data FROM records WHERE kind = 'block' AND id = ?", [id])[0]!.data as Uint8Array);
    /** Eine lokale, ungepushte Änderung in einer Form, die diese Version nicht lesen kann; `millis`: ihr Stempel. */
    const addFuture = (d: Device, id: string, millis: number | undefined) => {
      const data = { id, type: 7, text: "written by the newer app", ...(millis === undefined ? {} : { stamp: { millis, counter: 0, node: "newer" } }) };
      d.db.run("INSERT INTO records VALUES('block', ?, ?)", [id, new TextEncoder().encode(JSON.stringify(data))]);
      d.db.run("INSERT INTO changes(kind, id, deleted, local) VALUES('block', ?, 0, 1)", [id]);
    };
    /** Ein anderes Gerät hat denselben Schlüssel mit Stempel `millis` zum Server gebracht. */
    async function serverHas(server: FakeServer, id: string, millis: number) {
      const other = device();
      other.store.applyRemote([block(id, "server version", millis)]);
      other.db.run("UPDATE changes SET local = 1 WHERE id = ?", [id]);
      await client(other, server).syncOnce();
      expect(server.store.blocks.get(id)?.text).toBe("server version");
    }

    it("der Server hat einen älteren Stand: die lokale Zeile bleibt unangetastet und gewinnt nach dem Update", async () => {
      const server = newServer();
      let d = device();
      addFuture(d, "x", 5_000);
      d = device(d.db);
      const before = raw(d, "x");
      await serverHas(server, "x", 1_000);
      await client(d, server).syncOnce();
      expect(raw(d, "x")).toBe(before);
      expect(d.persistence.change("block:x" as RecordKeyString)?.local).toBe(true);
      // Update: die Zeile ist lesbar (hier: in die heutige Form gebracht, Stempel unverändert) und geht hinaus.
      d.db.run("UPDATE records SET data = ? WHERE id = 'x'", [new TextEncoder().encode(JSON.stringify({ ...block("x", "written by the newer app", 5_000).data }))]);
      d = device(d.db);
      await client(d, server).syncOnce();
      expect(server.store.blocks.get("x")?.text).toBe("written by the newer app");
      expect(d.store.blocks.get("x")?.text).toBe("written by the newer app");
    });

    it("Stempel der lokalen Zeile nicht erkennbar: im Zweifel bleibt sie, der Server-Stand wird später nachgeholt", async () => {
      const server = newServer();
      let d = device();
      addFuture(d, "x", undefined);
      d = device(d.db);
      const before = raw(d, "x");
      await serverHas(server, "x", 1_000);
      await client(d, server).syncOnce();
      expect(raw(d, "x")).toBe(before);
      expect(JSON.parse(d.persistence.meta(PULL_SKIPPED_KEY) ?? "[]")).toHaveLength(1);
    });

    it("Gegenbeispiel: der Server hat einen neueren Stand – er gewinnt wie zwischen zwei Geräten", async () => {
      const server = newServer();
      let d = device();
      addFuture(d, "x", 1_000);
      d = device(d.db);
      await serverHas(server, "x", 9_000);
      await client(d, server).syncOnce();
      expect(d.store.blocks.get("x")?.text).toBe("server version");
      await client(d, server).syncOnce();
      expect(d.persistence.meta(PUSH_DEFERRED_KEY)).toBeUndefined();
    });

    it("Gegenbeispiel: eine unlesbare Zeile ohne eigene Änderung (vom Server empfangen) wird vom Server-Stand ersetzt", async () => {
      const server = newServer();
      let d = device();
      d.db.run("INSERT INTO records VALUES('block', 'x', ?)", [new TextEncoder().encode(JSON.stringify({ id: "x", type: 7, stamp: { millis: 5_000, counter: 0, node: "n" } }))]);
      d.db.run("INSERT INTO changes(kind, id, deleted, local) VALUES('block', 'x', 0, 0)");
      d = device(d.db);
      await serverHas(server, "x", 1_000);
      await client(d, server).syncOnce();
      expect(d.store.blocks.get("x")?.text).toBe("server version");
    });
  });

  describe("Zusammenspiel", () => {
    it("zwei Geräte bearbeiten offline denselben und verschiedene Records, starten neu und landen beim selben Stand", async () => {
      const server = newServer();
      const dir = mkdtempSync(join(tmpdir(), "based-int-"));
      let a = device(openNodeDatabase(join(dir, "a.sqlite"))), b = device(openNodeDatabase(join(dir, "b.sqlite")));
      createPage(a.store, "shared", "start");
      createDatabase(a.store, { parent: "w", title: "DB" });
      await client(a, server).syncOnce();
      await client(b, server).syncOnce();
      // beide offline
      setText(a.store, "shared", "A was here");
      createPage(a.store, "only-a");
      await new Promise((r) => setTimeout(r, 5));
      setText(b.store, "shared", "B was later");
      createPage(b.store, "only-b");
      deleteForever(b.store, "only-b");
      createPage(b.store, "only-b2");
      // Neustart beider Geräte vor dem ersten Sync
      a.db.close(); b.db.close();
      a = device(openNodeDatabase(join(dir, "a.sqlite"))); b = device(openNodeDatabase(join(dir, "b.sqlite")));
      await client(a, server).syncOnce();
      await client(b, server).syncOnce();
      await client(a, server).syncOnce();
      // Beide haben denselben Titel ersetzt, ohne voneinander zu wissen: Nichts davon verschwindet
      expect(a.store.blocks.get("shared")?.text).toBe("A was here B was later");
      expect(snapshot(a.store)).toEqual(snapshot(b.store));
      expect(pageIDs(a.store, ["only-a", "only-b", "only-b2"])).toEqual(["only-a", "only-b2"]);
    });
  });
});
