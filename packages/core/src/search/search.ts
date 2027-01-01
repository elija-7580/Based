// Quick-Find- und Volltextsuche (Titel, Inhalt, Zeilenwerte), portiert aus BasedCore Search/SearchCorpus.swift und
// Search/SearchEngine.swift (BSD-137, BSD-157). Texte liegen gefaltet im Index (Groß/klein und Akzente egal).
//
// `SearchIndex` ist reines TypeScript ohne DOM und ohne Store: er hält eine eigene Kopie der Blöcke und Datenbanken
// und wird mit Records gefüttert (`load`, `apply`). Damit läuft er im Hauptthread (`attachSearchIndex(store)`) oder
// in einem Worker (`searchDeltaFrom`/`observeSearchDeltas` im Hauptthread, `handleSearchMessage` im Worker).
// Änderungen werden inkrementell eingearbeitet: neu berechnet werden nur die geänderten Blöcke, bei Struktur-
// änderungen (Eltern, Reihenfolge, Papierkorb, Typ) ihr Teilbaum und Blöcke, die sie erwähnen.
//
// Anders als Swift ist das Ergebnis stabil: Inhalts-Snippet aus dem ersten passenden Block in Dokumentreihenfolge,
// Zeilen-Snippet über die Werte nach Property-ID, Gleichstand nach pageID. Verifiziert über fixtures/search.
import type { Block, Database, PropertyValue, RichText, WireRecord } from "../model/records.js";
import { isTaskTracker } from "../store/database-ops.js";
import { placeDisplay, richPlain } from "../query/engine.js";
import { fromJSDate } from "../query/value.js";
import { graphemes } from "../graphemes.js";
import type { RecordKeyString, StoreChange, WorkspaceStore } from "../store/store.js";
import { hasBit, setBit, WordIndex, wordRuns } from "./words.js";

export interface SearchHit {
  /** Kein genauer Treffer: über einen Tippfehler, eine andere Wortform oder mit einem fehlenden Begriff gefunden. */
  approx?: true;
  pageID: string;
  score: number;
  /** Passender Inhaltstext (fehlt, wenn nur der Titel passt). */
  snippet?: string;
  blockID?: string;
}

export interface SearchFilters {
  pageKind?: "page" | "task";
  titleOnly?: boolean;
  inPage?: string;
  createdBy?: string;
  /** Swift-Datum (Sekunden seit 2001). */
  editedAfter?: number;
  editedBefore?: number;
}

export type SearchSort = "bestMatch" | "lastEditedNewest" | "lastEditedOldest" | "createdNewest" | "createdOldest";

export interface SearchOptions {
  filters?: SearchFilters;
  sort?: SearchSort;
  limit?: number;
  /** Swift-Datum für die Aktualitäts-Punkte (Standard: jetzt). */
  now?: number;
  /** Wird regelmäßig gefragt; `true` bricht ab (Ergebnis `undefined`), z. B. bei einer neueren Eingabe. */
  isCancelled?: () => boolean;
  /**
   * BSD-425: Quick Find „findet mehr“ – zusätzlich zu den Treffern wie Swift (Fixtures unverändert): Begriffe über
   * Titel und mehrere Blöcke einer Seite verteilt, Auswahl-/Status-Optionen, Zahlen und Dateinamen in Zeilen,
   * Dateinamen und Links in Blöcken, ein Tippfehler bzw. Plural-s in Titelwörtern. Diese Treffer stehen hinter
   * den genauen (niedrigere Punkte).
   */
  extended?: boolean;
  /** Titel auch über die Anfangsbuchstaben ihrer Wörter finden (⌘K, „bkf“). */
  initials?: boolean;
  /** Gewohnheit (⌘K): zusätzliche Punkte je Seite oder Zeile, falls sie Treffer ist. Ein genauer Titel bleibt davor. */
  boost?: ReadonlyMap<string, number>;
  /** Dieser Eintrag steht ganz oben, falls er Treffer ist (und fällt nicht hinter `limit`). */
  first?: string;
}

/** BSD-425: Punkte der zusätzlichen Treffer (unter Inhalt 20 und Zeile 15 aus der Swift-Suche). */
export const EXTENDED_SCORES = { initials: 56, initialsStart: 46,  spread: 12, extraContent: 18, extraRow: 14, fuzzyTitle: 8, joinedTitle: 7, fuzzy: 6 } as const;

/** Was die Suche aus dem Arbeitsbereich braucht (ein `WorkspaceStore` passt). */
export interface SearchSource {
  readonly blocks: ReadonlyMap<string, Block>;
  readonly databases: ReadonlyMap<string, Database>;
}

/** Änderungen für den Index (strukturiert klonbar, also auch per `postMessage`). `deletions`: `block:<id>`, `database:<id>`. */
export interface SearchDelta {
  upserts: WireRecord[];
  deletions: RecordKeyString[];
}



// eslint-disable-next-line no-control-regex -- reines ASCII hat keine Akzente
const ASCII = /^[\x00-\x7f]*$/;

/** Groß/klein und Akzente falten (Swift `folding([.caseInsensitive, .diacriticInsensitive])`). */
export function fold(s: string): string {
  if (ASCII.test(s)) return s.toLowerCase();
  return s.normalize("NFD").replace(/\p{M}/gu, "").normalize("NFC").toLowerCase().replaceAll("ß", "ss");
}

const isPageLike = (b: Block) => b.type === "page" || b.type === "databasePage";

const WORD_CHAR = /[\p{L}\p{N}]/u;
const ALL_WORD_CHARS = /^[\p{L}\p{N}]+$/u;

/** Beginnt in `title` ein Wort (Buchstaben/Ziffern) mit `t`? Wie `split(/[^\p{L}\p{N}]+/u).some(startsWith)`, ohne zu teilen (BSD-280). */
function wordStartsWith(title: string, t: string): boolean {
  if (!ALL_WORD_CHARS.test(t)) return title.split(/[^\p{L}\p{N}]+/u).some((w) => w.length > 0 && w.startsWith(t));
  for (let i = title.indexOf(t); i >= 0; i = title.indexOf(t, i + 1)) {
    if (i === 0) return true;
    let j = i - 1;
    const c = title.charCodeAt(j);
    if (c >= 0xdc00 && c <= 0xdfff && j > 0) j -= 1; // Ersatzpaar: Zeichen davor ganz ansehen
    if (!WORD_CHAR.test(String.fromCodePoint(title.codePointAt(j)!))) return true;
  }
  return false;
}

function titleScore(title: string, q: string, terms: string[]): number | undefined {
  if (title === q) return 100;
  if (title.startsWith(q)) return 80;
  // Alle weiteren Stufen verlangen jeden Begriff im Titel – billig vorab prüfen (BSD-280).
  if (!terms.every((t) => title.includes(t))) return undefined;
  if (terms.every((t) => wordStartsWith(title, t))) return 60;
  if (title.includes(q)) return 45;
  return 35;
}

/** Die Anfangsbuchstaben der Wörter eines gefalteten Titels („based komplett fertigstellen“ → „bkf“). */
export function titleInitials(title: string): string {
  let out = "", inside = false;
  for (const c of title) {
    const word = c < "\x80" ? (c >= "a" && c <= "z") || (c >= "0" && c <= "9") : WORD_CHAR.test(c);
    if (word && !inside) out += c;
    inside = word;
  }
  return out;
}

/** Ausschnitt um den ersten Treffer (Swift `SearchEngine.snippet`). */
export function snippet(text: string, folded: string, term: string): string {
  const i = folded.indexOf(term);
  const chars = graphemes(text);
  if (i < 0) return chars.slice(0, 120).join("");
  const offset = graphemes(folded.slice(0, i)).length;
  const start = Math.max(0, offset - 40);
  const end = Math.min(chars.length, offset + graphemes(term).length + 80);
  if (start >= end) return chars.slice(0, 120).join("");
  return (start > 0 ? "…" : "") + chars.slice(start, end).join("") + (end < chars.length ? "…" : "");
}

// MARK: Hierarchie-Helfer über eine Quelle (Swift `SearchCorpus.Snapshot`)

function parentBlock(src: SearchSource, b: Block): Block | undefined {
  const p = b.parent;
  if (p === "w") return undefined;
  if (p.startsWith("b:")) return src.blocks.get(p.slice(2));
  const owner = src.databases.get(p.slice(2))?.blockID;
  return owner === undefined ? undefined : src.blocks.get(owner);
}

function isTrashedIn(src: SearchSource, id: string): boolean {
  let cur = src.blocks.get(id);
  for (let n = 0; cur && n < 1000; n++) {
    if (cur.trashedAt !== undefined) return true;
    const p = cur.parent;
    if (p === "w") return false;
    if (p.startsWith("b:")) cur = src.blocks.get(p.slice(2));
    else {
      const owner = src.databases.get(p.slice(2))?.blockID;
      if (owner === undefined) return true;
      cur = src.blocks.get(owner);
    }
    if (!cur) return true;
  }
  return false;
}

function containingPage(src: SearchSource, id: string): string | undefined {
  let cur = src.blocks.get(id);
  for (let n = 0; cur && n < 1000; n++) {
    if (isPageLike(cur)) return cur.id;
    cur = parentBlock(src, cur);
  }
  return undefined;
}

function isDescendant(src: SearchSource, id: string, ancestor: string): boolean {
  let p = src.blocks.get(id)?.parent;
  for (let n = 0; p && n < 10_000; n++) {
    if (p === "w") return false;
    if (p.startsWith("b:")) {
      const pid = p.slice(2);
      if (pid === ancestor) return true;
      p = src.blocks.get(pid)?.parent;
    } else {
      const owner = src.databases.get(p.slice(2))?.blockID;
      if (!owner) return false;
      if (owner === ancestor) return true;
      p = src.blocks.get(owner)?.parent;
    }
  }
  return false;
}

const ownsDatabase = (src: SearchSource, b: Block) =>
  b.props?.databaseID !== undefined && src.databases.get(b.props.databaseID)?.blockID === b.id;

/** Titel wie Swift `title(of:)` (Datenbank-Container: Titel der Datenbank). */
export function searchTitle(src: SearchSource, id: string): string {
  const b = src.blocks.get(id);
  if (!b) return "Untitled";
  if ((b.type === "databasePage" || b.type === "databaseInline") && b.props?.databaseID) {
    const db = src.databases.get(b.props.databaseID);
    if (db) {
      const t = richPlain(db.title);
      return t ? t : "Untitled";
    }
  }
  const t = richPlain(b.text).replace(/^[ \t]+|[ \t]+$/g, "");
  return t ? t : "Untitled";
}

function mentionTarget(mention: unknown): string | undefined {
  if (!mention || typeof mention !== "object") return undefined;
  const page = (mention as { page?: { _0?: unknown } }).page;
  return page && typeof page._0 === "string" ? page._0 : undefined;
}

function mentionTargets(t: RichText | undefined): string[] {
  if (t === undefined || typeof t === "string") return [];
  const out: string[] = [];
  for (const r of t) {
    const m = mentionTarget(r.mention);
    if (m !== undefined) out.push(m);
  }
  return out;
}

function resolvingMentions(src: SearchSource, t: RichText | undefined): string {
  if (t === undefined || typeof t === "string") return t ?? "";
  return t.map((r) => {
    const m = mentionTarget(r.mention);
    return m !== undefined && src.blocks.has(m) ? searchTitle(src, m) : r.t ?? "";
  }).join("");
}

/** Text eines Nicht-Seiten-Blocks: Text (Erwähnungen mit aktuellem Titel), Tabellenzellen, Bildunterschrift, Transkript. */
export function contentText(src: SearchSource, b: Block): string {
  let text = resolvingMentions(src, b.text);
  if (b.props?.cells) text += " " + b.props.cells.map(richPlain).join(" ");
  if (b.props?.caption !== undefined) text += " " + richPlain(b.props.caption);
  if (b.props?.segments) text += " " + b.props.segments.filter((s) => s.p !== true).map((s) => s.t).join(" ");
  return text;
}

/** Text-artige Werte einer Zeile (Property-IDs sortiert, damit das Snippet stabil ist). */
export function rowText(b: Block): string {
  const values = b.values ?? {};
  return Object.keys(values).sort().flatMap((k) => {
    const v = values[k] as PropertyValue;
    const [kind] = Object.keys(v);
    const x = (v as Record<string, { _0: unknown }>)[kind!]?._0;
    switch (kind) {
      case "text": return [richPlain(x as Block["text"])];
      case "url": case "email": case "phone": return [x as string];
      case "place": return [placeDisplay(x as string)];
      default: return [];
    }
  }).join(" ");
}

/** BSD-425: weitere Zeilenwerte für Quick Find – Optionsnamen (Auswahl, Status, Mehrfachauswahl), Zahlen, Dateinamen. */
export function rowExtraText(b: Block, db: Database | undefined, src?: SearchSource): string {
  const values = b.values ?? {};
  const optionName = (prop: string, id: string) => db?.properties.find((p) => p.id === prop)?.options?.find((o) => o.id === id)?.name ?? "";
  return Object.keys(values).sort().flatMap((k) => {
    const v = values[k] as PropertyValue;
    const [kind] = Object.keys(v);
    const x = (v as Record<string, { _0: unknown }>)[kind!]?._0;
    switch (kind) {
      case "select": case "status": return typeof x === "string" ? [optionName(k, x)] : [];
      case "multiSelect": return Array.isArray(x) ? x.map((id) => optionName(k, String(id))) : [];
      case "number": return typeof x === "number" && Number.isFinite(x) ? [String(x)] : [];
      case "files": return Array.isArray(x) ? x.map((f) => (f && typeof f === "object" && typeof (f as { name?: unknown }).name === "string" ? (f as { name: string }).name : "")) : [];
      // Eine Zeile findet man auch über das, worauf sie zeigt: Titel der verknüpften Zeilen und Seiten, Personen.
      case "relation": return src && Array.isArray(x) ? x.map((id) => (typeof id === "string" && src.blocks.has(id) ? searchTitle(src, id) : "")) : [];
      case "person": return Array.isArray(x) ? x.filter((p): p is string => typeof p === "string") : [];
      default: return [];
    }
  }).concat(src && db ? [richPlain(db.title)] : []).filter(Boolean).join(" ");
}

/** BSD-425: Dateiname und Link eines Blocks (Datei, Bild, Lesezeichen, Embed) – Swift sucht hier nicht. */
export function blockExtraText(b: Block): string {
  const parts: string[] = [];
  if (b.props?.asset?.name) parts.push(b.props.asset.name);
  if (b.props?.url) parts.push(b.props.url);
  const title = (b.props as { title?: unknown } | undefined)?.title;
  if (typeof title === "string") parts.push(title);
  return parts.join(" ");
}

/** Seiten und Zeilen, auf die die Relationen einer Zeile zeigen. */
export function relationTargets(b: Block): string[] {
  const out: string[] = [];
  for (const v of Object.values(b.values ?? {})) {
    const x = (v as { relation?: { _0?: unknown } }).relation?._0;
    if (Array.isArray(x)) for (const id of x) if (typeof id === "string") out.push(id);
  }
  return out;
}

/**
 * Abstand zweier Wörter in Tippfehlern (fehlend, zusätzlich, falsch, zwei vertauscht), höchstens `max`; sonst
 * `max + 1`. Für die Suche mit Tippfehlern im ganzen Text.
 */
const ROWS = [new Int16Array(64), new Int16Array(64), new Int16Array(64)];
export function typoDistance(a: string, b: string, max: number): number {
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > max || lb >= 63) return max + 1;
  // Drei wiederverwendete Zeilen statt neuer Arrays je Vergleich (das Wörterbuch hat schnell 100 000 Wörter).
  let prev2 = ROWS[0]!, prev = ROWS[1]!, cur = ROWS[2]!;
  for (let j = 0; j <= lb; j++) prev[j] = j;
  for (let i = 1; i <= la; i++) {
    cur[0] = i;
    let best = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= lb; j++) {
      const cb = b.charCodeAt(j - 1);
      let d = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (ca === cb ? 0 : 1));
      if (i > 1 && j > 1 && ca === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === cb) d = Math.min(d, prev2[j - 2]! + 1);
      cur[j] = d;
      if (d < best) best = d;
    }
    if (best > max) return max + 1;
    const t = prev2;
    prev2 = prev;
    prev = cur;
    cur = t;
  }
  return Math.min(prev[lb]!, max + 1);
}

/** Wie viele Tippfehler ein Begriff haben darf: kurze genau, ab 4 Zeichen einer, ab 8 zwei. Ziffern immer genau. */
export const typoBudget = (term: string): number => (/\p{N}/u.test(term) || term.length < 3 ? 0 : term.length < 8 ? 1 : 2);

/** BSD-425: Wort ≈ Begriff – höchstens eine Änderung (fehlend, zusätzlich, falsch, vertauscht); kurze Begriffe genau. */
export function nearWord(word: string, term: string): boolean {
  if (word === term) return true;
  const lw = word.length, lt = term.length;
  if (lt < 4 || Math.abs(lw - lt) > 1) return false;
  let i = 0;
  while (i < lw && i < lt && word[i] === term[i]) i++;
  if (lw === lt) {
    if (word.slice(i + 1) === term.slice(i + 1)) return true; // ersetzt
    return i + 1 < lw && word[i] === term[i + 1] && word[i + 1] === term[i] && word.slice(i + 2) === term.slice(i + 2); // vertauscht
  }
  return lw > lt ? word.slice(i + 1) === term.slice(i) : word.slice(i) === term.slice(i + 1);
}

/** Was für alle Kinder eines Elternteils gleich ist (siehe `SearchIndex.placeUnder`). */
interface Place { live: boolean; page: string | undefined; pageLive: boolean }
type Places = Map<string, Place>;

// MARK: Index

/** Inhaltseintrag eines Blocks, wie ihn Tests und Fixtures sehen. */
export interface ContentEntry {
  blockID: string;
  page: string;
  folded: string;
}

/**
 * Die ersten `k` Einträge nach `cmp`, in dieser Reihenfolge – dasselbe wie `[...items].sort(cmp).slice(0, k)`, wenn
 * `cmp` streng ordnet, aber ohne alles zu sortieren: meist ein Vergleich je Eintrag (mit dem bisher k-ten).
 */
export function firstK<T>(items: readonly T[], k: number, cmp: (a: T, b: T) => number): T[] {
  const top: T[] = [];
  if (k <= 0) return top;
  for (const x of items) {
    if (top.length === k && cmp(x, top[k - 1]!) >= 0) continue;
    let lo = 0, hi = top.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (cmp(top[mid]!, x) <= 0) lo = mid + 1;
      else hi = mid;
    }
    top.splice(lo, 0, x);
    if (top.length > k) top.pop();
  }
  return top;
}

function comparePaths(a: string[], b: string[]): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i]! < b[i]! ? -1 : 1;
  return a.length - b.length;
}

const isRowBlock = (b: Block) => b.parent.startsWith("d:");

/** Arten der Einträge: Titel, Blockinhalt, Zeilenwerte, dazu (BSD-425) Dateinamen/Links in Blöcken und Optionen/Zahlen in Zeilen. */
const TITLE = 0, CONTENT = 1, ROW = 2, EXTRA = 3, EXTRA_ROW = 4, KINDS = 5;

/** Wodurch eine Seite Treffer ist (für Blocksprung und Ausschnitt, die erst für die gezeigten Treffer entstehen). */
const NONE = 0, BY_TITLE = 1, BY_CONTENT = 2, BY_ROW = 3, BY_EXTRA = 4, BY_EXTRA_ROW = 5, BY_SPREAD = 6, BY_WORDS = 7, BY_FUZZY = 8, BY_INITIALS = 9;

/** Wo ein Begriff vorkommt; gilt bis zur nächsten Änderung. */
interface TermHits {
  /** Einträge, deren Text ihn enthält (tote möglich – immer mit einer Art verknüpfen). */
  entries: Uint32Array;
  /** Seiten und Zeilen mit so einem Eintrag, alle Arten bzw. nur Titel. */
  owners?: Uint32Array;
  titleOwners?: Uint32Array;
}

/** Ein Begriff mit den Wörtern, die gemeint sein könnten. */
interface Needle { term: string; alts: { word: string; distance: number }[] }

/** Treffer eines Laufs: Punkte und Herkunft je Seite, in fester Reihenfolge der Entdeckung. */
interface Found {
  list: number[];
  score: Float64Array;
  by: Uint8Array;
  /** `BY_EXTRA`: der Eintrag; `BY_FUZZY`: welcher Durchgang (`passes`). */
  via: Int32Array;
  passes: Needle[][];
  /** Begriffe der Stufe „verteilt“, der seltenste zuerst. */
  spread: string[];
}

/** So viele Begriffe bleiben zwischen zwei Änderungen gemerkt (je ein Bit pro Eintrag, 150 000 Records ≈ 30 KB). */
const TERM_CACHE = 64;

const NO_BITS = new Uint32Array(0);

/** Ruft `each` für jede gesetzte Nummer auf, aufsteigend. */
function eachBit(bits: Uint32Array, each: (i: number) => void): void {
  for (let w = 0; w < bits.length; w++) {
    for (let x = bits[w]!; x !== 0; x &= x - 1) each((w << 5) + 31 - Math.clz32(x & -x));
  }
}

function countBits(bits: Uint32Array): number {
  let n = 0;
  for (let w = 0; w < bits.length; w++) for (let x = bits[w]!; x !== 0; x &= x - 1) n += 1;
  return n;
}

/**
 * Suchindex. Pure Datenstruktur: ohne DOM, ohne Store – im Worker benutzbar.
 *
 * Jeder gefaltete Text (Titel, Blockinhalt, Zeilenwerte …) ist ein nummerierter Eintrag, sein Ziel (Seite oder Zeile)
 * ebenso. Eine Suche fragt das Wörterbuch (words.ts) je Begriff nach den Einträgen, rechnet mit Bitmengen weiter und
 * sieht Texte, Pfade und Titel erst für die Treffer an, die sie zurückgibt.
 */
export class SearchIndex implements SearchSource {
  readonly blocks = new Map<string, Block>();
  readonly databases = new Map<string, Database>();
  private readonly children = new Map<string, Set<string>>();
  /** Erwähnungsziel → Blöcke, deren Text es erwähnt. */
  private readonly mentionedBy = new Map<string, Set<string>>();
  private readonly mentionsOf = new Map<string, string[]>();

  // Einträge. Nummern steigen in der Reihenfolge des Einarbeitens; ein geänderter Text bekommt eine neue.
  private words = new WordIndex();
  private texts: string[] = [];
  private entryBlock: string[] = [];
  private entryOwner = new Int32Array(1024);
  /** Lebende Einträge je Art. */
  private live: Uint32Array[] = Array.from({ length: KINDS }, () => new Uint32Array(32));
  private liveCount = 0;
  private readonly contentOf = new Map<string, number>();
  private readonly extraOf = new Map<string, number>();

  // Ziele: Seiten, Datenbanken und Zeilen, auf die Einträge zeigen.
  private readonly owners = new Map<string, number>();
  private ownerIDs: string[] = [];
  private ownerBlocks: (Block | undefined)[] = [];
  /** Aus dem Block, je Suche für jeden Treffer gebraucht: zuletzt geändert; darf er überhaupt Treffer sein (keine Vorlage)? */
  private ownerUpdated = new Float64Array(1024);
  private ownerOpen = new Uint8Array(1024);
  private ownerRefs = new Int32Array(1024);
  /** Eintrag für Titel, Zeilenwerte und Zusatzwerte je Ziel, -1 keiner (Reihenfolge wie `ownerSlot`). */
  private ownerEntries = new Int32Array(3 * 1024).fill(-1);
  private freeOwners: number[] = [];

  // Abgeleitetes, das eine Änderung verwirft.
  private readonly termHits = new Map<string, TermHits>();
  private titles: (string | undefined)[] = [];
  /** Buchstabenpaare des Titels ohne Leerzeichen (64 Bit, 0 = noch nicht berechnet) für zusammengeschriebene Titel. */
  private titlePairs = new Int32Array(0);
  /** Anfangsbuchstaben je Titeleintrag. Ein geänderter Text hat eine neue Nummer; nur `load` und `compact` verwerfen sie. */
  private initials: string[] = [];
  // Wiederverwendet statt je Suche neu angelegt (Suchen laufen nie ineinander).
  private byScratch = new Uint8Array(0);
  private scoreScratch = new Float64Array(0);
  private viaScratch = new Int32Array(0);
  /** Zählt jede Änderung (wie Swift `revision`). */
  revision = 0;

  /** Index über alle Records (z. B. `store.allRecords()` oder ein Archiv). */
  static fromRecords(records: Iterable<WireRecord>): SearchIndex {
    const blocks = new Map<string, Block>(), databases = new Map<string, Database>();
    for (const r of records) {
      if (r.kind === "block") blocks.set(r.data.id, r.data);
      else if (r.kind === "database") databases.set(r.data.id, r.data);
    }
    return SearchIndex.fromSource({ blocks, databases });
  }

  /** Index über einen Store-Stand (Kopie; spätere Änderungen über `apply` oder `attachSearchIndex`). */
  static fromSource(src: SearchSource): SearchIndex {
    const index = new SearchIndex();
    index.load(src);
    return index;
  }

  /** Ersetzt den Inhalt durch einen vollständigen Stand. */
  load(src: SearchSource) {
    for (const step = this.loadSteps(src); !step.next().done;) { /* weiter */ }
  }

  /**
   * Wie `load`, in Portionen von `batch` Blöcken. Bis zum Ende ist der Index unvollständig; was sich an der Quelle
   * inzwischen ändert, arbeitet der Aufrufer danach mit `apply` ein (`prepareSearchIndex`).
   */
  *loadSteps(src: SearchSource, batch = Infinity): Generator<void, void> {
    for (const m of [this.blocks, this.databases, this.children, this.mentionedBy, this.mentionsOf, this.contentOf, this.extraOf, this.owners]) m.clear();
    this.words = new WordIndex();
    this.texts = [];
    this.initials = [];
    this.entryBlock = [];
    for (const bits of this.live) bits.fill(0);
    this.liveCount = 0;
    this.ownerIDs = [];
    this.ownerBlocks = [];
    this.ownerRefs.fill(0);
    this.ownerEntries.fill(-1);
    this.freeOwners = [];
    this.forgetDerived(true);
    this.spelling.clear();
    for (const d of src.databases.values()) this.databases.set(d.id, d);
    const portion = Number.isFinite(batch);
    let n = 0;
    // In Portionen zuerst die IDs festhalten: die Quelle darf sich zwischen zwei Schritten ändern.
    if (portion) {
      for (const id of [...src.blocks.keys()]) {
        const b = src.blocks.get(id);
        if (b) this.putBlock(b);
        if (++n % (batch * 4) === 0) yield;
      }
    } else for (const b of src.blocks.values()) this.putBlock(b);
    const places: Places = new Map();
    for (const id of this.blocks.keys()) {
      this.recompute(id, places);
      if (++n % batch === 0) yield;
    }
    this.revision += 1;
  }

  get entryCount() {
    return countBits(this.live[TITLE]!) + this.contentOf.size + countBits(this.live[ROW]!);
  }

  /** Inhaltseinträge (für Tests und Fixtures). */
  get contents(): readonly ContentEntry[] {
    return [...this.contentOf].map(([blockID, e]) => ({ blockID, page: this.ownerIDs[this.entryOwner[e]!]!, folded: this.texts[e]! }));
  }

  /** Arbeitet Änderungen ein (Records anderer Arten werden übergangen). */
  apply(delta: SearchDelta) {
    const dirty = new Set<string>();
    // Eigene Menge für schon abgelaufene Teilbäume: ein Block kann wegen seines Textes schon in `dirty` stehen, ohne
    // dass seine Unterblöcke es sind.
    const walked = new Set<string>();
    const subtree = (root: string) => {
      const stack = [root];
      while (stack.length) {
        const id = stack.pop()!;
        if (walked.has(id)) continue;
        walked.add(id);
        for (const c of this.children.get("b:" + id) ?? []) { dirty.add(c); stack.push(c); }
        const b = this.blocks.get(id);
        const db = b?.props?.databaseID;
        if (b && db !== undefined && this.databases.get(db)?.blockID === id) {
          for (const r of this.children.get("d:" + db) ?? []) { dirty.add(r); stack.push(r); }
        }
      }
    };
    const mentioning = (id: string) => { for (const m of this.mentionedBy.get(id) ?? []) dirty.add(m); };
    const databaseRows = (dbID: string) => {
      for (const r of this.children.get("d:" + dbID) ?? []) { dirty.add(r); subtree(r); }
    };
    let databases = false;
    for (const r of delta.upserts) {
      if (r.kind === "block") {
        const b = r.data;
        const old = this.blocks.get(b.id);
        this.putBlock(b);
        dirty.add(b.id);
        mentioning(b.id);
        const structural = !old || old.parent !== b.parent || old.sk !== b.sk || old.type !== b.type ||
          old.trashedAt !== b.trashedAt || old.props?.databaseID !== b.props?.databaseID;
        if (structural) subtree(b.id);
      } else if (r.kind === "database") {
        const d = r.data;
        const old = this.databases.get(d.id);
        this.databases.set(d.id, d);
        databases = true;
        for (const owner of new Set([d.blockID, old?.blockID])) {
          if (owner === undefined) continue;
          dirty.add(owner);
          mentioning(owner);
        }
        // BSD-425: Optionsnamen stehen in der Datenbank – ihre Zeilen neu (nur bei geänderten Properties)
        // … und der Datenbankname gehört zum Suchtext ihrer Zeilen.
        if (!old || old.blockID !== d.blockID || old.properties !== d.properties || JSON.stringify(old.title) !== JSON.stringify(d.title)) databaseRows(d.id);
      }
    }
    for (const key of delta.deletions) {
      const i = key.indexOf(":");
      const kind = key.slice(0, i), id = key.slice(i + 1);
      if (kind === "block") {
        if (!this.blocks.has(id)) continue;
        subtree(id);
        mentioning(id);
        this.removeBlock(id);
        dirty.add(id);
      } else if (kind === "database") {
        const old = this.databases.get(id);
        if (!old) continue;
        databaseRows(id);
        this.databases.delete(id);
        databases = true;
        dirty.add(old.blockID);
        mentioning(old.blockID);
      }
    }
    if (dirty.size || databases) {
      this.spelling.clear();
      this.forgetDerived(databases);
    }
    const places: Places = new Map();
    for (const id of dirty) this.recompute(id, places);
    const dead = this.texts.length - this.liveCount;
    if (dead > 8192 && dead > this.liveCount / 2) this.compact();
    if (delta.upserts.length > 0 || delta.deletions.length > 0) this.revision += 1;
  }

  private putBlock(b: Block) {
    const old = this.blocks.get(b.id);
    if (old && old.parent !== b.parent) this.children.get(old.parent)?.delete(b.id);
    this.blocks.set(b.id, b);
    let set = this.children.get(b.parent);
    if (!set) this.children.set(b.parent, (set = new Set()));
    set.add(b.id);
    if (!old && !b.values && (b.text === undefined || typeof b.text === "string")) return; // neu, ohne Verweise
    // Relationen zählen wie Erwähnungen: ändert sich der Titel des Ziels, wird die Zeile neu eingearbeitet.
    const targets = relationTargets(b);
    this.setMentions(b.id, targets.length ? [...mentionTargets(b.text), ...targets] : mentionTargets(b.text));
  }

  private removeBlock(id: string) {
    const old = this.blocks.get(id);
    if (!old) return;
    this.children.get(old.parent)?.delete(id);
    this.blocks.delete(id);
    this.setMentions(id, []);
  }

  private setMentions(id: string, targets: string[]) {
    for (const t of this.mentionsOf.get(id) ?? []) this.mentionedBy.get(t)?.delete(id);
    if (targets.length === 0) { this.mentionsOf.delete(id); return; }
    this.mentionsOf.set(id, targets);
    for (const t of targets) {
      let set = this.mentionedBy.get(t);
      if (!set) this.mentionedBy.set(t, (set = new Set()));
      set.add(id);
    }
  }

  // MARK: Einträge und Ziele

  private pathFromPage(id: string, page: string): string[] {
    const out: string[] = [];
    let cur = this.blocks.get(id);
    for (let n = 0; cur && cur.id !== page && n < 1000; n++) {
      out.push(cur.sk + "\u0000" + cur.id);
      cur = parentBlock(this, cur);
    }
    return out.reverse();
  }

  /** Reihenfolge zweier Blöcke einer Seite im Dokument: (sk, id) je Ebene. Geschwister (der Normalfall) ohne Pfade. */
  private compareInPage(a: string, b: string, page: string): number {
    const x = this.blocks.get(a), y = this.blocks.get(b);
    if (x && y && x.parent === y.parent) return x.sk !== y.sk ? (x.sk + "\u0000" < y.sk + "\u0000" ? -1 : 1) : a < b ? -1 : a > b ? 1 : 0;
    return comparePaths(this.pathFromPage(a, page), this.pathFromPage(b, page));
  }

  private ownerFor(id: string): number {
    const known = this.owners.get(id);
    if (known !== undefined) return known;
    const o = this.freeOwners.pop() ?? this.ownerIDs.length;
    if (o >= this.ownerRefs.length) {
      const refs = new Int32Array(this.ownerRefs.length * 2), entries = new Int32Array(this.ownerEntries.length * 2).fill(-1);
      refs.set(this.ownerRefs);
      entries.set(this.ownerEntries);
      const updated = new Float64Array(refs.length), open = new Uint8Array(refs.length);
      updated.set(this.ownerUpdated);
      open.set(this.ownerOpen);
      this.ownerUpdated = updated;
      this.ownerOpen = open;
      this.ownerRefs = refs;
      this.ownerEntries = entries;
    }
    this.owners.set(id, o);
    this.ownerIDs[o] = id;
    this.setOwner(o, this.blocks.get(id));
    return o;
  }

  private setOwner(o: number, b: Block | undefined) {
    this.ownerBlocks[o] = b;
    this.ownerUpdated[o] = b ? b.updatedAt : 0;
    this.ownerOpen[o] = b && b.props?.isTemplate !== true ? 1 : 0;
  }

  private addEntry(kind: number, id: string, owner: number, text: string): number {
    const e = this.texts.length;
    this.texts.push(text);
    this.entryBlock.push(id);
    if (e >= this.entryOwner.length) {
      const next = new Int32Array(this.entryOwner.length * 2);
      next.set(this.entryOwner);
      this.entryOwner = next;
      this.live = this.live.map((bits) => { const more = new Uint32Array(next.length >>> 5); more.set(bits); return more; });
    }
    this.entryOwner[e] = owner;
    setBit(this.live[kind]!, e);
    this.liveCount += 1;
    this.ownerRefs[owner]! += 1;
    this.words.add(e, text);
    return e;
  }

  private removeEntry(kind: number, e: number) {
    const o = this.entryOwner[e]!;
    this.live[kind]![e >>> 5]! &= ~(1 << (e & 31));
    this.liveCount -= 1;
    this.words.forget(this.texts[e]!);
    this.texts[e] = "";
    this.entryBlock[e] = "";
    this.release(o);
  }

  /** Ein Verweis auf ein Ziel weniger; ohne Verweise wird seine Nummer frei. */
  private release(o: number) {
    if ((this.ownerRefs[o]! -= 1) > 0) return;
    this.owners.delete(this.ownerIDs[o]!);
    this.ownerIDs[o] = "";
    this.setOwner(o, undefined);
    this.freeOwners.push(o);
  }

  /** Neuer Text eines Eintrags; unveränderter bleibt stehen (Verschieben, Papierkorb eines Nachbarn, andere Werte). */
  private replaceEntry(kind: number, old: number | undefined, id: string, page: string | undefined, text: string | undefined): number | undefined {
    if (text === undefined || page === undefined) {
      if (old !== undefined) this.removeEntry(kind, old);
      return undefined;
    }
    // Zusatztexte eines Blocks behalten ihre Reihenfolge des Einarbeitens (der erste passende liefert den Ausschnitt).
    if (old !== undefined && kind !== EXTRA && this.texts[old] === text && this.ownerIDs[this.entryOwner[old]!] === page) return old;
    // Erst der neue, dann der alte: gemeinsame Wörter und das Ziel fallen nicht zwischendurch weg.
    const e = this.addEntry(kind, id, this.ownerFor(page), text);
    if (old !== undefined) this.removeEntry(kind, old);
    return e;
  }

  /** Einträge eines Blocks neu (Swift `SearchCorpus.build` für einen Block). */
  private recompute(id: string, places: Places) {
    const b = this.blocks.get(id);
    let title: string | undefined, row: string | undefined, extraRow: string | undefined;
    let content: string | undefined, contentPage: string | undefined, extra: string | undefined, extraPage: string | undefined;
    if (b) {
      let live: boolean | undefined;
      const isLive = () => (live ??= b.trashedAt === undefined && this.placeUnder(b, places).live);
      if ((isPageLike(b) || (b.type === "databaseInline" && ownsDatabase(this, b))) && isLive()) title = fold(searchTitle(this, id));
      if (!isPageLike(b) && b.trashedAt === undefined) {
        const text = contentText(this, b), more = blockExtraText(b);
        if (text || more) {
          const { page, pageLive } = this.placeUnder(b, places);
          if (page !== undefined && pageLive) {
            if (text) { content = fold(text); contentPage = page; }
            if (more) { extra = fold(more); extraPage = page; }
          }
        }
      }
      if (isRowBlock(b) && b.values && Object.keys(b.values).length > 0 && isLive()) {
        const text = rowText(b);
        if (text) row = fold(text);
        const more = rowExtraText(b, this.databases.get(b.parent.slice(2)), this);
        if (more) extraRow = fold(more);
      }
    }
    const oldContent = this.contentOf.get(id);
    if (content !== undefined || oldContent !== undefined) {
      const e = this.replaceEntry(CONTENT, oldContent, id, contentPage, content);
      if (e === undefined) this.contentOf.delete(id);
      else if (e !== oldContent) this.contentOf.set(id, e);
    }
    const oldExtra = this.extraOf.get(id);
    if (extra !== undefined || oldExtra !== undefined) {
      const e = this.replaceEntry(EXTRA, oldExtra, id, extraPage, extra);
      if (e === undefined) this.extraOf.delete(id);
      else this.extraOf.set(id, e);
    }
    let o = this.owners.get(id);
    if (o === undefined && title === undefined && row === undefined && extraRow === undefined) return;
    if (o !== undefined) {
      this.setOwner(o, b);
      this.titles[o] = undefined; // auch wenn sich nur Groß/klein geändert hat
    }
    // Solange hier geschrieben wird, darf das Ziel nicht frei werden (sein letzter Eintrag kann gerade wechseln).
    o ??= this.ownerFor(id);
    this.ownerRefs[o]! += 1;
    for (const [slot, kind, text] of [[0, TITLE, title], [1, ROW, row], [2, EXTRA_ROW, extraRow]] as const) {
      const at = o * 3 + slot, old = this.ownerEntries[at]!;
      if (text === undefined && old < 0) continue;
      const e = this.replaceEntry(kind, old < 0 ? undefined : old, id, id, text) ?? -1;
      this.ownerEntries[at] = e;
      if (slot === 0 && e !== old && o * 2 < this.titlePairs.length) this.titlePairs[o * 2] = this.titlePairs[o * 2 + 1] = 0;
    }
    this.release(o);
  }

  /**
   * Wo ein Block steht: ist alles über ihm lebendig, auf welcher Seite steht er (nur für Nicht-Seiten gefragt) und lebt
   * sie? Hängt nur am Elternteil – Geschwister teilen sich das Ergebnis, solange sich nichts ändert (`places`).
   */
  private placeUnder(b: Block, places: Places): Place {
    let place = places.get(b.parent);
    if (!place) {
      if (b.parent === "w") place = { live: true, page: undefined, pageLive: false };
      else {
        const up = parentBlock(this, b);
        const page = up ? containingPage(this, up.id) : undefined;
        place = { live: up !== undefined && !isTrashedIn(this, up.id), page, pageLive: page !== undefined && !isTrashedIn(this, page) };
      }
      places.set(b.parent, place);
    }
    return place;
  }

  private forgetDerived(titles: boolean) {
    this.termHits.clear();
    if (titles) { this.titles = []; this.titlePairs = new Int32Array(0); }
  }

  /** Nummern toter Einträge aufräumen (Reihenfolge und Texte bleiben). */
  private compact() {
    const n = this.texts.length, to = new Int32Array(n).fill(-1), old = this.live;
    const size = Math.max(1024, Math.ceil((this.liveCount * 1.25) / 32) * 32);
    const live = old.map(() => new Uint32Array(Math.ceil(size / 32))), owner = new Int32Array(live[0]!.length * 32);
    const texts: string[] = [], blocks: string[] = [];
    for (let e = 0; e < n; e++) {
      const kind = old.findIndex((bits) => hasBit(bits, e));
      if (kind < 0) continue;
      const k = (to[e] = texts.length), o = this.entryOwner[e]!, id = this.entryBlock[e]!;
      texts.push(this.texts[e]!);
      blocks.push(id);
      owner[k] = o;
      setBit(live[kind]!, k);
      if (kind === CONTENT) this.contentOf.set(id, k);
      else if (kind === EXTRA) this.extraOf.set(id, k);
      else this.ownerEntries[o * 3 + (kind === TITLE ? 0 : kind === ROW ? 1 : 2)] = k;
    }
    this.texts = texts;
    this.initials = [];
    this.entryBlock = blocks;
    this.entryOwner = owner;
    this.live = live;
    this.words.compact(to);
    this.termHits.clear();
  }

  // MARK: Wörter

  // Fixed terms recur across successive keystrokes and the passes that omit one term.
  // Memoise only their six spelling candidates, never ranked hits, filters or snippets.
  private readonly spelling = new Map<string, { word: string; distance: number }[]>();
  private spellingFor(term: string) {
    const cached = this.spelling.get(term);
    if (cached) return cached;
    const words = this.alternatives(term);
    if (term.length <= 64) {
      if (this.spelling.size >= 32) this.spelling.delete(this.spelling.keys().next().value!);
      this.spelling.set(term, words);
    }
    return words;
  }

  /**
   * Wörter aus dem Workspace, die ein Begriff gemeint haben könnte: mit Tippfehlern (auch wenn erst der Anfang des
   * Wortes getippt ist) oder in anderer Wortform (gleicher Wortstamm). Die nächsten zuerst, häufigere vor seltenen.
   */
  alternatives(term: string, max = 6): { word: string; distance: number }[] {
    const budget = typoBudget(term);
    if (budget === 0) return [];
    const out: { word: string; distance: number; n: number }[] = [];
    const lt = term.length;
    if (lt === 3) {
      // For three letters only an adjacent swap is allowed. Look up the two
      // possible words rather than scanning the whole workspace vocabulary.
      for (const word of [term[1]! + term[0]! + term[2]!, term[0]! + term[2]! + term[1]!]) {
        const n = this.words.frequencyOf(word);
        if (word !== term && n) out.push({ word, distance: 1, n });
      }
      out.sort((a, b) => b.n - a.n || (a.word < b.word ? -1 : 1));
      return out.slice(0, max).map(({ word, distance }) => ({ word, distance }));
    }
    // With k edits the two (k+1)-character prefixes must share at least one
    // character. Even a transposition at the boundary can remove only one.
    // The common-stem fallback is also covered. Use UTF-16 like typoDistance.
    const p0 = term.charCodeAt(0), p1 = term.charCodeAt(1), p2 = budget === 2 ? term.charCodeAt(2) : p1;
    const inPrefix = (c: number) => c === p0 || c === p1 || c === p2;
    const distances = new Map<string, number>();
    const ids = this.words.matching((length, c0, c1, c2) => length >= 4 && length <= 40 && (inPrefix(c0) || inPrefix(c1) || (budget === 2 && inPrefix(c2))), (word) => {
      if (word.includes(term)) return false; // kurze nie ungefähr; enthaltene findet schon die genaue Suche
      const lw = word.length;
      let d = budget + 1;
      if (budget === 1) {
        if (nearWord(word, term) || (lw > lt && (nearWord(word.slice(0, lt), term) || (lw > lt + 1 && nearWord(word.slice(0, lt + 1), term))))) d = 1;
      } else if (lw >= lt - budget) {
        d = lw <= lt + budget ? typoDistance(word, term, budget) : budget + 1;
        // erst der Anfang getippt: gegen den Wortanfang gleicher Länge prüfen
        if (d > budget && lw > lt) d = Math.min(typoDistance(word.slice(0, lt), term, budget), typoDistance(word.slice(0, lt + 1), term, budget));
      }
      if (d > budget && lt >= 6 && lw >= 6) {
        // andere Wortform: langer gemeinsamer Anfang (collection/collected, Rechnung/Rechnungen)
        let i = 0;
        while (i < lt && i < lw && word[i] === term[i]) i++;
        if (i >= Math.max(5, Math.ceil(Math.min(lt, lw) * 0.7))) d = budget + 0.5;
      }
      if (d > budget + 0.5) return false;
      distances.set(word, d);
      return true;
    });
    for (const w of ids) {
      const word = this.words.word(w), n = this.words.frequency(w);
      if (n > 0) out.push({ word, distance: distances.get(word)!, n });
    }
    out.sort((a, b) => a.distance - b.distance || b.n - a.n || (a.word < b.word ? -1 : 1));
    return out.slice(0, max).map(({ word, distance }) => ({ word, distance }));
  }

  /** Einträge, deren Text `term` enthält – auch mitten im Wort, genau wie `text.includes(term)`. */
  private entriesWith(term: string): TermHits {
    const known = this.termHits.get(term);
    if (known) return known;
    const size = (this.texts.length + 31) >>> 5, runs = wordRuns(term);
    let entries: Uint32Array | undefined;
    for (const run of new Set(runs)) {
      const bits = new Uint32Array(size);
      this.words.mark(this.words.containing(run), bits);
      if (entries) for (let w = 0; w < size; w++) entries[w]! &= bits[w]!;
      else entries = bits;
    }
    if (runs.length !== 1 || runs[0] !== term) {
      // Sonderzeichen im Begriff: seine Wörter grenzen nur ein, entscheiden muss der Text.
      const checked = new Uint32Array(size);
      if (entries) eachBit(entries, (e) => { if (this.texts[e]!.includes(term)) setBit(checked, e); });
      else for (let e = 0; e < this.texts.length; e++) if (this.texts[e]!.includes(term)) setBit(checked, e);
      entries = checked;
    }
    const hits: TermHits = { entries: entries! };
    if (this.termHits.size >= TERM_CACHE) this.termHits.delete(this.termHits.keys().next().value!);
    this.termHits.set(term, hits);
    return hits;
  }

  /** Lebende Einträge einer Art, die alle Begriffe enthalten. */
  private entriesWithAll(kind: number, terms: readonly string[]): Uint32Array {
    const live = this.live[kind]!, size = (this.texts.length + 31) >>> 5, out = live.slice(0, size);
    for (const t of terms) {
      const { entries } = this.entriesWith(t);
      for (let w = 0; w < size; w++) out[w]! &= entries[w]!;
    }
    return out;
  }

  /** Seiten und Zeilen, bei denen irgendein Eintrag (oder der Titel) den Begriff enthält. */
  private ownersWith(term: string, titleOnly: boolean): Uint32Array {
    const hits = this.entriesWith(term), known = titleOnly ? hits.titleOwners : hits.owners;
    if (known) return known;
    const out = new Uint32Array((this.ownerIDs.length + 31) >>> 5), owner = this.entryOwner;
    for (let w = 0; w < hits.entries.length; w++) {
      let x = this.live[TITLE]![w]!;
      if (!titleOnly) for (let k = 1; k < KINDS; k++) x |= this.live[k]![w]!;
      for (x &= hits.entries[w]!; x !== 0; x &= x - 1) setBit(out, owner[(w << 5) + 31 - Math.clz32(x & -x)]!);
    }
    if (titleOnly) hits.titleOwners = out;
    else hits.owners = out;
    return out;
  }

  // MARK: Suche

  /** Suche; `undefined`, wenn `isCancelled` abbricht. Eine leere Anfrage liefert keine Treffer (die Shell zeigt dann zuletzt besuchte Seiten). */
  run(query: string, opts: SearchOptions = {}): SearchHit[] | undefined {
    const filters = opts.filters ?? {}, sort = opts.sort ?? "bestMatch", limit = opts.limit ?? 50;
    const now = opts.now ?? fromJSDate(new Date());
    const cancelled = opts.isCancelled ?? (() => false);
    const q = fold(query.trim());
    if (!q) return [];
    const terms = q.split(" ").filter((t) => t.length > 0);
    const open = this.ownerOpen, updated = this.ownerUpdated, blocks = this.ownerBlocks, owner = this.entryOwner;
    const filtered = filters.createdBy !== undefined || filters.editedAfter !== undefined || filters.editedBefore !== undefined || filters.inPage !== undefined;
    const allowed = (o: number) => {
      if (open[o] === 0) return false;
      if (filters.pageKind) {
        const parent = blocks[o]!.parent;
        const row = parent.startsWith("d:");
        if (filters.pageKind === "page" ? row : !row || !isTaskTracker(this.blocks.get(this.databases.get(parent.slice(2))?.blockID ?? ""))) return false;
      }
      if (!filtered) return true;
      const page = blocks[o]!;
      if (filters.createdBy !== undefined && page.createdBy !== filters.createdBy) return false;
      if (filters.editedAfter !== undefined && page.updatedAt < filters.editedAfter) return false;
      if (filters.editedBefore !== undefined && page.updatedAt > filters.editedBefore) return false;
      if (filters.inPage !== undefined && page.id !== filters.inPage && !isDescendant(this, page.id, filters.inPage)) return false;
      return true;
    };
    const recency = (o: number) => Math.max(0, 10 - (now - updated[o]!) / 86_400 / 3);
    const count = this.ownerIDs.length, large = this.texts.length > 4095;
    /** Zwischen zwei Teilschritten (je höchstens wenige Millisekunden) nach einer neueren Eingabe fragen. */
    const stop = () => large && cancelled();
    if (this.byScratch.length < count) {
      this.byScratch = new Uint8Array(this.ownerRefs.length);
      this.scoreScratch = new Float64Array(this.ownerRefs.length);
      this.viaScratch = new Int32Array(this.ownerRefs.length);
    }
    this.byScratch.fill(0, 0, count);
    const found: Found = { list: [], score: this.scoreScratch, by: this.byScratch, via: this.viaScratch, passes: [], spread: [] };
    const { list, score, by } = found;
    if (stop()) return undefined;
    for (const t of terms) { this.entriesWith(t); if (stop()) return undefined; }
    // Wie in der Swift-Suche: Titel, Inhalt (ein Block muss alle Begriffe enthalten), Zeilenwerte.
    const single = terms.length === 1 && terms[0] === q && wordRuns(q)[0] === q;
    const starts = single ? new Uint32Array((this.texts.length + 31) >>> 5) : NO_BITS;
    if (single) this.words.mark(this.words.containing(q, true), starts);
    eachBit(this.entriesWithAll(TITLE, terms), (e) => {
      const o = owner[e]!;
      if (!allowed(o)) return;
      const text = this.texts[e]!;
      // Ein einzelnes Wort: ob ein Titelwort damit beginnt, weiß schon das Wörterbuch.
      const s = !single ? titleScore(text, q, terms) : !hasBit(starts, e) ? 45 : text.startsWith(q) ? (text.length === q.length ? 100 : 80) : 60;
      if (s === undefined) return;
      score[o] = s + recency(o);
      by[o] = BY_TITLE;
      list.push(o);
    });
    if (stop()) return undefined;
    // Wie in Alfred: „bkf“ findet „Based komplett fertigstellen“. Zwei Buchstaben müssen alle Anfangsbuchstaben sein.
    if (opts.initials && single && q.length >= 2 && q.length <= 6) {
      eachBit(this.live[TITLE]!, (e) => {
        const letters = (this.initials[e] ??= titleInitials(this.texts[e]!));
        if (letters.length < q.length || !letters.startsWith(q) || (q.length === 2 && letters.length > 2)) return;
        const o = owner[e]!;
        if (by[o] !== NONE || !allowed(o)) return;
        score[o] = (letters.length === q.length ? EXTENDED_SCORES.initials : EXTENDED_SCORES.initialsStart) + recency(o);
        by[o] = BY_INITIALS;
        list.push(o);
      });
      if (stop()) return undefined;
    }
    let content: Uint32Array | undefined;
    if (!filters.titleOnly) {
      // Welcher Block zuerst passt, zählt nicht für die Punkte – das klärt `reveal` für die gezeigten Seiten.
      content = this.entriesWithAll(CONTENT, terms);
      const pages = new Uint32Array((count + 31) >>> 5);
      eachBit(content, (e) => setBit(pages, owner[e]!));
      eachBit(pages, (o) => {
        if (by[o] !== NONE) { score[o]! += 5; return; }
        if (!allowed(o)) return;
        score[o] = 20 + recency(o);
        by[o] = BY_CONTENT;
        list.push(o);
      });
      if (stop()) return undefined;
      eachBit(this.entriesWithAll(ROW, terms), (e) => {
        const o = owner[e]!;
        if (by[o] !== NONE || !allowed(o)) return;
        score[o] = 15;
        by[o] = BY_ROW;
        list.push(o);
      });
      if (stop()) return undefined;
    }
    if (opts.extended && terms.length > 0 && terms.length <= 30) {
      if (!this.extendedHits(q, terms, found, allowed, recency, filters.titleOnly === true, limit, stop)) return undefined;
    }
    for (const [page, points] of opts.boost ?? []) {
      const o = this.owners.get(page);
      if (o === undefined || by[o] === NONE) continue;
      const e = this.ownerEntries[o * 3]!;
      score[o] = e >= 0 && this.texts[e] === q ? score[o]! + points : Math.max(score[o]!, Math.min(99, score[o]! + points));
    }
    const first = opts.first === undefined ? undefined : this.owners.get(opts.first);
    if (first !== undefined && by[first] !== NONE) score[first] = 1000;
    const id = this.ownerIDs;
    const byId = (a: number, b: number) => (id[a]! < id[b]! ? -1 : id[a]! > id[b]! ? 1 : 0);
    const title = (o: number) => (this.titles[o] ??= searchTitle(this, id[o]!));
    const created = (o: number) => blocks[o]!.createdAt;
    const order = (a: number, b: number): number => {
      switch (sort) {
        case "bestMatch": {
          if (score[a] !== score[b]) return score[b]! - score[a]!;
          const ta = title(a), tb = title(b);
          if (ta !== tb) return ta < tb ? -1 : 1;
          return byId(a, b);
        }
        case "lastEditedNewest": return updated[b]! - updated[a]! || byId(a, b);
        case "lastEditedOldest": return updated[a]! - updated[b]! || byId(a, b);
        case "createdNewest": return created(b) - created(a) || byId(a, b);
        case "createdOldest": return created(a) - created(b) || byId(a, b);
      }
    };
    // Gebraucht werden nur die ersten `limit`: bei vielen Treffern (kurze Anfrage, viele gleiche Punkte) nur diese
    // auswählen statt alle zu sortieren – dasselbe Ergebnis (die Ordnung ist streng: zuletzt nach ID).
    const top = limit > 0 && Number.isFinite(limit) && list.length > limit ? firstK(list, limit, order) : list.sort(order).slice(0, limit);
    return this.reveal(top, found, content, terms);
  }

  /**
   * BSD-425: zusätzliche Treffer (siehe `SearchOptions.extended`). Ergänzt `found`, ändert vorhandene nicht.
   * `false` = abgebrochen.
   */
  private extendedHits(q: string, terms: string[], found: Found, allowed: (o: number) => boolean,
    recency: (o: number) => number, titleOnly: boolean, limit: number, stop: () => boolean): boolean {
    const { list, score, by, via } = found, owner = this.entryOwner;
    const add = (o: number, how: number, points: number, from = 0, withRecency = true) => {
      if (by[o] !== NONE || !allowed(o)) return;
      score[o] = points + (withRecency ? recency(o) : 0);
      by[o] = how;
      via[o] = from;
      list.push(o);
    };
    // Ziffern (Nummern, IDs) und lange Begriffe sind selten.
    const rare = (t: string) => (/\p{N}/u.test(t) ? 1000 : 0) + t.length;
    if (!titleOnly) {
      // Dateinamen/Links in Blöcken und weitere Zeilenwerte, die alle Begriffe enthalten
      eachBit(this.entriesWithAll(EXTRA, terms), (e) => add(owner[e]!, BY_EXTRA, EXTENDED_SCORES.extraContent, e));
      // Zeilenwerte und Zusatzwerte zusammen: jeder Begriff darf in einem von beiden stehen.
      const hits = terms.map((t) => this.entriesWith(t).entries), lead = hits[0]!;
      for (let w = 0; w < lead.length; w++) {
        for (let x = lead[w]! & (this.live[ROW]![w]! | this.live[EXTRA_ROW]![w]!); x !== 0; x &= x - 1) {
          const o = owner[(w << 5) + 31 - Math.clz32(x & -x)]!;
          if (by[o] !== NONE) continue;
          const row = this.ownerEntries[o * 3 + 1]!, extra = this.ownerEntries[o * 3 + 2]!;
          // wie die Zeilen-Treffer der Swift-Suche ohne Aktualitäts-Punkte
          if (extra >= 0 && hits.every((bits) => hasBit(bits, extra) || (row >= 0 && hasBit(bits, row)))) add(o, BY_EXTRA_ROW, EXTENDED_SCORES.extraRow, 0, false);
        }
      }
      if (stop()) return false;
      // Begriffe über Titel, Blöcke und Zeilenwerte einer Seite verteilt.
      if (terms.length > 1) {
        found.spread = [...terms].sort((a, b) => rare(b) - rare(a));
        const pages = this.ownersWith(terms[0]!, false).slice();
        for (const t of terms) {
          const more = this.ownersWith(t, false);
          for (let w = 0; w < pages.length; w++) pages[w]! &= more[w]!;
          if (stop()) return false;
        }
        eachBit(pages, (o) => add(o, BY_SPREAD, EXTENDED_SCORES.spread));
      }
    }
    // Ab hier ungefähre Treffer.
    // Ein Tippfehler bzw. Plural-s in Titelwörtern – nur für kurze Anfragen (ein, zwei Wörter, ohne Ziffern) und
    // solange die genauen Treffer die Liste nicht füllen (BSD-280: lange Anfragen sind Volltext, keine Titel).
    if (list.length < limit && q.length >= 4 && terms.length <= 2 && !/\p{N}/u.test(q)) {
      const size = (this.texts.length + 31) >>> 5, all = this.live[TITLE]!.slice(0, size);
      for (const t of terms) {
        const bits = new Uint32Array(size), lt = t.length, t0 = t.charCodeAt(0), t1 = t.charCodeAt(1);
        // Erste Zeichen: gleich, oder die eine Änderung liegt ganz vorn.
        this.words.mark(this.words.matching((length, c0, c1) => length >= lt - 1 && (c0 === t0 || c0 === t1 || c1 === t1 || c1 === t0),
          (w) => w.startsWith(t) || nearWord(w, t) || (w.length > lt && nearWord(w.slice(0, lt + 1), t))), bits);
        for (let w = 0; w < size; w++) all[w]! &= bits[w]!;
      }
      eachBit(all, (e) => add(owner[e]!, BY_WORDS, EXTENDED_SCORES.fuzzyTitle));
      if (stop()) return false;
    }
    // Zusammengeschrieben getippt („syncarchitecture“): Titel ohne Leerzeichen.
    if (list.length < limit && terms.length === 1 && q.length >= 8) {
      this.joinedTitles(q, (o) => add(o, BY_WORDS, EXTENDED_SCORES.joinedTitle));
      if (stop()) return false;
    }
    // Tippfehler und andere Wortformen im ganzen Text: Jeder Begriff darf auch eines der Wörter aus dem Workspace
    // sein, die er gemeint haben könnte. Nur wenn die genauen Treffer die Liste nicht füllen; je weniger Abweichung,
    // desto weiter oben.
    // `skip`: ein Begriff, der fehlen darf (letzte Stufe: bei drei und mehr Begriffen passt einer vielleicht gar nicht).
    const fuzzyPass = (use: string[], penalty: number): boolean => {
      const needles: Needle[] = use.map((t) => ({ term: t, alts: this.spellingFor(t) }));
      if (stop()) return false;
      if (penalty === 0 && !needles.some((x) => x.alts.length > 0)) return true;
      needles.sort((a, b) => rare(b.term) - rare(a.term));
      let pages: Uint32Array | undefined;
      for (const { term, alts } of needles) {
        const any = this.ownersWith(term, titleOnly).slice();
        for (const a of alts) {
          const more = this.ownersWith(a.word, titleOnly);
          for (let w = 0; w < any.length; w++) any[w]! |= more[w]!;
        }
        if (pages) for (let w = 0; w < any.length; w++) any[w]! &= pages[w]!;
        pages = any;
        if (stop()) return false;
        if (!pages.some((w) => w !== 0)) return true;
      }
      const pass = found.passes.push(needles) - 1;
      const ways = needles.map(({ term, alts }) => [{ d: 0, on: this.ownersWith(term, titleOnly) }, ...alts.map((a) => ({ d: a.distance, on: this.ownersWith(a.word, titleOnly) }))]);
      if (pages) eachBit(pages, (o) => {
        if (by[o] !== NONE) return;
        let d = 0; // Summe der Abweichungen; je Begriff zählt der nächste Fund auf der Seite
        for (const way of ways) d += way.find((x) => hasBit(x.on, o))!.d;
        add(o, BY_FUZZY, Math.max(1, EXTENDED_SCORES.fuzzy - d - penalty), pass);
      });
      return true;
    };
    if (list.length < limit && terms.length <= 8 && !fuzzyPass(terms, 0)) return false;
    // Immer noch nichts: Bei drei und mehr Begriffen darf einer fehlen (ein Wort, das auf der Seite gar nicht steht).
    if (list.length === 0 && terms.length >= 3 && terms.length <= 6) {
      for (let i = 0; i < terms.length; i++) {
        if (!fuzzyPass(terms.filter((_, j) => j !== i), 3)) return false;
      }
    }
    return true;
  }

  /** Titel, die ohne ihre Leerzeichen `q` enthalten. Buchstabenpaare sieben vor, damit kaum ein Titel angesehen wird. */
  private joinedTitles(q: string, each: (owner: number) => void) {
    const n = this.ownerIDs.length;
    if (this.titlePairs.length < n * 2) {
      const next = new Int32Array(Math.max(1024, n + (n >>> 2)) * 2);
      next.set(this.titlePairs);
      this.titlePairs = next;
    }
    const pairs = this.titlePairs;
    const sign = (text: string): [number, number] => {
      let a = 0, b = 0, last = -1;
      for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        if (c === 32) continue;
        if (last >= 0) { const h = Math.imul(last * 31 + c, 0x9e3779b1) >>> 26; if (h < 32) a |= 1 << h; else b |= 1 << (h - 32); }
        last = c;
      }
      return [a, b];
    };
    const [qa, qb] = sign(q);
    eachBit(this.live[TITLE]!, (e) => {
      const o = this.entryOwner[e]!, text = this.texts[e]!;
      let a = pairs[o * 2]!, b = pairs[o * 2 + 1]!;
      if (a === 0 && b === 0) {
        [a, b] = sign(text);
        pairs[o * 2] = a;
        pairs[o * 2 + 1] = b;
      }
      if ((a & qa) === qa && (b & qb) === qb && text.includes(" ") && text.replaceAll(" ", "").includes(q)) each(o);
    });
  }

  /** Macht aus den gewählten Zielen Treffer: passender Block (der erste im Dokument) und Ausschnitt. */
  private reveal(top: readonly number[], found: Found, content: Uint32Array | undefined, terms: readonly string[]): SearchHit[] {
    const { by, via, score } = found, blocks = this.blocks;
    const at = new Int32Array(this.ownerIDs.length); // Stelle in `top` + 1
    top.forEach((o, i) => { at[o] = i + 1; });
    const entry = new Int32Array(top.length).fill(-1), word: string[] = [];
    /** Merkt sich je Seite den ersten passenden Block; bei gleicher Stelle bleibt der frühere Fund. */
    const visit = (bits: Uint32Array, kind: number, wanted: (o: number) => boolean, needle?: (e: number) => string) => {
      const live = this.live[kind]!;
      for (let w = 0; w < bits.length; w++) {
        for (let x = bits[w]! & live[w]!; x !== 0; x &= x - 1) {
          const e = (w << 5) + 31 - Math.clz32(x & -x), o = this.entryOwner[e]!, i = at[o]! - 1;
          if (i < 0 || !wanted(o)) continue;
          const best = entry[i]!;
          if (best >= 0 && this.compareInPage(this.entryBlock[e]!, this.entryBlock[best]!, this.ownerIDs[o]!) >= 0) continue;
          entry[i] = e;
          if (needle) word[i] = needle(e);
        }
      }
    };
    if (content) visit(content, CONTENT, (o) => by[o] === BY_TITLE || by[o] === BY_CONTENT);
    if (top.some((o) => by[o] === BY_SPREAD)) {
      const bits = this.entriesWith(found.spread[0]!).entries;
      for (const kind of [CONTENT, EXTRA]) visit(bits, kind, (o) => by[o] === BY_SPREAD);
    }
    // Ohne `content` (nur Titel gefragt) gibt es keine Blöcke.
    if (content) found.passes.forEach((needles, pass) => {
      if (!top.some((o) => by[o] === BY_FUZZY && via[o] === pass)) return;
      for (const { term, alts } of needles) {
        const words = [term, ...alts.map((a) => a.word)].map((text) => ({ text, bits: this.entriesWith(text).entries }));
        const any = words[0]!.bits.slice();
        for (const { bits } of words) for (let w = 0; w < any.length; w++) any[w]! |= bits[w]!;
        for (const kind of [CONTENT, EXTRA]) visit(any, kind, (o) => by[o] === BY_FUZZY && via[o] === pass, (e) => words.find((x) => hasBit(x.bits, e))!.text);
      }
    });
    return top.map((o, i): SearchHit => {
      const pageID = this.ownerIDs[o]!, how = by[o]!, b = blocks.get(pageID)!;
      const hit: SearchHit = { pageID, score: score[o]! };
      if (how === BY_WORDS || how === BY_FUZZY) hit.approx = true;
      if (how === BY_ROW) hit.snippet = snippet(rowText(b), this.texts[this.ownerEntries[o * 3 + 1]!]!, terms[0]!);
      else if (how === BY_EXTRA_ROW) {
        const row = this.ownerEntries[o * 3 + 1]!, extra = this.ownerEntries[o * 3 + 2]!;
        hit.snippet = snippet(rowText(b) + " " + rowExtraText(b, this.databases.get(b.parent.slice(2)), this), (row >= 0 ? this.texts[row]! : "") + " " + this.texts[extra]!, terms[0]!);
      } else {
        const e = how === BY_EXTRA ? via[o]! : entry[i]!;
        if (e >= 0) {
          const inside = blocks.get((hit.blockID = this.entryBlock[e]!))!;
          const needle = how === BY_FUZZY ? word[i]! : how === BY_SPREAD ? found.spread[0]! : terms[0]!;
          hit.snippet = snippet(hasBit(this.live[EXTRA]!, e) ? blockExtraText(inside) : contentText(this, inside), this.texts[e]!, needle);
        }
      }
      return hit;
    });
  }

  /** Wie `run`, ohne Abbruch (Signatur wie Swift `SearchCorpus.search`). */
  search(query: string, filters: SearchFilters = {}, sort: SearchSort = "bestMatch", limit = 50, now = fromJSDate(new Date())): SearchHit[] {
    return this.run(query, { filters, sort, limit, now }) ?? [];
  }
}

/** Index über einen Store-Stand (Swift `SearchCorpus.build`); bleibt für bestehende Aufrufer erhalten. */
export class SearchCorpus extends SearchIndex {
  constructor(src: SearchSource) {
    super();
    this.load(src);
  }
}

// MARK: Anbindung an den Store

/** Vollständiger Stand für einen neuen Index (z. B. als erste Nachricht an den Worker). */
export function searchSnapshot(store: WorkspaceStore): SearchDelta {
  const upserts: WireRecord[] = [];
  for (const data of store.databases.values()) upserts.push({ kind: "database", data });
  for (const data of store.blocks.values()) upserts.push({ kind: "block", data });
  return { upserts, deletions: [] };
}

/** Die Änderung einer Store-Transaktion als Index-Delta (Blöcke und Datenbanken). */
export function searchDeltaFrom(store: WorkspaceStore, change: StoreChange): SearchDelta {
  const upserts: WireRecord[] = [];
  const deletions: RecordKeyString[] = [];
  for (const key of change.keys) {
    if (!key.startsWith("block:") && !key.startsWith("database:")) continue;
    // BSD-30: der Index braucht die Datenbank mit ihren Properties
    const r = store.logicalRecord(key);
    if (r) upserts.push(r);
    else deletions.push(key);
  }
  return { upserts, deletions };
}

/** Meldet jede Store-Änderung als Delta (für einen Worker: `send = (d) => worker.postMessage({type: "apply", delta: d})`). */
export function observeSearchDeltas(store: WorkspaceStore, send: (delta: SearchDelta) => void): () => void {
  return store.observe((change) => {
    const d = searchDeltaFrom(store, change);
    if (d.upserts.length > 0 || d.deletions.length > 0) send(d);
  });
}

/** Index im selben Thread, der dem Store folgt. `dispose()` meldet ab. */
export function attachSearchIndex(store: WorkspaceStore): { index: SearchIndex; dispose: () => void } {
  const index = SearchIndex.fromSource(store);
  const dispose = observeSearchDeltas(store, (d) => index.apply(d));
  return { index, dispose };
}

export interface SearchIndexPreparation {
  /** Eine Portion weiter; `true`, wenn der Index fertig ist. */
  step: () => boolean;
  /** Der Index auf dem Stand des Stores – baut den Rest sofort, wenn er noch nicht fertig ist. */
  finish: () => SearchIndex;
  dispose: () => void;
}

/**
 * Wie `attachSearchIndex`, aber in Portionen aufgebaut (Server: niemand wartet auf den ganzen Aufbau). Änderungen am
 * Store während des Aufbaus werden gesammelt und am Ende eingearbeitet.
 */
export function prepareSearchIndex(store: WorkspaceStore, batch = 2_000): SearchIndexPreparation {
  const index = new SearchIndex(), steps = index.loadSteps(store, batch), changed = new Set<RecordKeyString>();
  let ready = false;
  const dispose = store.observe((change) => {
    if (!ready) for (const key of change.keys) changed.add(key);
    else {
      const d = searchDeltaFrom(store, change);
      if (d.upserts.length > 0 || d.deletions.length > 0) index.apply(d);
    }
  });
  const step = () => {
    if (ready) return true;
    if (!steps.next().done) return false;
    ready = true;
    const d = searchDeltaFrom(store, { keys: [...changed], origin: "local" });
    changed.clear();
    if (d.upserts.length > 0 || d.deletions.length > 0) index.apply(d);
    return true;
  };
  return { step, finish: () => { while (!step()) { /* weiter */ } return index; }, dispose };
}

// MARK: Worker-Protokoll

export type SearchRequest =
  | { type: "load"; delta: SearchDelta }
  | { type: "apply"; delta: SearchDelta }
  | { type: "search"; id: number; query: string; filters?: SearchFilters; sort?: SearchSort; limit?: number; now?: number };

export type SearchResponse = { type: "result"; id: number; hits: SearchHit[]; revision: number };

/**
 * Eine Nachricht im Worker verarbeiten. `isCancelled` kann eine neuere Anfrage melden (z. B. über einen
 * SharedArrayBuffer-Zähler); dann gibt es keine Antwort.
 */
export function handleSearchMessage(index: SearchIndex, msg: SearchRequest, isCancelled?: () => boolean): SearchResponse | undefined {
  switch (msg.type) {
    case "load": {
      const blocks = new Map<string, Block>(), databases = new Map<string, Database>();
      for (const r of msg.delta.upserts) {
        if (r.kind === "block") blocks.set(r.data.id, r.data);
        else if (r.kind === "database") databases.set(r.data.id, r.data);
      }
      index.load({ blocks, databases });
      return undefined;
    }
    case "apply":
      index.apply(msg.delta);
      return undefined;
    case "search": {
      const opts: SearchOptions = {};
      if (msg.filters !== undefined) opts.filters = msg.filters;
      if (msg.sort !== undefined) opts.sort = msg.sort;
      if (msg.limit !== undefined) opts.limit = msg.limit;
      if (msg.now !== undefined) opts.now = msg.now;
      if (isCancelled !== undefined) opts.isCancelled = isCancelled;
      const hits = index.run(msg.query, opts);
      return hits === undefined ? undefined : { type: "result", id: msg.id, hits, revision: index.revision };
    }
  }
}
