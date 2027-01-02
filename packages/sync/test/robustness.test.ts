// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Robustheit des Syncs über Gerätegrenzen und Neustarts hinweg – Ergänzung zu sync.test.ts (Grundablauf, Tombstones,
// Schreibfehler vor dem Sync), clock-skew.test.ts und integrity.test.ts (die fünf Fehlerbilder). Hier stehen die
// Abläufe, die dort fehlten: verlorene Antworten, mehrere Neustarts ohne Netz, Neustart mitten im Voll-Pull,
// Schreibfehler während des Pulls, Bearbeiten gegen Löschen an Datenbankzeilen, nachgehende Uhr zwischen zwei Geräten
// und ein aus einer Sicherung zurückgespieltes Gerät. Jeweils in beiden Property-Formaten, mit echten Dateien.
import { copyFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { addRow, canonicalStringify, createDatabase, keyOf, StoreReadOnlyError, type WireRecord, type WorkspaceStore } from "@based/core";
import { openWorkspace, PULLED_KEY, PUSHED_KEY, SyncClient, type SqlDatabase, type SqlitePersistence, type SyncClientOptions } from "../src/index.js";
import { openNodeDatabase } from "../src/drivers/node.js";
import { FakeServer } from "./fake-server.js";

type Device = { store: WorkspaceStore; persistence: SqlitePersistence; db: SqlDatabase };

const block = (id: string, text = id): WireRecord => ({
  kind: "block",
  data: { id, type: "page", parent: "w", sk: "a0", text, createdAt: 0, updatedAt: 0, stamp: { millis: 1, counter: 0, node: "x" } },
});
const createPage = (s: WorkspaceStore, id: string, text = id) => s.transact("New page", (tx) => tx.put(block(id, text)));
const deleteForever = (s: WorkspaceStore, id: string) => s.transact("Delete forever", (tx) => tx.remove(keyOf("block", id)));
const snapshot = (s: WorkspaceStore) => s.allRecords().filter((r) => r.kind !== "workspace").map((r) => canonicalStringify(r)).sort();
const tmpFile = (name: string) => join(mkdtempSync(join(tmpdir(), "based-rob-")), name);

describe.each([
  { name: "Properties im Datenbank-Record (Protokoll 2)", propertyRecords: false },
  { name: "Property-Records (Protokoll 3)", propertyRecords: true },
])("Sync-Robustheit · $name", ({ propertyRecords }) => {
  const device = (db: SqlDatabase = openNodeDatabase()): Device => ({ ...openWorkspace(db, { propertyRecords }), db });
  const reopen = (d: Device, path: string): Device => { d.db.close(); return device(openNodeDatabase(path)); };
  const newServer = () => new FakeServer({ propertyRecords });
  const client = (d: Device, server: FakeServer, opts: Partial<SyncClientOptions> = {}) =>
    new SyncClient(d.store, d.persistence, { baseURL: "https://based.test", token: server.token, fetch: server.fetch, ...opts });
  /** Der Server verarbeitet die Anfrage, die Antwort geht verloren. */
  const dropReply = (server: FakeServer, path: string, times = 1): typeof fetch => async (input, init) => {
    const res = await server.fetch(input, init);
    if (new URL(String(input)).pathname === path && times-- > 0) throw new TypeError("fetch failed (connection reset)");
    return res;
  };

  it("ein Meta-Wert geht mit der Änderung in die Datei: beides oder nichts", () => {
    const path = tmpFile("note.sqlite"), a = device(openNodeDatabase(path));
    a.persistence.withMeta("note", "one", () => createPage(a.store, "P1"));
    expect(a.persistence.meta("note")).toBe("one");
    a.persistence.withMeta("note", "two", () => {}); // keine Änderung, keine Transaktion
    createPage(a.store, "P2");
    expect(a.persistence.meta("note")).toBe("one");
    a.db.exec("CREATE TRIGGER fail BEFORE INSERT ON changes BEGIN SELECT RAISE(ABORT, 'disk full'); END");
    try { a.persistence.withMeta("note", "three", () => createPage(a.store, "P3")); } catch { /* je nach Fehler wirft der Store oder wird schreibgeschützt */ }
    const b = reopen(a, path);
    expect([b.persistence.meta("note"), b.store.blocks.has("P2"), b.store.blocks.has("P3")]).toEqual(["one", true, false]);
  });

  it("Push kommt an, die Antwort geht verloren: der Cursor bleibt, der zweite Versuch verdoppelt nichts", async () => {
    const server = newServer();
    const a = device(), b = device();
    createPage(a.store, "p1");
    const db = createDatabase(a.store, { parent: "w", title: "Tasks" });
    addRow(a.store, db.databaseID, { title: "Row" });
    await expect(client(a, server, { fetch: dropReply(server, "/sync/v2/push") }).syncOnce()).rejects.toThrow("connection reset");
    expect(a.persistence.metaInt(PUSHED_KEY)).toBe(0);
    const serverSeq = server.persistence.maxSeq();
    const again = await client(a, server).syncOnce();
    expect(again.pushed).toBeGreaterThan(0);
    expect(server.persistence.maxSeq()).toBe(serverSeq); // gleiche Records: der Server schreibt nichts neu
    await client(b, server).syncOnce();
    expect(snapshot(b.store)).toEqual(snapshot(a.store));
  });

  it("Pull kommt nicht an (Abbruch nach der ersten Seite): die nächste Runde setzt am gespeicherten Cursor fort", async () => {
    const server = newServer();
    const a = device(), b = device();
    for (let i = 0; i < 6; i++) createPage(a.store, `p${i}`);
    await client(a, server).syncOnce();
    let pulls = 0;
    const flaky: typeof fetch = async (input, init) => {
      if (new URL(String(input)).pathname === "/sync/v2/pull" && ++pulls === 2) throw new TypeError("fetch failed");
      return server.fetch(input, init);
    };
    await expect(client(b, server, { fetch: flaky, pageSize: 2 }).syncOnce()).rejects.toThrow("fetch failed");
    const partway = b.persistence.metaInt(PULLED_KEY);
    expect(partway).toBeGreaterThan(0); // die erste Seite ist angewendet und bestätigt
    await client(b, server, { pageSize: 2 }).syncOnce();
    expect(snapshot(b.store)).toEqual(snapshot(a.store));
  });

  it("offline über mehrere Neustarts: anlegen, ändern, löschen, Datenbankzeilen – alles kommt in der richtigen Fassung an", async () => {
    const server = newServer();
    const path = tmpFile("a.sqlite");
    let a = device(openNodeDatabase(path));
    const other = device();
    createPage(a.store, "kept", "v1");
    createPage(a.store, "deleted-later");
    await client(a, server).syncOnce();
    await client(other, server).syncOnce();
    server.offline = true;
    // Sitzung 1 ohne Netz
    a.store.setText("kept", "v2");
    const db = createDatabase(a.store, { parent: "w", title: "Offline DB" });
    await expect(client(a, server).syncOnce()).rejects.toThrow();
    a = reopen(a, path);
    // Sitzung 2 ohne Netz
    const row = addRow(a.store, db.databaseID, { title: "Row 1" })!;
    deleteForever(a.store, "deleted-later");
    createPage(a.store, "short-lived");
    await expect(client(a, server).syncOnce()).rejects.toThrow();
    a = reopen(a, path);
    // Sitzung 3 ohne Netz
    a.store.setText("kept", "v3");
    deleteForever(a.store, "short-lived");
    a.store.setText(row, "Row 1, renamed");
    a = reopen(a, path);
    server.offline = false;
    await client(a, server).syncOnce();
    await client(other, server).syncOnce();
    expect(other.store.blocks.get("kept")?.text).toBe("v3");
    expect(other.store.blocks.get("deleted-later")).toBeUndefined();
    expect(other.store.blocks.get("short-lived")).toBeUndefined();
    expect(other.store.blocks.get(row)?.text).toBe("Row 1, renamed");
    expect(other.store.databases.get(db.databaseID)?.properties.length).toBe(a.store.databases.get(db.databaseID)?.properties.length);
    expect(snapshot(other.store)).toEqual(snapshot(a.store));
  });

  it("Neustart mitten im Voll-Pull: nichts gelöscht, eigene Änderungen bleiben, der nächste Start holt ihn ganz nach", async () => {
    const server = newServer();
    const path = tmpFile("b.sqlite");
    const a = device();
    let b = device(openNodeDatabase(path));
    for (const id of ["p1", "p2", "p3", "p4"]) createPage(a.store, id);
    await client(a, server).syncOnce();
    await client(b, server).syncOnce();
    deleteForever(a.store, "p2");
    createPage(a.store, "p5");
    await client(a, server).syncOnce();
    server.compactTombstones();
    createPage(b.store, "mine"); // B hat offline etwas angelegt
    const cursor = b.persistence.metaInt(PULLED_KEY);
    let pulls = 0;
    const dies: typeof fetch = async (input, init) => {
      if (new URL(String(input)).pathname === "/sync/v2/pull" && ++pulls === 2) throw new TypeError("app closed");
      return server.fetch(input, init);
    };
    await expect(client(b, server, { fetch: dies, pageSize: 2 }).syncOnce()).rejects.toThrow("app closed");
    b = reopen(b, path);
    expect(b.persistence.metaInt(PULLED_KEY)).toBe(cursor);
    expect(b.store.blocks.get("p2")).toBeDefined(); // noch nicht abgeräumt – aber auch nichts anderes
    expect(b.store.blocks.get("mine")).toBeDefined();
    const r = await client(b, server, { pageSize: 2 }).syncOnce();
    expect(r.fullPull).toBe(true);
    await client(a, server).syncOnce();
    expect(b.store.blocks.get("p2")).toBeUndefined();
    expect(snapshot(b.store)).toEqual(snapshot(a.store));
  });

  it("Schreibfehler während des Pulls: der Cursor bleibt stehen, nach der Reparatur kommt alles an", async () => {
    const server = newServer();
    const a = device(), b = device();
    for (const id of ["p1", "p2", "p3"]) createPage(a.store, id);
    await client(a, server).syncOnce();
    const real = b.db.run.bind(b.db);
    let broken = true;
    b.db.run = (sql, params) => {
      if (broken && sql.startsWith("INSERT INTO records")) throw new Error("disk I/O error");
      real(sql, params);
    };
    await expect(client(b, server).syncOnce()).rejects.toBeInstanceOf(StoreReadOnlyError);
    expect(b.persistence.metaInt(PULLED_KEY)).toBe(0);
    expect(b.store.isReadOnly).toBe(true);
    expect(b.store.blocks.get("p1")).toBeUndefined(); // nichts halb im Speicher, das nicht in der Datei steht
    // Solange nicht gespeichert werden kann, fragt der Sync den Server gar nicht erst.
    const c = client(b, server);
    const before = server.requests.length;
    await c.syncNow();
    expect(c.lastError).toBe("read-only");
    expect(server.requests.length).toBe(before);
    broken = false;
    expect(b.store.retryWrites()).toBe(true);
    await c.syncNow();
    expect(snapshot(b.store)).toEqual(snapshot(a.store));
  });

  it("Bearbeiten gegen Löschen an einer Datenbankzeile: die spätere Aktion gewinnt auf allen Geräten, auch nach Neustart", async () => {
    const server = newServer();
    const pathB = tmpFile("b.sqlite");
    const a = device();
    let b = device(openNodeDatabase(pathB));
    const db = createDatabase(a.store, { parent: "w", title: "Tasks" });
    const edited = addRow(a.store, db.databaseID, { title: "edited later" })!;
    const removed = addRow(a.store, db.databaseID, { title: "deleted later" })!;
    await client(a, server).syncOnce();
    await client(b, server).syncOnce();
    // Zeile 1: A löscht, B bearbeitet danach. Zeile 2: B bearbeitet, A löscht danach.
    a.store.clock.wallClock = () => Date.now() + 1_000;
    b.store.clock.wallClock = () => Date.now() + 2_000;
    deleteForever(a.store, edited);
    b.store.setText(removed, "B edits first");
    a.store.clock.wallClock = () => Date.now() + 4_000;
    b.store.clock.wallClock = () => Date.now() + 3_000;
    b.store.setText(edited, "B edits after the delete");
    deleteForever(a.store, removed);
    b = reopen(b, pathB); // B startet neu, bevor irgendetwas davon gesynct ist
    await client(a, server).syncOnce();
    await client(b, server).syncOnce();
    await client(a, server).syncOnce();
    for (const d of [a, b]) {
      expect(d.store.blocks.get(edited)?.text).toBe("B edits after the delete");
      expect(d.store.blocks.get(removed)).toBeUndefined();
    }
    expect(server.store.blocks.get(removed)).toBeUndefined();
    expect(snapshot(a.store)).toEqual(snapshot(b.store));
  });

  it("ein Gerät geht eine Stunde nach: mit der Server-Zeit gewinnt trotzdem die wirklich spätere Änderung", async () => {
    const server = newServer();
    const dated: typeof fetch = async (input, init) => {
      const res = await server.fetch(input, init);
      const headers = new Headers(res.headers);
      // Mit Millisekunden (ein echter Date-Header hat nur Sekunden): der Test prüft die Reihenfolge, nicht die
      // Auflösung – die korrigierte Uhr eines echten Geräts kann bis zu einer Sekunde nachgehen (docs/sync-integrity.md).
      headers.set("date", new Date().toISOString());
      return new Response(await res.text(), { status: res.status, headers });
    };
    const onTime = device(), slow = device();
    slow.store.clock.wallClock = () => Date.now() - 3_600_000;
    createPage(onTime.store, "p", "first");
    await client(onTime, server, { fetch: dated }).syncOnce();
    const c = client(slow, server, { fetch: dated });
    await c.syncOnce(); // misst die Abweichung und stempelt ab jetzt mit der Server-Zeit
    expect(c.clockSkew).toBeGreaterThan(3_500_000);
    // Ein Feld, in dem nur ein Wert stehen kann (am Text blieben beide Änderungen)
    const setOne = (d: { store: WorkspaceStore }, value: string) => d.store.transact("Edit", (tx) => tx.update("p", (x) => { x.props = { ...x.props, language: value } as never; }));
    const oneOf = (d: { store: WorkspaceStore }) => (d.store.blocks.get("p")?.props as { language?: string } | undefined)?.language;
    setOne(onTime, "second, on the device with the right clock");
    await client(onTime, server, { fetch: dated }).syncOnce();
    await new Promise((r) => setTimeout(r, 50));
    setOne(slow, "third, on the slow device"); // wirklich die letzte Änderung
    await c.syncOnce();
    await client(onTime, server, { fetch: dated }).syncOnce();
    expect(oneOf(onTime)).toBe("third, on the slow device");
    expect(oneOf(server)).toBe("third, on the slow device");
    c.stop();
  });

  it("Gerät aus einer Sicherung zurückgespielt: der Server bringt es auf den aktuellen Stand, Gelöschtes kommt nicht zurück", async () => {
    const server = newServer();
    const path = tmpFile("a.sqlite"), backup = tmpFile("backup.sqlite");
    let a = device(openNodeDatabase(path));
    const other = device();
    createPage(a.store, "old");
    createPage(a.store, "deleted-after-backup");
    await client(a, server).syncOnce();
    a.db.close();
    copyFileSync(path, backup); // Sicherung
    a = device(openNodeDatabase(path));
    a.store.setText("old", "changed after the backup");
    deleteForever(a.store, "deleted-after-backup");
    createPage(a.store, "new-after-backup");
    await client(a, server).syncOnce();
    createPage(other.store, "from-other-device");
    await client(other, server).syncOnce();
    a.db.close();
    copyFileSync(backup, path); // Sicherung zurückspielen: ältere Records, ältere Cursor
    a = device(openNodeDatabase(path));
    expect(a.store.blocks.get("deleted-after-backup")).toBeDefined();
    await client(a, server).syncOnce();
    expect(a.store.blocks.get("old")?.text).toBe("changed after the backup");
    expect(a.store.blocks.get("new-after-backup")).toBeDefined();
    expect(a.store.blocks.get("from-other-device")).toBeDefined();
    expect(a.store.blocks.get("deleted-after-backup")).toBeUndefined();
    await client(other, server).syncOnce();
    expect(snapshot(a.store)).toEqual(snapshot(other.store));
    expect(server.store.blocks.get("deleted-after-backup")).toBeUndefined();
  });
});

describe("ein vom Server abgelehnter Eintrag", () => {
  it("hält den übrigen Abgleich nicht auf und geht hinaus, sobald er gültig ist", async () => {
    const server = new FakeServer();
    // Wie der echte Server (apps/server/src/sync.ts, decodePush): ein ungültiger Record macht den ganzen Push ungültig.
    const strict: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname === "/sync/v2/push" && typeof init?.body === "string") {
        const i = (JSON.parse(init.body) as { records: { data: { sk?: unknown } }[] }).records.findIndex((r) => "sk" in r.data && typeof r.data.sk !== "string");
        if (i >= 0) return new Response(JSON.stringify({ error: `bad push: record ${i} is invalid` }), { status: 400 });
      }
      return server.fetch(input, init);
    };
    const a = { ...openWorkspace(openNodeDatabase(), { node: "A" }) }, b = openWorkspace(openNodeDatabase(), { node: "B" });
    const log: string[] = [];
    const ca = new SyncClient(a.store, a.persistence, { baseURL: "https://based.test", token: server.token, fetch: strict, pageSize: 5, log: (_l, m) => void log.push(m) });
    const cb = new SyncClient(b.store, b.persistence, { baseURL: "https://based.test", token: server.token, fetch: strict });
    for (let i = 0; i < 12; i++) createPage(a.store, `p${i}`);
    for (const id of ["p3", "p4", "p9"]) a.store.transact("broken", (tx) => tx.update(id, (x) => { (x as unknown as { sk: number }).sk = 7; }));
    for (let i = 0; i < 2; i++) await ca.syncOnce();
    await cb.syncOnce();
    expect([...b.store.blocks.keys()].sort()).toEqual(Array.from({ length: 12 }, (_, i) => `p${i}`).filter((id) => !["p3", "p4", "p9"].includes(id)).sort());
    expect(log.some((m) => /refused/.test(m))).toBe(true);
    a.store.transact("fixed", (tx) => { for (const id of ["p3", "p4", "p9"]) tx.update(id, (x) => { x.sk = "a1"; }); });
    await ca.syncOnce();
    await cb.syncOnce();
    expect(b.store.blocks.size).toBe(12);
    expect(snapshot(b.store)).toEqual(snapshot(a.store));
  });

  it("bleibt auf dem Gerät, wenn der Server wieder alles liefert (Voll-Pull)", async () => {
    const server = new FakeServer();
    let old = true;
    const strict: typeof fetch = async (input, init) => {
      if (new URL(String(input)).pathname === "/sync/v2/push" && typeof init?.body === "string" && old) {
        const i = (JSON.parse(init.body) as { records: { data: { id: string } }[] }).records.findIndex((r) => r.data.id === "refused");
        if (i >= 0) return new Response(JSON.stringify({ error: `bad push: record ${i} is invalid` }), { status: 400 });
      }
      return server.fetch(input, init);
    };
    const a = openWorkspace(openNodeDatabase(), { node: "A" }), b = openWorkspace(openNodeDatabase(), { node: "B" });
    const ca = new SyncClient(a.store, a.persistence, { baseURL: "https://based.test", token: server.token, fetch: strict });
    const cb = new SyncClient(b.store, b.persistence, { baseURL: "https://based.test", token: server.token, fetch: server.fetch });
    for (const id of ["ok", "gone", "refused"]) createPage(a.store, id);
    a.store.transact("New page", (tx) => tx.put({ kind: "block", data: { ...block("child").data, parent: "b:refused" } } as WireRecord));
    for (let i = 0; i < 3; i++) await ca.syncOnce();
    expect(server.store.blocks.has("refused")).toBe(false);
    await cb.syncOnce();
    deleteForever(b.store, "gone");
    createPage(b.store, "later");
    await cb.syncOnce();
    server.compactTombstones();
    await ca.syncOnce();
    expect([...a.store.blocks.keys()].sort()).toEqual(["child", "later", "ok", "refused"]);
    // Der Server nimmt den Eintrag inzwischen an: er geht hinaus, sobald er wieder berührt wird.
    old = false;
    a.store.transact("touch", (tx) => tx.update("refused", (x) => { x.text = "now"; }));
    for (let i = 0; i < 2; i++) await ca.syncOnce();
    expect(server.store.blocks.has("refused")).toBe(true);
    expect(server.store.blocks.has("child")).toBe(true);
  });

  // Zweite Meinung zu PR 376 (24.12.2026): 300 abgelehnte Einträge waren 300 Anfragen und 12 MB in jeder Runde.
  it("viele abgelehnte: einmal klein gesucht, danach nicht in jeder Runde wieder; ein neuer Serverstart versucht es sofort", async () => {
    const server = new FakeServer();
    let old = true, boot = "one", pushes = 0, bytes = 0;
    const strict: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname === "/sync/v2/push" && typeof init?.body === "string") {
        pushes++;
        bytes += init.body.length;
        const i = (JSON.parse(init.body) as { records: { data: { id: string } }[] }).records.findIndex((r) => r.data.id.startsWith("new"));
        if (old && i >= 0) return new Response(JSON.stringify({ error: `bad push: record ${i} is invalid` }), { status: 400 });
      }
      const reply = await server.fetch(input, init);
      if (!reply.ok || !/^\/sync\/v2\/(info|push|pull)$/.test(url.pathname)) return reply;
      return new Response(JSON.stringify({ ...(await reply.json() as object), boot }), { status: reply.status });
    };
    const a = openWorkspace(openNodeDatabase(), { node: "A" });
    const log: string[] = [];
    const ca = new SyncClient(a.store, a.persistence, { baseURL: "https://based.test", token: server.token, fetch: strict, log: (_l, m) => void log.push(m) });
    const round = async () => { pushes = 0; bytes = 0; await ca.syncOnce(); return pushes; };
    for (let i = 0; i < 300; i++) createPage(a.store, `new${i}`);
    // Zwei Runden suchen (höchstens 200 Ablehnungen je Runde), jede mit kleinen Paketen.
    expect(await round()).toBeLessThanOrEqual(201);
    expect(bytes).toBeLessThan(3_000_000);
    expect(await round()).toBeLessThanOrEqual(201);
    expect(await round()).toBe(0);
    createPage(a.store, "ok");
    expect(await round()).toBe(1);
    expect(server.store.blocks.has("ok")).toBe(true);
    expect(server.store.blocks.size).toBe(1);
    // Ohne Neustart ein neuer Versuch nach einer Stunde, der nächste erst nach zwei weiteren.
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now + 61 * 60_000);
    try {
      expect(await round()).toBeGreaterThan(0);
      await round();
      clock.mockReturnValue(now + 130 * 60_000);
      expect(await round()).toBe(0);
    } finally { clock.mockRestore(); }
    // Der Server wurde aktualisiert und neu gestartet: alles geht gesammelt hinaus.
    old = false;
    boot = "two";
    expect(await round()).toBeLessThanOrEqual(2);
    expect(server.store.blocks.size).toBe(301);
    expect(snapshot(server.store)).toEqual(snapshot(a.store));
  });
});
