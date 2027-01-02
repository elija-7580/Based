// Stabile IDs für importierte Inhalte und der Inhalts-Fingerabdruck des Reimport-Schutzes.
// Port von Swift BasedCore Interop/ImportBuilder.swift (`ImportIDs`, `Block.contentFingerprint`, BSD-32) und
// Store/VersionHistory.swift (`encode`, `hash`). Beide Hashes rechnen mit 64-Bit-Arithmetik wie Swift (`&*`, `&+`).
import { stripCalendarDays } from "../model/calendar-day.js";
import { canonicalStringify } from "../json.js";
import type { Block } from "../model/records.js";
import { ENUMS } from "../model/enums.js";

const HEX = "0123456789abcdef";
const DASHED = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const utf8 = new TextEncoder();

/** Byte → zwei Hexziffern. */
const HEX2 = Array.from({ length: 256 }, (_, x) => HEX[x >> 4]! + HEX[x & 15]!);

/**
 * Zwei 64-Bit-Bahnen FNV-1a (die zweite mit Zuschlag je Byte) als [aHi, aLo, bHi, bLo] in Int32. Mal 0x100000001b3
 * (2^40 + 435) geht in 16-Bit-Hälften und ohne Zwischenobjekte: ein Import rechnet das für jeden Block mehrmals.
 */
type Lanes = Int32Array;
const lanes = (aHi: number, aLo: number, bHi: number, bLo: number): Lanes => Int32Array.of(aHi, aLo, bHi, bLo);

function feed(s: Lanes, bytes: Uint8Array, length = bytes.length): void {
  let ah = s[0]!, al = s[1]!, bh = s[2]!, bl = s[3]!;
  for (let i = 0; i < length; i++) {
    const byte = bytes[i]!;
    al ^= byte;
    let low = (al & 0xffff) * 435, high = (al >>> 16) * 435 + (low >>> 16);
    ah = (Math.imul(ah, 435) + (high >>> 16) + (al << 8)) | 0;
    al = (high << 16) | (low & 0xffff);
    bl ^= byte;
    low = (bl & 0xffff) * 435;
    high = (bl >>> 16) * 435 + (low >>> 16);
    bh = (Math.imul(bh, 435) + (high >>> 16) + (bl << 8)) | 0;
    bl = (((high << 16) | (low & 0xffff)) + 0x7f4a7c15) | 0;
    bh = (bh + 0x9e3779b9 + (bl >>> 0 < 0x7f4a7c15 ? 1 : 0)) | 0;
  }
  s[0] = ah; s[1] = al; s[2] = bh; s[3] = bl;
}

const scratch = new Uint8Array(4096);

/** Wie `feed` mit den UTF-8-Bytes von `text`; kurze Texte ohne eigenen Puffer. */
function feedText(s: Lanes, text: string): void {
  if (text.length * 3 > scratch.length) return feed(s, utf8.encode(text));
  let n = 0;
  for (; n < text.length; n++) {
    const c = text.charCodeAt(n);
    if (c > 0x7f) break;
    scratch[n] = c;
  }
  if (n < text.length) n += utf8.encodeInto(text.slice(n), scratch.subarray(n)).written;
  feed(s, scratch, n);
}

const big = (hi: number, lo: number) => (BigInt(hi >>> 0) << 32n) | BigInt(lo >>> 0);

/** Notion-ID (32 Hexziffern, mit oder ohne Striche) → kleingeschriebene UUID mit Strichen. */
export function notionUUID(raw: string): string | undefined {
  const h = raw.toLowerCase().replaceAll("-", "");
  if (h.length !== 32 || ![...h].every((c) => HEX.includes(c))) return undefined;
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

/** Swift `removingPercentEncoding` (nil bei ungültiger Kodierung). */
export function removingPercentEncoding(s: string): string | undefined {
  try {
    return decodeURIComponent(s);
  } catch {
    return undefined;
  }
}

/** Die letzte Notion-ID in einem Datei-, URL- oder Pfadnamen („Project Plan 1a2b….html“, „…/Title-1a2b…?v=…“). */
export function notionIDInName(name: string): string | undefined {
  let s = name;
  const q = s.search(/[?#]/);
  if (q >= 0) s = s.slice(0, q);
  s = removingPercentEncoding(s) ?? s;
  // Swift sucht rückwärts: der am weitesten rechts beginnende Treffer.
  for (let i = s.length - 36; i >= 0; i--) {
    const m = DASHED.exec(s.slice(i, i + 36));
    if (m) return notionUUID(m[0]);
  }
  return compactID(s);
}

/**
 * Wie `notionIDInName`, dazu Titel mit „#“, „?“ oder einer eigenen UUID („C# Guide <ID>.html“): im Dateinamen gehören sie
 * zum Titel, die Kennung steht nach einem Leerzeichen am Ende. Nur für den Import des ganzen Workspace: der einfache
 * HTML- und CSV-Import hat solche Seiten schon unter anderen Kennungen angelegt, die bleiben müssen (BSD-569).
 */
export function notionIDInFileName(name: string): string | undefined {
  const s = /[?#]/.test(name) ? name : removingPercentEncoding(name) ?? name;
  const file = s.includes("://") ? undefined : /\s([0-9a-f]{32})(?:_[^/]*)?(?:\.[a-z0-9]+)?$/i.exec(s);
  return (file ? notionUUID(file[1]!) : undefined) ?? notionIDInName(name);
}

/** Die letzte ID ohne Striche: genau 32 Hexziffern am Stück. */
function compactID(s: string): string | undefined {
  const chars = [...s.toLowerCase()];
  let found: string | undefined;
  let i = 0;
  while (i < chars.length) {
    if (HEX.includes(chars[i]!)) {
      let j = i;
      while (j < chars.length && HEX.includes(chars[j]!)) j++;
      if (j - i === 32) found = notionUUID(chars.slice(i, j).join(""));
      i = j;
    } else i++;
  }
  return found;
}

/** Deterministische UUID aus Texten (FNV-1a, 128 Bit) für Records ohne ID in der Quelle. */
export function derivedID(...parts: string[]): string {
  const s = lanes(0xcbf29ce4, 0x84222325, 0x84222325, 0xcbf29ce4);
  for (let n = 0; n < parts.length; n++) feedText(s, n < parts.length - 1 ? parts[n]! + "\u001f" : parts[n]!);
  // Je Bahn die acht Bytes ab dem niedrigsten; Version 5 und Variante wie bei einer UUID.
  const [ah, al, bh, bl] = s as unknown as [number, number, number, number];
  const at = (x: number, k: number) => HEX2[(x >>> (k * 8)) & 0xff]!;
  return at(al, 0) + at(al, 1) + at(al, 2) + at(al, 3) + "-" + at(ah, 0) + at(ah, 1) +
    "-" + HEX2[((ah >>> 16) & 0x0f) | 0x50]! + at(ah, 3) + "-" + HEX2[(bl & 0x3f) | 0x80]! + at(bl, 1) +
    "-" + at(bl, 2) + at(bl, 3) + at(bh, 0) + at(bh, 1) + at(bh, 2) + at(bh, 3);
}

/** `derivedID` schreibt Version 5; Notion vergibt solche IDs nicht. */
export const isDerivedID = (id: string): boolean => id[14] === "5";

export const ImportIDs = { notion: notionUUID, notionID: notionIDInName, derived: derivedID };

// MARK: Fingerabdruck (BSD-32)

/** Schlüssel in den Zusatzfeldern eines Blocks mit dem Fingerabdruck des letzten Imports. */
export const IMPORT_FINGERPRINT_KEY = "importFingerprint";
/** An einer Zeile mit abgeleiteter Kennung: Notion-ID ihrer Seite, die erst ein späterer Export mitbrachte (#622). */
export const IMPORT_SOURCE_KEY = "importSource";

const KNOWN_BLOCK_KEYS = new Set(["id", "type", "parent", "sk", "text", "props", "values", "createdAt", "updatedAt", "createdBy", "updatedBy", "trashedAt", "stamp"]);
const BLOCK_TYPES = new Set<string>(ENUMS.BlockType);

/** Swift `VersionHistory.hash`: zwei 64-Bit-FNV-1a-Bahnen mit abschließender Durchmischung, hex. */
export function versionHash(bytes: Uint8Array): string {
  // Die Länge ist Teil des Startwerts der zweiten Bahn.
  const s = lanes(0xcbf29ce4, 0x84222325, 0x84222325 ^ Math.floor(bytes.length / 4294967296), 0xcbf29ce4 ^ bytes.length);
  feed(s, bytes);
  const M = 0xffffffffffffffffn;
  const mix = (x: bigint) => {
    let z = x;
    z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & M;
    z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & M;
    return z ^ (z >> 31n);
  };
  const ab = big(s[0]!, s[1]!), bb = big(s[2]!, s[3]!);
  return mix(ab).toString(16).padStart(16, "0") + mix(bb ^ ab).toString(16).padStart(16, "0");
}

const isEmptyText = (t: Block["text"]) => t === undefined || (typeof t === "string" ? t.length === 0 : t.every((r) => !r.t));

/**
 * Hash dessen, was jemand ändern kann: Typ, Text, Eigenschaften, Zeilenwerte. Position, Zeiten, Autoren, Papierkorb,
 * Stempel und Zusatzfelder bleiben außen vor (Swift `Block.contentFingerprint`; JSON wie Swifts `JSONEncoder`
 * mit sortierten Schlüsseln, `/` maskiert).
 */
export function contentFingerprint(b: Block): string {
  const c: Record<string, unknown> = { id: b.id };
  if (BLOCK_TYPES.has(b.type)) c.type = b.type;
  c.parent = "w";
  c.sk = "";
  // BSD-578: der Kalendertag eines Datums (`day`) ist ein Zusatzfeld – der Fingerabdruck bleibt, wie er vor ihm war
  if (!isEmptyText(b.text)) c.text = stripCalendarDays(b.text);
  if (b.props && Object.keys(b.props).some((k) => (b.props as Record<string, unknown>)[k] !== undefined)) c.props = b.props;
  if (b.values && Object.keys(b.values).length > 0) c.values = stripCalendarDays(b.values);
  c.createdAt = -978_307_200;
  c.updatedAt = -978_307_200;
  c.stamp = { counter: 0, millis: 0, node: "" };
  return versionHash(utf8.encode(canonicalStringify(c).replaceAll("/", "\\/")));
}

/** Steht vor dem Fingerabdruck eines Blocks, den der Import nicht zuordnen konnte und deshalb stehen ließ (#622). */
const UNDECIDED = "kept:";
const storedFingerprint = (b: Block): string | undefined => { const v = (b as Record<string, unknown>)[IMPORT_FINGERPRINT_KEY]; return typeof v === "string" ? v : undefined; };

/** Der Fingerabdruck, den der letzte Import gespeichert hat. */
export function importFingerprint(b: Block): string | undefined {
  const v = storedFingerprint(b);
  return v?.startsWith(UNDECIDED) ? v.slice(UNDECIDED.length) : v;
}

/** Ob die Quelle den Block noch kennt, war nicht zu klären: dass er im nächsten Import fehlt, heißt nicht, dass er weg ist. */
export const isUndecided = (b: Block): boolean => storedFingerprint(b)?.startsWith(UNDECIDED) === true;

/** Fingerabdruck mit diesem Vermerk. Schreibt ein Import den Block wieder selbst, entfällt er. */
export const undecidedFingerprint = (b: Block): string | undefined => { const f = importFingerprint(b); return f === undefined ? undefined : UNDECIDED + f; };

/** Früher importiert und seitdem in Based geändert (false ohne Fingerabdruck). */
export function changedSinceImport(b: Block): boolean {
  const f = importFingerprint(b);
  return f !== undefined && f !== contentFingerprint(b);
}

/** Unbekannte Zusatzfelder eines Blocks (Swift `extra`). */
export function blockExtraKeys(b: Block): string[] {
  return Object.keys(b).filter((k) => !KNOWN_BLOCK_KEYS.has(k));
}
