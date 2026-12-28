// BSD-296 (Spike, Standard aus): Sync über einen geteilten Ordner – gedacht für iCloud Drive (ADR 0015). Kein Server:
// jedes Gerät schreibt seine Änderungen als eigene Segment-Dateien, liest die der anderen und mischt sie mit derselben
// Last-Writer-Wins-Logik wie der Server (`WorkspaceStore.applyRemote`, HLC-Stempel).
//
//   devices/<gerät>/<seq, 12 Ziffern>.jsonl
//     {"format":"based-folder-sync","v":1,"device":"…","seq":7,"count":2}
//     {"op":"put","record":{"kind":"block","data":{…}}}
//     {"op":"del","key":"block:…","stamp":{…}}
//     {"end":true,"count":2}
//
// Regeln (Datenverlust, BSD-271):
// - Eine Datei ohne vollständige Endzeile, mit falscher Anzahl oder kaputtem JSON ist „noch nicht da“ (iCloud lädt
//   noch): sie wird übersprungen und später wieder gelesen; spätere Segmente desselben Geräts warten (Reihenfolge).
//   Nichts Undekodierbares wird je als Löschung gedeutet.
// - Konflikt-Kopien von iCloud („000000000007 2.jsonl“) und Platzhalter („.000000000007.jsonl.icloud“) passen nicht
//   zum Namensmuster und werden nur gemeldet.
// - Jedes Gerät schreibt nur in seinen eigenen Ordner; es gibt keine geteilte Datei, die zwei Geräte ändern.
// - Was per Ordner ankam, wird nicht zurückgeschrieben (Herkunft „remote“).
//
// BSD-334 (ADR 0015 Punkt 8): Cursor und Kompaktierung.
// - Nach jedem Lesen schreibt ein Gerät `devices/<gerät>/cursor.json` ({"seen":{"<anderes gerät>":seq}}).
// - Ein Gerät darf seine eigenen Segmente 1…N durch EINEN Schnappschuss `snapshot-<N, 12 Ziffern>.jsonl` ersetzen
//   (gleiches Format, Kopf mit "snapshot":true und seq = N; je Schlüssel die letzte Änderung aus 1…N), sobald
//   jedes andere Gerät im Ordner per cursor.json bestätigt hat, dass es bis N gelesen hat. Ein Gerät ohne cursor.json
//   hält die Kompaktierung auf. Erst wird der Schnappschuss geschrieben, dann werden die alten Dateien entfernt.
// - Ein neues Gerät (oder eines, dem Segment seen+1 fehlt) liest den neuesten Schnappschuss mit N > seen und macht bei
//   N+1 weiter. Ohne `remove` am Ziel wird nie kompaktiert.
import { isAssetHash, sha256Hex, type AssetBlobStore } from "./assets.js";
import { keyOf, parseKey, safeParseRecord, type RecordKeyString, type RecordKind, type Stamp, type WireRecord, type WorkspaceStore } from "@based/core";

/** Dateizugriff (wie BackupTarget in @based/core): Pfade relativ zum Sync-Ordner. */
export interface FolderTarget {
  /** Namen in einem Ordner; leer, wenn es ihn (noch) nicht gibt. Wirft, wenn er sich nicht lesen lässt. */
  list(dir: string): Promise<string[]>;
  /** Atomar schreiben. */
  write(path: string, data: Uint8Array): Promise<void>;
  read(path: string): Promise<Uint8Array>;
  /** BSD-334: Datei entfernen (nur für die Kompaktierung eigener Segmente; fehlt es, wird nie kompaktiert). */
  remove?(path: string): Promise<void>;
}

export interface FolderSyncOptions {
  store: WorkspaceStore;
  target: FolderTarget;
  /** Kennung dieses Geräts (Ordnername; Buchstaben, Ziffern, - und _). */
  device: string;
  /** Schalter (Standard aus): aus = nichts wird beobachtet, gelesen oder geschrieben. */
  enabled?: boolean;
  /** Stand von früher (`state()`), damit nach einem Neustart nicht alles neu gelesen wird. */
  state?: FolderSyncState;
  log?: (message: string) => void;
  /**
   * BSD-334: auch Änderungen mit Herkunft „remote“ in den Ordner schreiben (nur die nicht, die er selbst eingemischt
   * hat). Für den based-server: dort kommen die Änderungen der Clients per Sync v2 als „remote“ an.
   */
  exportRemote?: boolean;
  /** BSD-334: ab so vielen eigenen Segmenten versucht `round()` zu kompaktieren (Standard 200). */
  compactAfter?: number;
  /**
   * BSD-431: Change-Log der Persistenz (SqlitePersistence). Dann kommt, was in den Ordner muss, aus dem Log nach
   * `pushedSeq` statt aus einer Liste im Speicher – nichts geht bei einem Absturz zwischen Änderung und Runde verloren.
   */
  changeLog?: FolderChangeLog;
  /** BSD-431: Zustand sofort sichern (nach jedem geschriebenen Segment und jedem Lesen), nicht erst nach der Runde. */
  saveState?: (state: FolderSyncState) => void;
  /** Optional owner-side policy hook. Return true to publish derived changes such as a protected run decision. */
  applySegment?: (segment: Parsed) => boolean;
  /** Soft byte budget on change-log segments. At least one record can always progress. */
  segmentBytes?: number;
}

/** BSD-431: der Teil von `SqlitePersistence`, den der Ordner-Sync liest. */
export interface FolderChangeLog {
  changes(after: number, limit: number): { seq: number; key: RecordKeyString; deleted: boolean; local: boolean; derived: boolean; deletedStamp: Stamp | undefined; stampUnreadable?: true }[];
  maxSeq(): number;
  /** Nur der Weg ohne `changeLog` fragt danach (ob der Zeitpunkt einer Löschung beschädigt ist). */
  change?(key: RecordKeyString): { deletedStamp: Stamp | undefined; stampUnreadable?: true } | undefined;
}

export interface FolderSyncState {
  /** Nächste eigene Segment-Nummer. */
  nextSeq: number;
  /** Je fremdem Gerät: zuletzt gelesenes Segment. */
  seen: Record<string, number>;
  /** BSD-431: Change-Log bis hier in den Ordner geschrieben (nur mit `changeLog`; fehlt = alles noch einmal). */
  pushedSeq?: number;
  /** BSD-431: Log-Bereiche, die aus dem Ordner kamen (nicht zurückschreiben), [von, bis] einschließlich. */
  skip?: [number, number][];
  /** Eigene Änderungen vor `pushedSeq`, die diese Version noch nicht lesen konnte: Sie gehen hinaus, sobald sie es kann. */
  unread?: RecordKeyString[];
}

export interface FolderRoundResult {
  pushed: number;
  received: number;
  /** Segmente, die (noch) nicht vollständig sind. */
  waiting: number;
  /** Dateien, die nicht ins Muster passen (Konflikt-Kopien, Platzhalter). */
  ignored: string[];
  /**
   * Geräte, deren nächstes Segment aus einer neueren Version von Based stammt (höhere Formatnummer oder eine
   * Record-Art, die diese Version nicht kennt). Es wartet wie ein unvollständiges – nichts wird übersprungen oder
   * verworfen –, aber Warten hilft hier nicht: dieses Gerät braucht ein Update.
   */
  newer: string[];
}

export const FOLDER_FORMAT_VERSION = 1;

/** Stammt die Datei aus einer neueren Version? (Kopfzeile mit höherer Nummer, oder eine unbekannte Record-Art.) */
export function isNewerSegment(bytes: Uint8Array): boolean {
  let text: string;
  try { text = dec.decode(bytes); } catch { return false; }
  const lines = text.split("\n");
  try {
    const head = JSON.parse(lines[0] ?? "") as { format?: unknown; v?: unknown };
    if (head?.format !== "based-folder-sync") return false;
    if (typeof head?.v === "number" && head.v > FOLDER_FORMAT_VERSION) return true;
    for (const line of lines.slice(1)) {
      if (!line) continue;
      const v = JSON.parse(line) as { op?: unknown; record?: { kind?: unknown }; key?: unknown } | null;
      if (!v) return false;
      const kind = v.op === "put" ? v.record?.kind : v.op === "del" && typeof v.key === "string" ? v.key.split(":")[0] : undefined;
      if (typeof kind === "string" && !KINDS.has(kind as RecordKind)) return true;
    }
  } catch { return false; }
  return false;
}

const SEGMENT = /^(\d{12})\.jsonl$/;
const SNAPSHOT = /^snapshot-(\d{12})\.jsonl$/;
const CURSOR = "cursor.json";
const DEVICE = /^[A-Za-z0-9_-]{1,64}$/;
const enc = new TextEncoder();
const dec = new TextDecoder("utf-8", { fatal: true });
const KINDS = new Set<RecordKind>(["workspace", "block", "database", "view", "property"]);

export const segmentName = (seq: number) => String(seq).padStart(12, "0") + ".jsonl";
export const snapshotName = (upTo: number) => "snapshot-" + segmentName(upTo);

/** Inhalt eines Segments/Schnappschusses als Datei (Kopf, Zeilen, Endzeile). */
function segmentText(device: string, seq: number, lines: string[], snapshot = false): string {
  const head: Record<string, unknown> = { format: "based-folder-sync", v: 1, device, seq, count: lines.length };
  if (snapshot) head.snapshot = true;
  return [JSON.stringify(head), ...lines, JSON.stringify({ end: true, count: lines.length })].join("\n") + "\n";
}

/** cursor.json eines Geräts lesen; `undefined` = fehlt oder unlesbar (dann wird nichts kompaktiert). */
function parseCursor(bytes: Uint8Array | undefined): Record<string, number> | undefined {
  if (!bytes) return undefined;
  try {
    const v = JSON.parse(dec.decode(bytes)) as { format?: unknown; seen?: unknown };
    if (v.format !== "based-folder-sync-cursor" || typeof v.seen !== "object" || v.seen === null) return undefined;
    const out: Record<string, number> = {};
    for (const [k, n] of Object.entries(v.seen as Record<string, unknown>)) if (typeof n === "number" && Number.isInteger(n) && n >= 0) out[k] = n;
    return out;
  } catch {
    return undefined;
  }
}

type Parsed = { puts: WireRecord[]; dels: RecordKeyString[]; stamps: Map<RecordKeyString, Stamp> };

const isObject = (v: unknown): v is object => typeof v === "object" && v !== null;

/**
 * Zeile einer Löschung. Ist ihr Zeitpunkt beschädigt, bekommt sie den ältesten: Ganz ohne gälte sie bei den anderen immer,
 * auch gegen neueren Text.
 */
const deletionLine = (key: RecordKeyString, stamp: Stamp | undefined, unreadable: boolean | undefined) =>
  JSON.stringify(stamp || unreadable ? { op: "del", key, stamp: stamp ?? { millis: 0, counter: 0, node: "" } } : { op: "del", key });

/** Ein Segment lesen; `undefined` = unvollständig oder kaputt (später noch einmal versuchen). */
export function parseSegment(bytes: Uint8Array, device: string, seq: number): Parsed | undefined {
  let text: string;
  try { text = dec.decode(bytes); } catch { return undefined; }
  if (!text.endsWith("\n")) return undefined;
  const lines = text.slice(0, -1).split("\n");
  if (lines.length < 2) return undefined;
  let head: { format?: unknown; v?: unknown; device?: unknown; seq?: unknown; count?: unknown };
  let end: { end?: unknown; count?: unknown };
  try { head = JSON.parse(lines[0]!) as typeof head; end = JSON.parse(lines[lines.length - 1]!) as typeof end; } catch { return undefined; }
  if (!isObject(head) || !isObject(end)) return undefined;
  if (head.format !== "based-folder-sync" || head.v !== FOLDER_FORMAT_VERSION || head.device !== device || head.seq !== seq) return undefined;
  const body = lines.slice(1, -1);
  if (end.end !== true || end.count !== body.length || head.count !== body.length) return undefined;
  const out: Parsed = { puts: [], dels: [], stamps: new Map() };
  for (const line of body) {
    let v: { op?: unknown; record?: unknown; key?: unknown; stamp?: unknown };
    try { v = JSON.parse(line) as typeof v; } catch { return undefined; }
    if (!isObject(v)) return undefined; // auch „null“ ist gültiges JSON
    if (v.op === "put") {
      const r = safeParseRecord(v.record);
      if (!r.ok) return undefined; // nie still verwerfen: das ganze Segment wartet
      out.puts.push(r.record);
    } else if (v.op === "del" && typeof v.key === "string") {
      const { kind } = parseKey(v.key as RecordKeyString);
      if (!KINDS.has(kind as RecordKind)) return undefined;
      out.dels.push(v.key as RecordKeyString);
      // Ohne Zeitpunkt gilt eine Löschung immer; ein kaputter darf nicht dasselbe heißen.
      if (v.stamp !== undefined) {
        const s = v.stamp as Partial<Stamp> | null;
        if (!s || !Number.isSafeInteger(s.millis) || !Number.isSafeInteger(s.counter) || typeof s.node !== "string") return undefined;
        out.stamps.set(v.key as RecordKeyString, s as Stamp);
      }
    } else return undefined;
  }
  return out;
}

export class FolderSync {
  private readonly pending = new Set<RecordKeyString>();
  /** Gerade eingemischte Ordner-Änderungen (nicht zurückschreiben). */
  private applying = false;
  private unobserve: (() => void) | undefined;
  private st: FolderSyncState;

  constructor(private readonly o: FolderSyncOptions) {
    if (!DEVICE.test(o.device)) throw new Error("device id: letters, digits, - and _ only");
    this.st = o.state ? { nextSeq: o.state.nextSeq, seen: { ...o.state.seen } } : { nextSeq: 1, seen: {} };
    if (o.state?.pushedSeq !== undefined) this.st.pushedSeq = o.state.pushedSeq;
    if (o.state?.skip?.length) this.st.skip = o.state.skip.map(([a, b]) => [a, b]);
    if (o.state?.unread?.length) this.st.unread = [...o.state.unread];
    if (o.enabled) {
      this.unobserve = o.store.observe((c) => {
        // nur eigene Änderungen; was per Sync/Ordner kam, nicht zurückschreiben
        if (this.applying || c.origin === "load" || c.origin === "derived") return;
        if (c.origin === "remote" && !o.exportRemote) return;
        const notified = new Set(c.notified ?? []);
        for (const k of c.keys) if (!notified.has(k)) this.pending.add(k);
      });
    }
  }

  get enabled(): boolean { return this.o.enabled === true; }
  state(): FolderSyncState {
    const out: FolderSyncState = { nextSeq: this.st.nextSeq, seen: { ...this.st.seen } };
    if (this.st.pushedSeq !== undefined) out.pushedSeq = this.st.pushedSeq;
    if (this.st.skip?.length) out.skip = this.st.skip.map(([a, b]) => [a, b]);
    if (this.st.unread?.length) out.unread = [...this.st.unread];
    return out;
  }
  private save() { try { this.o.saveState?.(this.state()); } catch (e) { this.o.log?.(`folder sync: couldn't save state (${e instanceof Error ? e.message : String(e)})`); } }

  private seqChecked = false;
  /**
   * BSD-431: Nie ein vorhandenes eigenes Segment überschreiben – z. B. wenn der gespeicherte Zähler hinter dem Ordner
   * liegt (Absturz nach dem Schreiben, vor dem Sichern). Einmal je Sitzung: höchste eigene Nummer im Ordner + 1.
   */
  private async ensureSeq() {
    if (this.seqChecked) return;
    // Scheitert das Auflisten, scheitert die Runde: Mit einer geratenen Nummer ersetzte sie ein vorhandenes Segment.
    const names = await this.o.target.list(`devices/${this.o.device}`);
    let max = 0;
    for (const n of names) {
      const m = SEGMENT.exec(n) ?? SNAPSHOT.exec(n);
      if (m) max = Math.max(max, Number(m[1]));
    }
    if (max >= this.st.nextSeq) this.st.nextSeq = max + 1;
    this.seqChecked = true;
  }

  /** BSD-431: eigene Änderungen aus dem Change-Log nach `pushedSeq` als ein Segment schreiben. */
  private async pushFromLog(log: FolderChangeLog): Promise<number> {
    await this.ensureSeq();
    const from = this.st.pushedSeq ?? 0;
    let cursor = from;
    const lines: string[] = [];
    let bytes = 0;
    // Zuerst, was früher nicht lesbar war und es jetzt ist (nach einem Update).
    const unread = new Set(this.st.unread), before = unread.size;
    for (const key of unread) {
      const r = this.o.store.record(key);
      if (!r) continue;
      unread.delete(key);
      lines.push(JSON.stringify({ op: "put", record: r }));
      bytes += enc.encode(lines.at(-1)!).length + 1;
    }
    const skipped = (seq: number) => (this.st.skip ?? []).some(([a, b]) => seq >= a && seq <= b);
    batches: for (let batch = log.changes(cursor, 2000); batch.length > 0; batch = log.changes(cursor, 2000)) {
      for (const e of batch) {
        cursor = e.seq;
        // Eine neuere Änderung ersetzt die gemerkte, auch wenn sie von einem anderen Gerät kam.
        unread.delete(e.key);
        if (e.derived || skipped(e.seq) || (!e.local && !this.o.exportRemote)) continue;
        const count = lines.length;
        if (e.deleted) lines.push(deletionLine(e.key, e.deletedStamp, e.stampUnreadable));
        else {
          const r = this.o.store.record(e.key);
          if (r) lines.push(JSON.stringify({ op: "put", record: r }));
          else unread.add(e.key); // unlesbare Zeile: nie als Löschung, und nicht vergessen, wenn der Zähler weitergeht
        }
        if (this.o.segmentBytes !== undefined && lines.length > count) {
          bytes += enc.encode(lines[count]!).length + 1;
          if (bytes >= this.o.segmentBytes) break batches;
        }
      }
    }
    if (lines.length > 0) {
      const seq = this.st.nextSeq;
      try {
        await this.o.target.write(`devices/${this.o.device}/${segmentName(seq)}`, enc.encode(segmentText(this.o.device, seq, lines)));
      } catch (error) {
        // A remote write can succeed while its acknowledgement is lost. Rediscover the
        // last published segment before retrying rather than replacing immutable data.
        this.seqChecked = false;
        throw error;
      }
      this.st.nextSeq = seq + 1;
    }
    if (cursor !== from || lines.length > 0 || unread.size !== before) {
      if (unread.size > 0) this.st.unread = [...unread];
      else delete this.st.unread;
      this.st.pushedSeq = cursor;
      if (this.st.skip) { this.st.skip = this.st.skip.filter(([, b]) => b > cursor); if (this.st.skip.length === 0) delete this.st.skip; }
      this.save();
    }
    this.pending.clear();
    return lines.length;
  }
  stop() { this.unobserve?.(); this.unobserve = undefined; }

  /** Eigene Änderungen als ein Segment schreiben. */
  async push(): Promise<number> {
    if (!this.enabled) return 0;
    if (this.o.changeLog) return this.pushFromLog(this.o.changeLog);
    if (this.pending.size === 0) return 0;
    await this.ensureSeq();
    // BSD-431: vor dem Schreiben aus der Liste nehmen – eine Änderung während des Schreibens bleibt drin (nächstes Segment)
    const keys = [...this.pending];
    for (const k of keys) this.pending.delete(k);
    const lines: string[] = [];
    for (const key of keys) {
      const r = this.o.store.record(key);
      if (r) lines.push(JSON.stringify({ op: "put", record: r }));
      else {
        const e = (this.o.store.persistence as Partial<Pick<FolderChangeLog, "change">> | undefined)?.change?.(key);
        lines.push(deletionLine(key, e?.deletedStamp ?? this.o.store.persistence?.tombstone(key), e?.stampUnreadable));
      }
    }
    const seq = this.st.nextSeq;
    const text = segmentText(this.o.device, seq, lines);
    try {
      await this.o.target.write(`devices/${this.o.device}/${segmentName(seq)}`, enc.encode(text));
    } catch (e) {
      for (const k of keys) this.pending.add(k);
      // Wie oben: Vielleicht liegt die Datei schon da, und jemand hat sie gelesen. Dann braucht der Rest eine neue Nummer.
      this.seqChecked = false;
      throw e;
    }
    this.st.nextSeq = seq + 1;
    this.save();
    return lines.length;
  }

  /** Segmente der anderen Geräte lesen und einmischen. */
  async pull(): Promise<Omit<FolderRoundResult, "pushed">> {
    const result = { received: 0, waiting: 0, ignored: [] as string[], newer: [] as string[] };
    if (!this.enabled) return result;
    const stuck = (device: string, bytes: Uint8Array | undefined, name: string) => {
      result.waiting++;
      if (bytes && isNewerSegment(bytes)) {
        if (!result.newer.includes(device)) result.newer.push(device);
        this.o.log?.(`folder sync: ${device}/${name} was written by a newer version of Based – waiting for an update on this device`);
      } else this.o.log?.(`folder sync: ${device}/${name} is not complete yet`);
    };
    const devices = (await this.o.target.list("devices")).filter((d) => d !== this.o.device);
    for (const device of devices) {
      if (!DEVICE.test(device)) { result.ignored.push(`devices/${device}`); continue; }
      const names = await this.o.target.list(`devices/${device}`).catch(() => undefined);
      if (!names) { result.waiting++; this.o.log?.(`folder sync: devices/${device} can't be read right now`); continue; }
      const seqs: number[] = [];
      const snapshots: number[] = [];
      for (const n of names) {
        const m = SEGMENT.exec(n);
        const sm = SNAPSHOT.exec(n);
        if (m) seqs.push(Number(m[1]));
        else if (sm) snapshots.push(Number(sm[1]));
        else if (n !== CURSOR) result.ignored.push(`devices/${device}/${n}`);
      }
      seqs.sort((a, b) => a - b);
      let seen = this.st.seen[device] ?? 0;
      // BSD-334: Fehlt das nächste Segment (kompaktiert), den neuesten Schnappschuss dahinter lesen.
      const upTo = Math.max(0, ...snapshots);
      if (upTo > seen && !seqs.includes(seen + 1)) {
        const bytes = await this.o.target.read(`devices/${device}/${snapshotName(upTo)}`).catch(() => undefined);
        const parsed = bytes ? parseSegment(bytes, device, upTo) : undefined;
        if (!parsed) { stuck(device, bytes, snapshotName(upTo)); continue; }
        this.applyFromFolder(parsed);
        result.received += parsed.puts.length + parsed.dels.length;
        seen = upTo;
        this.st.seen[device] = upTo;
      }
      for (const seq of seqs) {
        if (seq <= seen) continue;
        if (seq !== seen + 1) { result.waiting++; break; } // Lücke: früheres Segment noch nicht da
        const bytes = await this.o.target.read(`devices/${device}/${segmentName(seq)}`).catch(() => undefined);
        const parsed = bytes ? parseSegment(bytes, device, seq) : undefined;
        if (!parsed) { stuck(device, bytes, segmentName(seq)); break; }
        this.applyFromFolder(parsed);
        result.received += parsed.puts.length + parsed.dels.length;
        seen = seq;
        this.st.seen[device] = seq;
      }
    }
    await this.writeCursor();
    this.save();
    return result;
  }

  private applyFromFolder(parsed: Parsed) {
    this.applying = true;
    const log = this.o.changeLog;
    const before = log?.maxSeq() ?? 0;
    let publish = false;
    try {
      if (this.o.applySegment) publish = this.o.applySegment(parsed);
      else this.o.store.applyRemote(parsed.puts, parsed.dels, parsed.stamps, undefined, { keepUnknownDeletions: true });
    } finally {
      this.applying = false;
      // BSD-431: was aus dem Ordner kam, steht jetzt im Change-Log – nicht zurückschreiben
      const after = log?.maxSeq() ?? 0;
      if (!publish && log && after > before) (this.st.skip ??= []).push([before + 1, after]);
    }
  }

  private lastCursor = "";

  /** Eigenen Lesestand veröffentlichen (nur wenn er sich geändert hat). */
  private async writeCursor() {
    const text = JSON.stringify({ format: "based-folder-sync-cursor", v: 1, device: this.o.device, seen: this.st.seen });
    if (text === this.lastCursor) return;
    await this.o.target.write(`devices/${this.o.device}/${CURSOR}`, enc.encode(text + "\n"));
    this.lastCursor = text;
  }

  /**
   * BSD-334: Eigene Segmente, die alle anderen Geräte gelesen haben, durch einen Schnappschuss ersetzen. Gibt die Zahl
   * der entfernten Dateien zurück (0 = nichts zu tun oder noch nicht erlaubt).
   */
  async compact(): Promise<number> {
    const target = this.o.target;
    if (!this.enabled || !target.remove) return 0;
    const me = this.o.device;
    // Scheitert die Liste, endet es hier mit dem Fehler: Eine leere hieße „niemand sonst“, und es verschwände, was andere
    // noch nicht gelesen haben.
    const others = (await target.list("devices")).filter((d) => d !== me && DEVICE.test(d));
    // Wie weit haben alle anderen gelesen? Ein Gerät ohne lesbaren Cursor hält alles auf.
    let safe = this.st.nextSeq - 1;
    for (const d of others) {
      const cursor = parseCursor(await target.read(`devices/${d}/${CURSOR}`).catch(() => undefined));
      safe = Math.min(safe, cursor?.[me] ?? 0);
    }
    const names = await target.list(`devices/${me}`);
    const own = names.map((n) => SEGMENT.exec(n)).filter((m): m is RegExpExecArray => m !== null).map((m) => Number(m[1])).filter((n) => n <= safe).sort((a, b) => a - b);
    const oldSnapshots = names.map((n) => SNAPSHOT.exec(n)).filter((m): m is RegExpExecArray => m !== null).map((m) => Number(m[1])).sort((a, b) => a - b);
    const prev = oldSnapshots[oldSnapshots.length - 1];
    // Was der Schnappschuss schon enthält, ist älter als er: nie wieder einmischen, nur aufräumen.
    const mine = own.filter((n) => n > (prev ?? 0)), stale = own.filter((n) => n <= (prev ?? 0));
    if (stale.length === 0 && mine.length < 2 && !(mine.length === 1 && prev !== undefined)) return 0;
    // Fehlt eines dazwischen (z. B. nur in der Cloud), fehlte sein Inhalt im Schnappschuss für immer.
    let covered = prev ?? 0;
    for (const n of mine) {
      if (n > covered + 1) { this.o.log?.(`folder sync: not compacting, ${segmentName(covered + 1)} is missing`); return 0; }
      covered = Math.max(covered, n);
    }
    // Letzte Änderung je Schlüssel aus altem Schnappschuss + Segmenten (in Reihenfolge).
    const last = new Map<string, string>();
    const sources: { name: string; seq: number }[] = [...(prev !== undefined ? [{ name: snapshotName(prev), seq: prev }] : []), ...mine.map((n) => ({ name: segmentName(n), seq: n }))];
    for (const src of sources) {
      const bytes = await target.read(`devices/${me}/${src.name}`).catch(() => undefined);
      const parsed = bytes ? parseSegment(bytes, me, src.seq) : undefined;
      if (!parsed) { this.o.log?.(`folder sync: not compacting, ${src.name} is unreadable`); return 0; }
      for (const r of parsed.puts) last.set(keyOf(r.kind, r.data.id), JSON.stringify({ op: "put", record: r }));
      for (const k of parsed.dels) {
        const stamp = parsed.stamps.get(k);
        last.set(k, JSON.stringify(stamp ? { op: "del", key: k, stamp } : { op: "del", key: k }));
      }
    }
    const upTo = mine[mine.length - 1] ?? prev!;
    if (mine.length > 0) await target.write(`devices/${me}/${snapshotName(upTo)}`, enc.encode(segmentText(me, upTo, [...last.values()], true)));
    let removed = 0;
    for (const n of [...stale, ...mine]) { await target.remove(`devices/${me}/${segmentName(n)}`); removed++; }
    for (const n of oldSnapshots) if (n < upTo) { await target.remove(`devices/${me}/${snapshotName(n)}`); removed++; }
    return removed;
  }

  /** Eine Runde: erst schreiben, dann lesen, ab `compactAfter` eigenen Segmenten kompaktieren. */
  async round(): Promise<FolderRoundResult> {
    const pushed = await this.push();
    const pulled = await this.pull();
    if (this.enabled && this.o.target.remove) {
      const own = (await this.o.target.list(`devices/${this.o.device}`).catch(() => [])).filter((n) => SEGMENT.test(n)).length;
      if (own >= (this.o.compactAfter ?? 200)) await this.compact();
    }
    return { pushed, ...pulled };
  }
}

/** Schlüssel für einen Record (Hilfe für Tests/Hüllen). */
export const recordKeyOf = (kind: RecordKind, id: string) => keyOf(kind, id);

/**
 * BSD-334 (ADR 0015 Punkt 7): Anhänge im Sync-Ordner unter `assets/<sha256>` – wie in den Backups (BSD-274). Jede Datei
 * wird einmal geschrieben und nie geändert (inhaltsadressiert); beim Lesen wird die Prüfsumme kontrolliert: eine halb
 * hochgeladene oder fremde Datei gilt als „noch nicht da“, nie als Inhalt.
 */
export class FolderAssets {
  constructor(private readonly target: FolderTarget, private readonly blobs: AssetBlobStore, private readonly log?: (message: string) => void) {}

  /** Lokale Dateien, die im Ordner fehlen, hineinschreiben. Gibt die Zahl der geschriebenen zurück. */
  async push(hashes?: readonly string[]): Promise<number> {
    const there = new Set((await this.target.list("assets").catch(() => [])).filter(isAssetHash));
    let n = 0;
    for (const h of hashes ?? (await this.blobs.list())) {
      if (!isAssetHash(h) || there.has(h)) continue;
      const bytes = await this.blobs.get(h);
      if (!bytes || (await sha256Hex(bytes)) !== h) continue;
      await this.target.write(`assets/${h}`, bytes);
      there.add(h);
      n++;
    }
    return n;
  }

  /** Datei holen: lokal, sonst aus dem Ordner (geprüft, dann lokal gespeichert); `undefined` = (noch) nicht da. */
  async get(hash: string): Promise<Uint8Array | undefined> {
    if (!isAssetHash(hash)) return undefined;
    const local = await this.blobs.get(hash);
    if (local) return local;
    const bytes = await this.target.read(`assets/${hash}`).catch(() => undefined);
    if (!bytes) return undefined;
    if ((await sha256Hex(bytes)) !== hash) {
      this.log?.(`folder sync: assets/${hash.slice(0, 12)}… is not complete yet`);
      return undefined;
    }
    await this.blobs.put(hash, bytes);
    return bytes;
  }
}
