// Sammelt einen importierten Teilbaum (Blöcke, Datenbanken, Ansichten, Dateien) und schreibt ihn in einer
// Transaktion (`commitImport`). Port von Swift Interop/ImportBuilder.swift und NotionImport.swift (`ImportReport`).
// Records behalten ihre Quell-IDs: ein zweiter Import derselben Seite aktualisiert sie an Ort und Stelle; was in Based
// seitdem geändert oder hinzugefügt wurde, bleibt (Reimport-Schutz, BSD-32).
import type { ImportPlace, ImportPlaces } from "./import-places.js";
import { DEFAULT_MAX_ASSET_BYTES, formatBytes } from "./asset-size.js";
import type { Block, BlockProps, Database, DatabaseView, PropertyValue, RichText } from "../model/records.js";
import { PROPERTY_TYPE_LABELS } from "../query/display.js";
import { plainText } from "../richtext.js";
import { keyBetween, keysBetween } from "../sortkeys.js";
import { keyOf, type Tx, type WorkspaceStore } from "../store/store.js";
import { derivedID, IMPORT_FINGERPRINT_KEY, IMPORT_SOURCE_KEY } from "./importids.js";
import { isPageLike, isTrashable, isUnchangedImport, nestedPages, rowsToClear, staysInDatabase, valuesInPlace, wasImported } from "./reimport-clear.js";
import { blockChanged, importedBlockFingerprint, keptTables, keptText, keptTotal, reimportDatabases, type KeptCount, type LostFormat, type LostValue } from "./reimport-merge.js";

export type AssetRef = NonNullable<BlockProps["asset"]>;
type FileValue = { name: string; asset?: AssetRef; url?: string };

export interface ImportReport {
  pages: number;
  databases: number;
  rows: number;
  assets: number;
  warnings: string[];
  /** Ziele zu Zeilen aus `warnings` (#898). */
  places?: ImportPlaces;
  rootIDs: string[];
  /** BSD-32 (Reimport): in Based geänderte Blöcke, die so bleiben. */
  keptLocalChanges: number;
  /** BSD-32 (Reimport): in Based hinzugefügte Blöcke unter importierten Seiten, die bleiben. */
  keptLocalAdditions: number;
}

export const emptyReport = (): ImportReport => ({ pages: 0, databases: 0, rows: 0, assets: 0, warnings: [], rootIDs: [], keptLocalChanges: 0, keptLocalAdditions: 0 });

/** Wohin importierte Dateien kommen (Swift `AssetStore`). Synchron, damit der Import in einem Worker durchläuft; die
 * Shell speichert die gesammelten Bytes danach (z. B. OPFS/IndexedDB). */
export interface AssetSink {
  importData(data: Uint8Array, name: string, mime: string | undefined): AssetRef;
  /**
   * BSD-283: Datei erst später lesen. Der Sammler vergibt die Referenz sofort und lädt die Bytes, wenn er sie
   * ablegen kann (Import-Worker mit Gegendruck). Ohne diese Methode liest der Import selbst und ruft `importData`.
   */
  importLazy?(file: LazyAsset, name: string, mime: string | undefined): AssetRef;
}

/** BSD-283: eine Datei, deren Größe bekannt ist und die erst beim Ablegen gelesen wird (`undefined` = unlesbar). */
export interface LazyAsset {
  size: number;
  load(): Uint8Array | undefined;
}

/** BSD-283: Datei an den Sammler geben – mit `importLazy` ohne sie jetzt zu lesen. `undefined` = nicht lesbar. */
export function importAssetFrom(sink: AssetSink, file: LazyAsset, name: string, mime: string | undefined): AssetRef | undefined {
  if (sink.importLazy) return sink.importLazy(file, name, mime);
  const data = file.load();
  return data === undefined ? undefined : sink.importData(data, name, mime);
}

/** Sammelt Dateien im Speicher (ID wie Swift `FileAssetStore`: zufällige UUID). */
export class MemoryAssetSink implements AssetSink {
  readonly files = new Map<string, { ref: AssetRef; data: Uint8Array }>();
  constructor(private readonly makeID: (data: Uint8Array, name: string) => string = () => globalThis.crypto.randomUUID().toLowerCase()) {}
  importData(data: Uint8Array, name: string, mime: string | undefined): AssetRef {
    const n = name === "" ? "file" : name;
    const ref: AssetRef = { id: this.makeID(data, n), name: n, size: data.length };
    const m = mime ?? mimeFor(extensionOf(n));
    if (m !== undefined) ref.mime = m;
    this.files.set(ref.id, { ref, data });
    return ref;
  }
}

/** Eine Datei, die der Speicher nicht annimmt; die Meldung steht im Import-Bericht. */
export class AssetRejected extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AssetRejected";
  }
}

/** Lässt nur Dateien bis `maxBytes` durch; größere werden abgelehnt (`AssetRejected`) und in `skipped` gemerkt. */
export class LimitedAssetSink implements AssetSink {
  readonly skipped: { name: string; size: number }[] = [];
  readonly importLazy?: (file: LazyAsset, name: string, mime: string | undefined) => AssetRef;
  constructor(private readonly inner: AssetSink, readonly maxBytes: number = DEFAULT_MAX_ASSET_BYTES) {
    if (inner.importLazy) {
      this.importLazy = (file, name, mime) => {
        this.check(file.size, name);
        return inner.importLazy!(file, name, mime);
      };
    }
  }
  importData(data: Uint8Array, name: string, mime: string | undefined): AssetRef {
    this.check(data.length, name);
    return this.inner.importData(data, name, mime);
  }
  private check(size: number, name: string) {
    if (size > this.maxBytes) {
      this.skipped.push({ name, size });
      throw new AssetRejected(`Skipped “${name}” (${formatBytes(size)}): larger than the ${formatBytes(this.maxBytes)} limit for attached files`);
    }
  }
}

/** Sieht ein `src`/`href` wie eine Datei aus dem Export aus (relativer Pfad mit Endung)? Für „fehlt“-Warnungen. */
export function looksLikeLocalFile(src: string): boolean {
  if (src === "" || src.startsWith("#") || src.startsWith("data:") || src.startsWith("mailto:") || src.includes("://") || /^[a-z][a-z0-9+.-]*:/i.test(src)) return false;
  const path = src.split(/[?#]/)[0]!;
  const name = path.split("/").pop() ?? "";
  const dot = name.lastIndexOf(".");
  return dot > 0 && dot < name.length - 1;
}

const extensionOf = (name: string) => { const i = name.lastIndexOf("."); return i <= 0 ? "" : name.slice(i + 1); };

/** MIME-Typ einer Endung (Swift `FileAssetStore.mime(for:)`). */
export function mimeFor(ext: string): string | undefined {
  switch (ext.toLowerCase()) {
    case "png": return "image/png";
    case "jpg": case "jpeg": return "image/jpeg";
    case "gif": return "image/gif";
    case "webp": return "image/webp";
    case "heic": return "image/heic";
    case "svg": return "image/svg+xml";
    case "pdf": return "application/pdf";
    case "mp4": case "m4v": return "video/mp4";
    case "mov": return "video/quicktime";
    case "mp3": return "audio/mpeg";
    case "m4a": return "audio/mp4";
    case "wav": return "audio/wav";
    case "txt": case "md": return "text/plain";
    case "csv": return "text/csv";
    case "zip": return "application/zip";
    default: return undefined;
  }
}

/** Swift `RecordIDs.make()`. */
export const makeRecordID = () => globalThis.crypto.randomUUID().toLowerCase();

const swiftNow = () => (Date.now() - 978_307_200_000) / 1000;

/** Platzhalter-Dateien, auf die ein Block zeigt. */
function pendingIDs(b: Block): string[] {
  const icon = b.props?.icon as { asset?: AssetRef } | string | undefined, cover = b.props?.cover as { asset?: { _0: AssetRef } } | undefined;
  const files = Object.values(b.values ?? {}).flatMap((v) => (v as { files?: { _0: FileValue[] } }).files?._0 ?? []);
  return [b.props?.asset?.id, typeof icon === "object" ? icon.asset?.id : undefined, cover?.asset?._0.id, ...files.map((f) => f.asset?.id)].flatMap((id) => id ?? []);
}

function isEmptyRichText(t: RichText | undefined): boolean {
  return t === undefined || (typeof t === "string" ? t.length === 0 : t.every((r) => !r.t));
}

/** Entfernt leere Felder so, wie Swift sie beim Kodieren weglässt (Text, Eigenschaften, Werte, `undefined`). */
export function cleanBlock(b: Block): Block {
  if (isEmptyRichText(b.text)) delete b.text;
  if (b.props) {
    for (const k of Object.keys(b.props)) if ((b.props as Record<string, unknown>)[k] === undefined) delete (b.props as Record<string, unknown>)[k];
    if (Object.keys(b.props).length === 0) delete b.props;
  }
  if (b.values) {
    for (const k of Object.keys(b.values)) if (b.values[k] === undefined) delete b.values[k];
    if (Object.keys(b.values).length === 0) delete b.values;
  }
  for (const k of ["createdBy", "updatedBy", "trashedAt"] as const) if (b[k] === undefined) delete b[k];
  return b;
}

export interface NewBlock {
  id: string;
  type: string;
  parent: string;
  sk?: string | undefined;
  text?: RichText | undefined;
  props?: BlockProps | undefined;
  values?: Record<string, PropertyValue> | undefined;
  createdAt?: number | undefined;
  createdBy?: string | null | undefined;
}

/** Ein Block wie Swift `Block(id:type:parent:sortKey:text:props:values:createdAt:createdBy:)`. */
export function makeBlock(x: NewBlock, now: number): Block {
  const createdAt = x.createdAt ?? now;
  const b: Block = { id: x.id, type: x.type as Block["type"], parent: x.parent, sk: x.sk ?? "", createdAt, updatedAt: createdAt };
  if (x.text !== undefined) b.text = x.text;
  if (x.props !== undefined) b.props = { ...x.props };
  if (x.values !== undefined) b.values = { ...x.values };
  if (x.createdBy != null) { b.createdBy = x.createdBy; b.updatedBy = x.createdBy; }
  return cleanBlock(b);
}

interface Pending { name: string; mime: string | undefined; data?: Uint8Array; load?: () => Uint8Array | undefined; size?: number }

/** `ImportBuilder` als reine Daten (`toWire`/`fromWire`). */
export interface ImportBuilderWire {
  blocks: Block[];
  databases: Database[];
  views: DatabaseView[];
  roots: string[];
  complete: string[];
  warnings: string[];
  notes: string[];
  pendingAssets: [string, Pending][];
  storedAssets: number;
  createdBy: string | null;
  present?: string[];
  guessedViews?: string[];
  provenLists?: ProvenList[];
  provenColumns?: string[];
  unnamed?: [string, string[]][];
  rowHeads?: RowHead[];
  loosePages?: string[];
  sourceGroups?: SourceGroup[];
  places?: ImportPlaces;
}

/**
 * Seite einer Zeile, deren Datenbank oder Spalten dem Export fehlen: die Eigenschaften am Anfang (Spalte, Wert), je ein Absatz „md-block“ ab 0,
 * und wie viele Absätze mit dieser Nummerierung die Seite hat.
 */
export interface RowHead { page: string; lines: [string, string][]; blocks: number }

/**
 * Eine Liste, die jede Zeile einer Datenbank nennt: `rows` zählt alle, auch leere und solche, die der Import nicht lesen konnte.
 * `byID`: jede mit ihrer Notion-ID (API). Ob sie etwas beweist, entscheidet `rowsToClear`.
 */
export interface ProvenList { database: string; rows: number; byID: boolean }

/** Datenbank mit mehreren Quellen: Block der Seite und ihre Quellen (ID, Name, Datenbank), die gezeigte zuerst. */
export interface SourceGroup { page: string; sources: { id: string; name: string; database: string }[] }

export interface ImportBuilderOptions {
  createdBy?: string | null | undefined;
  /** Zeit für neue Blöcke (Swift-Datum); Standard: jetzt. */
  now?: (() => number) | undefined;
}

export class ImportBuilder {
  readonly blocks: Block[] = [];
  private readonly index = new Map<string, number>();
  readonly databases: Database[] = [];
  private readonly dbIndex = new Map<string, number>();
  readonly views: DatabaseView[] = [];
  private readonly viewIndex = new Map<string, number>();
  /** Einträge der obersten Ebene in Reihenfolge; ihr Elternteil bestimmt `commitImport`. */
  readonly roots: string[] = [];
  warnings: string[] = [];
  notes: string[] = [];
  /** Container, deren ganzer Inhalt Teil dieses Imports ist (beim Reimport wird Veraltetes entfernt). */
  readonly complete = new Set<string>();
  /** Kennungen, die es in der Quelle noch gibt, obwohl dieser Import sie nicht schreibt: kein Aufräumen. */
  readonly present = new Set<string>();
  /** Verknüpfte Ansichten, deren Quelle nur über gleiche Zeilen gefunden wurde, nicht über eine Notion-ID. */
  readonly guessedViews = new Set<string>();
  /** Datenbanken, von denen dieser Import beweisbar jede Zeile kennt. Nur dort räumt er fehlende weg (`reimport-clear.ts`). */
  readonly provenLists = new Map<string, ProvenList>();
  /** Datenbanken, von denen er jede Spalte kennt: nur dort heißt eine fehlende, dass es sie nicht mehr gibt. */
  readonly provenColumns = new Set<string>();
  /** Zeile → Spalten, zu denen der Import für sie nichts sagt (nicht: die leer sind). Ihre Werte bleiben in Based. */
  readonly unnamed = new Map<string, ReadonlySet<string>>();
  /** Datenbanken mit mehreren Quellen; welche davon die Seite zeigt, kann wechseln. */
  readonly sourceGroups: SourceGroup[] = [];
  readonly rowHeads: RowHead[] = [];
  /** Zeilenseiten, die zu mehreren Tabellen gehören könnten und deshalb als eigene Seite kommen (`row-owner.ts`). */
  readonly loosePages = new Set<string>();
  private readonly lastKey = new Map<string, string>();
  /** Platzhalter-Asset-ID → Datei, die `resolveAssets` in den Asset-Speicher kopiert. */
  readonly pendingAssets = new Map<string, Pending>();
  /** Ziele zu Zeilen aus `warnings` und `notes`. */
  readonly places = new Map<string, ImportPlace[]>();
  private readonly assetByPath = new Map<string, AssetRef>();
  storedAssets = 0;
  createdBy: string | null;
  readonly now: () => number;

  constructor(opts: ImportBuilderOptions = {}) {
    this.createdBy = opts.createdBy === undefined ? "me" : opts.createdBy;
    this.now = opts.now ?? swiftNow;
  }

  get isEmpty() { return this.blocks.length === 0 && this.databases.length === 0; }

  // MARK: Blöcke

  contains(id: string) { return this.index.has(id); }
  block(id: string): Block | undefined { const i = this.index.get(id); return i === undefined ? undefined : this.blocks[i]; }

  update(id: string, f: (b: Block) => void) {
    const i = this.index.get(id);
    if (i === undefined) return;
    f(this.blocks[i]!);
    cleanBlock(this.blocks[i]!);
  }

  private nextKey(parent: string): string {
    const k = keyBetween(this.lastKey.get(parent), undefined);
    this.lastKey.set(parent, k);
    return k;
  }

  /** Fügt einen Block nach seinen Geschwistern an; `root`-Blöcke platziert `commitImport`. Gleiche ID ersetzt die frühere Kopie an ihrem Platz. */
  add(block: Block, root = false): string {
    const b = cleanBlock({ ...block });
    if (b.createdBy === undefined) {
      if (this.createdBy !== null) b.createdBy = this.createdBy;
      const ub = b.updatedBy ?? this.createdBy;
      if (ub !== null && ub !== undefined) b.updatedBy = ub; else delete b.updatedBy;
    }
    const i = this.index.get(b.id);
    if (i !== undefined) {
      if (b.parent === this.blocks[i]!.parent || root) b.sk = this.blocks[i]!.sk;
      else if (b.sk === "") b.sk = this.nextKey(b.parent);
      this.blocks[i] = b;
      return b.id;
    }
    if (root) {
      if (!this.roots.includes(b.id)) this.roots.push(b.id);
      if (b.sk === "") b.sk = "a0";
    } else if (b.sk === "") b.sk = this.nextKey(b.parent);
    this.index.set(b.id, this.blocks.length);
    this.blocks.push(b);
    return b.id;
  }

  /** Neuen Block vom Typ `type` unter `parent` anhängen. */
  append(type: string, parent: string, opts: { id?: string | undefined; text?: RichText | undefined; props?: BlockProps | undefined; values?: Record<string, PropertyValue> | undefined; createdAt?: number | undefined } = {}): string {
    const b = makeBlock({ id: opts.id ?? makeRecordID(), type, parent, sk: "", text: opts.text, props: opts.props, values: opts.values,
      createdAt: opts.createdAt, createdBy: this.createdBy }, this.now());
    return this.add(b);
  }

  /** Einen Container (Seite, Block, Datenbank) als vollständig importiert markieren (`b:<id>`, `d:<id>`). */
  markComplete(parent: string) { this.complete.add(parent); }
  /** Jede Zeile und jede Spalte dieser Datenbank steht in diesem Import. */
  markProven(list: ProvenList) { this.provenLists.set(list.database, list); this.provenColumns.add(list.database); }

  /** Verschiebt einen Block ans Ende eines anderen Elternteils. */
  reparent(id: string, parent: string) {
    const i = this.index.get(id);
    if (i === undefined) return;
    const b = this.blocks[i]!;
    b.parent = parent;
    b.sk = this.nextKey(parent);
    const r = this.roots.indexOf(id);
    if (r >= 0) this.roots.splice(r, 1);
  }

  // MARK: Datenbanken und Ansichten

  database(id: string): Database | undefined { const i = this.dbIndex.get(id); return i === undefined ? undefined : this.databases[i]; }

  addDatabase(d: Database) {
    const i = this.dbIndex.get(d.id);
    if (i !== undefined) { this.databases[i] = d; return; }
    this.dbIndex.set(d.id, this.databases.length);
    this.databases.push(d);
  }

  updateDatabase(id: string, f: (d: Database) => void) {
    const i = this.dbIndex.get(id);
    if (i !== undefined) f(this.databases[i]!);
  }

  view(id: string): DatabaseView | undefined { const i = this.viewIndex.get(id); return i === undefined ? undefined : this.views[i]; }

  addView(v: DatabaseView) {
    const i = this.viewIndex.get(v.id);
    if (i !== undefined) { this.views[i] = v; return; }
    this.viewIndex.set(v.id, this.views.length);
    this.views.push(v);
  }

  // MARK: Dateien

  /** Platzhalter für eine Datei (`key`: Pfad, damit dieselbe Datei nur einmal kopiert wird). */
  asset(key: string, data: Uint8Array, name: string, mime?: string): AssetRef {
    const known = this.assetByPath.get(key);
    if (known) return known;
    const ref: AssetRef = { id: "pending-" + makeRecordID(), name, size: data.length };
    const m = mime ?? mimeFor(extensionOf(name));
    if (m !== undefined) ref.mime = m;
    this.pendingAssets.set(ref.id, { name, mime: m, data });
    this.assetByPath.set(key, ref);
    return ref;
  }

  /** BSD-254: wie `asset`, aber die Bytes werden erst in `resolveAssets` gelesen. */
  assetLazy(key: string, size: number, load: () => Uint8Array | undefined, name: string, mime?: string): AssetRef {
    const known = this.assetByPath.get(key);
    if (known) return known;
    const ref: AssetRef = { id: "pending-" + makeRecordID(), name, size };
    const m = mime ?? mimeFor(extensionOf(name));
    if (m !== undefined) ref.mime = m;
    this.pendingAssets.set(ref.id, { name, mime: m, load, size });
    this.assetByPath.set(key, ref);
    return ref;
  }

  /** Zu einer Zeile des Berichts ein Ziel merken. */
  point(text: string, ...to: ImportPlace[]) { this.places.set(text, [...(this.places.get(text) ?? []), ...to]); }

  /** Kopiert die Dateien in den Asset-Speicher und ersetzt alle Platzhalter. Ohne Speicher entfallen die Verweise. */
  resolveAssets(sink: AssetSink | undefined): number {
    if (this.pendingAssets.size === 0) return 0;
    const map = new Map<string, AssetRef>(), failed = new Map<string, string>();
    if (sink) {
      for (const [id, f] of this.pendingAssets) {
        try {
          // BSD-283: lazy Dateien liest der Sammler selbst, wenn er sie ablegen kann (Gegendruck im Import-Worker).
          const ref = f.data === undefined && f.load
            ? importAssetFrom(sink, { size: f.size ?? 0, load: f.load }, f.name, f.mime)
            : f.data !== undefined ? sink.importData(f.data, f.name, f.mime) : undefined;
          if (ref === undefined) throw new Error("unreadable");
          map.set(id, ref);
        } catch (e) {
          const text = e instanceof AssetRejected ? e.message : `Couldn't copy file ${f.name}`;
          this.warnings.push(text);
          failed.set(id, text);
        }
      }
    }
    const fix = (a: AssetRef | undefined) => (a === undefined || !a.id.startsWith("pending-") ? a : map.get(a.id));
    for (const b of this.blocks) {
      const p = b.props;
      if (failed.size > 0) for (const id of pendingIDs(b)) { const text = failed.get(id); if (text !== undefined) this.point(text, { kind: "block", id: b.id, title: "" }); }
      if (p) {
        if (p.asset && p.asset.id.startsWith("pending-")) {
          const r = fix(p.asset);
          if (r) p.asset = r; else delete p.asset;
        }
        const icon = p.icon as { asset?: AssetRef } | string | undefined;
        if (icon && typeof icon === "object" && icon.asset) {
          const r = fix(icon.asset);
          if (r) p.icon = { asset: r }; else delete p.icon;
        }
        const cover = p.cover as { asset?: { _0: AssetRef } } | undefined;
        if (cover && cover.asset) {
          const r = fix(cover.asset._0);
          if (r) p.cover = { asset: { _0: r } }; else delete p.cover;
        }
      }
      for (const [k, v] of Object.entries(b.values ?? {})) {
        const files = (v as { files?: { _0: FileValue[] } }).files?._0;
        if (files && files.some((f) => f.asset?.id.startsWith("pending-"))) {
          b.values![k] = { files: { _0: files.map((f) => {
            if (!f.asset?.id.startsWith("pending-")) return f;
            const r = map.get(f.asset.id);
            const out: FileValue = { name: f.name };
            if (r) out.asset = r;
            if (f.url !== undefined) out.url = f.url;
            return out;
          }) } } as PropertyValue;
        }
      }
      cleanBlock(b);
    }
    this.pendingAssets.clear();
    this.assetByPath.clear();
    this.storedAssets += map.size;
    return map.size;
  }

  // MARK: Zwischen Workern

  /** Strukturiert klonbarer Stand (z. B. Vorbereitung in einem Import-Worker, Schreiben im Store-Worker). */
  toWire(): ImportBuilderWire {
    return {
      blocks: this.blocks, databases: this.databases, views: this.views, roots: this.roots, complete: [...this.complete],
      warnings: this.warnings, notes: this.notes, pendingAssets: [...this.pendingAssets].map(([id, f]): [string, Pending] => [id, { name: f.name, mime: f.mime, data: f.data ?? f.load?.() ?? new Uint8Array(0) }]), storedAssets: this.storedAssets, createdBy: this.createdBy,
      present: [...this.present], guessedViews: [...this.guessedViews], provenLists: [...this.provenLists.values()], provenColumns: [...this.provenColumns], unnamed: [...this.unnamed].map(([id, c]): [string, string[]] => [id, [...c]]), sourceGroups: this.sourceGroups, rowHeads: this.rowHeads, loosePages: [...this.loosePages],
      ...(this.places.size > 0 ? { places: Object.fromEntries(this.places) } : {}),
    };
  }

  /** Gegenstück zu `toWire` (Reihenfolge, Wurzeln und Platzhalter-Dateien bleiben). */
  static fromWire(w: ImportBuilderWire, opts: ImportBuilderOptions = {}): ImportBuilder {
    const b = new ImportBuilder({ ...opts, createdBy: w.createdBy });
    for (const x of w.blocks) { b.index.set(x.id, b.blocks.length); b.blocks.push(x); }
    for (const d of w.databases) { b.dbIndex.set(d.id, b.databases.length); b.databases.push(d); }
    for (const v of w.views) { b.viewIndex.set(v.id, b.views.length); b.views.push(v); }
    b.roots.push(...w.roots);
    for (const c of w.complete) b.complete.add(c);
    b.warnings = [...w.warnings];
    b.notes = [...w.notes];
    for (const [id, p] of w.pendingAssets) b.pendingAssets.set(id, p);
    b.storedAssets = w.storedAssets;
    for (const id of w.present ?? []) b.present.add(id);
    for (const id of w.guessedViews ?? []) b.guessedViews.add(id);
    for (const list of w.provenLists ?? []) b.provenLists.set(list.database, list);
    for (const id of w.provenColumns ?? []) b.provenColumns.add(id);
    b.rowHeads.push(...(w.rowHeads ?? []));
    for (const id of w.loosePages ?? []) b.loosePages.add(id);
    for (const [id, columns] of w.unnamed ?? []) b.unnamed.set(id, new Set(columns));
    b.sourceGroups.push(...(w.sourceGroups ?? []));
    for (const [text, to] of Object.entries(w.places ?? {})) b.places.set(text, to);
    return b;
  }

  // MARK: Bericht

  report(): ImportReport {
    const r = emptyReport();
    const dbIDs = new Set(this.databases.map((d) => d.id));
    for (const b of this.blocks) {
      if (b.type !== "page" || b.props?.isTemplate === true) continue;
      if (b.parent.startsWith("d:") && dbIDs.has(b.parent.slice(2))) r.rows += 1; else r.pages += 1;
    }
    r.databases = this.databases.length;
    r.warnings = [...this.notes, ...this.warnings];
    r.rootIDs = [...this.roots];
    if (this.places.size > 0) r.places = Object.fromEntries(this.places);
    return r;
  }
}

// MARK: Schreiben (Swift `WorkspaceStore.commitImport`)

function parentExists(store: WorkspaceStore, p: string): boolean {
  if (p === "w") return true;
  if (p.startsWith("b:")) { const b = store.blocks.get(p.slice(2)); return b !== undefined && b.trashedAt === undefined; }
  return store.databases.has(p.slice(2));
}

function viewIDsForBlock(store: WorkspaceStore, id: string): string[] {
  return [...store.views.values()].filter((v) => v.blockID === id).map((v) => v.id);
}

function containingPage(store: WorkspaceStore, id: string): string | undefined {
  let cur = store.blocks.get(id);
  for (let n = 0; cur && n < 1000; n++) {
    if (isPageLike(cur)) return cur.id;
    if (!cur.parent.startsWith("b:")) return undefined;
    cur = store.blocks.get(cur.parent.slice(2));
  }
  return undefined;
}

/** Block mit Inhalt löschen (Ansichten und eigene Datenbanken mit). */
function removeSubtree(store: WorkspaceStore, id: string, tx: Tx) {
  for (const d of [id, ...store.descendants(id)]) {
    const b = store.blocks.get(d);
    if (b) {
      for (const v of viewIDsForBlock(store, d)) tx.remove(keyOf("view", v));
      const db = b.props?.databaseID;
      if (db !== undefined && store.databases.get(db)?.blockID === d) tx.remove(keyOf("database", db));
    }
    tx.remove(keyOf("block", d));
  }
}

/** Ein Block geht: Seiten und Datenbanken darin ziehen ans Ende der Seite, in der er stand. Nennt die verschobenen. */
function moveNestedPagesOut(store: WorkspaceStore, id: string, tx: Tx): string[] {
  const moved = nestedPages(store, id);
  if (moved.length === 0) return [];
  const parent = store.blocks.get(id)?.parent ?? "w", page = parent.startsWith("b:") ? containingPage(store, parent.slice(2)) : undefined;
  const host = page !== undefined ? "b:" + page : parent.startsWith("d:") ? parent : "w";
  const last = store.children(host).map((c) => store.blocks.get(c)?.sk).filter((s): s is string => s !== undefined).reduce<string | undefined>((a, b) => (a === undefined || b > a ? b : a), undefined);
  const keys = keysBetween(moved.length, last, undefined);
  moved.forEach((x, i) => tx.update(x, (b) => {
    b.parent = host;
    b.sk = keys[i]!;
    if (host === "w" && b.type === "databaseInline") b.type = "databasePage";
  }));
  return moved;
}

/** So viele Titel nennt eine Zeile des Berichts, jeden höchstens so lang. */
const MAX_REPORT_TITLES = 20, MAX_TITLE_LENGTH = 80;
const quoted = (text: string) => `“${text.length > MAX_TITLE_LENGTH ? text.slice(0, MAX_TITLE_LENGTH) + "…" : text}”`;
function titleInReport(store: WorkspaceStore, id: string): string {
  const b = store.blocks.get(id), db = b?.props?.databaseID;
  return quoted(plainText(b?.text) || (db === undefined ? "" : plainText(store.databases.get(db)?.title)) || "Untitled");
}
const listTitles = (titles: readonly string[]) => titles.slice(0, MAX_REPORT_TITLES).join(", ") + (titles.length > MAX_REPORT_TITLES ? ` and ${titles.length - MAX_REPORT_TITLES} more` : "") + ".";

/** So viele Ziele nennt eine Zeile des Berichts höchstens. */
const MAX_REPORT_PLACES = 50;

/**
 * Schreibt einen `ImportBuilder` in einer rückgängig machbaren Transaktion. Vorhandene Records (gleiche ID) werden an
 * Ort und Stelle aktualisiert; Veraltetes wird entfernt, veraltete Seiten und Zeilen kommen in den Papierkorb. Neue
 * Wurzeln werden an `parent` angehängt. Reimport-Schutz (BSD-32): jeder importierte Block merkt sich einen
 * Fingerabdruck; in Based geänderte oder hinzugefügte Blöcke bleiben. Für Spalten und Ansichten: `reimport-merge.ts`.
 */
export function commitImport(store: WorkspaceStore, builder: ImportBuilder, parent = "w", name = "Import",
                             /** BSD-611: Sortierschlüssel für neue Wurzeln (Markdown-Weg: Reihenfolge der gewählten Quellen). */
                             rootSortKey?: (id: string) => string | undefined): ImportReport {
  const report = builder.report();
  const roots = new Set(builder.roots);
  const importedIDs = new Set(builder.blocks.map((b) => b.id));
  let reimported = 0;
  /** Was bleibt, wie es in Based steht: Ziele der Hinweise im Bericht. */
  const keptLocal: string[] = [], keptAdded: string[] = [], keptPlace: string[] = [], absent: string[] = [], trashedRows: string[] = [], removedBlocks: string[] = [], restored: string[] = [];
  const tables = keptTables(store, builder);
  const clear = rowsToClear(store, builder);
  let keptChanges: KeptCount | undefined, keptAdditions: KeptCount | undefined;
  let lostFormats: readonly LostFormat[] = [], lostValues: readonly LostValue[] = [];
  store.transact(name, (tx) => {
    tx.preserveTimestamps = true;
    const now = store.now();
    const kids = store.children(parent);
    let rootKey: string | undefined = kids.length ? store.blocks.get(kids[kids.length - 1]!)?.sk : undefined;
    // Datenbanken und Ansichten zuerst, damit Blöcke auf sie zeigen können; Eigenes und Geändertes bleibt.
    const databases = reimportDatabases(store, tx, builder, clear, tables);
    const written: string[] = [], keptLines: Block[] = [];
    // In Based gelöschte Vorlagen bleiben gelöscht, mit ihrem Inhalt (Eltern stehen vor ihren Kindern).
    const skipped = new Set(databases.droppedTemplates);
    for (const src of builder.blocks) {
      if (tables.has(src.id)) continue;
      if (skipped.has(src.id) || (src.parent.startsWith("b:") && skipped.has(src.parent.slice(2)))) { skipped.add(src.id); continue; }
      const b = structuredClone(src);
      const existing = store.blocks.get(b.id);
      // Diesmal nicht lesbar (nicht mehr geteilt): Der Platzhalter ersetzt keine vorhandene Datenbank.
      if (existing?.props?.databaseID !== undefined && b.props?.databaseID === undefined) continue;
      if (existing) reimported += 1;
      // BSD-32: seit dem letzten Import in Based geändert → die lokale Fassung gewinnt.
      if (existing && existing.trashedAt === undefined && blockChanged(existing)) {
        keptLocal.push(b.id);
        databases.keepContainer(b.id);
        // Woran der nächste Import die Zeile erkennt, trägt auch eine geänderte (`reimport-rows.ts`).
        const marks = Object.fromEntries([IMPORT_SOURCE_KEY, IMPORT_FINGERPRINT_KEY].flatMap((k) => { const v = (b as Record<string, unknown>)[k]; return v === undefined ? [] : [[k, v]]; }));
        if (Object.keys(marks).length > 0) tx.update(b.id, (x) => { Object.assign(x, marks); });
        continue;
      }
      if (existing && staysInDatabase(store, builder, b, existing)) {
        b.parent = existing.parent;
        b.sk = existing.sk;
        const inPlace = valuesInPlace(store, builder, src, existing);
        b.values = inPlace.values;
        for (const [name, text] of inPlace.lines) keptLines.push(makeBlock({ id: derivedID(b.id, "md-head", name), type: "text", parent: "b:" + b.id, sk: "", text: `${name}: ${text}` }, now));
        keptPlace.push(b.id);
      } else if (roots.has(b.id)) {
        if (existing && existing.trashedAt === undefined && parentExists(store, existing.parent)) {
          b.parent = existing.parent;
          b.sk = existing.sk;
        } else {
          b.parent = parent;
          const given = rootSortKey?.(b.id);
          if (given !== undefined) b.sk = given;
          else {
            rootKey = keyBetween(rootKey, undefined);
            b.sk = rootKey;
          }
        }
      }
      if (b.createdBy === undefined && store.userID !== null) b.createdBy = store.userID;
      if (b.updatedBy === undefined && b.createdBy !== undefined) b.updatedBy = b.createdBy;
      if (existing?.trashedAt !== undefined) restored.push(b.id);
      delete b.trashedAt;
      databases.prepare(b, existing);
      tx.put({ kind: "block", data: cleanBlock(b) });
      written.push(b.id);
    }
    // Reimport: was in der Quelle fehlt. Seiten und Datenbanken bleiben immer: ein Export kann unvollständig sein. Weg geht
    // nur, was der Import selbst geschrieben hat, seitdem niemand geändert hat (BSD-32) und dessen Liste die Quelle
    // vollständig nennt: Blöcke einer Seite, die sie enthält, und Zeilen nach der Regel in `reimport-clear.ts`.
    if (reimported > 0) {
      for (const p of builder.complete) {
        if (p !== "w" && !p.startsWith("b:") && !p.startsWith("d:")) continue;
        for (const cid of [...store.children(p)]) {
          if (importedIDs.has(cid) || builder.present.has(cid)) continue;
          const c = store.blocks.get(cid);
          // Eine fehlende Vorlage kann auch nur nicht mehr lesbar sein: sie bleibt, wie eigene.
          if (!c || c.trashedAt !== undefined || c.props?.isTemplate === true) continue;
          if (!wasImported(store, cid)) { keptAdded.push(cid); continue; }
          if (p.startsWith("d:")) {
            // In Based geändert, auch nur im Inhalt: bleibt stehen und zählt im Bericht.
            if (!isUnchangedImport(store, cid)) { keptLocal.push(cid); absent.push(cid); continue; }
            if (!clear.has(cid)) { absent.push(cid); continue; }
            tx.update(cid, (x) => { x.trashedAt = now; });
            trashedRows.push(cid);
          } else if (isTrashable(store, c)) absent.push(cid);
          else if (!isUnchangedImport(store, cid)) keptLocal.push(cid);
          else {
            absent.push(...moveNestedPagesOut(store, cid, tx).filter((id) => !importedIDs.has(id)));
            removedBlocks.push(cid);
            removeSubtree(store, cid, tx);
          }
        }
      }
    }
    for (const line of keptLines) {
      if (store.blocks.has(line.id)) continue;
      tx.put({ kind: "block", data: { ...line, sk: keyBetween(undefined, store.blocks.get(store.children(line.parent)[0] ?? "")?.sk) } });
      written.push(line.id);
    }
    databases.convertRows(written);
    // Fingerabdruck dessen, was der Import geschrieben hat, so wie es gespeichert ist.
    for (const id of written) {
      if (!store.blocks.has(id)) continue;
      tx.update(id, (x) => { (x as Record<string, unknown>)[IMPORT_FINGERPRINT_KEY] = importedBlockFingerprint(x); });
    }
    keptChanges = databases.changed;
    keptAdditions = databases.added;
    lostFormats = databases.lostFormats;
    lostValues = databases.lostValues;
  });
  report.rootIDs = [...builder.roots];
  report.keptLocalChanges = keptLocal.length + (keptChanges ? keptTotal(keptChanges) : 0);
  report.keptLocalAdditions = keptAdded.length + (keptAdditions ? keptTotal(keptAdditions) : 0);
  const note = (line: string, places: readonly ImportPlace[]) => {
    report.warnings.unshift(line);
    report.places = { ...report.places, [line]: places.slice(0, MAX_REPORT_PLACES) };
  };
  const tell = (ids: readonly string[], text: (n: number) => string) => {
    if (ids.length > 0) note(text(ids.length), ids.map((id) => ({ kind: "block", id, title: "" })));
  };
  if (keptAdditions && keptTotal(keptAdditions) > 0) report.warnings.unshift(`Kept ${keptText(keptAdditions)} that ${keptTotal(keptAdditions) === 1 ? "is" : "are"} only in Based (not in the source).`);
  if (keptChanges && keptTotal(keptChanges) > 0) report.warnings.unshift(`Kept the Based version of ${keptText(keptChanges)} (different from the source).`);
  tell(keptAdded, (n) => `Kept ${n} block${n === 1 ? "" : "s"} added in Based (not in the source).`);
  tell(keptLocal, (n) => `Kept ${n} block${n === 1 ? "" : "s"} changed in Based since the last import (not overwritten).`);
  tell([...tables], (n) => `Kept ${n} table${n === 1 ? "" : "s"} where this export shows another database: nothing proves that ${n === 1 ? "its" : "their"} rows are the same ones.`);
  const titles = (ids: readonly string[]) => listTitles(ids.map((id) => titleInReport(store, id)));
  tell(keptPlace, (n) => `Kept ${n} row${n === 1 ? "" : "s"} in ${n === 1 ? "its" : "their"} database, with all values there: this export has the page${n === 1 ? "" : "s"}, but not the complete database ${n === 1 ? "it belongs" : "they belong"} to.`);
  tell(trashedRows, (n) => `Moved ${n} unchanged row${n === 1 ? "" : "s"} to the Trash because all rows in the complete list of ${n === 1 ? "its" : "their"} database are there without ${n === 1 ? "it" : "them"}: ${titles(trashedRows)}`);
  tell(absent, (n) => `Not in this export, kept: ${n} page${n === 1 ? "" : "s"}, row${n === 1 ? "" : "s"} or database${n === 1 ? "" : "s"}: ${titles(absent)}`);
  tell(restored, (n) => `Restored from the Trash because this export has ${n === 1 ? "it" : "them"}: ${n} page${n === 1 ? "" : "s"}, row${n === 1 ? "" : "s"} or database${n === 1 ? "" : "s"}: ${titles(restored)}`);
  if (lostFormats.length > 0) {
    const label = (type: string) => PROPERTY_TYPE_LABELS[type] ?? type;
    const columns = lostFormats.map((c) => `${quoted(`${plainText(store.databases.get(c.databaseID)?.title) || "Untitled"} / ${c.name}`)} (${label(c.from)} → ${label(c.to)})`);
    note(`Dropped the number or date format chosen in Based for ${lostFormats.length} column${lostFormats.length === 1 ? "" : "s"} that changed type in the source: ${listTitles(columns)}`,
      lostFormats.map(({ id, databaseID }) => ({ kind: "column", id, databaseID, title: "" })));
  }
  if (lostValues.length > 0) {
    const values = lostValues.map((v) => `${titleInReport(store, v.row)} (${v.column}: ${quoted(v.text)})`);
    note(`Left out ${lostValues.length} value${lostValues.length === 1 ? "" : "s"} that ${lostValues.length === 1 ? "does" : "do"} not fully fit the type of the column in Based: ${listTitles(values)}`,
      [...new Set(lostValues.map((v) => v.row))].map((id) => ({ kind: "block", id, title: "" })));
  }
  if (removedBlocks.length > 0) report.warnings.unshift(`Removed ${removedBlocks.length} unchanged block${removedBlocks.length === 1 ? "" : "s"} from an earlier import because ${removedBlocks.length === 1 ? "its page" : "their pages"} no longer ${removedBlocks.length === 1 ? "has it" : "have them"}.`);
  if (reimported > 0) report.warnings.unshift(`Updated ${reimported - keptLocal.length} existing blocks from an earlier import.`);
  return report;
}
