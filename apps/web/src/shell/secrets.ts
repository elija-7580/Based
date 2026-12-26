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
  };
}

/** IndexedDB „based-secrets“, ein Objektspeicher „kv“. */
export function indexedDBKV(name = "based-secrets"): SecretKV {
  let opened: Promise<IDBDatabase> | undefined;
  const db = () =>
    (opened ??= new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(name, 1);
      req.onupgradeneeded = () => req.result.createObjectStore("kv");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("IndexedDB"));
    }));
  const run = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const d = await db();
    return new Promise<T>((resolve, reject) => {
      const tx = d.transaction("kv", mode);
      const req = fn(tx.objectStore("kv"));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB"));
      tx.onabort = () => reject(tx.error ?? new Error("IndexedDB"));
    });
  };
  return {
    get: (k) => run("readonly", (s) => s.get(k)),
    add: async (k, v) => void (await run("readwrite", (s) => s.add(v, k))),
    set: async (k, v) => void (await run("readwrite", (s) => s.put(v, k))),
    delete: async (k) => void (await run("readwrite", (s) => s.delete(k))),
  };
}
