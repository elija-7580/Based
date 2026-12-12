// BSD-152 Punkt 3: Sync-v2-Client nach docs/sync-protocol.md, Ablauf wie ServerSync.syncV2 in
// BasedBrain/Sync/SyncServer.swift. Push aus dem persistenten Change-Log (überlebt Neustarts), Pull in Seiten
// mit Server-Sequenz als Cursor, Long-Poll auf /sync/v2/wait, Push 1,5 s nach der letzten lokalen Änderung.
// Nur Protokoll v2 (der TS-Client kommt nach v2; ein Server ohne v2 ist ein Fehler, kein Rückfall auf v1).
import {
  compareStamps,
  keyOf,
  orphanCandidates,
  rescueOrphans,
  safeParseRecord,
  StoreReadOnlyError,
  type RecordKeyString,
  type RecordKind,
  type Stamp,
  type WireRecord,
  type WorkspaceStore,
} from "@based/core";
import type { SqlitePersistence } from "./persistence.js";

export const PUSHED_KEY = "sync.v2.pushed";
export const PULLED_KEY = "sync.v2.pulled";
/** Adresse des Servers, zu dem `pushed` und `pulled` gehören. Wechselt sie, beginnen beide Cursor bei 0. */
export const SERVER_KEY = "sync.v2.server";
/** "1": ein Voll-Pull kam mit unlesbaren Einträgen an und wird je Sitzung einmal wiederholt, bis er ganz lesbar ist. */
export const FULL_PULL_OWED_KEY = "sync.v2.fullPullOwed";
/** JSON-Liste von Record-Schlüsseln: lokale Änderungen, die beim Push nicht lesbar waren und nachgereicht werden. */
export const PUSH_DEFERRED_KEY = "sync.v2.pushDeferred";

export interface WireDeletion {
  kind: RecordKind;
  id: string;
  stamp?: Stamp;
}

export class SyncHTTPError extends Error {
  constructor(
    readonly status: number,
    readonly path: string,
    body: string,
  ) {
    super(`HTTP ${status} on ${path}${body ? `: ${body.slice(0, 200)}` : ""}`);
    this.name = "SyncHTTPError";
  }
}

/**
 * BSD-583: `info` nennt ein neueres Protokoll, als dieser Build spricht. Vor dem ersten Push anhalten (wie bei 426):
 * nichts gesendet oder geholt, Cursor bleiben stehen, lokale Änderungen warten.
 */
export class SyncProtocolError extends Error {
  constructor(readonly serverProtocol: number) {
    super(`server speaks sync protocol ${serverProtocol}, this version of Based up to ${MAX_SYNC_PROTOCOL}`);
    this.name = "SyncProtocolError";
  }
}

/** Die Sitzung wurde angehalten (`stop()`), während eine Anfrage lief: ihre Antwort wird verworfen. */
export class SyncStoppedError extends Error {
  constructor() {
    super("sync stopped");
    this.name = "SyncStoppedError";
  }
}

/** Höchstes Sync-Protokoll, das dieser Build spricht (2 = Properties im Datenbank-Record, 3 = Property-Records). */
export const MAX_SYNC_PROTOCOL = 3;

/** Status, wenn Server oder ein anderes Gerät eine neuere Version brauchen. */
export const UPDATE_TO_SYNC = "Sync paused: update Based to keep syncing. This workspace is now used by a newer version; your changes stay on this device until then.";

export type SyncLog = (level: "info" | "warning" | "error", message: string) => void;

export interface SyncClientOptions {
  /** z. B. https://based.example.com (ohne /sync). */
  baseURL: string;
  token: string;
  fetch?: typeof fetch;
  /** Records/Löschungen pro Anfrage. */
  pageSize?: number;
  /** ADR 0017 A2: Zielgröße einer Pull-Seite in Bytes, wenn der Server danach begrenzen kann (Standard 2 MiB). */
  pageBytes?: number;
  onStatus?: (status: string) => void;
  log?: SyncLog;
  /**
   * Läuft vor dem Push jeder Runde (BSD-78: Dateien hochladen, bevor die Records ankommen, die sie nennen).
   * Ein Fehler hier hält die Runde nicht auf.
   */
  beforePush?: () => Promise<void>;
  /** BSD-286: Die eigene Uhr weicht um `skewMs` (Server minus Gerät) ab bzw. stimmt wieder (`undefined`). */
  onClockSkew?: (skewMs: number | undefined) => void;
}

/** BSD-286: ab dieser Abweichung zur Server-Uhr warnt Based und stempelt mit der korrigierten Zeit. */
export const CLOCK_SKEW_LIMIT_MS = 2 * 60_000;

/**
 * BSD-286: Abweichung der Geräte-Uhr aus dem `Date`-Header einer Antwort (Server minus Gerät, ms). Die Mitte der
 * Anfrage gilt als Zeitpunkt; der Header hat Sekunden-Auflösung, daher ±1 s Toleranz. `undefined` = kein Header.
 */
export function clockSkewFrom(dateHeader: string | null, sentAt: number, receivedAt: number): number | undefined {
  if (!dateHeader) return undefined;
  const server = Date.parse(dateHeader);
  if (!Number.isFinite(server)) return undefined;
  const local = (sentAt + receivedAt) / 2;
  const diff = server - local;
  // Der Header schneidet Millisekunden ab: Abweichungen unter einer Sekunde plus halbe Laufzeit sind Rauschen.
  return Math.abs(diff) <= 1000 + (receivedAt - sentAt) / 2 ? 0 : diff;
}

export interface SyncRoundResult {
  pushed: number;
  received: number;
  fullPull: boolean;
}

const KINDS = new Set(["workspace", "block", "database", "view", "property"]);

export interface DecodedRecords {
  records: WireRecord[];
  /** Schlüssel der Einträge, die diese Version nicht lesen kann, deren Art und ID aber erkennbar sind. */
  unreadable: RecordKeyString[];
  /** Unlesbare Einträge, bei denen nicht einmal der Schlüssel erkennbar ist (oder deren Art diese Version nicht kennt). */
  unidentified: number;
}

/**
 * Liest Record-Listen Eintrag für Eintrag: ein unlesbarer wird übersprungen und gemeldet, der Rest angewendet. Was
 * übersprungen wurde, steht im Ergebnis – ein Voll-Pull darf daraus nicht schließen, der Server habe den Record nicht.
 */
export function decodeRecordList(list: unknown, log?: SyncLog): DecodedRecords {
  const out: DecodedRecords = { records: [], unreadable: [], unidentified: 0 };
  if (!Array.isArray(list)) return out;
  for (const item of list) {
    const parsed = safeParseRecord(item);
    if (parsed.ok) {
      out.records.push(parsed.record);
      continue;
    }
    log?.("warning", `Sync: skipped an unreadable record (${parsed.error.issues[0]?.message ?? "invalid"})`);
    const raw = item as { kind?: unknown; data?: { id?: unknown } | null } | null;
    const id = raw && typeof raw === "object" && raw.data && typeof raw.data === "object" ? raw.data.id : undefined;
    if (raw && typeof raw.kind === "string" && KINDS.has(raw.kind) && typeof id === "string" && id.length > 0) out.unreadable.push(keyOf(raw.kind as RecordKind, id));
    // Eine Art, die diese Version nicht kennt, kann keinem lokalen Record entsprechen: kein Schutz nötig, aber unvollständig.
    else if (raw && typeof raw.kind === "string" && !KINDS.has(raw.kind) && typeof id === "string") out.unreadable.push(`${raw.kind}:${id}` as RecordKeyString);
    else out.unidentified += 1;
  }
  return out;
}

export function decodeRecords(list: unknown, log?: SyncLog): WireRecord[] {
  return decodeRecordList(list, log).records;
}

/** `records`/`deletions` einer Antwort: fehlend = leer; alles andere als eine Liste ist eine kaputte Antwort. */
function listOf(value: unknown, what: string): unknown[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new Error(`${what} is not a list`);
  return value;
}

/** Höchstens so viele Schlüssel merkt sich `PUSH_DEFERRED_KEY` (darüber: wie früher nur gemeldet). */
const PUSH_DEFERRED_MAX = 10_000;

export function decodeDeletions(list: unknown, log?: SyncLog): { keys: RecordKeyString[]; stamps: Map<RecordKeyString, Stamp> } {
  const keys: RecordKeyString[] = [];
  const stamps = new Map<RecordKeyString, Stamp>();
  if (!Array.isArray(list)) return { keys, stamps };
  for (const d of list as Partial<WireDeletion>[]) {
    if (!d || typeof d.id !== "string" || !KINDS.has(d.kind as string)) {
      log?.("warning", "Sync: skipped an unreadable deletion");
      continue;
    }
    const key = keyOf(d.kind as RecordKind, d.id);
    keys.push(key);
    const s = d.stamp;
    if (s && typeof s.millis === "number" && typeof s.counter === "number" && typeof s.node === "string") stamps.set(key, s);
  }
  return { keys, stamps };
}

/** Antwort von /sync/v2/info, soweit der Client sie nutzt. */
export interface ServerInfo {
  /** Protokoll, das der Server mit diesem Client spricht (fehlt bei sehr alten Servern = 2). */
  protocol?: number;
  /** Höchste Änderungsnummer des Servers. */
  seq?: number;
  oldestSeq?: number;
  /** ADR 0017 A2: Zusatzfähigkeiten des Servers (fehlt bei älteren Servern). */
  sync?: { maxPage?: number; pageBytes?: boolean; gzip?: boolean };
}

/** Zielgröße einer Pull-Seite (ADR 0017 A2): groß genug für wenige Anfragen, klein genug für eine Transaktion. */
export const PULL_PAGE_BYTES = 2 * 1024 * 1024;
/** Größte Seite in Records, die der Client von sich aus verlangt. */
export const PULL_PAGE_MAX = 5000;
const GZIP_MIN_CHARS = 1024;

export interface SyncCapabilities { pullLimit: number; pullBytes: number | undefined; gzip: boolean }

/**
 * Was der Client in dieser Runde nutzt. Ohne Angaben des Servers genau das Bisherige: Seiten zu `pageSize`, kein
 * `bytes`, kein gzip – ein älterer Server bekommt unveränderte Anfragen.
 */
export function syncCapabilities(info: ServerInfo | undefined, pageSize: number, pageBytes: number): SyncCapabilities {
  const s = info?.sync;
  if (!s || typeof s !== "object") return { pullLimit: pageSize, pullBytes: undefined, gzip: false };
  const byBytes = s.pageBytes === true;
  // Größere Seiten nur zusammen mit der Byte-Grenze: 5 000 große Records wären sonst eine riesige Transaktion.
  const max = typeof s.maxPage === "number" && s.maxPage > 0 ? Math.floor(s.maxPage) : pageSize;
  return {
    pullLimit: byBytes ? Math.max(pageSize, Math.min(PULL_PAGE_MAX, max)) : pageSize,
    pullBytes: byBytes ? pageBytes : undefined,
    gzip: s.gzip === true,
  };
}

/** Text als gzip; `undefined`, wenn die Plattform keinen CompressionStream hat (dann geht er unkomprimiert). */
export async function gzipText(text: string): Promise<Uint8Array<ArrayBuffer> | undefined> {
  if (typeof CompressionStream === "undefined") return undefined;
  try {
    const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return undefined;
  }
}

export class SyncClient {
  /** ADR 0017 A2: ein komprimierter Push wurde abgelehnt – in dieser Sitzung unkomprimiert senden. */
  private gzipRefused = false;
  readonly baseURL: string;
  pageSize: number;
  lastError: string | undefined;
  /** Zeit der letzten erfolgreichen Runde (ms seit 1970). */
  lastSync: number | undefined;
  /** BSD-286: Abweichung der Geräte-Uhr zur Server-Uhr (ms, Server minus Gerät), nur wenn über der Grenze. */
  clockSkew: number | undefined;
  private readonly deviceClock: () => number;
  private readonly fetcher: typeof fetch;
  private syncing: Promise<void> | undefined;
  private rerun = false;
  private stopped = true;
  private unobserve: (() => void) | undefined;
  private pushTimer: ReturnType<typeof setTimeout> | undefined;
  private tickTimer: ReturnType<typeof setTimeout> | undefined;
  private waitAbort: AbortController | undefined;
  /** Zählt mit jedem `stop()` hoch: Anfragen einer früheren Sitzung erkennen daran, dass sie nichts mehr ändern dürfen. */
  private epoch = 0;
  /** Bricht die laufenden Anfragen einer Runde ab, wenn die Sitzung endet. */
  private roundAbort: AbortController | undefined;
  /** Der geschuldete Voll-Pull (`FULL_PULL_OWED_KEY`) wurde in dieser Sitzung schon versucht. */
  private owedTried = false;

  constructor(
    readonly store: WorkspaceStore,
    readonly persistence: SqlitePersistence,
    private readonly opts: SyncClientOptions,
  ) {
    this.baseURL = opts.baseURL.replace(/\/+$/, "");
    this.pageSize = opts.pageSize ?? 500;
    this.fetcher = opts.fetch ?? ((...a) => fetch(...a));
    this.deviceClock = store.clock.wallClock;
  }

  /**
   * BSD-286: Uhrvergleich mit dem Server. Weicht die Geräte-Uhr mehr als `CLOCK_SKEW_LIMIT_MS` ab, stempelt der Store
   * neue Änderungen mit der korrigierten Zeit (sonst gewönne bzw. verlöre jede Änderung dieses Geräts falsch).
   */
  private noteServerDate(header: string | null, sentAt: number, receivedAt: number) {
    const diff = clockSkewFrom(header, sentAt, receivedAt);
    if (diff === undefined) return;
    // Ganze Millisekunden: die Mitte der Anfrage ist bei ungerader Laufzeit ein halber Wert, und ein Stempel mit
    // Bruchteil ist kein gültiger Record (der Server lehnt den Push ab, die Zeile ist nach dem Neustart unlesbar).
    const skew = Math.abs(diff) > CLOCK_SKEW_LIMIT_MS ? Math.round(diff) : undefined;
    if (skew === undefined && this.clockSkew === undefined) return;
    if (skew !== undefined && this.clockSkew !== undefined && Math.abs(skew - this.clockSkew) < 5_000) return;
    this.clockSkew = skew;
    const device = this.deviceClock;
    this.store.clock.wallClock = skew === undefined ? device : () => Math.round(device() + skew);
    if (skew !== undefined) this.opts.log?.("warning", `Sync: this device's clock is off by ${Math.round(skew / 1000)} s; using the server's time`);
    this.opts.onClockSkew?.(skew);
  }

  // MARK: HTTP

  /**
   * `epoch`: die Sitzung, zu der die Anfrage gehört. Ist sie beim Eintreffen der Antwort beendet (`stop()`,
   * Serverwechsel), wirft die Anfrage `SyncStoppedError`, bevor Uhr, Store oder Cursor etwas davon sehen.
   */
  private async request<T>(method: "GET" | "POST", path: string, body?: unknown, signal?: AbortSignal, gzip = false, epoch = this.epoch): Promise<T> {
    const alive = () => {
      if (epoch !== this.epoch) throw new SyncStoppedError();
    };
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.opts.token}`,
      // BSD-30: Protokoll 3, wenn dieser Store Properties als eigene Records führt – der Server weist das andere ab
      "X-Based-Protocol": this.store.propertyRecords ? "3" : "2",
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    };
    const init: RequestInit = { method, headers };
    if (body !== undefined) {
      const text = JSON.stringify(body);
      // ADR 0017 A2: Push komprimiert, wenn der Server es angekündigt hat und die Plattform es kann.
      const packed = gzip && text.length >= GZIP_MIN_CHARS ? await gzipText(text) : undefined;
      if (packed) {
        headers["Content-Encoding"] = "gzip";
        init.body = packed;
      } else init.body = text;
    }
    if (signal) init.signal = signal;
    alive();
    const sentAt = this.deviceClock();
    let res: Response;
    try {
      res = await this.fetcher(`${this.baseURL}/${path}`, init);
    } catch (e) {
      alive(); // abgebrochen, weil die Sitzung endete: kein Netzfehler
      throw e;
    }
    alive();
    this.noteServerDate(res.headers.get("date"), sentAt, this.deviceClock());
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      alive();
      throw new SyncHTTPError(res.status, path.split("?")[0] ?? path, text);
    }
    const parsed = (await res.json()) as T;
    alive();
    return parsed;
  }

  // MARK: Runden

  /** Eine Sync-Runde; läuft schon eine, geht diese danach noch einmal herum (BSD-72). */
  async syncNow(): Promise<void> {
    if (this.syncing) {
      this.rerun = true;
      return this.syncing;
    }
    this.syncing = (async () => {
      try {
        let rounds = 0;
        do {
          this.rerun = false;
          rounds += 1;
          await this.syncOnceReporting();
        } while (this.rerun && rounds < 4 && !this.store.isReadOnly);
      } finally {
        this.syncing = undefined;
      }
    })();
    return this.syncing;
  }

  private async syncOnceReporting() {
    // Ohne Speichern keine Pulls: der Cursor würde an nie gespeicherten Änderungen vorbeiziehen.
    if (this.store.isReadOnly) {
      this.lastError = "read-only";
      this.opts.onStatus?.("Sync paused: Based can't save changes on this device");
      return;
    }
    const epoch = this.epoch;
    try {
      const r = await this.syncOnce();
      if (epoch !== this.epoch) return;
      this.lastError = undefined;
      this.lastSync = Date.now();
      this.opts.onStatus?.(`Synced · live (protocol v${this.store.propertyRecords ? 3 : 2})${r.received > 0 ? ` · ${r.received} changes` : ""}`);
    } catch (e) {
      // Die Sitzung wurde währenddessen beendet: kein Status, kein Fehler – die nächste Sitzung meldet sich selbst.
      if (epoch !== this.epoch || e instanceof SyncStoppedError) return;
      this.lastError = e instanceof Error ? e.message : String(e);
      this.opts.log?.("error", `Sync error: ${this.lastError}`);
      // 426: der Server spricht ein neueres Sync-Protokoll. Nichts geht verloren (Cursor bleiben stehen, eigene
      // Änderungen warten auf dem Gerät) – der Nutzer muss nur wissen, was zu tun ist.
      if ((e instanceof SyncHTTPError && e.status === 426) || e instanceof SyncProtocolError) {
        this.lastError = UPDATE_TO_SYNC;
        this.opts.onStatus?.(UPDATE_TO_SYNC);
      } else this.opts.onStatus?.(e instanceof StoreReadOnlyError ? "Sync paused: Based can't save changes on this device" : `Sync error: ${this.lastError}`);
    }
  }

  /**
   * Push, dann Pull. Wirft bei Netz-, Server- oder Speicherfehlern (Cursor bleiben dann stehen) und mit
   * `SyncStoppedError`, wenn die Sitzung währenddessen beendet wurde (dann ist nichts mehr geändert worden).
   */
  async syncOnce(): Promise<SyncRoundResult> {
    const result: SyncRoundResult = { pushed: 0, received: 0, fullPull: false };
    const log = this.opts.log;
    // Alles, was nach einem `await` Store, Cursor oder Status anfasst, gehört zu dieser Sitzung – oder unterbleibt.
    const epoch = this.epoch;
    const alive = () => {
      if (epoch !== this.epoch) throw new SyncStoppedError();
    };
    const signal = (this.roundAbort = new AbortController()).signal;

    try {
      await this.opts.beforePush?.();
    } catch {
      log?.("warning", "Sync: step before push failed");
    }
    alive();

    // ADR 0017 A2: einmal je Runde fragen, was der Server kann (größere Seiten, Grenze nach Bytes, gzip). Scheitert
    // die Anfrage oder nennt der Server nichts, bleibt alles wie bisher (Seiten zu `pageSize`, unkomprimiert).
    const info = await this.serverInfo(epoch, signal);
    // BSD-583: Ein Server mit neuerem Protokoll (z. B. v4 nach der Beta) – vor dem ersten Push anhalten, statt
    // Records zu schicken, die er anders liest. Ein späterer Server, der diesen Client noch bedient, nennt in `info`
    // das Protokoll aus dessen Header (docs/sync-protocol.md).
    if (typeof info?.protocol === "number" && Number.isInteger(info.protocol) && info.protocol > MAX_SYNC_PROTOCOL) {
      throw new SyncProtocolError(info.protocol);
    }
    const caps = syncCapabilities(info, this.pageSize, this.opts.pageBytes ?? PULL_PAGE_BYTES);
    this.bindCursors(info);

    /** Ein Push samt Antwort. `sent`: Stempel der gesendeten Records (Löschungen: `undefined`). */
    const push = async (records: WireRecord[], deletions: WireDeletion[]) => {
      type PushReply = { newer?: unknown; deleted?: unknown; seq?: number; rejected?: unknown; restamped?: unknown };
      const sent = new Map<RecordKeyString, Stamp | undefined>();
      for (const r of records) sent.set(keyOf(r.kind, r.data.id), r.data.stamp as Stamp | undefined);
      for (const d of deletions) sent.set(keyOf(d.kind, d.id), undefined);
      let reply: PushReply;
      try {
        reply = await this.request<PushReply>("POST", "sync/v2/push", { records, deletions }, signal, caps.gzip && !this.gzipRefused, epoch);
      } catch (e) {
        // Etwas zwischen Gerät und Server (Proxy) nimmt den komprimierten Körper nicht an: einmal unkomprimiert
        // wiederholen und für diese Sitzung dabei bleiben – sonst scheitert jede Runde gleich.
        if (!(caps.gzip && !this.gzipRefused && e instanceof SyncHTTPError && (e.status === 400 || e.status === 415))) throw e;
        this.gzipRefused = true;
        log?.("warning", `Sync: compressed push was refused (HTTP ${e.status}); sending uncompressed`);
        reply = await this.request<PushReply>("POST", "sync/v2/push", { records, deletions }, signal, false, epoch);
      }
      const newer = decodeRecords(reply.newer, log);
      const deleted = decodeDeletions(reply.deleted, log);
      // BSD-285: vom Server abgelehnt (geteilte Seite ohne Bearbeiten-Recht): seine Kopie gilt trotz eigenem Stempel.
      const rejected = new Set(decodeDeletions(reply.rejected).keys);
      if (rejected.size > 0) log?.("warning", `Sync: ${rejected.size} change${rejected.size === 1 ? "" : "s"} not allowed on this shared page; reverted to the server's version`);
      // BSD-427: wegen eines Stempels in der Zukunft vom Server neu gestempelt – dessen Stempel übernehmen (Inhalt gleich)
      const restamped = decodeDeletions(reply.restamped).keys;
      if (restamped.length > 0) {
        log?.("info", `Sync: ${restamped.length} change${restamped.length === 1 ? "" : "s"} re-stamped by the server (this device's clock was ahead)`);
        for (const k of restamped) rejected.add(k);
      }
      // Erzwungen wird nur gegen den Stand, den der Server gesehen hat. Was sich seit dem Absenden lokal geändert hat
      // (Tippen während der Anfrage), bleibt und geht mit der nächsten Runde hin – dort entscheidet der Server neu.
      for (const k of [...rejected]) {
        if (!sent.has(k)) continue;
        const now = this.store.record(k)?.data.stamp as Stamp | undefined;
        const then = sent.get(k);
        if ((now === undefined) !== (then === undefined) || (now && then && compareStamps(now, then) !== 0)) rejected.delete(k);
      }
      // Neuere Server-Kopien gewinnen; was der Server gelöscht hält (neuerer Tombstone), wird auch hier gelöscht.
      if (newer.length > 0 || deleted.keys.length > 0) this.store.applyRemote(newer, deleted.keys, deleted.stamps, rejected);
      result.pushed += records.length + deletions.length;
    };

    // Push: jede lokale Änderung nach `pushed`.
    let pushed = this.persistence.metaInt(PUSHED_KEY);
    // Zuerst, was frühere Runden zurückstellen mussten (Record war nicht lesbar) und jetzt lesbar ist.
    const waiting = this.deferredKeys();
    if (waiting.length > 0) {
      const keep: RecordKeyString[] = [];
      const ready: WireRecord[] = [];
      for (const key of waiting) {
        const e = this.persistence.change(key);
        // Erledigt sich von selbst: kein Eintrag mehr, vom Server ersetzt (nicht lokal), gelöscht (ging als Löschung
        // hinaus) oder neu geändert (liegt hinter dem Cursor und kommt unten an die Reihe).
        if (!e || !e.local || e.deleted || e.seq > pushed) continue;
        const r = this.store.record(key);
        if (r) ready.push(r);
        else keep.push(key);
      }
      for (let i = 0; i < ready.length; i += this.pageSize) await push(ready.slice(i, i + this.pageSize), []);
      if (keep.length !== waiting.length) this.saveDeferred(keep);
      if (ready.length > 0) log?.("info", `Sync: pushed ${ready.length} change${ready.length === 1 ? "" : "s"} that could not be read earlier`);
    }
    for (;;) {
      const entries = this.persistence.changes(pushed, this.pageSize);
      const last = entries[entries.length - 1];
      if (!last) break;
      const records: WireRecord[] = [];
      const deletions: WireDeletion[] = [];
      const unread: RecordKeyString[] = [];
      for (const e of entries) {
        if (!e.local) continue;
        const i = e.key.indexOf(":");
        const kind = e.key.slice(0, i) as RecordKind, id = e.key.slice(i + 1);
        // Nur eine echte Löschung ist eine Löschung. Ein Eintrag ohne Record im Speicher ist eine Zeile, die diese
        // Version nicht lesen kann: nie als Löschung pushen (BSD-16).
        if (e.deleted) deletions.push(e.deletedStamp ? { kind, id, stamp: e.deletedStamp } : { kind, id });
        else {
          const r = this.store.record(e.key);
          if (r) records.push(r);
          else unread.push(e.key);
        }
      }
      if (unread.length > 0) log?.("warning", `Sync: ${unread.length} undecodable records not pushed`);
      if (records.length > 0 || deletions.length > 0) await push(records, deletions);
      // Der Cursor geht an den unlesbaren Einträgen vorbei (sie dürfen den Rest nicht aufhalten); damit sie nicht für
      // immer liegen bleiben, werden ihre Schlüssel gemerkt, bevor der Cursor weiterrückt.
      if (unread.length > 0) this.saveDeferred([...this.deferredKeys(), ...unread]);
      pushed = last.seq;
      this.persistence.setMeta(PUSHED_KEY, String(pushed));
      if (entries.length < this.pageSize) break;
    }

    // Pull. Hat der Server Tombstones jenseits unseres Cursors entfernt (BSD-104), alles neu holen und
    // löschen, was der Server nicht mehr hat.
    let after = this.persistence.metaInt(PULLED_KEY);
    const oldest = typeof info?.oldestSeq === "number" ? info.oldestSeq : 0;
    const behind = after > 0 && after < oldest;
    // Ein früherer Voll-Pull kam mit unlesbaren Einträgen an: je Sitzung einmal wiederholen (z. B. nach einem Update).
    const owed = this.persistence.meta(FULL_PULL_OWED_KEY) === "1";
    const fullPull = behind || (after > 0 && owed && !this.owedTried);
    result.fullPull = fullPull;
    if (fullPull) {
      log?.("info", behind ? `Sync: pulled ${after} < server oldestSeq ${oldest}: full pull` : "Sync: repeating a full pull that had unreadable entries");
      after = 0;
    }
    const seen = new Set<RecordKeyString>();
    /** Voll-Pull: Schlüssel, die der Server hat, die diese Version aber nicht lesen kann – nie als „weg“ behandeln. */
    const unreadable = new Set<RecordKeyString>();
    let unidentified = 0;
    // BSD-437 (Swift BSD-104): Blöcke, deren Elternteil nach dem Pull fehlt, am Ende in den Papierkorb
    const candidates: string[] = [];
    for (;;) {
      const page = await this.request<{ records?: unknown; deletions?: unknown; next?: unknown; more?: unknown } | null>(
        "GET",
        `sync/v2/pull?after=${after}&limit=${caps.pullLimit}${caps.pullBytes ? `&bytes=${caps.pullBytes}` : ""}`,
        undefined,
        signal,
        false,
        epoch,
      );
      // Erst prüfen, dann anwenden: eine halbe oder widersprüchliche Seite ändert nichts und beendet die Runde.
      if (!page || typeof page !== "object") throw new Error("sync/v2/pull: reply is not an object");
      const rawRecords = listOf(page.records, "sync/v2/pull: records");
      const rawDeletions = listOf(page.deletions, "sync/v2/pull: deletions");
      const next = page.next;
      if (typeof next !== "number" || !Number.isSafeInteger(next) || next < 0) throw new Error("sync/v2/pull: reply without a valid next");
      if (next < after) throw new Error(`sync/v2/pull: next went backwards (${next} after ${after})`);
      if (page.more === true && next === after) throw new Error(`sync/v2/pull: next did not advance (${next}) although more was announced`);
      const decoded = decodeRecordList(rawRecords, log);
      const records = decoded.records;
      const deletions = decodeDeletions(rawDeletions, log);
      if (records.length > 0 || deletions.keys.length > 0) {
        // Angekommenes wird als nicht-lokal geloggt und deshalb nie zurückgepusht.
        this.store.applyRemote(records, deletions.keys, deletions.stamps);
        result.received += records.length + deletions.keys.length;
        for (const c of orphanCandidates(this.store, records, deletions.keys)) candidates.push(c);
      }
      if (fullPull) {
        for (const r of records) seen.add(keyOf(r.kind, r.data.id));
        for (const k of decoded.unreadable) unreadable.add(k);
        unidentified += decoded.unidentified;
      }
      after = next;
      if (!fullPull) this.persistence.setMeta(PULLED_KEY, String(after));
      if (page.more !== true) break;
    }
    if (fullPull) {
      if (unidentified > 0) {
        // Nicht einmal der Schlüssel ist bekannt: jeder lokale Record könnte gemeint sein. Nichts auf Verdacht löschen.
        log?.("warning", `Sync: full pull had ${unidentified} entr${unidentified === 1 ? "y" : "ies"} this version can't read; nothing was removed on this device`);
      } else {
        // Lokale Änderungen, die während dieser Runde entstanden (nach dem Push), hat der Server noch nicht: behalten.
        // BSD-220: abgeleitete Änderungen (Echtzeit-Text) kommen über /collab zum Server, nicht über Push: auch behalten.
        const unpushed = new Set<RecordKeyString>(this.persistence.derivedKeys());
        for (let cur = pushed, batch = this.persistence.changes(cur, 5000); batch.length > 0; batch = this.persistence.changes(cur, 5000)) {
          for (const e of batch) if (e.local) unpushed.add(e.key);
          cur = batch[batch.length - 1]!.seq;
        }
        const gone = this.store
          .allRecords()
          .map((r) => keyOf(r.kind, r.data.id))
          .filter((k) => !k.startsWith("workspace:") && !seen.has(k) && !unpushed.has(k) && !unreadable.has(k));
        if (gone.length > 0) {
          candidates.push(...orphanCandidates(this.store, [], gone));
          this.store.applyRemote([], gone);
          result.received += gone.length;
        }
        if (unreadable.size > 0) log?.("warning", `Sync: full pull had ${unreadable.size} record${unreadable.size === 1 ? "" : "s"} this version can't read; the copies on this device were kept`);
      }
      // Nie unter `oldestSeq`: war die jüngste Änderung des Servers ein inzwischen entfernter Tombstone, liegt `next`
      // darunter – jede weitere Runde wäre wieder ein Voll-Pull (und der Long-Poll antwortete sofort).
      this.persistence.setMeta(PULLED_KEY, String(Math.max(after, oldest)));
      // Der Cursor geht weiter (sonst liefe der Voll-Pull in jeder Runde); vollständig ist der Stand aber erst, wenn
      // alles lesbar war. Bis dahin bleibt der Voll-Pull geschuldet und läuft je Sitzung einmal.
      const incomplete = unidentified > 0 || unreadable.size > 0;
      if (incomplete !== owed) this.persistence.setMeta(FULL_PULL_OWED_KEY, incomplete ? "1" : undefined);
      this.owedTried = true;
    }
    const rescued = rescueOrphans(this.store, candidates);
    if (rescued.length > 0) log?.("warning", `Sync: recovered ${rescued.length} orphaned block${rescued.length === 1 ? "" : "s"} into the Trash`);
    return result;
  }

  /**
   * `pushed` und `pulled` zählen im Change-Log dieses Geräts bzw. dieses einen Servers. Gehören sie zu einem anderen
   * Server (Adresse gewechselt) oder ist der Server hinter den Cursor zurückgefallen (aus einer Sicherung
   * zurückgespielt, neu aufgesetzt), beginnen beide bei 0: alles Eigene geht noch einmal hin, alles vom Server kommt
   * noch einmal an (Last-Writer-Wins, nichts wird gelöscht). Mit dem alten Cursor würde Eigenes nie gepusht,
   * Fremdes übersprungen – oder ein Voll-Pull gegen den falschen Server löschte, was nur dieses Gerät hat.
   * Eine Datei ohne Eintrag (vor dieser Version) übernimmt die Adresse, ohne die Cursor anzufassen.
   */
  private bindCursors(info: ServerInfo | undefined) {
    const bound = this.persistence.meta(SERVER_KEY);
    const pulled = this.persistence.metaInt(PULLED_KEY);
    const seq = info?.seq;
    const top = typeof seq === "number" && Number.isSafeInteger(seq) && seq >= 0 ? Math.max(seq, typeof info?.oldestSeq === "number" ? info.oldestSeq : 0) : undefined;
    const reason =
      bound !== undefined && bound !== this.baseURL ? "the sync server changed"
      : top !== undefined && pulled > top ? `the server is behind this device (server at ${top}, this device at ${pulled})`
      : undefined;
    if (reason) {
      this.opts.log?.("warning", `Sync: ${reason}; syncing everything again`);
      for (const key of [PUSHED_KEY, PULLED_KEY, FULL_PULL_OWED_KEY, PUSH_DEFERRED_KEY]) this.persistence.setMeta(key, undefined);
    }
    if (bound !== this.baseURL) this.persistence.setMeta(SERVER_KEY, this.baseURL);
  }

  private deferredKeys(): RecordKeyString[] {
    try {
      const v = JSON.parse(this.persistence.meta(PUSH_DEFERRED_KEY) ?? "[]") as unknown;
      return Array.isArray(v) ? v.filter((k): k is RecordKeyString => typeof k === "string" && k.includes(":")) : [];
    } catch {
      return [];
    }
  }

  private saveDeferred(keys: RecordKeyString[]) {
    const unique = [...new Set(keys)];
    if (unique.length > PUSH_DEFERRED_MAX) {
      this.opts.log?.("warning", `Sync: more than ${PUSH_DEFERRED_MAX} unreadable local changes; the rest is not remembered for a later push`);
      unique.length = PUSH_DEFERRED_MAX;
    }
    this.persistence.setMeta(PUSH_DEFERRED_KEY, unique.length > 0 ? JSON.stringify(unique) : undefined);
  }

  /** /sync/v2/info; `undefined`, wenn die Anfrage scheitert (dann gilt: nichts kompaktiert, keine Zusatzfähigkeiten). */
  private async serverInfo(epoch: number, signal: AbortSignal): Promise<ServerInfo | undefined> {
    try {
      const info = await this.request<ServerInfo | null>("GET", "sync/v2/info", undefined, signal, false, epoch);
      return info && typeof info === "object" ? info : undefined;
    } catch (e) {
      if (e instanceof SyncStoppedError) throw e;
      return undefined;
    }
  }

  // MARK: Laufen

  /** Regelmäßige Runden, Long-Poll und Push nach lokalen Änderungen. */
  start(opts: { intervalMs?: number; waitTimeoutSeconds?: number; pushDelayMs?: number } = {}) {
    if (!this.stopped) return;
    this.stopped = false;
    const interval = opts.intervalMs ?? 20_000;
    const pushDelay = opts.pushDelayMs ?? 1_500;
    this.unobserve = this.store.observe((change) => {
      if (change.origin === "remote" || change.origin === "load" || change.origin === "derived") return;
      clearTimeout(this.pushTimer);
      this.pushTimer = setTimeout(() => void this.syncNow(), pushDelay);
    });
    const epoch = this.epoch;
    const tick = async () => {
      if (this.stopped || epoch !== this.epoch) return;
      await this.syncNow();
      if (!this.stopped && epoch === this.epoch) this.tickTimer = setTimeout(() => void tick(), interval);
    };
    void tick();
    void this.listen(opts.waitTimeoutSeconds ?? 25);
  }

  /**
   * Beendet die Sitzung. Laufende Anfragen werden abgebrochen; kommt eine Antwort trotzdem noch an, wird sie
   * verworfen (Store, Cursor, Uhr und Status gehören ab hier der nächsten Sitzung – auch der eines anderen Servers).
   */
  stop() {
    this.stopped = true;
    this.epoch += 1;
    this.roundAbort?.abort();
    this.unobserve?.();
    this.unobserve = undefined;
    clearTimeout(this.pushTimer);
    clearTimeout(this.tickTimer);
    this.waitAbort?.abort();
    // BSD-286: ohne diesen Server keine Korrektur (ein anderer Server misst neu).
    if (this.clockSkew !== undefined) {
      this.clockSkew = undefined;
      this.store.clock.wallClock = this.deviceClock;
      this.opts.onClockSkew?.(undefined);
    }
  }

  /** Long-Poll: sobald der Server eine Änderung nach `pulled` hat, eine Runde starten. */
  private async listen(timeoutSeconds: number) {
    let backoff = 2_000;
    // Nach stop() + start() läuft eine neue Schleife; diese hier endet mit ihrer Sitzung.
    const epoch = this.epoch;
    while (!this.stopped && epoch === this.epoch) {
      this.waitAbort = new AbortController();
      try {
        const pulled = this.persistence.metaInt(PULLED_KEY);
        const started = Date.now();
        const r = await this.request<{ seq: number }>("GET", `sync/v2/wait?after=${pulled}&timeout=${timeoutSeconds}`, undefined, this.waitAbort.signal, false, epoch);
        backoff = 2_000;
        if (r.seq > this.persistence.metaInt(PULLED_KEY)) await this.syncNow();
        // Ein Server/Proxy, der sofort ohne Änderung antwortet, darf keine Endlosschleife auslösen.
        else if (Date.now() - started < 1_000) await new Promise((res) => setTimeout(res, 1_000));
      } catch {
        if (this.stopped || epoch !== this.epoch) return;
        await new Promise((res) => setTimeout(res, backoff));
        backoff = Math.min(backoff * 2, 60_000);
      }
    }
  }
}
