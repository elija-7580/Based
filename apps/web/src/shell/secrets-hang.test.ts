// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Der Start wartet auf die verschlüsselte Ablage (Sync-Server). WebKit lässt `indexedDB.open` vereinzelt ohne jedes
// Ereignis liegen und verliert Verbindungen; hier ist das nachgestellt (gestelltes IndexedDB).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { indexedDBKV, memoryKV, SecretStore } from "./secrets.js";
import { syncConfig } from "./storage.js";
import { followSync } from "./followSync.js";

type Opening = "ok" | "silent" | "error" | number;

/** IndexedDB in klein: je `open` ein vorgegebenes Verhalten (stumm, Fehler, verspätet in ms), danach normal. */
class FakeIDB {
  data = new Map<string, unknown>();
  created = false;
  opens = 0;
  openConnections = 0;
  /** So viele Transaktionen bleiben ohne Antwort bzw. werfen „Verbindung weg“. */
  silentReads = 0;
  lostConnections = 0;
  transactions = 0;
  /** Schreiben bleibt liegen, bis es jemand aus `held` laufen lässt. */
  holdWrites = false;
  held: (() => void)[] = [];
  constructor(private readonly plan: Opening[] = []) {}

  looks = 0;
  databases = async () => (this.looks++, this.created ? [{ name: "based-secrets", version: 1 }] : []);

  open = () => {
    this.opens += 1;
    const how = this.plan.shift() ?? "ok";
    const req = { result: undefined as unknown, error: null as unknown, onsuccess: undefined as (() => void) | undefined, onerror: undefined as (() => void) | undefined, onupgradeneeded: undefined as (() => void) | undefined };
    if (how === "silent") return req;
    setTimeout(() => {
      if (how === "error") { req.error = Object.assign(new Error("nope"), { name: "UnknownError" }); req.onerror?.(); return; }
      req.result = this.connection();
      if (!this.created) { this.created = true; req.onupgradeneeded?.(); }
      this.openConnections += 1;
      req.onsuccess?.();
    }, typeof how === "number" ? how : 0);
    return req;
  };

  private connection() {
    let closed = false;
    return {
      objectStoreNames: { contains: () => false },
      createObjectStore: () => undefined,
      close: () => { if (!closed) { closed = true; this.openConnections -= 1; } },
      transaction: (_name: string, mode: string) => {
        if (closed || this.lostConnections > 0) {
          if (!closed) this.lostConnections -= 1;
          throw Object.assign(new Error("Connection to Indexed Database server lost. Refresh the page to try again"), { name: "InvalidStateError" });
        }
        this.transactions += 1;
        let pending = 0, aborted = false;
        const tx = { oncomplete: undefined as (() => void) | undefined, onerror: undefined, onabort: undefined, error: null, abort: () => { aborted = true; }, objectStore: () => store };
        const answer = <T>(run: () => T) => {
          const r = { result: undefined as T | undefined, onsuccess: undefined as (() => void) | undefined };
          if (mode === "readonly" && this.silentReads > 0) { this.silentReads -= 1; return r; }
          pending += 1;
          // Was `onsuccess` noch verlangt, gehört zur selben Transaktion.
          const go = () => { if (aborted) return; r.result = run(); r.onsuccess?.(); pending -= 1; if (!pending) tx.oncomplete?.(); };
          if (mode === "readwrite" && this.holdWrites) this.held.push(go); else setTimeout(go);
          return r;
        };
        const store = {
          get: (k: string) => answer(() => this.data.get(k)),
          put: (v: unknown, k: string) => answer(() => void this.data.set(k, v)),
          add: (v: unknown, k: string) => answer(() => void this.data.set(k, v)),
          delete: (k: string) => answer(() => void this.data.delete(k)),
        };
        return tx;
      },
    };
  }
}

const kvOn = (idb: FakeIDB, opts = {}) => indexedDBKV("based-secrets", { factory: idb as unknown as IDBFactory, answerMs: 40, ...opts });
/** Ablage mit gespeichertem Server. */
async function filled(plan: Opening[] = []) {
  const idb = new FakeIDB();
  await new SecretStore(kvOn(idb)).setSync({ url: "https://s.example", token: "t" });
  (idb as unknown as { plan: Opening[] }).plan.push(...plan);
  return idb;
}

it("deleteIf liest und löscht in einer Transaktion (#609)", async () => {
  const idb = new FakeIDB(), kv = kvOn(idb);
  await kv.set("slot", { id: "b" });
  const before = idb.transactions, is = (id: string) => (value: unknown) => (value as { id: string }).id === id;
  await kv.deleteIf("slot", is("a"));
  expect(idb.data.get("slot")).toEqual({ id: "b" });
  await kv.deleteIf("slot", is("b"));
  expect(idb.data.has("slot")).toBe(false);
  await kv.deleteIf("slot", () => { throw new Error("nothing there to ask about"); });
  expect(idb.transactions - before).toBe(3);
});

describe("Ablage antwortet nicht", () => {
  it("deleteIf gibt nach der Frist auf und löscht danach nichts mehr (#609)", async () => {
    const idb = new FakeIDB(), kv = kvOn(idb);
    await kv.set("slot", { id: "a" });
    idb.holdWrites = true;
    await expect(kv.deleteIf("slot", () => true)).rejects.toMatchObject({ name: "TimeoutError" });
    idb.holdWrites = false;
    await kv.set("slot", { id: "newer" });
    for (const go of idb.held) go();
    await new Promise((r) => setTimeout(r, 10));
    expect(idb.data.get("slot")).toEqual({ id: "newer" });
  });

  it("indexedDB.open ohne jedes Ereignis: es wird neu gefragt, der Server kommt an", async () => {
    const idb = await filled(["silent", "silent"]);
    expect(await new SecretStore(kvOn(idb)).getSync()).toEqual({ url: "https://s.example", token: "t" });
  });

  it("nur langsam (gedrosselte Platte): die erste Antwort gilt, überzählige Verbindungen gehen wieder zu", async () => {
    const idb = await filled([90, 90, 90]);
    const before = idb.openConnections;
    expect(await new SecretStore(kvOn(idb)).getSync()).toEqual({ url: "https://s.example", token: "t" });
    await vi.waitFor(() => expect(idb.openConnections).toBe(before + 1));
  });

  it("Fehler beim Öffnen und eine verlorene Verbindung gelten nicht für die ganze Sitzung", async () => {
    const idb = await filled(["error"]);
    const store = new SecretStore(kvOn(idb));
    expect((await store.getSync())?.token).toBe("t");
    idb.lostConnections = 1;
    expect((await store.getSync())?.token).toBe("t");
  });

  it("eine Leseanfrage bleibt liegen: neue Verbindung, dieselbe Antwort", async () => {
    const idb = await filled();
    const store = new SecretStore(kvOn(idb));
    await store.getSync();
    idb.silentReads = 1;
    expect((await store.getSync())?.token).toBe("t");
  });

  it("gar keine Antwort: Fehler nach der Frist statt ewigem Warten", async () => {
    const idb = await filled(["silent", "silent", "silent", "silent"]);
    await expect(kvOn(idb).get("sync")).rejects.toThrow("did not answer");
    // danach wieder heil: nichts ist hängen geblieben
    expect(await kvOn(idb).get("sync")).toBeTruthy();
  });

  it("neues Gerät: mehrere Schlüssel lesen fragt nur einmal, und ein eigenes Schreiben ist sofort zu sehen", async () => {
    const f = new FakeIDB();
    const kv = indexedDBKV("based-secrets", { factory: f as unknown as IDBFactory, answerMs: 50, mayBeMissing: () => true });
    expect([await kv.get("a"), await kv.get("b"), ...(await Promise.all([kv.get("c"), kv.get("d")]))]).toEqual([undefined, undefined, undefined, undefined]);
    expect([f.looks, f.opens]).toEqual([1, 0]);
    await kv.set("a", 1);
    expect(await kv.get("a")).toBe(1);
  });
  it("neues Gerät: zum Lesen wird keine Datenbank angelegt, zum Schreiben schon", async () => {
    const idb = new FakeIDB();
    const store = new SecretStore(kvOn(idb, { mayBeMissing: () => true }));
    expect(await store.getSync()).toBeUndefined();
    expect(idb.opens).toBe(0);
    await store.setSync({ url: "https://s.example", token: "t" });
    expect((await new SecretStore(kvOn(idb, { mayBeMissing: () => true })).getSync())?.token).toBe("t");
  });
});

describe("syncConfig: „nicht lesbar“ ist nicht „kein Server“", () => {
  const ls = new Map<string, string>();
  beforeEach(() => {
    ls.clear();
    vi.stubGlobal("localStorage", { getItem: (k: string) => ls.get(k) ?? null, setItem: (k: string, v: string) => void ls.set(k, v), removeItem: (k: string) => void ls.delete(k) });
  });
  afterEach(() => { vi.unstubAllGlobals(); syncConfig._use(new SecretStore(memoryKV())); });
  const broken = () => { const kv = memoryKV(); kv.get = async () => { throw new Error("IndexedDB did not answer"); }; return new SecretStore(kv); };

  it("merkt sich nur, dass es einen Server gibt, und meldet ihn als ungelesen", async () => {
    syncConfig._use(new SecretStore(memoryKV()));
    await syncConfig.save({ url: "https://s.example", token: "geheim" });
    expect(JSON.stringify([...ls])).not.toMatch(/geheim|s\.example/);
    syncConfig._use(broken());
    expect(await syncConfig.load()).toBeUndefined();
    expect(syncConfig.unread()).toBe(true);
  });

  it("ohne gespeicherten Server (privates Fenster) startet die App wie bisher ohne", async () => {
    syncConfig._use(broken());
    await syncConfig.load();
    expect(syncConfig.unread()).toBe(false);
    // Server entfernt: der Merkzettel ist weg
    syncConfig._use(new SecretStore(memoryKV()));
    await syncConfig.save({ url: "https://s.example", token: "t" });
    await syncConfig.save(undefined);
    syncConfig._use(broken());
    await syncConfig.load();
    expect(syncConfig.unread()).toBe(false);
  });

  it.each(["save", "set"] as const)("#978: scheitert das Speichern (%s), sagt es auch `flush`, bis es wieder geht", async (how) => {
    const kv = memoryKV(), put = kv.set;
    kv.set = async () => { throw new Error("disk full"); };
    syncConfig._use(new SecretStore(kv));
    const write = () => Promise.resolve(syncConfig[how]({ url: "https://s.example", token: "t" }));
    await write().catch(() => undefined);
    await expect(syncConfig.flush()).rejects.toThrow("disk full");
    // Wer später nachsieht, erfährt es auch, und das Lesen geht trotzdem weiter.
    await expect(syncConfig.flush()).rejects.toThrow("disk full");
    await syncConfig.load();
    kv.set = put;
    await write();
    await expect(syncConfig.flush()).resolves.toBeUndefined();
  });

  it("der Gast-Tab fasst den Merkzettel des Besitzers nicht an", async () => {
    ls.set("based.syncSaved", "true");
    syncConfig._use(new SecretStore(memoryKV()), { noMigrate: true });
    await syncConfig.load();
    expect(ls.get("based.syncSaved")).toBe("true");
  });

  it("wird der Server später lesbar, verbindet die App von selbst", async () => {
    const kv = memoryKV();
    syncConfig._use(new SecretStore(kv));
    await syncConfig.save({ url: "https://s.example", token: "t" });
    const get = kv.get;
    kv.get = async () => { throw new Error("IndexedDB did not answer"); };
    syncConfig._use(new SecretStore(kv));
    await syncConfig.load();
    const client = { setSync: vi.fn(async () => true), showNotice: vi.fn() };
    followSync(client, 10);
    expect(client.showNotice).toHaveBeenCalledOnce();
    await new Promise((r) => setTimeout(r, 40));
    expect(client.setSync).not.toHaveBeenCalled();
    kv.get = get;
    await vi.waitFor(() => expect(client.setSync).toHaveBeenCalledWith({ url: "https://s.example", token: "t" }));
  });
});
