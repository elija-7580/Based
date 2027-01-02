// BSD-152 Punkt 3: Sync-v2-Client nach docs/sync-protocol.md, Ablauf wie ServerSync.syncV2 in
// BasedBrain/Sync/SyncServer.swift. Push aus dem persistenten Change-Log (überlebt Neustarts), Pull in Seiten
// mit Server-Sequenz als Cursor, Long-Poll auf /sync/v2/wait, Push 1,5 s nach der letzten lokalen Änderung.
// Nur Protokoll v2 (der TS-Client kommt nach v2; ein Server ohne v2 ist ein Fehler, kein Rückfall auf v1).
import {
  agreeRelations,
  arrivedText,
  compareStamps,
  keyOf,
  listedIDs,
  mergeConcurrentRecord,
  textDistance,
  breakCycles,
  nestedPages,
  orphanCandidates,
  orphanedBlocks,
  deleteForever,
  subtree,
  rescueOrphans,
  recordKey,
  relationsBetween,
  safeParseRecord,
  sharedBase,
  singleRelations,
  StoreReadOnlyError,
  type RecordKeyString,
  type RecordKind,
  type Stamp,
  type WireRecord,
  type Block,
  WorkspaceStore,
  ZERO_STAMP,
} from "@based/core";
import { ArrivingPages } from "./arriving.js";
import { baseID, baseKey, needsProof, type BlockBase } from "./bases.js";
import type { LostEdit } from "./deleted-records.js";
import { GONE_KEY, GoneOnServer, type GoneItem } from "./gone-on-server.js";
import { RequestLimits, withDeadline } from "./deadline.js";
import { FIRST_PUSH_KEY, type ChangeEntry, type SqlitePersistence } from "./persistence.js";

export const PUSHED_KEY = "sync.v2.pushed";
export const PULLED_KEY = "sync.v2.pulled";
/** Adresse des Servers, zu dem `pushed` und `pulled` gehören. Wechselt sie, beginnen beide Cursor bei 0. */
export const SERVER_KEY = "sync.v2.server";
/** Adresse des Servers, der „Runs“ kennt (`info.sync.runs`); fehlt bei älteren Servern. Nur auf diesem Gerät. */
export const SERVER_RUNS_KEY = "sync.v2.server-runs";
/** Dieser Server versteht `seen` (Adresse); gilt weiter, wenn die Auskunft einmal ausfällt. */
const SERVER_SEEN_KEY = "sync.v2.server-seen";
/** "1": ein Voll-Pull kam mit unlesbaren Einträgen an und wird je Sitzung einmal wiederholt, bis er ganz lesbar ist. */
export const FULL_PULL_OWED_KEY = "sync.v2.fullPullOwed";
/**
 * `oldestSeq` des Servers, als der Pull von vorn begann. Was er bis dahin schon entfernt hatte, war dort weg, bevor dieses
 * Gerät etwas holte: Bricht der erste Abgleich ab, geht er weiter, statt als Voll-Pull neu zu beginnen.
 */
const PULL_START_KEY = "sync.v2.pullStart";
/** JSON-Liste von Record-Schlüsseln: lokale Änderungen, die beim Push nicht lesbar waren und nachgereicht werden. */
export const PUSH_DEFERRED_KEY = "sync.v2.pushDeferred";

/**
 * JSON-Liste `{after, next}`: Bereiche des Server-Logs, in denen ein Pull etwas nicht lesen konnte (dieses Gerät
 * oder der Server selbst). Der Cursor ist daran vorbeigegangen; die Bereiche werden später noch einmal gelesen.
 */
export const PULL_SKIPPED_KEY = "sync.v2.pullSkipped";
/** Adresse, für die der Nutzer dem Übertragen des lokalen Stands zugestimmt hat (gilt einmal, nur für sie). */
export const SERVER_CONSENT_KEY = "sync.v2.serverConsent";

// Do not forget a detected rollback when /info is temporarily unavailable after restart.
const RESTORE_PENDING_KEY = "sync.v2.restorePending";
/**
 * Der letzte Punkt im Verlauf des Servers, den dieses Gerät gesehen hat: `{boot, seq}`. Der Server sagt in `info`, ob es
 * diesen Punkt bei ihm noch gibt. Die Nummer allein genügt nicht: ein aus einer Sicherung zurückgespielter Server, der
 * danach weiterschreibt, überholt den Cursor und sähe wie der alte aus.
 */
const HISTORY_KEY = "sync.v2.history";
/**
 * Dieses Gerät hat Seiten schon, deren Inhalt noch kommt (`first`): seit wann, und was hier seitdem endgültig gelöscht
 * wurde. Trifft davon später ein Rest ein, geht er mit, statt als verwaister Block gerettet zu werden. Leer, sobald
 * einmal alles da war.
 */
const CATCH_UP_KEY = "sync.v2.catchUp";
/**
 * Nach einer Zustimmung geht alles bis zu diesem Eintrag des eigenen Change-Logs an den Server, auch was einmal von einem
 * Server kam. Sonst fehlte dort, was andere Geräte oder Agenten am Server geschrieben hatten: dieses Gerät hat es noch,
 * hielte es aber für längst bekannt.
 */
export const PUSH_ALL_KEY = "sync.v2.pushAll";
/**
 * Bleibt nach `PUSH_ALL_KEY` stehen, solange zurückgestellte Einträge (`PUSH_DEFERRED_KEY`) dazugehören, die einmal von
 * einem Server kamen: bis zu dieser Nummer gehen auch sie noch hinaus. Sonst vergäße das Gerät sie nach der ersten Runde.
 */
const PUSH_ALL_LATE_KEY = "sync.v2.pushAllLate";
/** "1": Nach einem bestätigten Serverwechsel sind die Dateien dieses Geräts dem neuen Server noch nicht angeboten. */
const FILES_OWED_KEY = "sync.v2.filesOwed";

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

/**
 * Warum der Sync auf eine Zustimmung wartet. `address`: das Gerät hat zuletzt mit `from` synchronisiert und soll nun
 * mit `to` sprechen. `behind`: gleiche Adresse, aber der Server kennt weniger, als dieses Gerät schon von ihm geholt
 * hat (aus einer Sicherung zurückgespielt, neu aufgesetzt).
 */
export interface ServerChange {
  from?: string;
  to: string;
  reason: "address" | "behind";
}

/**
 * Der Server ist nicht der, mit dem dieses Gerät zuletzt synchronisiert hat. Bis der Nutzer zustimmt
 * (`approveServerChange`), geht nichts an ihn und kommt nichts von ihm; Cursor und lokaler Stand bleiben, wie sie sind.
 */
export class SyncServerChangeError extends Error {
  constructor(readonly change: ServerChange) {
    super(change.reason === "address" ? `sync server changed from ${change.from ?? "?"} to ${change.to}; waiting for confirmation` : `sync server ${change.to} is behind this device; waiting for confirmation`);
    this.name = "SyncServerChangeError";
  }
}

/** `onStatus`, solange eine Runde schon länger offen ist: Der Server hat noch nicht geantwortet. */
export const SYNC_WAITING = "Waiting for the server";
const WAITING_AFTER_MS = 5000;
/** `onStatus` nach einem Fehler, sobald ein Teil angekommen ist und noch mehr kommt: Der Server ist wieder da. */
export const SYNC_RECEIVING = "Receiving changes";
/** Eine Antwort, die nicht vom Server stammen kann (Anmeldeseite eines WLANs, Proxy). */
export const NOT_FROM_SERVER = "Something else answered instead of the server. You may need to sign in to this Wi-Fi first.";
/** Status, solange ein Serverwechsel auf die Zustimmung des Nutzers wartet. */
export const SERVER_CHANGE_PAUSED = "Sync paused: this is a different sync server. Confirm before this device's data is sent to it.";

const serverAddress = (baseURL: string) => baseURL.replace(/\/+$/, "");
const SCOPE_KEY = "sync.v2.scope";
const SERVER_CURSOR_KEYS = [SCOPE_KEY, PUSHED_KEY, PULLED_KEY, FULL_PULL_OWED_KEY, PUSH_DEFERRED_KEY, PULL_SKIPPED_KEY, SERVER_CONSENT_KEY, RESTORE_PENDING_KEY, HISTORY_KEY, PUSH_ALL_KEY, PUSH_ALL_LATE_KEY, FILES_OWED_KEY, PULL_START_KEY, CATCH_UP_KEY, FIRST_PUSH_KEY, GONE_KEY];

/** Die Datei gehört zu einer anderen Adresse, mit der schon etwas ausgetauscht wurde (ohne Blick auf eine Zustimmung). */
function addressChange(persistence: SqlitePersistence, to: string): ServerChange | undefined {
  const from = persistence.meta(SERVER_KEY);
  if (from === undefined || from === to) return undefined;
  // Mit `from` wurde nie etwas ausgetauscht (vertippte Adresse, falsches Token): Es gibt keinen Stand, der zu einem
  // anderen Server gehört – das ist eine erste Verbindung.
  // Außer ein bestätigter Wechsel ist noch offen (`PUSH_ALL_KEY`): Dann stehen die Zähler auf 0, aber hier liegt, was
  // frühere Server brachten, und nur dieser Auftrag schickt es hinaus.
  if (persistence.metaInt(PUSHED_KEY) === 0 && persistence.metaInt(PULLED_KEY) === 0 && persistence.metaInt(PUSH_ALL_KEY) === 0) return undefined;
  return { from, to, reason: "address" };
}

/**
 * Wartet ein Wechsel der Adresse auf Zustimmung? Liest nur die Datei, fragt keinen Server – die Oberfläche kann damit
 * fragen, bevor überhaupt eine Verbindung entsteht. (`behind` zeigt sich erst in der Runde: `SyncClient.serverChange`.)
 */
export function pendingServerChange(persistence: SqlitePersistence, baseURL: string): ServerChange | undefined {
  const to = serverAddress(baseURL);
  if (persistence.meta(SERVER_CONSENT_KEY) === to) return undefined;
  return addressChange(persistence, to) ?? (persistence.meta(RESTORE_PENDING_KEY) === to ? { from: to, to, reason: "behind" } : undefined);
}

/**
 * Die Zustimmung des Nutzers: Der lokale Stand darf an genau diesen Server gehen und mit dessen Stand
 * zusammengeführt werden (Last-Writer-Wins je Record, nichts wird gelöscht). Sie wird nur vermerkt; die nächste Runde
 * mit dieser Adresse verbraucht sie (Cursor beginnen bei 0, die Datei gehört dann zu ihr) – oder verwirft sie, wenn
 * es nichts zuzustimmen gab. Für eine andere Adresse gilt sie nicht, und eine neue Zustimmung ersetzt die alte.
 */
export function approveServerChange(persistence: SqlitePersistence, baseURL: string): void {
  persistence.setMeta(SERVER_CONSENT_KEY, serverAddress(baseURL));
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
  /** Zeitgrenze einer Anfrage (Standard `REQUEST_LIMIT_MS`); beim Warten auf Neues kommt sie zur Wartezeit dazu. */
  requestLimitMs?: number;
  /** Records/Löschungen pro Anfrage. */
  pageSize?: number;
  /** ADR 0017 A2: Zielgröße einer Pull-Seite in Bytes, wenn der Server danach begrenzen kann (Standard 2 MiB). */
  pageBytes?: number;
  onStatus?: (status: string) => void;
  log?: SyncLog;
  /**
   * Läuft vor dem Push jeder Runde (BSD-78: Dateien hochladen, bevor die Records ankommen, die sie nennen).
   * Ein Fehler hier hält die Runde nicht auf. `everything`: Nach einem bestätigten Serverwechsel geht der ganze Stand
   * dieses Geräts hinaus, also auch jede Datei, die der vorige Server schon hatte.
   */
  beforePush?: (everything: boolean) => Promise<void>;
  /** Die Seite, die der Nutzer gerade offen hat: Fehlt viel, kommt sie vor dem Rest (`first`, siehe auch `want`). */
  openPage?: () => string | undefined;
  /** Ab so vielen fehlenden Einträgen (Standard `FIRST_MISSING`); Dauertests setzen es auf 0. */
  firstMissing?: number;
  /** `arriving` oder die Antwort von `textArriving` hat sich geändert. */
  onArriving?: () => void;
  /** Ein Serverwechsel wartet auf Zustimmung (`ServerChange`) bzw. ist erledigt (`undefined`). */
  onServerChange?: (change: ServerChange | undefined) => void;
  /**
   * Was der Server nicht annahm (geteilte Seite ohne Recht zum Bearbeiten), bevor seine Fassung es ersetzt. `theirs`:
   * davon das, wovon er eine hat; das Übrige kennt er nicht.
   */
  onRefused?: (keys: ReadonlySet<RecordKeyString>, theirs: ReadonlySet<RecordKeyString>) => void;
  /** So lange darf eine Runde dauern, bis `SYNC_WAITING` gemeldet wird (Standard 5 s). */
  waitingAfterMs?: number;
  /** BSD-286: Die eigene Uhr weicht um `skewMs` (Server minus Gerät) ab bzw. stimmt wieder (`undefined`). */
  onClockSkew?: (skewMs: number | undefined) => void;
  /** `SyncClient.goneItems` hat sich geändert. */
  onGoneItems?: () => void;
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

/** Eine Seite von `sync/v2/pull`, noch ungeprüft. */
type PullReply = { records?: unknown; deletions?: unknown; next?: unknown; more?: unknown; unreadable?: unknown; incomplete?: unknown; boot?: unknown; oldestSeq?: unknown; blind?: unknown; had?: unknown } | null;

export interface SyncRoundResult {
  pushed: number;
  received: number;
  fullPull: boolean;
  /** Eigene Änderungen, die der Server (noch) nicht hat, weil er sie ablehnt oder diese Version sie nicht lesen kann. */
  waiting: number;
  /** Etwas vom Server konnte diese Version nicht lesen; es wird später noch einmal geholt. */
  incomplete: boolean;
}

/** Zusätze am Status „Synced“, solange nicht alles angekommen ist (apps/web/src/shell/syncText.ts macht daraus einen Satz). */
export const syncedButWaiting = (n: number) => `${n} change${n === 1 ? "" : "s"} not on the server yet`;
export const SYNCED_BUT_INCOMPLETE = "some changes from the server can't be read yet";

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

/**
 * Eine Löschung, wie sie zum Server geht. Ein beschädigter Stempel ist kein fehlender: Ungestempelt gälte die Löschung
 * dort ab jetzt und schlüge jede Bearbeitung. Mit dem ältesten Stempel verliert sie gegen das, was es dort noch gibt.
 */
function wireDeletion(e: ChangeEntry): WireDeletion {
  const i = e.key.indexOf(":"), kind = e.key.slice(0, i) as RecordKind, id = e.key.slice(i + 1);
  const stamp = e.deletedStamp ?? (e.stampUnreadable ? ZERO_STAMP : undefined);
  return stamp ? { kind, id, stamp } : { kind, id };
}

/** `records`/`deletions` einer Antwort: Nur explizite Listen belegen, dass die Seite vollständig ist. */
function listOf(value: unknown, what: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`${what} is not a list`);
  return value;
}

/** Enthält `theirs` schon, was `edit` gegenüber `base` geändert hat? */
function includesEdit(base: WireRecord | undefined, edit: WireRecord, theirs: WireRecord): boolean {
  const both = mergeConcurrentRecord(base, edit, theirs);
  return !both || WorkspaceStore.sameContent(both, theirs);
}

/**
 * Kam einer der späteren Stände beim anderen an? Dann liegt dessen Text näher an ihm als an `known`, auch wenn der
 * andere mitten darin weitergeschrieben hat. Ist der Text gleich weit weg (Häkchen, Ort), zählen die übrigen Felder.
 */
function nearest(theirs: WireRecord, known: BlockBase, later: readonly BlockBase[], first: BlockBase, unsaved = false): BlockBase {
  const text = (r: WireRecord) => (r.kind === "block" ? r.data.text : undefined);
  if (unsaved) {
    // Der Server startete neu und hat vielleicht nur einzelne Wörter davon: Es zählt, welche von ihnen dort stehen
    let best = known, least = textDistance(text(known.record), text(theirs));
    for (const b of later) {
      if (b.record.kind !== "block") continue;
      const part = arrivedText(text(known.record), b.record.data.text, text(theirs), true), d = textDistance(part, text(theirs));
      if (d < least) [best, least] = [{ ...b, record: { ...b.record, data: { ...b.record.data, text: part } } }, d];
    }
    return best;
  }
  let best = known, least = later.length > 0 ? textDistance(text(known.record), text(theirs)) : 0;
  for (const b of later) {
    const d = textDistance(text(b.record), text(theirs));
    if (d < least || (d === least && includesEdit(first.record, b.record, theirs))) [best, least] = [b, d];
  }
  if (best.record.kind !== "block") return best;
  if (least > 0) {
    // Steht dort nur ein Teil eines späteren Stands und sonst nichts, ist es dieser Teil (der Server startete neu, bevor er
    // den Rest speichern konnte). Vom bekannten Stand aus gesehen hätten ihn beide Seiten hinzugefügt, und er stünde doppelt da.
    for (const b of later) {
      const part = arrivedText(text(known.record), text(b.record), text(theirs));
      if (textDistance(part, text(theirs)) === 0) return { ...best, record: { ...best.record, data: { ...best.record.data, text: part } } };
    }
  }
  if (best === known) return best;
  // Vielleicht kam nur ein Teil davon an: Der Rest ist weiter eine eigene Änderung, sonst gälte er als dort gelöscht
  const whole = text(best.record), arrived = arrivedText(text(known.record), whole, text(theirs));
  return textDistance(whole, arrived) === 0 ? best : { ...best, record: { ...best.record, data: { ...best.record.data, text: arrived } } };
}

/** Stempel zu diesem Block aus `had` oder `blind` einer Antwort. */
function stampsOf(all: unknown, r: WireRecord): Stamp[] {
  const list = typeof all === "object" && all !== null && Object.hasOwn(all, r.data.id) ? (all as Record<string, unknown>)[r.data.id] : undefined;
  return Array.isArray(list) ? list.filter((s: Partial<Stamp> | null): s is Stamp => typeof s?.millis === "number" && typeof s.counter === "number" && typeof s.node === "string") : [];
}

/**
 * So lange nach dem eigenen Push kann ein anderes Gerät noch geschrieben haben, ohne ihn zu kennen (beide schickten
 * zugleich, die Uhren gehen etwas auseinander).
 */
const LIST_RACE_MS = 15_000;

/** Alles, was in den Listen steht, auch Favoriten (deren IDs sagen nicht, wer sie gesetzt hat). */
const entriesOf = (r: WireRecord) => new Set([...listedIDs(r), ...(r.kind === "workspace" ? r.data.favorites : [])]);

/**
 * Worauf eine fremde Änderung an Spalte, Datenbank oder Workspace beruht. Für diese Arten nennt kein Server, was in einem
 * Stand enthalten ist; es zeigt sich am Inhalt: Steht dort etwas, das erst der eigene Stand brachte, wurde er gesehen,
 * ebenso, wenn genau das wieder fehlt. Sonst zählt die Zeit. Im Zweifel wurde er nicht gesehen: Eine entfernte Option,
 * die wiederkommt, ist schnell noch einmal entfernt; eine verlorene hinterlässt leere Zellen. `undefined`: Beide haben den
 * Record selbst angelegt, einen gemeinsamen Stand gibt es nicht.
 */
function baseOfRecord(theirs: WireRecord, bases: readonly BlockBase[]): BlockBase | undefined {
  const stamp = theirs.data.stamp as Stamp, has = listedIDs(theirs);
  // Mit dem ältesten Stempel: Dass die eigene Änderung nur nach der Zeit unterläge, heißt nicht, dass sie enthalten ist
  const contains = (from: WireRecord | undefined, edit: WireRecord) => includesEdit(from, edit, { ...theirs, data: { ...theirs.data, stamp: ZERO_STAMP } } as WireRecord);
  for (let i = bases.length - 1; i >= 0; i--) {
    const b = bases[i]!, earlier = bases.slice(0, i), old = new Set(earlier.flatMap((e) => [...listedIDs(e.record)]));
    if (i === 0 && b.at === 0) return b; // der Stand vor der ersten eigenen Änderung
    const brought = [...listedIDs(b.record)].filter((id) => !old.has(id)), own = (b.record.data.stamp as Stamp | undefined) ?? ZERO_STAMP;
    // Kam der eigene Stand vielleicht nie an und ist er jünger, sagt ein einzelner Eintrag nichts: Er kann auch hier von
    // anderswo sein. Wer ihn gesehen hat, stempelt danach jünger (außer der Server hat ihn neu gestempelt: dann alles)
    if (b.open && compareStamps(stamp, own) < 0 ? brought.length > 0 && brought.every((id) => has.has(id)) : brought.some((id) => has.has(id))) return b;
    // Ist kein Stand davor sicher beim Server, sagt eine Entfernung nichts: Vielleicht gab es den Eintrag dort nie
    if (earlier.some((e) => !e.open) ? earlier.every((e) => !WorkspaceStore.sameContent(e.record, b.record) && contains(e.record, b.record)) : contains(undefined, b.record)) return b;
    if (b.open || compareStamps(stamp, own) < 0) continue;
    // `own.millis`: Geht die eigene Uhr nach, liegt der Stempel vor ihr
    const after = stamp.millis - Math.max(b.at, own.millis);
    if (after > LIST_RACE_MS) return b;
    // Wieder derselbe Stand wie davor: zurückgenommen. Oder zugleich etwas geändert und zurückgeändert; das sagt nur die Uhr
    const same = earlier.filter((e) => WorkspaceStore.sameContent(e.record, theirs));
    if (same.length > 0 && after > LIST_RACE_MS / 3) return b;
    // Besteht das andere Gerät darauf (geht die Uhr nicht vor, ein zweites Mal), gilt sein Stand: Sonst schickten beide endlos
    // hin und her. Nur wer etwas entfernt hat, bleibt dabei; das andere Gerät gibt dann nach
    const answered = same.filter((e) => e.at > 0 && (e.record.data.stamp as Stamp | undefined)?.node !== own.node).length;
    const mine = entriesOf(b.record), yours = entriesOf(theirs), removed = yours.size > mine.size && [...mine].every((id) => yours.has(id));
    if (answered > (after > 0 ? 0 : 1) && !removed) return b;
  }
  return undefined;
}

/** Höchstens so viele Records je Push, wenn Stände von vor dem Zurückspielen des Servers dabei sind (`LINEAGE_PUSH` am Server). */
const RESTORED_PUSH = 200;
/** So lange nach einem Neustart des Servers kann ein Fenster noch am Text von davor hängen. */
const RESTART_MS = 60_000;
/** So oft sieht ein Push höchstens nach, was ein anderes Gerät inzwischen geschickt hat. */
const MERGE_LOOKS = 3;
/** So oft hintereinander gibt der Server einen Block zurück, bevor der neuere Stempel entscheidet (niemand hängt fest). */
const UNSEEN_TRIES = 20;
/** So viele Stände je Block merkt sich das Gerät (wer lange tippt, schickt viele). */
const BASES_PER_BLOCK = 8;
/** Größere erste Pushs (vorhandener Workspace) merken sich nicht jeden Block: Das wäre je Block eine Zeile mehr. */
const FIRST_PUSH_BASES = 200;
/** Ab so vielen gemerkten Blöcken wird vergessen, was seit `BASE_KEEP_MS` beim Server liegt. */
const BASES_KEPT = 200;
const BASE_KEEP_MS = 24 * 3600_000;

/** IDs der Blöcke ohne Elternteil, die auf einen vollständigen Stand warten, statt in den Papierkorb zu kommen (JSON). */
const ORPHANS_WAITING_KEY = "sync.v2.orphansWaiting";
/**
 * Zeilen, deren Relationen zusammengeführt wurden (JSON, Zeile → [Zeitpunkt, wie oft angeglichen]). Die Gegenseite kommt
 * vielleicht erst mit einem späteren Push des anderen Geräts: So lange wird nach jeder Runde noch einmal verglichen.
 */
const RELATIONS_WAITING_KEY = "sync.v2.relationsWaiting";
const RELATIONS_WAITING_MS = 24 * 3600_000;
const RELATIONS_WAITING_MAX = 500;
/** Danach bleibt es für diesen Zeitraum, wie es ist: Ein älteres Gerät oder der Server besteht vielleicht auf seinem Stand. */
const RELATIONS_TRIES = 10;

/** Der Eintrag, ohne den ein anderes Gerät diesen Block für verwaist hält (`rescueOrphans`). */
function parentKey(r: WireRecord): RecordKeyString | undefined {
  if (r.kind !== "block") return undefined;
  const parent = r.data.parent, id = parent.slice(2);
  return parent.startsWith("b:") ? keyOf("block", id) : parent.startsWith("d:") ? keyOf("database", id) : undefined;
}

/** Eltern vor ihren Kindern, sonst in der alten Reihenfolge. */
function parentsFirst(records: readonly WireRecord[]): WireRecord[] {
  const open = new Map(records.map((r) => [keyOf(r.kind, r.data.id), r]));
  const out: WireRecord[] = [];
  for (const r of records) {
    const line: WireRecord[] = [];
    for (let key: RecordKeyString | undefined = keyOf(r.kind, r.data.id); key !== undefined; ) {
      const next = open.get(key);
      if (!next) break;
      open.delete(key); // auch die Grenze bei Kreisen
      line.push(next);
      key = parentKey(next);
    }
    out.push(...line.reverse());
  }
  return out;
}

/** Höchstens so viele Bereiche merkt sich `PULL_SKIPPED_KEY`; darüber werden sie zu einem zusammengelegt. */
const PULL_SKIPPED_MAX = 200;
/** Gemerkte Bereiche werden je Sitzung einmal und danach höchstens so oft noch einmal gelesen. */
const PULL_SKIPPED_RETRY_MS = 60 * 60_000;

interface SkippedRange { after: number; next: number }

/** Ergebnis eines Zusammenführens mit seinen neuen Ausgangsständen. `after`: Der Stempel liegt nur knapp über diesem statt bei jetzt. */
interface MergedRecord { result: WireRecord; next: BlockBase[]; after?: Stamp | undefined }

/** Sortiert, Überlappendes und Angrenzendes zusammengelegt, begrenzt. */
function mergeRanges(ranges: SkippedRange[]): SkippedRange[] {
  const out: SkippedRange[] = [];
  for (const r of [...ranges].sort((a, b) => a.after - b.after || a.next - b.next)) {
    const last = out[out.length - 1];
    if (last && r.after <= last.next) last.next = Math.max(last.next, r.next);
    else out.push({ after: r.after, next: r.next });
  }
  if (out.length > PULL_SKIPPED_MAX) return [{ after: out[0]!.after, next: Math.max(...out.map((r) => r.next)) }];
  return out;
}

/** Höchstens so viele Schlüssel merkt sich `PUSH_DEFERRED_KEY` (darüber bleibt der Cursor vor dem Batch). */
const PUSH_DEFERRED_MAX = 10_000;
/** Nennt der Server einen ungültigen Eintrag, geht der Rest der Seite in so kleinen Paketen hinaus: jede weitere Ablehnung wiederholt nur noch diese. */
const PUSH_SEARCH_SIZE = 32;
/** So viele Ablehnungen sucht eine Runde höchstens einzeln heraus; der Rest der Seite wartet auf die nächste. */
const PUSH_REFUSALS_PER_ROUND = 200;
/** Einen abgelehnten Eintrag unverändert noch einmal schicken: nach einer Stunde, dann in doppelten Abständen bis zu einem Tag. */
const PUSH_REFUSED_RETRY_MS = 60 * 60_000;
const PUSH_REFUSED_RETRY_MAX_MS = 24 * 60 * 60_000;
/** Die Ablehnung eines einzelnen Eintrags (apps/server/src/sync.ts, `decodePush`). */
const BAD_PUSH = /bad push: (record|deletion) (\d+) /;

/**
 * Löschungen einer Antwort. Ohne Stempel (vor Format v3) gilt eine Löschung unbedingt; ein vorhandener, aber unlesbarer
 * Stempel ist etwas anderes: Ob sie neuer ist als der Stand hier, lässt sich nicht sagen. Sie wird wie ein unlesbarer
 * Record gemeldet (`unreadable`, ohne erkennbaren Schlüssel `unidentified`) und nicht angewendet.
 */
export function decodeDeletions(list: unknown, log?: SyncLog): { keys: RecordKeyString[]; stamps: Map<RecordKeyString, Stamp>; unreadable: RecordKeyString[]; unidentified: number } {
  const keys: RecordKeyString[] = [];
  const stamps = new Map<RecordKeyString, Stamp>();
  const unreadable: RecordKeyString[] = [];
  let unidentified = 0;
  if (!Array.isArray(list)) return { keys, stamps, unreadable, unidentified };
  for (const d of list as Partial<WireDeletion>[]) {
    const named = !!d && typeof d.id === "string" && typeof d.kind === "string";
    const s = d?.stamp as Stamp | null | undefined;
    const valid = !!s && typeof s.millis === "number" && typeof s.counter === "number" && typeof s.node === "string";
    if (!named || !KINDS.has(d.kind as string) || (s !== undefined && s !== null && !valid)) {
      log?.("warning", "Sync: skipped an unreadable deletion");
      if (named) unreadable.push(`${d.kind}:${d.id}` as RecordKeyString);
      else unidentified += 1;
      continue;
    }
    const key = keyOf(d.kind as RecordKind, d.id!);
    keys.push(key);
    if (valid) stamps.set(key, s);
  }
  return { keys, stamps, unreadable, unidentified };
}

/** Antwort von /sync/v2/info, soweit der Client sie nutzt. */
export interface ServerInfo {
  scope?: { workspaceID: string; memberID: string; role: string };
  /** Protokoll, das der Server mit diesem Client spricht (fehlt bei sehr alten Servern = 2). */
  protocol?: number;
  /** Höchste Änderungsnummer des Servers. */
  seq?: number;
  oldestSeq?: number;
  /** Kennung des laufenden Serverstarts (fehlt bei älteren Servern). */
  boot?: string;
  /** Der mitgeschickte Punkt (`boot`, `at`) gehört nicht zum Verlauf dieses Servers: aus einer Sicherung zurückgespielt oder neu aufgesetzt. */
  restored?: boolean;
  /** ADR 0017 A2: Zusatzfähigkeiten des Servers (fehlt bei älteren Servern). */
  sync?: { maxPage?: number; pageBytes?: boolean; gzip?: boolean; /** kennt die Datenbank „Runs“: ihre Zeilen lösen dort keine Routinen aus */ runs?: boolean; /** kennt `seen` im Push und nennt `blind` */ seen?: boolean; /** kennt `first`: Gliederung und einzelne Seiten vor dem Rest */ first?: boolean; /** Dieser Zugang sieht den ganzen Workspace: Was in einem vollen Pull fehlt, gibt es am Server nicht */ whole?: boolean };
}

/** Zielgröße einer Pull-Seite (ADR 0017 A2): groß genug für wenige Anfragen, klein genug für eine Transaktion. */
export const PULL_PAGE_BYTES = 2 * 1024 * 1024;
/** Größte Seite in Records, die der Client von sich aus verlangt. */
export const PULL_PAGE_MAX = 5000;
/**
 * Push in größeren Paketen: höchstens so viele Einträge und (als JSON, unkomprimiert) etwa so viele Zeichen. Der Server
 * nimmt entpackt bis 32 MiB; die Grenze hier hält seine Transaktion kurz und passt gepackt durch übliche Proxys.
 */
export const PUSH_PAGE_MAX = 2000;
export const PUSH_PAGE_CHARS = 1024 * 1024;
const GZIP_MIN_CHARS = 1024;
/** Fehlt so viel, holt das Gerät zuerst die Gliederung und die offene Seite (`first`); sonst ist der Pull schnell genug. */
export const FIRST_MISSING = 2 * PULL_PAGE_MAX;
/** So lange wartet der Pull höchstens auf Gliederung und offene Seite; danach laufen sie neben ihm weiter. */
const FIRST_WAIT_MS = 10_000;
/** Der Server antwortet auf `wait` nach der vereinbarten Zeit; so viel länger wartet das Gerät höchstens. */
const WAIT_SLACK_MS = 20_000;

export interface SyncCapabilities { pullLimit: number; pullBytes: number | undefined; pushLimit: number; gzip: boolean; seen: boolean; first?: true }

/**
 * Was der Client in dieser Runde nutzt. Ohne Angaben des Servers genau das Bisherige: Seiten zu `pageSize`, kein
 * `bytes`, kein gzip – ein älterer Server bekommt unveränderte Anfragen.
 */
export function syncCapabilities(info: ServerInfo | undefined, pageSize: number, pageBytes: number): SyncCapabilities {
  const s = info?.sync;
  if (!s || typeof s !== "object") return { pullLimit: pageSize, pullBytes: undefined, pushLimit: pageSize, gzip: false, seen: false };
  const byBytes = s.pageBytes === true;
  // Größere Seiten nur zusammen mit der Byte-Grenze: 5 000 große Records wären sonst eine riesige Transaktion.
  const max = typeof s.maxPage === "number" && s.maxPage > 0 ? Math.floor(s.maxPage) : pageSize;
  return {
    pullLimit: byBytes ? Math.max(pageSize, Math.min(PULL_PAGE_MAX, max)) : pageSize,
    pullBytes: byBytes ? pageBytes : undefined,
    // Nur gepackt: unkomprimiert bleiben die Pakete so klein wie bei jedem älteren Server.
    pushLimit: byBytes && s.gzip === true ? Math.max(pageSize, Math.min(PUSH_PAGE_MAX, max)) : pageSize,
    gzip: s.gzip === true,
    seen: s.seen === true,
    ...(s.first === true ? { first: true } : {}),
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

/** Ein Anfragekörper, der schon als JSON vorliegt. */
class JSONText {
  constructor(readonly text: string) {}
}

export class SyncClient {
  /** Ein großes Paket war dem Server oder einem Proxy davor zu groß (413) – in dieser Sitzung wieder Pakete zu `pageSize`. */
  private largePushRefused = false;
  /** ADR 0017 A2: ein komprimierter Push wurde abgelehnt – in dieser Sitzung unkomprimiert senden. */
  private gzipRefused = false;
  private scope: ServerInfo["scope"];
  readonly baseURL: string;
  pageSize: number;
  lastError: string | undefined;
  /** Zeit der letzten erfolgreichen Runde (ms seit 1970). */
  lastSync: number | undefined;
  /** BSD-286: Abweichung der Geräte-Uhr zur Server-Uhr (ms, Server minus Gerät), nur wenn über der Grenze. */
  clockSkew: number | undefined;
  private readonly deviceClock: () => number;
  private readonly fetcher: typeof fetch;
  private readonly limits: RequestLimits;
  private syncing: Promise<void> | undefined;
  /** Die Sitzung (`epoch`), zu der `syncing` gehört. */
  private syncingEpoch = 0;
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
  /** Solange ein großer Pull läuft: holt eine Seite vorweg. */
  private early: ((page: string) => Promise<void>) | undefined;
  /** Der geschuldete Voll-Pull (`FULL_PULL_OWED_KEY`) wurde in dieser Sitzung schon versucht. */
  private owedTried = false;
  /**
   * Vom Server als ungültig abgelehnt: bei welcher Änderung, bei welchem Serverstart, wann und wie oft. Bis sich davon
   * etwas ändert oder die Wartezeit um ist, geht der Eintrag nicht noch einmal hinaus (ein älterer Server lehnt ihn
   * sonst in jeder Runde wieder ab, mit einer Anfrage je Eintrag).
   */
  private refused = new Map<RecordKeyString, { seq: number | undefined; boot: string | undefined; at: number; tries: number }>();
  /** Der ganze Workspace wurde in dieser Sitzung schon auf ineinander geschobene Seiten geprüft. */
  private cyclesChecked = false;
  /** Wann diese Sitzung die gemerkten Pull-Bereiche (`PULL_SKIPPED_KEY`) zuletzt noch einmal gelesen hat. */
  private skippedTriedAt: number | undefined;
  /** Ein Serverwechsel wartet auf die Zustimmung des Nutzers; bis dahin sendet und holt diese Sitzung nichts. */
  serverChange: ServerChange | undefined;
  private readonly arrivals: ArrivingPages;

  constructor(
    readonly store: WorkspaceStore,
    readonly persistence: SqlitePersistence,
    private readonly opts: SyncClientOptions,
  ) {
    this.baseURL = opts.baseURL.replace(/\/+$/, "");
    this.pageSize = opts.pageSize ?? 500;
    this.fetcher = opts.fetch ?? ((...a) => fetch(...a));
    this.limits = new RequestLimits(opts.requestLimitMs);
    this.deviceClock = store.clock.wallClock;
    this.gone = new GoneOnServer(store, persistence);
    this.arrivals = new ArrivingPages(store, persistence);
  }

  /** Hier geändert, am Server vor über 90 Tagen gelöscht: wartet auf die Entscheidung des Nutzers. */
  private readonly gone: GoneOnServer;

  goneItems(): GoneItem[] {
    return this.gone.items();
  }

  /** `keep`: geht mit der nächsten Runde wieder an alle Geräte; sonst wird es auch hier gelöscht. */
  decideGone(keys: readonly RecordKeyString[], keep: boolean): void {
    this.gone.decide(keys, keep);
    this.opts.onGoneItems?.();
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
  private async request<T>(method: "GET" | "POST", path: string, body?: unknown, signal?: AbortSignal, gzip = false, epoch = this.epoch, waitMs?: number): Promise<T> {
    const alive = () => {
      if (epoch !== this.epoch) throw new SyncStoppedError();
    };
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.opts.token}`,
      ...(this.scope && !path.startsWith("sync/v2/info") ? { "X-Based-Workspace": this.scope.workspaceID, "X-Based-Member": this.scope.memberID } : {}),
      // BSD-30: Protokoll 3, wenn dieser Store Properties als eigene Records führt – der Server weist das andere ab
      "X-Based-Protocol": this.store.propertyRecords ? "3" : "2",
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    };
    const init: RequestInit = { method, headers };
    if (body !== undefined) {
      const text = body instanceof JSONText ? body.text : JSON.stringify(body);
      // ADR 0017 A2: Push komprimiert, wenn der Server es angekündigt hat und die Plattform es kann.
      const packed = gzip && text.length >= GZIP_MIN_CHARS ? await gzipText(text) : undefined;
      if (packed) {
        headers["Content-Encoding"] = "gzip";
        init.body = packed;
      } else init.body = text;
    }
    alive();
    const name = path.split("?")[0] ?? path;
    const answer = async (signal: AbortSignal): Promise<T> => {
      const sentAt = this.deviceClock();
      const res = await this.fetcher(`${this.baseURL}/${path}`, { ...init, signal });
      alive();
      signal.throwIfAborted(); // zu spät: Die Runde ist schon als gescheitert weitergezogen
      this.noteServerDate(res.headers.get("date"), sentAt, this.deviceClock());
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        alive();
        throw new SyncHTTPError(res.status, name, text);
      }
      try {
        return (await res.json()) as T;
      } catch (e) {
        // Eine Anmeldeseite des WLANs etwa. Nur kaputtes JSON, nicht eine abgerissene Antwort.
        if (e instanceof SyntaxError) throw new Error(NOT_FROM_SERVER);
        throw e;
      }
    };
    try {
      const parsed = await (waitMs === undefined ? this.limits.run(name, signal, answer) : withDeadline(waitMs + (this.opts.requestLimitMs ?? WAIT_SLACK_MS), signal, answer));
      alive();
      return parsed;
    } catch (e) {
      alive(); // abgebrochen, weil die Sitzung endete: kein Netzfehler
      throw e;
    }
  }

  /**
   * Der Nutzer öffnet eine Seite. Fehlt diesem Gerät noch viel (neues Gerät, lange weg), kommt sie vor dem Rest; sonst
   * geschieht nichts. Scheitert es, bringt sie der laufende Pull.
   */
  want(page: string): void {
    void this.early?.(page);
  }

  /**
   * Gliederung und Seiten vor dem Rest. Es sind dieselben Records, die der Pull später noch einmal bringt (gleicher
   * Stempel, dann ändern sie nichts); der Cursor bleibt stehen. Bricht es ab, fehlt also nichts. `deleted`: was der Pull
   * dieser Runde schon als gelöscht gemeldet hat. Das Gerät merkt sich keine Löschung von etwas, das es nie hatte; eine
   * ältere, verspätete Antwort brächte es sonst zurück.
   *
   * Was hier geändert wurde, bleibt dem Pull. Zusammenführen vergibt einen neuen Stempel, und die Antwort kann älter
   * sein als eine Löschung, die der Pull erst noch bringt: Der neue Stempel gewänne gegen sie, und die Seite käme überall
   * zurück.
   */
  private earlyPages(cursorSaved: Promise<void>, deleted: ReadonlySet<RecordKeyString>, signal: AbortSignal, epoch: number): (page?: string) => Promise<void> {
    const asked = new Set<string | undefined>();
    const early = async (page?: string) => {
      if (asked.has(page)) return;
      asked.add(page);
      try {
        const reply = await this.request<{ records?: unknown; boot?: unknown; seq?: unknown } | null>("GET", `sync/v2/first?${page === undefined ? "" : `page=${encodeURIComponent(page)}&`}boot=1`, undefined, signal, false, epoch);
        await cursorSaved;
        if (epoch !== this.epoch || this.early !== early || this.store.isReadOnly || !Array.isArray(reply?.records)) return;
        this.checkBoot(reply.boot);
        // Was hier noch wartet und nicht lesbar ist, entscheidet der Pull (`heldBack`).
        const guarded = new Set(this.deferredKeys());
        const edited = (r: WireRecord) => {
          const id = baseID(r.kind, r.data.id);
          return id !== undefined && this.persistence.basesForReply(id).length > 0;
        };
        const records = decodeRecords(reply.records).filter((r) => !guarded.has(recordKey(r)) && !deleted.has(recordKey(r)) && !edited(r));
        // So weit im Verlauf des Servers war dieses Gerät schon, auch wenn der Cursor weit davor steht: Läuft der Server
        // später mit einer Sicherung von vorher, fällt es auf.
        this.persistence.setMetas(this.seenHistory(reply.boot, reply.seq));
        this.arrivals.applying(records, () => this.store.applyRemote(records, []), page);
        if (page !== undefined && records.some((r) => r.kind === "block" && r.data.id === page)) {
          this.complete.add(page);
          this.opts.onArriving?.();
        }
      } catch (e) {
        if (e instanceof SyncStoppedError) return;
        asked.delete(page);
        this.opts.log?.("info", "Sync: couldn't fetch a page ahead of the rest");
      }
    };
    return early;
  }

  /** Läuft gerade eine Runde, die Seiten vor ihrem Inhalt bringt? Dann ihr Ende. */
  get catchingUp(): Promise<void> | undefined {
    return this.early ? this.syncing : undefined;
  }

  /** Vor dem endgültigen Löschen: Ist der Inhalt dieser Seiten noch unterwegs, geht er beim Eintreffen mit. */
  purging(ids: readonly string[]): void {
    const c = this.catchUp();
    if (!c || this.store.isReadOnly) return;
    const keys = new Set(c.purged);
    for (const top of ids) {
      for (const id of [top, ...subtree(this.store, top)]) {
        keys.add(keyOf("block", id));
        const db = this.store.blocks.get(id)?.props?.databaseID;
        if (db && this.store.databases.get(db)?.blockID === id) keys.add(keyOf("database", db));
      }
    }
    this.persistence.setMeta(CATCH_UP_KEY, JSON.stringify({ since: c.since, purged: [...keys] }));
  }

  private catchUp(): { since: Stamp; purged: RecordKeyString[] } | undefined {
    const text = this.persistence.meta(CATCH_UP_KEY);
    if (!text) return undefined;
    try {
      const c = JSON.parse(text) as { since: Stamp; purged: RecordKeyString[] };
      return typeof c?.since?.millis === "number" && Array.isArray(c.purged) ? c : undefined;
    } catch {
      return undefined;
    }
  }

  /** Verwaiste Blöcke, deren Seite hier gelöscht wurde, bevor sie kamen. Was seitdem jemand schrieb, wird gerettet. */
  private dropPurged(orphans: readonly string[]): number {
    const c = this.catchUp();
    if (!c || c.purged.length === 0 || this.store.isReadOnly) return 0;
    const purged = new Set(c.purged);
    const old = (id: string) => compareStamps(this.store.blocks.get(id)?.stamp ?? ZERO_STAMP, c.since) <= 0;
    const drop = orphans.filter((id) => {
      const r = this.store.record(keyOf("block", id)), parent = r && parentKey(r);
      return !!parent && purged.has(parent) && old(id) && subtree(this.store, id).every(old);
    });
    if (drop.length > 0) this.store.atomic("Delete forever", () => { deleteForever(this.store, drop); return true; }, { undoable: false });
    return drop.length;
  }

  // MARK: Runden

  /**
   * Steht der Text vieler Seiten noch aus? Eine Zahl, die sich ändert, sobald eine Seite ganz da ist; `undefined`, wenn
   * nichts aussteht.
   */
  get arriving(): number | undefined {
    return this.arrivals.active ? this.complete.size : undefined;
  }

  /** Ab jetzt kommen Seiten an, deren Text noch aussteht. Gilt bis zum Ende des Abgleichs, auch über einen Neustart. */
  private textOutstanding(): void {
    if (this.arrivals.begin()) this.opts.onArriving?.();
  }

  /** Die Seite kam in diesem Abgleich neu an, und von ihrem Text ist hier noch nichts. Eine leere Seite ist etwas anderes. */
  textArriving(page: string): boolean {
    return this.store.blocks.has(page) && !this.complete.has(page) && this.arrivals.waits(page) && this.store.children("b:" + page).length === 0;
  }

  /** Seiten, die der Server in dieser Sitzung ganz geschickt hat. */
  private readonly complete = new Set<string>();

  /** Eine Sync-Runde; läuft schon eine, geht diese danach noch einmal herum (BSD-72). */
  async syncNow(): Promise<void> {
    const epoch = this.epoch;
    if (this.syncing) {
      // Die laufende Runde gehört einer beendeten Sitzung: sie geht nicht noch einmal herum, die neue beginnt danach.
      if (this.syncingEpoch !== epoch) return this.syncing.then(() => (epoch === this.epoch ? this.syncNow() : undefined));
      this.rerun = true;
      return this.syncing;
    }
    this.syncingEpoch = epoch;
    this.syncing = (async () => {
      try {
        let rounds = 0;
        do {
          this.rerun = false;
          rounds += 1;
          await this.syncOnceReporting();
        } while (this.rerun && epoch === this.epoch && rounds < 4 && !this.store.isReadOnly);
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
    // Eine Leitung, die annimmt und nicht antwortet, hält die Runde lange offen. So lange ist „Synced“ nicht wahr.
    const waiting = setTimeout(() => { if (epoch === this.epoch) this.opts.onStatus?.(SYNC_WAITING); }, this.opts.waitingAfterMs ?? WAITING_AFTER_MS);
    try {
      const r = await this.syncOnce();
      if (epoch !== this.epoch) return;
      // Nach einem Ausfall gleich wieder warten: Die Pause in `listen` ist sonst bis zu einer Minute lang.
      if (this.lastError !== undefined) this.waitAbort?.abort();
      this.lastError = undefined;
      this.lastSync = Date.now();
      this.opts.onStatus?.(`Synced · live (protocol v${this.store.propertyRecords ? 3 : 2})${r.received > 0 ? ` · ${r.received} changes` : ""}${r.waiting > 0 ? ` · ${syncedButWaiting(r.waiting)}` : ""}${r.incomplete ? ` · ${SYNCED_BUT_INCOMPLETE}` : ""}`);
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
      } else if (e instanceof SyncServerChangeError) {
        this.lastError = SERVER_CHANGE_PAUSED;
        this.opts.onStatus?.(SERVER_CHANGE_PAUSED);
      } else if (e instanceof SyncHTTPError && e.status === 507) {
        // Die Änderungen bleiben hier und gehen später raus.
        this.opts.onStatus?.("Sync error: The server can't save changes. Check its free disk space.");
      } else this.opts.onStatus?.(e instanceof StoreReadOnlyError ? "Sync paused: Based can't save changes on this device" : `Sync error: ${this.lastError}`);
    } finally {
      clearTimeout(waiting);
    }
  }

  /**
   * Push, dann Pull. Wirft bei Netz-, Server- oder Speicherfehlern (Cursor bleiben dann stehen) und mit
   * `SyncStoppedError`, wenn die Sitzung währenddessen beendet wurde (dann ist nichts mehr geändert worden).
   */
  async syncOnce(): Promise<SyncRoundResult> {
    try {
      return await this.round();
    } finally {
      this.early = undefined;
    }
  }

  /** `pullFirst`: Fehlt sehr viel und wartet hier eine Änderung, erst holen, dann (in einer zweiten Runde) schicken. */
  private async round(pullFirst = true): Promise<SyncRoundResult> {
    const result: SyncRoundResult = { pushed: 0, received: 0, fullPull: false, waiting: 0, incomplete: false };
    const log = this.opts.log;
    // Alles, was nach einem `await` Store, Cursor oder Status anfasst, gehört zu dieser Sitzung – oder unterbleibt.
    const epoch = this.epoch;
    const alive = () => {
      if (epoch !== this.epoch) throw new SyncStoppedError();
    };
    // Eine andere Adresse als die, zu der dieser Stand gehört: ohne Zustimmung keine einzige Anfrage an sie.
    const moved = addressChange(this.persistence, this.baseURL);
    if (moved) {
      if (this.persistence.meta(SERVER_CONSENT_KEY) !== this.baseURL) throw this.pause(moved);
      // Zugestimmt: Die Zustimmung ist damit verbraucht, die Cursor des alten Servers gelten hier nicht.
      this.opts.log?.("warning", `Sync: the sync server changed from ${moved.from ?? "?"}; confirmed, merging this device's data with it`);
      this.startOver();
    }
    const signal = (this.roundAbort = new AbortController()).signal;

    // ADR 0017 A2: einmal je Runde fragen, was der Server kann (größere Seiten, Grenze nach Bytes, gzip). Scheitert
    // die Anfrage oder nennt der Server nichts, bleibt alles wie bisher (Seiten zu `pageSize`, unkomprimiert).
    const asked = this.store.clock.wallClock();
    const info = await this.serverInfo(epoch, signal);
    alive();
    // BSD-583: Ein Server mit neuerem Protokoll (z. B. v4 nach der Beta) – vor dem ersten Push anhalten, statt
    // Records zu schicken, die er anders liest. Ein späterer Server, der diesen Client noch bedient, nennt in `info`
    // das Protokoll aus dessen Header (docs/sync-protocol.md).
    if (typeof info?.protocol === "number" && Number.isInteger(info.protocol) && info.protocol > MAX_SYNC_PROTOCOL) {
      throw new SyncProtocolError(info.protocol);
    }
    const caps = syncCapabilities(info, this.pageSize, this.opts.pageBytes ?? PULL_PAGE_BYTES);
    const last = this.history()?.boot;
    if (last !== undefined && typeof info?.boot === "string" && info.boot !== last && this.restart?.boot !== info.boot) this.restart = { boot: info.boot, at: Date.now() };
    // Vor dem ersten Push prüfen, auch wenn am selben Ort ein anderer Server mit höherem Zähler antwortet.
    const scope = info?.scope;
    if (scope !== undefined && (!scope || ![scope.workspaceID, scope.memberID].every((id) => typeof id === "string" && /^[a-zA-Z0-9._:-]{1,256}$/.test(id)))) {
      throw new Error("Invalid workspace identity");
    }
    const identity = scope && JSON.stringify([scope.workspaceID, scope.memberID]);
    const previous = this.persistence.meta(SERVER_KEY) === this.baseURL ? this.persistence.meta(SCOPE_KEY) : undefined;
    if (previous !== undefined && previous !== identity) {
      throw new Error("Workspace or account changed. Reconnect the original account or open a separate local workspace.");
    }
    this.bindCursors(info);
    if (identity !== undefined && this.persistence.meta(SCOPE_KEY) !== identity) this.persistence.setMeta(SCOPE_KEY, identity);
    this.scope = scope;
    // Nur eine Antwort zählt: ohne Verbindung gilt, was dieser Server zuletzt gesagt hat.
    if (info) this.persistence.setMeta(SERVER_RUNS_KEY, info.sync?.runs === true ? this.baseURL : undefined);
    if (info) this.persistence.setMeta(SERVER_SEEN_KEY, caps.seen ? this.baseURL : undefined);
    this.namesSeen = this.persistence.meta(SERVER_SEEN_KEY) === this.baseURL;

    // Erst jetzt steht fest, dass dieser Server den lokalen Stand bekommen darf – auch die Dateien.
    const files = this.persistence.meta(FILES_OWED_KEY) === "1";
    try {
      await this.opts.beforePush?.(files || this.persistence.metaInt(PUSH_ALL_KEY) > 0);
      alive();
      // Erst wenn es geklappt hat (z. B. Platte voll beim Vormerken der Dateien): sonst fehlten sie dem neuen Server.
      if (files) this.persistence.setMeta(FILES_OWED_KEY, undefined);
    } catch (e) {
      if (e instanceof SyncStoppedError) throw e;
      log?.("warning", "Sync: step before push failed");
    }
    alive();
    // Erst jetzt haben die Fenster gesagt, was sie zuletzt geschickt hatten. Meldet sich eines später, gilt es noch eine Weile
    if (this.restart && Date.now() - this.restart.at < RESTART_MS) this.persistence.liveUnsaved(this.restart.at);

    /**
     * Wie `push`, aber ein einzelner Eintrag, den der Server als ungültig ablehnt, hält den Rest nicht auf. Der Server
     * weist dann das ganze Paket ab (400 „bad push: record 6 is invalid“); vorher scheiterte daran jede weitere Runde,
     * und das Gerät glich nie wieder etwas ab. Gibt die Schlüssel zurück, die nicht hinausgingen.
     */
    let budget = PUSH_REFUSALS_PER_ROUND;
    /**
     * Was der Server (noch) nicht hat. Ein Kind davon wartet mit: Käme es allein an, hielten andere Geräte es für
     * verwaist und legten es für alle in den Papierkorb.
     */
    const held = new Set<RecordKeyString>();
    /** Mit einem Kind vorgezogen (Eintrag liegt noch hinter dem Cursor) → `seq` des gesendeten Stands. */
    const early = new Map<RecordKeyString, number>();
    const pushValid = async (all: WireRecord[], deletions: WireDeletion[], split = true): Promise<RecordKeyString[]> => {
      const kept: RecordKeyString[] = [];
      const keep = (key: RecordKeyString) => {
        held.add(key);
        kept.push(key);
      };
      let waits = 0;
      /** Ohne die Kinder zurückgehaltener Einträge (Eltern stehen vorn, also auch ohne deren Kinder). */
      const free = (list: WireRecord[]) => list.filter((r) => {
        const parent = parentKey(r);
        if (parent === undefined || !held.has(parent)) return true;
        keep(keyOf(r.kind, r.data.id));
        waits++;
        return false;
      });
      let records = free(parentsFirst(all));
      // Aus großen Paketen merkt sich der Server nicht, worauf ein Stand beruht (`had`)
      let refused = 0, size = records.some((r) => r.kind === "block" && this.persistence.editedBlocks().has(r.data.id) && this.persistence.bases(r.data.id).some((b) => b.before)) ? RESTORED_PUSH : Infinity;
      /** Der Server nimmt gerade nur kleinere Pakete an (413): Nach jedem angenommenen darf das nächste wieder größer sein. */
      let tight = false;
      /** Schon der letzte Record und die Löschungen sind zusammen zu groß: die Löschungen in ein eigenes Paket danach. */
      let apart = false;
      while (records.length > 0 || deletions.length > 0) {
        // Löschungen erst mit dem letzten Paket: was aus einem gelöschten Block herausgezogen wurde, ist dann schon da.
        const part = records.slice(0, size), rest = records.slice(part.length), gone = rest.length > 0 || (apart && part.length > 0) ? [] : deletions;
        try {
          const unread = await push(part, gone);
          for (const r of part) held.delete(keyOf(r.kind, r.data.id));
          // Der Server hat eine andere Fassung, die diese Version nicht lesen kann. Er hat den Eintrag, Kinder dürfen also
          // hinaus; der eigene Stand gilt aber nicht als angekommen und wird wieder angeboten, bis die Antwort lesbar ist.
          for (const key of unread) {
            kept.push(key);
            this.noteRefused(key);
          }
          if (rest.length === 0 && gone.length === deletions.length) break;
          records = rest;
          if (tight) size = part.length * 2;
        } catch (e) {
          if (split && e instanceof SyncHTTPError && e.status === 413 && part.length + gone.length > 0) {
            // Zusammen zu groß: teilen. Einer, der schon allein zu groß ist, bleibt zurück und hält den Rest nicht auf.
            tight = true;
            if (part.length > 1) size = Math.ceil(part.length / 2);
            else if (part.length === 1 && gone.length > 0) apart = true;
            else {
              for (const key of part.length === 1 ? [recordKey(part[0]!)] : gone.map((d) => keyOf(d.kind, d.id))) {
                keep(key);
                this.noteRefused(key);
              }
              log?.("warning", "Sync: a change is too large for the server (HTTP 413); it stays on this device");
              if (part.length === 0) break;
              records = free(rest);
            }
            continue;
          }
          const named = e instanceof SyncHTTPError && e.status === 400 ? BAD_PUSH.exec(e.message) : null;
          const list = named?.[1] === "record" ? part : gone, index = Number(named?.[2]);
          if (!named || index >= list.length) throw e;
          if (named[1] === "deletion") {
            const d = deletions[index]!, key = keyOf(d.kind, d.id);
            keep(key);
            this.noteRefused(key);
            refused += 1;
            deletions = deletions.filter((_, i) => i !== index);
            if (--budget <= 0) {
              for (const left of deletions) keep(keyOf(left.kind, left.id));
              deletions = [];
            }
            // Die Records dieses Pakets sind gültig: der Server prüft sie zuerst.
            continue;
          }
          // Gleich alle, die auch diese Version nicht gelten lässt: sonst eine Anfrage je Eintrag.
          const bad = new Set(records.filter((r, i) => i === index || !safeParseRecord(r).ok));
          for (const r of bad) {
            const key = keyOf(r.kind, r.data.id);
            keep(key);
            this.noteRefused(key);
          }
          refused += bad.size;
          records = free(records.filter((r) => !bad.has(r)));
          size = PUSH_SEARCH_SIZE;
          if (--budget <= 0) {
            for (const r of records) keep(keyOf(r.kind, r.data.id));
            records = [];
          }
        }
      }
      if (refused > 0) log?.("warning", `Sync: the server refused ${refused} change${refused === 1 ? "" : "s"} as invalid; everything else was synced${waits > 0 ? `, except ${waits} inside ${waits === 1 ? "it" : "them"}` : ""}`);
      return kept;
    };
    /** Der Eintrag wurde genau so schon abgelehnt, und es ist noch zu früh für einen weiteren Versuch. */
    const stillRefused = (key: RecordKeyString, seq: number) => {
      const r = this.refused.get(key);
      if (!r) return false;
      if (r.seq !== seq) {
        this.refused.delete(key);
        return false;
      }
      return r.boot === this.boot && Date.now() - r.at < Math.min(PUSH_REFUSED_RETRY_MS * 2 ** (r.tries - 1), PUSH_REFUSED_RETRY_MAX_MS);
    };

    /** JSON der Records des laufenden Pakets, das schon für dessen Größe gebraucht wurde. */
    const texts = new Map<WireRecord, string>();
    const textOf = (r: WireRecord): string => {
      let text = texts.get(r);
      if (text === undefined) texts.set(r, (text = JSON.stringify(r)));
      return text;
    };
    /** Letzter Punkt im Verlauf des Servers aus einem Push; wird mit dem Push-Cursor zusammen gespeichert. */
    let confirmed: { boot: unknown; seq: unknown } | undefined;
    /**
     * Ein Push samt Antwort. `sent`: Stempel der gesendeten Records (Löschungen: `undefined`). Gibt die Schlüssel zurück,
     * zu denen der Server eine eigene Fassung schickte, die diese Version nicht lesen kann.
     */
    const push = async (records: WireRecord[], deletions: WireDeletion[]): Promise<RecordKeyString[]> => {
      type PushReply = { newer?: unknown; deleted?: unknown; seq?: number; boot?: unknown; rejected?: unknown; restamped?: unknown; unseen?: unknown; blind?: unknown; had?: unknown };
      const sent = new Map<RecordKeyString, Stamp | undefined>();
      for (const r of records) sent.set(keyOf(r.kind, r.data.id), r.data.stamp as Stamp | undefined);
      const gone = new Map<RecordKeyString, number | undefined>();
      for (const d of deletions) {
        const key = keyOf(d.kind, d.id);
        sent.set(key, undefined);
        gone.set(key, this.persistence.change(key)?.seq);
      }
      let reply: PushReply;
      const seen = this.seenStates(records);
      // Vorher: Geht die Antwort verloren, war der Stand trotzdem beim Server
      this.noteSent(records, this.store.clock.wallClock());
      this.persistence.requestStarts();
      const body = new JSONText(`{"records":[${records.map(textOf).join(",")}],"deletions":${JSON.stringify(deletions)}${seen ? `,"seen":${JSON.stringify(seen)}` : ""}}`);
      try {
        reply = await this.request<PushReply>("POST", "sync/v2/push" + (this.boot ? "?boot=1" : ""), body, signal, caps.gzip && !this.gzipRefused, epoch);
      } catch (e) {
        // Etwas zwischen Gerät und Server (Proxy) nimmt den komprimierten Körper nicht an: einmal unkomprimiert
        // wiederholen und für diese Sitzung dabei bleiben – sonst scheitert jede Runde gleich.
        if (!(caps.gzip && !this.gzipRefused && e instanceof SyncHTTPError && (e.status === 415 || (e.status === 400 && !BAD_PUSH.test(e.message))))) throw e;
        this.gzipRefused = true;
        log?.("warning", `Sync: compressed push was refused (HTTP ${e.status}); sending uncompressed`);
        reply = await this.request<PushReply>("POST", "sync/v2/push" + (this.boot ? "?boot=1" : ""), body, signal, false, epoch);
      }
      const back = decodeRecordList(reply.newer, log);
      let newer = back.records;
      const deleted = decodeDeletions(reply.deleted, log);
      // Erst prüfen, dann als angekommen verbuchen: Eine Antwort ohne `newer` stammt nicht von einem Sync-Server.
      for (const field of ["newer", "deleted", "rejected", "restamped"] as const) {
        if (field === "newer" || (reply[field] !== undefined && reply[field] !== null)) listOf(reply[field], `sync/v2/push: ${field}`);
      }
      this.checkBoot(reply.boot);
      // Der Punkt im Verlauf steht spätestens mit dem Cursor auf der Platte, der ihn voraussetzt (bricht es vorher ab,
      // geht das Paket noch einmal hinaus). Kam etwas vom Server zurück, das gleich gespeichert wird: sofort.
      confirmed = { boot: reply.boot, seq: reply.seq };
      if (newer.length > 0 || deleted.keys.length > 0) this.persistence.setMetas(this.seenHistory(confirmed.boot, confirmed.seq));
      // BSD-285: vom Server abgelehnt (geteilte Seite ohne Bearbeiten-Recht): seine Kopie gilt trotz eigenem Stempel.
      const refusedKeys = decodeDeletions(reply.rejected).keys;
      const rejected = new Set(refusedKeys);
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
        // Was nicht in diesem Paket war, hat der Server nicht beurteilt; und eine inzwischen neue Löschung hat er nicht gesehen.
        if (!sent.has(k) || (gone.has(k) && this.persistence.change(k)?.seq !== gone.get(k))) {
          rejected.delete(k);
          continue;
        }
        const corrected = gone.has(k) ? deleted.stamps.get(k) : undefined;
        if (corrected) this.persistence.correctTombstone(k, gone.get(k)!, corrected);
        const now = this.store.record(k)?.data.stamp as Stamp | undefined;
        const then = sent.get(k);
        if ((now === undefined) !== (then === undefined) || (now && then && compareStamps(now, then) !== 0)) rejected.delete(k);
      }
      // Was der Server nicht angenommen hat, kann auch niemand gesehen haben. Außer es war schon da, und nur die Antwort
      // ging verloren: Ein Server mit `had` sagt es, sonst zeigt es der Inhalt.
      const answered = new Set([...newer.map(recordKey), ...deleted.keys]);
      if (!this.namesSeen) this.forgetSent(answered, sent);
      const unread = new Set(back.unreadable.filter((k) => sent.has(k)));
      // Fehlt sogar der Schlüssel, kann nur eine Ablehnung ohne lesbare Gegenkopie gemeint sein.
      if (back.unidentified > 0) for (const k of refusedKeys) if (sent.has(k) && !answered.has(k)) unread.add(k);
      this.confirmSent(records, new Set([...answered, ...unread]));
      const held = new Map(newer.map((r) => [recordKey(r), r.data.stamp as Stamp | undefined]));
      newer = this.mergeIncoming(newer, reply, rejected);
      this.sendUnseenAgain(reply.unseen, sent, held);
      const refused = new Set([...rejected].filter((k) => !restamped.includes(k)));
      if (refused.size > 0) this.opts.onRefused?.(refused, new Set(newer.map(recordKey)));
      // Neuere Server-Kopien gewinnen; was der Server gelöscht hält (neuerer Tombstone), wird auch hier gelöscht.
      if (newer.length > 0 || deleted.keys.length > 0) this.store.applyRemote(newer, deleted.keys, deleted.stamps, rejected);
      result.pushed += records.length + deletions.length - unread.size;
      return [...unread];
    };

    const fetchPage = (from: number, limit = caps.pullLimit) => this.request<PullReply>(
      "GET",
      `sync/v2/pull?after=${from}&limit=${limit}${caps.pullBytes ? `&bytes=${caps.pullBytes}` : ""}${this.boot ? "&boot=1" : ""}`,
      undefined,
      signal,
      false,
      epoch,
    );

    // Der Blick vor dem Push liest alles, was fehlt, und merkt sich keinen Cursor: Auf einer Leitung, die immer wieder
    // bricht, käme ein neues Gerät nie weiter. Der Pull führt genauso zusammen und merkt sich jede Seite.
    const start = this.pullStart(info);
    /** Sehr viel fehlt, und es geht dort weiter, wo der Cursor steht. */
    const farBehind = !start.fullPull && typeof info?.seq === "number" && info.seq - start.after > (this.opts.firstMissing ?? FIRST_MISSING);
    // Nach einem Serverwechsel (`PUSH_ALL_KEY`) geht wie immer erst der eigene Stand hinaus.
    pullFirst &&= farBehind && this.persistence.metaInt(PUSH_ALL_KEY) === 0 && this.persistence.waitingEdits(this.persistence.metaInt(PUSHED_KEY)).length > 0;

    this.tidyDeleted();
    if (!pullFirst) await this.mergeBeforePush(info, asked, `limit=${caps.pullLimit}${caps.pullBytes ? `&bytes=${caps.pullBytes}` : ""}`, signal, epoch);
    // Erst danach: Kam zu einem zurückgeholten Record etwas an, gehört das verdrängte zuerst dazu (`withLost`)
    if (!pullFirst) this.mergeRestored();

    // Push: jede lokale Änderung nach `pushed`.
    let pushed = this.persistence.metaInt(PUSHED_KEY);
    const pushAll = this.persistence.metaInt(PUSH_ALL_KEY);
    await this.lookForGone(info, pushAll > 0, fetchPage, alive);
    /** Geht der Eintrag hinaus? Eine fremde Löschung ohne Stempel bekäme beim Server einen neuen und schlüge dort jede jüngere Bearbeitung. */
    const goesOut = (e: ChangeEntry) => (e.deleted || !this.gone.holds(e.key)) && (e.local || (e.seq <= pushAll && !e.derived && (!e.deleted || !!e.deletedStamp)));
    /** Eltern, die erst hinter `cursor` an die Reihe kämen, gehen mit ihren Kindern hinaus (siehe `held`). */
    const checkedParents = new Set<RecordKeyString>();
    const withParents = (records: WireRecord[], cursor: number): WireRecord[] => {
      const out = [...records];
      for (const r of out) {
        const key = parentKey(r);
        if (key === undefined || checkedParents.has(key)) continue;
        checkedParents.add(key);
        const e = this.persistence.change(key);
        if (!e || e.deleted || e.seq <= cursor || !goesOut(e)) continue;
        const parent = this.store.record(key);
        if (!parent) held.add(key);
        else {
          early.set(key, e.seq);
          out.push(parent); // die Schleife kommt auch zu dessen Elternteil
        }
      }
      return out;
    };
    // Zuerst, was frühere Runden zurückstellen mussten (Record war nicht lesbar) und jetzt lesbar ist.
    const waiting = pullFirst ? [] : this.deferredKeys();
    /** Bis hierhin gehen auch zurückgestellte Einträge hinaus, die von einem früheren Server kamen. */
    const late = Math.max(pushAll, this.persistence.metaInt(PUSH_ALL_LATE_KEY));
    const fromBefore = (e: ChangeEntry) => !e.local && !e.derived && e.seq <= late;
    if (waiting.length > 0) {
      const keep: RecordKeyString[] = [];
      const ready: WireRecord[] = [];
      const removed: WireDeletion[] = [];
      for (const key of waiting) {
        const e = this.persistence.change(key);
        // Erledigt sich von selbst: kein Eintrag mehr, vom Server ersetzt (nicht lokal) oder neu geändert (liegt hinter
        // dem Cursor und kommt unten an die Reihe). Eine Löschung steht hier, weil der Server sie abgelehnt hat.
        if (!e || !(e.local || fromBefore(e)) || (e.deleted && !e.deletedStamp && !e.local) || e.seq > pushed) continue;
        if (stillRefused(key, e.seq) || (!e.deleted && this.gone.holds(key))) {
          keep.push(key);
          continue;
        }
        if (e.deleted) removed.push(wireDeletion(e));
        else {
          const r = this.store.record(key);
          if (r) ready.push(r);
          else keep.push(key);
        }
      }
      for (const key of keep) held.add(key);
      const queue = parentsFirst(withParents(ready, pushed));
      for (let i = 0; i < queue.length; i += this.pageSize) keep.push(...(await pushValid(queue.slice(i, i + this.pageSize), [])));
      for (let i = 0; i < removed.length; i += this.pageSize) keep.push(...(await pushValid([], removed.slice(i, i + this.pageSize))));
      // Immer: Bei gleicher Anzahl können es andere sein (ein vorgezogenes Elternteil kam dazu, ein Kind ging hinaus).
      if (confirmed) this.persistence.setMetas({ ...this.seenHistory(confirmed.boot, confirmed.seq), [SERVER_KEY]: this.baseURL });
      this.saveDeferred(keep);
      const kept = new Set(keep);
      const sentLate = ready.filter((r) => !kept.has(keyOf(r.kind, r.data.id))).length;
      if (sentLate > 0) log?.("info", `Sync: pushed ${sentLate} change${sentLate === 1 ? "" : "s"} that could not be sent earlier`);
    }
    /** Bis hier steht der Cursor auf der Platte. */
    let saved = pushed;
    /** Aus dem letzten Stück ging nichts hinaus: in großen Schritten weiter (nach einem Pull liegt hier alles Angekommene). */
    let skipping = false;
    while (!pullFirst) {
      const large = !this.largePushRefused && !this.gzipRefused;
      const limit = large ? caps.pushLimit : this.pageSize;
      const read = skipping ? Math.max(limit, PULL_PAGE_MAX) : limit;
      const entries = this.persistence.changes(pushed, read);
      if (entries.length === 0) break;
      texts.clear();
      const records: WireRecord[] = [];
      const deletions: WireDeletion[] = [];
      const unread: RecordKeyString[] = [];
      let taken = 0, chars = 0;
      for (const e of entries) {
        if (records.length + deletions.length + unread.length >= limit || chars >= PUSH_PAGE_CHARS) break;
        taken += 1;
        if (!goesOut(e) || early.get(e.key) === e.seq) continue;
        // Nur eine echte Löschung ist eine Löschung. Ein Eintrag ohne Record im Speicher ist eine Zeile, die diese
        // Version nicht lesen kann: nie als Löschung pushen (BSD-16).
        if (e.deleted) deletions.push(wireDeletion(e));
        else {
          const r = this.store.record(e.key);
          if (r) {
            records.push(r);
            if (limit > this.pageSize) chars += textOf(r).length;
          } else unread.push(e.key);
        }
      }
      const last = entries[taken - 1]!.seq;
      if (unread.length > 0) log?.("warning", `Sync: ${unread.length} undecodable records not pushed`);
      for (const key of unread) held.add(key);
      if (records.length > 0 || deletions.length > 0) {
        try {
          unread.push(...(await pushValid(withParents(records, last), deletions, limit <= this.pageSize)));
        } catch (e) {
          if (!(e instanceof SyncHTTPError && e.status === 413 && limit > this.pageSize)) throw e;
          // Noch einmal ab dem Cursor, in kleinen Paketen; was davon schon ankam, erkennt der Server am Stempel.
          // Vorgezogene Eltern gelten wieder als offen: vom abgewiesenen Paket kam vielleicht keiner an.
          this.largePushRefused = true;
          early.clear();
          checkedParents.clear();
          log?.("warning", "Sync: a large push was refused (HTTP 413); sending smaller ones");
          continue;
        }
      }
      // Der Cursor geht an den unlesbaren Einträgen vorbei (sie dürfen den Rest nicht aufhalten); damit sie nicht für
      // immer liegen bleiben, werden ihre Schlüssel gemerkt, bevor der Cursor weiterrückt.
      if (unread.length > 0) this.saveDeferred([...this.deferredKeys(), ...unread]);
      pushed = last;
      skipping = records.length === 0 && deletions.length === 0;
      // Ein Stück, aus dem nichts hinausging, braucht keine eigene Transaktion: bis dahin steht der Cursor nur weiter hinten.
      if (records.length > 0 || deletions.length > 0 || unread.length > 0) {
        // Mit der Adresse: Kam `info` nicht an, gehört die Datei spätestens jetzt zu diesem Server. Ohne sie übernähme ein
        // anderer den Zähler und bekäme nie, was dieser schon hat.
        this.persistence.setMetas({ ...(confirmed ? { ...this.seenHistory(confirmed.boot, confirmed.seq), [SERVER_KEY]: this.baseURL } : {}), [PUSHED_KEY]: String(pushed) });
        saved = pushed;
      }
      if (taken === entries.length && entries.length < read) break;
    }
    texts.clear();
    if (saved !== pushed) this.persistence.setMetas({ ...(confirmed ? { [SERVER_KEY]: this.baseURL } : {}), [PUSHED_KEY]: String(pushed) });
    if (late > 0) {
      const open = this.deferredKeys().some((key) => { const e = this.persistence.change(key); return !!e && fromBefore(e); });
      this.persistence.setMetas({ [PUSH_ALL_KEY]: undefined, [PUSH_ALL_LATE_KEY]: open ? String(late) : undefined });
    }

    // Pull. Hat der Server Tombstones jenseits unseres Cursors entfernt (BSD-104), alles neu holen und
    // löschen, was der Server nicht mehr hat.
    const { oldest, behind, fullPull } = start;
    let after = start.after;
    result.fullPull = fullPull;
    if (fullPull) {
      log?.("info", behind ? `Sync: pulled ${after} < server oldestSeq ${oldest}: full pull` : "Sync: repeating a full pull that had unreadable entries");
      after = 0;
    }
    if (after === 0 && !fullPull) this.persistence.setMeta(PULL_START_KEY, oldest > 0 ? String(oldest) : undefined);
    const seen = new Set<RecordKeyString>();
    /** Voll-Pull: Schlüssel, die der Server hat, die diese Version aber nicht lesen kann – nie als „weg“ behandeln. */
    const unreadable = new Set<RecordKeyString>();
    let unidentified = 0;
    /** Voll-Pull: etwas wurde zurückgehalten, dessen lokaler Stempel nicht erkennbar ist – der Stand ist nicht vollständig. */
    let undecided = 0;
    // BSD-437 (Swift BSD-104): Blöcke, deren Elternteil nach dem Pull fehlt, am Ende in den Papierkorb
    const candidates: string[] = [];
    // Lokale Änderungen, die diese Version nicht lesen und deshalb nicht pushen konnte: Der Server kennt sie nicht,
    // sein (älterer) Stand darf sie nicht ersetzen.
    const guarded = new Set(this.deferredKeys());
    this.persistence.requestStarts();
    /** Die nächste Seite, schon unterwegs, während die vorige angewendet wird. Angewendet wird streng nacheinander. */
    let ahead: { from: number; page: Promise<PullReply> } | undefined;
    /** Von dieser Runde gemeldete Löschungen, solange Seiten vorgezogen werden (`earlyPages`). */
    const deletedHere = new Set<RecordKeyString>();
    /** Eine Seite ab `from` holen, prüfen und anwenden. Schreibt keinen Cursor. `catchingUp`: Auf sie folgt der Rest der Runde. */
    const readPage = async (from: number, prefetch = false, catchingUp = false) => {
      const early = ahead?.from === from ? ahead.page : undefined;
      ahead = undefined;
      const page = await (early ?? fetchPage(from));
      alive();
      // Erst prüfen, dann anwenden: eine halbe oder widersprüchliche Seite ändert nichts und beendet die Runde.
      if (!page || typeof page !== "object") throw new Error("sync/v2/pull: reply is not an object");
      this.checkBoot(page.boot);
      const rawRecords = listOf(page.records, "sync/v2/pull: records");
      const rawDeletions = listOf(page.deletions, "sync/v2/pull: deletions");
      if (typeof page.more !== "boolean") throw new Error("sync/v2/pull: missing or invalid more flag");
      const next = page.next;
      if (typeof next !== "number" || !Number.isSafeInteger(next) || next < 0) throw new Error("sync/v2/pull: reply without a valid next");
      if (next < from) throw new Error(`sync/v2/pull: next went backwards (${next} after ${from})`);
      if (page.more === true && next === from) throw new Error(`sync/v2/pull: next did not advance (${next}) although more was announced`);
      if (page.incomplete !== undefined && typeof page.incomplete !== "boolean") throw new Error("sync/v2/pull: invalid incomplete flag");
      if (page.unreadable === null) throw new Error("sync/v2/pull: invalid unreadable list");
      if (page.more && prefetch) {
        const coming = fetchPage(next);
        // Scheitert schon diese Seite, wartet niemand mehr auf die nächste; sonst meldet `await` den Fehler.
        coming.catch(() => {});
        ahead = { from: next, page: coming };
      }
      const decoded = decodeRecordList(rawRecords, log);
      const deletions = decodeDeletions(rawDeletions, log);
      /** Im Bereich vorhanden, aber nicht lesbar – für dieses Gerät oder (vom Server gemeldet) für den Server selbst. */
      const missing = [...decoded.unreadable, ...deletions.unreadable];
      let unknown = decoded.unidentified + deletions.unidentified;
      if (page.unreadable !== undefined && page.unreadable !== null) {
        if (!Array.isArray(page.unreadable)) unknown += 1;
        else {
          for (const u of page.unreadable as ({ kind?: unknown; id?: unknown } | null)[]) {
            if (u && typeof u === "object" && typeof u.kind === "string" && typeof u.id === "string" && u.id.length > 0) missing.push(`${u.kind}:${u.id}` as RecordKeyString);
            else unknown += 1;
          }
          if (page.unreadable.length > 0) log?.("warning", `Sync: the server could not read ${page.unreadable.length} of its own record${page.unreadable.length === 1 ? "" : "s"}`);
        }
      }
      // Ein Gast erfährt keine Schlüssel, nur dass etwas fehlt: jeder lokale Record könnte gemeint sein.
      if (page.incomplete === true) unknown += 1;
      let records = decoded.records;
      let removed = deletions.keys;
      if (this.early) for (const k of removed) deletedHere.add(k);
      const present = fullPull ? records.map((r) => keyOf(r.kind, r.data.id)) : [];
      let uncertain = 0;
      const known = candidates.length;
      if (guarded.size > 0) {
        const hold = (key: RecordKeyString, incoming: Stamp | undefined) => {
          if (!guarded.has(key)) return false;
          const held = this.heldBack(key, incoming);
          if (held === "unknown") uncertain += 1;
          if (held) log?.("warning", `Sync: kept an unpushed change this version can't read instead of the server's ${held === "unknown" ? "copy (its age is unknown)" : "older copy"}`);
          return held !== undefined;
        };
        records = records.filter((r) => !hold(keyOf(r.kind, r.data.id), r.data.stamp as Stamp | undefined));
        removed = removed.filter((k) => !hold(k, deletions.stamps.get(k)));
      }
      if (records.length > 0 || removed.length > 0) {
        // Vor dem Anwenden: Die Titel stehen oft in diesem Teil, der Text erst in einem späteren.
        if (catchingUp && page.more) this.textOutstanding();
        // Auch was zusammengeführt wurde, ist angekommen (und geht mit der nächsten Runde wieder hinaus)
        result.received += records.length + removed.length;
        const here = records;
        records = this.mergeIncoming(records, page);
        // Angekommenes wird als nicht-lokal geloggt und deshalb nie zurückgepusht.
        this.arrivals.applying(records, () => this.store.applyRemote(records, removed, deletions.stamps));
        if (this.gone.size > 0) this.backOnServer(here);
        for (const c of orphanCandidates(this.store, here, removed)) candidates.push(c);
      }
      return { arrived: candidates.slice(known), next, boot: page.boot, oldest: page.oldestSeq, more: page.more === true, present, missing, unknown, uncertain };
    };
    // Bereiche, die frühere Runden nicht ganz lesen konnten; was diese Runde dazukommt, steht in `fresh`.
    const skippedBefore = fullPull ? [] : this.skippedRanges();
    const fresh: SkippedRange[] = [];
    /** Sehr viel fehlt: Gliederung und offene Seite kommen vor dem Rest. */
    const muchMissing = this.opts.openPage && caps.first && farBehind;
    let started: Promise<unknown> | undefined, cursorSaved = () => {};
    if (muchMissing) {
      if (!this.catchUp()) this.persistence.setMeta(CATCH_UP_KEY, JSON.stringify({ since: this.store.clock.now(), purged: [] }));
      this.textOutstanding();
      // Angewendet wird erst mit einem Cursor über 0: Nur dann merkt ein abgebrochener erster Abgleich später, dass der
      // Server inzwischen Löschungen entfernt hat (`oldestSeq`), und räumt auf. Dafür genügt ein Eintrag.
      const saved = new Promise<void>((done) => { cursorSaved = done; });
      const early = (this.early = this.earlyPages(saved, deletedHere, signal, epoch));
      const open = this.opts.openPage!();
      started = Promise.all([open === undefined ? undefined : early(open), early()]);
      if (after === 0) {
        const page = fetchPage(0, 1);
        page.catch(() => {});
        ahead = { from: 0, page };
      } else cursorSaved();
    }
    const waitForEarly = async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([started, new Promise((done) => { timer = setTimeout(done, FIRST_WAIT_MS); })]);
      clearTimeout(timer);
      started = undefined;
      alive();
    };
    if (started && after > 0) await waitForEarly();
    /** Der Server hat mitten in dieser Runde Löschungen entfernt, die vor uns lagen: Danach muss alles noch einmal her. */
    let missed = false;
    for (;;) {
      const from = after;
      const p = await readPage(from, started === undefined, true);
      if (fullPull) {
        for (const k of p.present) seen.add(k);
        for (const k of p.missing) unreadable.add(k);
        unidentified += p.unknown;
        undecided += p.uncertain;
      } else if ((p.missing.length > 0 || p.unknown > 0 || p.uncertain > 0) && p.next > from) {
        // Der Cursor geht weiter (ein unlesbarer Eintrag darf den Rest nicht aufhalten) – der Bereich wird gemerkt,
        // bevor er weiterrückt, und später noch einmal gelesen.
        fresh.push({ after: from, next: p.next });
        this.saveSkipped([...skippedBefore, ...fresh]);
      }
      after = p.next;
      if (from > 0 && typeof p.oldest === "number" && p.oldest > oldest && p.oldest > from) missed = true;
      // Mit dem Cursor: Bricht der Pull vor der letzten Seite ab, liefert kein späterer diese Blöcke noch einmal –
      // ohne Elternteil blieben sie unsichtbar.
      const orphans = fullPull ? [] : orphanedBlocks(this.store, p.arrived);
      const waitingOrphans = orphans.length > 0 ? { [ORPHANS_WAITING_KEY]: JSON.stringify([...new Set([...this.waitingOrphans(), ...orphans])]) } : {};
      this.persistence.setMetas({ ...(fullPull ? {} : { [PULLED_KEY]: String(after), [SERVER_KEY]: this.baseURL, ...(missed ? { [FULL_PULL_OWED_KEY]: "1" } : {}) }), ...waitingOrphans, ...this.seenHistory(p.boot, after) });
      if (!p.more) break;
      if (this.lastError !== undefined) this.opts.onStatus?.(SYNC_RECEIVING);
      if (started) {
        cursorSaved();
        await waitForEarly();
      }
    }
    if (this.arrivals.end()) {
      this.complete.clear();
      this.opts.onArriving?.();
    }
    if (missed) {
      log?.("info", "Sync: the server removed old deletions during this pull: repeating it in full");
      this.owedTried = false;
      this.rerun = true;
    }
    // Nachholen: je Sitzung einmal (nach einem Update ist das die erste Runde), danach höchstens stündlich. Jede
    // Seite ist der heutige Stand des Servers und wird wie jede andere angewendet (Last-Writer-Wins) – was hier
    // inzwischen neuer ist, bleibt.
    const now = this.deviceClock();
    const due = this.skippedTriedAt === undefined || now - this.skippedTriedAt >= PULL_SKIPPED_RETRY_MS;
    if (due) this.skippedTriedAt = now;
    if (!fullPull && due && skippedBefore.length > 0) {
      const still: SkippedRange[] = [];
      for (const range of skippedBefore) {
        let from = range.after, clean = true;
        for (;;) {
          const p = await readPage(from);
          if (p.missing.length > 0 || p.unknown > 0 || p.uncertain > 0) clean = false;
          from = p.next;
          if (!p.more || from >= range.next) break;
        }
        if (!clean) still.push(range);
      }
      this.saveSkipped([...still, ...fresh]);
      const caught = skippedBefore.length - still.length;
      if (caught > 0) log?.("info", `Sync: re-read ${caught} part${caught === 1 ? "" : "s"} of the server's history that could not be read earlier`);
    }
    if (fullPull) {
      if (unidentified > 0) {
        // Nicht einmal der Schlüssel ist bekannt: jeder lokale Record könnte gemeint sein. Nichts auf Verdacht löschen.
        log?.("warning", `Sync: full pull had ${unidentified} entr${unidentified === 1 ? "y" : "ies"} this version can't read; nothing was removed on this device`);
      } else {
        // Lokale Änderungen, die während dieser Runde entstanden (nach dem Push), hat der Server noch nicht: behalten.
        // BSD-220: abgeleitete Änderungen (Echtzeit-Text) kommen über /collab zum Server, nicht über Push: auch behalten.
        // Vom Server zurückgewiesene Einträge (`deferredKeys`) liegen hinter dem Push-Cursor und nur auf diesem Gerät.
        const unpushed = new Set<RecordKeyString>([...this.persistence.derivedKeys(), ...this.deferredKeys()]);
        for (let cur = pushed, batch = this.persistence.changes(cur, 5000); batch.length > 0; batch = this.persistence.changes(cur, 5000)) {
          for (const e of batch) if (e.local) unpushed.add(e.key);
          cur = batch[batch.length - 1]!.seq;
        }
        const gone = this.store
          .allRecords()
          .map((r) => keyOf(r.kind, r.data.id))
          .filter((k) => !k.startsWith("workspace:") && !seen.has(k) && !unpushed.has(k) && !unreadable.has(k) && !this.gone.holds(k));
        if (gone.length > 0) {
          candidates.push(...orphanCandidates(this.store, [], gone));
          this.store.applyRemote([], gone);
          result.received += gone.length;
        }
        if (unreadable.size > 0) log?.("warning", `Sync: full pull had ${unreadable.size} record${unreadable.size === 1 ? "" : "s"} this version can't read; the copies on this device were kept`);
      }
      const incomplete = unidentified > 0 || unreadable.size > 0 || undecided > 0 || missed;
      // Nie unter `oldestSeq`: war die jüngste Änderung des Servers ein inzwischen entfernter Tombstone, liegt `next`
      // darunter – jede weitere Runde wäre wieder ein Voll-Pull (und der Long-Poll antwortete sofort).
      // Der Cursor geht weiter (sonst liefe der Voll-Pull in jeder Runde); vollständig ist der Stand aber erst, wenn
      // alles lesbar war. Bis dahin bleibt der Voll-Pull geschuldet und läuft je Sitzung einmal.
      // Der Voll-Pull hat alles gelesen, was der Server hat: einzelne gemerkte Bereiche sind damit erledigt (oder
      // stecken im geschuldeten Voll-Pull).
      // Zusammen: Rückte nur der Cursor vor, wüsste nach einem Abbruch niemand mehr, dass etwas fehlt.
      this.persistence.setMetas({ [PULLED_KEY]: String(Math.max(after, oldest)), [PULL_SKIPPED_KEY]: undefined, [FULL_PULL_OWED_KEY]: incomplete ? "1" : undefined });
      this.owedTried = !missed;
      // Fehlt noch etwas, gilt erst der nächste volle Abgleich.
      if (!missed) this.gone.settled();
    }
    this.tidyRelations();
    this.tidyTree(candidates);
    this.opts.onGoneItems?.();
    // Ein Server ohne `info` hat die Runde trotzdem bedient: spätestens jetzt gehört die Datei zu ihm.
    if (this.persistence.meta(SERVER_KEY) !== this.baseURL) this.persistence.setMeta(SERVER_KEY, this.baseURL);
    if (!pullFirst) {
      result.waiting = this.deferredKeys().length;
      result.incomplete = this.persistence.meta(FULL_PULL_OWED_KEY) === "1" || this.skippedRanges().length > 0;
      return result;
    }
    this.early = undefined;
    const sent = await this.round(false);
    return { ...sent, received: result.received + sent.received };
  }

  /** Wo der Pull beginnt. `behind`: Der Server hat Löschungen entfernt, die dieses Gerät noch nicht kennt. */
  private pullStart(info: ServerInfo | undefined): { after: number; oldest: number; behind: boolean; fullPull: boolean } {
    const after = this.persistence.metaInt(PULLED_KEY);
    const oldest = typeof info?.oldestSeq === "number" ? info.oldestSeq : 0;
    const behind = after > 0 && after < oldest && oldest !== this.persistence.metaInt(PULL_START_KEY);
    // Ein früherer Voll-Pull kam mit unlesbaren Einträgen an: je Sitzung einmal wiederholen (z. B. nach einem Update).
    const owed = this.persistence.meta(FULL_PULL_OWED_KEY) === "1";
    return { after, oldest, behind, fullPull: behind || (after > 0 && owed && !this.owedTried) };
  }

  // MARK: Gelöscht, während dieses Gerät weg war

  /**
   * War das Gerät länger weg, als der Server Löschungen aufhebt, sagt er ihm nichts mehr davon. Bevor eigene Änderungen
   * hinausgehen, wird deshalb nachgesehen, was es dort noch gibt (nur Kennungen, angewendet wird nichts). Was hier in
   * etwas Gelöschtem wartet, bleibt zurück, bis der Nutzer entscheidet (`gone-on-server.ts`).
   *
   * Nur, wenn der Server sagt, dass dieser Zugang alles sieht: Einem Gast fehlt auch, was ihm nicht mehr freigegeben ist.
   */
  private async lookForGone(info: ServerInfo | undefined, everything: boolean, fetchPage: (from: number) => Promise<PullReply>, alive: () => void) {
    // `behind`, nicht nur der Cursor: Ein erster Abgleich, der abbrach, war nicht lange weg.
    if (everything || info?.sync?.whole !== true || !this.pullStart(info).behind) return;
    const pushed = this.persistence.metaInt(PUSHED_KEY), deferred = new Set(this.deferredKeys());
    const waiting = new Set<RecordKeyString>([...this.persistence.derivedKeys(), ...deferred]);
    for (let at = pushed, batch = this.persistence.changes(at, 5000); batch.length > 0; batch = this.persistence.changes(at, 5000)) {
      for (const e of batch) if (e.local && !e.deleted) waiting.add(e.key);
      at = batch[batch.length - 1]!.seq;
    }
    if (waiting.size === 0 && this.gone.size === 0) return;
    const known = new Set<RecordKeyString>();
    for (let from = 0; ; ) {
      const page = await fetchPage(from);
      alive();
      this.checkBoot(page?.boot);
      const lists = [page?.records, page?.deletions, page?.unreadable ?? []];
      const keys = lists.flatMap((list, i) => (Array.isArray(list) ? list as ({ kind?: unknown; id?: unknown; data?: { id?: unknown } | null } | null)[] : [null]).map((x) => ({ kind: x?.kind, id: i === 0 ? x?.data?.id : x?.id })));
      // Unvollständig: Dann ist „fehlt“ nur ein Verdacht, und alles bleibt, wie es ohne Nachsehen wäre.
      if (page?.incomplete === true || keys.some((k) => typeof k.kind !== "string" || typeof k.id !== "string")) return;
      for (const k of keys) known.add(`${String(k.kind)}:${String(k.id)}` as RecordKeyString);
      if (page?.more !== true) break;
      if (typeof page.next !== "number" || page.next <= from) return;
      from = page.next;
    }
    this.gone.find(known, waiting, (key) => {
      const e = this.persistence.change(key);
      if (!e || e.deleted) return false;
      if (!e.local || (e.seq <= pushed && !deferred.has(key))) return true;
      // Geändert und noch nicht hinausgegangen: Einen bestätigten Stand gibt es nur, wenn der Server ihn schon hatte.
      return key.startsWith("block:") && this.persistence.bases(key.slice("block:".length)).some((b) => !b.open);
    });
    if (this.gone.size > 0) this.opts.log?.("warning", `Sync: ${this.gone.size} entries were changed here and deleted on the server while this device was away; waiting for a decision`);
  }

  /** Ein anderes Gerät hat zurückgeholt, worüber hier noch entschieden werden sollte: Der Abgleich entscheidet wie immer. */
  private backOnServer(records: readonly WireRecord[]) {
    const back = this.gone.arrived(records.map(recordKey));
    if (back.length === 0) return;
    // Ist der eigene Stand neuer, muss er noch hinaus: Der Cursor ist an ihm schon vorbei.
    const theirs = new Map(records.map((r) => [recordKey(r), r.data.stamp as Stamp | undefined]));
    const newer = back.filter((k) => {
      const ours = this.store.record(k)?.data.stamp as Stamp | undefined, stamp = theirs.get(k);
      return ours && stamp && compareStamps(ours, stamp) > 0;
    });
    if (newer.length > 0) this.store.transact("Sync", (tx) => { for (const k of newer) tx.restamp(k); }, { undoable: false });
  }

  // MARK: Zwei Geräte ändern denselben Block

  /**
   * Der Server behält je Block nur den späteren Stand. Hat ein anderes Gerät denselben Block geändert, überschriebe
   * der Push dessen Änderung, ohne dass es jemand merkt. Deshalb vorher nachsehen, was neu ist, und beides
   * zusammenführen. Der Cursor bleibt stehen: Der Pull danach liest dieselben Seiten und wendet sie wie immer an.
   */
  private async mergeBeforePush(info: { seq?: unknown } | undefined, asked: number, page: string, signal: AbortSignal, epoch: number) {
    const pushed = this.persistence.metaInt(PUSHED_KEY);
    /** Wartende Änderungen an Records, die der Server kennt; mit `since` nur, was seither dazukam. */
    const waiting = (since = 0) => this.persistence.waitingEdits(pushed)
      .some((id) => (((this.store.record(baseKey(id))?.data.stamp as Stamp | undefined) ?? this.persistence.tombstone(baseKey(id)))?.millis ?? 0) >= since);
    if (!waiting()) return;
    const pulled = this.persistence.metaInt(PULLED_KEY);
    let from = pulled, since = asked;
    // Seit der Auskunft kam beim Server nichts dazu, und hier auch nicht: dann ist alles gesehen
    if (typeof info?.seq === "number" && info.seq <= pulled && !waiting(since)) return;
    // Wer währenddessen weitertippt, stempelt neuer als alles, was der Server inzwischen bekam, ohne es gesehen zu
    // haben. Also noch einmal nachsehen, bis nichts dazwischenkam (begrenzt: der Pull danach holt den Rest).
    for (let tries = 0; tries < MERGE_LOOKS; tries++) {
      since = this.store.clock.wallClock();
      this.persistence.requestStarts();
      for (;;) {
        const reply = await this.request<{ records?: unknown; next?: unknown; more?: unknown; boot?: unknown; blind?: unknown; had?: unknown } | null>("GET", `sync/v2/pull?after=${from}&${page}${this.boot ? "&boot=1" : ""}`, undefined, signal, false, epoch);
        // Eine kaputte Seite meldet der Pull danach
        if (!Array.isArray(reply?.records)) return;
        this.checkBoot(reply.boot);
        // Auch hier Gelöschtes: Was ein anderes Gerät daran geändert hat, kennt der Server nach dem Push nicht mehr
        const edited = new Set([...this.persistence.editedBlocks(), ...this.persistence.deletedIDs()]);
        // Zurückgestellte entscheidet der Pull danach (`heldBack`)
        for (const key of this.deferredKeys()) edited.delete(key.startsWith("block:") ? key.slice("block:".length) : key);
        this.mergeIncoming(decodeRecords(reply.records.filter((r: { kind?: unknown; data?: { id?: unknown } } | null) => edited.has(baseID(String(r?.kind), String(r?.data?.id)) ?? ""))), reply);
        const next = typeof reply.next === "number" && reply.next > from ? reply.next : undefined;
        if (next !== undefined) from = next;
        if (reply.more !== true || next === undefined) break;
      }
      if (!waiting(since)) return;
    }
  }

  /** Geht hinaus: Darauf kann ab jetzt eine fremde Änderung beruhen. */
  private noteSent(records: readonly WireRecord[], at: number) {
    const edited = this.persistence.editedBlocks();
    // Vor dem ersten Push dieses Geräts ist alles hier Entstandene neu; angelegt wurde es, bevor es einen Server gab
    // (nach einem Serverwechsel beginnt der Cursor auch bei 0, aber neu ist dann nichts)
    const fresh = this.persistence.metaInt(PUSHED_KEY) === 0 && this.persistence.metaInt(PUSH_ALL_KEY) === 0 && records.length <= FIRST_PUSH_BASES;
    if (this.persistence.meta(SERVER_KEY) === undefined && this.persistence.meta(FIRST_PUSH_KEY) === undefined) this.persistence.setMeta(FIRST_PUSH_KEY, "1");
    if (edited.size === 0 && !fresh) return;
    const all = new Map<string, BlockBase[]>();
    for (const r of records) {
      const id = baseID(r.kind, r.data.id);
      // Beim allerersten Push gilt für alles außer Blöcken weiter der spätere Stand ganz
      if (id === undefined || (!edited.has(id) && !(fresh && r.kind === "block"))) continue;
      const known = this.persistence.bases(id), [first, ...sent] = known;
      // (bei Listen auch, wenn genau dieser Stand schon einmal ohne Antwort hinausging: ein Eintrag je Stand)
      const same = first?.open && r.kind !== "block" && compareStamps((first.record.data.stamp as Stamp | undefined) ?? ZERO_STAMP, r.data.stamp as Stamp) === 0;
      // (beim allerersten Push auch, wenn hier bis jetzt nur Unbelegtes steht: Dort zählt der hinausgeschickte Stand)
      if (!first || same || (fresh && known.every(needsProof))) all.set(id, [{ at, record: r, open: true }]); // neu: Kommt er von anderen zurück, kam er an
      else {
        // Ohne Stempel: Texte, die vielleicht über Yjs ankamen. Sie zählen nicht mit, bis ein Push bestätigt ist.
        const live = sent.filter((b) => b.open && !b.record.data.stamp), rest = sent.filter((b) => !live.includes(b) && compareStamps((b.record.data.stamp as Stamp | undefined) ?? ZERO_STAMP, r.data.stamp as Stamp) !== 0);
        // Beruht er nur auf Unbelegtem, braucht auch er einen Beleg
        const next = [...rest, { at: known.every(needsProof) ? 0 : at, record: r, open: true }], cut = Math.max(0, next.length + 1 - BASES_PER_BLOCK);
        // Der letzte bestätigte Stand bleibt, auch wenn danach viele Antworten verloren gingen
        const sure = next.slice(0, cut).findLast((b) => !b.open);
        all.set(id, [sure && next.slice(cut).every((b) => b.open) ? sure : first, ...live, ...next.slice(cut)]);
      }
    }
    this.persistence.saveBases(all);
    // Der Blick auf alle kostet bei vielen: höchstens einmal je Stunde
    if (edited.size <= BASES_KEPT || at - this.basesTidied < 3600_000) return;
    this.basesTidied = at;
    const oldest = at - BASE_KEEP_MS;
    // Längst angekommen und seither unberührt: vergessen
    const pushed = this.persistence.metaInt(PUSHED_KEY);
    const forget = new Map<string, BlockBase[]>();
    for (const id of edited) {
      const e = this.persistence.change(baseKey(id));
      const last = this.persistence.bases(id).at(-1);
      if ((!e?.local || e.seq <= pushed) && (last?.at ?? 0) < oldest) forget.set(id, []);
    }
    this.persistence.saveBases(forget);
  }

  /** Die Antwort ist da: Was der Server nicht zurückgab, hat er angenommen. */
  private confirmSent(records: readonly WireRecord[], back: ReadonlySet<RecordKeyString>) {
    const all = new Map<string, BlockBase[]>(), edited = this.persistence.editedBlocks();
    if (edited.size === 0) return;
    for (const r of records) {
      const id = baseID(r.kind, r.data.id);
      if (id === undefined || !r.data.stamp || !edited.has(id) || back.has(recordKey(r))) continue;
      const bases = this.persistence.bases(id), stamp = r.data.stamp as Stamp;
      const is = (b: BlockBase) => b.open && compareStamps((b.record.data.stamp as Stamp | undefined) ?? ZERO_STAMP, stamp) === 0;
      // Was davor über Yjs hinausging, steckt darin; was danach kam, noch nicht
      const at = bases.findIndex(is);
      if (at >= 0) all.set(id, bases.flatMap((b, i) => (is(b) ? [{ at: b.at, record: b.record }] : i < at && b.open && !b.record.data.stamp ? [] : [b])));
    }
    this.persistence.saveBasesLater(all);
  }

  /**
   * Der Server hielt schon einen neueren Stand oder ein neueres Löschen: Auf dem eben geschickten beruht keine fremde
   * Änderung. Nur Blöcke; bei anderen Records bleibt er als unbestätigt stehen, und der Inhalt entscheidet (`baseOfRecord`).
   */
  private forgetSent(refused: ReadonlySet<RecordKeyString>, sent: ReadonlyMap<RecordKeyString, Stamp | undefined>) {
    const all = new Map<string, BlockBase[]>();
    for (const key of refused) {
      const stamp = sent.get(key), id = key.startsWith("block:") ? key.slice("block:".length) : undefined;
      if (id === undefined || !stamp || !this.persistence.editedBlocks().has(id)) continue;
      const [first, ...later] = this.persistence.bases(id);
      if (first) all.set(id, [first, ...later.filter((b) => compareStamps((b.record.data.stamp as Stamp | undefined) ?? ZERO_STAMP, stamp) !== 0)]);
    }
    this.persistence.saveBases(all);
  }

  /** Blöcke, die der Server zurückgab, weil sein Stand hier unbekannt war, und wie oft hintereinander. */
  private readonly unseen = new Map<string, number>();
  /** Stände des Servers, die hier schon enthalten sind, ohne dass ein Ausgangsstand sie nennt. */
  private readonly known = new Map<string, Stamp>();
  /** Blöcke, deren Stand am zurückgespielten Server hier unbekannt ist und nicht zusammengeführt werden konnte. */
  private readonly unsure = new Set<string>();
  /** Der Server dieser Runde versteht `seen`: Was er annahm, beruht auf dem Stand, den er davor hatte. */
  private namesSeen = false;
  private basesTidied = 0;
  private deletedTidied = 0;

  /** Für den Push: welche Stände eines hier geänderten Blocks dieses Gerät kennt (docs/sync-protocol.md, `seen`). */
  private seenStates(records: readonly WireRecord[]): Record<string, Stamp[]> | undefined {
    if (!this.namesSeen) return undefined;
    const edited = this.persistence.editedBlocks(), out: [string, Stamp[]][] = [];
    for (const r of records) {
      if (r.kind !== "block" || !edited.has(r.data.id) || this.unsure.has(r.data.id) || (this.unseen.get(r.data.id) ?? 0) >= UNSEEN_TRIES) continue;
      const bases = this.persistence.bases(r.data.id), known = this.known.get(r.data.id);
      // Nur Unbelegtes: Was der Server hat, ist hier vielleicht nicht enthalten. Genannt gälte es als absichtlich zurückgenommen
      if (!bases.every(needsProof)) out.push([r.data.id, [...bases.flatMap((b) => (b.record.data.stamp as Stamp | undefined) ?? []), ...(known ? [known] : [])]]);
    }
    return Object.fromEntries(out);
  }

  /**
   * Was der Server zurückgab, ist jetzt zusammengeführt und als neue Änderung vorgemerkt. Ging das nicht (kein
   * Ausgangsstand, gleicher Inhalt), muss der eigene Stand trotzdem noch einmal hinaus: Er ist nicht angekommen.
   */
  private sendUnseenAgain(raw: unknown, sent: ReadonlyMap<RecordKeyString, Stamp | undefined>, held: ReadonlyMap<RecordKeyString, Stamp | undefined>) {
    const keys = decodeDeletions(raw).keys, again: RecordKeyString[] = [], back = new Set(keys);
    // Hält der Server den Block, weil dieses Gerät dort noch als verbunden gilt, endet das von selbst: zählt nicht
    const live = new Set((Array.isArray(raw) ? raw as { id?: unknown; live?: unknown }[] : []).flatMap((u) => (u?.live === true ? [u.id] : [])));
    if (this.unseen.size > 0) for (const key of sent.keys()) if (!back.has(key)) this.unseen.delete(key.slice("block:".length));
    for (const key of sent.keys()) if (!back.has(key)) {
      this.known.delete(key.slice("block:".length));
      this.unsure.delete(key.slice("block:".length));
    }
    for (const key of keys) {
      const id = key.slice("block:".length), then = sent.get(key), now = this.store.record(key)?.data.stamp as Stamp | undefined;
      if (!key.startsWith("block:") || !then || !now) continue;
      const server = held.get(key);
      // Nach dem Zurückspielen: Ist sein Stand jünger als alles, was hier je von ihm bestätigt war, steckt er nicht im
      // eigenen. Dann geht der Block ohne `seen` hinaus, und andere Geräte halten ihn nicht für darauf beruhend
      const restored = this.persistence.bases(id).filter((b) => b.before);
      if (server && restored.length > 0 && !restored.some((b) => b.record.data.stamp && !b.open && compareStamps(b.record.data.stamp as Stamp, server) >= 0)) this.unsure.add(id);
      else if (server) this.known.set(id, server);
      if (!live.has(id)) this.unseen.set(id, (this.unseen.get(id) ?? 0) + 1);
      if (compareStamps(now, then) === 0) again.push(key);
    }
    if (again.length > 0) this.store.transact("Merge", (tx) => { for (const key of again) { tx.put(this.store.record(key)!); tx.restamp(key); } }, { undoable: false });
  }

  /**
   * Worauf die fremde Änderung beruht. Der Server nennt die Stände, die in seinem enthalten sind (`had`). Fehlt das
   * (neu gestartet, Text über Yjs), nimmt ein Server mit `seen` trotzdem nur an, was auf seinem Stand beruht: Es ist der
   * letzte, den er von hier bestätigt hat, oder einer danach, dessen Bestätigung ausblieb. Uhren spielen keine Rolle.
   * Wurde er aus einer Sicherung zurückgespielt, zählt ein Stand von davor nur, wenn `had` ihn nennt. `undefined`: Es ist
   * nicht zu sagen, und der spätere Stand gilt ganz.
   */
  private basedOn(theirs: WireRecord, all: readonly BlockBase[], had: readonly Stamp[], blind: readonly Stamp[]): BlockBase | undefined {
    const stamp = theirs.data.stamp as Stamp;
    const among = (list: readonly Stamp[], b: BlockBase) => {
      const own = b.record.data.stamp as Stamp | undefined;
      return own !== undefined && list.some((s) => compareStamps(s, own) === 0);
    };
    // Danach kann noch etwas über Yjs angekommen sein; das nennt `had` nicht, nur der Inhalt zeigt es.
    const contained = all.findLastIndex((b) => among(had, b));
    if (contained >= 0) return nearest(theirs, all[contained]!, all.slice(contained + 1).filter((b) => !b.record.data.stamp && !b.before), all[contained]!);
    const bases = all.filter((b) => !b.before), sure = Math.max(0, bases.findLastIndex((b) => !b.open)), last = bases[sure];
    if (!last || (bases.length < all.length && last.open)) return undefined;
    if (this.namesSeen && !among(blind, last)) return nearest(theirs, last, bases.slice(sure + 1), last, this.persistence.isUnsaved(theirs.data.id));
    // Ein älterer Server oder ein älteres Gerät: der letzte Stand, den es damals haben konnte. Im Zweifel hat es ihn
    // gesehen, sonst führten zwei Geräte ihre Ergebnisse immer wieder zusammen. Gehen die Uhren auseinander, zeigt der
    // Inhalt, dass es ein späterer war.
    // Ein Server mit `blind` nennt dort jeden Stand, den er je angenommen und ersetzt hat: Was fehlt, kam nie an.
    const arrived = this.namesSeen ? bases.filter((b) => !b.record.data.stamp || among(blind, b)) : bases;
    const then = arrived.findLastIndex((b) => b.at <= stamp.millis), known = arrived[Math.max(0, then)]!;
    return nearest(theirs, known, arrived.slice(Math.max(0, then) + 1), arrived[0]!);
  }

  /**
   * Fremde Stände von Records, die auch hier geändert wurden, mit der eigenen Änderung zusammenführen. Das Ergebnis ist
   * eine neue lokale Änderung und geht mit dem nächsten Push hinaus. Zurück kommt, was wie immer anzuwenden ist.
   */
  private mergeIncoming(records: WireRecord[], reply?: { had?: unknown; blind?: unknown }, forced?: ReadonlySet<RecordKeyString>): WireRecord[] {
    const edited = this.persistence.editedBlocks(), gone = this.persistence.deletedIDs(), lost = new Map<string, LostEdit>(), settled: string[] = [];
    if ((edited.size === 0 && gone.size === 0) || records.length === 0) return records;
    const merged = new Map<string, MergedRecord>(), taken = new Map<RecordKeyString, WireRecord>(), linked = new Set<string>();
    const rest = records.filter((theirs) => {
      const id = baseID(theirs.kind, theirs.data.id);
      if (id === undefined || !(edited.has(id) || gone.has(id))) return true;
      const key = recordKey(theirs), isBlock = theirs.kind === "block", here = this.store.record(key);
      if (here && !edited.has(id)) return true;
      const deleted = this.persistence.deletedRecord(id);
      // Hier gelöscht, ohne diesen Stand zu kennen: Das Löschen gilt. Zurückgeholt kommt die Änderung wieder hinein
      if (deleted && !here && !forced?.has(key) && this.deletionWins(key, theirs)) {
        const found = this.commonBase(theirs, deleted.bases, reply)?.base;
        if (found && !WorkspaceStore.sameContent(found.record, theirs)) lost.set(id, { base: found.record, edit: theirs });
        return true;
      }
      if (forced?.has(key)) return true;
      // Auch was gleich nur nach dem Stempel gilt, kann eine Relation nur auf einer Seite ändern
      const link = (states: readonly (WireRecord | undefined)[]) => {
        const links = isBlock ? relationsBetween(...states) : [];
        if (links.length > 0) for (const row of [id, ...links]) linked.add(row);
      };
      const stamp = theirs.data.stamp as Stamp | undefined, foreign = deleted?.lost ? this.withLost(deleted.lost, theirs, reply) : theirs;
      if (deleted?.lost) link([deleted.lost.base, deleted.lost.edit, theirs]);
      // Der nächste Push nennt auch das Verdrängte (`seen`): Es ist im Ergebnis enthalten
      const was = deleted?.lost?.edit, known = was && stamp && compareStamps(was.data.stamp as Stamp, stamp) !== 0 ? [{ at: isBlock ? 0 : (was.data.stamp as Stamp).millis, record: was }] : [];
      // Niemand hat hier eben etwas getan: Löscht ein Gerät den Record nach `theirs`, muss das weiter gelten
      const after = here ? {} : { after: stamp };
      // Gelöscht und von einem anderen Gerät zurückgeholt oder danach geändert: mit der Änderung, die hier noch wartete
      const ours = here ?? deleted?.own;
      if (!ours || WorkspaceStore.sameContent(ours, foreign)) {
        if (deleted) settled.push(id);
        if (foreign === theirs) return true;
        merged.set(id, { result: foreign, ...after, next: [...known, { at: isBlock ? 0 : stamp!.millis, record: theirs }] });
        return false;
      }
      link([ours, theirs]);
      const common = this.commonBase(theirs, here ? this.persistence.basesForReply(id) : deleted!.bases, reply);
      if (!stamp || !common) return true;
      const { base, bases } = common;
      const result = mergeConcurrentRecord(base?.record, ours, foreign, isBlock ? singleRelations(this.store, id) : undefined);
      if (!result) return true;
      if (deleted) settled.push(id);
      link([base?.record, ours, theirs]);
      const newer = compareStamps(stamp, (ours.data.stamp as Stamp | undefined) ?? ZERO_STAMP) > 0;
      const nothingOwn = WorkspaceStore.sameContent(result, theirs);
      if (newer && nothingOwn) return true;
      if (!isBlock) {
        // Hier änderte sich unterm Strich nichts: `theirs` gilt, auch mit dem älteren Stempel. Noch einmal hinausgeschickt
        // sähe es aus wie eine Änderung, die Späteres absichtlich zurücknimmt
        if (nothingOwn) {
          taken.set(key, theirs);
          return false;
        }
        // Der Stand davor bleibt: Überschreibt gleich noch jemand, ohne `theirs` zu kennen, fehlte sonst auch dessen Änderung
        // und derselbe fremde Stand von vorhin (`answered` in `baseOfRecord`)
        const again = bases.filter((b) => b.at > 0 && !b.open && (b.record.data.stamp as Stamp | undefined)?.node === stamp.node && WorkspaceStore.sameContent(b.record, theirs)).slice(-1);
        merged.set(id, { result, ...after, next: [...(base ? [{ at: 0, record: base.record }] : []), ...known, ...again, { at: stamp.millis, record: theirs }] });
        return false;
      }
      // Schreibt ein Fenster hier über Yjs, hat der Server die eigene Änderung vielleicht, bevor sie als Record hinausgeht
      const { stamp: _, ...content } = result.data as Block;
      const live = bases.some((b) => !b.record.data.stamp) ? [{ at: 0, record: { kind: "block", data: content } as WireRecord, open: true }] : [];
      merged.set(id, { result, ...after, next: [...known, { at: 0, record: theirs }, ...live] });
      return false;
    });
    this.persistence.saveLost(lost);
    if (settled.length > 0) this.persistence.forgetDeleted(settled.filter((id) => !merged.has(id)));
    this.linkLater(linked); // vor dem Speichern: Bricht es dazwischen ab, wird nur einmal zu viel verglichen
    if (taken.size > 0) this.store.applyRemote([...taken.values()], [], undefined, new Set(taken.keys()));
    if (merged.size === 0) return rest;
    for (const r of records) if (merged.has(baseID(r.kind, r.data.id) ?? "")) this.store.clock.observe(r.data.stamp as Stamp);
    // Bräche es zwischen beidem ab, stünde beim nächsten Mal alles doppelt da: eine Transaktion
    this.saveMerged(merged);
    this.opts.log?.("info", `Sync: merged ${merged.size} record${merged.size === 1 ? "" : "s"} changed here and on another device`);
    return rest;
  }

  /** Ergebnisse und ihre Ausgangsstände in einer Transaktion; als neue lokale Änderung gehen sie mit dem nächsten Push hinaus. */
  private saveMerged(merged: ReadonlyMap<string, MergedRecord>) {
    const revived = new Map([...merged].filter(([, m]) => m.after)), fresh = new Map([...merged].filter(([, m]) => !m.after));
    const bases = (all: ReadonlyMap<string, MergedRecord>) => new Map([...all].map(([id, m]) => [id, m.next] as const));
    if (fresh.size > 0) this.persistence.withBases(bases(fresh), () => this.store.transact("Merge", (tx) => {
      for (const { result } of fresh.values()) {
        tx.put(result);
        // Auch wenn der Inhalt schon stimmt: Der Stempel muss neuer sein als beide
        tx.restamp(recordKey(result));
      }
    }, { undoable: false }));
    if (revived.size > 0) this.persistence.withBases(bases(revived), () => this.store.transact("Merge", (tx) => {
      for (const { result, after } of revived.values()) {
        const stamp: Stamp = { millis: after!.millis, counter: after!.counter + 1, node: this.store.clock.node };
        tx.put({ kind: result.kind, data: { ...result.data, stamp } } as WireRecord);
      }
    }, { keepStamps: true }));
    if (this.store.isReadOnly) throw new StoreReadOnlyError("write failed");
  }

  /**
   * Der gemeinsame Stand, von dem aus `theirs` geändert wurde, und die Stände, die dafür zählen. `undefined`: nichts
   * Neues. Ohne `base` haben beide Seiten den Record selbst angelegt, oder es ist nicht zu sagen.
   */
  private commonBase(theirs: WireRecord, all: readonly BlockBase[], reply?: { had?: unknown; blind?: unknown }): { base: BlockBase | undefined; bases: BlockBase[] } | undefined {
    const stamp = theirs.data.stamp as Stamp | undefined, isBlock = theirs.kind === "block", had = stampsOf(reply?.had, theirs);
    const same = (b: BlockBase, s: Stamp) => compareStamps((b.record.data.stamp as Stamp | undefined) ?? ZERO_STAMP, s) === 0;
    const bases = all.filter((b) => !needsProof(b) || had.some((s) => same(b, s)));
    // Älter als der Stand, von dem hier ausgegangen wurde: nichts Neues. Solange der erste eigene Push unbestätigt ist,
    // sagt sein Stempel das nicht (die Uhr kann vorgehen, und der Server hat ihn dann neu gestempelt).
    const from = isBlock ? bases[0] : bases.findLast((b) => !b.open), first = from?.record.data.stamp as Stamp | undefined;
    // Ein hier neu angelegter Block hat noch keinen Ausgangsstand, ein unbelegter zählt nicht. Bei Listen haben ihn dann beide Seiten selbst angelegt.
    if (!stamp || (isBlock && !bases[0]) || (first && !from?.open && compareStamps(stamp, first) <= 0)) return undefined;
    // Der eigene, schon hinausgeschickte Stand kommt zurück
    if (all.some((b) => same(b, stamp))) return undefined;
    const found = isBlock ? this.basedOn(theirs, bases, had, stampsOf(reply?.blind, theirs)) : baseOfRecord(theirs, bases);
    return { base: found?.before && !isBlock ? { ...found, record: sharedBase(found.record, theirs) } : found, bases };
  }

  /**
   * Ein fremder Stand zusammen mit dem, was das Löschen hier verdrängt hatte: Wer den Record danach geändert hat, kannte es
   * vielleicht auch nicht. Zuerst diese beiden, mit ihren eigenen Stempeln: Als hiesige Änderung schlüge das Ältere das Neuere.
   */
  private withLost({ base, edit }: LostEdit, theirs: WireRecord, reply?: { had?: unknown; blind?: unknown }): WireRecord {
    const isBlock = theirs.kind === "block", was = edit.data.stamp as Stamp;
    if (isBlock && stampsOf(reply?.had, theirs).some((s) => compareStamps(s, was) === 0)) return theirs;
    const common = isBlock ? base : this.commonBase(theirs, [{ at: 0, record: base }, { at: was.millis, record: edit }], reply)?.base?.record;
    const both = common && mergeConcurrentRecord(common, edit, theirs, isBlock ? singleRelations(this.store, theirs.data.id) : undefined);
    return both && !WorkspaceStore.sameContent(both, theirs) ? both : theirs;
  }

  /** Dieselbe Regel wie in `applyRemote`: Ein Stand, der nicht neuer ist als das Löschen, kommt nicht zurück. */
  private deletionWins(key: RecordKeyString, theirs: WireRecord): boolean {
    const gone = this.persistence.tombstone(key);
    return gone !== undefined && compareStamps((theirs.data.stamp as Stamp | undefined) ?? ZERO_STAMP, gone) <= 0;
  }

  /**
   * Ein hier gelöschter Record ist wieder da: Was das Löschen verdrängt hatte, kommt hinein. Der Stempel liegt nur knapp
   * über dem des Zurückholens, damit ein späteres Löschen weiter gilt. Ohne Gemerktes kostet der Aufruf nichts.
   */
  private mergeRestored() {
    const merged = new Map<string, MergedRecord>(), done: string[] = [], linked = new Set<string>();
    for (const id of this.persistence.deletedIDs()) {
      const ours = this.store.record(baseKey(id)), lost = ours && this.persistence.deletedRecord(id)?.lost;
      if (!ours || !lost) continue;
      const { base, edit } = lost, isBlock = ours.kind === "block";
      const result = mergeConcurrentRecord(base, ours, edit, isBlock ? singleRelations(this.store, id) : undefined);
      if (!result || WorkspaceStore.sameContent(result, ours)) {
        done.push(id);
        continue;
      }
      const links = isBlock ? relationsBetween(base, ours, edit) : [];
      if (links.length > 0) for (const row of [id, ...links]) linked.add(row);
      const stamp = edit.data.stamp as Stamp;
      this.store.clock.observe(stamp);
      // Beide: Wer den Record wiederbelebt hat, kannte `edit` vielleicht nicht (`had` sagt es)
      merged.set(id, { result, after: ours.data.stamp as Stamp, next: [{ at: 0, record: base }, { at: stamp.millis, record: edit }] });
    }
    if (done.length > 0) this.persistence.forgetDeleted(done);
    if (merged.size === 0) return;
    this.linkLater(linked);
    this.saveMerged(merged);
    this.opts.log?.("info", `Sync: brought back changes from another device in ${merged.size} restored record${merged.size === 1 ? "" : "s"}`);
  }

  /** Höchstens einmal je Stunde: Was niemand mehr zurückholt, bleibt nicht in der Datei. */
  private tidyDeleted() {
    const now = Date.now();
    if (Math.abs(now - this.deletedTidied) < 3600_000) return;
    this.deletedTidied = now;
    this.persistence.tidyDeleted();
  }

  /** Diese Zeilen nach dem Pull auf beidseitige Relationen ansehen (`tidyRelations`). */
  private linkLater(rows: ReadonlySet<string>) {
    if (rows.size === 0) return;
    const before = this.linkedRows(), now = this.deviceClock();
    const fresh = (e: readonly [number, number] | undefined) => (e && Math.abs(now - e[0]) < RELATIONS_WAITING_MS / 2 ? e : [now, 0] as const);
    this.saveLinked([...before, ...[...rows].map((id) => [id, fresh(before.get(id))] as const)]);
  }

  private linkedRows(): Map<string, readonly [at: number, tries: number]> {
    try {
      const all = JSON.parse(this.persistence.meta(RELATIONS_WAITING_KEY) ?? "{}") as Record<string, unknown>;
      return new Map(Object.entries(all).flatMap(([id, v]) => (Array.isArray(v) && typeof v[0] === "number" && typeof v[1] === "number" ? [[id, [v[0], v[1]]] as const] : [])));
    } catch { return new Map(); }
  }

  private saveLinked(rows: Iterable<readonly [string, readonly [number, number]]>) {
    const all = [...new Map(rows)].slice(-RELATIONS_WAITING_MAX);
    this.persistence.setMeta(RELATIONS_WAITING_KEY, all.length > 0 ? JSON.stringify(Object.fromEntries(all)) : undefined);
  }

  /** Nach dem Pull: Beide Seiten einer two-way-Relation zeigen aufeinander, auch wenn zwei Geräte zugleich verknüpft haben. */
  private tidyRelations() {
    const rows = this.linkedRows();
    if (rows.size === 0) return;
    const now = this.deviceClock(), kept = [...rows].filter(([, [at]]) => Math.abs(now - at) < RELATIONS_WAITING_MS);
    const changed = new Set(agreeRelations(this.store, kept.map(([id]) => id), new Set(kept.flatMap(([id, [, tries]]) => (tries < RELATIONS_TRIES ? [] : [id])))));
    if (changed.size > 0 || kept.length < rows.size) this.saveLinked(kept.map(([id, [at, tries]]) => [id, [at, tries + (changed.has(id) ? 1 : 0)]] as const));
  }

  /**
   * Nach dem Pull: Blöcke ohne Elternteil in den Papierkorb, Kreise auflösen. Beides geht als Änderung an alle Geräte,
   * darum nur mit vollständigem Stand: Kann diese Version etwas nicht lesen (z. B. Einträge einer neueren), ist das
   * fehlende Elternteil vielleicht genau das. Dann warten die Blöcke, bis alles gelesen ist.
   */
  private tidyTree(arrived: readonly string[]) {
    const log = this.opts.log;
    const incomplete = this.persistence.meta(FULL_PULL_OWED_KEY) === "1" || this.skippedRanges().length > 0;
    const before = this.persistence.meta(ORPHANS_WAITING_KEY);
    const orphans = orphanedBlocks(this.store, [...this.waitingOrphans(), ...arrived]);
    const wait = new Set(orphans.filter((id) => {
      if (incomplete) return true;
      // Das Elternteil liegt auf diesem Gerät, nur kann diese Version es nicht lesen.
      const r = this.store.record(keyOf("block", id));
      const key = r && parentKey(r);
      const e = key && this.persistence.change(key);
      return !!e && !e.deleted;
    }));
    const dropped = this.dropPurged(orphans.filter((id) => !wait.has(id)));
    const rescued = rescueOrphans(this.store, orphans.filter((id) => !wait.has(id)));
    // Erst aufräumen, dann vergessen: nach einem Abbruch dazwischen wird höchstens zu viel angesehen.
    const after = wait.size > 0 ? JSON.stringify([...wait]) : undefined;
    if (after !== before) {
      this.persistence.setMeta(ORPHANS_WAITING_KEY, after);
      if (after) log?.("warning", `Sync: ${wait.size} block${wait.size === 1 ? " is" : "s are"} waiting for a parent this version can't read`);
    }
    if (!incomplete && this.persistence.meta(CATCH_UP_KEY) !== undefined) this.persistence.setMeta(CATCH_UP_KEY, undefined);
    if (dropped > 0) log?.("info", `Sync: removed ${dropped} block${dropped === 1 ? "" : "s"} of pages deleted here before their content arrived`);
    if (rescued.length > 0) log?.("warning", `Sync: recovered ${rescued.length} orphaned block${rescued.length === 1 ? "" : "s"} into the Trash`);
    if (incomplete) {
      this.cyclesChecked = false;
      return;
    }
    // Erst jetzt, mit allen Seiten der Runde: ein Teil eines Kreises kann in einer späteren Pull-Seite aufgelöst sein.
    // Einmal je Sitzung über alles, damit auch Kreise aus der Zeit vor dieser Regel verschwinden.
    const apart = breakCycles(this.store, this.cyclesChecked ? arrived : [...arrived, ...nestedPages(this.store)]);
    this.cyclesChecked = true;
    if (apart.length > 0) log?.("warning", `Sync: moved ${apart.length} page${apart.length === 1 ? "" : "s"} back to the top level (two devices had moved pages into each other)`);
  }

  /**
   * `pushed` und `pulled` zählen im Change-Log dieses Geräts bzw. dieses einen Servers. Mit den Cursorn eines anderen
   * Servers würde Eigenes nie gepusht, Fremdes übersprungen – oder ein Voll-Pull löschte, was nur dieses Gerät hat.
   * Darum gehört die Datei zu einer Adresse (`SERVER_KEY`). Eine andere Adresse hat `syncOnce` schon abgewiesen; hier
   * bleibt der Fall „gleiche Adresse, aber der Server liegt hinter dem Cursor“ (aus einer Sicherung zurückgespielt,
   * neu aufgesetzt). Beides führt zusammen, was zwei Stände waren, und überträgt den lokalen Stand an einen Server,
   * der ihn so nicht hatte – das entscheidet der Nutzer (`approveServerChange`), nie der Client von selbst.
   * Eine Datei ohne Eintrag (erste Verbindung, Datei von vor dieser Regel) übernimmt die Adresse, die Cursor bleiben.
   */
  private bindCursors(info: ServerInfo | undefined) {
    const bound = this.persistence.meta(SERVER_KEY);
    const consent = this.persistence.meta(SERVER_CONSENT_KEY);
    const pulled = this.persistence.metaInt(PULLED_KEY);
    const seq = info?.seq;
    const top = typeof seq === "number" && Number.isSafeInteger(seq) && seq >= 0 ? Math.max(seq, typeof info?.oldestSeq === "number" ? info.oldestSeq : 0) : undefined;
    const waiting = this.persistence.meta(RESTORE_PENDING_KEY) === this.baseURL;
    if (waiting && top === undefined) {
      if (consent === this.baseURL) throw new Error("Cannot verify the restored server. Retrying when server information is available.");
      throw this.pause({ from: this.baseURL, to: this.baseURL, reason: "behind" });
    }
    const restored = info?.restored === true && this.history() !== undefined;
    if (waiting && top !== undefined && top >= pulled && !restored) this.persistence.setMeta(RESTORE_PENDING_KEY, undefined);
    if (top !== undefined && (pulled > top || restored)) {
      if (!waiting && consent !== this.baseURL) this.persistence.setMeta(RESTORE_PENDING_KEY, this.baseURL);
      if (consent !== this.baseURL) throw this.pause({ ...(bound === undefined ? {} : { from: bound }), to: this.baseURL, reason: "behind" });
      this.opts.log?.("warning", `Sync: the server ${restored ? "was restored from a backup" : "is behind this device"} (server at ${top}, this device at ${pulled}); confirmed, syncing everything again`);
      this.startOver(bound === this.baseURL);
    } else if (consent !== undefined) {
      // Eine Zustimmung, die nicht gebraucht wurde, erlaubt keinen späteren Wechsel.
      this.persistence.setMeta(SERVER_CONSENT_KEY, undefined);
    }
    if (bound !== this.baseURL) {
      // Erste Verbindung (oder die vorige Adresse hat nie etwas ausgetauscht, siehe `pendingServerChange`): Die Datei
      // gehört ab jetzt zu dieser Adresse. Gebunden wird erst, wenn der Server geantwortet hat.
      if (!info) return;
      this.persistence.setMetas({ ...(bound !== undefined ? Object.fromEntries(SERVER_CURSOR_KEYS.map((key) => [key, undefined])) : {}), [SERVER_KEY]: this.baseURL });
    }
    this.boot = typeof info?.boot === "string" ? info.boot : undefined;
    if (this.serverChange) {
      this.serverChange = undefined;
      this.opts.onServerChange?.(undefined);
    }
  }

  private noteRefused(key: RecordKeyString) {
    this.refused.set(key, { seq: this.persistence.change(key)?.seq, boot: this.boot, at: Date.now(), tries: (this.refused.get(key)?.tries ?? 0) + 1 });
  }

  /** Nach der Zustimmung: Cursor zurück auf Anfang, und der ganze Stand dieses Geräts geht einmal hinaus. */
  private startOver(restored = false) {
    this.unseen.clear();
    this.known.clear();
    this.unsure.clear();
    // Alles oder nichts, samt Adresse: Mit Cursorn auf 0, aber noch der alten Adresse sähe die Datei nach einem Abbruch
    // wie eine erste Verbindung aus, und die Vormerkung ginge verloren.
    const start = {
      ...Object.fromEntries(SERVER_CURSOR_KEYS.map((key) => [key, undefined])),
      [PUSH_ALL_KEY]: String(this.persistence.maxSeq()),
      [FILES_OWED_KEY]: "1",
      [SERVER_KEY]: this.baseURL,
    };
    // Derselbe Server mit einem älteren Stand: Was zuletzt gemeinsam war, wissen die Geräte noch
    if (restored) this.persistence.keepRestored(start);
    else this.persistence.clearBases(start);
    this.gone.load();
  }

  /** Der letzte Neustart des Servers, den dieses Gerät bemerkt hat. */
  private restart: { boot: string; at: number } | undefined;

  /** Kennung des Serverstarts, die `info` in dieser Runde genannt hat. */
  private boot: string | undefined;

  private history(): { boot: string; seq: number } | undefined {
    const text = this.persistence.meta(HISTORY_KEY);
    try {
      const h = JSON.parse(text ?? "null") as { boot?: unknown; seq?: unknown } | null;
      return typeof h?.boot === "string" && Number.isSafeInteger(h.seq) ? { boot: h.boot, seq: h.seq as number } : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * Eine Antwort von einem anderen Serverstart als dem, den `info` in dieser Runde geprüft hat, ändert hier nichts: Der
   * Server lief vielleicht mit einer Sicherung wieder an, und ein Voll-Pull löschte, was sie noch nicht kennt. Die
   * nächste Runde (sofort) prüft ihn neu.
   */
  private checkBoot(boot: unknown) {
    // Auch eine Antwort ohne Kennung zählt: Wer sie in `info` nennt, nennt sie auf Wunsch immer.
    if (this.boot === undefined || boot === this.boot) return;
    this.rerun = true;
    throw new Error("The sync server restarted during the sync. Trying again.");
  }

  /**
   * Der weitergerückte Punkt als Meta-Eintrag (leer: nichts Neues), zum Speichern mit `setMetas`. Nur, wenn die Antwort vom selben Serverstart kommt wie `info` in dieser Runde: startet der
   * Server mittendrin neu (vielleicht mit einer Sicherung), prüft ihn erst die nächste Runde gegen den alten Punkt.
   */
  private seenHistory(boot: unknown, seq: unknown): Record<string, string> {
    if (typeof boot !== "string" || boot !== this.boot || !Number.isSafeInteger(seq)) return {};
    const known = this.history();
    const at = Math.max(seq as number, known?.seq ?? 0);
    return known?.boot !== boot || known.seq !== at ? { [HISTORY_KEY]: JSON.stringify({ boot, seq: at }) } : {};
  }

  private pause(change: ServerChange): SyncServerChangeError {
    const known = this.serverChange;
    this.serverChange = change;
    if (!known || known.reason !== change.reason || known.from !== change.from || known.to !== change.to) {
      this.opts.log?.("warning", `Sync: ${change.reason === "address" ? "the sync server changed" : "the server is behind this device"}; waiting for confirmation before anything is sent`);
      this.opts.onServerChange?.(change);
    }
    return new SyncServerChangeError(change);
  }

  /**
   * Der Nutzer stimmt zu, dass der lokale Stand an den Server dieser Sitzung geht (siehe `approveServerChange`). Die
   * nächste Runde führt zusammen; sie startet nicht von selbst.
   */
  approveServerChange() {
    approveServerChange(this.persistence, this.baseURL);
  }

  /**
   * Schützt eine lokale, ungepushte Zeile, die diese Version nicht lesen kann, vor dem Stand des Servers: `newer`,
   * wenn ihr Stempel neuer ist als der ankommende; `unknown`, wenn sich das nicht entscheiden lässt (dann bleibt sie
   * ebenfalls – ersetzt werden kann sie später immer noch, zurückholen ließe sie sich nicht). `undefined`: kein Schutz
   * nötig (lesbar, schon gepusht, gelöscht, oder der Server ist neuer und gewinnt wie zwischen zwei Geräten).
   */
  private heldBack(key: RecordKeyString, incoming: Stamp | undefined): "newer" | "unknown" | undefined {
    if (this.store.record(key)) return undefined;
    const e = this.persistence.change(key);
    // Auch was nach einem Serverwechsel noch von einem früheren Server hinausgehen soll (`PUSH_ALL_LATE_KEY`).
    const owed = e && (e.local || (!e.derived && e.seq <= this.persistence.metaInt(PUSH_ALL_LATE_KEY)));
    if (!owed || e.deleted) return undefined;
    const row = this.persistence.rawStamp(key);
    if (!row) return undefined;
    if (!row.stamp || !incoming) return "unknown";
    return compareStamps(row.stamp, incoming) > 0 ? "newer" : undefined;
  }

  private waitingOrphans(): string[] {
    const v = this.listMeta(ORPHANS_WAITING_KEY);
    return v.filter((id): id is string => typeof id === "string");
  }

  /**
   * Eine gemerkte Liste. Lässt sich die Datei nicht lesen, wirft es (die Runde endet, die Liste bleibt); nur ein Wert,
   * der keine Liste ist, gilt als leer.
   */
  private listMeta(key: string): unknown[] {
    const text = this.persistence.meta(key);
    try {
      const v = JSON.parse(text ?? "[]") as unknown;
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  }

  private skippedRanges(): SkippedRange[] {
    const ok = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
    return mergeRanges((this.listMeta(PULL_SKIPPED_KEY) as Partial<SkippedRange>[]).filter((r): r is SkippedRange => !!r && ok(r.after) && ok(r.next) && r.next > r.after));
  }

  private saveSkipped(ranges: SkippedRange[]) {
    const merged = mergeRanges(ranges);
    this.persistence.setMeta(PULL_SKIPPED_KEY, merged.length > 0 ? JSON.stringify(merged) : undefined);
  }

  private deferredKeys(): RecordKeyString[] {
    return this.listMeta(PUSH_DEFERRED_KEY).filter((k): k is RecordKeyString => typeof k === "string" && k.includes(":"));
  }

  private saveDeferred(keys: RecordKeyString[]) {
    const unique = [...new Set(keys)];
    if (unique.length > PUSH_DEFERRED_MAX) {
      throw new Error(`Sync paused: more than ${PUSH_DEFERRED_MAX} unreadable local changes. Update Based before continuing.`);
    }
    this.persistence.setMeta(PUSH_DEFERRED_KEY, unique.length > 0 ? JSON.stringify(unique) : undefined);
  }

  /**
   * /sync/v2/info; `undefined`, wenn die Anfrage scheitert (dann gilt: nichts kompaktiert, keine Zusatzfähigkeiten). Hat
   * dieses Gerät schon einen Punkt im Verlauf des Servers gesehen (`HISTORY_KEY`), endet die Runde stattdessen: Rückten
   * die Cursor ohne diese Auskunft vor, bliebe der Punkt zurück, und eine später zurückgespielte Sicherung fiele nicht auf.
   */
  private async serverInfo(epoch: number, signal: AbortSignal): Promise<ServerInfo | undefined> {
    const seen = this.history();
    try {
      const info = await this.request<ServerInfo | null>("GET", `sync/v2/info${seen ? `?boot=${encodeURIComponent(seen.boot)}&at=${seen.seq}` : ""}`, undefined, signal, false, epoch);
      if (info && typeof info === "object") return info;
      if (seen) throw new Error("sync/v2/info: reply is not an object");
      return undefined;
    } catch (e) {
      // 409/426: Server oder Client brauchen eine andere Version. Schon beim ersten Kontakt vor dem Push anhalten.
      if (seen || e instanceof SyncStoppedError || (e instanceof SyncHTTPError && (e.status === 409 || e.status === 426))) throw e;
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
    this.rerun = false;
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
        // Solange ein Serverwechsel auf Zustimmung wartet, bekommt der Server auch keine Warte-Anfrage.
        if (this.serverChange || pendingServerChange(this.persistence, this.baseURL)) {
          await new Promise((res) => setTimeout(res, 5_000));
          continue;
        }
        const pulled = this.persistence.metaInt(PULLED_KEY);
        const started = Date.now();
        const r = await this.request<{ seq: number }>("GET", `sync/v2/wait?after=${pulled}&timeout=${timeoutSeconds}`, undefined, this.waitAbort.signal, false, epoch, timeoutSeconds * 1000);
        // Meist meldet sich hier der eigene Push: die laufende Runde holt ihn schon ab, noch eine wäre umsonst.
        if (r.seq > this.persistence.metaInt(PULLED_KEY) && this.syncing) {
          await this.syncing;
          if (this.stopped || epoch !== this.epoch) return;
        }
        const behind = r.seq > this.persistence.metaInt(PULLED_KEY);
        if (behind) await this.syncNow();
        // Die Runde scheitert, der Server meldet aber weiter Neues (z. B. seine Platte ist voll): mit Abstand, nicht ohne Pause.
        if (behind && this.lastError !== undefined && r.seq > this.persistence.metaInt(PULLED_KEY)) throw new Error(this.lastError);
        backoff = 2_000;
        // Ein Server/Proxy, der sofort ohne Änderung antwortet, darf keine Endlosschleife auslösen.
        if (r.seq <= pulled && Date.now() - started < 1_000) await new Promise((res) => setTimeout(res, 1_000));
      } catch {
        if (this.stopped || epoch !== this.epoch) return;
        const recovered = this.waitAbort.signal;
        await new Promise<void>((res) => {
          if (recovered.aborted) return res();
          const timer = setTimeout(res, backoff);
          recovered.addEventListener("abort", () => { clearTimeout(timer); res(); }, { once: true });
        });
        backoff = recovered.aborted ? 2_000 : Math.min(backoff * 2, 60_000);
      }
    }
  }
}
