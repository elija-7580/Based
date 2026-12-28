// ZIP lesen und schreiben für Import und Export (Port von Swift Interop/Zip.swift und ZipWriter.swift, BSD-82).
// Das Inhaltsverzeichnis wird selbst gelesen (PKZIP 2.0 + ZIP64, UTF-8- und Info-ZIP-Unicode-Namen); entpackt wird mit
// fflate (MIT). Robust gegen feindliche Archive: Grenzen für Anzahl, Einzel- und Gesamtgröße und Kompressionsrate,
// Pfade ohne „..“, verschlüsselte oder unbekannte Einträge werden übersprungen und gemeldet, Abbruch zwischen Einträgen.
import type { Work } from "../backup/steps.js";
import { inflateSync, zipSync, type Zippable } from "fflate";
import { ImportFiles, basename, bytesSource, dirname, extname, joinPath, stripExtension, subSource, type ByteSource } from "./files.js";

export type ZipErrorKind = "notAZip" | "corrupt" | "unsupported" | "checksum" | "limit" | "cancelled";

export class ZipError extends Error {
  constructor(readonly kind: ZipErrorKind, detail = "") {
    super(ZipError.describe(kind, detail));
    this.name = "ZipError";
  }
  static describe(kind: ZipErrorKind, s: string): string {
    switch (kind) {
      case "notAZip": return "The file is not a ZIP archive.";
      case "corrupt": return `The ZIP archive is damaged (${s}).`;
      case "unsupported": return `Unsupported ZIP feature: ${s}.`;
      case "checksum": return `Checksum mismatch in ${s}.`;
      case "limit": return `The ZIP archive is too large (${s}).`;
      case "cancelled": return "Cancelled.";
    }
  }
}

/** Abbruch eines Imports (von `isCancelled`). */
export class ImportCancelled extends Error {
  constructor() {
    super("Cancelled.");
    this.name = "ImportCancelled";
  }
}

export interface ZipEntry {
  path: string;
  method: number;
  flags: number;
  crc32: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
  /** BSD-317: Änderungszeit aus dem Verzeichnis (DOS-Zeit ohne Zeitzone, als UTC gelesen; ms seit 1970). */
  modified?: number;
}

export const isDirectoryEntry = (e: ZipEntry) => e.path.endsWith("/");
export const isEncryptedEntry = (e: ZipEntry) => (e.flags & 1) !== 0;

export interface ZipLimits {
  /** Höchstzahl der Einträge (über alle verschachtelten Archive). */
  maxEntries: number;
  /** Größte entpackte Datei in Bytes. */
  maxEntryBytes: number;
  /** Alles zusammen entpackt in Bytes. */
  maxTotalBytes: number;
  /** Größtes Verhältnis entpackt : gepackt einer Datei über 1 MB (Zip-Bombe). */
  maxRatio: number;
  /** Tiefe verschachtelter ZIPs, die ausgepackt werden (Notion: „Export-…-Part-1.zip“). */
  maxDepth: number;
}

export const DEFAULT_ZIP_LIMITS: ZipLimits = {
  maxEntries: 100_000,
  maxEntryBytes: 1 << 30,
  maxTotalBytes: 4 * (1 << 30),
  maxRatio: 1_000,
  maxDepth: 3,
};

// MARK: CRC-32

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

/** `previous`: die Prüfsumme dessen, was davor steht (für Inhalt aus mehreren Teilen). */
export function crc32(bytes: Uint8Array, previous = 0): number {
  let c = previous ^ 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// MARK: Lesen

/** Lokaler Dateikopf „PK\3\4“ oder leeres Archiv „PK\5\6“ (Swift `ZipArchive.isZip`). */
export function isZip(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 3 || bytes[2] === 5);
}

class Reader {
  constructor(private readonly b: Uint8Array, public pos = 0) {}
  get remaining() { return this.b.length - this.pos; }
  u8() { return this.pos < this.b.length ? this.b[this.pos++]! : (this.pos++, 0); }
  u16() { return this.u8() | (this.u8() << 8); }
  u32() { return (this.u16() | (this.u16() << 16)) >>> 0; }
  u64() { const lo = this.u32(), hi = this.u32(); return hi * 4294967296 + lo; }
  bytes(n: number) { const out = this.b.subarray(this.pos, this.pos + n); this.pos += n; return out; }
  skip(n: number) { this.pos = Math.min(this.b.length, this.pos + Math.max(0, n)); }
}

const utf8 = new TextDecoder("utf-8", { fatal: true });

function decodeName(bytes: Uint8Array): string {
  try {
    return utf8.decode(bytes);
  } catch {
    return String.fromCharCode(...bytes); // CP437 ≈ Latin-1 für Dateinamen (wie Swift)
  }
}

const asSource = (input: Uint8Array | ByteSource): ByteSource => (input instanceof Uint8Array ? bytesSource(input) : input);
const sig = (b: Uint8Array, i: number, c: number, d: number) => b[i] === 0x50 && b[i + 1] === 0x4b && b[i + 2] === c && b[i + 3] === d;

/**
 * Einträge aus dem zentralen Verzeichnis. BSD-254: auch aus einer Quelle (Datei im Worker) – gelesen werden nur das
 * Ende (EOCD, ZIP64) und das Verzeichnis selbst.
 */
export function readZipEntries(input: Uint8Array | ByteSource): ZipEntry[] {
  const src = asSource(input);
  const size = src.size;
  if (size < 22) throw new ZipError("notAZip");
  const tailStart = Math.max(0, size - (22 + 65_535 + 20));
  const tail = src.read(tailStart, size - tailStart);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (sig(tail, i, 5, 6)) { eocd = i; break; }
  }
  // Fängt sie wie ein ZIP an, ist sie eins, dem das Ende fehlt: ein abgebrochener Download.
  if (eocd < 0) throw sig(src.read(0, 4), 0, 3, 4) ? new ZipError("corrupt", "its end is missing, download it again") : new ZipError("notAZip");
  const r = new Reader(tail, eocd + 4);
  r.u16(); r.u16(); r.u16();
  let total = r.u16();
  let cdSize = r.u32();
  let cdOffset = r.u32();
  if (total === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    const loc = eocd - 20;
    if (loc < 0 || !sig(tail, loc, 6, 7)) throw new ZipError("corrupt", "missing ZIP64 locator");
    const off = new Reader(tail, loc + 8).u64();
    if (off + 56 > size) throw new ZipError("corrupt", "read past end");
    const rec = src.read(off, 56);
    if (!sig(rec, 0, 6, 6)) throw new ZipError("corrupt", "bad ZIP64 record");
    const z = new Reader(rec, 24);
    z.u64();
    total = z.u64();
    cdSize = z.u64();
    cdOffset = z.u64();
  }
  if (cdOffset > size || cdSize > size - cdOffset) throw new ZipError("corrupt", "central directory out of range");
  const p = new Reader(src.read(cdOffset, cdSize));
  const out: ZipEntry[] = [];
  while (p.remaining >= 46) {
    if (p.u32() !== 0x02014b50) break;
    p.u16(); p.u16();
    const flags = p.u16();
    const method = p.u16();
    const dosTime = p.u16(), dosDate = p.u16();
    const crc = p.u32();
    let csize = p.u32();
    let usize = p.u32();
    const nameLen = p.u16(), extraLen = p.u16(), commentLen = p.u16();
    p.u16(); p.u16(); p.u32();
    let offset = p.u32();
    if (p.remaining < nameLen + extraLen + commentLen) throw new ZipError("corrupt", "truncated entry");
    let name = decodeName(p.bytes(nameLen));
    const extra = p.bytes(extraLen);
    p.skip(commentLen);
    const e = new Reader(extra);
    while (e.remaining >= 4) {
      const id = e.u16(), len = e.u16();
      if (e.remaining < len) break;
      const body = e.bytes(len);
      const b = new Reader(body);
      if (id === 0x0001) {
        if (usize === 0xffffffff && b.remaining >= 8) usize = b.u64();
        if (csize === 0xffffffff && b.remaining >= 8) csize = b.u64();
        if (offset === 0xffffffff && b.remaining >= 8) offset = b.u64();
      } else if (id === 0x7075 && body.length > 5) {
        try { name = utf8.decode(body.subarray(5)); } catch { /* Name aus dem Kopf behalten */ }
      }
    }
    const entry: ZipEntry = { path: name.replaceAll("\\", "/"), method, flags, crc32: crc, compressedSize: csize, uncompressedSize: usize, localHeaderOffset: offset };
    if (dosDate !== 0) {
      const ms = Date.UTC(1980 + (dosDate >> 9), ((dosDate >> 5) & 15) - 1, dosDate & 31, dosTime >> 11, (dosTime >> 5) & 63, (dosTime & 31) * 2);
      if (Number.isFinite(ms)) entry.modified = ms;
    }
    out.push(entry);
  }
  void total;
  return out;
}

/** Wo die gepackten Bytes eines Eintrags beginnen (nach dem lokalen Kopf). */
export function zipEntryStart(input: Uint8Array | ByteSource, entry: ZipEntry): number {
  const src = asSource(input);
  const h = entry.localHeaderOffset;
  if (h + 30 > src.size) throw new ZipError("corrupt", "read past end");
  const head = src.read(h, 30);
  if (!sig(head, 0, 3, 4)) throw new ZipError("corrupt", `bad local header for ${entry.path}`);
  const r = new Reader(head, 26);
  const start = h + 30 + r.u16() + r.u16();
  if (start + entry.compressedSize > src.size) throw new ZipError("corrupt", "read past end");
  return start;
}

/** Entpackte Bytes eines Eintrags (CRC geprüft). BSD-254: auch aus einer Quelle – gelesen wird nur dieser Eintrag. */
export function zipEntryData(input: Uint8Array | ByteSource, entry: ZipEntry): Uint8Array {
  if (isEncryptedEntry(entry)) throw new ZipError("unsupported", `encrypted entry ${entry.path}`);
  const src = asSource(input);
  const start = zipEntryStart(src, entry);
  const raw = src.read(start, entry.compressedSize);
  let out: Uint8Array;
  switch (entry.method) {
    case 0: out = raw; break;
    case 8:
      try {
        // Ausgabepuffer genau so groß wie angegeben: ein Eintrag, der mehr entpackt, scheitert statt den Speicher zu füllen.
        out = entry.uncompressedSize === 0 ? new Uint8Array(0) : inflateSync(raw, { out: new Uint8Array(entry.uncompressedSize) });
      } catch (e) {
        throw new ZipError("corrupt", `${entry.path}: ${e instanceof Error ? e.message : String(e)}`);
      }
      break;
    default: throw new ZipError("unsupported", `compression method ${entry.method} (${entry.path})`);
  }
  if (out.length !== entry.uncompressedSize) throw new ZipError("corrupt", `size mismatch in ${entry.path}`);
  if (crc32(out) !== entry.crc32) throw new ZipError("checksum", entry.path);
  return out;
}

/** Wie `zipEntryData`; ein unkomprimierter Eintrag wird in Stücken geprüft und nicht kopiert. */
export function* zipEntryDataSteps(bytes: Uint8Array, entry: ZipEntry): Work<Uint8Array> {
  if (entry.method !== 0 || isEncryptedEntry(entry)) return zipEntryData(bytes, entry);
  const start = zipEntryStart(bytesSource(bytes), entry), out = bytes.subarray(start, start + entry.compressedSize);
  if (out.length !== entry.uncompressedSize) throw new ZipError("corrupt", `size mismatch in ${entry.path}`);
  let crc = 0;
  for (let i = 0; i < out.length; i += ZIP_PIECE) { crc = crc32(out.subarray(i, i + ZIP_PIECE), crc); yield; }
  if (crc !== entry.crc32) throw new ZipError("checksum", entry.path);
  return out;
}

/** Sicherer relativer Pfad (kein absoluter Pfad, kein „..“, keine leeren Bestandteile). */
export function sanitizedZipPath(path: string): string | undefined {
  const parts = path.split("/").filter((p) => p !== "" && p !== ".");
  if (parts.length === 0 || parts.includes("..")) return undefined;
  return parts.join("/");
}

export interface ExtractOptions {
  limits?: Partial<ZipLimits> | undefined;
  /** Verschachtelte .zip (Notion „Part-1.zip“) als gleichnamigen Ordner auspacken. */
  expandNested?: boolean | undefined;
  /** Fortschritt 0…1 nach entpackten Bytes. */
  progress?: ((fraction: number) => void) | undefined;
  isCancelled?: (() => boolean) | undefined;
}

export interface ExtractResult {
  files: ImportFiles;
  /** Geschriebene Dateien (verschachtelte Archive mitgezählt). */
  count: number;
  /** Übersprungene Einträge: „Pfad — Grund“. */
  skipped: string[];
}

/**
 * Packt ein Archiv in einen virtuellen Dateibaum aus (Swift `ZipArchive.extractAll`). Unsichere Pfade, `__MACOSX/`,
 * `.DS_Store`, verschlüsselte und unbekannt komprimierte Einträge werden übersprungen und in `skipped` gemeldet;
 * Grenzüberschreitungen (`ZipError` „limit“), kaputte Archive und Abbruch (`ImportCancelled`) brechen ab.
 */
export function extractZip(input: Uint8Array | ByteSource, opts: ExtractOptions = {}): ExtractResult {
  const limits = { ...DEFAULT_ZIP_LIMITS, ...opts.limits };
  const state = { entries: 0, total: 0 };
  const files = new ImportFiles();
  const skipped: string[] = [];
  const count = extractInto(asSource(input), files, "", 0, limits, state, skipped, opts);
  return { files, count, skipped };
}

/**
 * BSD-254: Einträge bis zu dieser Größe behält der Baum entpackt; größere (Bilder, PDFs, Videos) werden geprüft und
 * wieder verworfen und erst beim Lesen erneut aus der Quelle entpackt. So liegt ein großer Export nie ganz im Speicher.
 */
export const ZIP_EAGER_BYTES = 256 << 10;

function extractInto(bytes: ByteSource, files: ImportFiles, prefix: string, depth: number, limits: ZipLimits,
                     state: { entries: number; total: number }, skipped: string[], opts: ExtractOptions): number {
  const entries = readZipEntries(bytes);
  state.entries += entries.length;
  if (state.entries > limits.maxEntries) throw new ZipError("limit", `more than ${limits.maxEntries} entries`);
  const totalBytes = Math.max(1, entries.reduce((n, e) => n + e.uncompressedSize, 0));
  let done = 0, count = 0;
  for (const entry of entries) {
    if (opts.isCancelled?.()) throw new ImportCancelled();
    const rel = sanitizedZipPath(entry.path);
    if (rel === undefined) { if (entry.path !== "" && entry.path !== "/") skipped.push(`${entry.path} — unsafe path`); continue; }
    if (rel.startsWith("__MACOSX/") || rel === "__MACOSX" || rel.endsWith(".DS_Store")) continue;
    const dest = joinPath(prefix, rel);
    if (isDirectoryEntry(entry)) { files.addDirectory(dest); continue; }
    if (isEncryptedEntry(entry)) { skipped.push(`${rel} — encrypted`); continue; }
    if (entry.method !== 0 && entry.method !== 8) { skipped.push(`${rel} — compression method ${entry.method}`); continue; }
    if (entry.uncompressedSize > limits.maxEntryBytes) throw new ZipError("limit", `${rel} is larger than ${limits.maxEntryBytes} bytes`);
    if (entry.uncompressedSize > 1_000_000 && entry.uncompressedSize > entry.compressedSize * limits.maxRatio) {
      throw new ZipError("limit", `${rel} expands more than ${limits.maxRatio}×`);
    }
    state.total += entry.uncompressedSize;
    if (state.total > limits.maxTotalBytes) throw new ZipError("limit", `more than ${limits.maxTotalBytes} bytes in total`);
    // BSD-254: ungepackt gespeicherte innere ZIPs (Notion-Teile, oft Hunderte MB) nicht erst ganz lesen: als Bereich
    // der äußeren Quelle auspacken (ihre Einträge haben eigene Prüfsummen).
    const nested = (opts.expandNested ?? true) && depth < limits.maxDepth && extname(rel).toLowerCase() === "zip" && isExportArchive(rel);
    if (nested && entry.method === 0 && entry.compressedSize >= 4) {
      let start = -1;
      try {
        start = zipEntryStart(bytes, entry);
      } catch {
        // unten als beschädigt gemeldet
      }
      if (start >= 0 && isZip(bytes.read(start, 4))) {
        done += entry.uncompressedSize;
        if (depth === 0) opts.progress?.(done / totalBytes);
        try {
          count += 1 + extractInto(subSource(bytes, start, entry.compressedSize), files, nestedPrefix(dest), depth + 1, limits, state, skipped, { ...opts, progress: () => {} });
        } catch (e) {
          if (!(e instanceof ZipError) || (e.kind !== "corrupt" && e.kind !== "notAZip")) throw e;
          skipped.push(`${rel} — damaged (unreadable)`);
        }
        continue;
      }
    }
    let data: Uint8Array;
    try {
      data = zipEntryData(bytes, entry);
    } catch (e) {
      // BSD-82: ein beschädigter Eintrag kostet nur diese Datei, nicht den ganzen Import.
      if (e instanceof ZipError && (e.kind === "corrupt" || e.kind === "checksum" || e.kind === "unsupported")) {
        skipped.push(`${rel} — damaged (${e.kind === "checksum" ? "checksum mismatch" : e.kind === "unsupported" ? "unsupported" : "unreadable"})`);
        continue;
      }
      throw e;
    }
    done += entry.uncompressedSize;
    if (depth === 0) opts.progress?.(done / totalBytes);
    count += 1;
    if (nested && isZip(data)) {
      // Wie Swift: die innere .zip zählt mit und wird durch ihren Ordner ersetzt.
      count += extractInto(bytesSource(data), files, nestedPrefix(dest), depth + 1, limits, state, skipped, { ...opts, progress: () => {} });
      continue;
    }
    if (data.length <= ZIP_EAGER_BYTES) files.add(dest, data);
    else {
      const src = bytes, e = entry;
      files.addLazy(dest, {
        size: data.length,
        load: () => {
          try {
            return zipEntryData(src, e);
          } catch {
            return undefined;
          }
        },
        ...(entry.method === 0 ? { source: subSource(src, zipEntryStart(src, entry), entry.compressedSize) } : {}),
      });
    }
  }
  return count;
}

/**
 * Wohin eine innere .zip ausgepackt wird: in einen Ordner mit ihrem Namen – außer bei Notions Teil-Archiven
 * („Export-…-Part-1.zip“, „…-Part-2.zip“). Die teilen EINEN Export nach Größe auf; eine Seite kann in Teil 1 liegen
 * und ihr Unterordner in Teil 2. Sie kommen deshalb in denselben Ordner (wie „alle Teile entpacken und zusammenführen“),
 * sonst verlieren Unterseiten und Datenbankzeilen ihren Platz.
 */
export const isExportPart = (path: string) => /-Part-\d+$/i.test(stripExtension(basename(path)));
/**
 * Gehört diese innere .zip zum Export? Seine Archive liegen ganz oben oder heißen so. Ein ZIP in einem Seitenordner hat
 * jemand angehängt: es bleibt eine Datei, sonst fehlt der Anhang und sein Inhalt erscheint als fremde Seiten.
 * Notion setzt dem Namen manchmal eine Kennung voran („<hex>_Export-….zip“, „<hex>_ExportBlock-….zip“).
 */
export const isExportArchive = (rel: string) => !rel.includes("/") || /^([0-9a-f-]+_)?Export(Block)?-[0-9a-f-]{4,}(-Part-\d+)?\.zip$/i.test(basename(rel));
function nestedPrefix(dest: string): string {
  return isExportPart(dest) ? dirname(dest) : stripExtension(dest);
}

// MARK: Schreiben

export interface ZipWriteEntry {
  path: string;
  data: Uint8Array;
  /** Komprimieren (Text); Medien sind schon komprimiert und werden gespeichert (Standard: nach Endung). */
  compress?: boolean;
}

const STORED_EXT = new Set(["png", "jpg", "jpeg", "gif", "webp", "heic", "mp4", "mov", "m4v", "mp3", "m4a", "aac", "zip", "pdf", "webm"]);

/** DOS-Zeit kennt nur 1980…2099 (Swift ZipWriter begrenzt ebenso). */
function zipDate(when: Date): Date {
  const min = Date.UTC(1980, 0, 1, 12), max = Date.UTC(2099, 11, 31);
  return new Date(Math.min(max, Math.max(min, when.getTime())));
}

/** So viele Bytes prüft bzw. kopiert `storedZipSteps` in einem Stück. */
const ZIP_PIECE = 512 * 1024;

/**
 * ZIP ohne Kompression, in Stücken: Prüfsumme und Kopie großer Dateien halten sonst alles andere auf. Byte für Byte
 * dasselbe wie `writeZip` mit `compress: false` (ein Test vergleicht beide). `data` darf aus Teilen bestehen.
 */
export function* storedZipSteps(entries: readonly { path: string; data: readonly Uint8Array[] }[], when: Date = new Date()): Work<Uint8Array> {
  const date = zipDate(when);
  const time = (date.getFullYear() - 1980) << 25 | (date.getMonth() + 1) << 21 | date.getDate() << 16 | date.getHours() << 11 | date.getMinutes() << 5 | date.getSeconds() >> 1;
  const names = new TextEncoder();
  const pieces = function* (data: readonly Uint8Array[]) {
    for (const d of data) for (let i = 0; i < d.length; i += ZIP_PIECE) yield d.subarray(i, i + ZIP_PIECE);
  };
  const files: { name: Uint8Array; utf8: boolean; crc: number; size: number; at: number; data: readonly Uint8Array[] }[] = [];
  let at = 0, directory = 0, seen = 0;
  for (const e of entries) {
    let crc = 0, size = 0;
    for (const piece of pieces(e.data)) {
      crc = crc32(piece, crc);
      size += piece.length;
      if ((seen += piece.length) >= ZIP_PIECE) { seen = 0; yield; }
    }
    const name = names.encode(e.path);
    files.push({ name, utf8: name.length !== e.path.length, crc, size, at, data: e.data });
    at += 30 + name.length + size;
    directory += 46 + name.length;
  }
  const out = new Uint8Array(at + directory + 22), view = new DataView(out.buffer);
  /** Was Dateikopf und Verzeichniseintrag gemeinsam haben, ab „version needed“. */
  const head = (p: number, f: (typeof files)[number]) => {
    view.setUint16(p, 20, true);
    view.setUint16(p + 2, f.utf8 ? 0x800 : 0, true);
    view.setUint32(p + 6, time, true);
    view.setUint32(p + 10, f.crc, true);
    view.setUint32(p + 14, f.size, true);
    view.setUint32(p + 18, f.size, true);
    view.setUint16(p + 22, f.name.length, true);
  };
  let dir = at;
  for (const f of files) {
    view.setUint32(f.at, 0x04034b50, true);
    head(f.at + 4, f);
    out.set(f.name, f.at + 30);
    let to = f.at + 30 + f.name.length;
    for (const piece of pieces(f.data)) {
      out.set(piece, to);
      to += piece.length;
      if ((seen += piece.length) >= 8 * ZIP_PIECE) { seen = 0; yield; }
    }
    view.setUint32(dir, 0x02014b50, true);
    view.setUint16(dir + 4, 20, true);
    head(dir + 6, f);
    view.setUint32(dir + 42, f.at, true);
    out.set(f.name, dir + 46);
    dir += 46 + f.name.length;
  }
  view.setUint32(dir, 0x06054b50, true);
  view.setUint16(dir + 8, files.length, true);
  view.setUint16(dir + 10, files.length, true);
  view.setUint32(dir + 12, directory, true);
  view.setUint32(dir + 16, at, true);
  return out;
}

/** ZIP schreiben (UTF-8-Namen; Medien gespeichert, Text komprimiert). `date` fest für reproduzierbare Archive. */
export function writeZip(entries: ZipWriteEntry[], when: Date = new Date()): Uint8Array {
  const date = zipDate(when);
  const z: Zippable = {};
  for (const e of entries) {
    const compress = e.compress ?? !STORED_EXT.has(extname(e.path).toLowerCase());
    z[e.path] = [e.data, { level: compress ? 6 : 0, mtime: date }];
  }
  return zipSync(z, { mtime: date });
}
