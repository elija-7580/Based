// Sync v2 (docs/sync-protocol.md) auf dem TS-Server. Gleicher Aufbau wie BasedBrain `SyncServer`: ein
// WorkspaceStore auf einer SqlitePersistence mit Change-Log (dasselbe Dateiformat wie Swift `based-server`),
// eingehende Änderungen werden als „remote“ geloggt, `pull` liest das Change-Log nach `seq`.
import { randomUUID } from "node:crypto";
import { AgentStore, isRunFinished, MEMORIES_CALL, dataOf, onAgentDevice, NOTIFICATION_TYPE, reopeningOf, RUN_TYPE, type NotificationData, type RunData } from "@based/brain";
import {
  canonicalEqual,
  isPageLike,
  recordKey,
  StoreReadOnlyError,
  compareStamps,
  keyOf,
  parseKey,
  personRef,
  runsOf,
  safeParseRecord,
  StampClock,
  toRichText,
  WorkspaceStore,
  type RecordKeyString,
  type RecordKind,
  type RichText,
  type Stamp,
  type WireRecord,
} from "@based/core";
import { AgentPolicy } from "./agent-policy.js";
import { asInt, asText, decodeStamp, openWorkspace, recoverWrites, SqlitePersistence, type SqlDatabase, type WriteRecovery } from "@based/sync";

export const PROTOCOL = 2;
/** BSD-30: Protokoll mit der Record-Art `property` (Datenbank-Records ohne Property-Liste). */
export const PROTOCOL_PROPERTY_RECORDS = 3;
export const PROTOCOL_HEADER = "x-based-protocol";

/** BSD-30: Client und Server sprechen nicht dasselbe Format. */
export class ProtocolMismatch extends Error {
  constructor(readonly status: 409 | 426, message: string, readonly protocol: number) {
    super(message);
    this.name = "ProtocolMismatch";
  }
}
/** Tombstones bleiben so lange (Swift `SyncServer.tombstoneRetentionDays`). */
export const TOMBSTONE_RETENTION_DAYS = 90;
export const OLDEST_SEQ_KEY = "sync.oldestSeq";
export const MAX_PAGE = 5_000;
export const DEFAULT_PAGE = 500;
/** ADR 0017 A2: Obergrenze für `bytes` einer Pull-Seite (eine Seite ist beim Empfänger eine Transaktion). */
export const MAX_PAGE_BYTES = 8 * 1024 * 1024;
/** So viele Einträge des Change-Logs liest eine Seite mit Byte-Grenze auf einmal. */
const PULL_LOG_CHUNK = 1024;
export const MAX_WAIT_SECONDS = 55;
/** `first`: Die Records der Gliederung höchstens so groß (als JSON in Bytes), die einer Seite ebenso; Zeilen einer Datenbank darin höchstens so viele. */
const FIRST_BYTES = 4 * 1024 * 1024;
const FIRST_ROWS = 1_000;

const KINDS = new Set<RecordKind>(["workspace", "block", "database", "view", "property"]);

/** Löschung auf dem Draht: `{kind, id, stamp?}`. */
export interface WireDeletion {
  kind: RecordKind;
  id: string;
  stamp?: Stamp;
}

export interface PushReply {
  newer: WireRecord[];
  seq: number;
  deleted: WireDeletion[];
  /**
   * BSD-427: Records, die der Server wegen eines Stempels in der Zukunft neu gestempelt hat (BSD-279). Ihre
   * Server-Kopie steht in `newer`; das Gerät übernimmt sie trotz eigenem (größerem) Stempel – sonst behielte es
   * den Zukunfts-Stempel und verwürfe alle späteren Änderungen anderer an diesem Record. Fehlt, wenn leer.
   */
  restamped?: WireDeletion[];
  /**
   * Blöcke, die der Server nicht angenommen hat, weil das Gerät seinen jetzigen Stand noch nicht kannte (`seen` im
   * Push). Der steht in `newer`; das Gerät führt beides zusammen und schickt es noch einmal. Fehlt, wenn leer.
   */
  unseen?: (WireDeletion & { /** weil das Gerät hier noch als verbunden gilt */ live?: true })[];
  /** Je Block in `newer` Stände, die in dieser Version enthalten sind: Auf dem letzten davon beruht sie. Fehlt, wenn leer. */
  had?: Record<string, Stamp[]>;
  /**
   * Je Block Stände, die ein Push ersetzte, ohne sie zu kennen zu geben (Gerät ohne `seen`). Nur dann muss ein Gerät,
   * das zusammenführt, nach der Uhrzeit raten, was der andere gesehen hat. Fehlt, wenn leer.
   */
  blind?: Record<string, Stamp[]>;
}

export interface PullPage {
  records: WireRecord[];
  deletions: WireDeletion[];
  next: number;
  more: boolean;
  /**
   * Zeilen im Bereich dieser Seite, die der Server hat, aber selbst nicht lesen kann (seine Datei stammt von einer
   * neueren Version). Sie fehlen in `records`; wer aus der Seite schließt, was es nicht mehr gibt (Voll-Pull), muss
   * sie als vorhanden behandeln. Fehlt, wenn es keine gibt – ältere Clients sehen dann die gewohnte Seite.
   */
  unreadable?: { kind: RecordKind; id: string }[];
  /** Nur für Gäste (ShareService): im Bereich fehlt etwas Unlesbares, ohne dass der Schlüssel genannt wird. */
  incomplete?: boolean;
}

/** JSON-Texte der Records einer Seite, in derselben Reihenfolge: `pull` braucht sie für die Byte-Grenze, `pageJSON` für die Antwort. */
const pageTexts = new WeakMap<WireRecord[], string[]>();

/** Dasselbe wie `JSON.stringify({ ...page, ...extra })`, ohne die Records ein zweites Mal zu schreiben. */
export function pageJSON(page: PullPage, extra: Record<string, unknown> = {}): string {
  const { records, ...rest } = page;
  const known = pageTexts.get(records);
  const texts = known?.length === records.length ? known : records.map((r) => JSON.stringify(r));
  return `{"records":[${texts.join(",")}],${JSON.stringify({ ...rest, ...extra }).slice(1)}`;
}

/** So viele Blöcke und Stände je Block merkt sich der Server (`had`, `blind`), und ab dieser Größe eines Pushs nichts Neues. */
const LINEAGE_BLOCKS = 10_000;
const LINEAGE_STAMPS = 24;
const LINEAGE_PUSH = 200;

/** Ungültige Anfrage (→ 400). Die Meldung enthält nie Nutzerinhalte. */
export class BadRequest extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BadRequest";
  }
}

const isStamp = (v: unknown): v is Stamp =>
  typeof v === "object" && v !== null &&
  typeof (v as Stamp).millis === "number" && typeof (v as Stamp).counter === "number" && typeof (v as Stamp).node === "string";

/**
 * Push-Body streng dekodieren (wie Swift `SyncPush`: ein Server verwirft nie still, was ein Client schickte).
 * Ein Record, der nicht passt, macht den ganzen Push ungültig (400) – der Client versucht es dann erneut.
 */
export interface DecodedPush {
  records: WireRecord[];
  deletions: RecordKeyString[];
  stamps: Map<RecordKeyString, Stamp>;
  /** Je Block die Stände (Stempel), die das Gerät kennt; ohne: der neuere Stempel gewinnt wie immer. */
  seen?: Map<string, Stamp[]> | undefined;
  /** Von einem Gast: wer (`ShareService.who`). Ob ein anderer die Seite gerade offen hat, geht ihn hier nichts an. */
  guest?: string;
}

export function decodePush(body: unknown): DecodedPush {
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw new BadRequest("bad push: body must be an object");
  const b = body as { records?: unknown; deletions?: unknown };
  if (!Array.isArray(b.records)) throw new BadRequest("bad push: records must be an array");
  const rawDeletions = b.deletions ?? [];
  if (!Array.isArray(rawDeletions)) throw new BadRequest("bad push: deletions must be an array");
  const records: WireRecord[] = [];
  b.records.forEach((raw, i) => {
    const parsed = safeParseRecord(raw);
    if (!parsed.ok) throw new BadRequest(`bad push: record ${i} is invalid`);
    records.push(parsed.record);
  });
  const deletions: RecordKeyString[] = [];
  const stamps = new Map<RecordKeyString, Stamp>();
  rawDeletions.forEach((raw: unknown, i) => {
    const d = raw as Partial<WireDeletion> | null;
    if (!d || typeof d !== "object" || !KINDS.has(d.kind as RecordKind) || typeof d.id !== "string") {
      throw new BadRequest(`bad push: deletion ${i} is invalid`);
    }
    if (d.stamp !== undefined && d.stamp !== null && !isStamp(d.stamp)) throw new BadRequest(`bad push: deletion ${i} has an invalid stamp`);
    const key = keyOf(d.kind as RecordKind, d.id);
    deletions.push(key);
    if (d.stamp) stamps.set(key, { millis: d.stamp.millis, counter: d.stamp.counter, node: d.stamp.node });
  });
  return { records, deletions, stamps, seen: decodeSeen((body as { seen?: unknown }).seen) };
}

/** `seen` im Push: Block → Stempel der Stände, die das Gerät kennt. Unlesbares zählt wie „nicht gesagt“. */
function decodeSeen(raw: unknown): Map<string, Stamp[]> | undefined {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
  const out = new Map<string, Stamp[]>();
  for (const [id, stamps] of Object.entries(raw)) if (Array.isArray(stamps) && stamps.every(isStamp)) out.set(id, stamps);
  return out;
}

const wireDeletion = (key: RecordKeyString, stamp: Stamp | undefined): WireDeletion => {
  const { kind, id } = parseKey(key);
  return stamp ? { kind, id, stamp } : { kind, id };
};

export interface SyncServiceOptions {
  /** `first` anbieten (docs/sync-protocol.md). Zurzeit aus: Geräte holen den ersten Abgleich wie vorher nur über `pull`. */
  firstPull?: boolean;
  /** Speichern scheitert bzw. geht wieder (Protokoll). */
  onReadOnly?: ((readOnly: boolean) => void) | undefined;
  executesTasks?: boolean;
  agentDeviceID?: string | undefined;
  agentPinnedOnly?: boolean | undefined;
  /** HLC-Kennung der Server-Stempel (Swift `--node`, Standard „server“). */
  node?: string;
  /** Uhr für Tombstone-GC (ms seit 1970); für Tests austauschbar. */
  nowMillis?: () => number;
  /** BSD-75: höchstens so viele offene Long-Polls je Client (Standard 16) … */
  maxWaitsPerClient?: number;
  /** … und insgesamt (Standard 1024). Darüber: `WaitLimit` (HTTP 429 mit Retry-After). */
  maxWaits?: number;
  /**
   * BSD-30 (ADR 0014): Properties als eigene Records. Stellt die Datei beim Start um (Kopie vorher) und spricht dann
   * Protokoll 3; Clients mit Protokoll 2 werden abgewiesen. Eine umgestellte Datei bleibt es auch ohne die Option.
   */
  propertyRecords?: boolean;
}

/** BSD-75: zu viele offene Long-Polls (je Client oder gesamt). */
export class WaitLimit extends Error {
  constructor(readonly scope: "client" | "guests" | "server") {
    super(scope === "client" ? "too many open waits for this client" : "too many open waits");
    this.name = "WaitLimit";
  }
}

export class SyncService {
  /** Läuft vor dem Einspielen eines Pushs (Echtzeit-Text schreibt, was noch aussteht, als Records). */
  beforePush?: (records: readonly WireRecord[]) => void;
  /** Läuft, bevor Records an ein Gerät gehen (Echtzeit-Text schreibt alles, was er schon bestätigt hat). */
  beforeReply?: () => void;
  /** Blöcke, bei denen das nicht ging (Platte voll): Ihr Record ist älter als der bestätigte Text. */
  unwritten?: () => ReadonlySet<string>;
  /** Schreibt dieses Gerät dessen, der gerade pusht (`pushing`), den Block über Echtzeit-Text? Dann zählt sein Text erst, wenn er im Y.Doc steht. */
  isLive?: (blockID: string, node: string) => boolean;
  /** Wessen Push gerade eingespielt wird: ein Gast; `undefined`: der Besitzer oder keiner. */
  pushing: string | undefined;
  readonly store: WorkspaceStore;
  readonly persistence: SqlitePersistence;
  /** Je Block, seit dem Start: Stände, die im jetzigen enthalten sind, und solche, die ein Push ungenannt ersetzte. */
  private readonly lineage = new Map<string, { had: Stamp[]; blind: Stamp[] }>();
  private readonly waiters = new Set<(seq?: number) => void>();
  private readonly perClient = new Map<string, number>();
  private guestWaits = 0;
  private readonly maxWaitsPerClient: number;
  private readonly maxWaits: number;
  private readonly unobserve: () => void;
  private readonly nowMillis: () => number;
  private closed = false;
  /** Kennung dieses Starts (siehe `recordBoot`); fehlt, wenn die Datei beim Start nicht beschreibbar war. */
  readonly boot: string | undefined;
  readonly firstPull: boolean;
  private readonly executesTasks: boolean;
  private readonly agentDeviceID: string | undefined;
  private readonly agentPinnedOnly: boolean;

  /** 3, wenn der Workspace Properties als eigene Records führt, sonst 2. */
  get protocol(): number {
    return this.store.propertyRecords ? PROTOCOL_PROPERTY_RECORDS : PROTOCOL;
  }

  /**
   * BSD-30: Passt das Protokoll des Clients (Header `X-Based-Protocol`, ohne Angabe 2)? Ein alter Client bekäme
   * Datenbanken ohne Spalten und könnte das zurückschreiben; ein neuer Client verstünde einen alten Server nicht.
   */
  checkProtocol(header: string | string[] | undefined) {
    const n = Number(Array.isArray(header) ? header[0] : header);
    const client = Number.isInteger(n) && n > 0 ? n : PROTOCOL;
    if (client === this.protocol) return;
    if (client < this.protocol) throw new ProtocolMismatch(426, `This workspace needs a newer Based (sync protocol ${this.protocol}). Update the app.`, this.protocol);
    throw new ProtocolMismatch(409, `This server still uses sync protocol ${this.protocol}. Switch the server to property records before this device syncs.`, this.protocol);
  }

  /** Regeln des Besitzers für alle Agenten: jeder Weg zu dieser Datei (HTTP, stdio, Peer) läuft hier durch. */
  readonly agentPolicy: AgentPolicy;

  /** Kann der Server gerade speichern? Prüft dabei, ob es inzwischen wieder geht. */
  readonly writes: WriteRecovery;

  constructor(readonly db: SqlDatabase, opts: SyncServiceOptions = {}) {
    this.firstPull = opts.firstPull === true;
    const ws = openWorkspace(db, { node: opts.node ?? "server", ...(opts.propertyRecords === undefined ? {} : { propertyRecords: opts.propertyRecords }) });
    this.executesTasks = !!opts.executesTasks;
    this.agentDeviceID = opts.agentDeviceID;
    this.agentPinnedOnly = !!opts.agentPinnedOnly;
    this.store = ws.store;
    this.persistence = ws.persistence;
    this.writes = recoverWrites(this.store, opts.onReadOnly);
    this.nowMillis = opts.nowMillis ?? Date.now;
    this.agentPolicy = new AgentPolicy(db, this.store, this.nowMillis);
    this.boot = this.recordBoot();
    this.maxWaitsPerClient = opts.maxWaitsPerClient ?? 64;
    this.maxWaits = opts.maxWaits ?? 4096;
    // Jede gespeicherte Änderung (Push, MCP, …) weckt wartende Long-Polls – ohne Abfrageschleife.
    this.unobserve = this.store.observe(() => this.wake());
  }

  close() {
    this.closed = true;
    this.writes.stop();
    this.agentPolicy.close();
    this.unobserve();
    this.wake();
  }

  /** Höchste vergebene Änderungsnummer. Nie kleiner als `oldestSeq` (nach der GC kann die oberste Zeile fehlen). */
  get seq(): number {
    return Math.max(this.persistence.maxSeq(), this.oldestSeq);
  }

  /** Tombstones bis zu dieser Nummer können entfernt sein (0 = nichts kompaktiert). */
  get oldestSeq(): number {
    return this.persistence.metaInt(OLDEST_SEQ_KEY);
  }

  /**
   * Jeder Start bekommt eine Zeile: Kennung und Änderungsnummer, bei der er begann. Ein Gerät nennt in `info` den
   * letzten Punkt, den es gesehen hat (`boot`, `at`). Aus einer zurückgespielten Sicherung fehlen spätere Starts, oder
   * der nächste begann vor diesem Punkt: dann ist es nicht mehr derselbe Verlauf, auch wenn die Nummern schon höher sind.
   */
  private recordBoot(): string | undefined {
    try {
      this.db.exec("CREATE TABLE IF NOT EXISTS server_boots (n INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL, start_seq INTEGER NOT NULL)");
      const id = randomUUID();
      this.db.run("INSERT INTO server_boots (id, start_seq) VALUES (?, ?)", [id, this.seq]);
      return id;
    } catch {
      return undefined; // schreibgeschützt oder volle Platte: wie ein Server ohne diese Auskunft
    }
  }

  /** Gehört der Punkt (`boot`, `at`) eines Geräts nicht (mehr) zum Verlauf dieser Datei? */
  restoredSince(boot: string, at: number): boolean {
    if (this.boot === undefined) return false;
    const row = this.db.all("SELECT n FROM server_boots WHERE id = ?", [boot])[0];
    if (!row) return true;
    const next = this.db.all("SELECT start_seq FROM server_boots WHERE n > ? ORDER BY n LIMIT 1", [row.n!])[0];
    return next !== undefined && Number(next.start_seq) < at;
  }

  /** `whole`: Wer fragt, sieht den ganzen Workspace (kein Gast, kein Mitglied mit einzelnen Freigaben). */
  info(whole = false) {
    // ADR 0017 A2: was dieser Server zusätzlich kann. Ein Client nutzt es nur, wenn es hier steht; ohne das Feld
    // (ältere Server, Swift) schickt er dieselben Anfragen wie bisher.
    const can: { maxPage: number; pageBytes: true; gzip: true; runs: true; seen: true; first?: true; whole?: true } = { maxPage: MAX_PAGE, pageBytes: true, gzip: true, runs: true, seen: true, ...(this.firstPull ? { first: true as const } : {}), ...(whole ? { whole: true as const } : {}) };
    return { protocol: this.protocol, seq: this.seq, oldestSeq: this.oldestSeq, ...(this.boot ? { boot: this.boot } : {}), sync: can };
  }

  /** Push zusammenführen (Last-Writer-Wins). Ungestempelte Löschungen stempelt der Server beim Empfang. */
  push(body: unknown): PushReply {
    return this.pushDecoded(decodePush(body));
  }

  /** Push nach dem Dekodieren (Teilen: die Freigabeprüfung filtert dazwischen). */
  pushDecoded(p: DecodedPush, trusted = false, owner = false): PushReply {
    this.pushing = p.guest;
    try {
      return this.takePush(p, trusted, owner);
    } finally {
      this.pushing = undefined;
    }
  }

  /**
   * Ein Gerät hielte seinen bestätigten Text, der in der Antwort fehlt, für anderswo gelöscht. Dann lieber keine: Es
   * fragt wieder, und ist inzwischen Platz, steht er darin.
   */
  private refuseUnwritten(keys: Iterable<RecordKeyString>) {
    const missing = this.unwritten?.();
    if (!missing?.size) return;
    for (const key of keys) if (key.startsWith("block:") && missing.has(key.slice("block:".length))) throw new StoreReadOnlyError("write failed");
  }

  private takePush(p: DecodedPush, trusted: boolean, owner: boolean): PushReply {
    this.beforePush?.(p.records);
    const unseen = this.holdUnseen(p);
    const before = this.replaced(p);
    const policy = this.agentPolicy.guard(p, trusted, owner);
    for (const k of p.deletions) if (!p.stamps.has(k)) p.stamps.set(k, this.store.clock.now());
    const restamped = [...this.restampFuture(p), ...policy];
    // Preserve the server filing receipt while still accepting a device's read/dismiss action.
    for (const record of p.records) {
      if (record.kind !== "block" || record.data.type !== NOTIFICATION_TYPE) continue;
      const next = dataOf<NotificationData>(record.data, NOTIFICATION_TYPE);
      const prior = dataOf<NotificationData>(this.store.blocks.get(record.data.id), NOTIFICATION_TYPE);
      if (next?.kind === "capture" && prior?.captureIdea?.runID && next.captureID === prior.captureID) {
        next.captureIdea = prior.captureIdea;
        restamped.push(keyOf("block", record.data.id));
      }
    }
    const decisions = this.executesTasks ? this.taskDecisions(p, restamped) : undefined;
    this.adoptDeviceWorkspace(p.records);
    const merge = this.store.applyRemote(p.records, p.deletions, p.stamps, undefined, { keepUnknownDeletions: true });
    this.noteLineage(p, before);
    decisions?.();
    const newer: WireRecord[] = [];
    // `stale` enthält auch Löschungen, die gegen einen neueren Stand verloren: der Record existiert noch → newer.
    for (const k of merge.stale) {
      const r = this.store.record(k);
      if (r) newer.push(r);
    }
    const deleted = [...merge.tombstoned.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, s]) => wireDeletion(k, s));
    // BSD-427: neu gestempelte Records mit ihrer Server-Kopie zurück (das Gerät übernimmt sie erzwungen)
    const back: WireDeletion[] = [];
    const stale = new Set(restamped.length > 0 ? merge.stale : []);
    for (const k of restamped) {
      const r = this.store.record(k);
      if (r) {
        if (!stale.has(k)) newer.push(r);
      } else {
        // Eine Löschung: Behielte das Gerät seinen Stempel, wiese es jede spätere Änderung daran ab.
        const stamp = this.persistence.tombstone(k) ?? p.stamps.get(k);
        if (!stamp) continue;
        if (!merge.tombstoned.has(k)) deleted.push(wireDeletion(k, stamp));
      }
      back.push(wireDeletion(k, undefined));
    }
    if (unseen.size > 0) {
      this.beforeReply?.();
      this.wake(); // angenommen ist der Rest, auch wenn die Antwort gleich ausbleibt
      this.refuseUnwritten(unseen.keys());
    }
    for (const k of unseen.keys()) {
      const r = this.store.record(k);
      if (r) newer.push(r);
    }
    this.wake();
    return { newer, seq: this.seq, deleted, ...(back.length > 0 ? { restamped: back } : {}), ...(unseen.size > 0 ? { unseen: [...unseen].map(([k, live]) => ({ ...wireDeletion(k, undefined), ...(live ? { live: true as const } : {}) })) } : {}), ...this.lineageOf(newer) };
  }

  /** Die Stempel, die dieser Push ersetzen will. */
  private replaced(p: DecodedPush): Map<string, Stamp | undefined> {
    return new Map(p.records.flatMap((r) => (r.kind === "block" ? [[r.data.id, this.store.blocks.get(r.data.id)?.stamp] as const] : [])));
  }

  /**
   * Merken, worauf die angenommenen Stände beruhen. Nur im Speicher: Nach einem Neustart raten die Geräte aus dem
   * Inhalt. Große Pushs (Import, erster Abgleich) sind kein Tippen und zählen nur bei Blöcken, die schon verfolgt werden.
   */
  private noteLineage(p: DecodedPush, before: ReadonlyMap<string, Stamp | undefined>) {
    for (const r of p.records) {
      const stamp = r.data.stamp as Stamp | undefined;
      if (r.kind !== "block" || !stamp) continue;
      const id = r.data.id, old = this.lineage.get(id), at = before.get(id), now = this.store.blocks.get(id)?.stamp;
      if ((!old && p.records.length > LINEAGE_PUSH) || !now || compareStamps(now, stamp) !== 0 || (at && compareStamps(at, now) === 0)) continue;
      // Auch, was das Gerät kennt und dieser Server nicht: Er kann aus einer Sicherung zurückgespielt sein
      const own = p.seen?.get(id)?.filter((s) => compareStamps(s, stamp) !== 0 && !old?.had.some((h) => compareStamps(h, s) === 0)) ?? [];
      const had = [...own, ...(old?.had ?? [])], blind = old?.blind ?? [];
      this.lineage.delete(id); // ans Ende
      this.lineage.set(id, !at || p.seen?.has(id)
        ? { had: [...had, ...(at && !had.some((s) => compareStamps(s, at) === 0) ? [at] : []), stamp].slice(-LINEAGE_STAMPS), blind }
        : { had: [stamp], blind: [...blind, ...had, at].slice(-LINEAGE_STAMPS) });
    }
    for (const id of this.lineage.keys()) {
      if (this.lineage.size <= LINEAGE_BLOCKS) break;
      this.lineage.delete(id);
    }
  }

  /** `had` und `blind` einer Antwort: für die Blöcke darin, siehe docs/sync-protocol.md. */
  lineageOf(records: readonly WireRecord[]): Pick<PushReply, "had" | "blind"> {
    const had: [string, Stamp[]][] = [], blind: [string, Stamp[]][] = [];
    for (const r of this.lineage.size > 0 ? records : []) {
      const known = r.kind === "block" ? this.lineage.get(r.data.id) : undefined;
      if (known?.had.length) had.push([r.data.id, known.had]);
      if (known?.blind.length) blind.push([r.data.id, known.blind]);
    }
    return { ...(had.length > 0 ? { had: Object.fromEntries(had) } : {}), ...(blind.length > 0 ? { blind: Object.fromEntries(blind) } : {}) };
  }

  /**
   * Zwischen dem letzten Nachsehen eines Geräts und seinem Push kann ein anderes denselben Block geändert haben. Der
   * neuere Stempel überschriebe dessen Text, ohne ihn je gesehen zu haben. Sagt das Gerät, welche Stände es kennt,
   * bleibt so ein Record draußen und kommt zusammengeführt noch einmal.
   */
  private holdUnseen(p: DecodedPush): Map<RecordKeyString, boolean> {
    const held = new Map<RecordKeyString, boolean>(), seen = p.seen;
    if (!seen) return held;
    p.records = p.records.filter((r) => {
      const known = r.kind === "block" ? seen.get(r.data.id) : undefined;
      if (!known && (r.kind !== "block" || !this.isLive)) return true;
      const now = this.store.record(recordKey(r));
      const at = now?.data.stamp as Stamp | undefined, stamp = r.data.stamp as Stamp | undefined;
      if (now?.kind !== "block" || r.kind !== "block" || !at || !stamp || compareStamps(at, stamp) >= 0 || WorkspaceStore.sameContent(now, r)) return true;
      // Angenommen würde der Text gleich wieder aus dem Y.Doc abgeleitet: Das Gerät hielte ihn für angekommen, obwohl er
      // bei einem Abbruch in diesem Augenblick nirgends steht.
      const text = (t: RichText | undefined) => JSON.stringify(toRichText(runsOf(t)));
      const live = text(now.data.text) !== text(r.data.text) && this.isLive?.(r.data.id, stamp.node) === true;
      if (!live && (!known || known.some((s) => compareStamps(s, at) === 0))) return true;
      held.set(recordKey(r), live);
      return false;
    });
    return held;
  }

  /** A device may send an intent but cannot replace an executing server's accounting, lease or transcript. */
  private taskDecisions(p: DecodedPush, restamped: RecordKeyString[]) {
    const agents = new AgentStore(this.store, this.nowMillis);
    const runIDs = this.store.rootIDs(RUN_TYPE);
    const protectedIDs = new Set<string>();
    const actions = new Map<string, RunData>();
    let assignments: Set<string> | undefined;
    const protect = (id: string, next?: RunData) => {
      if (!runIDs.has(id)) return false;
      const prev = agents.run(id)?.data;
      // Only the designated runner is authoritative for a pinned run. Other replicas
      // must accept its lease, approval and result instead of reverting to their queued copy.
      if (!prev || !onAgentDevice(prev, this.agentDeviceID, this.agentPinnedOnly)) return false;
      // An offline reply to a server approval can have a newer stamp than the finished run.
      // Apply it only to the matching pending question, also for chat and project runs.
      const serverReply = (prev.kind === "chat" || prev.kind === "subagent") &&
        (prev.approval?.server || prev.resume?.server || prev.declinedApprovalID || prev.pendingEffect ||
          next?.approval?.server || next?.resume?.server || next?.declinedApprovalID ||
          (next?.status === "needsYou" && (prev.status === "cancelled" || prev.status === "failed" || prev.status === "done")));
      // An offline copy of the queue can arrive after this worker has already started or finished.
      const queued = (prev.kind === "subagent" || prev.kind === "chat") &&
        (prev.squadQuestion || prev.queueRevision || next?.status === "queued" || next?.status === "cancelled" ||
          prev.projectID || prev.review || prev.reviewed);
      if (!prev.deviceID && !prev.captureIdea && (prev.external || (!prev.taskRowID && !prev.scheduleID && !serverReply && !queued))) return false;
      protectedIDs.add(id);
      return true;
    };
    p.records = p.records.filter((record) => {
      if (record.kind !== "block") return true;
      const next = dataOf<RunData>(record.data, RUN_TYPE);
      if (!protect(record.data.id, next)) {
        if (next?.taskRowID && !next.parentID && next.assignee && personRef(next.assignee) && next.status === "queued" && !runIDs.has(record.data.id)) {
          // A pre-upgrade device can still send a random run ID for the same field.
          assignments ??= new Set(agents.runs().filter((r) => r.data.taskRowID && !r.data.parentID).map((r) => JSON.stringify([r.data.taskRowID, r.data.assignee])));
          const pair = JSON.stringify([next.taskRowID, next.assignee]);
          if (assignments.has(pair)) return false;
          assignments.add(pair);
        }
        return true;
      }
      if (next) actions.set(record.data.id, next);
      return false;
    });
    p.deletions = p.deletions.filter((key) => !key.startsWith("block:") || !protect(key.slice(6)));
    if (!protectedIDs.size) return;
    const seen = new Set(restamped);
    for (const id of protectedIDs) {
      const key = keyOf("block", id);
      if (!seen.has(key)) restamped.push(key);
    }
    return () => {
      // Apply only the two queue preferences to the current step. The device never supplies a lease,
      // budget, transcript, permission or a new task through a queue change.
      const preferences = (id: string, next: RunData) => {
        const run = agents.run(id)?.data;
        if (!run || run.status !== "queued" || run.external || run.captureIdea || (run.kind !== "subagent" && run.kind !== "schedule")
          || (next.retryCount ?? 0) !== (run.retryCount ?? 0) || (next.autoRetries ?? 0) !== (run.autoRetries ?? 0)
          || !canonicalEqual(run.resume ?? null, next.resume ?? null) || next.approval || !Number.isSafeInteger(next.queueRevision)
          || (next.queueRevision ?? 0) <= (run.queueRevision ?? 0) || (next.paused !== undefined && typeof next.paused !== "boolean")
          || (next.priority !== undefined && !["low", "normal", "high"].includes(next.priority))) return;
        agents.setRunQueue(id, next, run.retryCount, run.queueRevision, next.queueRevision);
      };
      for (const [id, next] of actions) {
        const prev = agents.run(id)?.data;
        if (!prev || prev.captureIdea || prev.taskRowID !== next.taskRowID || prev.deviceID !== next.deviceID) continue;
        if (next.status === "queued") {
          if (prev.kind !== next.kind || prev.projectID !== next.projectID || prev.agentID !== next.agentID
            || prev.account !== next.account || prev.parentID !== next.parentID || prev.squadID !== next.squadID) continue;
          if (next.retryCount === (prev.retryCount ?? 0) + 1) {
            const asked = reopeningOf(next, prev);
            if (asked || prev.review) {
              // Nacharbeit oder erneute Prüfung: Der Server rechnet aus seinem eigenen Stand, welche Schritte neu
              // beginnen. Vom Gerät zählt nur die Bitte am Prüflauf, und nur für genau den Stand, den der Mensch dort
              // gesehen hat. Ohne diese Angabe (ältere App) beginnt nichts, mitgeschickte Schritte nie von selbst.
              try {
                if (asked && prev.review && asked.reviewID === id && isRunFinished(prev.status) && !next.approval && !next.resume) agents.reopenReview(id, asked.seen);
              } catch (error) {
                // Plan beendet, Stand geändert oder ein Schritt ist nicht wiederholbar: Der Stand des Servers gilt.
                if (error instanceof StoreReadOnlyError) throw error;
              }
            } else if ((prev.status === "failed" || prev.status === "cancelled") && !next.approval && !next.resume
              && canonicalEqual(prev.squadQuestion ?? null, next.squadQuestion ?? null)) agents.retryRun(id);
            else if (prev.status === "needsYou" && prev.squadQuestion && prev.projectID && prev.parentID && !prev.approval
              && next.squadQuestion?.id === prev.squadQuestion.id && next.squadQuestion?.text === prev.squadQuestion.text
              && typeof next.squadQuestion?.answer === "string" && !next.approval && !next.resume) {
              try {
                agents.answerTeamQuestion(prev.projectID, prev.parentID, id, prev.squadQuestion.id, next.squadQuestion.answer);
              } catch (error) {
                // A stale project or team no longer accepts this answer. Return the authoritative question.
                if (error instanceof StoreReadOnlyError) throw error;
              }
            }
            preferences(id, next);
            continue;
          }
          if (prev.status === "queued") {
            preferences(id, next);
            continue;
          }
        }
        if ((prev.retryCount ?? 0) !== (next.retryCount ?? 0)) continue;
        if (next.status === "cancelled" && (prev.status === "queued" || prev.status === "needsYou" || prev.status === "running")) {
          agents.updateRun(id, { status: "cancelled", lease: null, approval: null, resume: null });
          continue;
        }
        const approval = prev.approval;
        if (prev.status !== "needsYou" || !approval?.server || next.kind !== prev.kind || next.projectID !== prev.projectID
          || next.agentID !== prev.agentID || next.account !== prev.account || (next.autoRetries ?? 0) !== (prev.autoRetries ?? 0)) continue;
        const answer = { expectedApproval: approval, approval: null, lease: null };
        // Gesammelte Merksätze abgelehnt: die Arbeit des Laufs ist getan, er endet mit seinem Ergebnis.
        const memories = approval.name === "remember" && approval.callID.startsWith(MEMORIES_CALL);
        if (memories && ((next.status === "done" && !next.approval && !next.resume) || (next.status === "failed" && next.declinedApprovalID === approval.server))) {
          agents.updateRun(id, { ...answer, status: "done", resume: null });
        } else if (next.status === "failed" && next.declinedApprovalID === approval.server) {
          agents.updateRun(id, { ...answer, status: "failed", result: `Stopped: you declined ${approval.name}.`, resume: null });
        } else if (next.status === "queued" && !next.approval && next.resume?.ok && canonicalEqual(next.resume, { ...approval, ok: true })) {
          agents.updateRun(id, { ...answer, status: "queued", resume: { ...approval, ok: true } });
          preferences(id, next);
        }
      }
    };
  }

  /**
   * BSD-279: Ein Gerät mit vorgehender Uhr (mehr als `StampClock.maxDrift` = 1 h) würde mit seinem Stempel jede
   * spätere Änderung aller anderen überstimmen, bis die Zeit ihn eingeholt hat – die Seite wäre für alle
   * eingefroren. Solche Records und Löschungen bekommen deshalb den Stempel des Empfangs. Inhalt bleibt unverändert.
   */
  private restampFuture(p: DecodedPush): RecordKeyString[] {
    const limit = this.store.clock.wallClock() + StampClock.maxDrift;
    const keys: RecordKeyString[] = [];
    for (let i = 0; i < p.records.length; i++) {
      const r = p.records[i]!;
      const s = r.data.stamp as Stamp | undefined;
      if (s && s.millis > limit) {
        const key = keyOf(r.kind, r.data.id);
        p.records[i] = { ...r, data: { ...r.data, stamp: this.receivedStamp(key, s) } } as WireRecord;
        keys.push(key);
      }
    }
    for (const [k, s] of p.stamps) {
      if (s.millis <= limit) continue;
      p.stamps.set(k, this.receivedStamp(k, s));
      keys.push(k);
    }
    return keys;
  }

  /**
   * Empfangsstempel für einen Stempel aus der Zukunft. Kommt dieselbe Änderung noch einmal (die Antwort ging verloren),
   * bekommt sie denselben wie beim ersten Mal; mit einem frischen überstimmte die Wiederholung, was andere inzwischen
   * geändert haben. Eigene Tabelle des Servers, je Schlüssel nur der letzte Fall.
   */
  private receivedStamp(key: RecordKeyString, sent: Stamp): Stamp {
    const original = JSON.stringify([sent.millis, sent.counter, sent.node]);
    this.db.exec("CREATE TABLE IF NOT EXISTS server_restamped (key TEXT PRIMARY KEY, sent TEXT NOT NULL, stamp TEXT NOT NULL)");
    const known = this.db.all("SELECT stamp FROM server_restamped WHERE key = ? AND sent = ?", [key, original])[0];
    if (known) return JSON.parse(String(known.stamp)) as Stamp;
    const stamp = this.store.clock.now();
    this.db.run("INSERT OR REPLACE INTO server_restamped VALUES (?, ?, ?)", [key, original, JSON.stringify(stamp)]);
    return stamp;
  }

  /**
   * BSD-179: Der Swift-based-server legt beim ersten Start einen eigenen Workspace-Record an („My Workspace“,
   * Stempel = Startzeit, node des Servers). Gegen den verliert per Last-Writer-Wins jeder ältere Record eines
   * Geräts – Name, Icon, Favoriten, Home-Seite und Teamspaces wären weg. Dieser Server legt keinen an, kann aber
   * eine solche Datei übernehmen. Deshalb: solange der Workspace-Record hier der unberührte, vom Server selbst
   * gestempelte Standard ist, gewinnt der gepushte Record eines Geräts. Er bekommt einen frischen Server-Stempel,
   * damit er auch Geräte erreicht, die den Standard schon geholt haben (gleiches Wire-Format, nur ein neuerer
   * Stempel). Ein von einem Gerät geschriebener Stand ist nie „unberührt“ (anderer node) und bleibt bei LWW.
   */
  private adoptDeviceWorkspace(records: WireRecord[]) {
    const mine = this.store.workspace;
    if (!isUntouchedServerDefault(mine, this.store.clock.node)) return;
    const i = records.findIndex((r) => r.kind === "workspace" && r.data.id === mine.id);
    const pushed = records[i];
    if (!pushed || pushed.kind !== "workspace") return;
    if (compare(pushed.data.stamp, mine.stamp) >= 0) return; // gewinnt ohnehin
    if (isDefaultContent(pushed.data)) return; // nichts zu retten
    records[i] = { ...pushed, data: { ...pushed.data, stamp: this.store.clock.now() } };
  }

  /**
   * Änderungen nach `after`, älteste zuerst, höchstens `limit` Einträge pro Seite. `maxBytes` (ADR 0017 A2): die Seite
   * endet zusätzlich, sobald ihre Records zusammen so groß sind (ungefähr, als JSON) – mindestens ein Eintrag geht
   * immer mit, damit ein einzelner großer Record den Cursor nicht festhält. Ohne Angabe gilt `MAX_PAGE_BYTES`: auch ein
   * älteres Gerät folgt `more`.
   */
  pull(after: number, limit = DEFAULT_PAGE, maxBytes?: number): PullPage {
    this.beforeReply?.();
    const n = Math.max(1, Math.min(Math.floor(limit), MAX_PAGE));
    const budget = maxBytes !== undefined && Number.isFinite(maxBytes) && maxBytes > 0 ? Math.min(Math.floor(maxBytes), MAX_PAGE_BYTES) : MAX_PAGE_BYTES;
    // Mit Byte-Grenze in Stücken: bei großen Records endet die Seite lange vor `n` Einträgen, und der Rest des Logs wäre
    // für jede Seite umsonst gelesen. Alles hier läuft synchron, dazwischen kann sich nichts ändern.
    const step = Math.min(n + 1, PULL_LOG_CHUNK);
    let entries = this.persistence.changes(after, step), full = entries.length === step;
    const records: WireRecord[] = [];
    const deletions: WireDeletion[] = [];
    const unreadable: { kind: RecordKind; id: string }[] = [];
    const texts: string[] = [];
    let taken = 0, bytes = 0;
    while (taken < n) {
      if (taken > 0 && bytes >= budget) break;
      // Einen Eintrag voraus: `more` braucht zu wissen, ob nach dem letzten genommenen noch einer kommt.
      if (taken + 1 >= entries.length && full) {
        const next = this.persistence.changes(entries[entries.length - 1]!.seq, step);
        full = next.length === step;
        entries = entries.concat(next);
      }
      const e = entries[taken];
      if (!e) break;
      taken += 1;
      // Nur eine ausdrückliche Löschung ist eine Löschung; eine nicht lesbare Zeile wird übersprungen (BSD-16).
      if (e.deleted) { deletions.push(wireDeletion(e.key, e.deletedStamp)); bytes += 120; }
      else {
        const r = this.store.record(e.key);
        if (r) {
          records.push(r);
          const text = JSON.stringify(r);
          texts.push(text);
          bytes += Buffer.byteLength(text);
        } else if (this.persistence.rawStamp(e.key)) {
          // Die Zeile gibt es, nur lesen kann dieser Server sie nicht: ausliefern geht nicht, verschweigen darf er
          // sie nicht – ein Gerät im Voll-Pull hielte den Record sonst für gelöscht.
          const i = e.key.indexOf(":");
          unreadable.push({ kind: e.key.slice(0, i) as RecordKind, id: e.key.slice(i + 1) });
        }
      }
    }
    const page: PullPage = { records, deletions, next: taken > 0 ? entries[taken - 1]!.seq : after, more: entries.length > taken };
    if (unreadable.length > 0) page.unreadable = unreadable;
    this.refuseUnwritten(records.map(recordKey));
    pageTexts.set(records, texts);
    return page;
  }

  /**
   * Was ein Gerät beim ersten Abgleich zuerst braucht (docs/sync-protocol.md, `first`). Ohne `page` die Gliederung:
   * Workspace, Datenbanken und alle Seiten außer Datenbankzeilen. Mit `page` diese Seite ganz, dazu alles, worin sie liegt.
   * Dieselben Records wie im `pull`, nur früher; der Cursor hat damit nichts zu tun. Eltern stehen vor ihren Kindern,
   * was über die Grenze geht, fehlt und kommt mit dem `pull`.
   */
  first(page?: string): WireRecord[] {
    const out = this.readFirst(page);
    this.refuseUnwritten(out.map(recordKey));
    return out;
  }

  private readFirst(page?: string): WireRecord[] {
    this.beforeReply?.();
    const store = this.store, out: WireRecord[] = [], done = new Set<RecordKeyString>();
    let bytes = 0;
    const add = (key: RecordKeyString): boolean => {
      if (done.has(key)) return true;
      const r = store.record(key), size = r ? Buffer.byteLength(JSON.stringify(r)) + 1 : 0;
      if (!r || bytes + size > FIRST_BYTES) return false;
      done.add(key);
      out.push(r);
      bytes += size;
      return true;
    };
    const database = (id: string) => {
      add(keyOf("database", id));
      if (store.propertyRecords) for (const p of store.propertyRecordsOf(id)) add(keyOf("property", p.id));
      for (const v of store.views.values()) if (v.databaseID === id) add(keyOf("view", v.id));
    };
    /** Der Block und davor alles, worin er liegt. */
    const within = (id: string): boolean => {
      const line: string[] = [], databases: string[] = [];
      for (let at: string | undefined = id; at !== undefined && !done.has(keyOf("block", at)) && !line.includes(at); ) {
        const parent: string | undefined = store.blocks.get(at)?.parent;
        if (parent === undefined) break;
        line.push(at);
        const db: string | undefined = parent.startsWith("d:") ? parent.slice(2) : undefined;
        if (db !== undefined) databases.push(db);
        at = db !== undefined ? store.databases.get(db)?.blockID : parent.startsWith("b:") ? parent.slice(2) : undefined;
      }
      const ok = line.reverse().every((b) => add(keyOf("block", b)));
      for (const db of databases) database(db);
      return ok;
    };
    // Der unberührte Standard (Stempel 0) steht nicht im Change-Log: Auch der `pull` nennt ihn nicht.
    if (store.workspace.stamp.millis > 0) add(keyOf("workspace", store.workspace.id));
    if (page === undefined) {
      for (const id of store.databases.keys()) add(keyOf("database", id));
      if (store.propertyRecords) for (const id of store.properties.keys()) add(keyOf("property", id));
      for (const id of store.views.keys()) add(keyOf("view", id));
      for (const b of store.skeletonBlocks()) if (isPageLike(b) && !b.parent.startsWith("d:") && !within(b.id)) break;
      return out;
    }
    if (!store.blocks.has(page) || !within(page)) return [];
    // Seiten darin nur mit ihrem Titel; was in ihnen steht, kommt, wenn jemand sie öffnet.
    // Liegt der Block in einem Kreis (zwei Geräte haben Blöcke ineinander geschoben), endet der Weg am schon Gesehenen.
    const open = [page], seen = new Set(open);
    for (let id = open.pop(); id !== undefined; id = open.pop()) {
      const db = store.blocks.get(id)?.props?.databaseID;
      if (db) {
        database(db);
        for (const row of store.children("d:" + db).slice(0, FIRST_ROWS)) if (!add(keyOf("block", row))) return out;
      }
      const kids = store.children("b:" + id);
      for (const kid of kids) if (!add(keyOf("block", kid))) return out;
      for (let i = kids.length - 1; i >= 0; i--) if (!isPageLike(store.blocks.get(kids[i]!)) && !seen.has(kids[i]!)) { seen.add(kids[i]!); open.push(kids[i]!); }
    }
    return out;
  }

  /**
   * Long-Poll: antwortet, sobald es eine Änderung nach `after` gibt, spätestens nach `timeoutSeconds` (1…55).
   * Ereignisgesteuert (Store-Beobachter), kein Abfragen. `signal` bricht ab (Verbindung geschlossen).
   */
  wait(after: number, timeoutSeconds = 25, signal?: AbortSignal, client = "anonymous", guest = false): Promise<number> {
    const timeout = Math.min(Math.max(timeoutSeconds, 1), MAX_WAIT_SECONDS) * 1000;
    return new Promise((resolve, reject) => {
      if (this.seq > after || signal?.aborted || this.closed) return resolve(this.seq);
      // BSD-75: Grenzen je Client und gesamt (ein Client mit vielen Tabs/Fehlern blockiert sonst alle).
      const mine = this.perClient.get(client) ?? 0;
      if (mine >= this.maxWaitsPerClient) return reject(new WaitLimit("client"));
      if (this.waiters.size >= this.maxWaits) return reject(new WaitLimit("server"));
      // Gäste lassen immer ein Viertel frei: Die eigenen Geräte des Besitzers warten auch dann, wenn ein Link gerade viele hat.
      if (guest && this.guestWaits >= this.maxWaits * 0.75) return reject(new WaitLimit("guests"));
      if (guest) this.guestWaits++;
      this.perClient.set(client, mine + 1);
      const done = (seq = this.seq) => {
        if (seq <= after && !signal?.aborted && !timedOut && !this.closed) return; // noch nichts Neues: weiter warten
        this.waiters.delete(done);
        if (guest) this.guestWaits--;
        const n = (this.perClient.get(client) ?? 1) - 1;
        if (n <= 0) this.perClient.delete(client); else this.perClient.set(client, n);
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        resolve(seq);
      };
      let timedOut = false;
      const onAbort = () => done();
      const timer = setTimeout(() => {
        timedOut = true;
        done();
      }, timeout);
      signal?.addEventListener("abort", onAbort);
      this.waiters.add(done);
    });
  }

  /** Alle wartenden Long-Polls prüfen lassen. */
  wake() {
    if (this.waiters.size === 0) return;
    const seq = this.seq; // einmal lesen, nicht je Wartendem
    for (const w of [...this.waiters]) w(seq);
  }

  /** Anzahl offener Long-Polls (Diagnose, Tests). */
  get waiting(): number {
    return this.waiters.size;
  }

  /**
   * Tombstone-GC (BSD-104, wie Swift `SyncServer.compactTombstones`): Löschzeilen des Change-Logs, deren Stempel
   * älter als `days` ist, entfernen; Records bleiben unberührt, ungestempelte Zeilen (vor v3) auch. Hebt
   * `oldestSeq` auf die höchste entfernte Nummer. Gibt die Anzahl entfernter Tombstones zurück.
   */
  compactTombstones(days = TOMBSTONE_RETENTION_DAYS, nowMillis = this.nowMillis()): number {
    return this.removeTombstones(this.oldTombstones(days, nowMillis));
  }

  /**
   * Dasselbe im laufenden Betrieb, in zwei Schritten: zuerst nur `oldestSeq` anheben, entfernt wird erst beim nächsten
   * Aufruf (eine Stunde später). Wer `info` noch vor dem Anheben gelesen hat, holt seine Seiten zu Ende und bekommt die
   * Löschungen darin; wer später fragt, sieht den neuen Wert und holt alles.
   */
  compactGradually(days = TOMBSTONE_RETENTION_DAYS, nowMillis = this.nowMillis()): number {
    const old = this.oldTombstones(days, nowMillis);
    const removed = this.removeTombstones(old.filter((seq) => seq <= this.announced));
    const max = old.reduce((a, b) => Math.max(a, b), 0);
    if (max > this.oldestSeq) this.persistence.setMeta(OLDEST_SEQ_KEY, String(max));
    this.announced = Math.max(this.announced, max);
    return removed;
  }

  /** Bis hierher hat dieser Prozess `oldestSeq` in einem früheren Aufruf angehoben. */
  private announced = 0;
  /** Wer das Änderungsprotokoll selbst weiterliest (peer-sync.ts): Löschungen nach dieser Nummer bleiben. */
  readonly holds = new Set<() => number>();

  private oldTombstones(days: number, nowMillis: number): number[] {
    const cutoff = nowMillis - days * 86_400_000;
    const hold = Math.min(Infinity, ...[...this.holds].map((h) => h()));
    const old: number[] = [];
    for (const r of this.persistence.db.all("SELECT seq, deleted_stamp FROM changes WHERE deleted = 1 AND deleted_stamp IS NOT NULL")) {
      const s = decodeStamp(asText(r.deleted_stamp));
      if (s && s.millis < cutoff && asInt(r.seq) <= hold) old.push(asInt(r.seq));
    }
    return old;
  }

  private removeTombstones(old: number[]): number {
    if (old.length === 0) return 0;
    const db = this.persistence.db;
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const seq of old) db.run("DELETE FROM changes WHERE seq = ? AND deleted = 1", [seq]);
      const max = old.reduce((a, b) => Math.max(a, b)); // kein Spread: sehr viele Einträge sprengen den Stapel
      if (max > this.oldestSeq) db.run("INSERT OR REPLACE INTO meta(key, value) VALUES(?, ?)", [OLDEST_SEQ_KEY, new TextEncoder().encode(String(max))]);
      db.exec("COMMIT");
    } catch (e) {
      try {
        db.exec("ROLLBACK");
      } catch {
        // nichts offen
      }
      throw e;
    }
    // `seq` bleibt monoton: oldestSeq deckt eine entfernte oberste Zeile ab.
    return old.length;
  }
}

type WorkspaceData = Extract<WireRecord, { kind: "workspace" }>["data"];

/** Inhalt wie ein neu angelegter Workspace: Standardname, keine Favoriten, Teamspaces, Icon oder Home-Seite. */
function isDefaultContent(w: WorkspaceData): boolean {
  return w.name === "My Workspace" && w.favorites.length === 0 && (w.teamspaces?.length ?? 0) === 0 && w.icon === undefined && w.homePageID === undefined;
}

/** Der Standard-Record, den ein Server (node = `node`) selbst angelegt hat und den niemand geändert hat. */
export function isUntouchedServerDefault(w: WorkspaceData, node: string): boolean {
  return w.stamp.node === node && w.stamp.millis > 0 && isDefaultContent(w);
}

function compare(a: Stamp, b: Stamp): number {
  if (a.millis !== b.millis) return a.millis < b.millis ? -1 : 1;
  if (a.counter !== b.counter) return a.counter < b.counter ? -1 : 1;
  return a.node < b.node ? -1 : a.node > b.node ? 1 : 0;
}
