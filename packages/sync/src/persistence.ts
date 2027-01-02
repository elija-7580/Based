// BSD-152 Punkt 1: lokaler Speicher unter dem WorkspaceStore. Gleiches Dateiformat wie BasedCore
// SQLitePersistence.swift: `records(kind, id, data BLOB)` mit dem JSON des Payloads, `meta(key, value BLOB)` und
// das Sync-v2-Change-Log `changes(seq, kind, id, deleted, local, deleted_stamp)` (ein Eintrag pro Record: seine
// neueste Änderung). Fehler werfen `PersistenceError`; der Store wird dann schreibgeschützt (kein RAM-Fallback).
import {
  canonicalStringify,
  compareStamps,
  fastBlock,
  SKELETON_TYPES,
  StampClock,
  keyOf,
  parseStamp,
  safeParseRecord,
  safeParseRecordOfKind,
  WorkspaceStore,
  type Block,
  type LazyPersistence,
  type Persistence,
  type RecordKeyString,
  type RecordKind,
  type SharedStrings,
  type Stamp,
  type StoreOptions,
  type WireRecord,
  type RichText,
} from "@based/core";
import { baseID, baseIDOfKey, decodeBaseRecord, decodeBases, encodeBases, type BlockBase } from "./bases.js";
import { DeletedRecords, withReferences, type DeletedRecord, type LostEdit } from "./deleted-records.js";
import { CURRENT_SCHEMA_VERSION, enablePropertyRecords, hasPropertyRecords, migrate, PersistenceError, setMeta } from "./migrations.js";
import { asInt, asText, first, utf8, type SqlDatabase, type SqlRow } from "./sql.js";

export interface ChangeEntry {
  seq: number;
  key: RecordKeyString;
  deleted: boolean;
  /** Auf diesem Gerät entstanden (wird gepusht) oder per Sync angekommen (nie zurückgepusht). */
  local: boolean;
  /**
   * BSD-220: lokal aus einem /collab-Y.Doc abgeleitet (Spalte `local = 2`): nicht pushen, bei einem Voll-Pull nicht
   * löschen. Swift liest `local != 0` und pusht sie (altes Verhalten, LWW) – die Datei bleibt austauschbar.
   */
  derived: boolean;
  deletedStamp: Stamp | undefined;
  /** Die Löschung trägt einen Stempel, er lässt sich aber nicht lesen (anders als eine Löschung ohne Stempel, vor v3). */
  stampUnreadable?: true;
}

/** Text eines Blocks, wie er über Yjs hinausging. */
export type LiveText = readonly [blockID: string, text: RichText | undefined];

/** Wert der Spalte `changes.local`: 0 angekommen, 1 lokal (pushen), 2 abgeleitet (BSD-220, nicht pushen). */
export const LOCAL_DERIVED = 2;

export interface UndecodableRow {
  key: RecordKeyString;
  error: string;
}

const KINDS = new Set<RecordKind>(["workspace", "block", "database", "view", "property"]);

// ADR 0017 Stufe B: Indizes über Feldern im JSON, ohne die Zeilen umzuschreiben (kein neues Dateiformat: ältere
// Builds öffnen die Datei weiter, SQLite pflegt die Indizes auch für sie; der Rückweg ist DROP INDEX).
// `json_valid` zuerst: eine unlesbare Zeile (BSD-16, bleibt unangetastet) ließe `json_extract` sonst werfen – beim
// Anlegen des Index und bei jedem Schreiben. Abfragen müssen die Ausdrücke wörtlich so verwenden.
const JSON_TEXT = "CAST(data AS TEXT)";
/** Elternteil eines Blocks (`w`, `b:<id>`, `d:<id>`). */
export const PARENT_SQL = `CASE WHEN json_valid(${JSON_TEXT}) THEN json_extract(${JSON_TEXT}, '$.parent') END`;
/** 1 für Gerüst-Blöcke – dieselbe Regel wie `isSkeletonBlock` im Kern (ein Test hält beide gleich). */
export const SKELETON_SQL =
  `CASE WHEN json_valid(${JSON_TEXT}) AND (json_extract(${JSON_TEXT}, '$.type') IN (${SKELETON_TYPES.map((t) => `'${t}'`).join(", ")})` +
  ` OR json_extract(${JSON_TEXT}, '$.trashedAt') IS NOT NULL) THEN 1 END`;
const CLOCK_MAX_KEY = "clock.max";
/** Bis wohin das Log nach Löschungen durchgesehen ist und ihr neuester Stempel (`deletionFloor`). Abgeleitet, darf fehlen. */
const DELETIONS_SEEN_KEY = "clock.deletions";
/** Erst nach so vielen neuen Einträgen lohnt es sich, den Merkzettel neu zu schreiben. */
const DELETIONS_SEEN_STEP = 1000;
const STAMP_MILLIS = "json_extract(deleted_stamp, '$.millis')";
/** `meta`-Schlüssel je Record (`baseID`): Ausgangsstände (`bases`). Ältere Versionen lesen sie nicht. */
const BASE_PREFIX = "sync.base.";
const BASE_END = "sync.base/"; // „/“ folgt im Zeichensatz auf „.“
/** Leere Liste: hier angelegt, noch nie hinausgegangen. */
const NEW_RECORD = "[]";
/** So viele unbestätigte Texte über Yjs je Block merkt sich die Datei höchstens. */
const LIVE_KEPT = 200;
/** Größere Schreibvorgänge (Import, Wiederherstellen) sind kein Tippen: dafür wird nichts gemerkt. */
const BASE_MAX_WRITE = 2000;
/** Wie `SERVER_KEY` und `PUSHED_KEY` in client.ts. */
const BOUND_SERVER_KEY = "sync.v2.server";
/**
 * Es ging schon etwas hinaus, bevor die Datei an eine Adresse gebunden war (die Auskunft des Servers fiel aus): Was ab
 * jetzt geändert wird, kann ein anderes Gerät schon haben.
 */
export const FIRST_PUSH_KEY = "sync.v2.firstPush";
/** Steht, solange nach einem Serverwechsel noch nicht alles hinausging (`PUSH_ALL_KEY` in client.ts). */
const START_OVER_KEY = "sync.v2.pushAll";
const PUSH_CURSOR_KEY = "sync.v2.pushed";
/** Wie `PUSH_DEFERRED_KEY` und `PUSH_ALL_KEY` in client.ts. */
const WAITING_KEYS_KEY = "sync.v2.pushDeferred";
const PUSH_ALL_CURSOR_KEY = "sync.v2.pushAll";
/** Vorhandene Zeile an ihrem Platz ändern: `INSERT OR REPLACE` legte sie hinten neu an und schrieb den Schlüssel-Index mit um. */
const UPSERT_SQL = "INSERT INTO records(kind, id, data) VALUES(?, ?, ?) ON CONFLICT(kind, id) DO UPDATE SET data = excluded.data";
/** Ein Record hat einen Log-Eintrag, seine neueste Änderung: `REPLACE` entfernt den alten (Index `changes_key`) und vergibt eine höhere `seq`. */
const LOG_SQL = "INSERT OR REPLACE INTO changes(kind, id, deleted, local, deleted_stamp) VALUES(?, ?, ?, ?, ?)";
const TOMBSTONE_LOOKUPS = 1000;
/** Zeilen je Stück beim Durchlauf über die ganze Tabelle (`scanRecords`): begrenzt den Speicher, ein Text je Stück. */
const SCAN_BATCH = 2048;
export const LAZY_INDEXES = ["records_parent", "records_skeleton"] as const;

/** Eine Zeile aus `records` zu einer Kennung (`baseID`); `undefined`: unlesbar (BSD-16). */
function decodeRow(id: string, text: string): WireRecord | undefined {
  try {
    return decodeBaseRecord(id, JSON.parse(text));
  } catch {
    return undefined;
  }
}

/** Stempel als JSON wie Swift `JSONEncoder` (Reihenfolge egal, Swift liest es zurück). */
export const encodeStamp = (s: Stamp) => JSON.stringify({ millis: s.millis, counter: s.counter, node: s.node });

export function decodeStamp(text: string | undefined): Stamp | undefined {
  if (!text) return undefined;
  try {
    const v = JSON.parse(text) as Partial<Stamp>;
    if (typeof v?.millis === "number" && typeof v.counter === "number" && typeof v.node === "string") {
      return { millis: v.millis, counter: v.counter, node: v.node };
    }
  } catch {
    return parseStamp(text);
  }
  return undefined;
}

const deletionStamp = (value: SqlRow[string] | undefined): { deletedStamp: Stamp | undefined; stampUnreadable?: true } => {
  const text = asText(value), deletedStamp = decodeStamp(text);
  return text && !deletedStamp ? { deletedStamp, stampUnreadable: true } : { deletedStamp };
};

/**
 * Ein Stempel mit halben Millisekunden macht den Record ungültig. Solche Zeilen schrieb ein Gerät, dessen Uhr der
 * Sync korrigierte (BSD-286), bevor die Korrektur auf ganze Millisekunden gerundet wurde. Sie werden mit gerundetem
 * Stempel gelesen statt als unlesbar liegen zu bleiben; die Datei ändert sich erst, wenn der Record ohnehin
 * geschrieben wird. `undefined`, wenn der Stempel nicht der Grund ist.
 */
function withWholeStamp(data: unknown): unknown {
  const stamp = (data as { stamp?: { millis?: unknown } } | null)?.stamp;
  if (!stamp || typeof stamp !== "object" || typeof stamp.millis !== "number" || !Number.isFinite(stamp.millis) || Number.isInteger(stamp.millis)) return undefined;
  return { ...(data as object), stamp: { ...stamp, millis: Math.round(stamp.millis) } };
}

/**
 * Steht in einer flach gelesenen Liste je Zeile genau eine Gruppe (Nummer, Art, ID, Daten), in aufsteigender Reihenfolge
 * bis `last`? Daten, die kein einzelner JSON-Wert sind, verschieben die Gruppen – dann stimmt das nicht mehr.
 */
function isWholeBatch(flat: unknown, rows: number, after: number, last: number, mark: number): flat is unknown[] {
  if (!Array.isArray(flat) || flat.length !== rows * 5) return false;
  let prev = after;
  for (let i = 0; i < flat.length; i += 5) {
    const r = flat[i] as unknown;
    if (typeof r !== "number" || r <= prev || typeof flat[i + 1] !== "string" || typeof flat[i + 2] !== "string" || flat[i + 4] !== mark) return false;
    prev = r;
  }
  return prev === last;
}

/** SQLite sucht die Zeilen ab; JSON und Prüfung laufen nur für Treffer. LIKE unterscheidet bei ASCII nicht nach Groß/Klein, instr sucht genau. */
function hintFilter(containing: readonly string[], ignoreCase: boolean): { where: string; params: string[] } {
  if (containing.length === 0) return { where: "", params: [] };
  const one = ignoreCase ? `${JSON_TEXT} LIKE ? ESCAPE '\\'` : `instr(${JSON_TEXT}, ?) > 0`;
  return {
    where: ` AND (${containing.map(() => one).join(" OR ")})`,
    params: ignoreCase ? containing.map((c) => `%${c.replace(/[\\%_]/g, "\\$&")}%`) : [...containing],
  };
}

export class SqlitePersistence implements Persistence {
  /** Zeilen, die diese Version nicht lesen kann: bleiben unangetastet in der Datei und werden nie gepusht (BSD-16). */
  undecodable: UndecodableRow[] = [];
  private undecodableKeys = new Set<RecordKeyString>();

  /** Was zu gelöschten Records gemerkt ist, bis sie zurück sind (`deleted-records.ts`). */
  private readonly deleted: DeletedRecords;

  constructor(readonly db: SqlDatabase) {
    migrate(db);
    this.deleted = new DeletedRecords(db);
  }

  /** Eine Zeile aus `records` prüfen; unlesbare werden vermerkt (einmal je Schlüssel) und übersprungen. */
  private decode(row: SqlRow, kindOf?: RecordKind): WireRecord | undefined {
    const kind = kindOf ?? (asText(row.kind) as RecordKind);
    const id = asText(row.id) ?? "";
    const key = keyOf(kind, id);
    const fail = (error: string) => {
      if (!this.undecodableKeys.has(key)) {
        this.undecodableKeys.add(key);
        this.undecodable.push({ key, error });
      }
      return undefined;
    };
    if (!KINDS.has(kind)) return fail(`unknown record kind ${kind}`);
    let data: unknown;
    try {
      data = JSON.parse(asText(row.data) ?? "");
    } catch (e) {
      return fail(String(e));
    }
    return this.decodeParsed(kind, id, data);
  }

  /** Wie `decode`, für eine Zeile, deren JSON schon gelesen ist (`scanRecords`). Dieselbe Prüfung, dieselben Meldungen. */
  private decodeParsed(kind: RecordKind, id: string, data: unknown, pool?: SharedStrings): WireRecord | undefined {
    if (kind === "block") {
      // Gewöhnliche Blöcke: gleiche Prüfung, ohne den Weg durch Zod (`fastBlock`); sonst entscheidet Zod wie immer.
      const block = fastBlock(data, pool);
      if (block?.id === id) return { kind, data: block };
    }
    const fail = (error: string) => {
      const key = keyOf(kind, id);
      if (!this.undecodableKeys.has(key)) {
        this.undecodableKeys.add(key);
        this.undecodable.push({ key, error });
      }
      return undefined;
    };
    if (!KINDS.has(kind)) return fail(`unknown record kind ${kind}`);
    const parsed = safeParseRecordOfKind(kind, data);
    // Die Zeile gilt unter ihrem eigenen Schlüssel. Nennen ihre Daten eine andere ID (beschädigte Datei), stünde sonst
    // ein fremder Record an der Stelle des echten.
    const own = (r: WireRecord) => (r.data.id === id ? r : fail(`the row's data belongs to another id (${r.data.id})`));
    if (parsed.ok) return own(parsed.record);
    const repaired = withWholeStamp(data);
    const again = repaired === undefined ? undefined : safeParseRecordOfKind(kind, repaired);
    return again?.ok ? own(again.record) : fail(parsed.error.message);
  }

  /**
   * Alle Zeilen aus `records` (optional nur eine Art), in der Reihenfolge der Datei. Ein Durchlauf über die ganze
   * Tabelle kostete im Browser vor allem den Weg je Zeile aus SQLite-WASM heraus (18.11., 113 000 Records, WebKit:
   * 0,8–1,0 s von 1,8 s; dazu je Zeile ein eigenes `TextDecoder.decode` und `JSON.parse`). Darum setzt SQLite je
   * `SCAN_BATCH` Zeilen einen JSON-Text zusammen, der in einem Stück herauskommt und einmal gelesen wird.
   *
   * Gleich bleibt, was geprüft wird: Jede Zeile läuft durch dieselbe Schema-Prüfung. Eine Zeile, deren Daten kein
   * gültiges JSON sind (`json_valid`), wird einzeln über `decode` gelesen – mit derselben Fehlermeldung wie bisher.
   * Lässt sich ein Stück nicht lesen (z. B. ein NUL-Zeichen in den Daten), wird genau dieses Stück Zeile für Zeile
   * gelesen. Die Datei wird nie verändert.
   */
  private scanRecords(only: RecordKind | undefined, each: (r: WireRecord) => void, skip?: (id: string) => boolean): void {
    const pool: SharedStrings = new Map();
    for (let after: number | undefined = 0; after !== undefined; ) after = this.scanChunk(after, only, each, skip, pool);
  }

  /** Ein Stück von `scanRecords` hinter der Zeile `after`; gibt die letzte gelesene Zeile zurück, am Ende `undefined`. */
  private scanChunk(after: number, only: RecordKind | undefined, each: (r: WireRecord) => void, skip?: (id: string) => boolean, pool?: SharedStrings, limit = SCAN_BATCH): number | undefined {
    // NOT INDEXED: der Reihe nach durch die Tabelle. Mit einem Index über `kind` (auch dem des Schlüssels) sammelt und
    // sortiert SQLite sonst für jedes Stück alle Zeilen der Art (gemessen 25.12.: 42 statt 4 ms je 1 024 Zeilen).
    const range = `FROM records NOT INDEXED WHERE rowid > ?${only ? ` AND kind = '${only}'` : ""} ORDER BY rowid LIMIT ${limit}`;
    const row = (kind: string, id: string, data: unknown) => {
      if (skip?.(id)) return;
      const r = this.decodeParsed(kind as RecordKind, id, data, pool);
      if (r) each(r);
    };
    // Der übliche Weg: alle Werte in einer flachen Liste (Zeilennummer, Art, ID, Daten …), ohne jede Zeile vorher von
    // SQLite prüfen zu lassen. Eine kaputte Zeile macht die ganze Liste unlesbar oder verschiebt sie; beides fällt hier
    // auf, bevor ein Record daraus wird, und dann liest der gründliche Weg darunter dasselbe Stück.
    // Hinter jeder Zeile steht `mark`, eine Zufallszahl: Zwischen zweien steht genau eine Zeile, also genau ein JSON-Wert.
    // Ohne sie konnten zwei kaputte Zeilen, die einander ergänzen, die gültige zwischen ihnen verschlucken und ersetzen.
    const mark = 1 + Math.floor(Math.random() * 1e9);
    let flat: unknown[] | undefined;
    let end: number | undefined;
    try {
      const head = first(this.db, `SELECT max(r) AS last, count(*) AS n, '[' || group_concat(j) || ']' AS batch FROM (SELECT rowid AS r, rowid || ',' || json_quote(kind) || ',' || json_quote(id) || ',' || ${JSON_TEXT} || ',${mark}' AS j ${range})`, [after]);
      if (head?.last == null) return undefined;
      const parsed = JSON.parse(asText(head.batch) ?? "") as unknown;
      end = asInt(head.last);
      if (isWholeBatch(parsed, asInt(head.n), after, end, mark)) flat = parsed;
    } catch {
      // unlesbar oder zu groß: gründlich, siehe unten
    }
    if (flat) {
      for (let i = 0; i < flat.length; i += 5) row(flat[i + 1] as string, flat[i + 2] as string, flat[i + 3]);
      return end;
    }
    // Stück mit einer kaputten Zeile: SQLite prüft jede einzeln (`json_valid`).
    let rows: { r: number; k: string; i: string; d?: unknown; x?: 1 }[] | undefined;
    let last = after;
    try {
      const head = first(this.db, `SELECT max(r) AS last, '[' || group_concat(j) || ']' AS batch FROM (SELECT rowid AS r, '{"r":' || rowid || ',"k":' || json_quote(kind)` +
        ` || ',"i":' || json_quote(id) || CASE WHEN json_valid(${JSON_TEXT}) THEN ',"d":' || ${JSON_TEXT} ELSE ',"x":1' END || '}' AS j ${range})`, [after]);
      if (head?.last == null) return undefined;
      last = asInt(head.last);
      rows = JSON.parse(asText(head.batch) ?? "") as typeof rows;
    } catch {
      rows = undefined;
    }
    if (rows) {
      for (const r of rows) {
        if (r.x) this.scanRow(r.r, each, skip);
        else row(r.k, r.i, r.d);
      }
      return last;
    }
    // Rückweg für ein Stück: Zeile für Zeile.
    end = undefined;
    for (const r of this.db.all(`SELECT rowid AS r, kind, id, data ${range}`, [after])) {
      end = asInt(r.r);
      if (skip?.(asText(r.id) ?? "")) continue;
      const got = this.decode(r);
      if (got) each(got);
    }
    return end;
  }

  private scanRow(rowid: number, each: (r: WireRecord) => void, skip?: (id: string) => boolean): void {
    const row = first(this.db, "SELECT kind, id, data FROM records WHERE rowid = ?", [rowid]);
    if (!row || skip?.(asText(row.id) ?? "")) return;
    const r = this.decode(row);
    if (r) each(r);
  }

  // MARK: Laden nach Bedarf (ADR 0017 Stufe B)

  /** Legt die beiden Indizes an, falls sie fehlen (einmalig; bei 520 000 Records rund 1,5 s nativ). */
  ensureLazyIndexes(): void {
    this.guard("lazy indexes", () => {
      this.db.exec(`
        CREATE INDEX IF NOT EXISTS records_parent ON records(${PARENT_SQL}) WHERE kind = 'block';
        CREATE INDEX IF NOT EXISTS records_skeleton ON records(kind, id) WHERE kind = 'block' AND ${SKELETON_SQL} = 1;
      `);
    });
  }

  /** Rückweg: die Indizes wieder entfernen (die Datei ist danach wie vorher). */
  dropLazyIndexes(): void {
    this.guard("lazy indexes", () => { for (const name of LAZY_INDEXES) this.db.exec(`DROP INDEX IF EXISTS ${name}`); });
  }

  private blocksOf(rows: SqlRow[], out: Block[]) {
    for (const row of rows) {
      const r = this.decode(row, "block");
      if (r?.kind === "block") out.push(r.data);
    }
  }

  readonly lazy: LazyPersistence = {
    loadSkeleton: () => {
      this.ensureLazyIndexes();
      return this.guard("load", () => {
        const out: WireRecord[] = [];
        const add = (r: WireRecord | undefined) => { if (r) out.push(r); };
        for (const row of this.db.all("SELECT kind, id, data FROM records WHERE kind != 'block'")) add(this.decode(row));
        // Wie `scanChunk` in Stücken, je Stück ein Text aus SQLite; hier der Reihe nach über den Index (kind, id).
        const pool: SharedStrings = new Map();
        for (let after = "", op = ">="; ; op = ">") {
          const range = `FROM records WHERE kind = 'block' AND ${SKELETON_SQL} = 1 AND id ${op} ? ORDER BY id`;
          let flat: unknown[] | undefined;
          try {
            const head = first(this.db, `SELECT count(*) AS n, '[' || group_concat(j) || ']' AS batch FROM (SELECT json_quote(id) || ',' || ${JSON_TEXT} AS j ${range} LIMIT ${SCAN_BATCH})`, [after]);
            if (asInt(head?.n) === 0) break;
            const parsed = JSON.parse(asText(head?.batch) ?? "") as unknown;
            if (Array.isArray(parsed) && parsed.length === asInt(head?.n) * 2 && parsed.every((x, i) => i % 2 === 1 || typeof x === "string")) flat = parsed;
          } catch {
            // Zeile für Zeile, siehe unten
          }
          if (!flat) {
            // Eine unlesbare Zeile (selten): den Rest einzeln lesen.
            for (const row of this.db.all(`SELECT kind, id, data ${range}`, [after])) add(this.decode(row));
            break;
          }
          for (let i = 0; i < flat.length; i += 2) add(this.decodeParsed("block", (after = flat[i] as string), flat[i + 1], pool));
        }
        return out;
      });
    },
    // Je ID und je Elternteil eine eigene (vorbereitete) Abfrage: Mit `IN (…)` über dem Index-Ausdruck sucht SQLite
    // die ganze Tabelle ab (gemessen 17.11.: 1,4 s statt 0,05 ms bei 520 000 Zeilen).
    loadBlocks: (ids) =>
      this.guard("load", () => {
        const out: Block[] = [];
        for (const id of ids) this.blocksOf(this.db.all("SELECT id, data FROM records WHERE kind = 'block' AND id = ?", [id]), out);
        return out;
      }),
    loadChildren: (parents) =>
      this.guard("load", () => {
        const out: Block[] = [];
        for (const parent of parents) this.blocksOf(this.db.all(`SELECT id, data FROM records WHERE kind = 'block' AND ${PARENT_SQL} = ?`, [parent]), out);
        return out;
      }),
    loadRemaining: (skip) =>
      this.guard("load", () => {
        const out: Block[] = [];
        this.scanRecords("block", (r) => { if (r.kind === "block") out.push(r.data); }, skip);
        return out;
      }),
    loadRemainingChunk: (after, limit, skip) =>
      this.guard("load", () => {
        const blocks: Block[] = [];
        const next = this.scanChunk(after, "block", (r) => { if (r.kind === "block") blocks.push(r.data); }, skip, new Map(), limit);
        return { blocks, next };
      }),
    scanBlocks: (containing, each, opts) =>
      this.guard("load", () => {
        const { where, params } = hintFilter(containing, opts?.ignoreCase === true);
        const out: Block[] = [];
        this.blocksOf(this.db.all(`SELECT id, data FROM records WHERE kind = 'block'${where}`, params), out);
        for (const b of out) each(b);
      }),
    scanBlocksChunk: (after, limit, containing, opts) =>
      this.guard("load", () => {
        // Nach Zeilennummern abgemessen, nicht nach Treffern: jedes Stück liest gleich viel, auch wenn nichts passt.
        const upTo = after + limit;
        const { where, params } = hintFilter(containing, opts?.ignoreCase === true);
        const blocks: Block[] = [];
        this.blocksOf(this.db.all(`SELECT id, data FROM records NOT INDEXED WHERE rowid > ? AND rowid <= ? AND kind = 'block'${where}`, [after, upTo, ...params]), blocks);
        // Lücken in den Nummern (jedes Überschreiben vergibt eine neue) in einem Schritt überspringen.
        const next = first(this.db, "SELECT min(rowid) AS r FROM records NOT INDEXED WHERE rowid > ?", [upTo])?.r;
        return { blocks, next: next == null ? undefined : asInt(next) - 1 };
      }),
    countBlocks: () => this.guard("load", () => asInt(first(this.db, "SELECT count(*) AS n FROM records WHERE kind = 'block'")?.n)),
    clockFloor: (maxMillis) => this.guard("load", () => this.readClockMax(maxMillis)),
  };

  /**
   * Neuester Stempel der Datei, gemerkt in `meta` zusammen mit dem Stand des Change-Logs. Passt der nicht mehr (ein
   * Build ohne dieses Merken hat geschrieben) oder fehlt der Eintrag, wird einmal über alle Zeilen gesucht. Stempel,
   * die beim Schreiben weiter als `StampClock.maxDrift` in der Zukunft lagen, zählen nicht (die Uhr lehnt sie ab).
   */
  private clockMax: Stamp | undefined;
  private tracksClock = false;
  private readClockMax(maxMillis: number): Stamp | undefined {
    const seq = this.maxSeq();
    try {
      const saved = JSON.parse(this.meta(CLOCK_MAX_KEY) ?? "null") as { seq?: number; stamp?: string } | null;
      const stamp = saved ? decodeStamp(saved.stamp) : undefined;
      if (saved && saved.seq === seq && (!stamp || stamp.millis <= maxMillis)) {
        this.tracksClock = true;
        return (this.clockMax = stamp);
      }
    } catch {
      // unlesbar: neu bestimmen
    }
    const millis = `json_extract(${JSON_TEXT}, '$.stamp.millis')`;
    const row = first(this.db, `SELECT data FROM records WHERE json_valid(${JSON_TEXT}) AND ${millis} <= ${Math.floor(maxMillis)} ORDER BY ${millis} DESC, json_extract(${JSON_TEXT}, '$.stamp.counter') DESC, json_extract(${JSON_TEXT}, '$.stamp.node') DESC LIMIT 1`);
    let max: Stamp | undefined;
    try {
      const s = (JSON.parse(asText(row?.data) ?? "null") as { stamp?: Partial<Stamp> } | null)?.stamp;
      if (s && typeof s.millis === "number" && typeof s.counter === "number" && typeof s.node === "string") max = { millis: s.millis, counter: s.counter, node: s.node };
    } catch {
      // keine lesbare Zeile
    }
    this.clockMax = max;
    this.tracksClock = true;
    try {
      this.saveClockMax();
    } catch {
      // nicht beschreibbar: beim nächsten Öffnen wieder suchen
    }
    return max;
  }
  private saveClockMax(): void {
    setMeta(this.db, CLOCK_MAX_KEY, JSON.stringify({ seq: this.maxSeq(), stamp: this.clockMax ? encodeStamp(this.clockMax) : undefined }));
  }

  private guard<T>(what: string, body: () => T): T {
    try {
      return body();
    } catch (e) {
      if (e instanceof PersistenceError) throw e;
      throw new PersistenceError(`${what}: ${e instanceof Error ? e.message : String(e)}`, "sqlite");
    }
  }

  loadAll(): WireRecord[] {
    return this.guard("load", () => {
      const out: WireRecord[] = [];
      this.undecodable = [];
      this.undecodableKeys.clear();
      // ADR 0017 A1: in Stücken – sonst liegen alle Zeilen als BLOB, als Text und als Objekt gleichzeitig im Speicher.
      this.scanRecords(undefined, (r) => out.push(r));
      return out;
    });
  }

  /** Server-local metadata must commit or roll back with the records it describes.
   * Runs synchronously before any record changes, inside the existing transaction. */
  private beforeUpserts?: (records: readonly WireRecord[]) => void;
  onBeforeUpserts(callback: (records: readonly WireRecord[]) => void): () => void {
    if (this.beforeUpserts) throw new Error("A write callback is already installed");
    this.beforeUpserts = callback;
    return () => { if (this.beforeUpserts === callback) delete this.beforeUpserts; };
  }

  /** Schreibt in jeder Transaktion von `write` höchstens einen Meta-Wert mit: beides oder nichts (`arriving.ts`). */
  alongside?: { step(upserts: readonly WireRecord[], deletions: readonly RecordKeyString[]): readonly [key: string, value: string] | undefined; saved(): void };

  write(upserts: WireRecord[], deletions: RecordKeyString[], tombstones: Map<RecordKeyString, Stamp>, local: boolean, derived = false): void {
    const flag = derived ? LOCAL_DERIVED : local ? 1 : 0;
    this.guard("write", () => {
      const later = new Map(this.later);
      // Einmal: Was ein Beobachter dieser Änderung gleich selbst schreibt, hat damit nichts zu tun
      const staged = this.stagedBases;
      this.stagedBases = undefined;
      this.db.exec("BEGIN IMMEDIATE");
      try {
        const logChange = (kind: string, id: string, deleted: boolean, stamp: Stamp | undefined, own = flag) => {
          this.db.run(LOG_SQL, [
            kind,
            id,
            deleted ? 1 : 0,
            own,
            deleted && stamp ? encodeStamp(stamp) : null,
          ]);
        };
        // Aus dem Y.Doc abgeleitet, aber es wartet noch eine eigene Änderung an diesem Record: die muss weiter hinaus.
        const waits = derived ? this.stillToSend(upserts) : new Set<WireRecord>();
        if (!derived) this.keepBases(upserts, deletions, flag === 1);
        if (staged) this.writeBases(staged);
        const step = this.alongside?.step(upserts, deletions);
        if (step) setMeta(this.db, step[0], step[1]);
        this.beforeUpserts?.(upserts);
        for (const r of upserts) {
          this.db.run(UPSERT_SQL, [r.kind, r.data.id, utf8(canonicalStringify(r.data))]);
        }
        // Erst alle Zeilen, dann das Log: Tabelle und Index bleiben je Durchgang im Seitenpuffer, statt sich zu verdrängen.
        for (const r of upserts) logChange(r.kind, r.data.id, false, undefined, waits.has(r) ? 1 : flag);
        for (const key of deletions) {
          const i = key.indexOf(":");
          const kind = key.slice(0, i), id = key.slice(i + 1);
          this.db.run("DELETE FROM records WHERE kind = ? AND id = ?", [kind, id]);
          logChange(kind, id, true, tombstones.get(key));
          this.noTombstones = false;
        }
        if (this.tracksClock) {
          // ADR 0017 Stufe B: den neuesten Stempel mitführen (siehe `readClockMax`), in derselben Transaktion.
          const limit = Date.now() + StampClock.maxDrift;
          for (const r of upserts) {
            const s = r.data.stamp as Stamp | undefined;
            if (s && s.millis <= limit && (!this.clockMax || compareStamps(s, this.clockMax) > 0)) this.clockMax = s;
          }
          this.saveClockMax();
        }
        this.db.exec("COMMIT");
        if (staged) this.trackBases(staged);
        if (step) this.alongside?.saved();
      } catch (e) {
        try {
          this.db.exec("ROLLBACK");
        } catch {
          // nichts offen
        }
        this.based = undefined; // zurückgedreht: beim nächsten Mal neu lesen
        this.deleted.reload();
        for (const [key, value] of later) this.later.set(key, value);
        throw e;
      }
    });
  }

  /**
   * Records, deren letzter Log-Eintrag noch zum Server muss: hinter dem Push-Cursor, zurückgestellt (davor, aber nicht
   * angekommen) oder nach einem bestätigten Serverwechsel noch nicht übertragen.
   */
  private stillToSend(records: readonly WireRecord[]): Set<WireRecord> {
    const pushed = this.metaInt(PUSH_CURSOR_KEY), all = this.metaInt(PUSH_ALL_CURSOR_KEY);
    let deferred: ReadonlySet<unknown> | undefined;
    const isDeferred = (key: RecordKeyString) => {
      if (!deferred) {
        const text = this.meta(WAITING_KEYS_KEY);
        let list: unknown;
        try {
          list = JSON.parse(text ?? "[]");
        } catch {
          list = [];
        }
        deferred = new Set(Array.isArray(list) ? list : []);
      }
      return deferred.has(key);
    };
    return new Set(records.filter((r) => {
      const key = keyOf(r.kind, r.data.id), e = this.change(key);
      if (!e || e.derived) return false;
      return e.seq > pushed ? e.local || e.seq <= all : isDeferred(key);
    }));
  }

  // MARK: Ausgangsstände für das Zusammenführen (docs/data-format.md, „Ausgangsstände“)

  /** Records (`baseID`) mit gemerktem Ausgangsstand; `undefined`: noch nicht gelesen. */
  private based: Set<string> | undefined;
  private get basedIDs(): Set<string> {
    // Bereich statt LIKE: nutzt den Primärschlüssel
    return (this.based ??= new Set(this.db.all("SELECT key FROM meta WHERE key >= ? AND key < ?", [BASE_PREFIX, BASE_END]).map((r) => (asText(r.key) ?? "").slice(BASE_PREFIX.length))));
  }

  /**
   * In der Transaktion von `write`, vor den Zeilen: Ändert dieses Gerät einen Record, den der Server schon hat, wird
   * dessen Stand von vorher gemerkt – nur damit lässt sich später sagen, was dieses und was ein anderes Gerät geändert
   * hat. Löscht es ihn, bleibt der Stand für das Zurückholen. Ohne Server gibt es nichts zu merken.
   */
  private keepBases(upserts: readonly WireRecord[], deletions: readonly RecordKeyString[], local: boolean): void {
    if (!local) return this.basesOfArrived(upserts, deletions);
    const ids = this.basedIDs, bound = this.meta(BOUND_SERVER_KEY) !== undefined;
    const sent = bound || this.meta(FIRST_PUSH_KEY) !== undefined, pushed = this.metaInt(PUSH_CURSOR_KEY);
    // Der Server hat diese Stände vielleicht noch nicht: Sein älterer sähe aus wie eine Änderung daran
    const startOver = this.metaInt(START_OVER_KEY) > 0;
    const inFile = (kind: string, id: string, text: string) => (startOver ? undefined : this.commonState(kind, id, text, bound, pushed));
    for (const key of deletions) {
      const base = baseIDOfKey(key), i = key.indexOf(":"), kind = key.slice(0, i), id = key.slice(i + 1);
      if (base === undefined) continue;
      let bases: string | undefined;
      if (sent && deletions.length <= BASE_MAX_WRITE) {
        const text = ids.has(base) ? undefined : this.rowText(kind, id);
        // (leere Liste: hier angelegt und nie hinausgegangen, niemand sonst hat ihn)
        bases = ids.has(base) ? this.meta(BASE_PREFIX + base) : text === undefined ? undefined : inFile(kind, id, text);
      }
      const list = decodeBases(base, bases ?? NEW_RECORD), lost = this.deleted.get(base)?.lost;
      const own = ids.has(base) ? this.ownUnsent(base, kind, id, list) : undefined;
      this.forgetBase(base);
      this.deleted.put(base, { at: Date.now(), bases: list, ...(lost ? { lost } : {}), ...(own ? { own } : {}) });
    }
    if (upserts.length > BASE_MAX_WRITE || !sent) return;
    for (const r of upserts) {
      const id = baseID(r.kind, r.data.id);
      if (id === undefined || ids.has(id)) continue;
      const text = this.rowText(r.kind, r.data.id), before = text === undefined ? this.basesRestored(id, bound) : inFile(r.kind, r.data.id, text);
      if (before === undefined) continue;
      setMeta(this.db, BASE_PREFIX + id, before);
      ids.add(id);
    }
  }

  /** Ausgangsstand eines Records, den es hier gerade nicht gab: zurückgeholt der von vor dem Löschen, sonst ist er neu. */
  private basesRestored(id: string, bound: boolean): string | undefined {
    const gone = this.deleted.get(id), bases = encodeBases(gone?.bases ?? []);
    // Was das Löschen verdrängt hat, bleibt gemerkt, bis der Abgleich es einarbeitet (`mergeRestored`)
    if (gone) this.deleted.put(id, { at: gone.at, bases: [], ...(gone.lost ? { lost: gone.lost } : {}) });
    // Neu, niemand sonst hat ihn: Der erste hinausgeschickte Stand wird der Ausgangsstand
    return bases ?? (bound ? NEW_RECORD : undefined);
  }

  private rowText(kind: string, id: string): string | undefined {
    return asText(first(this.db, "SELECT data FROM records WHERE kind = ? AND id = ?", [kind, id])?.data);
  }

  /** Der Stand in der Datei, solange eine eigene Änderung daran noch nicht beim Server war. */
  private ownUnsent(base: string, kind: string, id: string, bases: readonly BlockBase[]): WireRecord | undefined {
    const text = bases.length === 0 ? undefined : this.rowText(kind, id), own = text === undefined ? undefined : decodeRow(base, text);
    return own && this.stillToSend([own]).size > 0 ? withReferences(own, (bases.findLast((b) => !b.open) ?? bases[0])?.record) : undefined;
  }

  /** Der Stand in der Datei als erster Ausgangsstand; `undefined`: Der Server hat ihn nicht, oder er ist unlesbar. */
  private commonState(kind: string, id: string, text: string, bound: boolean, pushed: number): string | undefined {
    const e = this.change(keyOf(kind as RecordKind, id));
    // Hier entstanden und noch nicht bestätigt: Kam der Stand trotzdem an (die Antwort steht aus oder ging verloren), haben
    // ihn vielleicht schon andere, und der nächste Push überschriebe deren Änderung ungesehen (`needsProof`)
    const unconfirmed = e?.local === true && e.seq > pushed;
    if (unconfirmed ? kind !== "block" : !bound) return undefined;
    let before: unknown;
    try {
      before = JSON.parse(text);
    } catch {
      return undefined; // unlesbare Zeile (BSD-16)
    }
    // Aus dem Y.Doc abgeleitet: Den Stempel hat dieses Gerät vergeben, er benennt keinen Stand des Servers
    if (e?.derived && before && typeof before === "object") delete (before as { stamp?: unknown }).stamp;
    return JSON.stringify([{ at: 0, data: before, ...(unconfirmed ? { open: true } : {}) }]);
  }

  private forgetBase(id: string): void {
    this.later.delete(BASE_PREFIX + id);
    if (this.basedIDs.delete(id)) setMeta(this.db, BASE_PREFIX + id, undefined);
  }

  /**
   * Was von außen kommt, ist der neue gemeinsame Stand. Nimmt ein Löschen hier eine Änderung mit, die noch nicht beim
   * Server war, bleibt sie gemerkt: Holt das andere Gerät den Record zurück, kommt sie wieder hinein (`mergeIncoming`).
   */
  private basesOfArrived(upserts: readonly WireRecord[], deletions: readonly RecordKeyString[]): void {
    if (this.basedIDs.size > 0) {
      for (const key of deletions) {
        const base = baseIDOfKey(key), i = key.indexOf(":");
        if (base === undefined || !this.basedIDs.has(base)) continue;
        const bases = this.bases(base), own = this.ownUnsent(base, key.slice(0, i), key.slice(i + 1), bases);
        this.forgetBase(base);
        this.deleted.put(base, own ? { at: Date.now(), bases, own } : undefined);
      }
    }
    if (this.basedIDs.size === 0 && this.deleted.ids.size === 0) return;
    for (const r of upserts) {
      const base = baseID(r.kind, r.data.id);
      if (base === undefined) continue;
      this.forgetBase(base);
      // Was ein Löschen von hier verdrängt hat, fehlt vielleicht auch in diesem Stand (`mergeRestored`)
      const gone = this.deleted.get(base);
      if (gone) this.deleted.put(base, gone.lost ? { at: gone.at, bases: [], lost: gone.lost } : undefined);
    }
  }

  /** Was zu diesem gelöschten Record gemerkt ist. */
  deletedRecord(id: string): DeletedRecord | undefined {
    return this.guard("read deleted records", () => this.deleted.get(id));
  }

  /** Records (`baseID`), zu denen seit dem Löschen etwas gemerkt ist. */
  deletedIDs(): ReadonlySet<string> {
    return this.guard("read deleted records", () => this.deleted.ids);
  }

  /** Diese Änderungen anderer Geräte nimmt ein Löschen von hier mit. Bevor es hinausgeht: Danach hat sie der Server nicht mehr. */
  saveLost(all: ReadonlyMap<string, LostEdit>): void {
    if (all.size === 0) return;
    this.setMetas(this.deleted.values([...all].map(([id, lost]) => [id, { at: Date.now(), bases: [], ...this.deletedRecord(id), lost }])));
    this.deleted.reload();
  }

  /** Eingearbeitet oder nichts Neues. */
  forgetDeleted(ids: Iterable<string>): void {
    this.setMetas(this.deleted.values([...ids].map((id) => [id, undefined])));
    this.deleted.reload();
  }

  /** Vergisst, was zum Zurückholen zu alt ist (`DELETED_KEEP_MS`). */
  tidyDeleted(): void {
    this.guard("tidy deleted records", () => this.deleted.tidy(Date.now()));
  }

  /** Records (`baseID`), die dieses Gerät geändert hat und deren Ausgangsstand gemerkt ist. */
  editedBlocks(): ReadonlySet<string> {
    return this.guard("read bases", () => this.basedIDs);
  }

  /**
   * Stände, auf denen eine fremde Änderung an diesem Record beruhen kann, der älteste zuerst: der von vor der ersten
   * eigenen Änderung (`at: 0`), dann jeder hinausgeschickte mit dem Zeitpunkt, vor dem ihn niemand sonst haben konnte.
   */
  bases(id: string): BlockBase[] {
    return this.guard("read bases", () => {
      if (!this.basedIDs.has(id)) return [];
      // Scheitert das Lesen der Datei, endet die Runde. Als „kein Ausgangsstand“ ersetzte ihn der
      // nächste Push durch den eigenen Text, und die Änderung des anderen Geräts gälte als gelöscht.
      return decodeBases(id, this.meta(BASE_PREFIX + id) ?? NEW_RECORD);
    });
  }

  /**
   * Echtzeit-Text: Diese Texte gingen über Yjs hinaus. `confirmed`: Der Server hat sie, von hier aus wird
   * zusammengeführt, falls die Verbindung abbricht und der Rest nur noch als Record hinausgeht. Sonst brach sie vorher
   * ab, und es bleibt offen, wie viel davon ankam. `at`: wann das war, falls es erst später notiert wird.
   */
  sentLive(texts: readonly LiveText[], confirmed: boolean, at = Date.now()): void {
    const next = new Map<string, readonly BlockBase[]>();
    for (const [id, text] of texts) {
      const list = next.get(id) ?? this.bases(id), sure = Math.max(0, list.findLastIndex((b) => !b.open));
      const from = list[confirmed ? sure : list.length - 1]?.record;
      if (from?.kind !== "block") continue;
      const { stamp: _, text: __, ...rest } = from.data;
      const record = { kind: "block", data: text === undefined ? rest : { ...rest, text } } as WireRecord;
      if (confirmed) {
        this.confirmedLive.set(id, at);
        this.unsaved.delete(id);
        next.set(id, [{ at: 0, record }, ...list.slice(sure + 1)]);
        const [first, ...later] = this.duringRequest.get(id) ?? list;
        this.duringRequest.set(id, [first!, ...later.slice(-LIVE_KEPT), { at: 0, record, open: true }]);
      }
      else {
        // Bricht die Verbindung immer wieder ab, bleiben die neuesten
        let over = list.filter((b) => b.open && !b.record.data.stamp).length + 1 - LIVE_KEPT;
        next.set(id, [...list.filter((b) => !(b.open && !b.record.data.stamp && over-- > 0)), { at: 0, record, open: true }]);
      }
    }
    this.saveBasesSoon(next);
  }

  /** Wann der Server zuletzt Echtzeit-Text dieses Blocks bestätigte. */
  private readonly confirmedLive = new Map<string, number>();
  /** Blöcke, deren bestätigter Echtzeit-Text einen Neustart vielleicht nicht überstand (`liveUnsaved`). */
  private readonly unsaved = new Set<string>();
  isUnsaved(id: string): boolean {
    return this.unsaved.has(id);
  }

  /**
   * Der Server ist neu gestartet (bemerkt um `at`). Was er vorher über Yjs bestätigte, stand vielleicht nur in seinem
   * Speicher. Nannte das Fenster beim Trennen seine letzten Stände (`sentLive`), gilt der älteste davon als gemeinsamer,
   * und auch der bestätigte ist offen. Bis dahin bleibt er: Etwas Älteres ist nicht bekannt.
   */
  liveUnsaved(at: number): void {
    const next = new Map<string, readonly BlockBase[]>();
    for (const id of this.editedBlocks()) {
      if ((this.confirmedLive.get(id) ?? 0) >= at) continue;
      const [sure, ...later] = this.bases(id), live = (b: BlockBase) => b.record.kind === "block" && !b.record.data.stamp;
      const from = later.findIndex((b) => b.open && !b.before && live(b));
      if (!sure || sure.open || sure.before || !live(sure) || from < 0) continue;
      next.set(id, [{ at: 0, record: later[from]!.record }, ...later.filter((_, i) => i !== from), { ...sure, open: true }]);
      this.confirmedLive.set(id, Date.now());
      this.unsaved.add(id);
      this.duringRequest.delete(id);
    }
    this.saveBasesSoon(next);
  }

  /** Je Block: Ausgangsstände von vor der laufenden Anfrage, dazu als offen, was der Server seither über Yjs bestätigte. */
  private readonly duringRequest = new Map<string, BlockBase[]>();

  /** Eine Anfrage nach Records beginnt: Alles bis hierher Bestätigte steht in der Antwort. */
  requestStarts(): void {
    this.duringRequest.clear();
  }

  /**
   * Ausgangsstände für eine Antwort des Servers. Was er erst bestätigte, als sie schon unterwegs war, fehlt darin
   * vielleicht noch; es gälte sonst als dort gelöscht.
   */
  basesForReply(id: string): BlockBase[] {
    return this.duringRequest.get(id) ?? this.bases(id);
  }

  /** Records (`baseID`) mit Ausgangsstand, deren Änderung oder Löschung noch hinter dem Push-Cursor wartet. */
  waitingEdits(pushed: number): string[] {
    return this.guard("read bases", () => {
      const ids = this.basedIDs;
      if (ids.size === 0 && this.deleted.ids.size === 0) return [];
      // NOT INDEXED: hinter dem Cursor lesen. Sonst nimmt SQLite den Index über `kind` und geht bei jedem Push alle Blöcke durch.
      return this.db.all("SELECT kind, id FROM changes NOT INDEXED WHERE seq > ? AND local = 1", [pushed]).flatMap((r) => {
        const id = baseID(asText(r.kind) ?? "", asText(r.id) ?? "");
        return id !== undefined && (ids.has(id) || this.deleted.knownElsewhere(id)) ? [id] : [];
      });
    });
  }

  private stagedBases: ReadonlyMap<string, readonly BlockBase[]> | undefined;
  /** `write` speichert auch diese Ausgangsstände, in derselben Transaktion: beides oder nichts. */
  withBases(all: ReadonlyMap<string, readonly BlockBase[]>, write: () => void): void {
    this.stagedBases = all;
    for (const id of all.keys()) {
      this.duringRequest.delete(id);
      this.unsaved.delete(id);
    }
    try {
      write();
    } finally {
      this.stagedBases = undefined;
    }
  }

  private writeBases(all: ReadonlyMap<string, readonly BlockBase[]>) {
    for (const id of all.keys()) {
      this.later.delete(BASE_PREFIX + id);
      this.deleted.put(id, undefined); // mit diesem Stand eingearbeitet
    }
    for (const [id, list] of all) setMeta(this.db, BASE_PREFIX + id, encodeBases(list));
  }

  private trackBases(all: ReadonlyMap<string, readonly BlockBase[]>) {
    for (const [id, list] of all) {
      if (list.length > 0) this.basedIDs.add(id);
      else this.basedIDs.delete(id);
    }
  }

  /** Nur für Blöcke, die noch gemerkt sind bzw. gemerkt werden sollen; eine leere Liste vergisst den Block. */
  saveBases(all: ReadonlyMap<string, readonly BlockBase[]>): void {
    if (all.size === 0) return;
    const values: Record<string, string | undefined> = {};
    for (const [id, list] of all) values[BASE_PREFIX + id] = encodeBases(list);
    this.setMetas(values);
    this.trackBases(all);
  }

  /**
   * Wie `saveBases`. Nimmt die Datei gerade nichts an (Platte voll), gilt es im Speicher weiter und geht mit dem nächsten
   * `setMetas` hinaus: Vergessen hielte der Abgleich den bestätigten Text danach für eine Änderung von beiden Seiten.
   */
  private saveBasesSoon(all: ReadonlyMap<string, readonly BlockBase[]>): void {
    try {
      this.saveBases(all);
    } catch (e) {
      if (!(e instanceof PersistenceError)) throw e;
      this.saveBasesLater(all);
    }
  }

  /** Wartet auf das nächste `setMetas`. Geht es bei einem Absturz verloren, gilt der Stand weiter als unbestätigt. */
  private readonly later = new Map<string, string | undefined>();
  /** Wie `saveBases`, ohne eigene Transaktion: Der Sync-Cursor, der gleich folgt, schreibt es mit. */
  saveBasesLater(all: ReadonlyMap<string, readonly BlockBase[]>): void {
    for (const [id, list] of all) this.later.set(BASE_PREFIX + id, encodeBases(list));
    this.trackBases(all);
  }

  /** Alles vergessen (anderer Server: seine Stände haben damit nichts zu tun). */
  clearBases(and: Record<string, string | undefined> = {}): void {
    const none = new Map([...this.editedBlocks()].map((id): [string, BlockBase[]] => [id, []]));
    const deleted = this.deleted.values([...this.deletedIDs()].map((id) => [id, undefined]));
    this.setMetas({ ...Object.fromEntries([...none.keys()].map((id) => [BASE_PREFIX + id, undefined])), ...deleted, ...and });
    this.trackBases(none);
    this.deleted.reload();
  }

  /** Derselbe Server, aus einer Sicherung zurückgespielt: Die Stände bleiben, gekennzeichnet; mit `and` in einer Transaktion. */
  keepRestored(and: Record<string, string | undefined>): void {
    // Hier neu Angelegtes (leere Liste) bleibt, wie es ist
    const mark = (list: readonly BlockBase[]) => list.map((b) => ({ ...b, before: true }));
    const all = new Map([...this.editedBlocks()].flatMap((id): [string, BlockBase[]][] => {
      const list = this.bases(id);
      return list.length > 0 ? [[id, mark(list)]] : [];
    }));
    const deleted = this.deleted.values([...this.deletedIDs()].flatMap((id) => {
      const gone = this.deletedRecord(id);
      return gone ? [[id, { ...gone, bases: mark(gone.bases) }] as const] : [];
    }));
    this.duringRequest.clear();
    this.setMetas({ ...Object.fromEntries([...all].map(([id, list]) => [BASE_PREFIX + id, encodeBases(list)])), ...deleted, ...and });
  }

  /**
   * `true`: das Log enthält sicher keine Löschung, die Suche danach entfällt. Der erste Abgleich fragt sonst für jeden
   * der 150 000 ankommenden Records einzeln. Nur bei einer Datei, die niemand sonst beschreiben kann (`exclusive`).
   */
  private noTombstones: boolean | undefined;
  private tombstoneLookups = 0;

  tombstone(key: RecordKeyString): Stamp | undefined {
    if (this.noTombstones) return undefined;
    // Der Blick über das ganze Log lohnt sich erst bei vielen Fragen, nicht bei einer einzelnen Änderung.
    if (this.noTombstones === undefined && this.db.exclusive && ++this.tombstoneLookups > TOMBSTONE_LOOKUPS) {
      this.noTombstones = first(this.db, "SELECT 1 AS x FROM changes WHERE deleted != 0 LIMIT 1") === undefined;
      if (this.noTombstones) return undefined;
    }
    const i = key.indexOf(":");
    const row = first(this.db, "SELECT deleted_stamp FROM changes WHERE kind = ? AND id = ? AND deleted = 1", [key.slice(0, i), key.slice(i + 1)]);
    return decodeStamp(asText(row?.deleted_stamp));
  }

  /**
   * Das Log wächst mit jeder Löschung, und jeder Start braucht diesen Stempel (440 000 Löschungen: die Hälfte der
   * Rechenzeit beim Öffnen). Darum wird nur gelesen, was seit dem letzten Merken dazukam: Neue und ersetzte Einträge
   * bekommen eine höhere `seq` (AUTOINCREMENT vergibt keine zweimal), nur `correctTombstone` ändert einen an Ort und
   * Stelle und verwirft darum den Merkzettel. Fehlt ein Eintrag, ist der Stempel höchstens zu neu; der Uhr schadet das nicht.
   */
  deletionFloor(maxMillis: number): Stamp | undefined {
    return this.guard("read tombstones", () => {
      const limit = Math.floor(maxMillis), last = this.maxSeq(), seen = this.deletionsSeen(limit, last);
      let upTo = last, top = this.newestDeletion(seen.seq, Number.MAX_SAFE_INTEGER);
      if (top && !(top.stamp && top.stamp.millis <= limit)) {
        // Ein Stempel aus der Zukunft zählt heute nicht, später schon: nur bis vor den ersten davon merken.
        top = this.newestDeletion(seen.seq, limit);
        upTo = this.firstDeletionAfter(seen.seq, limit, last + 1) - 1;
      }
      const found = top?.stamp, newest = found && (!seen.stamp || compareStamps(found, seen.stamp) > 0) ? found : seen.stamp;
      // Der neueste ist unlesbar: Was er verdeckt, gilt nicht als durchgesehen.
      const readable = !top || found !== undefined;
      if (readable && upTo - seen.seq > DELETIONS_SEEN_STEP) {
        try {
          setMeta(this.db, DELETIONS_SEEN_KEY, JSON.stringify({ seq: upTo, ...(newest ? { stamp: encodeStamp(newest) } : {}) }));
        } catch {
          // nicht beschreibbar: beim nächsten Öffnen wieder suchen
        }
      }
      return newest;
    });
  }

  /** Der Eintrag mit dem neuesten Stempel; ohne `stamp` ist er JSON, aber kein Stempel. */
  private newestDeletion(afterSeq: number, maxMillis: number): { stamp: Stamp | undefined } | undefined {
    const row = first(this.db, `SELECT deleted_stamp FROM changes WHERE seq > ? AND deleted = 1 AND CASE WHEN json_valid(deleted_stamp) THEN ${STAMP_MILLIS} <= ? END ORDER BY ${STAMP_MILLIS} DESC, json_extract(deleted_stamp, '$.counter') DESC LIMIT 1`, [afterSeq, maxMillis]);
    return row && { stamp: decodeStamp(asText(row.deleted_stamp)) };
  }

  private firstDeletionAfter(afterSeq: number, millis: number, none: number): number {
    return asInt(first(this.db, `SELECT COALESCE(MIN(seq), ?) AS m FROM changes WHERE seq > ? AND deleted = 1 AND CASE WHEN json_valid(deleted_stamp) THEN ${STAMP_MILLIS} > ? END`, [none, afterSeq, millis])?.m);
  }

  /** Der Merkzettel, wenn er zu dieser Datei und Uhrzeit passt, sonst der Anfang des Logs. */
  private deletionsSeen(maxMillis: number, maxSeq: number): { seq: number; stamp?: Stamp | undefined } {
    try {
      const saved = JSON.parse(this.meta(DELETIONS_SEEN_KEY) ?? "null") as { seq?: unknown; stamp?: string } | null;
      const seq = saved?.seq, stamp = decodeStamp(saved?.stamp);
      const fits = saved?.stamp === undefined || (stamp !== undefined && stamp.millis <= maxMillis);
      if (typeof seq === "number" && Number.isSafeInteger(seq) && seq >= 0 && seq <= maxSeq && fits) return { seq, stamp };
    } catch {
      // unlesbar: von vorn
    }
    return { seq: 0 };
  }

  raiseTombstones(stamps: ReadonlyMap<RecordKeyString, Stamp>, unknown: boolean): void {
    const raise: { kind: string; id: string; stamp: Stamp }[] = [];
    this.guard("read tombstones", () => {
      for (const [key, stamp] of stamps) {
        const i = key.indexOf(":");
        const kind = key.slice(0, i), id = key.slice(i + 1);
        const row = first(this.db, "SELECT deleted, deleted_stamp FROM changes WHERE kind = ? AND id = ?", [kind, id]);
        if (row) {
          const old = asInt(row.deleted) !== 0 ? decodeStamp(asText(row.deleted_stamp)) : undefined;
          if (asInt(row.deleted) === 0 || (old && compareStamps(stamp, old) <= 0)) continue;
        } else if (!unknown || first(this.db, "SELECT 1 AS x FROM records WHERE kind = ? AND id = ?", [kind, id])) continue;
        raise.push({ kind, id, stamp });
      }
    });
    if (raise.length === 0) return;
    this.noTombstones = false;
    this.guard("write", () => {
      this.db.exec("BEGIN IMMEDIATE");
      try {
        for (const { kind, id, stamp } of raise) {
          this.db.run(LOG_SQL, [kind, id, 1, 0, encodeStamp(stamp)]);
        }
        this.db.exec("COMMIT");
      } catch (e) {
        try {
          this.db.exec("ROLLBACK");
        } catch {
          // nichts offen
        }
        throw e;
      }
    });
  }

  /**
   * Der Server hat den Stempel dieser Löschung berichtigt (die Uhr dieses Geräts ging vor). Mit dem alten wiese dieses
   * Gerät jede spätere Änderung daran ab, bis die Zeit ihn eingeholt hat. `seq`: nur, solange es noch dieselbe Löschung ist.
   */
  correctTombstone(key: RecordKeyString, seq: number, stamp: Stamp): void {
    const i = key.indexOf(":");
    // Zuerst: Der gemerkte Stempel kann der falsche sein, den diese Berichtigung ersetzt.
    if (this.meta(DELETIONS_SEEN_KEY) !== undefined) this.setMeta(DELETIONS_SEEN_KEY, undefined);
    this.guard("write", () => this.db.run("UPDATE changes SET deleted_stamp = ? WHERE kind = ? AND id = ? AND seq = ? AND deleted = 1", [encodeStamp(stamp), key.slice(0, i), key.slice(i + 1), seq]));
  }

  checkWritable(): void {
    this.guard("write probe", () => {
      this.db.exec("BEGIN IMMEDIATE");
      try {
        setMeta(this.db, "write.probe", String(Math.floor(Date.now() / 1000)));
        this.db.exec("COMMIT");
      } catch (e) {
        try {
          this.db.exec("ROLLBACK");
        } catch {
          // nichts offen
        }
        throw e;
      }
    });
  }

  // MARK: Change-Log (Sync v2)

  changes(after: number, limit: number): ChangeEntry[] {
    return this.guard("read change log", () =>
      this.db
        .all("SELECT seq, kind, id, deleted, local, deleted_stamp FROM changes WHERE seq > ? ORDER BY seq LIMIT ?", [after, limit])
        .map((r) => ({
          seq: asInt(r.seq),
          key: keyOf(asText(r.kind) as RecordKind, asText(r.id) ?? ""),
          deleted: asInt(r.deleted) !== 0,
          local: asInt(r.local) !== 0 && asInt(r.local) !== LOCAL_DERIVED,
          derived: asInt(r.local) === LOCAL_DERIVED,
          ...deletionStamp(r.deleted_stamp),
        })),
    );
  }

  /** Der Log-Eintrag eines Records (seine neueste Änderung), falls es einen gibt. */
  change(key: RecordKeyString): ChangeEntry | undefined {
    const i = key.indexOf(":");
    return this.guard("read change log", () => {
      const r = first(this.db, "SELECT seq, deleted, local, deleted_stamp FROM changes WHERE kind = ? AND id = ?", [key.slice(0, i), key.slice(i + 1)]);
      if (!r) return undefined;
      const local = asInt(r.local);
      return { seq: asInt(r.seq), key, deleted: asInt(r.deleted) !== 0, local: local !== 0 && local !== LOCAL_DERIVED, derived: local === LOCAL_DERIVED, ...deletionStamp(r.deleted_stamp) };
    });
  }

  /**
   * Die Zeile eines Records, wie sie in der Datei steht, ohne sie zu prüfen: `undefined`, wenn es keine gibt; sonst
   * ihr Stempel, soweit er erkennbar ist. Für Zeilen, die diese Version nicht lesen kann (`store.record` kennt sie
   * nicht): Es gibt sie trotzdem, und ihr Stempel entscheidet, ob ein Stand des Servers sie ersetzen darf.
   */
  rawStamp(key: RecordKeyString): { stamp: Stamp | undefined } | undefined {
    const i = key.indexOf(":");
    return this.guard("read record", () => {
      const r = first(this.db, "SELECT data FROM records WHERE kind = ? AND id = ?", [key.slice(0, i), key.slice(i + 1)]);
      if (!r) return undefined;
      try {
        const s = (JSON.parse(asText(r.data) ?? "") as { stamp?: Partial<Stamp> } | null)?.stamp;
        if (s && typeof s === "object" && typeof s.millis === "number" && Number.isFinite(s.millis) && typeof s.counter === "number" && Number.isFinite(s.counter) && typeof s.node === "string") {
          return { stamp: { millis: s.millis, counter: s.counter, node: s.node } };
        }
      } catch {
        // kein JSON: die Zeile gibt es, ihr Stempel ist unbekannt
      }
      return { stamp: undefined };
    });
  }

  /** BSD-220: abgeleitete Änderungen, die der Server noch nicht bestätigt hat (sein Record ersetzt den Eintrag). */
  derivedKeys(): RecordKeyString[] {
    return this.guard("read change log", () =>
      this.db.all("SELECT kind, id FROM changes WHERE local = ?", [LOCAL_DERIVED]).map((r) => keyOf(asText(r.kind) as RecordKind, asText(r.id) ?? "")));
  }

  /**
   * BSD-220: abgeleitete Änderungen doch pushen (Echtzeit-Text ausgeschaltet oder ohne Server): als neue lokale
   * Einträge hinter den Push-Cursor. Gibt die Anzahl zurück.
   */
  promoteDerived(): number {
    return this.guard("write", () => {
      const rows = this.db.all("SELECT kind, id, deleted, deleted_stamp FROM changes WHERE local = ? ORDER BY seq", [LOCAL_DERIVED]);
      if (rows.length === 0) return 0;
      this.db.exec("BEGIN IMMEDIATE");
      try {
        for (const r of rows) {
          this.db.run("DELETE FROM changes WHERE kind = ? AND id = ?", [r.kind ?? null, r.id ?? null]);
          this.db.run("INSERT INTO changes(kind, id, deleted, local, deleted_stamp) VALUES(?, ?, ?, 1, ?)", [r.kind ?? null, r.id ?? null, r.deleted ?? 0, r.deleted_stamp ?? null]);
        }
        if (this.tracksClock) this.saveClockMax(); // das Log ist weitergelaufen: der gemerkte Stempel gilt weiter
        this.db.exec("COMMIT");
      } catch (e) {
        try {
          this.db.exec("ROLLBACK");
        } catch {
          // nichts offen
        }
        throw e;
      }
      return rows.length;
    });
  }

  recordCount(): number {
    return asInt(first(this.db, "SELECT COUNT(*) AS n FROM records")?.n);
  }

  maxSeq(): number {
    return asInt(first(this.db, "SELECT COALESCE(MAX(seq), 0) AS m FROM changes")?.m);
  }

  // MARK: Meta

  meta(key: string): string | undefined {
    if (this.later.has(key)) return this.later.get(key);
    return asText(first(this.db, "SELECT value FROM meta WHERE key = ?", [key])?.value);
  }

  /** Alle Schlüssel, die so beginnen. */
  metaKeys(prefix: string): string[] {
    return this.guard("read meta", () => this.db.all("SELECT key FROM meta WHERE key >= ? AND key < ?", [prefix, prefix + "\uffff"]).flatMap((r) => asText(r.key) ?? []));
  }

  /** Schreibt nur, was sich ändert: jeder Schreibzugriff ist eine eigene Transaktion, die auf die Platte wartet. */
  setMeta(key: string, value: string | undefined): void {
    this.guard("write meta", () => {
      if (this.meta(key) !== value) setMeta(this.db, key, value);
    });
  }

  /** Mehrere Werte in einer Transaktion: alle oder keiner. */
  setMetas(values: Readonly<Record<string, string | undefined>>): void {
    this.guard("write meta", () => {
      const changed = Object.entries(values).filter(([key, value]) => !this.later.has(key) && this.meta(key) !== value);
      const waiting = [...this.later].map(([key, value]) => [key, key in values ? values[key] : value] as const);
      if (changed.length + waiting.length === 0) return;
      this.db.exec("BEGIN IMMEDIATE");
      try {
        for (const [key, value] of [...changed, ...waiting]) setMeta(this.db, key, value);
        this.db.exec("COMMIT");
        this.later.clear();
      } catch (e) {
        try {
          this.db.exec("ROLLBACK");
        } catch {
          // nichts offen
        }
        throw e;
      }
    });
  }

  /** Ganzzahliger Meta-Wert (Sync-Cursor), 0 wenn nicht gesetzt. */
  metaInt(key: string): number {
    return asInt(this.meta(key) ?? null);
  }
}

const newNode = () => crypto.randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase();

export interface NodeResolution {
  node: string;
  /** Neue Kennung gewählt (Datenbank stammt von einem anderen Gerät oder aus einer Sicherung). */
  rotated: boolean;
  reason: "same" | "new" | "adopted" | "copied" | "unknownDevice";
}

/**
 * BSD-145 (Rest von BSD-72): Gerätekennung für die HLC-Stempel. Die Kennung gehört dem Gerät (außerhalb der
 * Datenbank gespeichert: localStorage, App-Einstellungen), `meta.node` merkt sich, welches Gerät die Datei zuletzt
 * geöffnet hat. Passen sie nicht zusammen, ist die Datei kopiert oder wiederhergestellt; dann schreiben zwei Geräte
 * sonst mit derselben Kennung gleiche Stempel für verschiedene Inhalte → neue Kennung. Im Zweifel neu wählen: das
 * kostet nichts, eine geteilte Kennung kostet Divergenz. Reine Funktion; das Datenformat bleibt gleich (nur meta).
 */
export function resolveNode(deviceNode: string | undefined, dbNode: string | undefined, make: () => string = newNode): NodeResolution {
  if (deviceNode && dbNode) return deviceNode === dbNode ? { node: deviceNode, rotated: false, reason: "same" } : { node: make(), rotated: true, reason: "copied" };
  if (deviceNode) return { node: deviceNode, rotated: false, reason: "adopted" }; // alte Datei ohne meta.node
  if (dbNode) return { node: make(), rotated: true, reason: "unknownDevice" }; // Datei ohne bekanntes Gerät (Kopie, Neuinstallation)
  return { node: make(), rotated: false, reason: "new" };
}

/** Wo das Gerät seine Kennung außerhalb der Datenbank aufbewahrt. */
export interface DeviceNodeStore {
  get(): string | undefined;
  set(node: string): void;
}

/** Löst die Kennung auf und trägt sie in Gerät und `meta.node` ein. */
export function deviceNodeID(p: SqlitePersistence, device: DeviceNodeStore, make?: () => string): NodeResolution {
  const r = resolveNode(device.get(), p.meta("node"), make);
  if (device.get() !== r.node) device.set(r.node);
  if (p.meta("node") !== r.node) p.setMeta("node", r.node);
  if (r.rotated) p.setMeta("node.rotated", `${r.reason} at ${new Date().toISOString()}`);
  return r;
}

/**
 * Öffnet einen Workspace auf einer SQLite-Datenbank (migriert sie, lädt alles). Die Gerätekennung kommt aus
 * `device` (BSD-145); ohne `device` aus `meta.node` der Datei (nur für Tests und Werkzeuge, die keine Geräte sind).
 */
export function openWorkspace(
  db: SqlDatabase,
  opts: Omit<StoreOptions, "persistence" | "node"> & { node?: string; device?: DeviceNodeStore; onNodeRotated?: (r: NodeResolution) => void } = {},
): { store: WorkspaceStore; persistence: SqlitePersistence } {
  const { device, onNodeRotated, node, ...rest } = opts;
  const persistence = new SqlitePersistence(db);
  // BSD-30: Eine umgestellte Datei öffnet immer mit Property-Records, egal was eingestellt ist (sonst zeigten die
  // Datenbanken keine Spalten). Eingeschaltet wird über die Option (oder die Vorgabe des Stores); zurück geht es
  // nur ausdrücklich (`revertPropertyRecords`).
  // BSD-569: Eine neue, leere Datei beginnt gleich im endgültigen Format – wer mit der Beta anfängt, braucht diese
  // Umstellung nie. Vorhandene Dateien im alten Format bleiben, bis sie ausdrücklich umgestellt werden; `false` als
  // Option (Tests des alten Formats, Geräte an einem noch nicht umgestellten Server) gilt weiter.
  const fresh = rest.propertyRecords === undefined && WorkspaceStore.propertyRecordsForNewFiles && first(db, "SELECT 1 AS x FROM records LIMIT 1") === undefined
    && first(db, "SELECT 1 AS x FROM changes LIMIT 1") === undefined;
  const propertyRecords = hasPropertyRecords(db) || (rest.propertyRecords ?? (WorkspaceStore.propertyRecordsByDefault || fresh));
  if (propertyRecords) enablePropertyRecords(db);
  let id = node;
  if (!id && device) {
    const r = deviceNodeID(persistence, device);
    if (r.rotated) onNodeRotated?.(r);
    id = r.node;
  }
  if (!id) {
    id = persistence.meta("node") ?? newNode();
    if (!persistence.meta("node")) persistence.setMeta("node", id);
  }
  // ADR 0017 Stufe B, Rückweg: Ohne Laden nach Bedarf braucht die Datei die beiden Indizes nicht – sie kosten Platz und
  // Zeit bei jedem Schreiben. Entfernen ist billig und wiederholbar; die Datei ist danach wie vorher.
  if (!(rest.lazy ?? WorkspaceStore.lazyByDefault)) {
    try {
      persistence.dropLazyIndexes();
    } catch {
      // nicht beschreibbar: bleibt, wie es ist
    }
  }
  const store = new WorkspaceStore({ ...rest, persistence, node: id, propertyRecords });
  return { store, persistence };
}

/**
 * BSD-30, Rückweg: eine umgestellte Datei wieder ins alte Format bringen. Jede Datenbank bekommt ihre aktuelle
 * Property-Liste zurück in den Record (nichts geht verloren, auch keine Schema-Änderung seit der Umstellung), die
 * Property-Records und ihre Log-Einträge verschwinden, die Datei trägt wieder Version 3. Die Datenbank-Records
 * gelten als lokale Änderung und gehen beim nächsten Sync an einen Server im alten Format. Gibt die Zahl der
 * Datenbanken zurück. Nur ausführen, wenn Server und alle Geräte zurückgestellt werden.
 */
export function revertPropertyRecords(db: SqlDatabase): number {
  if (!hasPropertyRecords(db)) return 0;
  // Die Umstellung löscht alle Property-Zeilen. Kann diese Version eine davon (oder ihre Datenbank) nicht lesen, stünde
  // sie danach nirgends mehr.
  const lost = db.all("SELECT kind, id, data FROM records WHERE kind IN ('database', 'property')").filter((row) => {
    try {
      const data = JSON.parse(asText(row.data) ?? "") as unknown;
      return !safeParseRecord({ kind: asText(row.kind), data }).ok && !safeParseRecord({ kind: asText(row.kind), data: withWholeStamp(data) }).ok;
    } catch {
      return true;
    }
  }).length;
  if (lost > 0) throw new PersistenceError(`reverting property records stopped: ${lost} database or property record${lost === 1 ? "" : "s"} can't be read by this version; nothing was changed`, "migration");
  // Spalten, deren Datenbank hier (noch) fehlt, hätten im alten Format keinen Platz. Ist sie gelöscht, gehen sie mit ihr.
  const homeless = db.all(`SELECT p.data AS data FROM records p WHERE p.kind = 'property'`).filter((row) => {
    const id = (JSON.parse(asText(row.data) ?? "null") as { databaseID?: string } | null)?.databaseID ?? "";
    return first(db, "SELECT 1 AS x FROM records WHERE kind = 'database' AND id = ?", [id]) === undefined
      && first(db, "SELECT 1 AS x FROM changes WHERE kind = 'database' AND id = ? AND deleted = 1", [id]) === undefined;
  }).length;
  if (homeless > 0) throw new PersistenceError(`reverting property records stopped: ${homeless} propert${homeless === 1 ? "y belongs" : "ies belong"} to a database that is missing on this device; nothing was changed`, "migration");
  const { store } = openWorkspace(db, { node: "revert" });
  const databases = store.exportRecords().filter((r) => r.kind === "database");
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const r of databases) {
      db.run("INSERT OR REPLACE INTO records(kind, id, data) VALUES(?, ?, ?)", [r.kind, r.data.id, utf8(canonicalStringify(r.data))]);
      db.run("DELETE FROM changes WHERE kind = ? AND id = ?", [r.kind, r.data.id]);
      db.run("INSERT INTO changes(kind, id, deleted, local, deleted_stamp) VALUES(?, ?, 0, 1, NULL)", [r.kind, r.data.id]);
    }
    db.run("DELETE FROM records WHERE kind = 'property'", []);
    db.run("DELETE FROM changes WHERE kind = 'property'", []);
    db.exec(`PRAGMA user_version = ${CURRENT_SCHEMA_VERSION}`);
    db.exec("COMMIT");
  } catch (e) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // nichts offen
    }
    throw new PersistenceError(`reverting property records failed: ${String(e)}`, "migration");
  }
  setMeta(db, "propertyRecords.log", `reverted to v${CURRENT_SCHEMA_VERSION} at ${new Date().toISOString()}`);
  return databases.length;
}
