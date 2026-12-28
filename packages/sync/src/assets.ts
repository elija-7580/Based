// BSD-78: Dateien (Bilder, Anhänge) über den Server-Sync. Bytes liegen pro Gerät in einem Blob-Speicher
// (`AssetBlobStore`: OPFS im Browser-Worker, Speicher in Tests) unter ihrem SHA-256; die `AssetRef` im Record trägt
// den Hash als `id`. `AssetSync` lädt neue Blobs in Stücken hoch (Warteschlange in `meta`, überlebt Neustarts,
// setzt nach Abbruch beim Stand des Servers fort) und holt fehlende erst, wenn sie gebraucht werden.
// Protokoll: docs/sync-protocol.md, Abschnitt „Assets“. Logs nennen nie Dateinamen oder Inhalte.

import { limitedFetch } from "./deadline.js";

export const ASSET_HASH = /^[0-9a-f]{64}$/;
/** Ist die `id` einer AssetRef ein Inhalts-Hash (über den Server übertragbar)? Die Swift-App vergibt UUIDs. */
export const isAssetHash = (id: string): boolean => ASSET_HASH.test(id);
/** Laufender Download und die Servereinstellung (`generation`), zu der er gehört. */
type Download = { generation: number; bytes: Promise<Uint8Array> };
/** So viele Dateien hintereinander dürfen beim Hochladen scheitern, dann liegt es wohl am Server: Pause. */
const STUCK_IN_A_ROW = 3;
export const ASSET_QUEUE_KEY = "assets.uploads";
export const DEFAULT_ASSET_CHUNK = 1 << 20; // 1 MiB

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Blob-Speicher eines Geräts, Schlüssel = SHA-256 (hex). */
export interface AssetBlobStore {
  has(hash: string): Promise<boolean>;
  get(hash: string): Promise<Uint8Array | undefined>;
  put(hash: string, bytes: Uint8Array): Promise<void>;
  delete(hash: string): Promise<void>;
  list(): Promise<string[]>;
}

export class MemoryAssetBlobStore implements AssetBlobStore {
  readonly blobs = new Map<string, Uint8Array>();
  async has(hash: string) {
    return this.blobs.has(hash);
  }
  async get(hash: string) {
    return this.blobs.get(hash);
  }
  async put(hash: string, bytes: Uint8Array) {
    this.blobs.set(hash, bytes);
  }
  async delete(hash: string) {
    this.blobs.delete(hash);
  }
  async list() {
    return [...this.blobs.keys()];
  }
}

/** Wie in `AssetRef` (@based/core): `id` ist hier der SHA-256. */
export interface StoredAsset {
  id: string;
  name: string;
  size: number;
  mime?: string;
}

export type AssetErrorCode =
  /** Kein Server eingestellt. */
  | "no-server"
  /** Der Server kennt keine Assets (älterer Server, Swift-Server). */
  | "unsupported"
  /** Netzfehler; wird später erneut versucht. */
  | "offline"
  | "unauthorized"
  /** Größer als die Grenze des Servers. */
  | "too-large"
  /** Der Server hat die Datei (noch) nicht: das Quellgerät hat sie noch nicht hochgeladen. */
  | "missing"
  /** Bytes passen nicht zum Hash. */
  | "corrupt"
  /** Kein Inhalts-Hash (Datei aus der Swift-App, nur dort vorhanden). */
  | "not-addressable"
  | "http";

export class AssetError extends Error {
  constructor(
    readonly code: AssetErrorCode,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "AssetError";
  }
}

export interface QueuedUpload {
  hash: string;
  size: number;
  /**
   * Endgültig gescheitert (wird nicht erneut versucht, bleibt sichtbar). `missing`: die Bytes liegen nicht mehr auf
   * diesem Gerät – nichts hochzuladen, aber ein Record nennt die Datei vielleicht noch. Neu einstellen (`configure`,
   * also auch jeder Start) oder erneutes Hinzufügen versucht es wieder.
   */
  failed?: "too-large" | "rejected" | "missing";
}

export interface AssetSyncStatus {
  /** Dateien, die noch hochgeladen werden müssen. */
  pending: number;
  /** Bytes davon, die der Server schon hat (laufender Upload) und Gesamtgröße. */
  uploadedBytes: number;
  totalBytes: number;
  downloading: number;
  /** Endgültig abgelehnte Uploads (zu groß …). */
  failed: number;
  /** Davon: zu groß für den Server. */
  tooLarge: number;
  /** Davon: die Datei liegt nicht mehr auf diesem Gerät. */
  missing: number;
  lastError?: AssetErrorCode;
}

/** Der Teil von `SqlitePersistence`, den die Warteschlange braucht. */
export interface AssetMetaStore {
  meta(key: string): string | undefined;
  setMeta(key: string, value: string | undefined): void;
}

export interface AssetServer {
  /** z. B. https://based.example.com (ohne /sync). */
  baseURL: string;
  token: string;
}

export interface AssetSyncOptions {
  server?: AssetServer;
  fetch?: typeof fetch;
  /** Zeitgrenze einer Anfrage (Standard `REQUEST_LIMIT_MS`). */
  requestLimitMs?: number;
  /** Bytes pro Stück (Upload und Download). */
  chunkSize?: number;
  onStatus?: (status: AssetSyncStatus) => void;
  log?: (level: "info" | "warning" | "error", message: string) => void;
  /** Wartezeit nach einem gescheiterten Durchlauf: verdoppelt sich von `minMs` bis `maxMs`. */
  backoff?: { minMs: number; maxMs: number };
}

interface ServerLimits {
  maxBytes: number;
  chunkBytes: number;
}

export class AssetSync {
  private server: AssetServer | undefined;
  private readonly fetcher: typeof fetch;
  private readonly chunkSize: number;
  private readonly backoff: { minMs: number; maxMs: number };
  private queue: QueuedUpload[];
  private flushing: Promise<void> | undefined;
  private again = false;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private retryDelay: number;
  private stopped = false;
  /** Zählt mit jedem `configure` hoch: Antworten des vorigen Servers gelten nicht für den neuen. */
  private generation = 0;
  private limits: ServerLimits | null | undefined; // null = Server kennt keine Assets
  private readonly downloads = new Map<string, Download>();
  /** Angefangene Downloads (Stücke im Speicher): der nächste Versuch setzt dort fort. */
  private readonly partial = new Map<string, { chunks: Uint8Array[]; received: number }>();
  private uploadedBytes = 0;
  private lastError: AssetErrorCode | undefined;

  constructor(
    readonly blobs: AssetBlobStore,
    private readonly metaStore: AssetMetaStore,
    private readonly opts: AssetSyncOptions = {},
  ) {
    this.server = opts.server ? { baseURL: opts.server.baseURL.replace(/\/+$/, ""), token: opts.server.token } : undefined;
    this.fetcher = limitedFetch(opts.fetch ?? ((...a) => fetch(...a)), opts.requestLimitMs, (method, url) => (/\/(status|info)$/.test(url) ? `${method} state` : `${method} data`));
    this.chunkSize = opts.chunkSize ?? DEFAULT_ASSET_CHUNK;
    this.backoff = opts.backoff ?? { minMs: 2_000, maxMs: 300_000 };
    this.retryDelay = this.backoff.minMs;
    this.queue = this.loadQueue();
  }

  // MARK: Zustand

  /** Die gespeicherte Warteschlange ließ sich nicht lesen: vor dem nächsten Schreiben noch einmal, statt sie zu ersetzen. */
  private unread = false;

  private loadQueue(): QueuedUpload[] {
    let text: string | undefined;
    try {
      text = this.metaStore.meta(ASSET_QUEUE_KEY);
    } catch {
      this.unread = true;
      return [];
    }
    this.unread = false;
    try {
      const v = JSON.parse(text ?? "[]") as unknown;
      if (!Array.isArray(v)) return [];
      return v.filter((x): x is QueuedUpload => typeof x === "object" && x !== null && isAssetHash((x as QueuedUpload).hash) && typeof (x as QueuedUpload).size === "number");
    } catch {
      return [];
    }
  }

  private saveQueue() {
    if (this.unread) {
      const stored = this.loadQueue();
      if (this.unread) throw new AssetError("http", "The list of waiting uploads can't be read");
      const known = new Set(this.queue.map((q) => q.hash));
      this.queue = [...stored.filter((q) => !known.has(q.hash)), ...this.queue];
    }
    this.metaStore.setMeta(ASSET_QUEUE_KEY, this.queue.length > 0 ? JSON.stringify(this.queue) : undefined);
  }

  /** BSD-368: Ist ein Server eingestellt? Ohne Server wartet die Warteschlange still (nichts „lädt hoch“). */
  get configured(): boolean {
    return this.server !== undefined;
  }

  /** Hashes in der Warteschlange (Tests, Diagnose). */
  get queued(): readonly QueuedUpload[] {
    return this.queue;
  }

  status(): AssetSyncStatus {
    const open = this.queue.filter((q) => !q.failed);
    const count = (why: QueuedUpload["failed"]) => this.queue.filter((q) => q.failed === why).length;
    const s: AssetSyncStatus = {
      pending: open.length,
      uploadedBytes: this.uploadedBytes,
      totalBytes: open.reduce((n, q) => n + q.size, 0),
      downloading: this.downloads.size,
      failed: this.queue.length - open.length,
      tooLarge: count("too-large"),
      missing: count("missing"),
    };
    if (this.lastError) s.lastError = this.lastError;
    return s;
  }

  private emit() {
    this.opts.onStatus?.(this.status());
  }

  /** Server wechseln oder abschalten. Die Warteschlange bleibt; abgelehnte Uploads werden neu versucht. */
  configure(server: AssetServer | undefined) {
    this.server = server ? { baseURL: server.baseURL.replace(/\/+$/, ""), token: server.token } : undefined;
    this.generation += 1;
    this.limits = undefined;
    this.lastError = undefined;
    this.partial.clear();
    for (const q of this.queue) delete q.failed;
    this.saveQueue();
    this.retryDelay = this.backoff.minMs;
    this.stopped = false;
    if (this.server) this.flushSoon(0);
    this.emit();
  }

  /** Danach gehört die gespeicherte Warteschlange vielleicht schon einem Nachfolger: ein laufender Upload schreibt sie nicht mehr. */
  stop() {
    this.stopped = true;
    this.generation += 1;
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
  }

  // MARK: HTTP

  private async http(method: string, path: string, init: { body?: Uint8Array; headers?: Record<string, string> } = {}): Promise<Response> {
    const server = this.server;
    if (!server) throw new AssetError("no-server", "No sync server configured");
    const req: RequestInit = { method, headers: { Authorization: `Bearer ${server.token}`, ...(init.headers ?? {}) } };
    if (init.body) {
      req.body = init.body as Uint8Array<ArrayBuffer>;
      (req.headers as Record<string, string>)["Content-Type"] = "application/octet-stream";
    }
    let res: Response;
    try {
      res = await this.fetcher(`${server.baseURL}/${path}`, req);
    } catch {
      throw new AssetError("offline", "The sync server can't be reached");
    }
    if (res.status === 401 || res.status === 403) throw new AssetError("unauthorized", "The sync server rejected the token", res.status);
    return res;
  }

  /** Grenzen aus /sync/v2/info; `null`, wenn der Server keine Assets kennt. */
  private async serverLimits(): Promise<ServerLimits | null> {
    if (this.limits !== undefined) return this.limits;
    const generation = this.generation;
    const res = await this.http("GET", "sync/v2/info");
    if (!res.ok) throw new AssetError("http", `HTTP ${res.status} on sync/v2/info`, res.status);
    const info = (await res.json()) as { assets?: { maxBytes?: unknown; chunkBytes?: unknown } } | null;
    const a = info?.assets;
    const limits = a && typeof a.maxBytes === "number" && typeof a.chunkBytes === "number" ? { maxBytes: a.maxBytes, chunkBytes: a.chunkBytes } : null;
    // Nur merken, wenn die Antwort vom jetzt eingestellten Server stammt.
    if (generation === this.generation) this.limits = limits;
    return limits;
  }

  // MARK: Hochladen

  /**
   * Neue Datei: lokal speichern und zum Hochladen vormerken. Gibt die Referenz für den Record zurück
   * (`id` = SHA-256; dieselben Bytes ergeben dieselbe Referenz).
   */
  async add(bytes: Uint8Array, name: string, mime?: string): Promise<StoredAsset> {
    return (await this.addTracked(bytes, name, mime)).ref;
  }

  /** Wie `add`; `created` = die Bytes lagen vorher nicht auf diesem Gerät (BSD-283: nur solche darf ein Abbruch entfernen). */
  async addTracked(bytes: Uint8Array, name: string, mime?: string): Promise<{ ref: StoredAsset; created: boolean }> {
    const hash = await sha256Hex(bytes);
    const created = !(await this.blobs.has(hash));
    if (created) await this.blobs.put(hash, bytes);
    this.enqueue(hash, bytes.length);
    const ref: StoredAsset = { id: hash, name: name || "file", size: bytes.length };
    if (mime) ref.mime = mime;
    return { ref, created };
  }

  /**
   * BSD-283: Datei eines abgebrochenen Imports wieder entfernen (lokal und aus der Upload-Warteschlange). Der Aufrufer
   * stellt sicher, dass kein Record darauf zeigt. Schon hochgeladene Bytes bleiben auf dem Server (kein Löschweg).
   */
  async discard(hash: string) {
    if (this.stopped) this.queue = this.loadQueue();
    const before = this.queue.length;
    this.queue = this.queue.filter((q) => q.hash !== hash);
    if (this.queue.length !== before) { this.saveQueue(); this.emit(); }
    await this.blobs.delete(hash);
  }

  /** Gescheiterte Einträge vergessen, die nichts mehr nennt (`used`): sonst stünde ihre Meldung für immer da. Die Bytes bleiben. */
  dropFailed(used: ReadonlySet<string>) {
    const left = this.queue.filter((q) => !q.failed || used.has(q.hash));
    if (left.length === this.queue.length) return;
    this.queue = left;
    this.saveQueue();
    this.emit();
  }

  /** Alles, was auf diesem Gerät liegt, noch einmal anbieten; was der Server schon hat, kostet je Datei eine Nachfrage. */
  async enqueueAll() {
    const generation = this.generation;
    const local = await this.blobs.list();
    // Inzwischen beendet: Die gespeicherte Liste gehört vielleicht schon einem Nachfolger, der darin eigene Dateien hat.
    if (this.stopped && generation !== this.generation) throw new AssetError("http", "sync stopped while the files were listed");
    const before = this.queue;
    const known = new Set(before.map((q) => q.hash));
    const more = local.filter((h) => !known.has(h));
    if (more.length === 0) return;
    this.queue = before.concat(more.map((hash) => ({ hash, size: 0 })));
    try {
      this.saveQueue();
    } catch (e) {
      // Nicht gespeichert, nicht vorgemerkt: sonst hielte der nächste Versuch die Dateien für erledigt.
      this.queue = before;
      throw e;
    }
    this.emit();
  }

  /** Einen lokal vorhandenen Blob (erneut) zum Hochladen vormerken. */
  enqueue(hash: string, size: number) {
    if (this.stopped) this.queue = this.loadQueue();
    const existing = this.queue.find((q) => q.hash === hash);
    if (existing) delete existing.failed;
    else this.queue.push({ hash, size });
    this.saveQueue();
    this.emit();
    this.flushSoon(0);
  }

  private flushSoon(delay: number) {
    if (this.stopped || !this.server) return;
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      void this.flush();
    }, delay);
  }

  /**
   * Die Warteschlange einmal abarbeiten. Wirft nicht: bei Netzfehlern bleibt der Rest stehen und wird mit
   * wachsendem Abstand erneut versucht; zu große oder abgelehnte Dateien werden als gescheitert markiert.
   */
  flush(): Promise<void> {
    if (this.flushing) {
      this.again = true;
      return this.flushing;
    }
    this.flushing = (async () => {
      try {
        do {
          this.again = false;
          await this.flushOnce();
        } while (this.again && !this.stopped);
      } finally {
        this.flushing = undefined;
      }
    })();
    return this.flushing;
  }

  private async flushOnce() {
    if (!this.server || this.queue.every((q) => q.failed)) return;
    // Wechselt der Server während des Durchlaufs, gehört jedes Ergebnis dem alten: nichts davon in die Warteschlange
    // schreiben (ein „fertig“ des alten Servers ließe die Datei auf dem neuen für immer fehlen), neu anfangen.
    const generation = this.generation;
    const switched = () => {
      if (generation === this.generation) return false;
      this.again = true;
      return true;
    };
    try {
      const limits = await this.serverLimits();
      if (switched()) return;
      if (limits === null) throw new AssetError("unsupported", "This sync server doesn't store files");
      /** Der erste Fehler, der nur eine Datei betraf: Die übrigen kommen trotzdem an die Reihe. */
      let stuck: { error: unknown } | undefined;
      let inARow = 0;
      for (const item of [...this.queue]) {
        if (item.failed || !this.queue.includes(item)) continue;
        let outcome: Awaited<ReturnType<AssetSync["upload"]>>;
        try {
          outcome = await this.upload(item, limits, switched);
        } catch (e) {
          if (switched()) return;
          // Keine Verbindung oder kein Zugang trifft jede Datei: Pause.
          if (e instanceof AssetError && e.code !== "http") throw e;
          stuck ??= { error: e };
          // Ans Ende: Beim nächsten Versuch sind zuerst die anderen dran, auch wenn mehrere dauerhaft scheitern.
          this.queue = [...this.queue.filter((q) => q !== item), item];
          this.saveQueue();
          if (++inARow >= STUCK_IN_A_ROW) break;
          continue;
        }
        if (switched()) return;
        inARow = 0;
        if (outcome === "done") this.queue = this.queue.filter((q) => q.hash !== item.hash);
        else item.failed = outcome;
        this.uploadedBytes = 0;
        this.saveQueue();
        this.emit();
      }
      this.uploadedBytes = 0;
      if (stuck) throw stuck.error;
      this.lastError = undefined;
      this.retryDelay = this.backoff.minMs;
    } catch (e) {
      if (switched()) return;
      const code = e instanceof AssetError ? e.code : "http";
      this.lastError = code;
      this.opts.log?.(code === "offline" ? "info" : "warning", `Assets: upload paused (${code})`);
      // Ein Server ohne Assets ändert sich nicht von selbst: erst bei neuer Einstellung wieder versuchen.
      if (code !== "unsupported") {
        this.flushSoon(this.retryDelay);
        this.retryDelay = Math.min(this.retryDelay * 2, this.backoff.maxMs);
      }
    }
    this.emit();
  }

  private async upload(item: QueuedUpload, limits: ServerLimits, switched: () => boolean): Promise<"done" | "too-large" | "rejected" | "missing"> {
    const bytes = await this.blobs.get(item.hash);
    if (!bytes) {
      // Nicht still aus der Warteschlange nehmen: ein Record nennt die Datei vielleicht, und kein Gerät hat sie mehr.
      this.opts.log?.("warning", "Assets: a queued file is no longer on this device; marked as failed");
      return "missing";
    }
    item.size = bytes.length; // `enqueueAll` kennt die Größe noch nicht
    if (bytes.length > limits.maxBytes) return "too-large";
    const path = `sync/v2/asset/${item.hash}`;
    const statusRes = await this.http("GET", `${path}/status`);
    if (!statusRes.ok) throw new AssetError("http", `HTTP ${statusRes.status} on asset status`, statusRes.status);
    const status = (await statusRes.json()) as { complete?: boolean; received?: number; size?: number } | null;
    // Aus der Warteschlange nur auf ein eindeutiges Ja, das zu dieser Datei passt.
    const complete = (r: { complete?: unknown; size?: unknown } | null) => r?.complete === true && (r.size === undefined || r.size === bytes.length);
    if (complete(status)) return "done"; // der Server hat die Datei schon (anderes Gerät, früherer Versuch)
    let offset = typeof status?.received === "number" && status.received <= bytes.length ? status.received : 0;
    const step = Math.max(1, Math.min(this.chunkSize, limits.chunkBytes));
    let restarts = 0;
    for (;;) {
      // Der Rest der Datei gehört nicht auf einen anderen Server; `flush` fängt dort von vorn an.
      if (switched()) throw new AssetError("http", "sync server changed during the upload");
      this.uploadedBytes = offset;
      this.emit();
      const chunk = bytes.subarray(offset, Math.min(offset + step, bytes.length));
      const res = await this.http("PUT", `${path}?offset=${offset}&total=${bytes.length}`, { body: chunk });
      const reply = (await res.json().catch(() => ({}))) as { complete?: boolean; received?: number; size?: number };
      if (res.ok) {
        if (complete(reply)) return "done";
        const next = typeof reply.received === "number" ? reply.received : offset + chunk.length;
        if (next >= bytes.length) throw new AssetError("http", "asset upload did not complete");
        // Ein Server, der Stücke annimmt, ohne voranzukommen, darf den Upload nicht endlos kreisen lassen: Fehler,
        // die Datei bleibt vorgemerkt und wird mit wachsendem Abstand erneut versucht.
        if (!Number.isFinite(next) || next <= offset) throw new AssetError("http", "asset upload did not advance");
        offset = next;
        continue;
      }
      if (res.status === 413) return "too-large";
      if ((res.status === 409 || res.status === 422) && restarts < 2) {
        // 409: der Server steht woanders (anderer Upload derselben Datei) → dort weiter. 422: Teil-Upload passte nicht → von vorn.
        restarts += 1;
        offset = res.status === 409 && typeof reply.received === "number" && reply.received <= bytes.length ? reply.received : 0;
        continue;
      }
      if (res.status === 422 || res.status === 400) return "rejected";
      throw new AssetError("http", `HTTP ${res.status} on asset upload`, res.status);
    }
  }

  // MARK: Herunterladen

  /** Liegt die Datei auf diesem Gerät? */
  hasLocal(hash: string): Promise<boolean> {
    return this.blobs.has(hash);
  }

  /**
   * Bytes einer Datei: lokal, sonst vom Server (in Stücken, geprüft gegen den Hash, danach lokal gespeichert).
   * Wirft `AssetError` (`missing`, `offline`, `no-server`, …). Gleichzeitige Aufrufe teilen sich einen Download.
   */
  async get(hash: string, onProgress?: (received: number, total: number) => void): Promise<Uint8Array> {
    if (!isAssetHash(hash)) throw new AssetError("not-addressable", "This file is only stored on the device it was added on");
    const local = await this.blobs.get(hash);
    if (local) return local;
    const generation = this.generation;
    const running = this.downloads.get(hash);
    // Nur teilen, was denselben Server fragt: Der vorige sagt nichts darüber, was der neue hat.
    if (running?.generation === generation) return running.bytes;
    const own: Download = {
      generation,
      bytes: this.download(hash, onProgress).catch((e: unknown) => {
        // Der Server wechselte, während sie lud: Es zählt, was der neue dazu sagt.
        if (generation === this.generation || this.stopped) throw e;
        return this.get(hash, onProgress);
      }).finally(() => {
        if (this.downloads.get(hash) === own) this.downloads.delete(hash);
        this.emit();
      }),
    };
    this.downloads.set(hash, own);
    this.emit();
    return own.bytes;
  }

  private async download(hash: string, onProgress?: (received: number, total: number) => void): Promise<Uint8Array> {
    const generation = this.generation;
    const alive = () => {
      if (generation !== this.generation) throw new AssetError("http", "sync server changed during the download");
    };
    const path = `sync/v2/asset/${hash}`;
    const statusRes = await this.http("GET", `${path}/status`);
    alive();
    if (statusRes.status === 404) throw new AssetError("unsupported", "This sync server doesn't store files", 404);
    if (!statusRes.ok) throw new AssetError("http", `HTTP ${statusRes.status} on asset status`, statusRes.status);
    const status = (await statusRes.json()) as { complete?: boolean; size?: number };
    if (!status.complete || typeof status.size !== "number") throw new AssetError("missing", "This file hasn't been uploaded yet by the device it was added on");
    const total = status.size;
    const state = this.partial.get(hash) ?? { chunks: [], received: 0 };
    this.partial.set(hash, state);
    while (state.received < total) {
      const end = Math.min(state.received + this.chunkSize, total) - 1;
      alive();
      const res = await this.http("GET", path, { headers: { Range: `bytes=${state.received}-${end}` } });
      if (res.status === 404) throw new AssetError("missing", "This file is no longer on the sync server", 404);
      if (res.status !== 206 && res.status !== 200) throw new AssetError("http", `HTTP ${res.status} on asset download`, res.status);
      let chunk: Uint8Array;
      try {
        chunk = new Uint8Array(await res.arrayBuffer());
      } catch {
        throw new AssetError("offline", "The download was interrupted");
      }
      alive();
      if (res.status === 200) {
        // Server ohne Range: die ganze Datei auf einmal.
        state.chunks = [chunk];
        state.received = chunk.length;
        if (chunk.length !== total) break;
      } else {
        if (chunk.length === 0) throw new AssetError("http", "empty range from server");
        state.chunks.push(chunk);
        state.received += chunk.length;
      }
      onProgress?.(Math.min(state.received, total), total);
    }
    const bytes = new Uint8Array(state.received);
    let at = 0;
    for (const c of state.chunks) {
      bytes.set(c, at);
      at += c.length;
    }
    this.partial.delete(hash);
    if ((await sha256Hex(bytes)) !== hash) throw new AssetError("corrupt", "The downloaded file doesn't match its checksum");
    await this.blobs.put(hash, bytes);
    return bytes;
  }
}

/**
 * MIME-Typ für eine Blob-URL, aus den ersten Bytes erkannt. Nur Typen, die ein Browser gefahrlos anzeigen kann
 * (Rasterbilder, PDF, Audio, Video); alles andere – auch HTML und SVG, die in einer Blob-URL Skripte im Namen der
 * App ausführen könnten – ist `application/octet-stream` und wird damit heruntergeladen statt angezeigt.
 */
export function safeBlobType(bytes: Uint8Array): string {
  const at = (offset: number, ...sig: number[]) => sig.every((b, i) => bytes[offset + i] === b);
  const ascii = (offset: number, text: string) => at(offset, ...[...text].map((c) => c.charCodeAt(0)));
  if (at(0, 0x89, 0x50, 0x4e, 0x47)) return "image/png";
  if (at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (ascii(0, "GIF8")) return "image/gif";
  if (ascii(0, "RIFF") && ascii(8, "WEBP")) return "image/webp";
  if (ascii(0, "RIFF") && ascii(8, "WAVE")) return "audio/wav";
  if (ascii(0, "%PDF-")) return "application/pdf";
  if (ascii(0, "ID3") || at(0, 0xff, 0xfb)) return "audio/mpeg";
  if (ascii(0, "OggS")) return "audio/ogg";
  if (at(0, 0x1a, 0x45, 0xdf, 0xa3)) return "video/webm";
  if (ascii(4, "ftyp")) {
    if (ascii(8, "avif")) return "image/avif";
    if (ascii(8, "heic") || ascii(8, "heix") || ascii(8, "mif1")) return "image/heic";
    if (ascii(8, "M4A ")) return "audio/mp4";
    if (ascii(8, "qt  ")) return "video/quicktime";
    return "video/mp4";
  }
  return "application/octet-stream";
}
