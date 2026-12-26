// BSD-274: automatische lokale Backups. Plattformneutral: das Dateisystem liefert die Hülle (`BackupTarget`, auf dem
// Server bzw. in der Desktop-App Node-fs). Aufbau des Backup-Ordners:
//   snapshots/<JJJJ-MM-TTTHH-MM-SSZ>.based.jsonl   ein Stand = Workspace-Archiv (Format wie `.based.jsonl`, Kopf v2
//                                                  mit Anzahl der Dateien), vollständig für sich lesbar
//   assets/<id>                                    jede Datei einmal (inhaltsadressiert: gleiche ID = gleicher Inhalt),
//                                                  wird nur geschrieben, wenn sie noch fehlt → inkrementell
// Geschrieben wird atomar (Hülle: erst .tmp, dann umbenennen); gelesen wird nur beim Wiederherstellen – ein Ordner
// in iCloud Drive funktioniert deshalb auch, während er gerade abgeglichen wird.
// Aufbewahrung: die letzten 10 Stände (auch mehrere in einer Stunde, z. B. „Jetzt sichern“ und der Stand vor einem
// Wiederherstellen), dazu die neuesten 24 je Stunde, 30 je Tag, 12 je Monat (jeweils der letzte Stand des Zeitraums).
// Schreiben, Lesen und Vergleichen laufen in Portionen (steps.ts): der Server antwortet dazwischen. Das geht, weil
// Records im Store nie an Ort und Stelle geändert, sondern ersetzt werden – die Liste aus `exportRecords` bleibt der
// Stand ihres Augenblicks, auch wenn währenddessen weitergeschrieben wird.
import { canonicalEqual } from "../json.js";
import type { RecordKind, WireRecord } from "../model/records.js";
import { ARCHIVE_VERSION, archiveDamage, archiveHeaderLine, archiveRecordLine, ArchiveReader, compareArchiveRecords, type ArchiveDamage, type ArchiveReadResult } from "../interop/archive.js";
import { keyOf, parseKey, type RecordKeyString, type WorkspaceStore } from "../store/store.js";
import { runAtOnce, sortSteps, Steps, type StepOptions } from "./steps.js";

/** Dateizugriff der Hülle; Pfade relativ zum Backup-Ordner, mit „/“. */
export interface BackupTarget {
  list(dir: string): Promise<string[]>;
  exists(path: string): Promise<boolean>;
  /** Atomar schreiben (ganz oder gar nicht). */
  write(path: string, data: Uint8Array): Promise<void>;
  /** Wie `write`, aber Stück für Stück (ein Stand muss nie ganz im Speicher liegen). Wirft `chunks`, bleibt nichts zurück. */
  writeChunks?(path: string, chunks: AsyncIterable<Uint8Array>): Promise<void>;
  read(path: string): Promise<Uint8Array>;
  remove(path: string): Promise<void>;
}

export interface BackupAsset { id: string; read: () => Uint8Array | undefined | Promise<Uint8Array | undefined> }

export interface SnapshotInfo {
  name: string;
  /** Zeitpunkt (ms). */
  at: number;
  records: number;
  /** Neu geschriebene bzw. schon vorhandene Dateien. */
  assetsWritten: number;
  assetsKept: number;
  /** Fehlende Dateien (nicht lesbar). */
  missing: string[];
  /** Fingerabdruck des Inhalts (ohne Zeitstempel); gleich = nichts geändert. */
  digest: string;
}

export const SNAPSHOT_DIR = "snapshots";
export const ASSET_DIR = "assets";
const SUFFIX = ".based.jsonl";
const enc = new TextEncoder();
const dec = new TextDecoder();
const decRest = new TextDecoder("utf-8", { ignoreBOM: true });

/** Dateiname eines Stands (sortiert zeitlich, ohne „:“ – geht auf jedem Dateisystem). */
export function snapshotName(at: Date): string {
  return at.toISOString().replace(/\.\d{3}Z$/, "Z").replace(/:/g, "-") + SUFFIX;
}

/** Zeitpunkt aus dem Dateinamen (oder `undefined`, wenn der Name nicht passt). */
export function snapshotTime(name: string): number | undefined {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})Z\.based\.jsonl$/.exec(name);
  if (!m) return undefined;
  const t = Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}Z`);
  return Number.isNaN(t) ? undefined : t;
}

/** Asset-IDs, die als Dateiname taugen (keine Pfade). */
const safeID = (id: string) => /^[A-Za-z0-9_-]{1,128}$/.test(id);

/** Fingerabdruck fortlaufend über Bytes (64 Bit und Länge; nur zum Erkennen „unverändert“, 4 Bytes je Schritt). */
class Digest {
  private h1 = 0x811c9dc5 | 0;
  private h2 = 0x01000193;
  private length = 0;
  add(bytes: Uint8Array): void {
    const aligned = bytes.byteOffset % 4 === 0 ? bytes : bytes.slice();
    const words = new Uint32Array(aligned.buffer, aligned.byteOffset, aligned.length >>> 2);
    let h1 = this.h1, h2 = this.h2;
    const mix = (w: number) => {
      h1 ^= w; h1 = Math.imul((h1 << 15) | (h1 >>> 17), 0x9e3779b1);
      h2 ^= w; h2 = Math.imul((h2 << 13) | (h2 >>> 19), 0x85ebca77);
    };
    for (let i = 0; i < words.length; i++) mix(words[i]!);
    for (let i = words.length * 4; i < aligned.length; i++) mix(aligned[i]!);
    this.h1 = h1;
    this.h2 = h2;
    this.length += bytes.length;
  }
  toString(): string {
    const hex = (n: number) => (n >>> 0).toString(16).padStart(8, "0");
    return hex(this.h1) + hex(this.h2) + this.length.toString(16);
  }
}

/** So viele Zeichen je geschriebenem Stück. Die Grenzen hängen nur vom Inhalt ab, der Fingerabdruck also auch. */
const CHUNK_CHARS = 512 * 1024;
const UNCHANGED = new Error("backup unchanged");

/** Ein Stück nach dem anderen schreiben; kann die Hülle das nicht, gesammelt. */
async function writeAll(target: BackupTarget, path: string, chunks: AsyncIterable<Uint8Array>): Promise<void> {
  if (target.writeChunks) return target.writeChunks(path, chunks);
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const c of chunks) { parts.push(c); size += c.length; }
  const data = new Uint8Array(size);
  let at = 0;
  for (const c of parts) { data.set(c, at); at += c.length; }
  await target.write(path, data);
}

/**
 * Einen Stand schreiben. `previousDigest`: Fingerabdruck des letzten Stands – ist der Inhalt gleich, wird nichts
 * geschrieben (`undefined`), außer `force`. `assets`: alle Dateien, die die Records nennen (`snapshotAssetIDs`), auch
 * nicht lesbare. Gibt es den Namen dieser Sekunde schon, gilt die nächste freie; `replace` ersetzt ihn. Ein Durchlauf: der Fingerabdruck entsteht beim Schreiben; ist er der alte, wird die Datei verworfen.
 */
export async function writeSnapshot(target: BackupTarget, input: { records: WireRecord[]; workspaceName: string; assets: readonly BackupAsset[]; now?: Date; previousDigest?: string; force?: boolean; replace?: boolean; cache?: SnapshotAssetCache; steps?: StepOptions }): Promise<SnapshotInfo | undefined> {
  let now = input.now ?? new Date();
  while (!input.replace && await target.exists(`${SNAPSHOT_DIR}/${snapshotName(now)}`)) now = new Date(now.getTime() + 1000);
  let written = 0, kept = 0;
  const missing: string[] = [];
  for (const a of input.assets) {
    if (!safeID(a.id)) { missing.push(a.id); continue; }
    const path = `${ASSET_DIR}/${a.id}`;
    if (await target.exists(path)) { kept++; continue; }
    const data = await a.read();
    if (!data) { missing.push(a.id); continue; }
    await target.write(path, data);
    written++;
  }
  const name = snapshotName(now);
  const digest = new Digest();
  const steps = new Steps(input.steps);
  async function* chunks(): AsyncGenerator<Uint8Array> {
    const header = (at: Date) => archiveHeaderLine(input.records.length, input.workspaceName, ARCHIVE_VERSION, input.assets.length, at);
    const sorted = await steps.run(sortSteps(input.records, compareArchiveRecords));
    digest.add(enc.encode(header(new Date(0)) + input.assets.map((a) => a.id).sort().join(",") + "\n"));
    yield enc.encode(header(now));
    let text = "";
    for (const r of sorted) {
      text += archiveRecordLine(r);
      if (text.length >= CHUNK_CHARS) {
        const bytes = enc.encode(text);
        digest.add(bytes);
        text = "";
        yield bytes;
      }
      if (steps.due) await steps.pause();
    }
    const bytes = enc.encode(text);
    digest.add(bytes);
    yield bytes;
    if (!input.force && input.previousDigest === digest.toString()) throw UNCHANGED;
  }
  try {
    await writeAll(target, `${SNAPSHOT_DIR}/${name}`, chunks());
  } catch (e) {
    if (e === UNCHANGED) return undefined;
    throw e;
  }
  // BSD-491: ein ersetzter Stand trägt denselben Namen – der gemerkte Inhalt des alten gilt nicht mehr.
  // Was dieser Stand nennt, steht hier schon fest: das Aufräumen muss ihn dafür nicht wieder lesen.
  input.cache?.set(name, new Set(input.assets.map((a) => a.id)));
  return { name, at: now.getTime(), records: input.records.length, assetsWritten: written, assetsKept: kept, missing, digest: digest.toString() };
}

/** Stände, neueste zuerst. */
export async function listSnapshots(target: BackupTarget): Promise<{ name: string; at: number }[]> {
  const names = await target.list(SNAPSHOT_DIR).catch(() => []);
  return names.flatMap((name) => { const at = snapshotTime(name); return at === undefined ? [] : [{ name, at }]; }).sort((a, b) => b.at - a.at);
}

/** Welche Stände nach der Regel letzte 10 / 24 stündlich / 30 täglich / 12 monatlich wegfallen (reine Funktion). */
export function snapshotsToPrune(snaps: readonly { name: string; at: number }[], keep: { recent?: number; hourly: number; daily: number; monthly: number } = { recent: 10, hourly: 24, daily: 30, monthly: 12 }): string[] {
  const sorted = [...snaps].sort((a, b) => b.at - a.at);
  const keepNames = new Set<string>(sorted.slice(0, keep.recent ?? 0).map((s) => s.name));
  const bucket = (at: number, unit: "hour" | "day" | "month") => {
    const d = new Date(at);
    return unit === "month" ? `${d.getUTCFullYear()}-${d.getUTCMonth()}` : unit === "day" ? d.toISOString().slice(0, 10) : d.toISOString().slice(0, 13);
  };
  for (const [unit, n] of [["hour", keep.hourly], ["day", keep.daily], ["month", keep.monthly]] as const) {
    const seen = new Set<string>();
    for (const s of sorted) {
      const b = bucket(s.at, unit);
      if (seen.has(b)) continue;
      seen.add(b);
      if (seen.size > n) break;
      keepNames.add(s.name); // neuester Stand je Zeitraum
    }
  }
  return sorted.filter((s) => !keepNames.has(s.name)).map((s) => s.name);
}

/**
 * BSD-491: Datei-IDs, die ein Stand nennen KANN – per Textsuche statt JSON-Parse (ein Stand mit 50 000 Records ist
 * ~16 MB; alle ~64 Stände zu parsen dauerte 16 s). Obermenge von `snapshotAssetIDs`: jeder JSON-String aus genau 64
 * Hex-Zeichen und jeder Wert `"id":"…"` (kanonisches JSON ohne Leerzeichen; Asset-IDs brauchen kein Escaping). Zu viel schadet nicht
 * (eine Datei bleibt länger liegen), zu wenig würde eine gebrauchte Datei löschen. `undefined`: kein lesbarer Stand.
 */
export function snapshotAssetCandidates(text: string): Set<string> | undefined {
  if (!isSnapshotHead(text.slice(0, text.indexOf("\n") >>> 0))) return undefined;
  const out = new Set<string>();
  collectCandidates(text, out);
  return out;
}

const isSnapshotHead = (line: string) => line.startsWith("{") && line.includes(`"format":"based-archive"`);

function collectCandidates(text: string, out: Set<string>) {
  for (const m of text.matchAll(/"([0-9a-f]{64})"/g)) out.add(m[1]!);
  for (const m of text.matchAll(/"id":"([A-Za-z0-9_-]{1,128})"/g)) out.add(m[1]!);
}

/** Text eines Stands in Stücken aus ganzen Zeilen (ohne das letzte Zeilenende). */
function* textChunks(data: Uint8Array, size = 128 * 1024): Generator<string> {
  for (let at = 0; at < data.length;) {
    let end = at + size < data.length ? data.indexOf(10, at + size) : -1;
    if (end < 0) end = data.length;
    // Nur am Anfang der Datei ist die Byte-Reihenfolge-Marke eine Marke.
    yield (at === 0 ? dec : decRest).decode(data.subarray(at, end));
    at = end + 1;
  }
}

/** Wie `snapshotAssetCandidates` über die Datei, in Portionen; `undefined` auch, wenn der Stand unvollständig ist. */
async function assetCandidatesOf(data: Uint8Array, steps: Steps): Promise<Set<string> | undefined> {
  const out = new Set<string>();
  let expected: number | undefined, ends = -1;
  for (const text of textChunks(data)) {
    if (expected === undefined) {
      const head = text.split("\n", 1)[0]!;
      if (!isSnapshotHead(head)) return undefined;
      expected = Number(/"records":(\d+)/.exec(head)?.[1] ?? 0);
    }
    for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n", at + 1)) ends++;
    ends++; // das Zeilenende zwischen zwei Stücken liefert `textChunks` nicht mit
    collectCandidates(text, out);
    if (steps.due) await steps.pause();
  }
  // Abgeschnitten (etwa gerade erst halb geladen): Was hinten fehlt, könnte Dateien nennen.
  return expected === undefined || ends - 1 < expected || data[data.length - 1] !== 10 ? undefined : out;
}

/** BSD-491: Datei-IDs je Stand (Stände ändern sich nie) – der Server hält ihn, damit jeder Stand nur einmal gelesen wird. */
export type SnapshotAssetCache = Map<string, ReadonlySet<string>>;

/**
 * Alte Stände löschen und Dateien, auf die kein Stand mehr zeigt. `newest`: der eben geschriebene Stand, er bleibt
 * immer – nach einer zurückgestellten Uhr sähe er sonst älter aus als alle anderen.
 */
export async function pruneBackups(target: BackupTarget, keep?: Parameters<typeof snapshotsToPrune>[1], cache: SnapshotAssetCache = new Map(), opts?: StepOptions, newest?: string): Promise<{ snapshots: number; assets: number }> {
  const snaps = await listSnapshots(target);
  const drop = snapshotsToPrune(snaps, keep).filter((name) => name !== newest);
  for (const name of drop) { await target.remove(`${SNAPSHOT_DIR}/${name}`); cache.delete(name); }
  if (drop.length === 0) return { snapshots: 0, assets: 0 };
  // BSD-491: ohne Dateien im Backup gibt es nichts aufzuräumen – dann auch keinen Stand lesen.
  const files = await target.list(ASSET_DIR).catch(() => []);
  if (files.length === 0) return { snapshots: drop.length, assets: 0 };
  // Dateien nur löschen, wenn kein verbleibender Stand sie nennt (dafür werden die Stände gelesen, je Stand einmal).
  const used = new Set<string>();
  const steps = new Steps(opts);
  const dropped = new Set(drop);
  for (const s of snaps) {
    if (dropped.has(s.name)) continue;
    let ids = cache.get(s.name);
    if (!ids) {
      const data = await target.read(`${SNAPSHOT_DIR}/${s.name}`).catch(() => undefined);
      ids = data && await assetCandidatesOf(data, steps);
      if (!ids) return { snapshots: drop.length, assets: 0 }; // im Zweifel nichts löschen
      cache.set(s.name, ids);
    }
    for (const id of ids) used.add(id);
  }
  let assets = 0;
  for (const name of files) {
    if (!used.has(name)) { await target.remove(`${ASSET_DIR}/${name}`); assets++; }
  }
  return { snapshots: drop.length, assets };
}

/** Asset-IDs in Records: `asset: {id}` (Archiv-Form) und 64-stellige Inhalts-Hashes (Server-Assets, BSD-78). */
export function snapshotAssetIDs(records: readonly WireRecord[]): string[] {
  return runAtOnce(assetIDSteps(records));
}

/** Wie `snapshotAssetIDs`, in Portionen. */
export function snapshotAssetIDsInSteps(records: readonly WireRecord[], opts?: StepOptions): Promise<string[]> {
  return new Steps(opts).run(assetIDSteps(records));
}

function* assetIDSteps(records: readonly WireRecord[]): Generator<void, string[]> {
  const out = new Set<string>();
  const walk = (v: unknown, key?: string) => {
    if (typeof v === "string") { if (v.length === 64 && /^[0-9a-f]{64}$/.test(v)) out.add(v); return; }
    if (!v || typeof v !== "object") return;
    if (Array.isArray(v)) { for (const x of v) walk(x); return; }
    const o = v as Record<string, unknown>;
    // Titelbilder stecken in Swifts Aufzählungsform: `asset: {_0: {id}}`.
    const ref = key === "asset" ? (o._0 && typeof o._0 === "object" ? o._0 as Record<string, unknown> : o) : undefined;
    if (typeof ref?.id === "string" && safeID(ref.id)) out.add(ref.id);
    for (const k of Object.keys(o)) walk(o[k], k);
  };
  let n = 0;
  for (const r of records) { walk(r.data); if ((++n & 127) === 0) yield; }
  return [...out];
}

/**
 * BSD-648: `damaged` – der Stand ist unvollständig (unlesbare Zeilen oder weniger Records als im Kopf).
 * `reuse`: Records, deren Inhalt der Store schon genau so hat (bis auf Stempel und Bearbeitung), kommen als dessen
 * eigene Fassung zurück. Für einen Plan ist das dasselbe, und ein Stand liegt nicht ein zweites Mal im Speicher.
 */
export async function readSnapshot(target: BackupTarget, name: string, opts: { reuse?: WorkspaceStore; steps?: StepOptions } = {}): Promise<ArchiveReadResult & { damaged?: ArchiveDamage }> {
  if (snapshotTime(name) === undefined) throw new Error(`not a snapshot: ${name}`);
  const data = await target.read(`${SNAPSHOT_DIR}/${name}`);
  const store = opts.reuse;
  const reader = new ArchiveReader(store && { find: (kind, id) => currentRecord(store, kind, id), same: sameContent });
  const steps = new Steps(opts.steps);
  for (const text of textChunks(data)) {
    for (const line of text.split("\n")) {
      reader.line(line);
      if (steps.due) await steps.pause();
    }
  }
  const read = reader.finish();
  const damaged = archiveDamage(read);
  return damaged ? { ...read, damaged } : read;
}

/** Was „Wiederherstellen (ersetzen)“ ändern würde – für die Vorschau und zum Anwenden. */
export interface RestorePlan {
  upserts: WireRecord[];
  removals: RecordKeyString[];
  /** Seiten (inkl. Datenbank-Seiten), die zurückkommen, sich ändern bzw. verschwinden. */
  pages: { added: number; changed: number; removed: number };
}

const isPage = (r: WireRecord | undefined) => r?.kind === "block" && (r.data.type === "page" || r.data.type === "databasePage");

/** Record, wie ein Stand ihn enthält (`exportRecords`): Datenbanken mit Property-Liste, keine Property-Records, ohne Workspace. */
function currentRecord(store: WorkspaceStore, kind: string, id: string): WireRecord | undefined {
  switch (kind) {
    case "block": { const data = store.blocks.get(id); return data && { kind, data }; }
    case "database": { const data = store.databases.get(id); return data && { kind, data }; }
    case "view": { const data = store.views.get(id); return data && { kind, data }; }
    default: return undefined;
  }
}

const EDIT_FIELDS: ReadonlySet<string> = new Set(["stamp", "updatedAt", "updatedBy"]);

/** Gleicher Inhalt, ohne Stempel, Änderungszeit und Bearbeiter. Vergleicht Werte, ohne Texte zu bauen. */
function sameContent(a: WireRecord, b: WireRecord): boolean {
  if (a.data === b.data) return true;
  const x = a.data as Record<string, unknown>, y = b.data as Record<string, unknown>;
  let n = 0;
  for (const k of Object.keys(x)) {
    if (x[k] === undefined || EDIT_FIELDS.has(k)) continue;
    n += 1;
    if (!Object.prototype.hasOwnProperty.call(y, k) || y[k] === undefined || !canonicalEqual(x[k], y[k])) return false;
  }
  for (const k of Object.keys(y)) if (y[k] !== undefined && !EDIT_FIELDS.has(k)) n -= 1;
  return n === 0;
}

/** Vergleicht einen Stand mit dem Store, Record für Record; ein Record lässt sich jederzeit neu vergleichen. */
class RestorePlanner {
  /** Je Art nach ID: ein zusammengesetzter Schlüssel je Record kostete bei 150 000 die halbe Zeit. */
  private readonly wanted = new Map<RecordKind, Map<string, WireRecord>>();
  private readonly upserts = new Map<RecordKeyString, { r: WireRecord; page: "added" | "changed" | undefined }>();
  /** Schlüssel → war es eine Seite? */
  private readonly removals = new Map<RecordKeyString, boolean>();

  constructor(private readonly store: WorkspaceStore, private readonly keepUnlisted: boolean) {}

  /** Alles vergleichen; `yield`: hier darf unterbrochen werden. */
  *compare(snapshot: readonly WireRecord[]): Generator<void, void> {
    let n = 0;
    for (const r of snapshot) {
      if (r.kind === "workspace") continue;
      let ids = this.wanted.get(r.kind);
      if (!ids) this.wanted.set(r.kind, (ids = new Map()));
      ids.set(r.data.id, r);
      if ((++n & 127) === 0) yield;
    }
    for (const [kind, ids] of this.wanted) for (const id of ids.keys()) { this.check(kind, id); if ((++n & 127) === 0) yield; }
    if (this.keepUnlisted) return;
    for (const [kind, ids] of [["block", this.store.blocks], ["database", this.store.databases], ["view", this.store.views]] as const) {
      const wanted = this.wanted.get(kind);
      for (const id of ids.keys()) { if (!wanted?.has(id)) this.check(kind, id); if ((++n & 127) === 0) yield; }
    }
  }

  /** Einen Record (neu) vergleichen. */
  check(kind: RecordKind, id: string): void {
    const want = this.wanted.get(kind)?.get(id), have = currentRecord(this.store, kind, id);
    // Der Normalfall zuerst, ohne einen Schlüssel zu bauen.
    if (want && have && sameContent(have, want)) { if (this.upserts.size > 0) this.upserts.delete(keyOf(kind, id)); return; }
    const key = keyOf(kind, id);
    if (want) this.upserts.set(key, { r: want, page: isPage(want) ? (have ? "changed" : "added") : undefined });
    else if (have && !this.keepUnlisted) this.removals.set(key, isPage(have));
    else this.removals.delete(key);
  }

  plan(): RestorePlan {
    const pages = { added: 0, changed: 0, removed: 0 };
    const upserts: WireRecord[] = [];
    for (const { r, page } of this.upserts.values()) { upserts.push(r); if (page) pages[page]++; }
    for (const page of this.removals.values()) if (page) pages.removed++;
    return { upserts, removals: [...this.removals.keys()], pages };
  }
}

/**
 * Plan: der Workspace soll genau dem Stand entsprechen (Workspace-Record bleibt der eigene).
 * BSD-649: `keepUnlisted` (beschädigter Stand) – nur der lesbare Teil kommt zurück; was der Stand nicht nennt, bleibt
 * (es könnte in den unlesbaren Zeilen gestanden haben), also keine `removals`.
 */
export function planRestore(store: WorkspaceStore, snapshot: readonly WireRecord[], opts: { keepUnlisted?: boolean } = {}): RestorePlan {
  const planner = new RestorePlanner(store, !!opts.keepUnlisted);
  runAtOnce(planner.compare(snapshot));
  return planner.plan();
}

/** Ein Plan, der mitläuft: was sich im Store seit dem Vergleich geändert hat, wird neu verglichen. */
export interface LiveRestorePlan {
  /** Bisherige Änderungen in Portionen nachziehen (damit für `current` wenig bleibt). */
  settle(): Promise<void>;
  /** Der Plan für genau den jetzigen Stand; gilt bis zur nächsten Änderung, also synchron anwenden. */
  current(): RestorePlan;
  /** Nicht mehr mitlaufen. Muss immer gerufen werden. */
  close(): void;
}

/** Wie `planRestore`, aber in Portionen; Änderungen währenddessen gehen nicht verloren (siehe `LiveRestorePlan`). */
export async function planRestoreInSteps(store: WorkspaceStore, snapshot: readonly WireRecord[], opts: { keepUnlisted?: boolean; steps?: StepOptions } = {}): Promise<LiveRestorePlan> {
  const planner = new RestorePlanner(store, !!opts.keepUnlisted);
  const steps = new Steps(opts.steps);
  const changed = new Set<RecordKeyString>();
  const close = store.observe((change) => { for (const key of change.keys) changed.add(key); });
  const catchUp = function* () {
    // Was währenddessen dazukommt, wird in derselben Schleife mitgenommen.
    for (const key of changed) { changed.delete(key); const { kind, id } = parseKey(key); planner.check(kind, id); yield; }
  };
  try {
    await steps.run(planner.compare(snapshot));
  } catch (e) {
    close();
    throw e;
  }
  return {
    settle: () => steps.run(catchUp()),
    current: () => { runAtOnce(catchUp()); return planner.plan(); },
    close,
  };
}

/** Plan anwenden: eine lokale Transaktion (gestempelt, geht in den Sync; nicht per ⌘Z – dafür der Stand davor). */
export function applyRestore(store: WorkspaceStore, plan: RestorePlan): void {
  if (plan.upserts.length === 0 && plan.removals.length === 0) return;
  store.transact("Restore from backup", (tx) => {
    // erst entfernen (Kinder vor Eltern ist egal: Records ohne Eltern werden nicht angezeigt), dann schreiben
    for (const k of plan.removals) tx.remove(k);
    for (const r of plan.upserts) {
      // `put` kopiert selbst; hier genügt eine flache Kopie ohne Stempel.
      const { stamp: _stamp, ...data } = r.data as Record<string, unknown>;
      tx.put({ kind: r.kind, data } as WireRecord);
    }
  }, { undoable: false });
}
