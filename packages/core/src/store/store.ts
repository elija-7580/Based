// BSD-171 (Phase 1, Teil 2): der Datenspeicher des TS-Kerns, portiert aus BasedCore Store/WorkspaceStore.swift.
// Transaktionen mit Undo/Redo (prüft Remote-Änderungen, BSD-27), Last-Writer-Wins-Merge mit gestempelten
// Tombstones (ADR 0002, BSD-24) und einer austauschbaren Persistenz. Verifiziert über fixtures/merge und
// fixtures/undo-remote. Kein UI, keine Plattform-APIs.
import { withCalendarDays } from "../model/calendar-day.js";
import { canonicalEqual, cloneRecord } from "../json.js";
import { compareStamps, StampClock, ZERO_STAMP, type Stamp } from "../hlc.js";
import { keyBetween, keysBetween } from "../sortkeys.js";
import type { Work } from "../backup/steps.js";
import { diffProperties } from "../model/property-records.js";
import { differentColumns, type Actor } from "../model/provenance.js";
import { applyProvenance } from "./provenance-ops.js";
import { mergeBlockEdit } from "./merge-edit.js";
import { keepingLinks, replacedRelation, singleRelations } from "./relations.js";
import type { Block, Database, DatabaseView, PropertyRecord, PropertySchema, PropertyValue, RecordKind, WireRecord, Workspace } from "../model/records.js";

export type RecordKeyString = `${RecordKind}:${string}`;
export const keyOf = (kind: RecordKind, id: string): RecordKeyString => `${kind}:${id}`;
export const recordKey = (r: WireRecord): RecordKeyString => keyOf(r.kind, r.data.id);
export function parseKey(key: RecordKeyString): { kind: RecordKind; id: string } {
  const i = key.indexOf(":");
  return { kind: key.slice(0, i) as RecordKind, id: key.slice(i + 1) };
}

export const WORKSPACE_ID = "workspace";

/** Swift `Date` = Sekunden seit 2001-01-01. */
const swiftNow = () => (Date.now() - 978_307_200_000) / 1000;

/**
 * Läuft nach jedem Remote-Merge (Swift: am Ende von `applyRemote`). BSD-123: database-ops.ts repariert dort doppelte
 * ID-Nummern; als Liste, damit store.ts nicht von den Datenbank-Operationen abhängt.
 */
export const afterRemoteMerge: ((store: WorkspaceStore, records: readonly WireRecord[]) => void)[] = [];

/**
 * `derived`: lokal geschrieben, aber aus einem Y.Doc abgeleitet, das über `/collab` abgeglichen wird (BSD-220). Wird
 * gespeichert und angezeigt, aber nicht gepusht – der Server schreibt dieselben Records aus dem Y.Doc selbst.
 */
export type ChangeOrigin = "local" | "undo" | "redo" | "remote" | "load" | "import" | "derived";
const isLocalWrite = (o: ChangeOrigin) => o === "local" || o === "undo" || o === "redo" || o === "import";

/** Speicher unter dem Store (SQLite auf dem Gerät, Speicher in Tests). */
export interface Persistence {
  loadAll(): WireRecord[];
  /** `derived` (BSD-220): lokal, aber nicht pushen (siehe ChangeOrigin); `local` ist dann `false`. */
  write(upserts: WireRecord[], deletions: RecordKeyString[], tombstones: Map<RecordKeyString, Stamp>, local: boolean, derived?: boolean): void;
  /** Stempel der Löschung, falls der Record hier gelöscht wurde (und die Löschung einen Stempel hatte). */
  tombstone(key: RecordKeyString): Stamp | undefined;
  /**
   * Eine spätere Löschung von etwas, das hier schon fehlt: der neuere Zeitpunkt gilt. `unknown`: auch für Records, von
   * denen dieser Speicher nichts weiß, eine Löschung eintragen. Vorhandene Zeilen (auch unlesbare) bleiben unberührt.
   */
  raiseTombstones?(stamps: ReadonlyMap<RecordKeyString, Stamp>, unknown: boolean): void;
  /**
   * Der neueste Stempel aller gespeicherten Löschungen, höchstens `maxMillis` (siehe `LazyPersistence.clockFloor`). Die
   * Uhr setzt auch dahinter fort: Was unter derselben ID neu entsteht, verlöre sonst gegen die ältere Löschung.
   */
  deletionFloor?(maxMillis: number): Stamp | undefined;
  /** Schreibt eine Probe; wirft, wenn die Datenbank nicht beschreibbar ist (für `retryWrites`). */
  checkWritable?(): void;
  /** ADR 0017 Stufe B: Laden nach Bedarf. Fehlt es, lädt der Store immer alles. */
  lazy?: LazyPersistence;
}

/**
 * ADR 0017 Stufe B: Lesen in Teilen. Der Store hält dann das Gerüst (alles außer Inhaltsblöcken) im Speicher und
 * holt Inhaltsblöcke, wenn jemand nach ihnen fragt. Alle Aufrufe sind synchron (SQLite im Worker, in Node, nativ).
 */
export interface LazyPersistence {
  /** Alle Nicht-Block-Records und alle Gerüst-Blöcke (`isSkeletonBlock`). Darf werfen – dann lädt der Store alles. */
  loadSkeleton(): WireRecord[];
  /** Blöcke nach ID; unbekannte fehlen im Ergebnis. */
  loadBlocks(ids: readonly string[]): Block[];
  /** Alle Blöcke mit einem dieser Eltern (`w`, `b:<id>`, `d:<id>`) – je Elternteil vollständig. */
  loadChildren(parents: readonly string[]): Block[];
  /** Alle Blöcke, deren ID `skip` nicht kennt (der Rest, wenn doch alles gebraucht wird). */
  loadRemaining(skip: (id: string) => boolean): Block[];
  /**
   * Wie `loadRemaining`, aber nur das nächste Stück hinter `after` (zuerst 0), etwa `limit` Zeilen; `next` ist die
   * Stelle für den nächsten Aufruf, am Ende fehlt es. Was zwischen den Aufrufen geschrieben wird, liegt im Speicher.
   */
  loadRemainingChunk?(after: number, limit: number, skip: (id: string) => boolean): { blocks: Block[]; next: number | undefined };
  /** Zahl der gespeicherten Blöcke. */
  countBlocks(): number;
  /**
   * Der neueste Stempel aller gespeicherten Records. Ein voll geladener Store sieht ihn beim Laden; hier setzt die
   * Uhr damit hinter Inhalt fort, der noch nicht im Speicher liegt (zurückgestellte Systemuhr). Stempel nach
   * `maxMillis` zählen nicht – die Uhr nimmt sie auch beim Laden nicht an (`StampClock.maxDrift`).
   */
  clockFloor(maxMillis: number): Stamp | undefined;
  /**
   * Alle gespeicherten Blöcke, deren JSON einen der Texte enthält, der Reihe nach durchreichen – ohne sie im
   * Speicher zu behalten. Für abgeleitete Indizes (Links), die nur wenige Blöcke betreffen. Leere Liste = alle
   * Blöcke. `ignoreCase`: Groß/Klein von ASCII-Buchstaben zählt nicht.
   */
  scanBlocks(containing: readonly string[], each: (b: Block) => void, opts?: { ignoreCase?: boolean }): void;
  /** Wie `scanBlocks`, aber nur das nächste Stück hinter `after` (zuerst 0), etwa `limit` Zeilen; am Ende fehlt `next`. */
  scanBlocksChunk?(after: number, limit: number, containing: readonly string[], opts?: { ignoreCase?: boolean }): { blocks: Block[]; next: number | undefined };
}

/** So viele Blöcke sieht ein Stück von `scanSteps` an. */
const SCAN_ROWS = 512;

/**
 * Gerüst-Blöcke bleiben immer im Speicher: alles mit eigenem Titel (Seiten, Datenbanken, Zeilen) und alles im
 * Papierkorb. Seitenleiste, Titel, Papierkorb, Quick Find nach Titel und Links brauchen nur sie. Die SQL-Fassung
 * steht in `packages/sync/src/persistence.ts` (`SKELETON_SQL`); ein Test hält beide gleich.
 */
export const SKELETON_TYPES = ["page", "databasePage", "databaseInline"] as const;
const skeletonTypes: ReadonlySet<string> = new Set(SKELETON_TYPES);
export const isSkeletonBlock = (b: Block): boolean => skeletonTypes.has(b.type) || b.trashedAt !== undefined;

export class MemoryPersistence implements Persistence {
  private records = new Map<RecordKeyString, WireRecord>();
  private tombs = new Map<RecordKeyString, Stamp | undefined>();
  constructor(initial: WireRecord[] = []) {
    for (const r of initial) this.records.set(recordKey(r), cloneRecord(r));
  }
  loadAll(): WireRecord[] {
    return [...this.records.values()].map((r) => cloneRecord(r));
  }
  write(upserts: WireRecord[], deletions: RecordKeyString[], tombstones: Map<RecordKeyString, Stamp>): void {
    for (const r of upserts) {
      const k = recordKey(r);
      this.records.set(k, cloneRecord(r));
      this.tombs.delete(k);
    }
    for (const k of deletions) {
      this.records.delete(k);
      this.tombs.set(k, tombstones.get(k));
    }
  }
  tombstone(key: RecordKeyString): Stamp | undefined {
    return this.tombs.get(key);
  }
  raiseTombstones(stamps: ReadonlyMap<RecordKeyString, Stamp>, unknown: boolean): void {
    for (const [k, s] of stamps) {
      if (this.records.has(k) || (!unknown && !this.tombs.has(k))) continue;
      const old = this.tombs.get(k);
      if (!old || compareStamps(s, old) > 0) this.tombs.set(k, s);
    }
  }
  deletionFloor(maxMillis: number): Stamp | undefined {
    let max: Stamp | undefined;
    for (const s of this.tombs.values()) if (s && s.millis <= maxMillis && (!max || compareStamps(s, max) > 0)) max = s;
    return max;
  }
  private *storedBlocks(): Iterable<Block> {
    for (const r of this.records.values()) if (r.kind === "block") yield r.data;
  }
  /** Laden nach Bedarf über denselben Speicher (für Tests des Stores ohne SQLite). */
  readonly lazy: LazyPersistence = {
    loadSkeleton: () => [...this.records.values()].filter((r) => r.kind !== "block" || isSkeletonBlock(r.data)).map((r) => cloneRecord(r)),
    loadBlocks: (ids) => ids.flatMap((id) => { const r = this.records.get(keyOf("block", id)); return r?.kind === "block" ? [cloneRecord(r.data)] : []; }),
    loadChildren: (parents) => { const set = new Set(parents); return [...this.storedBlocks()].filter((b) => set.has(b.parent)).map((b) => cloneRecord(b)); },
    loadRemaining: (skip) => [...this.storedBlocks()].filter((b) => !skip(b.id)).map((b) => cloneRecord(b)),
    // In einem Zug (Tests): die Reihenfolge der Einträge ist hier keine feste Stelle, an der es weitergehen könnte.
    loadRemainingChunk: (_after, _limit, skip) => ({ blocks: this.lazy.loadRemaining(skip), next: undefined }),
    countBlocks: () => { let n = 0; for (const _ of this.storedBlocks()) n += 1; return n; },
    scanBlocks: (containing, each, opts) => {
      const fold = (s: string) => (opts?.ignoreCase ? s.toLowerCase() : s);
      const needles = containing.map(fold);
      for (const b of this.storedBlocks()) { const json = fold(JSON.stringify(b)); if (needles.length === 0 || needles.some((c) => json.includes(c))) each(cloneRecord(b)); }
    },
    clockFloor: (maxMillis) => {
      let max: Stamp | undefined;
      for (const r of this.records.values()) { const s = r.data.stamp as Stamp | undefined; if (s && s.millis <= maxMillis && (!max || compareStamps(s, max) > 0)) max = s; }
      return max;
    },
  };
}

/** Schreiben auf die Platte ist gescheitert: der Store ist schreibgeschützt, bis `retryWrites()` klappt. */
export interface WriteFailure {
  message: string;
  /** Swift-Datum (Sekunden seit 2001). */
  since: number;
  /** Änderungen, die seitdem abgewiesen wurden. */
  rejected: number;
}

/** Der Store nimmt keine Änderungen an, weil das Speichern gescheitert ist (nie stiller RAM-Fallback). */
export class StoreReadOnlyError extends Error {
  constructor(message: string) {
    super(`read-only: ${message}`);
    this.name = "StoreReadOnlyError";
  }
}

/** Eine gespeicherte Transaktion (für UI und Sync-Client). */
export interface StoreChange {
  keys: RecordKeyString[];
  origin: ChangeOrigin;
  /**
   * BSD-30: Schlüssel in `keys`, die nur zur Benachrichtigung dabei sind – die Datenbank einer geänderten Property.
   * Ihr eigener Record wurde nicht geschrieben; wer Records weiterreicht (Replik, Sync), überspringt sie.
   */
  notified?: RecordKeyString[];
  /** Name der Transaktion (z. B. „New block“, beim Undo der des rückgängig gemachten Schritts) – für die Diagnose. */
  name?: string;
  /**
   * Blöcke aus `keys`, die den Elternteil gewechselt haben (ADR 0017 Stufe B: wer die Struktur verfolgt, muss dafür
   * nicht mehr die Eltern aller Blöcke im Speicher halten). Fehlt, wenn keiner umgezogen ist.
   */
  moved?: RecordKeyString[];
  /** Keys of newly inserted blocks in this transaction, including offline uploads. */
  created?: ReadonlySet<RecordKeyString>;
  /** Der Stand vor dieser Transaktion, je angefasstem Record. */
  before?: ReadonlyMap<RecordKeyString, WireRecord | undefined>;
}

export interface RemoteMergeResult {
  /** Lokal neuer als das Angekommene: der Sender soll die lokale Version nehmen. */
  stale: RecordKeyString[];
  /** Angekommen, aber von einem neueren lokalen Tombstone geschlagen (bleibt gelöscht). */
  tombstoned: Map<RecordKeyString, Stamp>;
}

export interface UndoOutcome {
  name: string | null;
  applied: number;
  skipped: number;
  droppedSteps: number;
}

type Snapshot = WireRecord | undefined;
interface UndoEntry {
  /** Laufende Nummer des Schritts (für `undoStep`). */
  seq: number;
  name: string;
  before: Map<RecordKeyString, Snapshot>;
  after: Map<RecordKeyString, Snapshot>;
  coalesceKey: string | undefined;
  time: number;
}

const same = canonicalEqual;
const stampOf = (r: WireRecord): Stamp => (r.data.stamp as Stamp | undefined) ?? ZERO_STAMP;

/** Änderungen innerhalb einer Transaktion. */
export class Tx {
  readonly before = new Map<RecordKeyString, Snapshot>();
  readonly order: RecordKeyString[] = [];
  preserveTimestamps = false;
  readonly tombstoneStamps = new Map<RecordKeyString, Stamp>();
  readonly forced = new Set<RecordKeyString>();
  /**
   * BSD-30: Die Records dieser Transaktion tragen schon ihre Stempel (Sync, Import, Editor-Replik). Eine Datenbank
   * im alten Format (Properties im Record) wird dann je Property nach Last-Writer-Wins eingearbeitet statt blind.
   */
  lww = false;
  /**
   * @internal Viele Einträge auf einmal (Sync, Undo): Kinderlisten erst am Ende umsortieren statt je Eintrag. Nur für
   * Transaktionen des Stores selbst – fremder Code darf sich auf die sofort aktuelle Liste von `children` verlassen.
   */
  batch = false;
  /** @internal Gespeichert: ab hier wird nichts mehr zurückgedreht. */
  committed = false;

  constructor(private readonly store: WorkspaceStore) {}

  /**
   * Eine innere Transaktion (siehe `WorkspaceStore.atomic`) in diese aufnehmen: Der Stand „vorher“ bleibt der dieser
   * Transaktion, wo sie den Record schon angefasst hat – sonst der der inneren.
   */
  absorb(child: Tx) {
    for (const key of child.order) {
      if (!this.before.has(key)) {
        this.before.set(key, child.before.get(key));
        this.order.push(key);
      }
    }
    for (const [k, s] of child.tombstoneStamps) this.tombstoneStamps.set(k, s);
    for (const k of child.forced) this.forced.add(k);
    if (child.preserveTimestamps) this.preserveTimestamps = true;
  }

  private touch(key: RecordKeyString) {
    if (!this.before.has(key)) {
      this.before.set(key, this.store.record(key));
      this.order.push(key);
    }
  }
  block(id: string): Block | undefined {
    return this.store.blocks.get(id);
  }
  put(r: WireRecord) {
    // BSD-30: Wer eine Datenbank mit ihrer Property-Liste schreibt (alle Aufrufer, Importe, alte Archive), bekommt
    // sie in Kern + Property-Records zerlegt. Nur ein Record mit leerer Liste ist schon der Kern.
    if (r.kind === "database" && this.store.propertyRecords && r.data.properties.length > 0) {
      const ids = new Set(r.data.properties.map((p) => p.id));
      if (ids.size === r.data.properties.length) return this.putDatabaseWithProperties(r.data);
      // Zwei Properties mit derselben ID lassen sich nicht aufteilen, ohne eine zu verlieren. Eine Datenbank, die
      // so gespeichert ist, bleibt im alten Format; in eine schon aufgeteilte darf so etwas nicht hineingeschrieben werden.
      if (this.store.propertyRecordsOf(r.data.id).length > 0) throw new Error(`BSD-30: database ${r.data.id} would get two properties with the same id`);
    }
    this.putRaw(r);
  }
  private putRaw(r: WireRecord) {
    this.touch(recordKey(r));
    this.store._set(cloneRecord(r), this.deferring);
  }
  private get deferring(): boolean {
    return this.batch && this.order.length > 32;
  }
  /** @internal Wie `put`, wenn der Aufrufer Schlüssel und jetzigen Stand (`local`) schon nachgeschlagen hat. */
  putKnown(key: RecordKeyString, r: WireRecord, local: Snapshot) {
    if (r.kind === "database") return this.put(r);
    if (!this.before.has(key)) {
      this.before.set(key, local);
      this.order.push(key);
    }
    this.store._set(cloneRecord(r), this.deferring);
  }
  remove(key: RecordKeyString) {
    if (!this.store.record(key)) return;
    // BSD-30: eine Datenbank nimmt lokal ihre Property-Records mit (vom Sync kommen deren Löschungen einzeln)
    if (this.store.propertyRecords && !this.lww && key.startsWith("database:")) {
      for (const p of this.store.propertyRecordsOf(parseKey(key).id)) this.removeRaw(keyOf("property", p.id));
    }
    this.removeRaw(key);
  }
  private removeRaw(key: RecordKeyString) {
    if (!this.store.record(key)) return;
    this.touch(key);
    this.store._remove(key, this.order.length > 32);
  }

  /**
   * BSD-30 (ADR 0014): Datenbank mit Property-Liste → Kern + Property-Records. Geschrieben wird nur, was sich
   * geändert oder bewegt hat; der Kern nur, wenn sich an ihm etwas geändert hat (das erkennt `commit`).
   */
  private putDatabaseWithProperties(db: Database) {
    const store = this.store;
    const key = keyOf("database", db.id);
    const stored = store.record(key) as { kind: "database"; data: Database & { legacyProperties?: PropertySchema[] } } | undefined;
    // Stand vor der Umstellung (Properties noch im gespeicherten Record): die alte Liste einfrieren – der Rückweg.
    const migrating = stored !== undefined && stored.data.properties.length > 0;
    const diff = diffProperties(db.id, store.propertyRecordsOf(db.id), db.properties, db.stamp);
    for (const rec of diff.upserts) {
      const k = keyOf("property", rec.id);
      if (this.lww) {
        const old = store.properties.get(rec.id);
        if (old && compareStamps(old.stamp, rec.stamp) >= 0) continue;
        const ts = old ? undefined : store.persistence?.tombstone(k);
        if (ts && compareStamps(ts, rec.stamp) >= 0) continue;
      }
      this.putRaw({ kind: "property", data: rec });
    }
    for (const id of diff.removed) {
      const k = keyOf("property", id);
      if (this.lww) {
        const old = store.properties.get(id);
        if (old && compareStamps(old.stamp, db.stamp) > 0) continue;
        this.tombstoneStamps.set(k, db.stamp);
      }
      this.removeRaw(k);
    }
    const core: Database & { legacyProperties?: PropertySchema[] } = { ...structuredClone(db), properties: [] };
    const frozen = migrating ? stored.data.properties : stored?.data.legacyProperties;
    if (frozen !== undefined) core.legacyProperties = structuredClone(frozen);
    else delete core.legacyProperties;
    this.putRaw({ kind: "database", data: core });
  }
  update(id: string, f: (b: Block) => void) {
    const b = this.store.blocks.get(id);
    if (!b) return;
    const copy = cloneRecord(b);
    f(copy);
    // BSD-604: `copy` gehört schon der Transaktion – nicht ein zweites Mal kopieren (wie putRaw, ohne cloneRecord)
    const r: WireRecord = { kind: "block", data: copy };
    this.touch(recordKey(r));
    this.store._set(r);
  }
  /** Nur die geänderte Zelle kopieren. Wie bei stamped bleiben die übrigen Werte unverändert. */
  setCell(id: string, propertyID: string, value: PropertyValue) {
    const b = this.store.blocks.get(id);
    if (!b) return;
    this.touch(keyOf("block", id));
    const values = { ...b.values, [propertyID]: cloneRecord(value) };
    this.store._set({ kind: "block", data: { ...b, values } });
  }
  restamp(key: RecordKeyString) {
    if (!this.store.record(key)) return;
    this.touch(key);
    this.forced.add(key);
  }
}

/** Was `BlockMap` vom Store braucht, solange nicht alles geladen ist. */
interface BlockSource {
  fault(id: string): Block | undefined;
  total(): number;
  everything(why: string): void;
}

/**
 * Die Blöcke des Stores. Mit „Laden nach Bedarf“ (ADR 0017 Stufe B) liegen nur Gerüst und Benutztes im Speicher;
 * die Karte verhält sich trotzdem wie der ganze Workspace: `get`/`has` holen einen fehlenden Block aus der Datei,
 * `size` zählt alle, und jeder Durchlauf (`values`, `keys`, `entries`, `forEach`, `for…of`) lädt zuerst den Rest.
 * Wer nur Seiten braucht, nimmt `WorkspaceStore.skeletonBlocks()` – das lädt nichts nach.
 */
export class BlockMap extends Map<string, Block> {
  /** @internal Gesetzt, solange nicht alles geladen ist. */
  source: BlockSource | undefined;
  /** Nur was im Speicher liegt – ohne Nachladen. */
  peek(id: string): Block | undefined {
    return super.get(id);
  }
  /** Nur was im Speicher liegt – ohne Nachladen. */
  loaded(): IterableIterator<Block> {
    return super.values();
  }
  get loadedSize(): number {
    return super.size;
  }
  override get(id: string): Block | undefined {
    const b = super.get(id);
    return b !== undefined || !this.source ? b : this.source.fault(id);
  }
  override has(id: string): boolean {
    return super.has(id) || (this.source !== undefined && this.source.fault(id) !== undefined);
  }
  override get size(): number {
    return this.source ? this.source.total() : super.size;
  }
  override values() {
    this.source?.everything("values");
    return super.values();
  }
  override keys() {
    this.source?.everything("keys");
    return super.keys();
  }
  override entries() {
    this.source?.everything("entries");
    return super.entries();
  }
  override forEach(fn: (value: Block, key: string, map: Map<string, Block>) => void, thisArg?: unknown): void {
    this.source?.everything("forEach");
    super.forEach(fn, thisArg);
  }
  override [Symbol.iterator]() {
    this.source?.everything("iterate");
    return super[Symbol.iterator]();
  }
}

export interface StoreOptions {
  persistence?: Persistence;
  node: string;
  /** Aktuelle Zeit als Swift-Datum (Sekunden seit 2001); für Tests austauschbar. */
  now?: () => number;
  userID?: string | null;
  /**
   * BSD-30 (ADR 0014): Properties als eigene Records. `databases` zeigt weiter Datenbanken mit ihrer Property-Liste
   * (aus Kern + Property-Records zusammengesetzt); gespeichert und gesynct werden Kern und Property-Records einzeln.
   * Beim Öffnen werden Datenbanken im alten Format umgestellt (deterministisch, siehe `splitDatabase`).
   */
  propertyRecords?: boolean;
  /**
   * Die Uhr setzt beim Laden hinter den gespeicherten Stempeln fort (Standard). Aus für Kopien, die mit der
   * Geräte-Kennung eines anderen Stores schreiben (Seitenreplik im Editor): zwei Uhren mit gleicher Kennung und gleichem
   * Startstand erzeugen sonst dieselben Stempel, und eine der beiden Änderungen verliert.
   */
  resumeClock?: boolean;
  /**
   * ADR 0017 Stufe B: nur das Gerüst laden, Inhaltsblöcke bei Bedarf (braucht `persistence.lazy`). Standard:
   * `WorkspaceStore.lazyByDefault`. Ohne dies lädt der Store wie bisher alles.
   */
  lazy?: boolean;
}

/** Geschwister nach (sk, id), wie `compareSiblings` – mit den Blöcken in der Hand, ohne sie je Vergleich nachzuschlagen. */
function sortedIDs(group: Block[]): string[] {
  if (group.length > 1) group.sort((a, b) => (a.sk !== b.sk ? (a.sk < b.sk ? -1 : 1) : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return group.map((b) => b.id);
}

// ref 877d0d31defd
export class WorkspaceStore {
  readonly blocks = new BlockMap();
  /**
   * ADR 0017 Stufe B: Vorgabe für Stores ohne ausdrückliche Angabe. BASED_LAZY_STORE=1 schaltet sie ein – so läuft
   * die Testsuite auch mit Laden nach Bedarf (ci/typecheck/run-ts.sh).
   */
  static lazyByDefault = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.BASED_LAZY_STORE === "1";
  /** Nur für die Testsuite (BASED_LAZY_STORE=1): auch eine leere Datei nach Bedarf öffnen, damit jeder Test den Weg nimmt. */
  static lazyEvenWhenEmpty = WorkspaceStore.lazyByDefault;
  /** Quelle für Laden nach Bedarf; `undefined`, sobald alles im Speicher liegt (dann verhält sich der Store wie immer). */
  private lazySource: LazyPersistence | undefined;
  /** Eltern, deren Kinder vollständig im Speicher und in `childIndex` sind. Eine Kinderliste ist ganz da oder gar nicht. */
  private loadedParents = new Set<string>();
  /** Blöcke im Speicher, deren Geschwister noch nicht geladen sind – je Elternteil. */
  private strays = new Map<string, Set<string>>();
  /** In dieser Sitzung entfernte Blöcke: nicht aus der Datei zurückholen (dort stehen sie bis zum Commit noch). */
  private gone = new Set<string>();
  private blockTotal = 0;
  private resume = true;
  /** Wie oft doch alles geladen wurde (Messpunkt: nach dem Start soll das für Alltagswege 0 bleiben). */
  fullLoads = 0;
  /** Wird gerufen, wenn alles geladen wird, mit dem Auslöser (`values`, `allRecords`, …). */
  onFullLoad: ((why: string) => void) | undefined;
  /** Datenbanken, wie die App sie liest: immer mit `properties`. */
  readonly databases = new Map<string, Database>();
  readonly views = new Map<string, DatabaseView>();
  /**
   * BSD-30: Vorgabe für Stores ohne ausdrückliche Angabe. Die Umgebungsvariable BASED_PROPERTY_RECORDS=1 schaltet
   * sie ein – so läuft die ganze Testsuite auch im neuen Format (ci/typecheck/run-ts.sh).
   */
  static propertyRecordsByDefault = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.BASED_PROPERTY_RECORDS === "1";
  /** BSD-569: Eine neue, leere Datei beginnt mit Property-Records (`openWorkspace`). Nur Tests, die das alte
   *  Speicherformat festhalten, schalten das aus. */
  static propertyRecordsForNewFiles = true;
  /** BSD-30: Property-Records (nur mit `propertyRecords`). */
  readonly properties = new Map<string, PropertyRecord>();
  readonly propertyRecords: boolean;
  /** BSD-30: gespeicherte Datenbank-Records ohne Properties (nur mit `propertyRecords`). */
  private cores = new Map<string, Database>();
  private propertyIndex = new Map<string, Set<string>>();
  private composing = true;
  workspace: Workspace;
  readonly clock: StampClock;
  readonly persistence: Persistence | undefined;
  /** Unmittelbar bevor eine Transaktion gespeichert wird, gleich woher sie kommt: was sie anfasst, wie es vorher war. */
  beforeWrite: ((before: ReadonlyMap<RecordKeyString, WireRecord | undefined>) => void) | undefined;
  now: () => number;
  userID: string | null;
  /**
   * BSD-522: Wer gerade schreibt, wenn es nicht der Mensch am Gerät ist (Agent über MCP, Gast). Nur über `withActor`
   * setzen; `undefined` = der Nutzer.
   */
  actor: Actor = undefined;
  undoCoalesceInterval = 1.5;
  maxUndo = 300;
  revision = 0;
  /** Gesetzt, wenn ein Schreiben gescheitert ist (BSD-152 Punkt 4, wie Swift `writeFailure`). Der Store ist dann schreibgeschützt. */
  writeFailure: WriteFailure | undefined;
  /** Wird gerufen, wenn `writeFailure` gesetzt oder gelöscht wird (Banner in der UI). */
  onWriteFailureChanged: (() => void) | undefined;
  private observers = new Set<(change: StoreChange) => void>();
  /**
   * Wer den Text eines Blocks gerade selbst über Echtzeit-Text verschickt (`TextSession`). `soon`: auch den eines neuen
   * Blocks, dessen Echtzeit-Text noch vom Server kommt.
   */
  readonly liveText = new Set<(blockID: string, soon?: boolean) => boolean>();
  private undoStack: UndoEntry[] = [];
  private undoSeq = 0;
  private redoStack: UndoEntry[] = [];
  private childIndex = new Map<string, string[]>();
  /**
   * Zurückgestellte Änderungen langer Kinderlisten: `removed` steht noch in der Liste und muss heraus, `added` fehlt noch.
   * Vor jeder Abfrage, jeder einzelnen Umsortierung und vor dem Commit in einem Durchgang eingearbeitet (`compact`) –
   * sonst verschöbe jedes `splice` erneut den Rest der Liste.
   */
  private pending = new Map<string, { removed: Set<string>; added: Set<string> }>();
  private deferred(parent: string, batch: boolean) {
    if (!batch) return undefined;
    let p = this.pending.get(parent);
    if (!p && (this.childIndex.get(parent)?.length ?? 0) > 1024) this.pending.set(parent, (p = { removed: new Set(), added: new Set() }));
    return p;
  }
  private compact(parent: string) {
    const p = this.pending.get(parent);
    if (!p) return;
    this.pending.delete(parent);
    const list = this.childIndex.get(parent)!;
    if (p.removed.size > 0) {
      let n = 0;
      for (const id of list) if (!p.removed.has(id)) list[n++] = id;
      list.length = n;
    }
    if (p.added.size === 0) return;
    // Von hinten mischen, an Ort und Stelle: beide Teile sind sortiert.
    const added = [...p.added].sort((x, y) => this.compareSiblings(x, y));
    let i = list.length - 1, j = added.length - 1, at = list.length + added.length - 1;
    while (j >= 0) {
      if (i >= 0 && this.compareSiblings(list[i]!, added[j]!) > 0) list[at--] = list[i--]!;
      else list[at--] = added[j--]!;
    }
  }
  private compactAll() {
    for (const parent of [...this.pending.keys()]) this.compact(parent);
  }
  private rootTypes?: Map<string, Set<string>>;

  /** Unsorted root records, indexed on first use. Reading the root loads the complete sibling group even in lazy mode. */
  rootIDs(type: string): ReadonlySet<string> {
    if (!this.rootTypes) {
      const ids = this.children("w");
      this.rootTypes = new Map();
      for (const id of ids) this.addRoot(this.blocks.get(id)!);
    }
    return this.rootTypes.get(type) ?? new Set();
  }

  private addRoot(b: Block) {
    let ids = this.rootTypes!.get(b.type);
    if (!ids) this.rootTypes!.set(b.type, ids = new Set());
    ids.add(b.id);
  }

  constructor(opts: StoreOptions) {
    this.persistence = opts.persistence;
    this.clock = new StampClock(opts.node);
    this.now = opts.now ?? swiftNow;
    this.userID = opts.userID === undefined ? "me" : opts.userID;
    this.propertyRecords = opts.propertyRecords ?? WorkspaceStore.propertyRecordsByDefault;
    let ws: Workspace | undefined;
    const resume = (this.resume = opts.resumeClock !== false);
    this.composing = false;
    let source = (opts.lazy ?? WorkspaceStore.lazyByDefault) ? opts.persistence?.lazy : undefined;
    let initial: WireRecord[] | undefined;
    if (source) {
      try {
        initial = source.loadSkeleton();
      } catch {
        // Gerüst nicht lesbar (z. B. Indizes lassen sich nicht anlegen): wie bisher alles laden.
        source = undefined;
      }
    }
    for (const r of initial ?? opts.persistence?.loadAll() ?? []) {
      if (r.kind === "workspace") {
        if (!ws || r.data.id === WORKSPACE_ID) ws = r.data;
      } else if (r.kind === "block") {
        // Ohne `_set`: das sortierte jeden Block einzeln in seine Kinderliste ein, und gleich danach entstehen alle
        // Listen in einem Durchgang (`rebuildChildIndex`).
        this.blocks.set(r.data.id, r.data);
        this.trackSkeleton(r.data);
      } else this._set(r);
      // Die Uhr setzt hinter dem Gespeicherten fort: eine lokale Änderung ist sonst (gleiche Millisekunde, zurück
      // gestellte Systemuhr) älter gestempelt als der Stand, den sie ändert, und verliert gegen dessen Wiederkehr.
      if (resume) this.clock.observe(stampOf(r));
    }
    const deleted = resume ? opts.persistence?.deletionFloor?.(this.clock.wallClock() + StampClock.maxDrift) : undefined;
    if (deleted) this.clock.observe(deleted);
    this.composing = true;
    if (this.propertyRecords) for (const id of this.cores.keys()) this.compose(id);
    const t = this.now();
    this.workspace = ws ?? { id: WORKSPACE_ID, name: "My Workspace", favorites: [], createdAt: t, updatedAt: t, stamp: { ...ZERO_STAMP } };
    // Eine leere Datei ist vollständig geladen (erster Sync, Import: keine Rückfragen an die Datei je neuem Block).
    if (source && source.countBlocks() === 0 && !WorkspaceStore.lazyEvenWhenEmpty) source = undefined;
    if (source) {
      // Ab hier nach Bedarf: Was geladen ist, wartet je Elternteil, bis dessen Kinder vollständig geholt werden.
      this.lazySource = source;
      this.blockTotal = source.countBlocks();
      const floor = resume ? source.clockFloor(this.clock.wallClock() + StampClock.maxDrift) : undefined;
      if (floor) this.clock.observe(floor);
      this.childIndex.clear();
      for (const b of this.blocks.loaded()) this.stray(b);
      this.blocks.source = {
        fault: (id) => this.fault(id),
        total: () => this.blockTotal,
        everything: (why) => this.loadEverything(why),
      };
    } else this.rebuildChildIndex();
    if (this.propertyRecords) this.migrateToPropertyRecords();
  }

  // MARK: Laden nach Bedarf (ADR 0017 Stufe B)

  /** Lädt der Store noch nach Bedarf? `false`, sobald alles im Speicher liegt (oder von Anfang an alles geladen wurde). */
  get isPartial(): boolean {
    return this.lazySource !== undefined;
  }

  /**
   * Alle Gerüst-Blöcke (Seiten, Datenbanken, Zeilen, Papierkorb) – ohne Inhalt nachzuladen. Für alles, was über
   * „alle Seiten“ läuft: Seitenleiste, Titel, Papierkorb, Quick Find nach Titel. Läuft nur über die Gerüst-Blöcke
   * selbst (eigene Liste), nicht über allen Inhalt im Speicher – bei 20 000 Seiten mit je 25 Blöcken ein Fünftel.
   */
  *skeletonBlocks(): IterableIterator<Block> {
    for (const id of this.skeleton) {
      const b = this.blocks.peek(id);
      if (b) yield b;
    }
  }

  /** IDs der Gerüst-Blöcke im Speicher (gepflegt in `_set`, `_remove`, `adopt`). */
  private readonly skeleton = new Set<string>();
  private trackSkeleton(b: Block) {
    if (isSkeletonBlock(b)) this.skeleton.add(b.id);
    else this.skeleton.delete(b.id);
  }

  private stray(b: Block) {
    let set = this.strays.get(b.parent);
    if (!set) this.strays.set(b.parent, (set = new Set()));
    set.add(b.id);
  }

  /** Einen aus der Datei gelesenen Block übernehmen, falls er nicht schon (neuer) im Speicher liegt oder entfernt wurde. */
  private adopt(b: Block): boolean {
    if (this.blocks.peek(b.id) !== undefined || this.gone.has(b.id)) return false;
    this.blocks.set(b.id, b);
    this.trackSkeleton(b);
    // Die Uhr setzt hinter allem fort, was sie gesehen hat (siehe Konstruktor) – auch hinter Nachgeladenem.
    if (this.resume) this.clock.observe(b.stamp ?? ZERO_STAMP);
    return true;
  }

  private fault(id: string): Block | undefined {
    const source = this.lazySource;
    if (!source || this.gone.has(id)) return undefined;
    const [b] = source.loadBlocks([id]);
    if (!b || !this.adopt(b)) return this.blocks.peek(id);
    this.stray(b);
    return b;
  }

  /** Mehrere Blöcke in einem Zug holen (vor großen Merges), statt einzeln beim ersten Zugriff. */
  prefetchBlocks(ids: readonly string[]): void {
    const source = this.lazySource;
    if (!source) return;
    const missing = ids.filter((id) => this.blocks.peek(id) === undefined && !this.gone.has(id));
    if (missing.length === 0) return;
    for (const b of source.loadBlocks(missing)) if (this.adopt(b)) this.stray(b);
  }

  /** Kinderlisten dieser Eltern vollständig machen (eine Abfrage für alle, die noch fehlen). */
  private loadGroups(parents: readonly string[]): void {
    const source = this.lazySource;
    if (!source) return;
    const missing = [...new Set(parents)].filter((p) => !this.loadedParents.has(p));
    if (missing.length === 0) return;
    const lists = new Map<string, Set<string>>(missing.map((p) => [p, new Set(this.strays.get(p) ?? [])]));
    for (const b of source.loadChildren(missing)) {
      this.adopt(b);
      // Maßgeblich ist der Stand im Speicher: ein dort schon verschobener Block gehört nicht mehr hierher.
      const cur = this.blocks.peek(b.id);
      if (cur) lists.get(cur.parent)?.add(cur.id);
    }
    for (const [parent, ids] of lists) {
      const list = [...ids].filter((id) => this.blocks.peek(id)?.parent === parent);
      list.sort((x, y) => this.compareSiblings(x, y));
      if (list.length > 0) this.childIndex.set(parent, list);
      else this.childIndex.delete(parent);
      this.loadedParents.add(parent);
      this.strays.delete(parent);
    }
  }

  /** Doch alles laden: danach verhält sich der Store wie ohne Laden nach Bedarf. */
  private loadEverything(why: string): void {
    const source = this.lazySource;
    if (!source) return;
    for (const b of source.loadRemaining((id) => this.blocks.peek(id) !== undefined || this.gone.has(id))) this.adopt(b);
    this.finishLoading();
    this.rebuildChildIndex();
    this.fullLoads += 1;
    this.onFullLoad?.(why);
  }

  private finishLoading(): void {
    this.lazySource = undefined;
    this.blocks.source = undefined;
    this.loadedParents.clear();
    this.strays.clear();
    this.gone.clear();
  }

  /** Wie weit `loadMore` in der Datei ist; `undefined`: alles gelesen, es fehlen nur noch Kinderlisten. */
  private restAt: number | undefined = 0;
  /**
   * Den Rest im Hintergrund holen: je Aufruf ein Stück von etwa `limit` Blöcken. `true`: alles liegt im Speicher, der
   * Store ist wie ohne Laden nach Bedarf. Dazwischen darf beliebig gelesen und geschrieben werden: Was schon im Speicher
   * liegt oder hier entfernt wurde, übergeht das Nachladen; Geändertes liegt immer schon im Speicher. Eine Kinderliste
   * ist weiter ganz da oder gar nicht; erst wenn alle Blöcke da sind, entstehen die fehlenden. Zählt nicht als `fullLoads`.
   */
  loadMore(limit = 512): boolean {
    const source = this.lazySource;
    if (!source) return true;
    if (this.restAt !== undefined) {
      if (!source.loadRemainingChunk) return false;
      const { blocks, next } = source.loadRemainingChunk(this.restAt, limit, (id) => this.blocks.peek(id) !== undefined || this.gone.has(id));
      for (const b of blocks) if (this.adopt(b)) this.stray(b);
      this.restAt = next;
      return false;
    }
    // Jeder Block ohne fertige Kinderliste wartet in `strays`; jetzt sind es alle Kinder dieser Eltern.
    let n = 0;
    for (const [parent, ids] of this.strays) {
      if (n >= limit) return false;
      n += ids.size + 1;
      const group: Block[] = [];
      for (const id of ids) { const b = this.blocks.peek(id); if (b?.parent === parent) group.push(b); }
      if (group.length > 0) this.childIndex.set(parent, sortedIDs(group));
      this.loadedParents.add(parent);
      this.strays.delete(parent);
    }
    this.finishLoading();
    return true;
  }

  /**
   * Über alle Blöcke laufen, deren gespeichertes JSON einen der Texte enthält – ohne den Workspace dafür in den
   * Speicher zu holen. `each` darf den Store lesen, aber nicht schreiben. Voll geladen: ein Durchlauf im Speicher
   * (dann ohne Vorfilter – `each` muss selbst prüfen).
   */
  scanBlocks(containing: readonly string[], each: (b: Block) => void, opts?: { ignoreCase?: boolean }): void {
    if (this.lazySource) this.lazySource.scanBlocks(containing, each, opts);
    else for (const b of this.blocks.loaded()) each(b);
  }

  /**
   * Wie `scanBlocks`, in Stücken. Dazwischen darf beliebig gelesen und geschrieben werden: Weitergegeben wird immer der
   * jetzige Stand eines Blocks, Gelöschtes nie. Ein Block kann zweimal kommen, und was während des Durchlaufs neu
   * entsteht, kann fehlen: wer Änderungen braucht, beobachtet den Store daneben (`liveScan`).
   */
  *scanSteps(containing: readonly string[], each: (b: Block) => void, opts?: { ignoreCase?: boolean }): Work<void> {
    for (let after = 0; this.lazySource; ) {
      const source = this.lazySource;
      const now = (b: Block) => { if (!this.gone.has(b.id)) each(this.blocks.peek(b.id) ?? b); };
      if (!source.scanBlocksChunk) return source.scanBlocks(containing, now, opts);
      const { blocks, next } = source.scanBlocksChunk(after, SCAN_ROWS, containing, opts);
      for (const b of blocks) now(b);
      if (next === undefined) return;
      after = next;
      yield;
    }
    // Voll geladen, von Anfang an oder seit eben (dann noch einmal von vorn, jetzt im Speicher).
    let n = 0;
    for (const b of this.blocks.loaded()) {
      each(b);
      if (++n % SCAN_ROWS === 0) yield;
    }
  }

  /** Alles in den Speicher holen wie `ensureComplete`, in Stücken (`loadMore`). */
  *loadSteps(): Work<void> {
    while (this.lazySource && !this.loadMore()) {
      if (!this.lazySource.loadRemainingChunk) return this.ensureComplete("loadSteps");
      yield;
    }
  }

  /** Alles in den Speicher holen (für Vorgänge über den ganzen Workspace: Export, Voll-Abgleich, Suche über Inhalt). */
  ensureComplete(why = "ensureComplete"): void {
    this.loadEverything(why);
  }

  // MARK: Properties als eigene Records (BSD-30)

  /** Property-Records einer Datenbank in ihrer Reihenfolge. */
  propertyRecordsOf(databaseID: string): PropertyRecord[] {
    const ids = this.propertyIndex.get(databaseID);
    if (!ids || ids.size === 0) return [];
    const out: PropertyRecord[] = [];
    for (const id of ids) {
      const r = this.properties.get(id);
      if (r) out.push(r);
    }
    return out.sort((a, b) => (a.sk !== b.sk ? (a.sk < b.sk ? -1 : 1) : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  /** Sicht einer Datenbank neu zusammensetzen: Kern + Property-Records (vor der Umstellung: die Liste im Record). */
  private compose(databaseID: string) {
    if (!this.composing) return;
    const core = this.cores.get(databaseID);
    if (!core) {
      this.databases.delete(databaseID);
      return;
    }
    const records = this.propertyRecordsOf(databaseID);
    const { legacyProperties: _frozen, ...rest } = core as Database & { legacyProperties?: unknown };
    this.databases.set(databaseID, { ...rest, properties: records.length > 0 || core.properties.length === 0 ? records.map((r) => r.schema) : core.properties } as Database);
  }

  /**
   * Datenbanken im alten Format umstellen. Deterministisch (IDs aus Datenbank- und Property-ID, Stempel der
   * Datenbank, Reihenfolge aus der Liste): jedes Gerät kommt zum selben Ergebnis, spätere Änderungen gewinnen.
   * Die alte Liste bleibt im Kern als `legacyProperties`. Gibt die Zahl der umgestellten Datenbanken zurück.
   */
  migrateToPropertyRecords(): number {
    const old = [...this.cores.values()].filter((d) => d.properties.length > 0);
    if (old.length === 0) return 0;
    // Zwei Properties mit derselben ID lassen sich nicht aufteilen, ohne eine zu verlieren: die Datenbank bleibt, wie sie ist.
    const fit = old.filter((d) => new Set(d.properties.map((p) => p.id)).size === d.properties.length);
    this.unsplittable = old.filter((d) => !fit.includes(d)).map((d) => d.id);
    if (fit.length === 0) return 0;
    const tx = new Tx(this);
    tx.lww = true;
    try {
      for (const d of fit) tx.put({ kind: "database", data: d });
    } catch (e) {
      this.rollback(tx);
      throw e;
    }
    // wie ein Import: Stempel bleiben, gespeichert als lokale Änderung (jedes Gerät schickt dieselben Records)
    if (!this.commit(tx, "Properties as records", undefined, "import", false, false)) throw new StoreReadOnlyError(this.writeFailure?.message ?? "write failed");
    return fit.length;
  }
  /** Datenbanken, die nicht umgestellt werden konnten (doppelte Property-ID); sie bleiben im alten Format lesbar. */
  unsplittable: string[] = [];

  // MARK: Lesen

  record(key: RecordKeyString): WireRecord | undefined {
    const { kind, id } = parseKey(key);
    switch (kind) {
      case "block": { const d = this.blocks.get(id); return d && { kind, data: d }; }
      case "database": { const d = this.propertyRecords ? this.cores.get(id) : this.databases.get(id); return d && { kind, data: d }; }
      case "view": { const d = this.views.get(id); return d && { kind, data: d }; }
      case "workspace": return this.workspace.id === id ? { kind, data: this.workspace } : undefined;
      case "property": { const d = this.properties.get(id); return d && { kind, data: d }; }
      default: return undefined;
    }
  }

  /**
   * Record, wie die App ihn liest: eine Datenbank mit ihren Properties (BSD-30). Für Suche, Anzeige und alles, was
   * den Inhalt braucht; `record` liefert, was gespeichert und gesynct wird.
   */
  logicalRecord(key: RecordKeyString): WireRecord | undefined {
    if (this.propertyRecords && key.startsWith("database:")) {
      const d = this.databases.get(parseKey(key).id);
      return d && { kind: "database", data: d };
    }
    return this.record(key);
  }

  /** Alle gespeicherten Records einer Datenbank: der Datenbank-Record und (BSD-30) ihre Property-Records. */
  databaseRecords(databaseID: string): WireRecord[] {
    const db = this.record(keyOf("database", databaseID));
    if (!db) return [];
    return this.propertyRecords ? [db, ...this.propertyRecordsOf(databaseID).map((data) => ({ kind: "property", data }) as const)] : [db];
  }

  /**
   * Alle Records in der Austauschform (Archiv, Export): Datenbanken mit ihrer Property-Liste, keine Property-Records.
   * Das Archivformat bleibt damit dasselbe, egal wie der Store speichert (BSD-30). Der Stempel einer Datenbank ist
   * der neueste aus Kern und Properties, damit ein Import sie als so aktuell behandelt, wie sie ist.
   */
  exportRecords(): WireRecord[] {
    this.loadEverything("exportRecords");
    if (!this.propertyRecords) return this.allRecords().filter((r) => r.kind !== "property");
    const databases = [...this.databases.values()].map((d) => {
      let stamp = d.stamp;
      for (const p of this.propertyRecordsOf(d.id)) if (compareStamps(p.stamp, stamp) > 0) stamp = p.stamp;
      return { kind: "database", data: stamp === d.stamp ? d : { ...d, stamp } } as const;
    });
    return [
      { kind: "workspace", data: this.workspace },
      ...[...this.blocks.values()].map((data) => ({ kind: "block", data }) as const),
      ...databases,
      ...[...this.views.values()].map((data) => ({ kind: "view", data }) as const),
    ];
  }

  allRecords(): WireRecord[] {
    this.loadEverything("allRecords");
    return [
      { kind: "workspace", data: this.workspace },
      ...[...this.blocks.values()].map((data) => ({ kind: "block", data }) as const),
      ...[...(this.propertyRecords ? this.cores : this.databases).values()].map((data) => ({ kind: "database", data }) as const),
      ...[...this.views.values()].map((data) => ({ kind: "view", data }) as const),
      ...[...this.properties.values()].map((data) => ({ kind: "property", data }) as const),
    ];
  }

  /** Kinder eines Elternteils (`w`, `b:<id>`, `d:<id>`) nach (sk, id). */
  children(parent: string): string[] {
    if (this.lazySource && !this.loadedParents.has(parent)) this.loadGroups([parent]);
    this.compact(parent);
    return this.childIndex.get(parent) ?? [];
  }

  descendants(id: string): string[] {
    if (this.lazySource) {
      // Ebene für Ebene in je einer Abfrage holen statt je Block einzeln.
      let level = ["b:" + id];
      const levels = new Set<string>([id]);
      while (level.length > 0 && this.lazySource) {
        this.loadGroups(level);
        // Jede Ebene nur einmal (Kreise, siehe orphans.ts, breakCycles).
        level = level.flatMap((p) => this.children(p).filter((c) => !levels.has(c) && !!levels.add(c)).map((c) => "b:" + c));
      }
    }
    const out: string[] = [];
    const stack = [...this.children("b:" + id)].reverse();
    const seen = new Set<string>([id]);
    while (stack.length) {
      const cur = stack.pop()!;
      if (seen.has(cur)) continue;
      seen.add(cur);
      out.push(cur);
      stack.push(...[...this.children("b:" + cur)].reverse());
    }
    return out;
  }

  /** Nach jeder gespeicherten Transaktion benachrichtigt werden; gibt die Abmeldung zurück. */
  observe(fn: (change: StoreChange) => void): () => void {
    this.observers.add(fn);
    return () => this.observers.delete(fn);
  }

  get isReadOnly(): boolean {
    return this.writeFailure !== undefined;
  }

  /** Prüft, ob die Datenbank wieder beschreibbar ist; hebt den Schreibschutz dann auf. */
  retryWrites(): boolean {
    if (!this.writeFailure) return true;
    try {
      this.persistence?.checkWritable?.();
    } catch (e) {
      this.writeFailure.message = String(e);
      return false;
    }
    this.writeFailure = undefined;
    this.onWriteFailureChanged?.();
    return true;
  }

  get canUndo() {
    return this.undoStack.length > 0;
  }
  get canRedo() {
    return this.redoStack.length > 0;
  }

  // MARK: Rohe Änderungen (nur über Tx)

  /** @internal */
  _set(r: WireRecord, batch = false) {
    switch (r.kind) {
      case "block": {
        const old = this.blocks.get(r.data.id);
        if (this.rootTypes && (old?.parent !== r.data.parent || old?.type !== r.data.type)) {
          if (old?.parent === "w") this.rootTypes.get(old.type)?.delete(old.id);
          if (r.data.parent === "w") this.addRoot(r.data);
        }
        const moves = !old || old.parent !== r.data.parent || old.sk !== r.data.sk;
        if (moves && !batch && this.pending.size > 0) {
          // Vor dem Überschreiben: das Mischen vergleicht nach dem Stand, zu dem die Liste sortiert ist.
          if (old) this.compact(old.parent);
          this.compact(r.data.parent);
        }
        this.blocks.set(r.data.id, r.data);
        if (old) this.trackSkeleton(r.data);
        else if (isSkeletonBlock(r.data)) this.skeleton.add(r.data.id);
        if (this.lazySource) {
          this.gone.delete(r.data.id);
          if (!old) this.blockTotal += 1;
        }
        if (moves) {
          if (old) this.unindex(old, batch);
          this.index(r.data, batch);
        }
        break;
      }
      case "database":
        if (this.propertyRecords) {
          this.cores.set(r.data.id, r.data);
          this.compose(r.data.id);
        } else this.databases.set(r.data.id, r.data);
        break;
      case "view": this.views.set(r.data.id, r.data); break;
      case "workspace": this.workspace = r.data; break;
      case "property": {
        // Ohne `propertyRecords` nur aufbewahrt (nichts geht verloren), nicht ausgewertet.
        const old = this.properties.get(r.data.id);
        if (old && old.databaseID !== r.data.databaseID) this.propertyIndex.get(old.databaseID)?.delete(old.id);
        this.properties.set(r.data.id, r.data);
        let ids = this.propertyIndex.get(r.data.databaseID);
        if (!ids) this.propertyIndex.set(r.data.databaseID, (ids = new Set()));
        ids.add(r.data.id);
        if (this.propertyRecords) {
          if (old && old.databaseID !== r.data.databaseID) this.compose(old.databaseID);
          this.compose(r.data.databaseID);
        }
        break;
      }
    }
  }

  /** @internal */
  _remove(key: RecordKeyString, batch = false) {
    const { kind, id } = parseKey(key);
    if (kind === "block") {
      const old = this.blocks.get(id);
      if (old) this.unindex(old, batch);
      if (old?.parent === "w") this.rootTypes?.get(old.type)?.delete(id);
      this.blocks.delete(id);
      this.skeleton.delete(id);
      if (this.lazySource) {
        this.gone.add(id);
        if (old) this.blockTotal -= 1;
      }
    } else if (kind === "database") {
      this.cores.delete(id);
      this.databases.delete(id);
    } else if (kind === "view") this.views.delete(id);
    else if (kind === "property") {
      const old = this.properties.get(id);
      if (!old) return;
      this.properties.delete(id);
      this.propertyIndex.get(old.databaseID)?.delete(id);
      if (this.propertyRecords) this.compose(old.databaseID);
    }
  }

  /** Sortiert einfügen (binäre Suche statt Neusortieren: Laden und große Pulls blieben sonst quadratisch). */
  private index(b: Block, batch = false) {
    if (this.lazySource && !this.loadedParents.has(b.parent)) return this.stray(b);
    const pending = this.deferred(b.parent, batch);
    if (pending) {
      pending.added.add(b.id);
      return;
    }
    this.compact(b.parent);
    let list = this.childIndex.get(b.parent);
    if (!list) {
      list = [];
      this.childIndex.set(b.parent, list);
    }
    let lo = 0, hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.compareSiblings(list[mid]!, b.id) < 0) lo = mid + 1;
      else hi = mid;
    }
    list.splice(lo, 0, b.id);
  }
  private unindex(b: Block, batch = false) {
    if (this.lazySource && !this.loadedParents.has(b.parent)) {
      this.strays.get(b.parent)?.delete(b.id);
      return;
    }
    const pending = this.deferred(b.parent, batch);
    if (pending) {
      // Eben erst dazugekommen: steht noch nicht in der Liste.
      if (!pending.added.delete(b.id)) pending.removed.add(b.id);
      return;
    }
    this.compact(b.parent);
    const list = this.childIndex.get(b.parent);
    if (!list) return;
    // Binäre Suche nach (sk, id) des alten Stands statt indexOf über alle Geschwister (viele Zeilen einer großen
    // Datenbank löschen oder verschieben war sonst quadratisch). Der Eintrag selbst kann im Speicher schon der neue
    // Block sein (`_set` setzt erst, dann wird umsortiert) – er wird an seiner ID erkannt, nicht an seinem sk.
    let lo = 0, hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      const x = list[mid]!;
      if (x === b.id) {
        list.splice(mid, 1);
        return;
      }
      const xs = this.blocks.peek(x)?.sk;
      if (xs === undefined) break;
      if (xs < b.sk || (xs === b.sk && x < b.id)) lo = mid + 1;
      else hi = mid;
    }
    if (list[lo] === b.id) {
      list.splice(lo, 1);
      return;
    }
    // Nicht sortiert gefunden (sollte nicht vorkommen): wie bisher suchen.
    const i = list.indexOf(b.id);
    if (i >= 0) list.splice(i, 1);
  }
  private compareSiblings(x: string, y: string) {
    const a = this.blocks.peek(x)!.sk, b = this.blocks.peek(y)!.sk;
    if (a !== b) return a < b ? -1 : 1;
    return x < y ? -1 : x > y ? 1 : 0;
  }
  private rebuildChildIndex() {
    this.pending.clear();
    this.childIndex.clear();
    const groups = new Map<string, Block[]>();
    for (const b of this.blocks.loaded()) {
      const group = groups.get(b.parent);
      if (group) group.push(b);
      else groups.set(b.parent, [b]);
    }
    for (const [parent, group] of groups) this.childIndex.set(parent, sortedIDs(group));
  }

  // MARK: Transaktionen

  /**
   * Eine Transaktion. `keepStamps`: Records sind schon gestempelt (z. B. vom Editor im Hauptthread oder aus einem
   * Import) und werden unverändert übernommen – trotzdem als lokale Änderung gespeichert und gesynct. Ohne würde der
   * Worker neu stempeln, und das Echo überschriebe neuere Eingaben in der Replik.
   */
  transact<T>(name: string, body: (tx: Tx) => T, opts: { coalesce?: string; undoable?: boolean; keepStamps?: boolean; derived?: boolean } = {}): T {
    // Innerhalb von `atomic`: Teil der äußeren Transaktion. Wirft der Rumpf, wird nur dieser Teil zurückgedreht
    // (der Aufrufer kann den Fehler fangen und weitermachen); sonst geht er in der äußeren auf.
    if (this.joined && !opts.keepStamps && !opts.derived) {
      const parent = this.joined;
      const child = new Tx(this);
      this.joined = child;
      try {
        const result = body(child);
        parent.absorb(child);
        return result;
      } catch (e) {
        this.rollback(child);
        throw e;
      } finally {
        this.joined = parent;
      }
    }
    const tx = new Tx(this);
    tx.lww = opts.keepStamps === true;
    try {
      const result = body(tx);
      // BSD-522: Herkunft (Autor je Block, origin je Seite) nur bei eigenen Änderungen – nicht bei Sync/Importen mit
      // fertigen Stempeln und nicht bei aus Y-Dokumenten abgeleiteten Änderungen (die hat der Schreiber schon gesetzt).
      if (!opts.keepStamps && !opts.derived && tx.order.length > 0) applyProvenance(this, tx, this.actor);
      // BSD-220 `derived`: aus einem /collab-Y.Doc abgeleitet (nie rückgängig, nicht pushen); gestempelt wie sonst auch.
      const origin: ChangeOrigin = opts.derived ? "derived" : opts.keepStamps ? "import" : "local";
      this.commit(tx, name, opts.coalesce, origin, opts.keepStamps || opts.derived ? false : opts.undoable ?? true, !opts.keepStamps);
      return result;
    } catch (e) {
      // Schon gespeichert (ein Beobachter hat geworfen): der Speicher bleibt beim Stand der Platte.
      if (!tx.committed) this.rollback(tx);
      throw e;
    }
  }

  private joined: Tx | undefined;

  /** Läuft gerade `atomic` oder ein Probelauf? Dann kann der Stand noch zurückgedreht werden (live.ts). */
  get inAtomic(): boolean {
    return this.joined !== undefined;
  }

  /**
   * Alles, was `body` schreibt – auch über mehrere `transact`-Aufrufe und Kern-Funktionen hinweg – wird EINE
   * Transaktion: ein Undo-Schritt, ein Commit, alles oder nichts (wirft `body`, ist nichts geschrieben). So ist jeder
   * Werkzeug-Aufruf eines Agenten genau ein Schritt (docs/agent-parity.md, Regel 3). Verschachtelt: geht in der
   * äußeren auf. Nur synchron. `undoable: false`: Folgeschritt eines Beobachters, der nicht auf den Undo-Stapel gehört
   * (gilt nur für die äußerste Transaktion).
   */
  atomic<T>(name: string, body: () => T, opts: { undoable?: boolean } = {}): T {
    if (this.joined) return body();
    return this.transact(name, (tx) => {
      this.joined = tx;
      try {
        return body();
      } finally {
        this.joined = undefined;
      }
    }, opts.undoable === false ? { undoable: false } : {});
  }

  /**
   * Probelauf (dry run, nach dem Muster von AnyTypes Agenten-API v2, Regel C9 – nur die Idee): `body` schreibt wie in
   * `atomic`, danach wird alles zurückgedreht; nichts wird gespeichert, gesynct oder rückgängig-fähig. Zurück kommen
   * das Ergebnis und jeder berührte Record vorher/nachher – daraus baut ein Werkzeug „was würde sich ändern“.
   */
  dryRun<T>(name: string, body: () => T): { result: T; changes: { key: RecordKeyString; before: WireRecord | undefined; after: WireRecord | undefined }[] } {
    if (this.joined) throw new Error("dryRun cannot run inside another transaction");
    const done = new Error("dry run");
    let out: { result: T; changes: { key: RecordKeyString; before: WireRecord | undefined; after: WireRecord | undefined }[] } | undefined;
    try {
      this.transact(name, (tx) => {
        this.joined = tx;
        try {
          const result = body();
          out = { result, changes: tx.order.map((key) => ({ key, before: tx.before.get(key), after: this.record(key) })) };
        } finally {
          this.joined = undefined;
        }
        throw done;
      });
    } catch (e) {
      if (e !== done) throw e;
    }
    return out!;
  }

  /**
   * BSD-522: `body` als `actor` ausführen – jede Transaktion darin setzt Autor und Herkunft für ihn. Nur für
   * synchrone Arbeit (Promises danach laufen wieder als Nutzer).
   */
  withActor<T>(actor: Actor, body: () => T): T {
    const prev = this.actor;
    this.actor = actor;
    try {
      return body();
    } finally {
      this.actor = prev;
    }
  }

  private rollback(tx: Tx) {
    const batch = tx.order.length > 32;
    for (let i = tx.order.length - 1; i >= 0; i--) this.restore(tx.order[i]!, tx.before.get(tx.order[i]!), batch);
    this.compactAll();
  }

  private restore(key: RecordKeyString, value: Snapshot, batch = false) {
    if (value) this._set(value, batch);
    else this._remove(key, batch);
  }

  private stamped(r: WireRecord, now: number, keepTimes: boolean): WireRecord {
    const s = this.clock.now();
    // Flache Kopie reicht: Records im Store werden nie an Ort und Stelle geändert (Tx.put legt eine tiefe Kopie ab,
    // Tx.update ändert eine Kopie); hier ändern sich nur Felder der obersten Ebene.
    const c = { kind: r.kind, data: { ...r.data } } as WireRecord;
    c.data.stamp = s;
    if (c.kind === "block") {
      if (!keepTimes) {
        c.data.updatedAt = now;
        if (this.userID == null) delete c.data.updatedBy;
        else c.data.updatedBy = this.userID;
      }
    } else if (c.kind !== "property") c.data.updatedAt = now;
    return c;
  }

  /** `false`: nicht gespeichert (schreibgeschützt oder Schreiben gescheitert); die Änderungen sind im Speicher zurückgedreht. */
  private commit(tx: Tx, name: string, coalesce: string | undefined, origin: ChangeOrigin, undoable: boolean, stamp?: boolean): boolean {
    this.compactAll();
    if (this.persistence && this.writeFailure && tx.order.length > 0) {
      this.rollback(tx);
      this.writeFailure.rejected += 1;
      return false;
    }
    const upserts: WireRecord[] = [];
    const deletions: RecordKeyString[] = [];
    const tombstones = new Map<RecordKeyString, Stamp>();
    // Vorher/Nachher braucht nur der Undo-Stapel; für Beobachter genügt, was die Schleife nebenbei notiert.
    const undo = origin === "local" && undoable ? { before: new Map<RecordKeyString, Snapshot>(), after: new Map<RecordKeyString, Snapshot>() } : undefined;
    const keys: RecordKeyString[] = [];
    const moved: RecordKeyString[] = [];
    let created: Set<RecordKeyString> | undefined;
    const schemas: { after: string[]; before: string[] } = { after: [], before: [] };
    const now = this.now();
    const restamp = stamp ?? (origin !== "remote" && origin !== "load" && origin !== "import");
    for (const key of tx.order) {
      const prev = tx.before.get(key);
      let cur = this.record(key);
      if (!cur) {
        if (prev) {
          deletions.push(key);
          const s = tx.tombstoneStamps.get(key);
          if (s) tombstones.set(key, s);
          else if (restamp) tombstones.set(key, this.clock.now());
          undo?.before.set(key, prev);
          undo?.after.set(key, undefined);
          if (prev.kind === "property") schemas.before.push(prev.data.databaseID);
        }
        continue;
      }
      // Gleiches Objekt = nicht angefasst (Tx.put ersetzt immer durch eine Kopie; der Schnappschuss teilt `data`).
      // Spart den Vergleich als Text bei Records, die nur neu gestempelt werden (Wiederherstellen von 8.000 Seiten).
      const changedColumns = prev?.kind === "block" && cur.kind === "block" && differentColumns(prev.data, cur.data);
      const unchanged = prev !== undefined && !changedColumns && (prev.data === cur.data || same(cur, prev));
      if (unchanged && !tx.forced.has(key)) continue;
      if (restamp) {
        // BSD-578: Datum ohne Uhrzeit bekommt seinen Kalendertag (nur eigene Änderungen; was von anderen Geräten
        // kommt, trägt den Tag seines Schreibers schon)
        if (cur.kind === "block" && !unchanged) {
          const dated = withCalendarDays(cur.data, prev?.kind === "block" ? prev.data : undefined);
          if (dated !== cur.data) cur = { kind: "block", data: dated };
        }
        cur = this.stamped(cur, now, tx.preserveTimestamps || unchanged);
        // Der Block ist bereits indexiert. Datum und Stempel ändern weder Position noch Typ.
        if (cur.kind === "block") this.blocks.set(cur.data.id, cur.data);
        else this.restore(key, cur);
      }
      upserts.push(cur);
      keys.push(key);
      undo?.before.set(key, prev);
      undo?.after.set(key, cur);
      if (cur.kind === "block") {
        if (!prev) (created ??= new Set()).add(key);
        else if (prev.kind === "block" && cur.data.parent !== prev.data.parent) moved.push(key);
      } else if (cur.kind === "property") {
        schemas.after.push(cur.data.databaseID);
        if (prev?.kind === "property") schemas.before.push(prev.data.databaseID);
      }
    }
    if (upserts.length === 0 && deletions.length === 0) return true;
    try {
      this.beforeWrite?.(tx.before);
      this.persistence?.write(upserts, deletions, tombstones, isLocalWrite(origin), origin === "derived");
    } catch (e) {
      // Speicher und Platte bleiben gleich: Transaktion im Speicher zurückdrehen, ab jetzt schreibgeschützt.
      this.rollback(tx);
      this.writeFailure = { message: e instanceof Error ? e.message : String(e), since: now, rejected: 1 };
      this.onWriteFailureChanged?.();
      return false;
    }
    tx.committed = true;

    if (undo) {
      const { before, after } = undo;
      const top = this.undoStack[this.undoStack.length - 1];
      // Kam dazwischen etwas von einem anderen Gerät, beginnt ein neuer Schritt: Rückgängig nähme sonst dessen Text mit
      const untouched = () => [...before].every(([k, v]) => !top!.after.has(k) || WorkspaceStore.sameContent(v, top!.after.get(k)));
      if (coalesce !== undefined && top && top.coalesceKey === coalesce && now - top.time < this.undoCoalesceInterval && untouched()) {
        for (const [k, v] of before) if (!top.before.has(k)) top.before.set(k, v);
        for (const [k, v] of after) top.after.set(k, v);
        top.time = now;
      } else {
        this.undoStack.push({ seq: (this.undoSeq += 1), name, before, after, coalesceKey: coalesce, time: now });
        if (this.undoStack.length > this.maxUndo) this.undoStack.splice(0, this.undoStack.length - this.maxUndo);
      }
      this.redoStack = [];
    }
    this.revision += 1;
    if (this.observers.size > 0) {
      for (const key of deletions) keys.push(key);
      const notified: RecordKeyString[] = [];
      // BSD-30: Wer auf eine Datenbank hört, erfährt auch von Änderungen an ihren Properties.
      if (this.propertyRecords && (schemas.after.length > 0 || schemas.before.length > 0)) {
        const seen = new Set(keys);
        for (const id of [...schemas.after, ...schemas.before]) {
          const dbKey = keyOf("database", id);
          if (seen.has(dbKey)) continue;
          seen.add(dbKey);
          keys.push(dbKey);
          notified.push(dbKey);
        }
      }
      const change: StoreChange = notified.length > 0 ? { keys, origin, notified, name } : { keys, origin, name };
      if (created) change.created = created;
      change.before = tx.before;
      if (moved.length > 0) change.moved = moved;
      // Wirft einer, erfahren es die übrigen trotzdem: die Änderung ist gespeichert.
      let failed: { error: unknown } | undefined;
      for (const fn of this.observers) {
        try { fn(change); } catch (error) { failed ??= { error }; }
      }
      if (failed) throw failed.error;
    }
    return true;
  }

  // MARK: Undo / Redo

  clearUndoHistory() {
    this.undoStack = [];
    this.redoStack = [];
  }

  /** Schritte, die schon verlangt sind, aber noch auf etwas warten (`withRowContents`), der jüngste zuletzt. */
  private readonly expected: object[] = [];

  /** Ein Schritt kommt gleich. Nimmt ihn `undo` vorher zurück, sagt `arrived` nein, und er darf nicht mehr geschehen. */
  expectStep(): { arrived(): boolean } {
    const step = {};
    this.expected.push(step);
    return { arrived: () => { const at = this.expected.indexOf(step); if (at >= 0) this.expected.splice(at, 1); return at >= 0; } };
  }

  undo(): UndoOutcome {
    if (this.expected.pop()) return { name: null, applied: 0, skipped: 0, droppedSteps: 0 };
    return this.step(true);
  }
  redo(): UndoOutcome {
    return this.step(false);
  }

  /** Nur zurückdrehen, was der Schritt selbst geändert hat (keine fremde Änderung überschreiben, siehe `restored`). */
  private step(undo: boolean): UndoOutcome {
    const outcome: UndoOutcome = { name: null, applied: 0, skipped: 0, droppedSteps: 0 };
    const stack = undo ? this.undoStack : this.redoStack;
    for (let entry = stack.pop(); entry; entry = stack.pop()) {
      const done = this.applyEntry(entry, undo, outcome);
      if (done === "unsaved") stack.push(entry);
      if (done) return outcome;
    }
    return outcome;
  }

  /**
   * Der oberste Undo-Schritt als Kennung – direkt nach einer Transaktion gelesen ist es deren Schritt. Damit kann
   * genau dieser Schritt später zurückgenommen werden (`undoStep`), auch wenn danach andere dazukamen.
   */
  get lastUndoStep(): number | undefined {
    return this.undoStack[this.undoStack.length - 1]?.seq;
  }

  /** Wann der nächste Schritt entstand, den `undo` bzw. `redo` nähme (Uhr des Stores). */
  stepTime(kind: "undo" | "redo"): number | undefined {
    const stack = kind === "undo" ? this.undoStack : this.redoStack;
    return stack[stack.length - 1]?.time;
  }

  /**
   * Genau einen Schritt zurücknehmen, egal wo er im Stapel liegt (Agent nimmt seinen letzten Aufruf zurück; der Mensch
   * klickt „Undo“ an einer Agenten-Aktion). Wie `undo`: Felder, die seither jemand geändert hat,
   * bleiben; trifft das dieselbe Stelle, bleibt der ganze Record (`skipped`). `name: null`: den Schritt gibt es nicht mehr.
   */
  undoStep(seq: number): UndoOutcome {
    const outcome: UndoOutcome = { name: null, applied: 0, skipped: 0, droppedSteps: 0 };
    const i = this.undoStack.findIndex((e) => e.seq === seq);
    if (i < 0) return outcome;
    const [entry] = this.undoStack.splice(i, 1);
    // Liegt er nicht oben, gehört er nicht in die Redo-Reihe des Nutzers (⌘⇧Z würde sonst etwas Fremdes zurückholen).
    const top = i === this.undoStack.length;
    if (this.applyEntry(entry!, true, outcome, top) === "unsaved") this.undoStack.splice(i, 0, entry!);
    return outcome;
  }

  /**
   * Einen Schritt anwenden; `false`: nichts mehr davon ist so, wie der Schritt es hinterlassen hat. `true` mit `applied` 0:
   * er bleibt stehen, weil sonst Blöcke unerreichbar wären. `"unsaved"`: das Speichern ist gescheitert, nichts hat sich
   * geändert – der Schritt gehört zurück auf seinen Stapel.
   */
  private applyEntry(entry: UndoEntry, undo: boolean, outcome: UndoOutcome, keep = true): boolean | "unsaved" {
    {
      const restore = undo ? entry.before : entry.after;
      const expect = undo ? entry.after : entry.before;
      let keys: RecordKeyString[] = [];
      const merged = new Map<RecordKeyString, WireRecord>();
      /** Zeilen, deren Relation inzwischen jemand ganz anders gewählt hat. */
      const replaced = new Set<string>();
      let skipped = 0;
      // BSD-604: ID je Schlüssel einmal bestimmen, nicht in jedem Vergleich (100 000 Records: ~1,7 Mio. Vergleiche)
      const sorted = [...restore.keys()].map((k) => [k, parseKey(k).id] as const)
        .sort(([, x], [, y]) => (x < y ? -1 : x > y ? 1 : 0))
        .map(([k]) => k);
      for (const key of sorted) {
        const current = this.record(key);
        if (!WorkspaceStore.sameContent(current, expect.get(key))) {
          if (replacedRelation(expect.get(key), restore.get(key), current)) { skipped += 1; replaced.add(parseKey(key).id); continue; }
          const both = this.restored(expect.get(key), restore.get(key), current);
          if (!both) { skipped += 1; continue; }
          merged.set(key, both);
        }
        keys.push(key);
      }
      if (replaced.size > 0) {
        // Bleibt die fremde Wahl, dann auch auf der Gegenseite
        for (const key of keys) {
          const side = keepingLinks(merged.get(key) ?? restore.get(key), this.record(key), replaced);
          if (side) merged.set(key, side);
        }
        const changing = keys.filter((key) => !merged.has(key) || !WorkspaceStore.sameContent(merged.get(key), this.record(key)));
        skipped += keys.length - changing.length;
        keys = changing;
      }
      const unsafe = this.cyclicMoves(keys, (key) => merged.get(key) ?? restore.get(key));
      if (unsafe.size > 0) {
        skipped += unsafe.size;
        keys = keys.filter((key) => !unsafe.has(key));
      }
      // Mit einer Datenbank gingen alle ihre Spalten, auch solche, die ein anderes Gerät seither angelegt oder geändert
      // hat. Dann bleibt der ganze Schritt stehen: eine Datenbank ohne ihren Block wäre nirgends mehr zu sehen.
      if (keys.some((k) => k.startsWith("database:") && !restore.get(k) && this.changedElsewhere(parseKey(k).id, expect))) {
        skipped += keys.length;
        keys.length = 0;
      }
      outcome.name = entry.name;
      outcome.skipped += skipped;
      if (keys.length === 0) {
        outcome.droppedSteps += 1;
        // Darf ein Schritt nur nicht zurück, weil sonst Blöcke unerreichbar wären, endet der Aufruf hier. Der nächstältere
        // Schritt hätte damit nichts zu tun, und ihn nähme niemand bewusst zurück. Der nächste Aufruf kommt weiter.
        return unsafe.size > 0;
      }
      const tx = new Tx(this);
      tx.batch = true;
      for (const key of keys) {
        const value = WorkspaceStore.keepingOpenState(merged.get(key) ?? restore.get(key), this.record(key));
        if (value) tx.put(value);
        else tx.remove(key);
      }
      let failed: { error: unknown } | undefined;
      try {
        if (!this.commit(tx, entry.name, undefined, undo ? "undo" : "redo", false)) {
          outcome.name = null;
          return "unsaved";
        }
      } catch (error) {
        // Gespeichert, nur ein Beobachter hat geworfen: der Schritt gilt.
        if (!tx.committed) throw error;
        failed = { error };
      }
      outcome.applied = keys.length;
      const applied = new Set(keys);
      const moved: UndoEntry = {
        seq: entry.seq,
        name: entry.name,
        coalesceKey: undefined,
        time: entry.time,
        // BSD-604: Set statt keys.includes – quadratisch kostete das Undo der Spalte „ID“ bei 100 000 Zeilen 23 s
        before: new Map([...entry.before].filter(([k]) => applied.has(k))),
        after: new Map([...entry.after].filter(([k]) => applied.has(k))),
      };
      if (keep) (undo ? this.redoStack : this.undoStack).push(moved);
      if (failed) throw failed.error;
      return true;
    }
  }

  /** Ein anderes Fenster oder Gerät hat denselben Block seither geändert: nur die eigenen Felder zurück. `undefined`: dieselbe Stelle. */
  private restored(expect: Snapshot, restore: Snapshot, current: Snapshot): WireRecord | undefined {
    if (!expect || !restore || !current || current.kind !== "block") return undefined;
    return mergeBlockEdit(expect, restore, current, singleRelations(this, current.data.id));
  }

  /**
   * Blöcke, die an ihren alten Ort zurück sollen, obwohl der inzwischen in ihnen selbst liegt: Beide hingen danach nur noch
   * aneinander und wären von oben nicht mehr erreichbar. Sie bleiben, wo sie sind, samt nötigen Eltern.
   */
  private cyclicMoves(keys: readonly RecordKeyString[], target: (key: RecordKeyString) => Snapshot): Set<RecordKeyString> {
    const moves = new Map<string, string>(), unsafe = new Set<RecordKeyString>(), reachesTop = new Set<string>();
    const restored = new Map<string, string>(), owners = new Map<string, string>(), removing = new Set<string>();
    for (const key of keys) {
      const next = target(key);
      if (next?.kind === "block") {
        const { id, parent } = next.data, now = this.blocks.get(id);
        // Durch wieder angelegte Blöcke hindurchgehen, aber nur echte Verschiebungen zurücknehmen.
        if (!now) restored.set(id, parent);
        else if (now.parent !== parent) moves.set(id, parent);
      } else if (next?.kind === "database") owners.set(next.data.id, next.data.blockID);
      else if (!next && key.startsWith("block:")) removing.add(key.slice(6));
    }
    for (const start of [...moves.keys()]) {
      const path = new Set<string>();
      for (let id: string | undefined = start; id !== undefined && !reachesTop.has(id);) {
        if (path.has(id)) {
          // Den ersten zurückgesetzten Block im Kreis stehen lassen und von vorn prüfen
          const all: string[] = [...path], moved = all.slice(all.indexOf(id)).find((x) => moves.has(x));
          if (moved === undefined) break;
          moves.delete(moved);
          unsafe.add(keyOf("block", moved));
          path.clear();
          id = start;
          continue;
        }
        path.add(id);
        const parent: string | undefined = moves.get(id) ?? restored.get(id) ?? this.blocks.get(id)?.parent;
        id = parent?.startsWith("d:") ? owners.get(parent.slice(2)) ?? this.databases.get(parent.slice(2))?.blockID : parent?.startsWith("b:") ? parent.slice(2) : undefined;
      }
      for (const id of path) reachesTop.add(id);
    }
    // Beim umgekehrten Schritt kann inzwischen etwas in der Spalte stehen, das der Schritt nicht mitnimmt.
    // Die Spalte und ihre mitgelöschten äußeren Rahmen müssen dann ebenfalls bleiben.
    if (this.lazySource && removing.size > 1) {
      const groups: string[] = [];
      for (const id of removing) {
        const b = this.blocks.get(id);
        if (b && !this.isTrashable(b)) groups.push("b:" + id);
      }
      this.loadGroups(groups);
    }
    for (const start of removing) {
      const block = this.blocks.get(start);
      if (!block || this.isTrashable(block)) continue;
      if (!this.children("b:" + start).some((child) => !removing.has(child) && !moves.has(child))) continue;
      for (let id = start; removing.delete(id);) {
        unsafe.add(keyOf("block", id));
        const parent = this.blocks.get(id)?.parent;
        if (!parent?.startsWith("b:")) break;
        id = parent.slice(2);
      }
    }
    return unsafe;
  }

  /** Hat ein anderes Gerät eine Spalte dieser Datenbank angelegt oder geändert, seit der Schritt sie hinterließ? */
  private changedElsewhere(databaseID: string, expect: ReadonlyMap<RecordKeyString, Snapshot>): boolean {
    return this.propertyRecordsOf(databaseID).some((p) => {
      const key = keyOf("property", p.id);
      return p.stamp !== undefined && p.stamp.node !== this.clock.node && !WorkspaceStore.sameContent(this.record(key), expect.get(key));
    });
  }

  /** Gleicher Inhalt, ohne Stempel, Änderungszeit, Bearbeiter und Auf/Zu-Zustand von Toggles. */
  static sameContent(a: Snapshot, b: Snapshot): boolean {
    if (!a || !b) return a === b;
    if (a.kind !== b.kind) return false;
    if (a.data === b.data) return true;
    const strip = (r: WireRecord) => {
      // flache Kopien reichen: verglichen wird nur, nichts geändert (BSD-604: structuredClone kostete bei vielen Echos)
      const d = { ...r.data } as Record<string, unknown>;
      delete d.stamp;
      delete d.updatedAt;
      if (r.kind === "block") {
        delete d.updatedBy;
        const props = d.props ? { ...(d.props as Record<string, unknown>) } : undefined;
        if (props) {
          d.props = props;
          delete props.isOpen;
          if (Object.keys(props).length === 0) delete d.props;
        }
      }
      return d;
    };
    return same(strip(a), strip(b));
  }

  static keepingOpenState(value: Snapshot, current: Snapshot): Snapshot {
    if (value?.kind !== "block" || current?.kind !== "block") return value;
    const open = current.data.props?.isOpen;
    if (value.data.props?.isOpen === open) return value;
    const c = structuredClone(value) as { kind: "block"; data: Block };
    const props = { ...(c.data.props ?? {}) };
    if (open === undefined) delete props.isOpen;
    else props.isOpen = open;
    if (Object.keys(props).length === 0) delete c.data.props;
    else c.data.props = props;
    return c;
  }

  // MARK: Remote

  /** Records eines anderen Geräts einspielen (Last-Writer-Wins pro Record, gestempelte Tombstones). */
  /**
   * `force` (BSD-285): Records, die der Server abgelehnt hat (Freigabe ohne Bearbeiten-Recht) – seine Kopie gilt,
   * auch wenn die lokale Version einen neueren Stempel trägt; die lokale Änderung käme sonst nie an und bliebe stehen.
   */
  applyRemote(records: WireRecord[], deletions: RecordKeyString[] = [], deletionStamps = new Map<RecordKeyString, Stamp>(), force?: ReadonlySet<RecordKeyString>, opts: { keepUnknownDeletions?: boolean } = {}): RemoteMergeResult {
    const tx = new Tx(this);
    // Löschungen von etwas, das hier schon fehlt. Bliebe der ältere Zeitpunkt stehen, nähme dieser Stand später eine
    // Bearbeitung von dazwischen an, die das löschende Gerät für immer ablehnt: beide liefen auseinander.
    const later = new Map<RecordKeyString, Stamp>();
    tx.lww = true;
    tx.batch = true;
    const stale: RecordKeyString[] = [];
    const tombstoned = new Map<RecordKeyString, Stamp>();
    if (this.lazySource) {
      // Die betroffenen Blöcke in einem Zug holen (Stempelvergleich), statt je Record einzeln nachzufragen.
      const ids: string[] = [];
      for (const r of records) if (r.kind === "block") ids.push(r.data.id);
      for (const k of deletions) if (k.startsWith("block:")) ids.push(k.slice(6));
      this.prefetchBlocks(ids);
    }
    try {
      for (const r of records) {
        if (r.kind === "workspace" && r.data.id !== this.workspace.id) continue; // ein Workspace pro Store (BSD-23)
        const key = recordKey(r);
        this.clock.observe(stampOf(r));
        const local = this.record(key);
        if (local) {
          if (same(local, r)) continue;
          if (!force?.has(key) && compareStamps(stampOf(local), stampOf(r)) > 0) {
            stale.push(key);
            continue;
          }
        } else {
          const ts = this.persistence?.tombstone(key);
          if (ts && !force?.has(key) && compareStamps(ts, stampOf(r)) >= 0) {
            tombstoned.set(key, ts); // hier gelöscht, nachdem diese Version entstand: bleibt gelöscht
            continue;
          }
        }
        tx.putKnown(key, r, local);
      }
      for (const key of deletions) {
        const local = this.record(key);
        const ts = deletionStamps.get(key);
        if (!local) {
          if (ts) {
            this.clock.observe(ts);
            later.set(key, ts);
          }
          continue;
        }
        if (ts) {
          this.clock.observe(ts);
          if (compareStamps(stampOf(local), ts) > 0) {
            stale.push(key);
            continue;
          }
          tx.tombstoneStamps.set(key, ts);
        }
        tx.remove(key);
      }
      // Ohne Speichern darf der Sync seinen Cursor nicht weiterschieben: werfen statt still verwerfen.
      if (!this.commit(tx, "Sync", undefined, "remote", false)) throw new StoreReadOnlyError(this.writeFailure?.message ?? "write failed");
    } catch (e) {
      // Mitten im Einmischen gescheitert: Halbes nur im Speicher ginge beim nächsten Start verloren.
      if (!tx.committed) this.rollback(tx);
      throw e;
    }
    if (later.size > 0) this.persistence?.raiseTombstones?.(later, opts.keepUnknownDeletions === true);
    for (const hook of afterRemoteMerge) hook(this, records);
    return { stale, tombstoned };
  }

  // MARK: Bearbeiten (Ausschnitt; der Rest kommt mit dem Editor in Phase 2)

  /** Tippen: pro Block zu einem Undo-Schritt zusammengefasst. */
  setText(id: string, text: Block["text"]) {
    const b = this.blocks.get(id);
    if (!b || same(b.text ?? "", text ?? "")) return;
    this.transact("Typing", (tx) => tx.update(id, (x) => {
      if (text === undefined || text === "" || (Array.isArray(text) && text.length === 0)) delete x.text;
      else x.text = text;
    }), { coalesce: "text:" + id });
  }

  /** Seite oder eigene Datenbank: kommt in den Papierkorb statt gelöscht zu werden. */
  isTrashable(b: Block): boolean {
    if (b.type === "page" || b.type === "databasePage") return true;
    if (b.type === "databaseInline" || b.type === "databasePage") {
      const db = b.props?.databaseID;
      return db !== undefined && this.databases.get(db)?.blockID === b.id;
    }
    return false;
  }

  /** Blöcke löschen: Seiten/Datenbanken in den Papierkorb, sonst entfernen; darin liegende Seiten werden gerettet (BSD-99). */
  deleteBlocks(ids: string[]) {
    this.transact("Delete", (tx) => this.deleteBlocksIn(tx, ids));
  }

  /** Wie `deleteBlocks`, aber in einer laufenden Transaktion (Editor-Befehle, BSD-382). */
  deleteBlocksIn(tx: Tx, ids: readonly string[]) {
    const now = this.now();
    for (const id of ids) {
      const b = tx.block(id);
      if (!b) continue;
      if (this.isTrashable(b)) tx.update(id, (x) => { x.trashedAt = now; });
      else this.removeSubtreeKeepingPages(id, now, tx);
    }
  }

  private nestedTrashables(id: string): string[] {
    const out: string[] = [];
    const stack = [...this.children("b:" + id)].reverse();
    const seen = new Set<string>([id]);
    while (stack.length) {
      const cur = stack.pop()!;
      const b = this.blocks.get(cur);
      if (!b || seen.has(cur)) continue;
      seen.add(cur);
      if (this.isTrashable(b)) {
        out.push(cur);
        continue;
      }
      stack.push(...[...this.children("b:" + cur)].reverse());
    }
    return out;
  }

  containingPage(id: string): string | undefined {
    let cur = this.blocks.get(id);
    // Grenze gegen Kreise (siehe orphans.ts, breakCycles)
    for (let n = 0; cur && n < 10_000; n++) {
      if (cur.type === "page" || cur.type === "databasePage") return cur.id;
      if (!cur.parent.startsWith("b:")) return undefined;
      cur = this.blocks.get(cur.parent.slice(2));
    }
    return undefined;
  }

  private removeSubtreeKeepingPages(id: string, now: number, tx: Tx) {
    const rescued = this.nestedTrashables(id);
    if (rescued.length) {
      const parent = this.blocks.get(id)?.parent ?? "w";
      let host = "w";
      if (parent.startsWith("b:")) {
        const page = this.containingPage(parent.slice(2));
        if (page) host = "b:" + page;
      } else if (parent.startsWith("d:")) host = parent;
      const keys = this.children(host).map((c) => this.blocks.get(c)!.sk);
      const max = keys.length ? keys.reduce((a, b) => (a > b ? a : b)) : undefined;
      const newKeys = keysBetween(rescued.length, max, undefined);
      rescued.forEach((rid, i) => tx.update(rid, (blk) => {
        blk.parent = host;
        blk.sk = newKeys[i]!;
        if (blk.trashedAt === undefined) blk.trashedAt = now;
        if (host === "w" && blk.type === "databaseInline") blk.type = "databasePage";
      }));
    }
    for (const d of [id, ...this.descendants(id)]) {
      const b = this.blocks.get(d);
      if (b) {
        for (const v of this.views.values()) if (v.blockID === d) tx.remove(keyOf("view", v.id));
        const db = b.props?.databaseID;
        if (db && this.databases.get(db)?.blockID === d) tx.remove(keyOf("database", db));
      }
      tx.remove(keyOf("block", d));
    }
  }

  /** Neuer Sortierschlüssel am Ende eines Elternteils. */
  endKey(parent: string): string {
    const kids = this.children(parent);
    return keyBetween(kids.length ? this.blocks.get(kids[kids.length - 1]!)!.sk : undefined, undefined);
  }
}
