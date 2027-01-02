// Sync-Server und Token: nicht mehr im Klartext im localStorage, sondern verschlüsselt in IndexedDB.
//
// Wie: Beim ersten Speichern erzeugt der Browser einen AES-GCM-Schlüssel mit `extractable: false` und legt das
// CryptoKey-Objekt selbst in IndexedDB ab (strukturiert klonbar). Die Rohbytes des Schlüssels verlassen die Krypto-
// Implementierung des Browsers nie – auch nicht für Skripte dieser Seite (`exportKey` scheitert). Gespeichert wird
// `{ url, iv, data }` mit dem Token als Geheimtext.
//
// Wovor das schützt – und wovor nicht (ehrlich):
//  + Das Token steht nirgends im Klartext auf der Platte oder in Profil-/Backup-Kopien (localStorage ist eine
//    einfache Datei im Browserprofil). Wer nur die Dateien hat (Backup, kopiertes Profil, Debug-Dump), sieht weder
//    Token noch Schlüssel als Text; der Schlüssel liegt zwar im selben Profil, aber in der internen Form des Browsers,
//    die ohne diesen Browser nicht ohne Weiteres zu entschlüsseln ist (eine Hürde, kein Tresor).
//  + Schnelle Blicke in die Entwicklerwerkzeuge (Application → Local Storage) und Erweiterungen, die nur
//    localStorage auslesen, zeigen kein Token mehr.
//  − NICHT geschützt gegen Skripte im selben Origin (XSS, bösartige Abhängigkeit): Die dürfen den Schlüssel benutzen
//    und das Token genauso entschlüsseln wie diese App. Der Store-Tab hält das Token außerdem im Speicher, solange
//    Sync läuft.
//  − NICHT geschützt gegen jemanden mit Zugriff auf das entsperrte Gerät und den Browser.
// Wirklich sicher wäre nur ein Token, das die Seite gar nicht sieht (HttpOnly-Cookie vom Server) – das braucht den
// Sync-Server und ist eigene Arbeit.
import type { SyncConfig } from "../worker/protocol.js";

/** Minimaler Schlüssel-Wert-Speicher (IndexedDB im Browser, Map in Tests). */
export interface SecretKV {
  get(key: string): Promise<unknown>;
  add(key: string, value: unknown): Promise<void>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  /** Löscht den Eintrag nur, wenn `test` auf ihn zutrifft. Lesen und Löschen sind ein Schritt: Dazwischen schreibt niemand. */
  deleteIf(key: string, test: (value: unknown) => boolean): Promise<void>;
}

interface Sealed {
  v: 1 | 2;
  url: string;
  iv: Uint8Array<ArrayBuffer>;
  data: ArrayBuffer;
  /** BSD-220: Echtzeit-Text (kein Geheimnis, deshalb im Klartext; fehlt = an, siehe `liveTextOn`). */
  collab?: boolean;
}

interface SealedSecret {
  v: 1 | 2;
  iv: Uint8Array<ArrayBuffer>;
  data: ArrayBuffer;
}

const SECRET_PREFIX = "secret:";
const KEY = "key";
const SYNC = "sync";
/** Alter Klartext-Eintrag (bis zu dieser Fassung). */
export const LEGACY_SYNC_KEY = "based.sync";

// Only legacy records lack authenticated metadata. Never retry a failed v2 read without it.
function cipher(iv: Uint8Array<ArrayBuffer>, version: number, slot: string, url?: string): AesGcmParams {
  if (version === 1) return { name: "AES-GCM", iv };
  if (version !== 2) throw new Error("Unsupported credential version");
  return { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(JSON.stringify([version, slot, url])) };
}

export class SecretStore {
  constructor(
    private readonly kv: SecretKV,
    private readonly subtle: SubtleCrypto = globalThis.crypto.subtle,
  ) {}

  private async key(create: boolean): Promise<CryptoKey | undefined> {
    const existing = await this.kv.get(KEY);
    if (existing && typeof existing === "object") return existing as CryptoKey;
    if (!create) return undefined;
    const key = await this.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    // Two tabs may generate their first key simultaneously. Never replace the winner.
    try {
      await this.kv.add(KEY, key);
      return key;
    } catch (error) {
      const winner = await this.kv.get(KEY);
      if (!winner) throw error;
      return winner as CryptoKey;
    }
  }

  async getSync(): Promise<SyncConfig | undefined> {
    const sealed = (await this.kv.get(SYNC)) as Sealed | undefined;
    if (!sealed?.url) return undefined;
    const key = await this.key(false);
    const extra = sealed.collab === undefined ? {} : { collab: sealed.collab };
    if (!key) return { url: sealed.url, token: "", ...extra };
    try {
      const plain = await this.subtle.decrypt(cipher(sealed.iv, sealed.v, SYNC, sealed.url), key, sealed.data);
      return { url: sealed.url, token: new TextDecoder().decode(plain), ...extra };
    } catch {
      // Schlüssel weg/anders (Profil teilweise zurückgesetzt): Server behalten, Token neu eingeben lassen
      return { url: sealed.url, token: "", ...extra };
    }
  }

  async setSync(c: SyncConfig | undefined): Promise<void> {
    if (!c?.url) {
      await this.kv.delete(SYNC);
      return;
    }
    const key = (await this.key(true))!;
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const data = await this.subtle.encrypt(cipher(iv, 2, SYNC, c.url), key, new TextEncoder().encode(c.token));
    const sealed: Sealed = { v: 2, url: c.url, iv, data };
    if (c.collab !== undefined) sealed.collab = c.collab;
    await this.kv.set(SYNC, sealed);
  }

  // MARK: weitere Geheimnisse (BSD-159: API-Schlüssel der KI-Anbieter, BYOK)

  /**
   * Ein benanntes Geheimnis lesen (z. B. `ai:anthropic`). `undefined`: nicht gesetzt oder nicht mehr entschlüsselbar
   * (Schlüssel weg) – dann muss der Nutzer es neu eingeben.
   */
  async getSecret(name: string): Promise<string | undefined> {
    const sealed = (await this.kv.get(SECRET_PREFIX + name)) as SealedSecret | undefined;
    if (!sealed?.data) return undefined;
    const key = await this.key(false);
    if (!key) return undefined;
    try {
      return new TextDecoder().decode(await this.subtle.decrypt(cipher(sealed.iv, sealed.v, SECRET_PREFIX + name), key, sealed.data));
    } catch {
      return undefined;
    }
  }

  /** Ein benanntes Geheimnis verschlüsselt ablegen; `undefined` oder leer löscht es. */
  async setSecret(name: string, value: string | undefined): Promise<void> {
    if (!value) {
      await this.kv.delete(SECRET_PREFIX + name);
      return;
    }
    const key = (await this.key(true))!;
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const data = await this.subtle.encrypt(cipher(iv, 2, SECRET_PREFIX + name), key, new TextEncoder().encode(value));
    await this.kv.set(SECRET_PREFIX + name, { v: 2, iv, data } satisfies SealedSecret);
  }

  /** Ist ein Geheimnis abgelegt? (ohne es zu entschlüsseln) */
  async hasSecret(name: string): Promise<boolean> {
    return !!((await this.kv.get(SECRET_PREFIX + name)) as SealedSecret | undefined)?.data;
  }

  /**
   * Alten Klartext-Eintrag aus localStorage übernehmen und dort löschen. Ein schon vorhandener verschlüsselter Eintrag
   * gewinnt (der alte stammt dann aus einer älteren Fassung in einem anderen Tab).
   */
  async migrate(storage: Pick<Storage, "getItem" | "removeItem"> | undefined): Promise<void> {
    const raw = storage?.getItem(LEGACY_SYNC_KEY);
    if (raw == null) return;
    let legacy: Partial<SyncConfig> | undefined;
    try {
      legacy = JSON.parse(raw) as Partial<SyncConfig>;
    } catch {
      legacy = undefined;
    }
    if (legacy?.url && !(await this.kv.get(SYNC))) await this.setSync({ url: legacy.url, token: legacy.token ?? "", ...(legacy.collab === undefined ? {} : { collab: legacy.collab }) });
    storage?.removeItem(LEGACY_SYNC_KEY);
  }
}

/** Speicher in einer Map (Tests, oder wenn IndexedDB fehlt: dann nur für diese Sitzung). */
export function memoryKV(): SecretKV & { map: Map<string, unknown> } {
  const map = new Map<string, unknown>();
  return {
    map,
    get: async (k) => map.get(k),
    add: async (k, v) => {
      if (map.has(k)) throw new Error("Already exists");
      map.set(k, v);
    },
    set: async (k, v) => void map.set(k, v),
    delete: async (k) => void map.delete(k),
    deleteIf: async (k, test) => { if (map.has(k) && test(map.get(k))) map.delete(k); },
  };
}

export interface IndexedDBKVOptions {
  factory?: IDBFactory;
  /** So lange (ms) darf eine Antwort dauern, bevor noch einmal gefragt wird. */
  answerMs?: number;
  /** So oft wird gefragt, bevor es als gescheitert gilt. */
  tries?: number;
  /** Gibt es die Datenbank womöglich noch nicht? Dann erst nachsehen, statt sie zum Lesen anzulegen. */
  mayBeMissing?: () => boolean;
}

/** Die Verbindung zur Datenbank ist weg oder antwortet nicht (WebKit: „Connection to Indexed Database server lost“). */
const connectionLost = (e: unknown) => /^(InvalidStateError|UnknownError|TimeoutError)$/.test(String((e as { name?: unknown } | null)?.name));
const noAnswer = () => Object.assign(new Error("IndexedDB did not answer"), { name: "TimeoutError" });

/**
 * IndexedDB „based-secrets“, ein Objektspeicher „kv“.
 *
 * Der Start wartet auf diese Datei (Sync-Server), deshalb darf sie ihn nie aufhalten: WebKit lässt `open` vereinzelt
 * ohne jedes Ereignis liegen und verliert Verbindungen, wenn sein Speicherprozess neu startet. Kommt keine Antwort, wird
 * noch einmal gefragt, und die erste Antwort gilt – eine nur langsame Platte (alles wartet auf fsync) verliert dadurch
 * nichts. Eine verlorene Verbindung wird neu geöffnet, ein Fehlschlag nicht für die ganze Sitzung gemerkt.
 */
export function indexedDBKV(name = "based-secrets", opts: IndexedDBKVOptions = {}): SecretKV {
  const factory = () => opts.factory ?? indexedDB;
  const answerMs = opts.answerMs ?? 3000;
  let tries = opts.tries ?? 4;
  let opened: Promise<IDBDatabase> | undefined;

  const open = () => new Promise<IDBDatabase>((resolve, reject) => {
    let asked = 0;
    let waiting = 0;
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (run: () => void) => { done = true; clearTimeout(timer); run(); };
    const failed = (e: unknown) => {
      waiting -= 1;
      if (done || waiting > 0) return;
      clearTimeout(timer);
      if (asked < tries) timer = setTimeout(ask, 150);
      // Gibt es hier gar kein IndexedDB (manche privaten Fenster), nicht bei jedem Lesen wieder warten.
      else { tries = 1; finish(() => reject(e instanceof Error ? e : new Error("IndexedDB"))); }
    };
    const ask = () => {
      asked += 1;
      waiting += 1;
      timer = setTimeout(() => (asked < tries ? ask() : finish(() => reject(noAnswer()))), answerMs);
      let req: IDBOpenDBRequest;
      try { req = factory().open(name, 1); } catch (e) { failed(e); return; }
      req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains("kv")) req.result.createObjectStore("kv"); };
      req.onsuccess = () => {
        const d = req.result;
        if (done) { d.close(); return; }
        finish(() => resolve(d));
      };
      req.onerror = () => failed(req.error ?? new Error("IndexedDB"));
    };
    ask();
  });

  const db = (): Promise<IDBDatabase> => {
    if (opened) return opened;
    const p = (opened = open());
    const forget = () => { if (opened === p) opened = undefined; };
    p.then((d) => {
      d.onclose = forget;
      d.onversionchange = () => { forget(); d.close(); };
    }, forget);
    return p;
  };

  const once = <T>(d: IDBDatabase, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>, limit = mode === "readonly") => new Promise<T>((resolve, reject) => {
    const tx = d.transaction("kv", mode);
    const req = fn(tx.objectStore("kv"));
    // Ein Schreiben hat keine Frist: eines, das noch unterwegs ist, darf ein späteres nie überholen. Ausnahme `deleteIf`:
    // Der Abbruch nimmt es zurück, danach löscht es nichts mehr.
    const timer = limit ? setTimeout(() => {
      reject(noAnswer());
      if (mode === "readwrite") try { tx.abort(); } catch { /* schon fertig */ }
    }, answerMs) : undefined;
    const end = (run: () => void) => { clearTimeout(timer); run(); };
    tx.oncomplete = () => end(() => resolve(req.result));
    tx.onerror = () => end(() => reject(tx.error ?? new Error("IndexedDB")));
    tx.onabort = () => end(() => reject(tx.error ?? new Error("IndexedDB")));
  });
  const run = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>, limit?: boolean): Promise<T> => {
    for (let round = 1; ; round++) {
      const p = db();
      const d = await p;
      try {
        return await once(d, mode, fn, limit);
      } catch (e) {
        if (round >= 3 || !connectionLost(e)) throw e;
        if (opened === p) opened = undefined;
        // `close` wartet auf laufende Transaktionen, bricht also nichts ab, was noch ankommt.
        try { d.close(); } catch { /* schon zu */ }
      }
    }
  };

  let looked: { at: number; absent: Promise<boolean> } | undefined;
  /** Wer nie einen Server oder Schlüssel gespeichert hat, hat keine Datenbank. Sie nur zum Lesen anzulegen kostet in
   *  WebKit rund 20 fsync, und der Start wartet darauf (300 ms je fsync: 23 s leeres Fenster, 25.12.2026). Bleibt die
   *  Antwort aus, länger warten als bei `open`: das stünde in derselben Schlange und täte noch mehr. */
  const missing = async (): Promise<boolean> => {
    if (opened || !opts.mayBeMissing?.()) return false;
    // Der Start liest mehrere Schlüssel nacheinander: einmal fragen genügt. Speichert inzwischen dieses Fenster, ist
    // `opened` gesetzt; speichert ein anderes, sagt es `mayBeMissing`.
    if (!looked || Date.now() - looked.at > 2000) looked = { at: Date.now(), absent: look() };
    return (await looked.absent) && !opened;
  };
  const look = async (): Promise<boolean> => {
    const f = factory();
    if (typeof f.databases !== "function") return false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<undefined>((r) => { timer = setTimeout(() => r(undefined), answerMs * tries); });
    const list = await Promise.race([f.databases().catch(() => undefined), late]);
    clearTimeout(timer);
    return !!list && !list.some((d) => d.name === name);
  };

  return {
    get: async (k) => ((await missing()) ? undefined : run("readonly", (s) => s.get(k) as IDBRequest<unknown>)),
    add: async (k, v) => void (await run("readwrite", (s) => s.add(v, k))),
    set: async (k, v) => void (await run("readwrite", (s) => s.put(v, k))),
    delete: async (k) => void (await run("readwrite", (s) => s.delete(k))),
    deleteIf: async (k, test) => void (await run("readwrite", (s) => {
      const read = s.get(k) as IDBRequest<unknown>;
      read.onsuccess = () => { if (read.result !== undefined && test(read.result)) s.delete(k); };
      return read;
    }, true)),
  };
}
