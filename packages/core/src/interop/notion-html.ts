// Notion-„HTML“-Export (entpacktes ZIP, Ordner oder einzelne .html-Dateien) mit voller Treue einlesen.
// Port von Swift BasedCore Interop/NotionHTMLImport.swift. Clean-Room: nur das öffentlich dokumentierte Exportformat.
//
// Anders als der Markdown-Export trägt der HTML-Export Block-IDs, Farben, Callout-Icons, Toggles und Toggle-
// Überschriften, Spaltenbreiten, Bildunterschriften, Bildgrößen, Seiten-Icons/-Cover/-Schriften, typisierte
// Datenbank-Properties (Zeilenseiten nennen jede Property mit Typ) und Auswahlfarben. Alles wird auf eigene Blöcke
// abgebildet; Markup ohne Gegenstück bleibt als HTML-Block (Code-Block mit Vorschau) erhalten.
//
// Statt des Dateisystems liest der Port aus einem `ImportFiles`-Baum; Fortschritt und Abbruch für einen Worker.
import type { Block, BlockProps, Database, DatabaseView, PropertySchema, PropertyValue, RichText } from "../model/records.js";
import { parseDate, parseSwiftDouble } from "../query/value.js";
import { FIRST_KEY } from "../sortkeys.js";
import { ZERO_STAMP } from "../hlc.js";
import { firstGrapheme } from "../graphemes.js";
import { type AssetRef, type ImportBuilder, looksLikeLocalFile, makeBlock } from "./builder.js";
import { notionColor } from "./clipboard.js";
import { ENUMS } from "../model/enums.js";
import { basename, comparePaths, dirname, extname, type ImportFiles, joinPath, normalizePath, stripExtension } from "./files.js";
import { collapse, decodeEntities, HTMLNode, parseHTML, trimSpaces, trimWS, urlScheme } from "./html.js";
import { derivedID, notionIDInFileName, notionIDInName, notionUUID, removingPercentEncoding } from "./importids.js";
import { decodeCSV } from "./markdown.js";
import { csvCell, rowsOnlyInCSV } from "./csv-rows.js";
import { listsEveryRow } from "./row-files.js";
import { inferCSVType, plainCommas } from "./notion-import.js";
import { plainMentions } from "./notion-markdown-layout.js";
import { notionPageLink } from "./notion-api/client.js";
import { normalize, PLAIN, plain, slice, toRichText, isAtomic, type Marks, type Run } from "./runs.js";
import { exactTitle, groupBy, MAX_NAMESAKES, plainTitle } from "./row-titles.js";
import { ownerOf } from "./row-owner.js";
import { comparedKind, differs, written, type Place } from "./same-value.js";
import { ImportCancelled } from "./zip.js";

const TITLE_PROPERTY_ID = "title";
/** Steht in `rowSource` bei einer Zeilenseite, die zu mehreren Datenbanken gehören könnte. */
const NO_SOURCE = "";

// MARK: Hilfen

/** „Project Plan 1a2b…(32 hex)“ → „Project Plan“ (Swift `NotionImporter.cleanTitle`). */
export function cleanTitle(name: string): string {
  let base = name;
  for (const ext of [".md", ".csv", ".markdown", ".txt"]) if (base.toLowerCase().endsWith(ext)) { base = base.slice(0, -ext.length); break; }
  if (base.endsWith("_all")) base = base.slice(0, -4);
  return trimSpaces(base.replace(/\s+[0-9a-f]{32}$/i, ""));
}

/** Erstes Zeichen als Emoji-Icon, wenn es kein Markup ist (Swift `PageIcon.importedEmoji`, BSD-35). */
export function importedEmoji(raw: string): string | undefined {
  const t = trimWS(raw);
  const first = firstGrapheme(t);
  if (first === undefined || first.includes("<") || first.includes(">") || first.includes("&")) return undefined;
  return first;
}

/** Leerraum an den Text-Enden entfernen (Swift `RichText.trimmed()`). */
export function trimRuns(runs: Run[]): Run[] {
  const out = runs.map((r) => ({ ...r }));
  while (out.length > 0 && !isAtomic(out[0]!)) {
    const t = out[0]!.t.replace(/^[ \n\t]+/, "");
    if (t === "") out.shift(); else { out[0]!.t = t; break; }
  }
  while (out.length > 0 && !isAtomic(out[out.length - 1]!)) {
    const t = out[out.length - 1]!.t.replace(/[ \n\t]+$/, "");
    if (t === "") out.pop(); else { out[out.length - 1]!.t = t; break; }
  }
  return out;
}

const runsLen = (runs: Run[]) => runs.reduce((n, r) => n + r.t.length, 0);
const isEmptyRuns = (runs: Run[]) => runsLen(runs) === 0;

/** Swift `RichText.applying(0, length) { … }` über alle Läufe. */
export function applyMarks(runs: Run[], f: (m: Marks) => void): Run[] {
  const len = runsLen(runs);
  if (len === 0) return runs;
  return normalize(slice(runs, 0, len).map((r) => { const m = { ...r.m }; f(m); return { ...r, m }; }));
}

const textRuns = (s: string): Run[] => (s ? [{ t: s, m: PLAIN }] : []);

/** Swift `URL(string:)?.host` (nur absolute URLs). */
function urlHost(href: string): string | undefined {
  try { return new URL(href).host.toLowerCase().replace(/:\d+$/, ""); } catch { return undefined; }
}
function urlPath(href: string): string | undefined {
  try { return new URL(href).pathname; } catch { return undefined; }
}
/** Adresse, auf die ein Link zeigen kann (kein Skript, keine eingebetteten Daten). */
const isAddress = (href: string) => !["javascript", "vbscript", "data"].includes(urlScheme(href) ?? "");
/** Endung eines Links ohne Query/Fragment (Swift `URL(string:)?.pathExtension ?? NSString.pathExtension`). */
function linkExtension(href: string): string {
  if (/\s/.test(href)) return extname(href).toLowerCase();
  const i = href.search(/[?#]/);
  const path = i >= 0 ? href.slice(0, i) : href;
  const abs = path.includes("://") ? (urlPath(path) ?? path) : path;
  return extname(abs).toLowerCase();
}

function base64Decode(s: string): Uint8Array | undefined {
  const clean = s.replace(/[^A-Za-z0-9+/=]/g, "");
  try {
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return undefined;
  }
}

const caseInsensitiveEqual = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "accent" }) === 0 && a.toLowerCase() === b.toLowerCase();
const propertyNamed = (db: { properties: PropertySchema[] }, name: string) => db.properties.find((p) => caseInsensitiveEqual(p.name, name));
/** Option genau so geschrieben, sonst ohne Groß und Klein („Lab“ und „lab“ sind in Notion zwei Optionen). */
const optionNamed = (p: PropertySchema, name: string) => p.options?.find((o) => o.name === name) ?? p.options?.find((o) => caseInsensitiveEqual(o.name, name));

const enumValue = <T>(kind: string, v: T): PropertyValue => ({ [kind]: { _0: v } }) as PropertyValue;

/** Kennung eines Dateibaums: zwei zusammen importierte Exporte können verschiedene Dateien unter demselben Pfad haben. */
const sourceKeys = new WeakMap<ImportFiles, string>();
let sourceCount = 0;
function sourceKey(files: ImportFiles): string {
  let k = sourceKeys.get(files);
  if (k === undefined) sourceKeys.set(files, (k = `${(sourceCount += 1)}:`));
  return k;
}

// MARK: Importer

interface Ctx {
  /** Ordner der aktuellen .html-Datei (Links sind relativ dazu). */
  dir: string;
  file: string;
  pageID: string;
  counter: number;
  /** Notion-Markup (pre-wrap) statt allgemeinem HTML (Leerraum fällt zusammen). */
  notion: boolean;
  /** Prüfung Pass 37: HTML-Export von Based (Überschriften eine Ebene tiefer, Klassen color-*, todo, equation). */
  based?: boolean;
  /** Bisher gelesene Spalten eines Based-Exports. */
  columns?: number;
  /** Inhalt der Seite, in dem nach weiteren Tabellen derselben Datenbank gesucht wird. */
  body?: HTMLNode | undefined;
  /** BSD-260 Teil 11: Klassen-Regeln aus `<style>` (Google Docs: `.c3{font-weight:700}`), nur allgemeines HTML. */
  classCSS?: Map<string, Map<string, string>>;
  /** `<style>` der Datei (allgemeines HTML): kommt mit in HTML-Blöcke aus dem Rückfall, sonst fehlt ihr Layout. */
  styleText?: string;
}

/**
 * BSD-260 Teil 11: einfache Klassen-Regeln (`.name{prop:value;…}`, auch in Listen `.a,.b{…}`) aus `<style>`-Blöcken.
 * Mehr braucht es für Google-Docs-Exporte nicht (Fett, Kursiv, Unterstrichen, Durchgestrichen stehen in Klassen).
 */
export function classRules(css: string): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const m of text.matchAll(/([^{}@]+)\{([^{}]*)\}/g)) {
    const decls = new Map<string, string>();
    for (const d of m[2]!.split(";")) {
      const i = d.indexOf(":");
      if (i > 0) decls.set(d.slice(0, i).trim().toLowerCase(), d.slice(i + 1).trim().toLowerCase());
    }
    if (decls.size === 0) continue;
    for (const sel of m[1]!.split(",")) {
      const c = /^\s*(?:[a-z0-9]+)?\.([\w-]+)\s*$/i.exec(sel);
      if (!c) continue;
      const cur = out.get(c[1]!) ?? new Map<string, string>();
      for (const [k, v] of decls) cur.set(k, v);
      out.set(c[1]!, cur);
    }
  }
  return out;
}

/** BSD-260 Teil 11: Google Docs verpackt Links als `https://www.google.com/url?q=<Ziel>&sa=…` – das Ziel zählt. */
export function unwrapRedirect(href: string): string {
  try {
    const u = new URL(href);
    if (/^(www\.)?google\.[a-z.]+$/.test(u.hostname) && u.pathname === "/url") {
      const q = u.searchParams.get("q");
      if (q && /^(https?|mailto):/i.test(q)) return q;
    }
  } catch { /* keine absolute URL */ }
  return href;
}

/** Stil eines Elements: Klassen-Regeln, darüber der Inline-Stil. */
function cssOf(n: HTMLNode, ctx: Ctx, prop: string): string | undefined {
  const inline = n.style(prop)?.toLowerCase();
  if (inline !== undefined) return inline;
  let v: string | undefined;
  if (ctx.classCSS) for (const c of n.classList) { const x = ctx.classCSS.get(c)?.get(prop); if (x !== undefined) v = x; }
  return v;
}

/** BSD-260 Teil 11: Fett/Kursiv/Unterstrichen/Durchgestrichen aus CSS (allgemeines HTML, z. B. Google Docs). */
function applyCSSMarks(n: HTMLNode, ctx: Ctx, m: Marks) {
  const fw = cssOf(n, ctx, "font-weight");
  if (fw !== undefined) {
    const num = Number(fw);
    if (fw === "bold" || fw === "bolder" || (Number.isFinite(num) && num >= 600)) m.b = true;
    else if (fw === "normal" || fw === "lighter" || (Number.isFinite(num) && num < 600)) delete m.b;
  }
  const fs = cssOf(n, ctx, "font-style");
  if (fs === "italic" || fs === "oblique") m.i = true; else if (fs === "normal") delete m.i;
  const td = cssOf(n, ctx, "text-decoration") ?? cssOf(n, ctx, "text-decoration-line");
  if (td !== undefined) {
    if (td.includes("underline")) m.u = true;
    if (td.includes("line-through")) m.s = true;
  }
}

const BASED_COLORS = new Set<string>(ENUMS.TColor);

const newCtx = (dir: string, file: string, pageID: string): Ctx => ({ dir, file, pageID, counter: 0, notion: true });

interface LinkedCandidate { blockID: string; folder: string | undefined; csv: CSVTwin | undefined; table: HTMLNode; dir: string; title: Run[]; parent: string; inline: boolean }
interface Column { name: string; hint: string | undefined; cellClass?: string | undefined; rowType: Map<string, number> }
interface RowSource {
  id: string;
  title: Run[];
  cells: Map<string, HTMLNode>;
  cellDirs: Map<string, string>;
  file: string | undefined;
  doc: HTMLNode | undefined;
  icon: BlockProps["icon"] | undefined;
}

const INLINE_TAGS = new Set(["", "a", "span", "strong", "b", "em", "i", "u", "s", "del", "strike", "code", "mark", "sub", "sup",
  "small", "big", "time", "br", "abbr", "cite", "kbd", "q", "label", "font", "wbr"]);
/**
 * BSD-260 Teil 10: Apple Notes (und Google Docs) schreiben den Titel als erste Zeile in den Text. Ist das erste
 * Element nur Text und gleich dem Seitentitel, fällt es weg – sonst stünde der Titel doppelt da.
 */
function withoutTitleLine(nodes: HTMLNode[], title: string): HTMLNode[] {
  const want = trimWS(title);
  if (!want) return nodes;
  const i = nodes.findIndex((n) => n.tag !== "" ? n.textContent.trim() !== "" || n.first((x) => MEDIA_TAGS.has(x.tag)) !== undefined : n.text.trim() !== "");
  const first = nodes[i];
  if (!first || first.tag === "" || first.first((x) => MEDIA_TAGS.has(x.tag)) !== undefined) return nodes;
  return trimWS(first.textContent) === want ? nodes.filter((_, j) => j !== i) : nodes;
}
const MEDIA_TAGS = new Set(["img", "video", "audio", "iframe", "table", "object", "embed", "svg", "picture"]);

const SKIP_TAGS = new Set(["style", "script", "meta", "link", "title", "head", "noscript", "template"]);
const VIDEO_HOSTS = ["youtube.com", "youtu.be", "vimeo.com", "loom.com"];
const VIDEO_EXT = new Set(["mp4", "mov", "m4v", "webm", "avi", "mkv"]);
const AUDIO_EXT = new Set(["mp3", "m4a", "wav", "ogg", "aac", "flac"]);
const IMAGE_EXT = new Set(["png", "jpg", "jpeg", "gif", "webp", "heic", "svg", "bmp", "tiff"]);

const isHTMLFile = (p: string) => ["html", "htm"].includes(extname(p).toLowerCase());
/** Obergrenze für eine HTML-Datei als HTML-Block (wie `placeHTMLFile`, HTML_FILE_MAX_CHARS). */
const HTML_BLOCK_MAX_CHARS = 2_000_000;
/** Seite aus Notions oder Based' HTML-Export (keine Anlage)? Nur der Anfang zählt. */
const isPageHTML = (head: string) => NotionHTMLImporter.isNotionHTML(head) || BASED_PAGE.test(head);
const BASED_PAGE = /<meta[^>]+name=["']generator["'][^>]+content=["']Based["']/i;
/** Ausführbares Skript (nicht JSON/LD): Inhalt entsteht erst im Browser, nativ umgewandelt ginge er verloren. */
const hasRunnableScript = (text: string) =>
  [...text.matchAll(/<script\b([^>]*)>/gi)].some((m) => !/type\s*=\s*["']?(application\/(ld\+)?json|text\/template)/i.test(m[1] ?? ""));

export interface NotionHTMLOptions {
  /** Fortschritt 0…1 (nach gelesenen Seiten). */
  progress?: ((fraction: number) => void) | undefined;
  /** Abbruch zwischen zwei Seiten (wirft `ImportCancelled`). */
  isCancelled?: (() => boolean) | undefined;
  /** Verweise auf Dateien, die im Export fehlen, als Warnung melden (die Swift-App meldet sie nicht). */
  warnMissingFiles?: boolean | undefined;
  /**
   * BSD-317 (Hybrid): nur den Inhalt einer Seite lesen. Unterseiten und Datenbanken werden nicht importiert, sondern als
   * Platzhalter-Blöcke an ihrer Stelle vermerkt (`page` bzw. `databaseInline` mit der Notion-ID) – die Struktur kommt
   * aus der API, der Platzhalter sagt nur, wo sie im Inhalt steht.
   */
  shallow?: boolean | undefined;
  /** Teil des Imports eines ganzen Workspace: Kennungen auch aus Dateinamen mit „#“, „?“ oder fremder UUID im Titel lesen. */
  wholeWorkspace?: boolean | undefined;
}

/** BSD-317: Zusatzfelder an Datenbank-Platzhaltern des flachen Lesens (Ordner-ID der Quelle, Titel). */
export const SHALLOW_SOURCE_KEY = "hybridSourceDB";
export const SHALLOW_TITLE_KEY = "hybridTitle";
/** Ursprüngliche Adresse eines Seitenverweises im flachen Modus. */
export const SHALLOW_HREF_KEY = "hybridHref";

export class NotionHTMLImporter {
  private readonly warnMissingFiles: boolean;
  private readonly shallow: boolean;
  /** Kennung aus einem Datei- oder Ordnernamen. */
  private readonly idInName: (name: string) => string | undefined;
  progress: ((fraction: number) => void) | undefined;
  isCancelled: (() => boolean) | undefined;

  private readonly pageFiles = new Map<string, string>();
  private readonly titles = new Map<string, string>();
  private readonly consumed = new Set<string>();
  private total = 1;
  private done = 0;
  private flat = false;
  private readonly rowDatabase = new Map<string, string>();
  private readonly dbBlockByFolder = new Map<string, string>();
  /**
   * BSD-377: Notion-ID einer Datenbank (aus dem Ordnernamen der Zeilen) → ID des Container-Blocks. Bei Inline-
   * Datenbanken ist der Block die `<div id>` der Tabelle, nicht die Datenbank-ID; Erwähnungen und Links zeigen aber auf
   * die Datenbank-ID und erschienen sonst als „deleted“.
   */
  private readonly dbAliases = new Map<string, string>();
  /** CSV-Datei neben einer Datenbank dieses Imports. */
  private readonly csvByDatabase = new Map<string, CSVTwin>();
  private readonly databaseByBlock = new Map<string, string>();
  /** Relationsspalten der Datenbanken dieses Imports, und je Zeile und Spalte, was in der Zelle steht. */
  private readonly relations = new Map<string, Set<string>>();
  private readonly relationCells = new Map<string, Map<string, { ids: string[]; names: string[] }>>();
  /** Blöcke aus einer vorher gelesenen Quelle (zwei Exporte auf einmal gewählt), die hier noch nicht vorkamen. */
  private readonly earlier: Set<string>;
  private readonly linkedCandidates: LinkedCandidate[] = [];
  /** Abnahme F3: Ordner einer Seite → ihre Datei (auch für Ordner ohne Notion-ID, „Seite/“ neben „Seite <id>.html“). */
  private readonly folderOwner = new Map<string, string>();
  /** Ordner mit Notion-ID, deren Seite oder Datenbank im Export fehlt; sie kommen nach allem anderen. */
  private orphans: string[] | undefined;
  /** Dateien des Exports, die als Anhang einer Seite angekommen sind (auch .md und .csv: keine eigenen Seiten). */
  readonly attached = new Set<string>();
  /** CSV-Dateien weiterer Quellen einer Datenbank → Kennung der Quelle (siehe `otherSources`). */
  private readonly sourceFiles = new Map<string, string>();
  /** Zeilenseite → Block ihrer Quelle, wenn sich mehrere Quellen einen Ordner teilen. */
  private readonly rowSource = new Map<string, string>();
  /** Datenbanken, zu denen eine Seite gehören könnte, ohne dass es feststeht: sie beweisen keine fehlende Zeile. */
  private readonly openSources = new Set<string>();
  /** Ordner, für die `splitFolder` schon entschieden hat. */
  private readonly splitFolders = new Set<string>();
  /** Blöcke der Quellen, die ihre Seite nicht zeigt. */
  private readonly sourceBlocks = new Set<string>();
  private linkedViews = 0;
  private fallbackCount = 0;

  constructor(readonly builder: ImportBuilder, readonly files: ImportFiles, opts: NotionHTMLOptions = {}) {
    this.warnMissingFiles = opts.warnMissingFiles === true;
    this.shallow = opts.shallow === true;
    this.idInName = opts.wholeWorkspace === true ? notionIDInFileName : notionIDInName;
    this.progress = opts.progress;
    this.isCancelled = opts.isCancelled;
    this.earlier = new Set(builder.blocks.map((b) => b.id));
  }

  // MARK: Erkennung

  /** HTML aus Notions Exporter (`<article class="page …">`). */
  static isNotionHTML(head: string): boolean {
    return head.includes("<article") && (head.includes("class=\"page ") || head.includes("class=\"page\""));
  }

  private htmlFiles(dir: string): string[] {
    return this.files.walk(dir).filter(isHTMLFile).sort(comparePaths);
  }

  // MARK: Einstieg

  /** Importiert einen Ordner (entpackter Export) oder eine einzelne .html-Datei. Neue Seiten oben werden Wurzeln. */
  importExport(path: string) {
    const at = normalizePath(path);
    if (!this.files.exists(at)) return;
    const isDir = this.files.isDirectory(at) && !this.files.isFile(at);
    const files = isDir ? this.htmlFiles(at) : [at, ...this.htmlFiles(this.ownFolder(at))];
    for (const f of files) this.registerFile(f);
    this.total = Math.max(1, files.length);
    this.flat = !files.some((f) => this.files.isFile(dirname(f) + ".html") || this.folderOwner.has(dirname(f)));
    if (isDir) {
      this.orphans = [];
      for (const item of this.topLevelItems(at, true)) this.importItem(item, undefined);
    } else {
      this.importPage(at, undefined);
    }
    // Seiten, auf die niemand verlinkt: unter die Seite, der ihr Ordner gehört, sonst oben. Dateien ohne Notion-ID
    // zuletzt – meist Anlagen (hochgeladene .html), die ihre Seite erst beim Lesen als HTML-Block übernimmt.
    const withID = (f: string) => this.idInName(basename(f)) !== undefined;
    this.importLeftovers([...files.filter(withID), ...files.filter((f) => !withID(f))].filter((f) => !this.isIndexFile(f)), undefined);
    this.finish();
  }

  /**
   * Seiten, auf die niemand verlinkt. Zeilenseiten, deren Datenbank bisher nur eine verknüpfte Ansicht nennt, warten, bis
   * alles andere gelesen ist: fehlt die Datenbank selbst im Export, entsteht sie aus der Ansicht und liest sie als Zeilen.
   */
  private importLeftovers(files: string[], fallback: string | undefined) {
    const orphans = this.orphans ?? [];
    this.orphans = undefined;
    const run = (later?: Set<string>) => {
      for (const f of files) {
        if (this.consumed.has(f) || (later && orphans.some((d) => f.startsWith(d + "/")))) continue;
        const source = this.rowSource.get(f), dbBlock = source === undefined ? this.dbBlockByFolder.get(dirname(f)) : source === NO_SOURCE ? undefined : source;
        if (dbBlock === undefined && later?.has(dirname(f))) continue;
        const dbID = dbBlock !== undefined ? this.databaseByBlock.get(dbBlock) : undefined;
        const pid = this.pageFiles.get(this.folderOwner.get(dirname(f)) ?? dirname(f) + ".html");
        if (dbID !== undefined) this.importPage(f, "d:" + dbID);
        else if (pid !== undefined && this.builder.contains(pid) && this.builder.block(pid)?.type === "page") this.importPage(f, "b:" + pid);
        else this.importPage(f, this.pageAbove(f) ?? fallback);
      }
    };
    run(new Set(this.linkedCandidates.flatMap((c) => (c.folder !== undefined && !this.folderOwner.has(c.folder) ? [c.folder] : []))));
    this.resolveLinked();
    for (const d of orphans) this.importItem(d, undefined);
    run();
  }

  /** Seite, in deren Ordner eine Datei weiter unten liegt, ohne dass etwas auf ihren eigenen Ordner zeigt. */
  private pageAbove(file: string): string | undefined {
    for (let d = dirname(dirname(file)); d !== ""; d = dirname(d)) {
      const pid = this.pageFiles.get(this.folderOwner.get(d) ?? "");
      if (pid !== undefined && this.builder.contains(pid) && this.builder.block(pid)?.type === "page") return "b:" + pid;
    }
    return undefined;
  }

  /** Notions Inhaltsverzeichnis. Eine Seite „index“ aus Based' eigenem Export ist keins. */
  private isIndexFile(f: string): boolean {
    return basename(f).toLowerCase() === "index.html" && !BASED_PAGE.test((this.files.readText(f) ?? "").slice(0, 4000));
  }

  /** BSD-317: eine Seite flach lesen (Option `shallow`); `undefined`, wenn die Datei eine ganzseitige Datenbank ist. */
  importPageShallow(file: string): string | undefined {
    const k = normalizePath(file);
    this.registerFile(k);
    return this.importPage(k, undefined);
  }

  /** BSD-317: eine Seite mit allem darunter lesen (Seiten, die nur im ZIP stehen). */
  importSubtree(file: string, parent: string | undefined): string | undefined {
    const k = normalizePath(file);
    const files = [k, ...this.htmlFiles(this.ownFolder(k))];
    for (const f of files) this.registerFile(f);
    this.total = Math.max(1, files.length);
    const id = this.importPage(k, parent);
    if (id !== undefined) this.importLeftovers(files, "b:" + id);
    this.finish();
    return id;
  }

  /** BSD-656: Pfad aus einem Link so, wie er im Export steht (NFC-Link, NFD-Dateiname oder umgekehrt). */
  private local(u: string): string {
    return this.files.match(u) ?? u;
  }

  /**
   * Ordner mit den Unterseiten und Dateien einer Seite: „Titel <id>/“ neben „Titel <id>.html“; manche Exporte
   * schreiben ihn ohne die Notion-ID („Titel/“). Gibt es keinen, bleibt es beim Namen mit ID.
   */
  private ownFolder(file: string): string {
    const withID = stripExtension(file);
    if (this.files.isDirectory(withID) && !this.files.isFile(withID)) return withID;
    if (this.idInName(basename(withID)) === undefined) return withID;
    const bare = joinPath(dirname(file), cleanTitle(basename(withID)));
    return bare !== withID && this.files.isDirectory(bare) && !this.files.isFile(bare) ? bare : withID;
  }

  private registerFile(f: string) {
    if (this.pageFiles.has(f)) return;
    let id = this.idInName(basename(f));
    if (id === undefined) {
      id = derivedID("html-file", basename(f), basename(dirname(f)));
      // „X/Notes/Plan.html“ und „Y/Notes/Plan.html“: die zweite Datei braucht ihre eigene Kennung.
      if (this.titles.has(id)) id = derivedID("html-file", f);
    }
    this.pageFiles.set(f, id);
    const folder = this.ownFolder(f);
    if (!this.folderOwner.has(folder)) this.folderOwner.set(folder, f);
    this.titles.set(id, cleanTitle(basename(stripExtension(f))));
  }

  private topLevelItems(dir: string, isRoot: boolean): string[] {
    const all = this.files.list(dir).sort((a, b) => comparePaths(basename(a), basename(b)));
    const names = new Set(all.map(basename));
    const out: string[] = [];
    for (const u of all) {
      if (!this.files.isFile(u) || !isHTMLFile(u)) continue;
      if (isRoot && this.isIndexFile(u)) continue;
      out.push(u);
    }
    for (const u of all) if (this.files.isDirectory(u) && !names.has(basename(u) + ".html") && !this.folderOwner.has(u)) out.push(u);
    return out;
  }

  private importItem(u: string, parent: string | undefined) {
    if (this.files.isDirectory(u) && !this.files.isFile(u)) {
      // „Tasks <id>/“ ohne „Tasks <id>.html“: meist Zeilen, siehe `importLeftovers`.
      if (this.orphans && this.idInName(basename(u)) !== undefined) { this.orphans.push(u); return; }
      for (const item of this.topLevelItems(u, false)) this.importItem(item, parent);
    } else {
      this.importPage(u, parent);
    }
  }

  private tick() {
    if (this.isCancelled?.()) throw new ImportCancelled();
    this.done += 1;
    this.progress?.(Math.min(1, this.done / this.total));
  }

  // MARK: Seiten

  private load(file: string): HTMLNode | undefined {
    const text = this.files.readText(file);
    return text === undefined ? undefined : parseHTML(text);
  }

  importPage(file: string, parent: string | undefined): string | undefined {
    const k = normalizePath(file);
    if (this.consumed.has(k)) return undefined;
    this.consumed.add(k);
    const doc = this.load(k);
    if (!doc) { this.builder.warnings.push(`Couldn't read ${basename(k)}`); return undefined; }
    this.tick();
    const article = doc.first((n) => n.tag === "article") ?? doc.first((n) => n.tag === "body") ?? doc;
    if (basename(k).toLowerCase() === "index.html" && !article.has("page") && parent === undefined) return undefined;
    const id = this.pageFiles.get(k) ?? derivedID("html", k);
    const ctx = newCtx(dirname(k), k, id);
    // Prüfung Pass 37: Based schreibt im HTML-Export auch <article class="page">, aber ohne Notions Kopf/page-body –
    // als Notion-Seite gelesen blieb sie leer. Erkennbar am <meta name="generator" content="Based">.
    const generator = doc.first((n) => n.tag === "meta" && n.attrs.get("name") === "generator")?.attrs.get("content");
    const basedExport = generator === "Based";
    ctx.notion = article.has("page") && !basedExport;
    if (basedExport) ctx.based = true;
    if (!ctx.notion) {
      const css = doc.all((n) => n.tag === "style").map((n) => n.innerHTML).join("\n");
      if (css) { ctx.classCSS = classRules(css); ctx.styleText = css; }
    }
    const header = article.first((n) => n.tag === "header");
    const bodyNode = article.first((n) => n.has("page-body"));
    const titleNode = header?.first((n) => n.has("page-title"));
    let title: Run[] = titleNode ? this.richText(titleNode.children, ctx) : [];
    if (isEmptyRuns(title)) {
      const t = doc.first((n) => n.tag === "title");
      const s = t ? trimWS(collapse(decodeEntities(t.rawText))) : ""; // <title> ist Rohtext, seine Zeichen löst erst dieser Schritt auf
      if (s) title = textRuns(s);
    }
    if (isEmptyRuns(title)) title = textRuns(this.titles.get(id) ?? cleanTitle(basename(stripExtension(k))));
    this.titles.set(id, plain(title));

    // Ganzseitige Datenbank: Kopf, dann die Tabelle.
    const { table, page: isDatabase, embedded, tableID } = databasePageTable(article, id);
    const shown = table && embedded ? this.rowFolder(table, ctx) : undefined;
    if (table && isDatabase && !(embedded && (this.shallow || (shown !== undefined && this.isForeign(shown, k))))) {
      if (this.shallow) return undefined;
      const descNode = header?.first((n) => n.has("page-description"));
      const desc = descNode ? this.richText(descNode.children, ctx) : undefined;
      const props: BlockProps = {};
      this.applyHeader(header, props, article, ctx);
      // Zeigt ihre Ansicht keine Zeile, liegen die Zeilenseiten trotzdem im Ordner daneben.
      const rowsIn = this.ownFolder(k);
      const { shown: shownSource, others } = this.otherSources(k, id, headerNames(table), rowsIn, this.rowFiles(table, ctx.dir));
      this.importDatabase(table, title, desc, id, parent, false, ctx, props, this.files.isDirectory(rowsIn) && !this.files.isFile(rowsIn) ? rowsIn : undefined,
        // Eingebettet trägt die CSV daneben die ID der Tabelle, nicht die der Seite: sonst fehlten Zeilen ohne eigene Seite.
        embedded && tableID !== undefined ? this.csvTwin(id, rowsIn, ctx.dir) ?? this.csvOfTable(tableID, rowsIn, ctx.dir) : undefined);
      for (const o of others) {
        this.importDatabase(new HTMLNode("table", new Map(), [new HTMLNode("thead", new Map(), o.header.map((h) => new HTMLNode("th", new Map(), [new HTMLNode("", new Map(), [], h)])))]), textRuns(o.name), undefined, o.id, parent, false, ctx, {}, o.hasPages ? rowsIn : undefined);
        this.builder.markComplete("b:" + o.id);
      }
      if (shownSource && others.length > 0) this.builder.sourceGroups.push({ page: id, sources: [{ ...shownSource, database: this.databaseByBlock.get(id)! }, ...others.map((o) => ({ id: o.id, name: o.name, database: this.databaseByBlock.get(o.id)! }))] });
      this.builder.markComplete("b:" + id);
      return id;
    }

    const props: BlockProps = {};
    this.applyHeader(header, props, article, ctx);
    const page = makeBlock({ id, type: "page", parent: parent ?? "w", sk: "", text: toRichText(title), props, createdBy: this.builder.createdBy }, this.builder.now());
    this.builder.add(page, parent === undefined);
    const d = header?.first((n) => n.has("page-description"));
    if (d && d.textContent !== "") {
      this.builder.append("text", "b:" + id, { id: derivedID(id, "description"), text: toRichText(this.richText(d.children, ctx)), props: { color: "gray" } });
    }
    if (bodyNode) {
      ctx.body = bodyNode;
      this.convert(bodyNode.children, "b:" + id, ctx);
    } else if (!ctx.notion && !basedExport && this.htmlDocumentBlock(k, id)) {
      // Interaktive HTML-Datei (Dashboard, Artefakt): als Ganzes ein HTML-Block, Stil und Skripte bleiben.
    } else if (!ctx.notion) {
      // Jede andere HTML-Datei: ihren Inhalt behalten.
      this.convert(withoutTitleLine(article.children.filter((c) => c.tag !== "header"), plain(title)), "b:" + id, ctx);
    }
    this.importRemainingChildren(k, id);
    this.builder.markComplete("b:" + id);
    return id;
  }

  /** Ganze HTML-Datei mit Skripten als einziger HTML-Block der Seite; `false`, wenn sie nativ gelesen werden soll. */
  private htmlDocumentBlock(file: string, pageID: string): boolean {
    const size = this.files.size(file);
    const text = size === undefined ? undefined : this.files.readText(file);
    if (text === undefined || !hasRunnableScript(text)) return false;
    if (size! > HTML_BLOCK_MAX_CHARS) {
      this.builder.warnings.push(`${basename(file)} is too large to keep as an interactive HTML block: only its text was imported`);
      return false;
    }
    this.append("code", "b:" + pageID, derivedID(pageID, "html-document"), textRuns(text), { language: "html", codeView: "preview" });
    return true;
  }

  /**
   * Hochgeladene HTML-Datei (Notion: Datei- oder Embed-Block mit `.html`) – keine Seite des Exports, sondern eine
   * Anlage. Gibt ihren Text zurück und vermerkt sie als verbraucht, damit sie nicht zusätzlich als Unterseite erscheint
   * (dort fehlten ihr `<head>`-Stil und Skripte: das Dashboard stand ohne Layout und ohne erzeugte Inhalte da).
   */
  private htmlAttachment(href: string, ctx: Ctx): string | undefined {
    if (href.includes("://") || href.startsWith("data:")) return undefined;
    const path = href.split(/[?#]/)[0] ?? href;
    if (!isHTMLFile(path)) return undefined;
    const u = this.local(joinPath(ctx.dir, removingPercentEncoding(path) ?? path));
    if (u === ctx.file || !this.files.isFile(u)) return undefined;
    if (this.idInName(basename(u)) !== undefined) return undefined;
    const size = this.files.size(u);
    const text = size === undefined ? undefined : this.files.readText(u);
    if (text === undefined || isPageHTML(text.slice(0, 4000))) return undefined;
    this.consumed.add(u);
    // Zu groß für einen HTML-Block: bleibt als Datei erhalten.
    return size! > HTML_BLOCK_MAX_CHARS ? undefined : text;
  }

  /** Unterseiten im Ordner der Seite, die der Inhalt nicht verlinkt hat (am Ende angehängt). */
  private importRemainingChildren(file: string, id: string) {
    if (this.shallow) return;
    const folder = this.ownFolder(file);
    if (!this.files.isDirectory(folder) || this.files.isFile(folder)) return;
    for (const item of this.topLevelItems(folder, false)) {
      if (this.consumed.has(item)) continue;
      if (extname(item).toLowerCase() === "html") {
        if (this.isRowFile(item)) continue; // Zeilenseiten einer Datenbank hier kommen mit der Datenbank
        this.importPage(item, "b:" + id);
      } else {
        for (const f of this.htmlFiles(item)) if (!this.consumed.has(f) && !this.isRowFile(f)) this.importPage(f, "b:" + id);
      }
    }
  }

  private isRowFile(f: string) { return this.dbBlockByFolder.has(dirname(f)); }

  private pageIcon(src: string, ctx: Ctx): BlockProps["icon"] {
    const r = this.media(src, ctx);
    if (!r) return { url: src };
    return r.asset ? { asset: r.asset } : { url: r.url ?? src };
  }

  private applyHeader(header: HTMLNode | undefined, props: BlockProps, article: HTMLNode, ctx: Ctx) {
    const iconBox = header?.first((n) => n.has("page-header-icon"));
    if (iconBox) {
      const img = iconBox.first((n) => n.tag === "img");
      const src = img?.attr("src");
      if (img && src !== undefined) props.icon = this.pageIcon(src, ctx);
      else { const e = importedEmoji(iconBox.textContent); if (e !== undefined) props.icon = e; }
    }
    const cover = header?.first((n) => n.tag === "img" && n.has("page-cover-image"));
    const csrc = cover?.attr("src");
    if (cover && csrc !== undefined) {
      const r = this.media(csrc, ctx);
      if (r) props.cover = r.asset ? { asset: { _0: r.asset } } : { url: { _0: r.url ?? csrc } };
      const pos = cover.style("object-position");
      if (pos !== undefined) {
        const last = pos.split(" ").filter(Boolean).pop();
        const pct = last !== undefined ? parseSwiftDouble(last.replaceAll("%", "")) : undefined;
        if (pct !== undefined) props.format = { ...(props.format ?? {}), coverPosition: pct / 100 };
      }
    }
    const cls = article.classList;
    const f: NonNullable<BlockProps["format"]> = { ...(props.format ?? {}) };
    if (cls.includes("serif")) f.font = "serif"; else if (cls.includes("mono")) f.font = "mono";
    if (cls.some((c) => c.includes("full-width"))) f.fullWidth = true;
    if (cls.some((c) => c.includes("small-text"))) f.smallText = true;
    if (Object.keys(f).length > 0) props.format = f;
  }

  // MARK: Blöcke

  private blockID(n: HTMLNode, ctx: Ctx): string {
    const raw = n.attr("id");
    const id = raw !== undefined ? notionUUID(raw) : undefined;
    // Derselbe Block aus einem anderen, zusammen gewählten Export wird ersetzt; in diesem Export noch einmal: eine Kopie.
    if (id !== undefined && (!this.builder.contains(id) || this.earlier.delete(id))) return id;
    ctx.counter += 1;
    return derivedID(ctx.pageID, "block", String(ctx.counter));
  }

  private color(n: HTMLNode): string | undefined {
    for (const c of n.classList) if (c.startsWith("block-color-")) return notionColor(c.slice("block-color-".length));
    // Based-HTML-Export: class="color-<Farbe>" mit den eigenen Farbnamen
    for (const c of n.classList) if (c.startsWith("color-") && BASED_COLORS.has(c.slice(6))) return c.slice(6);
    return undefined;
  }

  private append(type: string, parent: string, id: string, text: Run[] = [], props: BlockProps = {}): string {
    return this.builder.append(type, parent, { id, text: toRichText(text), props });
  }

  /** Geschwister-Knoten → Blöcke unter `parent`. */
  convert(nodes: HTMLNode[], parent: string, ctx: Ctx) {
    let inline: HTMLNode[] = [];
    let last: string | undefined;
    const flush = () => {
      const rt = trimRuns(this.richText(inline, ctx));
      if (!isEmptyRuns(rt)) {
        ctx.counter += 1;
        last = this.append("text", parent, derivedID(ctx.pageID, "block", String(ctx.counter)), rt);
      }
      inline = [];
    };
    for (const n of nodes) {
      if (SKIP_TAGS.has(n.tag)) continue;
      const basedBlockLink = ctx.based === true && n.tag === "a" && n.has("bookmark");
      if (!basedBlockLink && INLINE_TAGS.has(n.tag) && !(n.tag === "span" && n.elements.some((e) => !INLINE_TAGS.has(e.tag)))) {
        if (n.isText && inline.length === 0 && trimWS(n.text) === "") continue;
        inline.push(n);
        continue;
      }
      flush();
      if (n.tag === "div" && (n.has("indented") || (ctx.based === true && n.has("indent")))) {
        const b = last !== undefined ? this.builder.block(last) : undefined;
        if (b && supportsChildren(b.type) && b.type !== "page" && b.type !== "databasePage") this.convert(n.children, "b:" + last, ctx);
        else this.convert(n.children, parent, ctx);
        continue;
      }
      const id = this.emit(n, parent, ctx);
      if (id !== undefined) last = id;
    }
    flush();
  }

  /** Ein Block-Element → Block(e); liefert die ID des (letzten) Blocks. */
  emit(n: HTMLNode, parent: string, ctx: Ctx): string | undefined {
    // Prüfung Pass 37: Based-Export schreibt Datei-, PDF- und Lesezeichen-Blöcke als <a class="bookmark">.
    if (ctx.based && n.tag === "a" && n.has("bookmark")) {
      const href = n.attr("href") ?? "";
      const label = trimWS(n.first((x) => x.has("bookmark-title"))?.textContent ?? "");
      const desc = n.first((x) => x.has("bookmark-desc"))?.textContent;
      if (href.includes("://")) {
        const bm: NonNullable<BlockProps["bookmark"]> = {};
        if (label !== "" && label !== href) bm.title = label;
        if (desc) bm.summary = trimWS(desc);
        return this.append("bookmark", parent, this.blockID(n, ctx), [], Object.keys(bm).length ? { url: href, bookmark: bm } : { url: href });
      }
      const file = basename(removingPercentEncoding(href) ?? href);
      const caption = label !== "" && label !== file && label !== href ? textRuns(label) : undefined;
      return this.mediaBlock(undefined, href, caption, this.blockID(n, ctx), parent, ctx, label);
    }
    switch (n.tag) {
      case "p": {
        // Prüfung Pass 37: Based-Export schreibt Unterseiten und Seitenlinks als <p class="page-link"><a …>📄 Titel</a></p>.
        if (ctx.based && n.has("page-link")) {
          const a = n.first((x) => x.tag === "a");
          const href = a?.attr("href");
          if (a && href) return this.pageLink(href, a, this.blockID(n, ctx), parent, ctx);
        }
        const p: BlockProps = { color: this.color(n) };
        if (n.elements.some((e) => !INLINE_TAGS.has(e.tag))) {
          const id = this.append("text", parent, this.blockID(n, ctx), trimRuns(this.richText(n.children.filter((c) => INLINE_TAGS.has(c.tag)), ctx)), p);
          this.convert(n.children.filter((c) => !INLINE_TAGS.has(c.tag)), "b:" + id, ctx);
          return id;
        }
        return this.append("text", parent, this.blockID(n, ctx), trimRuns(this.richText(n.children, ctx)), p);
      }
      case "h1": case "h2": case "h3": case "h4": case "h5": case "h6": {
        if (n.has("page-title") || n.has("collection-title")) return undefined;
        // Based-Export: h1 ist der Seitentitel, Überschriften stehen eine Ebene tiefer (h2 = Überschrift 1).
        const level = Number(n.tag.slice(1)) - (ctx.based ? 1 : 0);
        if (level < 1) return undefined;
        const type = level === 1 ? "heading1" : level === 2 ? "heading2" : level === 3 ? "heading3" : "heading4";
        return this.append(type, parent, this.blockID(n, ctx), trimRuns(this.richText(n.children, ctx)), { color: this.color(n) });
      }
      case "ul": case "ol": return this.list(n, parent, ctx);
      case "details": return this.toggle(n, this.blockID(n, ctx), this.color(n), parent, ctx);
      case "blockquote": {
        const p: BlockProps = { color: this.color(n) };
        const { inline, blocks } = split(n.children);
        const id = this.append("quote", parent, this.blockID(n, ctx), trimRuns(this.richText(inline, ctx)), p);
        if (blocks.length > 0) this.convert(blocks, "b:" + id, ctx);
        return id;
      }
      case "hr": return this.append("divider", parent, this.blockID(n, ctx));
      case "pre": return this.code(n, this.blockID(n, ctx), undefined, parent);
      case "figure": return this.figure(n, parent, ctx);
      case "nav":
        if (n.has("table_of_contents") || n.classList.some((c) => c.includes("table_of_contents"))) {
          return this.append("tableOfContents", parent, this.blockID(n, ctx), [], { color: this.color(n) });
        }
        if (n.classList.some((c) => c.includes("breadcrumb"))) return this.append("breadcrumb", parent, this.blockID(n, ctx));
        return this.fallback(n, parent, ctx);
      case "table":
        if (n.has("collection-content")) {
          const id = this.blockID(n, ctx);
          return this.importInlineDatabase(n, [], id, parent, ctx);
        }
        return this.simpleTable(n, parent, ctx);
      case "img": return this.image(n.attr("src"), n, undefined, this.blockID(n, ctx), parent, ctx);
      case "iframe": case "embed": case "object":
        return this.append("embed", parent, this.blockID(n, ctx), [], { url: n.attr("src") ?? n.attr("data") });
      case "video": case "audio": {
        const src = n.attr("src") ?? n.first((x) => x.tag === "source")?.attr("src");
        return this.mediaBlock(n.tag, src, undefined, this.blockID(n, ctx), parent, ctx);
      }
      case "div": case "section": case "main": case "article": case "body": case "html": case "aside": case "footer": case "center": case "span":
        if (ctx.based && n.tag === "div" && n.has("equation")) {
          return this.append("equation", parent, this.blockID(n, ctx), [], { expression: trimWS(n.textContent).replace(/^\\\[|\\\]$/g, "").trim() });
        }
        return this.div(n, parent, ctx);
      case "header": return undefined;
      case "dl":
        for (const item of n.elements) {
          const rt = trimRuns(this.richText(item.children, ctx));
          if (isEmptyRuns(rt)) continue;
          const p: BlockProps = {};
          if (item.tag === "dd") p.color = "gray";
          this.append(item.tag === "dt" ? "text" : "quote", parent, this.blockID(item, ctx), item.tag === "dt" ? applyMarks(rt, (m) => { m.b = true; }) : rt, p);
        }
        return undefined;
      default:
        if (n.elements.length === 0 && n.textContent === "") return undefined;
        return this.fallback(n, parent, ctx);
    }
  }

  private div(n: HTMLNode, parent: string, ctx: Ctx): string | undefined {
    if (n.has("column-list") || (ctx.based && n.has("columns"))) return this.columns(n, parent, ctx);
    if (n.has("collection-content")) {
      const t = n.first((x) => x.has("collection-title"));
      const title = t ? trimRuns(this.richText(t.children, ctx)) : [];
      const table = n.first((x) => x.tag === "table");
      if (!table) return undefined;
      return this.importInlineDatabase(table, title, this.blockID(n, ctx), parent, ctx);
    }
    if (n.has("callout")) return this.callout(n, parent, ctx);
    if (n.has("page-body") || n.has("display-contents") || n.style("display") === "contents" || n.tag !== "div" || n.attrs.get("class") === undefined || n.has("indented")) {
      const hasBlocks = n.elements.some((e) => !INLINE_TAGS.has(e.tag));
      if (hasBlocks || (n.tag !== "div" && n.tag !== "span")) {
        this.convert(n.children, parent, ctx);
        return undefined;
      }
      const rt = trimRuns(this.richText(n.children, ctx));
      if (isEmptyRuns(rt)) return undefined;
      return this.append("text", parent, this.blockID(n, ctx), rt, { color: this.color(n) });
    }
    // Unbekanntes div mit Klasse: gewöhnliches Markup nativ, sonst als HTML.
    const ordinary = new Set(["p", "ul", "ol", "h1", "h2", "h3", "h4", "figure", "pre", "blockquote", "hr", "div", "table", "details", "img"]);
    if (n.elements.every((e) => ordinary.has(e.tag) || INLINE_TAGS.has(e.tag))) {
      this.convert(n.children, parent, ctx);
      return undefined;
    }
    return this.fallback(n, parent, ctx);
  }

  /** Markup ohne Gegenstück: HTML-Code-Block mit Vorschau. */
  private fallback(n: HTMLNode, parent: string, ctx: Ctx): string | undefined {
    const outer = n.outerHTML;
    if (outer === "") return undefined;
    this.fallbackCount += 1;
    const html = !ctx.notion && ctx.styleText ? `<style>${ctx.styleText}</style>\n${outer}` : outer;
    return this.append("code", parent, this.blockID(n, ctx), textRuns(html), { language: "html", url: "preview" });
  }

  // MARK: Listen und Toggles

  private list(n: HTMLNode, parent: string, ctx: Ctx): string | undefined {
    const cls = n.classList;
    const items = n.elements.filter((e) => e.tag === "li");
    let last: string | undefined;
    items.forEach((li, i) => {
      const id = items.length === 1 && i === 0 ? this.blockID(n, ctx) : this.blockID(li, ctx);
      const col = this.color(li) ?? this.color(n);
      if (cls.includes("toggle") || (li.elements[0]?.tag === "details" && li.elements.length === 1)) {
        const d = li.first((x) => x.tag === "details");
        if (d) { last = this.toggle(d, id, col, parent, ctx); return; }
      }
      const checkbox = ownCheckbox(li);
      const basedTodo = ctx.based === true && cls.includes("todo");
      const type = cls.includes("to-do-list") || checkbox || basedTodo ? "todo" : n.tag === "ol" || cls.includes("numbered-list") ? "numberedList" : "bulletedList";
      const p: BlockProps = { color: col };
      if (type === "todo") p.checked = basedTodo ? li.has("checked") : (checkbox?.has("checkbox-on") ?? false);
      let inlineNodes: HTMLNode[] = [], blockNodes: HTMLNode[] = [];
      // Der Text einer Aufgabe steht in einem `<span>`, eingerückte Blöcke darin oder daneben.
      for (const c of li.children.flatMap((x) => (x.tag === "span" && x.classList.some((k) => k.startsWith("to-do-children")) ? x.children : [x]))) {
        if (c.has("checkbox")) continue;
        if (basedTodo && c.tag === "input") continue;
        if (blockNodes.length === 0 && INLINE_TAGS.has(c.tag)) inlineNodes.push(c);
        else if (!SKIP_TAGS.has(c.tag)) blockNodes.push(c);
      }
      // Manche Exporte tragen den Text in einem führenden <p>.
      if (inlineNodes.every((x) => x.isText && trimWS(x.text) === "") && blockNodes[0]?.tag === "p") {
        inlineNodes = blockNodes[0].children;
        blockNodes = blockNodes.slice(1);
      }
      const lid = this.append(type, parent, id, trimRuns(this.richText(inlineNodes, ctx)), p);
      if (blockNodes.length > 0) this.convert(blockNodes, "b:" + lid, ctx);
      last = lid;
    });
    return last;
  }

  private toggle(d: HTMLNode, id: string, color: string | undefined, parent: string, ctx: Ctx): string {
    const summary = d.elements.find((e) => e.tag === "summary");
    let type = "toggle";
    let titleNodes = summary?.children ?? [];
    if (summary) {
      const h = summary.elements.find((e) => ["h1", "h2", "h3", "h4", ...(ctx.based ? ["h5"] : [])].includes(e.tag));
      if (h) {
        // Based-Export: eine Ebene tiefer, wie in `emit`.
        type = "heading" + Math.max(1, Number(h.tag.slice(1)) - (ctx.based ? 1 : 0));
        titleNodes = h.children;
      } else {
        const size = summary.style("font-size");
        if (size !== undefined) {
          const s = trimSpaces(size);
          if (s === "1.875em") type = "heading1"; else if (s === "1.5em") type = "heading2"; else if (s === "1.25em") type = "heading3";
        }
      }
    }
    const p: BlockProps = { color: color ?? (summary ? this.color(summary) : undefined) };
    if (type !== "toggle") p.toggleable = true;
    const tid = this.append(type, parent, id, trimRuns(this.richText(titleNodes, ctx)), p);
    const flat: HTMLNode[] = [];
    for (const c of d.children) {
      if (c.tag === "summary") continue;
      if (c.tag === "div" && c.has("indented")) flat.push(...c.children); else flat.push(c);
    }
    this.convert(flat, "b:" + tid, ctx);
    return tid;
  }

  // MARK: Figuren, Medien, Code

  private figure(n: HTMLNode, parent: string, ctx: Ctx): string | undefined {
    const id = this.blockID(n, ctx);
    const fc = n.elements.find((e) => e.tag === "figcaption");
    const caption = fc ? trimRuns(this.richText(fc.children, ctx)) : undefined;
    const cap = caption === undefined || isEmptyRuns(caption) ? undefined : caption;
    if (n.has("callout")) return this.callout(n, parent, ctx, id);
    if (n.has("equation")) {
      const tex = n.first((x) => x.tag === "annotation")?.rawText ?? n.textContent;
      return this.append("equation", parent, id, [], { expression: trimWS(tex) });
    }
    if (n.has("link-to-page")) {
      const a = n.first((x) => x.tag === "a");
      const href = a?.attr("href");
      if (a && href !== undefined) return this.pageLink(href, a, id, parent, ctx);
    }
    const bm = n.first((x) => x.tag === "a" && x.has("bookmark"));
    const bhref = bm?.attr("href");
    if (bm && bhref !== undefined) {
      const p: BlockProps = { url: bhref };
      if (cap) p.caption = toRichText(cap);
      const meta: NonNullable<BlockProps["bookmark"]> = {};
      const title = bm.first((x) => x.has("bookmark-title"))?.textContent;
      const summary = bm.first((x) => x.has("bookmark-description"))?.textContent;
      const imageURL = bm.first((x) => x.has("bookmark-image"))?.attr("src");
      const iconURL = bm.first((x) => x.has("bookmark-icon"))?.attr("src");
      if (title !== undefined) meta.title = title;
      if (summary !== undefined) meta.summary = summary;
      if (imageURL !== undefined) meta.imageURL = imageURL;
      if (iconURL !== undefined) meta.iconURL = iconURL;
      if (title !== undefined || imageURL !== undefined) p.bookmark = meta;
      return this.append("bookmark", parent, id, [], p);
    }
    const pre = n.first((x) => x.tag === "pre");
    if (pre) return this.code(pre, id, cap, parent);
    if (n.has("image") || (n.first((x) => x.tag === "img") !== undefined && n.first((x) => x.has("source")) === undefined)) {
      const img = n.first((x) => x.tag === "img");
      const src = img?.attr("src") ?? n.first((x) => x.tag === "a")?.attr("href");
      return this.image(src, img, cap, id, parent, ctx);
    }
    const v = n.first((x) => x.tag === "video" || x.tag === "audio");
    if (v) {
      const src = v.attr("src") ?? v.first((x) => x.tag === "source")?.attr("src");
      return this.mediaBlock(v.tag, src, cap, id, parent, ctx);
    }
    const f = n.first((x) => x.tag === "iframe");
    if (f) {
      const html = this.htmlAttachment(f.attr("src") ?? "", ctx);
      if (html !== undefined) return this.htmlBlock(html, cap, id, parent);
      // Eine Datei aus dem Export hat keine Adresse, die sich einbetten ließe.
      const src = f.attr("src");
      if (src !== undefined && !src.startsWith("data:") && this.media(src, ctx)?.asset) return this.mediaBlock(undefined, src, cap, id, parent, ctx);
      const p: BlockProps = { url: src };
      if (cap) p.caption = toRichText(cap);
      return this.append("embed", parent, id, [], p);
    }
    const a = n.first((x) => x.tag === "a");
    const href = a?.attr("href");
    if (a && href !== undefined) return this.mediaBlock(undefined, href, cap, id, parent, ctx, a.textContent);
    if (n.elements.length === 0 && n.textContent === "") return undefined;
    return this.fallback(n, parent, ctx);
  }

  private callout(n: HTMLNode, parent: string, ctx: Ctx, given?: string): string {
    const id = given ?? this.blockID(n, ctx);
    const p: BlockProps = { color: this.color(n) };
    const parts = n.elements.filter((e) => !SKIP_TAGS.has(e.tag));
    let content: HTMLNode[] = n.children;
    const iconBox = parts[0];
    if (parts.length >= 2 && iconBox) {
      const img = iconBox.first((x) => x.tag === "img");
      const src = img?.attr("src");
      if (img && src !== undefined) p.icon = this.pageIcon(src, ctx);
      else { const e = importedEmoji(iconBox.textContent); if (e !== undefined) p.icon = e; }
      content = parts.slice(1).flatMap((x) => (x.tag === "div" ? x.children : [x]));
    }
    const { inline, blocks } = split(content);
    let text = trimRuns(this.richText(inline, ctx));
    let rest = blocks;
    if (isEmptyRuns(text) && rest[0]?.tag === "p") { text = trimRuns(this.richText(rest[0].children, ctx)); rest = rest.slice(1); }
    const cid = this.append("callout", parent, id, text, p);
    if (rest.length > 0) this.convert(rest, "b:" + cid, ctx);
    return cid;
  }

  private code(pre: HTMLNode, id: string, caption: Run[] | undefined, parent: string): string {
    const codeNode = pre.first((x) => x.tag === "code") ?? pre;
    let lang = codeNode.classList.find((c) => c.startsWith("language-"))?.slice(9) ?? (pre.has("mermaid") ? "mermaid" : "plain text");
    lang = lang.replaceAll("_", " ").toLowerCase();
    if (lang === "shell") lang = "bash";
    if (lang === "plain" || lang === "") lang = "plain text";
    const p: BlockProps = { language: lang };
    if (caption) p.caption = toRichText(caption);
    if (pre.classList.includes("code-wrap")) p.wrap = true;
    if (lang === "mermaid") p.url = "preview";
    let text = codeNode.rawText;
    if (text.endsWith("\n")) text = text.slice(0, -1);
    return this.append("code", parent, id, textRuns(text), p);
  }

  /** Datei aus dem Export oder entfernte URL für ein `src`/`href`. */
  private media(src: string, ctx: Ctx): { url?: string; asset?: AssetRef } | undefined {
    if (src === "") return undefined;
    if (src.startsWith("data:")) {
      const comma = src.indexOf(",");
      if (comma >= 0 && src.slice(0, comma).endsWith(";base64")) {
        const data = base64Decode(src.slice(comma + 1));
        if (data) {
          const mime = src.slice(5).split(";")[0]!;
          const last = mime.split("/").filter(Boolean).pop();
          const ext = last === undefined ? "bin" : last === "jpeg" ? "jpg" : (/^\p{L}*/u.exec(last)?.[0] ?? "");
          return { asset: this.builder.asset("data:" + this.builder.pendingAssets.size, data, "image." + ext, mime) };
        }
      }
    }
    if (src.includes("://") || src.startsWith("data:") || src.startsWith("mailto:")) return { url: src };
    const decoded = removingPercentEncoding(src) ?? src;
    const u = this.local(joinPath(ctx.dir, decoded));
    // BSD-254: erst beim Übernehmen in den Asset-Speicher lesen (große Exporte liegen so nie ganz im Speicher)
    const size = this.files.isFile(u) ? this.files.size(u) : undefined;
    if (size !== undefined) this.attached.add(u);
    if (size !== undefined) return { asset: this.builder.assetLazy(sourceKey(this.files) + u, size, () => this.files.read(u), basename(u)) };
    // Verweis auf eine Datei, die im Export fehlt: melden statt still einen toten Pfad zu behalten.
    if (this.warnMissingFiles && looksLikeLocalFile(decoded) && !/\.(html?|md|csv)$/i.test(decoded.split(/[?#]/)[0]!)) {
      const w = `Missing file “${u}” — it isn't in the export`;
      if (!this.builder.warnings.includes(w)) this.builder.warnings.push(w);
    }
    return { url: src };
  }

  private image(src: string | undefined, node: HTMLNode | undefined, caption: Run[] | undefined, id: string, parent: string, ctx: Ctx): string | undefined {
    if (src === undefined) return undefined;
    const m = this.media(src, ctx);
    if (!m) return undefined;
    const p: BlockProps = { url: m.url, asset: m.asset };
    if (caption) p.caption = toRichText(caption);
    const w = node?.style("width");
    const px = w !== undefined && w.endsWith("px") ? parseSwiftDouble(w.slice(0, -2)) : undefined;
    if (px !== undefined) p.width = px;
    else {
      const attr = node?.attr("width");
      const v = attr !== undefined ? parseSwiftDouble(attr) : undefined;
      if (v !== undefined) p.width = v;
    }
    return this.append("image", parent, id, [], p);
  }

  private mediaBlock(forced: string | undefined, href: string | undefined, caption: Run[] | undefined, id: string, parent: string, ctx: Ctx, label?: string): string | undefined {
    if (href === undefined) return undefined;
    if (forced === undefined) {
      const html = this.htmlAttachment(href, ctx);
      if (html !== undefined) return this.htmlBlock(html, caption, id, parent);
    }
    const m = this.media(href, ctx);
    if (!m) return undefined;
    const ext = linkExtension(href);
    let type = forced ?? "file";
    if (forced === undefined) {
      if (VIDEO_EXT.has(ext)) type = "video";
      else if (AUDIO_EXT.has(ext)) type = "audio";
      else if (IMAGE_EXT.has(ext)) type = "image";
      else if (ext === "pdf") type = "pdf";
      else if (m.asset === undefined) {
        const host = urlHost(href) ?? "";
        if (VIDEO_HOSTS.some((h) => host === h || host.endsWith("." + h))) type = "video";
        else if (m.url?.startsWith("http")) type = "embed";
      }
    }
    const p: BlockProps = { url: m.url, asset: m.asset };
    if (caption) p.caption = toRichText(caption);
    if (type === "file" && m.asset === undefined && label !== undefined && label !== "" && caption === undefined && label !== href) p.caption = label;
    return this.append(type, parent, id, [], p);
  }

  /** HTML-Datei als HTML-Block wie bei Notion: nur das Ergebnis, Code ausgeblendet (wie `placeHTMLFile`). */
  private htmlBlock(html: string, caption: Run[] | undefined, id: string, parent: string): string {
    const p: BlockProps = { language: "html", codeView: "preview" };
    if (caption) p.caption = toRichText(caption);
    return this.append("code", parent, id, textRuns(html), p);
  }

  // MARK: Seitenlinks

  private resolve(href: string, ctx: Ctx): { id: string; file: string | undefined } | undefined {
    if (href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("tel:")) return undefined;
    if (href.includes("://")) {
      const id = notionPageLink(href);
      return id === undefined ? undefined : { id, file: undefined };
    }
    // „C# Guide <ID>.html“: Notion schreibt das „#“ des Titels unkodiert in den Link, es beginnt dort keine Sprungmarke.
    const whole = this.local(joinPath(ctx.dir, removingPercentEncoding(href) ?? href));
    const path = this.pageFiles.has(whole) ? href : href.split("#").find((s) => s.length > 0) ?? href;
    if (!path.toLowerCase().endsWith(".html")) return undefined;
    const u = this.local(joinPath(ctx.dir, removingPercentEncoding(path) ?? path));
    const known = this.pageFiles.get(u);
    if (known !== undefined) return { id: known, file: u };
    const id = this.idInName(basename(u));
    if (id !== undefined) return { id, file: this.files.isFile(u) ? u : undefined };
    return undefined;
  }

  private pageLink(href: string, anchor: HTMLNode, id: string, parent: string, ctx: Ctx): string | undefined {
    const target = this.resolve(href, ctx);
    if (!target) {
      // Keine Seite: Link als Text behalten.
      const rt = trimRuns(this.richText(anchor.children, ctx));
      const text = isEmptyRuns(rt) ? textRuns(href) : rt;
      return this.append("text", parent, id, applyMarks(text, (m) => { if (isAddress(href)) m.link = href; }));
    }
    if (target.file !== undefined && !this.consumed.has(target.file)) {
      const ownFolder = this.ownFolder(ctx.file);
      const isChild = dirname(target.file) === ownFolder || (this.flat && dirname(target.file) === ctx.dir);
      if (isChild && parent.startsWith("b:") && this.shallow) return this.append("page", parent, target.id);
      if (isChild && parent.startsWith("b:")) {
        // Eine Unterseite: genau hier importieren.
        const pid = this.importPage(target.file, parent);
        if (pid !== undefined) return pid;
      }
    }
    const link = this.append("linkToPage", parent, id, [], { linkTarget: target.id });
    if (this.shallow) {
      // Fehlt das Ziel in Based, macht `commitHybridContent` daraus einen Link zu Notion.
      const text = trimWS(collapse(anchor.rawText));
      this.builder.update(link, (b) => {
        const x = b as Record<string, unknown>;
        if (text !== "") x[SHALLOW_TITLE_KEY] = text;
        if (href.includes("://")) x[SHALLOW_HREF_KEY] = href;
      });
    }
    return link;
  }

  // MARK: Spalten und einfache Tabellen

  private columns(n: HTMLNode, parent: string, ctx: Ctx): string | undefined {
    const cols = n.elements.filter((e) => e.has("column"));
    if (cols.length === 0) { this.convert(n.children, parent, ctx); return undefined; }
    // Based-Export: Spalten tragen keine ID und zählen nicht mit, sonst bekämen die Blöcke danach andere IDs als bisher.
    const own = (x: HTMLNode) => (ctx.based ? derivedID(ctx.pageID, "column", String((ctx.columns = (ctx.columns ?? 0) + 1))) : this.blockID(x, ctx));
    const id = this.append("columnList", parent, own(n));
    for (const c of cols) {
      const p: BlockProps = {};
      const w = c.style("width");
      if (w !== undefined) p.ratio = columnRatio(w);
      const cid = this.append("column", "b:" + id, own(c), [], p);
      this.convert(c.children, "b:" + cid, ctx);
    }
    return id;
  }

  private simpleTable(n: HTMLNode, parent: string, ctx: Ctx): string | undefined {
    const head = n.elements.find((e) => e.tag === "thead");
    const headRows = head?.elements.filter((e) => e.tag === "tr") ?? [];
    const bodyRows = [...n.elements.filter((e) => e.tag === "tbody").flatMap((b) => b.elements.filter((e) => e.tag === "tr")), ...n.elements.filter((e) => e.tag === "tr")];
    const rows = [...headRows, ...bodyRows];
    if (rows.length === 0) return undefined;
    const cellsOf = (r: HTMLNode) => r.elements.filter((e) => e.tag === "td" || e.tag === "th");
    const width = Math.max(...rows.map((r) => cellsOf(r).length));
    const p: BlockProps = { tableColumns: Math.max(1, width), tableHeaderRow: headRows.length > 0 };
    p.tableHeaderColumn = bodyRows.length > 0 && bodyRows.every((r) => {
      const c = cellsOf(r)[0];
      return c !== undefined && (c.tag === "th" || c.classList.some((x) => x.startsWith("simple-table-header")));
    });
    if (p.tableHeaderRow === false && p.tableHeaderColumn === false) { delete p.tableHeaderRow; delete p.tableHeaderColumn; }
    const id = this.append("table", parent, this.blockID(n, ctx), [], p);
    for (const r of rows) {
      const cells: RichText[] = cellsOf(r).map((c) => toRichText(trimRuns(this.richText(c.children, ctx))));
      while (cells.length < width) cells.push("");
      this.append("tableRow", "b:" + id, this.blockID(r, ctx), [], { cells });
    }
    return id;
  }

  // MARK: Text

  /** Text einer Zelle oder Überschrift, ohne die Seite zu importieren (Import ohne Token). */
  cellText(nodes: HTMLNode[], file: string, pageID: string): Run[] { return trimRuns(this.richText(nodes, newCtx(dirname(file), file, pageID))); }

  richText(nodes: HTMLNode[], ctx: Ctx): Run[] {
    const runs: Run[] = [];
    const add = (s: string, m: Marks) => {
      if (s === "") return;
      runs.push({ t: s.replaceAll(" ", " ").replaceAll("\r", ""), m });
    };
    const walk = (n: HTMLNode, marks: Marks, inLink: boolean) => {
      if (n.isText) {
        // Notion schreibt pre-wrap (Umbrüche sind <br>); allgemeines HTML fasst Leerraum zusammen.
        add(ctx.notion ? n.text.replaceAll("\n", " ") : collapse(n.text), marks);
        return;
      }
      const m: Marks = { ...marks };
      switch (n.tag) {
        case "br": add("\n", m); return;
        case "style": case "script": case "svg": return;
        case "strong": case "b": m.b = true; if (!ctx.notion) applyCSSMarks(n, ctx, m); break;
        case "em": case "i": m.i = true; if (!ctx.notion) applyCSSMarks(n, ctx, m); break;
        case "u": case "ins": m.u = true; break;
        case "s": case "del": case "strike": m.s = true; break;
        case "code": case "kbd": m.c = true; break;
        case "mark": {
          const h = n.classList.find((c) => c.startsWith("highlight-"));
          m.color = ((h !== undefined ? notionColor(h.slice(10)) : undefined) ?? "yellowBackground") as Marks["color"];
          break;
        }
        case "img": {
          const alt = n.attr("alt");
          if (!inLink && alt !== undefined && alt !== "" && !n.has("icon")) add(alt, m);
          return;
        }
        case "time": {
          const raw = n.textContent;
          const s = raw.startsWith("@") ? raw.slice(1) : raw;
          const d = parseDate(s);
          if (d) runs.push({ t: "@" + s, m, mention: { date: { _0: d } } }); else add(raw, m);
          return;
        }
        case "span": {
          if (n.has("notion-text-equation-token")) {
            const tex = trimWS(n.first((x) => x.tag === "annotation")?.rawText ?? n.textContent);
            runs.push({ t: tex, m, eq: tex });
            return;
          }
          if (n.has("user")) {
            const name = userName(n);
            runs.push({ t: name.startsWith("@") ? name : "@" + name, m, mention: { user: { _0: name.startsWith("@") ? name.slice(1) : name } } });
            return;
          }
          if (n.has("icon") && inLink) return;
          if ((n.attrs.get("style") ?? "").includes("border-bottom")) m.u = true;
          if (!ctx.notion) applyCSSMarks(n, ctx, m);
          if (ctx.based) {
            if (n.has("equation")) {
              const tex = trimWS(n.textContent).replace(/^\\\(|\\\)$/g, "").trim();
              runs.push({ t: tex, m, eq: tex });
              return;
            }
            const col = n.classList.find((c) => c.startsWith("color-") && BASED_COLORS.has(c.slice(6)));
            if (col) m.color = col.slice(6) as Marks["color"];
          }
          const h = n.classList.find((c) => c.startsWith("highlight-"));
          if (h !== undefined) {
            const c = notionColor(h.slice(10));
            if (c === undefined) delete m.color; else m.color = c as Marks["color"];
          }
          if (n.has("katex-mathml") || n.has("katex-html")) return;
          break;
        }
        case "a": {
          const href = n.attr("href");
          if (href === undefined || href === "") break;
          const target = this.resolve(href, ctx);
          if (target) {
            const label = n.children.filter((c) => !(c.tag === "span" && c.has("icon")) && c.tag !== "img");
            const text = trimWS(collapse(label.map((c) => c.rawText).join("")));
            const title = this.titles.get(target.id);
            // Flach gelesen ist offen, ob es das Ziel in Based gibt: die Adresse bleibt bis zum Einsetzen dabei.
            const address = this.shallow && href.includes("://") ? href : undefined;
            if (address !== undefined) m.link = address;
            if (title === undefined || text === "" || text === title || text.startsWith(title)) {
              runs.push({ t: text === "" ? (title ?? "Untitled") : text, m, mention: { page: { _0: target.id } } });
              return;
            }
            m.link = address ?? "based://page/" + target.id;
          } else if (href.startsWith("#") || !isAddress(href)) {
            break;
          } else {
            m.link = ctx.notion ? href : unwrapRedirect(href);
          }
          for (const c of n.children) walk(c, m, true);
          return;
        }
        default: break;
      }
      for (const c of n.children) walk(c, m, inLink);
    };
    for (const n of nodes) walk(n, PLAIN, false);
    return normalize(runs);
  }

  // MARK: Datenbanken

  private importInlineDatabase(table: HTMLNode, title: Run[], blockID: string, parent: string, ctx: Ctx): string | undefined {
    if (this.shallow) {
      const id = this.append("databaseInline", parent, blockID);
      const folder = this.rowFolder(table, ctx);
      const source = folder !== undefined ? this.idInName(basename(folder)) : undefined;
      this.builder.update(id, (b) => {
        const x = b as Record<string, unknown>;
        if (source !== undefined) x[SHALLOW_SOURCE_KEY] = source;
        if (!isEmptyRuns(title)) x[SHALLOW_TITLE_KEY] = plain(title);
      });
      return id;
    }
    // Zeilen, die in den Ordner einer anderen Datenbank zeigen: eine verknüpfte Ansicht dieser Datenbank. Der Ordner kann
    // auch unter dieser Seite liegen: bei einer Unterseite, oder die Datenbank steht noch einmal auf derselben Seite.
    let folder = this.rowFolder(table, ctx);
    const own = this.ownFolder(ctx.file);
    if (folder !== undefined && ((!folder.startsWith(own + "/") && folder !== own) || this.isForeign(folder, ctx.file) || this.sourceTable(folder, table, ctx) !== table)) {
      const done = this.dbBlockByFolder.has(folder) ? this.linkedView(blockID, this.dbBlockByFolder.get(folder), table, parent, false) : undefined;
      if (done !== undefined) return done;
      // Später auflösen: die Quelle kann noch kommen, oder sie wird gerade gelesen (Ansicht in einer ihrer Zeilen).
      const id = this.append("databaseInline", parent, blockID);
      this.linkedCandidates.push({ blockID: id, folder, csv: undefined, table, dir: ctx.dir, title, parent, inline: true });
      return id;
    }
    // Abnahme F3: eine Tabelle ohne Zeilen ist entweder wirklich leer oder eine verknüpfte Ansicht, deren Filter
    // gerade nichts zeigt. Die CSV daneben („… <id>_all.csv“) trägt dann alle Zeilen der Quelle.
    if (folder === undefined) {
      const csv = this.csvTwin(blockID, own, ctx.dir);
      // Liegt der Ordner mit ihren Zeilen daneben, ist es die Datenbank selbst und der Filter ihrer Ansicht zeigt nichts.
      if (csv && csv.titles.length > 0) folder = this.ownRowFolder(own, blockID, plain(title), ctx);
      if (folder === undefined && csv && csv.titles.length > 0) {
        const id = this.append("databaseInline", parent, blockID);
        this.linkedCandidates.push({ blockID: id, folder: undefined, csv, table, dir: ctx.dir, title, parent, inline: true });
        return id;
      }
      // Ohne Namen in Notion: der Name der Ansicht aus der CSV daneben („Untitled <id>_Lab Journal.csv“), wie der Markdown-Weg.
      if (isEmptyRuns(title) && csv?.view !== undefined) title = textRuns(csv.view);
      folder ??= this.onlyRowFolder(own, blockID, table, ctx);
    }
    this.importDatabase(table, title, undefined, blockID, parent, true, ctx, {}, folder);
    return blockID;
  }

  /** Ordner im Ordner der Seite, der zu einer Datenbank ohne sichtbare Zeilen gehört: nach der ID, ohne eine im Namen nach diesem. */
  private ownRowFolder(own: string, blockID: string, title: string, ctx: Ctx): string | undefined {
    const shown = new Set(ctx.body?.all((n) => n.tag === "table" && n.has("collection-content")).map((t) => this.rowFolder(t, ctx)));
    const free = this.files.list(own).filter((f) => this.files.isDirectory(f) && !this.files.isFile(f) && !shown.has(f) && !this.folderOwner.has(f) && !this.dbBlockByFolder.has(f) && (this.idInName(basename(f)) ?? blockID) === blockID);
    const named = free.filter((f) => title !== "" && cleanTitle(basename(f)) === title);
    return free.find((f) => this.idInName(basename(f)) === blockID) ?? (named.length === 1 ? named[0] : undefined);
  }

  /**
   * Die Ansicht heißt anders als ihre Datenbank (und ihr Ordner) und zeigt keine Zeile: hat die Seite nur diese eine leere
   * Tabelle und nur einen übrigen Ordner, dessen Seiten ihre Spalten tragen, sind es ihre Zeilen.
   */
  private onlyRowFolder(own: string, blockID: string, table: HTMLNode, ctx: Ctx): string | undefined {
    const tables = ctx.body?.all((n) => n.tag === "table" && n.has("collection-content")) ?? [];
    if (tables.filter((t) => this.rowFolder(t, ctx) === undefined).length !== 1) return undefined;
    const shown = new Set(tables.map((t) => this.rowFolder(t, ctx)));
    const free = this.files.list(own).filter((f) => this.files.isDirectory(f) && !this.files.isFile(f) && !shown.has(f) && !this.folderOwner.has(f) && !this.dbBlockByFolder.has(f));
    // Trägt der Ordner die Notion-ID einer anderen Datenbank, sind es deren Zeilen.
    if (free.length !== 1 || (this.idInName(basename(free[0]!)) ?? blockID) !== blockID) return undefined;
    const names = new Set(headerNames(table));
    const pages = this.files.list(free[0]!).filter((f) => this.files.isFile(f) && isHTMLFile(f) && this.idInName(basename(f)) !== undefined);
    const fits = (f: string) => this.load(f)?.first((n) => n.tag === "table" && n.has("properties"))?.all((n) => n.tag === "th").some((th) => names.has(th.textContent)) === true;
    return pages.length > 0 && pages.every(fits) ? free[0] : undefined;
  }

  /** „X <id>.html“ mit „X <id>.csv“ daneben: eine ganzseitige Datenbank. */
  private hasCSV(file: string): boolean {
    const stem = stripExtension(file);
    return this.files.isFile(stem + ".csv") || this.files.isFile(stem + "_all.csv");
  }

  /** Gehört der Ordner einer anderen ganzseitigen Datenbank oder liegt er im Ordner einer anderen Seite? */
  private isForeign(folder: string, file: string): boolean {
    // Ordner ohne ID: liegt daneben eine ganzseitige Datenbank dieses Namens (mit CSV), sind es ihre Zeilen.
    const beside = this.folderOwner.get(folder);
    if (beside !== undefined && beside !== file && this.hasCSV(beside)) return true;
    if (dirname(folder) === this.ownFolder(file)) return false;
    const owner = beside ?? this.folderOwner.get(dirname(folder));
    return owner !== undefined && owner !== file;
  }

  /**
   * Welche der Tabellen einer Seite mit Zeilen aus demselben Ordner die Datenbank selbst ist; die anderen sind Ansichten
   * davon. Die ID des Ordners entscheidet, sonst die Zahl der Zeilen. Ohne ID im Ordnernamen können sich zwei Datenbanken
   * gleichen Namens den Ordner teilen: dann zählt nur, was dieselben Zeilen zeigt.
   */
  private sourceTable(folder: string, table: HTMLNode, ctx: Ctx): HTMLNode {
    const id = this.idInName(basename(folder));
    const rows = (t: HTMLNode) => t.all((n) => n.tag === "td" && n.has("cell-title")).map((td) => td.first((n) => n.tag === "a")?.attr("href"));
    const mine = new Set(rows(table));
    let best = { table, rows: 0, named: false };
    const visit = (n: HTMLNode, box: HTMLNode | undefined) => {
      if (n.tag === "table" && n.has("collection-content")) {
        if (this.rowFolder(n, ctx) !== folder) return;
        const list = rows(n);
        if (id === undefined && !list.some((h) => mine.has(h))) return;
        const named = id !== undefined && notionUUID((box ?? n).attr("id") ?? "") === id;
        if (best.rows === 0 || (named && !best.named) || (named === best.named && list.length > best.rows)) best = { table: n, rows: list.length, named };
        return;
      }
      for (const c of n.children) visit(c, n.tag === "div" && n.has("collection-content") ? n : box);
    };
    if (ctx.body) visit(ctx.body, undefined);
    return best.table;
  }

  /** Ordner, den sich keine zweite Datei gleichen Namens teilt: alles darin gehört zu dieser Datenbank. */
  private ownsFolderAlone(folder: string, ctx: Ctx): boolean {
    if (dirname(folder) !== ctx.dir) return true; // im Ordner der Seite nach Name oder Spalten gefunden
    return this.files.list(ctx.dir).filter((f) => this.files.isFile(f) && isHTMLFile(f) && this.ownFolder(f) === folder).length === 1;
  }

  /** Seite ohne Eigenschaften, deren Zeile in der CSV auch nur einen Titel hat. */
  private isEmptyRow(doc: HTMLNode, csv: CSVTwin): boolean {
    const title = trimSpaces(doc.first((n) => n.has("page-title"))?.textContent ?? "");
    return csv.rows.some((x) => exactTitle(x[0] ?? "") === exactTitle(title) && x.slice(1).every((v) => trimSpaces(v) === ""));
  }

  /** Zeilenseiten im Ordner einer Datenbank, die ihre Tabelle nicht zeigt (Filter der exportierten Ansicht). */
  private unlistedRows(blockID: string, folder: string, listed: Set<string>, columns: string[], ctx: Ctx, csv?: CSVTwin, all = false): { file: string; doc: HTMLNode }[] {
    if (folder === ctx.dir) return [];
    const elsewhere = new Set(ctx.body && this.idInName(basename(folder)) === undefined
      ? ctx.body.all((n) => n.tag === "td" && n.has("cell-title")).flatMap((td) => { const f = this.rowFile(td, ctx.dir); return f !== undefined ? [f] : []; }) : []);
    const out: { file: string; doc: HTMLNode }[] = [];
    for (const file of this.files.list(folder).filter((f) => this.files.isFile(f) && isHTMLFile(f)).sort(comparePaths)) {
      if (listed.has(file) || elsewhere.has(file) || this.consumed.has(file) || notionIDInFileName(basename(file)) === undefined) continue;
      // Mehrere Quellen teilen sich den Ordner: welche es ist, steht schon fest.
      const source = this.rowSource.get(file);
      if (source !== undefined && source !== blockID && source !== csv?.id) continue;
      const doc = this.load(file);
      const props = doc?.first((n) => n.tag === "table" && n.has("properties"));
      if (!doc || (!props && source === undefined && !(csv && this.isEmptyRow(doc, csv)))) continue;
      if (props && !all && source === undefined && this.idInName(basename(folder)) === undefined) {
        const names = new Set(props.all((n) => n.tag === "th").map((th) => th.textContent));
        // Leere Spalten lässt Notion auf der Seite weg: dann müssen alle genannten in der CSV der Datenbank stehen.
        if (!columns.every((c) => names.has(c)) && !(csv && names.size > 0 && [...names].every((n) => csv.header.includes(n)))) continue;
      }
      out.push({ file, doc });
    }
    return out;
  }

  /**
   * Datenbank mit mehreren Quellen: die Seite zeigt nur eine, jede hat ihre CSV „Titel <ID>_Name der Quelle <Quellen-ID>.csv“.
   * Die zur Tabelle passt (Spalten), bleibt bei ihr; die anderen werden eigene Datenbanken daneben.
   */
  private otherSources(file: string, pageID: string, heads: string[], folder: string, listed: ReadonlySet<string>): { shown?: { id: string; name: string }; others: { id: string; name: string; header: string[]; hasPages: boolean }[] } {
    const own = basename(stripExtension(file)) + "_";
    const found = new Map<string, NotionSource>();
    for (const f of this.files.list(dirname(file)).sort(comparePaths)) {
      const m = basename(f).startsWith(own) ? /^(.+)\s([0-9a-f]{32})(?:_all)?\.csv$/i.exec(basename(f).slice(own.length)) : null;
      const id = m ? notionUUID(m[2]!) : undefined;
      if (!m || id === undefined || !this.files.isFile(f)) continue;
      const known = found.get(id);
      if (known && !listsEveryRow(f)) { known.files.push(f); continue; }
      const [head = [], ...rows] = decodeCSV(this.files.readText(f) ?? "", true), header = head.map((h) => h.replace(/^\uFEFF/, ""));
      found.set(id, { ...(known ?? { id, name: m[1]!, header }), list: { header, rows }, dir: dirname(f), files: [...(known?.files ?? []), f], everyColumn: true });
    }
    const shared = (o: NotionSource) => heads.filter((h) => o.header.includes(h)).length;
    const all = [...found.values()], shown = all.reduce<NotionSource | undefined>((a, b) => (a && shared(a) >= shared(b) ? a : b), undefined);
    const others = all.filter((o) => o !== shown && o.header.length > 0);
    for (const o of others) { this.sourceBlocks.add(o.id); for (const f of o.files) this.sourceFiles.set(f, o.id); }
    if (!shown || others.length === 0) return { others: [] };
    const owned = this.assignRowPages(folder, [shown, ...others], new Map([...listed].map((f) => [f, shown])), "its data sources");
    for (const [f, source] of owned) this.rowSource.set(f, source === undefined ? NO_SOURCE : source === shown ? pageID : source.id);
    if (this.openSources.has(shown.id)) this.openSources.add(pageID);
    return { shown: { id: shown.id, name: shown.name }, others: others.map((o) => ({ id: o.id, name: o.name, header: o.header, hasPages: [...owned.values()].includes(o) })) };
  }

  /** Dateien, auf die die Zeilen einer Tabelle verweisen. */
  private rowFiles(table: HTMLNode, dir: string): Set<string> {
    return new Set(table.all((n) => n.tag === "td" && n.has("cell-title")).flatMap((td) => this.rowFile(td, dir) ?? []));
  }

  /**
   * Gleichnamige Datenbanken teilen sich einen Ordner, wenn er keine Notion-ID trägt. Jede Zeilenseite gehört zu der, deren
   * Tabelle sie nennt, sonst zu der einzigen, die in Frage kommt (`row-owner.ts`), oder zu keiner.
   */
  private splitFolder(folder: string, ctx: Ctx): void {
    if (this.splitFolders.has(folder) || this.idInName(basename(folder)) !== undefined) return;
    this.splitFolders.add(folder);
    const dir = dirname(folder), ids = new Map<string, string>();
    for (const f of this.files.list(dir)) {
      const m = /^(.*)\s([0-9a-f]{32})(?:_.+)?\.csv$/i.exec(basename(f)), id = m?.[1] === basename(folder) ? notionUUID(m[2]!) : undefined;
      if (id !== undefined && this.files.isFile(f)) ids.set(id, joinPath(dir, `${m![1]!} ${m![2]!}.html`));
    }
    if (ids.size < 2) return;
    const listed = new Map<string, NotionSource>(), sources: NotionSource[] = [];
    for (const [id, page] of ids) {
      const csv = this.csvTwin(id, dir);
      if (!csv) continue;
      const source: NotionSource = { id, name: basename(folder), header: csv.header, list: csv, dir, files: [], everyColumn: csv.complete };
      sources.push(source);
      const doc = this.files.isFile(page) ? this.load(page) : undefined, own = ctx.body?.first((n) => notionUUID(n.attr("id") ?? "") === id);
      for (const f of [...(doc ? this.rowFiles(doc, dir) : []), ...(own ? this.rowFiles(own, ctx.dir) : [])]) if (!listed.has(f)) listed.set(f, source);
    }
    for (const [f, source] of this.assignRowPages(folder, sources, listed, "the databases that share its folder")) if (!this.rowSource.has(f)) this.rowSource.set(f, source?.id ?? NO_SOURCE);
  }

  /** Mehrere Quellen, ein Ordner: wem jede Zeilenseite gehört. `listed`: steht durch eine Tabelle schon fest. `undefined`: keiner. */
  private assignRowPages(folder: string, sources: readonly NotionSource[], listed: ReadonlyMap<string, NotionSource>, among: string): Map<string, NotionSource | undefined> {
    const out = new Map<string, NotionSource | undefined>();
    if (!this.files.isDirectory(folder) || this.files.isFile(folder)) return out;
    const lists = sources.map(({ list: { header, rows }, dir, everyColumn }) => ({
      header, everyColumn, place: this.place(dir), kinds: header.map((h, i) => { const column = rows.map((r) => r[i] ?? ""); return comparedKind(inferCSVType(h, column), column); }),
      exact: groupBy(rows, (r) => exactTitle(r[0] ?? "")), plain: groupBy(rows, (r) => plainTitle(r[0] ?? "")),
    }));
    let loose = 0;
    for (const file of this.files.list(folder)) {
      if (!this.files.isFile(file) || !isHTMLFile(file) || notionIDInFileName(basename(file)) === undefined) continue;
      const known = listed.get(file), doc = known ? undefined : this.load(file);
      if (known) out.set(file, known);
      if (!doc) continue;
      const title = doc.first((n) => n.has("page-title"))?.textContent ?? "";
      const values = new Map((doc.first((n) => n.tag === "table" && n.has("properties"))?.all((n) => n.tag === "tr") ?? [])
        .map((tr) => [tr.first((n) => n.tag === "th")?.textContent ?? "", written(csvText(tr.first((n) => n.tag === "td")), this.place(dirname(file)))] as const));
      const { owner, open } = ownerOf(lists.map((t) => {
        const cell = (r: readonly string[], i: number) => written(r[i] ?? "", t.place);
        const agrees = (r: readonly string[]) => t.header.every((h, i) => i === 0 || !differs(cell(r, i), values.get(h) ?? "", t.kinds[i]));
        const exact = (t.exact.get(exactTitle(title)) ?? []).filter(agrees), rows = exact.length > 0 ? exact : (t.plain.get(plainTitle(title)) ?? []).filter(agrees);
        const shared = Math.max(0, ...rows.slice(0, MAX_NAMESAKES).map((r) => t.header.filter((h, i) => i > 0 && (values.get(h) ?? "") !== "" && cell(r, i) !== "").length));
        return { title: exact.length > 0 ? 2 : rows.length > 0 ? 1 : 0, columns: t.header.slice(1).filter((h) => values.has(h)).length, shared, complete: t.everyColumn };
      }));
      for (const i of open) this.openSources.add(sources[i]!.id);
      if (owner === undefined) loose += 1;
      out.set(file, owner === undefined ? undefined : sources[owner]!);
    }
    if (loose > 0) this.builder.warnings.push(`“${cleanTitle(basename(folder)) || "Untitled"}”: ${loose} row page${loose === 1 ? "" : "s"} could belong to more than one of ${among}; ${loose === 1 ? "it was kept as a page of its" : "they were kept as pages of their"} own, and no row was replaced`);
    return out;
  }

  /**
   * Zeilen, die nur die CSV neben der Datenbank nennt (die exportierte Ansicht war gefiltert und sie haben keine Seite).
   * Sie kommen dazu; was nicht sicher verschieden ist, nennt der Bericht. Die Werte folgen mit dem Schema. Das Ergebnis nennt
   * jede Zeile mit ihrer CSV-Zeile.
   */
  private csvOnlyRows(csv: CSVTwin, dbID: string, title: Run[], rows: RowSource[], isOpen: boolean): { header: string[]; dir: string; rows: { row: RowSource; raw: string[] }[] } {
    const titleOf = (raw: string) => plainMentions(raw, (path) => this.titles.get(this.idInName(basename(removingPercentEncoding(path) ?? path)) ?? ""));
    const text = (r: RowSource) => { const known = new Map<string, string>(); return (h: string) => { let t = known.get(h); if (t === undefined) known.set(h, (t = written(csvText(r.cells.get(h)), this.place(r.cellDirs.get(h) ?? "")))); return t; }; };
    const had = rows.map((r) => ({ title: plain(r.title), text: text(r) }));
    const kinds = csv.header.map((h, i) => inferCSVType(h, csv.rows.map((r) => r[i] ?? "")));
    const { only: open, unsure, unlisted, pairs } = rowsOnlyInCSV({ rows: csv.rows, header: csv.header, kinds, place: this.place(csv.dir), complete: csv.complete }, had, titleOf);
    // Ganz leere Zeilen zählen mit: eine, die offen blieb, hebt den Beweis auf (`withdrawOpenLists`). Angelegt wird sie nicht.
    const isBlank = (r: readonly string[]) => r.every((x) => x === ""), only = open.filter((r) => !isBlank(r)), blank = open.length - only.length;
    // Nur „X_all.csv“ mit der ID dieser Datenbank nennt jede Zeile, und nur, wenn jede Zeile der Tabelle darin steht (`reimport-clear.ts`).
    if (csv.complete && csv.otherID !== true && !isOpen && unlisted === 0 && unsure.size === 0) this.builder.markProven({ database: dbID, rows: csv.rows.length, byID: false });
    // Die Seite einer Zeile lässt manche gefüllte Spalte weg; ihre Zeile in der CSV nennt sie.
    const known = rows.flatMap((row, i) => { const raw = pairs.get(i); return raw === undefined ? [] : [{ row, raw }]; });
    const name = plain(title) || "Untitled", count = only.length;
    const seen = new Map<string, number>();
    const added = only.map((raw) => {
      const label = trimSpaces(titleOf(raw[0] ?? "")), n = (seen.get(label) ?? 0) + 1;
      seen.set(label, n);
      const row: RowSource = { id: derivedID(dbID, "row", label, String(n)), title: textRuns(label === "Untitled" ? "" : label), cells: new Map(), cellDirs: new Map(), file: undefined, doc: undefined, icon: undefined };
      rows.push(row);
      this.rowDatabase.set(row.id, dbID);
      return { row, raw };
    });
    if (blank > 0) this.builder.warnings.push(`“${name}”: ${blank} empty row${blank === 1 ? "" : "s"} of the CSV file ${blank === 1 ? "has" : "have"} no title, value or page in this export and ${blank === 1 ? "was" : "were"} not added`);
    if (count > 0) this.builder.warnings.push(`“${name}”: ${count} row${count === 1 ? " is" : "s are"} only in the CSV file of the export (the exported view was filtered) and ${count === 1 ? "has" : "have"} the values listed there${unsure.size > 0 ? `; ${unsure.size} of them may already be there under the same title: compare them` : ""}`);
    if (count > 0 && unlisted > 0) this.builder.warnings.push(`“${name}”: ${unlisted} row${unlisted === 1 ? " of the table is" : "s of the table are"} not in the CSV file under ${unlisted === 1 ? "its" : "their"} title — compare ${unlisted === 1 ? "it" : "them"} with the rows from the file`);
    return { header: csv.header, dir: csv.dir, rows: [...known, ...added] };
  }

  /** Ordner, von dem aus die Pfade einer Datei gelten. */
  private place(dir: string): Place { return { dir, isFile: (path) => this.files.isFile(this.local(path)) }; }

  /** Datei, auf die die Titelzelle einer Zeile verweist. */
  private rowFile(cell: HTMLNode | undefined, dir: string): string | undefined {
    const href = cell?.first((n) => n.tag === "a")?.attr("href");
    if (href === undefined || href.includes("://")) return undefined;
    const u = this.local(joinPath(dir, removingPercentEncoding(href) ?? href));
    return this.files.isFile(u) ? u : undefined;
  }

  /** CSV-Dateien, die Notion einer Datenbank im HTML-Export danebenlegt: Kopf und Zeilentitel aus „…_all.csv“, Name der Ansicht. */
  private csvTwin(blockID: string, ...dirs: string[]): CSVTwin | undefined {
    const hex = blockID.replaceAll("-", "").toLowerCase();
    let out: CSVTwin | undefined;
    for (const dir of new Set(dirs)) {
      if (!this.files.isDirectory(dir) && dir !== "") continue;
      for (const f of this.files.list(dir)) {
        const name = basename(f);
        if (extname(f).toLowerCase() !== "csv" || !name.toLowerCase().includes(hex)) continue;
        if ((this.sourceFiles.get(f) ?? blockID) !== blockID) continue;
        out ??= { id: blockID, header: [], titles: [], rows: [], dir, view: undefined, complete: false };
        const suffix = /[0-9a-f]{32}_(.+)\.csv$/i.exec(name)?.[1];
        if (suffix !== undefined && suffix.toLowerCase() !== "all") out.view ??= suffix;
        const whole = listsEveryRow(name);
        if (suffix === undefined || whole || out.header.length === 0) {
          const table = decodeCSV(this.files.readText(f) ?? "", true);
          if (table[0] && (whole || out.header.length === 0)) {
            out.header = table[0].map((h) => h.replace(/^\uFEFF/, ""));
            out.rows = table.slice(1);
            out.titles = out.rows.filter((r) => r.some((x) => x !== "")).map((r) => trimSpaces(r[0] ?? ""));
            out.dir = dir;
            // Auch bei mehreren Quellen: „X <id>_Quelle <id>_all.csv“.
            out.complete = whole;
          }
        }
      }
    }
    return out;
  }

  /** CSV einer eingebetteten Tabelle, deren Datenbank in Based die Kennung ihrer Seite trägt: beide IDs sind verschieden. */
  private csvOfTable(tableID: string, ...dirs: string[]): CSVTwin | undefined {
    const csv = this.csvTwin(tableID, ...dirs);
    return csv && { ...csv, otherID: true };
  }

  /** Datenbank des Exports, deren CSV dieselben Zeilen mit denselben Werten nennt: die Quelle der verknüpften Ansicht. */
  private sourceByCSV(csv: CSVTwin): string | undefined {
    const wanted = csv.header.map((h, i) => [h, i] as const).filter(([h, i]) => i === 0 || h !== "");
    const hits = this.builder.databases.filter((db) => {
      const own = this.csvByDatabase.get(db.id);
      if (!own || own.rows.length !== csv.rows.length) return false;
      const at = wanted.map(([h, i]) => (i === 0 ? 0 : own.header.indexOf(h)));
      if (at.includes(-1)) return false;
      // Jede Spalte zählt, mit ihrem genauen Wert; Pfade mit ihrem Ort, denn die Dateien liegen in verschiedenen Ordnern.
      const key = (t: CSVTwin, row: readonly string[], columns: readonly number[]) => { const place = this.place(t.dir); return columns.map((i) => written(row[i] ?? "", place)).join("\u001f"); };
      const open = groupBy(own.rows, (row) => key(own, row, at));
      return csv.rows.every((row) => open.get(key(csv, row, wanted.map(([, i]) => i)))?.pop() !== undefined);
    });
    return hits.length === 1 ? hits[0]!.blockID : undefined;
  }

  private linkedView(blockID: string, srcBlock: string | undefined, table: HTMLNode, parent: string, existing: boolean): string | undefined {
    const dbID = srcBlock !== undefined ? this.databaseByBlock.get(srcBlock) : undefined;
    const db = dbID !== undefined ? this.builder.database(dbID) : undefined;
    if (!db || dbID === undefined) return undefined;
    this.linkedViews += 1;
    const viewID = derivedID(blockID, "view");
    const now = this.builder.now();
    const props: { id: string; visible: boolean }[] = [];
    for (const n of headerNames(table)) {
      const p = propertyNamed(db, n);
      if (p) props.push({ id: p.id, visible: true });
    }
    for (const p of db.properties) if (!props.some((x) => x.id === p.id)) props.push({ id: p.id, visible: false });
    const v: DatabaseView = { id: viewID, databaseID: dbID, blockID, name: "Table", type: "table", sortKey: FIRST_KEY, properties: props, createdAt: now, updatedAt: now, stamp: { ...ZERO_STAMP } };
    this.builder.addView(v);
    const bp: BlockProps = { databaseID: dbID, viewIDs: [viewID] };
    if (existing) this.builder.update(blockID, (b) => { b.props = bp; });
    else this.append("databaseInline", parent, blockID, [], bp);
    return blockID;
  }

  /** Ordner mit den Zeilenseiten, auf die eine Tabelle verlinkt. */
  private rowFolder(table: HTMLNode, ctx: Ctx): string | undefined {
    for (const td of table.all((n) => n.tag === "td" && n.has("cell-title"))) {
      const href = td.first((n) => n.tag === "a")?.attr("href");
      if (href !== undefined && !href.includes("://")) return dirname(this.local(joinPath(ctx.dir, removingPercentEncoding(href) ?? href)));
    }
    return undefined;
  }

  private importDatabase(table: HTMLNode, title: Run[], summary: Run[] | undefined, blockID: string, parent: string | undefined,
                         inline: boolean, ctx: Ctx, extra: BlockProps, rowsIn?: string, csvIn?: CSVTwin): string {
    const dbID = derivedID(blockID, "database");
    this.databaseByBlock.set(blockID, dbID);
    const folder = this.rowFolder(table, ctx) ?? rowsIn;
    const rowsAt = folder ?? joinPath(ctx.dir, plain(title));
    if (!this.sourceBlocks.has(blockID) || !this.dbBlockByFolder.has(rowsAt)) this.dbBlockByFolder.set(rowsAt, blockID);
    // Zeigt die Tabelle Zeilen aus einem anderen Ordner, gehört der Ordner daneben trotzdem zu dieser Datenbank.
    if (rowsIn !== undefined && !this.dbBlockByFolder.has(rowsIn)) this.dbBlockByFolder.set(rowsIn, blockID);
    const notionDB = folder !== undefined ? this.idInName(basename(folder)) : undefined;
    if (notionDB !== undefined && notionDB !== blockID && !this.dbAliases.has(notionDB)) this.dbAliases.set(notionDB, blockID);

    // Kopf
    const ths = table.first((n) => n.tag === "thead")?.all((n) => n.tag === "th") ?? [];
    let columns: Column[] = ths.map((th) => ({ name: th.textContent, hint: svgType(th), rowType: new Map() }));
    const trs = (table.first((n) => n.tag === "tbody") ?? table).elements.filter((e) => e.tag === "tr");
    let titleIndex: number | undefined = columns.findIndex((c) => c.hint === "title");
    if (titleIndex < 0) titleIndex = undefined;
    if (titleIndex === undefined && trs[0]) {
      const i = trs[0].elements.filter((e) => e.tag === "td").findIndex((td) => td.has("cell-title"));
      if (i >= 0) titleIndex = i;
    }
    const ti = titleIndex ?? 0;
    if (columns.length === 0) columns = [{ name: "Name", hint: "title", rowType: new Map() }];
    (trs[0]?.elements.filter((e) => e.tag === "td") ?? []).forEach((td, i) => {
      if (i < columns.length) columns[i]!.cellClass = td.classList.find((c) => c.startsWith("cell-") && c !== "cell-title");
    });

    // Zeilen (Tabellenzellen + Zeilenseiten)
    const rows: RowSource[] = [];
    const extraNames: string[] = [];
    const extraTypes = new Map<string, Map<string, number>>();
    const vote = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
    const listed = new Set(trs.flatMap((tr) => { const cells = tr.elements.filter((e) => e.tag === "td"), f = this.rowFile(cells[ti] ?? cells[0], ctx.dir); return f !== undefined ? [f] : []; }));
    const csv = csvIn ?? this.csvTwin(blockID, this.ownFolder(ctx.file), ctx.dir);
    if (csv) this.csvByDatabase.set(dbID, csv);
    if (folder !== undefined) this.splitFolder(folder, ctx);
    const unlisted = folder === undefined ? [] : this.unlistedRows(blockID, folder, listed, columns.flatMap((c, i) => (i === ti ? [] : [c.name])), ctx, csv, folder === rowsIn && this.ownsFolderAlone(folder, ctx));
    const addRow = (tr: HTMLNode, ri: number, page?: { file: string; doc: HTMLNode }) => {
      const tds = tr.elements.filter((e) => e.tag === "td");
      const titleCell = ti < tds.length ? tds[ti] : tds[0];
      const a = titleCell?.first((n) => n.tag === "a");
      const file = page?.file ?? this.rowFile(titleCell, ctx.dir);
      const ahref = page !== undefined ? basename(page.file) : a?.attr("href");
      const trID = tr.attr("id");
      const rid = (trID !== undefined ? notionUUID(trID) : undefined)
        ?? (ahref !== undefined ? this.idInName(basename(removingPercentEncoding(ahref) ?? ahref)) : undefined)
        // „C# Guide <ID>.html“ liest der einfache Import nicht als Kennung: die Seite behält die, unter der sie schon lief.
        ?? (page !== undefined ? this.pageFiles.get(page.file) : undefined)
        ?? derivedID(dbID, "row", String(ri));
      const labelSource = a ?? titleCell;
      const label = labelSource ? labelSource.children.filter((c) => !(c.tag === "span" && c.has("icon")) && c.tag !== "img") : [];
      const tctx = newCtx(ctx.dir, ctx.file, rid);
      const row: RowSource = { id: rid, title: trimRuns(this.richText(label, tctx)), cells: new Map(), cellDirs: new Map(), file, doc: undefined, icon: undefined };
      const icon = a?.first((n) => n.has("icon"));
      if (icon) {
        const src = icon.attr("src");
        if (icon.tag === "img" && src !== undefined) {
          const r = this.media(src, tctx);
          if (r) row.icon = r.asset ? { asset: r.asset } : { url: r.url ?? src };
        } else {
          const e = importedEmoji(icon.textContent);
          if (e !== undefined) row.icon = e;
        }
      }
      tds.forEach((td, i) => {
        if (i !== ti && i < columns.length) { row.cells.set(columns[i]!.name, td); row.cellDirs.set(columns[i]!.name, ctx.dir); }
      });
      if (file !== undefined && !this.consumed.has(file)) {
        const doc = page?.doc ?? this.load(file);
        if (doc) {
          // Ein Datum im Titel schreibt die Tabelle relativ („@Yesterday“), die Seite selbst richtig.
          if (page || plain(row.title).startsWith("@")) {
            const own = trimRuns(this.richText(doc.first((n) => n.has("page-title"))?.children ?? [], newCtx(dirname(file), file, rid)));
            if (page || !isEmptyRuns(own)) row.title = own;
          }
          this.consumed.add(file);
          this.tick();
          row.doc = doc;
          const props = doc.first((n) => n.tag === "table" && n.has("properties"));
          for (const tr2 of props?.all((n) => n.tag === "tr") ?? []) {
            const th = tr2.first((n) => n.tag === "th"), td = tr2.first((n) => n.tag === "td");
            if (!th || !td) continue;
            const name = th.textContent;
            const typeClass = tr2.classList.find((c) => c.startsWith("property-row-"))?.slice(13);
            const ci = columns.findIndex((c) => c.name === name);
            if (ci >= 0) {
              if (typeClass !== undefined) vote(columns[ci]!.rowType, typeClass);
              if (columns[ci]!.hint === undefined) columns[ci]!.hint = svgType(th);
            } else {
              if (!extraNames.includes(name)) extraNames.push(name);
              let votes = extraTypes.get(name);
              if (!votes) extraTypes.set(name, (votes = new Map()));
              if (typeClass !== undefined) vote(votes, typeClass);
              else { const t = svgType(th); if (t !== undefined) vote(votes, "svg:" + t); }
            }
            row.cells.set(name, td);
            row.cellDirs.set(name, dirname(file));
          }
          const header = doc.first((n) => n.tag === "header");
          const iconBox = header?.first((n) => n.has("page-header-icon"));
          if (iconBox) {
            const img = iconBox.first((n) => n.tag === "img");
            const src = img?.attr("src");
            if (img && src !== undefined) {
              const r = this.media(src, newCtx(dirname(file), file, rid));
              row.icon = r ? (r.asset ? { asset: r.asset } : { url: r.url ?? src }) : undefined;
            } else {
              const e = importedEmoji(iconBox.textContent);
              if (e !== undefined) row.icon = e;
            }
          }
        }
      }
      rows.push(row);
      this.rowDatabase.set(rid, dbID);
      this.titles.set(rid, plain(row.title));
      if (file !== undefined) this.pageFiles.set(file, rid);
    };
    trs.forEach((tr, ri) => addRow(tr, ri));
    unlisted.forEach((page, i) => addRow(new HTMLNode("tr"), trs.length + i, page));
    const csvRows = csv && this.csvOnlyRows(csv, dbID, title, rows, this.openSources.has(blockID) || this.openSources.has(csv.id));
    for (const name of csvRows?.header.slice(1) ?? []) if (name !== "" && !columns.some((c) => c.name === name) && !extraNames.includes(name)) extraNames.push(name);

    // Schema
    const schema: PropertySchema[] = [];
    const visible: string[] = [];
    const titleName = ti < columns.length ? columns[ti]!.name : "Name";
    schema.push({ id: TITLE_PROPERTY_ID, name: titleName === "" ? "Name" : titleName, type: "title" });
    visible.push(TITLE_PROPERTY_ID);
    const allNames: { name: string; hint: string | undefined; votes: Map<string, number>; visible: boolean }[] = [];
    columns.forEach((c, i) => { if (i !== ti) allNames.push({ name: c.name, hint: c.hint, votes: c.rowType, visible: true }); });
    for (const n of extraNames) {
      const votes = new Map(extraTypes.get(n) ?? []);
      const svgKey = [...votes.keys()].find((k) => k.startsWith("svg:"));
      for (const k of [...votes.keys()]) if (k.startsWith("svg:")) votes.delete(k);
      allNames.push({ name: n, hint: svgKey?.slice(4), votes, visible: false });
    }
    for (const { name, hint, votes, visible: isVisible } of allNames) {
      let cells = rows.map((r) => r.cells.get(name)).filter((c): c is HTMLNode => c !== undefined);
      const column = csvRows?.header.indexOf(name) ?? -1;
      let best: [string, number] | undefined;
      for (const [k, v] of votes) if (!best || v > best[1]) best = [k, v];
      let type = (best ? rowType(best[0]) : undefined) ?? hint ?? (cells.length === 0 && csvRows && column > 0 ? inferCSVType(name, csvRows.rows.map(({ raw }) => raw[column] ?? "")) : guessType(cells));
      if (type === "title") type = "text";
      if (csvRows && column > 0) {
        const silent = csvRows.rows.filter(({ row }) => !row.cells.has(name));
        for (const { row, raw } of silent) { row.cells.set(name, csvCell(type, raw[column] ?? "")); row.cellDirs.set(name, csvRows.dir); }
        cells = [...cells, ...silent.map(({ row }) => row.cells.get(name)!)];
      }
      const p: PropertySchema = { id: derivedID(dbID, "property", name), name, type: type as PropertySchema["type"] };
      if (type === "formula" || type === "rollup") {
        // Der HTML-Export hat nur Werte: als feste Werte behalten.
        const inner = guessType(cells);
        p.type = (["number", "date", "checkbox"].includes(inner) ? inner : "text") as PropertySchema["type"];
        p.description = `${type === "formula" ? "Formula" : "Rollup"} in Notion (the HTML export has no expression; import via the Notion API to keep it live).`;
      } else if (type === "select" || type === "multiSelect" || type === "status") {
        const opts: NonNullable<PropertySchema["options"]> = [];
        for (const c of cells) {
          for (const [label, col] of optionValues(c)) {
            if (!opts.some((o) => o.name === label)) opts.push({ id: derivedID(dbID, name, label), name: label, color: col as never });
          }
        }
        p.options = opts;
        if (type === "status") p.statusGroups = statusGroups(opts, dbID + name);
      } else if (type === "number") {
        const f = numberFormat(cells.map((c) => c.textContent));
        if (f !== undefined) p.numberFormat = f as never;
      } else if (type === "uniqueID") {
        const withDash = cells.map((c) => c.textContent).find((t) => t.includes("-"));
        if (withDash !== undefined) p.idPrefix = withDash.slice(0, withDash.lastIndexOf("-"));
      } else if (type === "button" || type === "verification") {
        continue;
      }
      if (type === "relation") {
        const set = this.relations.get(dbID) ?? new Set();
        this.relations.set(dbID, set.add(p.id));
      }
      schema.push(p);
      visible.push(isVisible ? p.id : "-" + p.id);
    }

    const now = this.builder.now();
    const db: Database = { id: dbID, blockID, title: toRichText(title), properties: schema, createdAt: now, updatedAt: now, stamp: { ...ZERO_STAMP } };
    if (summary !== undefined && !isEmptyRuns(summary)) db.summary = toRichText(summary);
    const viewID = derivedID(blockID, "view");
    const view: DatabaseView = {
      id: viewID, databaseID: dbID, blockID, name: "Table", type: "table", sortKey: FIRST_KEY,
      properties: visible.map((v) => (v.startsWith("-") ? { id: v.slice(1), visible: false } : { id: v, visible: true })),
      createdAt: now, updatedAt: now, stamp: { ...ZERO_STAMP },
    };
    const bp: BlockProps = { ...extra, databaseID: dbID, viewIDs: [viewID] };
    const container = makeBlock({ id: blockID, type: inline ? "databaseInline" : "databasePage", parent: parent ?? "w", sk: "", props: bp,
      text: inline ? undefined : toRichText(title), createdBy: this.builder.createdBy }, now);
    this.builder.add(container, parent === undefined);
    this.builder.addView(view);

    // Zeilen-Blöcke
    let maxUnique = 0;
    for (const row of rows) {
      const values: Record<string, PropertyValue> = {};
      let created: number | undefined, edited: number | undefined, createdBy: string | undefined, editedBy: string | undefined;
      const rdir = row.file !== undefined ? dirname(row.file) : ctx.dir;
      const rctx = newCtx(rdir, row.file ?? ctx.file, row.id);
      // Tabellenzellen sind relativ zur Datei der Tabelle, Zeilen-Properties zur Zeilendatei.
      for (const p of schema) {
        if (p.type === "title") continue;
        const node = row.cells.get(p.name);
        if (!node) continue;
        const vctx = newCtx(row.cellDirs.get(p.name) ?? ctx.dir, row.file ?? ctx.file, row.id);
        switch (p.type) {
          case "createdTime": created = parseDate(stripAt(node.textContent))?.start; break;
          case "lastEditedTime": edited = parseDate(stripAt(node.textContent))?.start; break;
          case "createdBy": createdBy = people(node)[0]; break;
          case "lastEditedBy": editedBy = people(node)[0]; break;
          case "uniqueID": {
            const t = node.textContent;
            const parts = t.split("-").filter((x) => x.length > 0);
            const raw = parts.length > 0 ? parts[parts.length - 1]! : t;
            const n = /^[+-]?\d+$/.test(raw) ? Number(raw) : undefined;
            if (n !== undefined) { values[p.id] = enumValue("uniqueID", n); maxUnique = Math.max(maxUnique, n); }
            break;
          }
          default: {
            const v = this.value(node, p, row.id, vctx);
            if (v !== undefined) values[p.id] = v;
          }
        }
      }
      const open = schema.filter((p) => p.type !== "title" && !row.cells.has(p.name)).map((p) => p.id);
      if (open.length > 0) this.builder.unnamed.set(row.id, new Set(open));
      const b = makeBlock({ id: row.id, type: "page", parent: "d:" + dbID, sk: "", text: toRichText(row.title), values,
        createdAt: created ?? now, createdBy: createdBy ?? this.builder.createdBy }, now);
      b.updatedAt = edited ?? created ?? b.createdAt;
      const ub = editedBy ?? b.createdBy;
      if (ub !== undefined) b.updatedBy = ub; else delete b.updatedBy;
      const props: BlockProps = { ...(b.props ?? {}) };
      if (row.icon !== undefined) props.icon = row.icon;
      const rheader = row.doc?.first((n) => n.tag === "header");
      if (row.doc && rheader) this.applyHeader(rheader, props, row.doc.first((n) => n.tag === "article") ?? row.doc, rctx);
      b.props = props;
      this.builder.add(b);
      const body = row.doc?.first((n) => n.has("page-body"));
      if (body) { rctx.body = body; this.convert(body.children, "b:" + row.id, rctx); }
      if (row.file !== undefined) this.importRemainingChildren(row.file, row.id);
      // Ohne ihre Datei ist über den Inhalt der Zeile nichts bekannt: ein erneuter Import räumt ihn nicht weg.
      if (row.doc) this.builder.markComplete("b:" + row.id);
    }
    if (maxUnique > 0) db.nextUniqueID = maxUnique + 1;
    this.builder.addDatabase(db);
    this.builder.markComplete("d:" + dbID);
    return blockID;
  }

  private value(node: HTMLNode, p: PropertySchema, row: string, ctx: Ctx): PropertyValue | undefined {
    const text = node.textContent;
    switch (p.type) {
      case "text": case "formula": case "rollup": {
        const rt = trimRuns(this.richText(node.children, ctx));
        return isEmptyRuns(rt) ? undefined : enumValue("text", toRichText(rt));
      }
      case "number": { const n = parseNotionNumber(text); return n === undefined ? undefined : enumValue("number", n); }
      case "select": case "status": {
        const first = optionValues(node)[0];
        const o = first ? optionNamed(p, first[0]) : undefined;
        return o ? enumValue(p.type, o.id) : undefined;
      }
      case "multiSelect": {
        const ids = optionValues(node).map(([l]) => optionNamed(p, l)?.id).filter((x): x is string => x !== undefined);
        return ids.length === 0 ? undefined : enumValue("multiSelect", ids);
      }
      case "date": { const d = parseDate(stripAt(text)); return d ? enumValue("date", d) : undefined; }
      case "person": { const ps = people(node); return ps.length === 0 ? undefined : enumValue("person", ps); }
      case "files": {
        const files: { name: string; asset?: AssetRef; url?: string }[] = [];
        const file = (href: string, label: string) => {
          const m = this.media(href, ctx);
          if (!m) return;
          const f: { name: string; asset?: AssetRef; url?: string } = { name: label !== "" ? label : href.startsWith("data:") ? "image" : basename(removingPercentEncoding(href) ?? href) };
          if (m.asset) f.asset = m.asset;
          if (m.url !== undefined) f.url = m.url;
          files.push(f);
        };
        // Links, Bilder ohne Link und bloße Namen, in ihrer Reihenfolge.
        const walk = (n: HTMLNode) => {
          const href = n.tag === "a" ? n.attr("href") : n.tag === "img" ? n.attr("src") : undefined;
          if (href !== undefined) file(href, n.tag === "img" ? n.attr("alt") ?? "" : n.textContent);
          else if (n.isText) files.push(...n.text.split(",").map(trimWS).filter((s) => s !== "").map((name) => ({ name })));
          else n.children.forEach(walk);
        };
        if (node.first((n) => (n.tag === "a" && n.attr("href") !== undefined) || (n.tag === "img" && n.attr("src") !== undefined))) node.children.forEach(walk);
        else files.push(...text.split(",").filter((s) => s.length > 0).map((s) => ({ name: trimSpaces(s) })));
        return files.length === 0 ? undefined : enumValue("files", files);
      }
      case "checkbox": {
        const cb = node.first((n) => n.has("checkbox"));
        if (cb) return enumValue("checkbox", cb.has("checkbox-on"));
        return enumValue("checkbox", ["yes", "true", "✓", "☑"].includes(text.toLowerCase()));
      }
      case "url": { const v = node.first((n) => n.tag === "a")?.attr("href") ?? text; return v === "" ? undefined : enumValue("url", v); }
      case "email": {
        const href = node.first((n) => n.tag === "a")?.attr("href");
        const v = href !== undefined ? href.replaceAll("mailto:", "") : text;
        return v === "" ? undefined : enumValue("email", v);
      }
      case "phone": {
        const href = node.first((n) => n.tag === "a")?.attr("href");
        const v = href !== undefined ? href.replaceAll("tel:", "") : text;
        return v === "" ? undefined : enumValue("phone", v);
      }
      case "relation": {
        const ids: string[] = [], names: string[] = [];
        for (const a of node.all((n) => n.tag === "a")) {
          const href = a.attr("href");
          if (href === undefined) continue;
          names.push(a.textContent);
          const t = this.resolve(href, ctx);
          if (t) ids.push(t.id);
        }
        // Zeilen, die nicht mit exportiert wurden, nennt Notion nur beim Namen.
        if (names.length === 0 && text !== "") names.push(text);
        if (names.length > 0) {
          let m = this.relationCells.get(row);
          if (!m) this.relationCells.set(row, (m = new Map()));
          m.set(p.id, { ids, names });
        }
        return ids.length === 0 ? undefined : enumValue("relation", ids);
      }
      case "place": return text === "" ? undefined : enumValue("place", text);
      default: return undefined;
    }
  }

  // MARK: Abschluss

  /** BSD-377: Erwähnungen, Seitenlinks und Link-Blöcke, die auf die Notion-ID einer Datenbank zeigen, auf ihren Block umbiegen. */
  private resolveDatabaseAliases() {
    const aliases = this.dbAliases;
    for (const [k, v] of [...aliases]) if (this.builder.contains(k) || !this.builder.contains(v)) aliases.delete(k);
    if (aliases.size === 0) return;
    const fixRuns = (t: RichText | undefined): RichText | undefined => {
      if (!Array.isArray(t)) return undefined;
      let changed = false;
      const out = t.map((r) => {
        let x = r;
        const target = (r.mention as { page?: { _0?: string } } | undefined)?.page?._0;
        if (target !== undefined && aliases.has(target)) { x = { ...x, mention: { page: { _0: aliases.get(target)! } } }; changed = true; }
        const link = r.m?.link;
        const linked = link?.startsWith("based://page/") ? link.slice("based://page/".length) : undefined;
        if (linked !== undefined && aliases.has(linked)) { x = { ...x, m: { ...x.m, link: "based://page/" + aliases.get(linked)! } }; changed = true; }
        return x;
      });
      return changed ? out : undefined;
    };
    for (const b of [...this.builder.blocks]) {
      const text = fixRuns(b.text);
      const caption = fixRuns(b.props?.caption);
      const link = b.props?.linkTarget !== undefined ? aliases.get(b.props.linkTarget) : undefined;
      if (text === undefined && caption === undefined && link === undefined) continue;
      this.builder.update(b.id, (x) => {
        if (text !== undefined) x.text = text;
        if (caption !== undefined) x.props = { ...(x.props ?? {}), caption };
        if (link !== undefined) x.props = { ...(x.props ?? {}), linkTarget: link };
      });
    }
  }

  /**
   * Verknüpfte Ansichten, deren Quelle später kam. Gibt es sie nicht, entsteht die Datenbank aus der Ansicht. Ansichten,
   * deren Quelle nur die CSV nennt (`byCSV`), erst wenn alles gelesen ist.
   */
  private resolveLinked(byCSV = false) {
    const list = this.linkedCandidates;
    const source = (c: LinkedCandidate) => (c.folder !== undefined ? this.dbBlockByFolder.get(c.folder) : undefined);
    // Die Quelle kann auf einer Seite stehen, die selbst noch Zeile einer solchen Datenbank wird: die zuerst.
    const waits = (c: LinkedCandidate) => { const page = this.folderOwner.get(dirname(c.folder!)); return page !== undefined && !this.consumed.has(page); };
    for (;;) {
      const open = list.filter((c) => c.folder !== undefined);
      const c = open.find((x) => source(x) !== undefined) ?? open.find((x) => !waits(x)) ?? open[0] ?? (byCSV ? list[0] : undefined);
      if (!c) return;
      list.splice(list.indexOf(c), 1);
      const src = c.csv ? this.sourceByCSV(c.csv) : source(c);
      if (this.linkedView(c.blockID, src, c.table, c.parent, true) !== undefined) { if (c.csv) this.builder.guessedViews.add(c.blockID); continue; }
      if (c.csv) this.builder.warnings.push(`“${plain(c.title) || c.csv.view || "Untitled"}” shows no rows in the export, and no database there has exactly the rows of its CSV file: it was added as its own database with ${c.csv.titles.length} row${c.csv.titles.length === 1 ? "" : "s"} from that file`);
      const ctx = newCtx(c.dir, joinPath(c.dir, "linked.html"), c.blockID);
      this.importDatabase(c.table, c.title, undefined, c.blockID, c.parent, c.inline, ctx, {}, undefined, c.csv);
    }
  }

  /**
   * Relationsziel: die Datenbank, in der die meisten verknüpften Zeilen liegen; sonst wird die Relation zu Text. Nur
   * Spalten dieses Imports: von Datenbanken einer anderen Quelle im selben Builder ist hier nicht bekannt, wohin sie zeigen.
   */
  private resolveRelations() {
    if (this.relations.size === 0) return;
    const rows = new Map<string, Block[]>();
    for (const b of this.builder.blocks) {
      const dbID = b.parent.startsWith("d:") ? b.parent.slice(2) : undefined;
      if (dbID === undefined || !this.relations.has(dbID)) continue;
      const list = rows.get(dbID);
      if (list) list.push(b); else rows.set(dbID, [b]);
    }
    const databaseOf = (id: string) => {
      const parent = this.builder.block(id)?.parent;
      return this.rowDatabase.get(id) ?? (parent?.startsWith("d:") ? parent.slice(2) : undefined);
    };
    for (const [dbID, props] of this.relations) {
      for (const pid of props) {
        const cells = (rows.get(dbID) ?? []).map((b) => ({ id: b.id, cell: this.relationCells.get(b.id)?.get(pid) }));
        const votes = new Map<string, number>();
        for (const { cell } of cells) for (const id of cell?.ids ?? []) { const t = databaseOf(id); if (t !== undefined) votes.set(t, (votes.get(t) ?? 0) + 1); }
        let target: [string, number] | undefined;
        for (const [k, v] of votes) if (!target || v > target[1]) target = [k, v];
        this.builder.updateDatabase(dbID, (d) => {
          const x = d.properties.find((q) => q.id === pid);
          if (!x) return;
          if (target) { x.type = "relation"; x.relation = { databaseID: target[0] }; delete x.description; }
          else { x.type = "text"; x.description = "Relation in Notion (related pages weren't part of this export)."; }
        });
        // Ein Teilbaum kann die Zielzeilen erst später bringen: Werte jedes Mal neu setzen.
        for (const { id, cell } of cells) {
          this.builder.update(id, (x) => {
            x.values = { ...(x.values ?? {}) };
            if (target ? !cell?.ids.length : !cell) delete x.values[pid];
            else x.values[pid] = target ? enumValue("relation", cell!.ids) : enumValue("text", cell!.names.join(", "));
          });
        }
        const left = target ? cells.filter(({ cell }) => cell && cell.ids.length === 0).length : 0;
        if (left > 0) this.builder.warnings.push(`Relation “${this.builder.database(dbID)?.properties.find((q) => q.id === pid)?.name ?? ""}”: ${left} entr${left === 1 ? "y names a page" : "ies name pages"} without a link (left out)`);
      }
    }
  }

  private finish() {
    this.resolveLinked(true);
    this.resolveRelations();
    this.resolveDatabaseAliases();
    if (this.linkedViews > 0) this.builder.notes.push(`${this.linkedViews} linked database view${this.linkedViews === 1 ? " shows" : "s show"} all rows of the source database — filters and sorting of a view aren't part of the export`);
    if (this.fallbackCount > 0) this.builder.notes.push(`${this.fallbackCount} block(s) without a native equivalent were kept as HTML blocks.`);
  }
}

// MARK: Statische Hilfen (Swift `NotionHTMLImporter.…`)

/**
 * Die Tabelle einer ganzseitigen Datenbank. `page`: die Datei ist (nach ihrem Aufbau) eine Datenbank. `embedded`
 * (BSD-317): die Tabelle trägt eine andere ID als die Seite – sie ist deren einziger Block (eine eingebettete oder
 * verknüpfte Datenbank), nicht die Seite selbst.
 */
export function databasePageTable(article: HTMLNode, id: string): { table: HTMLNode | undefined; page: boolean; embedded: boolean; tableID: string | undefined } {
  const bodyNode = article.first((n) => n.has("page-body"));
  // Neuere Exporte stellen die Tabelle in „<div class="collection-content-wrapper">“ (ohne ID).
  const unwrap = (n: HTMLNode) => (n.has("collection-content-wrapper") ? n.elements.find((e) => e.tag === "table" && e.has("collection-content")) ?? n : n);
  const looseTable = article.elements.map(unwrap).find((e) => e.tag === "table" && e.has("collection-content"))
    ?? article.elements.find((e) => e.tag === "div" && e.has("collection-content"))?.first((n) => n.tag === "table" && n.has("collection-content"));
  let bodyOnly: HTMLNode | undefined;
  let bodyID: string | undefined;
  if (bodyNode) {
    const els = bodyNode.elements.filter((e) => e.tag !== "br" && !SKIP_TAGS.has(e.tag)).map(unwrap); // dahinter stehen leere Zeilen
    const only = els[0];
    if (els.length === 1 && only && only.has("collection-content")) {
      bodyOnly = only.tag === "table" ? only : only.first((n) => n.tag === "table" && n.has("collection-content"));
      bodyID = notionUUID(only.attr("id") ?? "");
    }
  }
  const table = looseTable ?? bodyOnly;
  return { table, page: table !== undefined && (looseTable === undefined || (bodyNode?.elements.length ?? 0) === 0), embedded: looseTable === undefined && bodyID !== undefined && bodyID !== id, tableID: bodyID };
}

/** Swift `BlockType.supportsChildren`. */
export function supportsChildren(type: string): boolean {
  return ["text", "bulletedList", "numberedList", "todo", "toggle", "quote", "callout", "page", "column", "columnList", "table",
    "syncedBlock", "meeting", "meetingSection", "heading1", "heading2", "heading3", "heading4"].includes(type);
}

/** Kästchen des Listenpunkts selbst, nicht das einer Aufgabe oder Datenbank darunter. */
function ownCheckbox(li: HTMLNode): HTMLNode | undefined {
  for (const c of li.children) {
    if (c.has("checkbox")) return c;
    const f = c.tag === "p" || INLINE_TAGS.has(c.tag) ? ownCheckbox(c) : undefined;
    if (f) return f;
  }
  return undefined;
}

function split(nodes: HTMLNode[]): { inline: HTMLNode[]; blocks: HTMLNode[] } {
  const inline: HTMLNode[] = [], blocks: HTMLNode[] = [];
  for (const c of nodes) {
    if (blocks.length === 0 && INLINE_TAGS.has(c.tag)) inline.push(c);
    else if (!SKIP_TAGS.has(c.tag)) blocks.push(c);
  }
  return { inline, blocks };
}

/** Eine von mehreren Datenbanken oder Quellen mit gemeinsamem Ordner. `list`: ihre vollständigste CSV, samt leeren Zeilen. */
interface NotionSource { id: string; name: string; header: string[]; list: { header: string[]; rows: string[][] }; dir: string; files: string[]; /** Fehlt der Liste keine Spalte? */ everyColumn: boolean }

/** Was die CSV neben einer Datenbank im HTML-Export über sie sagt. */
interface CSVTwin { /** Notion-ID im Dateinamen */ id: string; header: string[]; /** ohne ganz leere Zeilen */ titles: string[]; /** jede Zeile, auch ganz leere */ rows: string[][]; dir: string; view: string | undefined; /** aus „X_all.csv“: jede Zeile, jede Spalte */ complete: boolean; /** trägt nicht die ID, aus der die Kennung der Datenbank abgeleitet ist */ otherID?: true }

const headerNames = (table: HTMLNode) => (table.first((n) => n.tag === "thead")?.all((n) => n.tag === "th") ?? []).map((th) => th.textContent);

/** „50%“ → 0.5, „calc((100% - 92px) * 0.3333)“ → 0.3333. */
export function columnRatio(w: string): number | undefined {
  const s = trimSpaces(w);
  if (s.endsWith("%")) { const v = parseSwiftDouble(s.slice(0, -1)); return v === undefined ? undefined : v / 100; }
  const star = s.lastIndexOf("*");
  if (star >= 0) return parseSwiftDouble([...s.slice(star + 1)].filter((c) => /\p{N}/u.test(c) || c === ".").join(""));
  return undefined;
}

const SVG_TYPES: [string, string][] = [
  ["typestitle", "title"], ["multipleselect", "multiSelect"], ["multiselect", "multiSelect"], ["status", "status"],
  ["createdby", "createdBy"], ["lasteditedby", "lastEditedBy"], ["updatedby", "lastEditedBy"], ["editedby", "lastEditedBy"],
  ["createdat", "createdTime"], ["createdtime", "createdTime"], ["updatedat", "lastEditedTime"], ["lasteditedtime", "lastEditedTime"], ["editedtime", "lastEditedTime"],
  ["select", "select"], ["date", "date"], ["person", "person"], ["people", "person"], ["file", "files"],
  ["checkbox", "checkbox"], ["url", "url"], ["email", "email"], ["phone", "phone"], ["number", "number"],
  ["formula", "formula"], ["relation", "relation"], ["rollup", "rollup"], ["autoincrement", "uniqueID"], ["uniqueid", "uniqueID"],
  ["location", "place"], ["place", "place"], ["button", "button"], ["verification", "verification"], ["text", "text"],
];

/** Property-Typ aus dem Symbol im Tabellenkopf. */
export function svgType(th: HTMLNode): string | undefined {
  const svg = th.first((n) => n.tag === "svg");
  if (!svg) return undefined;
  const c = (svg.attrs.get("class") ?? "").toLowerCase();
  for (const [k, t] of SVG_TYPES) if (c.includes(k)) return t;
  return undefined;
}

/** Property-Typ aus `property-row-<typ>` einer Zeilenseite. */
export function rowType(notion: string): string | undefined {
  const map: Record<string, string> = {
    title: "title", text: "text", rich_text: "text", number: "number", select: "select", multi_select: "multiSelect", status: "status",
    date: "date", person: "person", people: "person", file: "files", files: "files", checkbox: "checkbox", url: "url", email: "email",
    phone_number: "phone", formula: "formula", relation: "relation", rollup: "rollup", created_time: "createdTime", created_by: "createdBy",
    last_edited_time: "lastEditedTime", last_edited_by: "lastEditedBy", auto_increment_id: "uniqueID", unique_id: "uniqueID",
    place: "place", location: "place", button: "button", verification: "verification",
  };
  return Object.prototype.hasOwnProperty.call(map, notion) ? map[notion] : undefined;
}

const stripAt = (s: string) => (s.startsWith("@") ? s.slice(1) : s);

/** Name einer Person ohne das Bildchen davor: ohne Profilbild steht dort der Anfangsbuchstabe als Text („E“ + „Elija“). */
function userName(node: HTMLNode): string {
  let s = "";
  const walk = (n: HTMLNode) => {
    if (n.tag === "") s += n.text; else if (n.tag === "br") s += " "; else if (!n.has("icon") && !n.has("user-icon")) n.children.forEach(walk);
  };
  node.children.forEach(walk);
  return trimWS(collapse(s));
}

export function people(node: HTMLNode): string[] {
  const users = node.all((n) => n.has("user")).map((n) => stripAt(userName(n))).filter((s) => s !== "");
  if (users.length > 0) return users;
  const t = node.textContent;
  return t === "" ? [] : t.split(",").filter((s) => s.length > 0).map((s) => stripAt(trimSpaces(s)));
}

/**
 * Eine Zelle so, wie die CSV-Datei denselben Wert nennt: Personen ohne Bildchen, mehrere Werte mit Komma, Kästchen als Yes/No,
 * ein Link auf eine Seite mit Titel und Pfad, einer ins Netz mit seiner Adresse, ein Umbruch als Umbruch.
 */
export function csvText(cell: HTMLNode | undefined): string {
  if (!cell) return "";
  const box = cell.first((n) => n.has("checkbox"));
  if (box) return box.has("checkbox-on") ? "Yes" : "No";
  if (cell.first((n) => n.has("user"))) return people(cell).join(", ");
  const chips = cell.all((n) => n.has("selected-value"));
  if (chips.length > 0) return chips.map((n) => n.textContent).join(", ");
  const shown = (n: HTMLNode): string => {
    if (n.tag === "") return n.text;
    if (n.tag === "br") return "\n";
    if (n.has("icon")) return "";
    const href = n.tag === "a" ? n.attr("href") : undefined, name = n.children.map(shown).join("");
    if (href === undefined) return name;
    if (!/^(?:[a-z][a-z0-9+.-]*:\/\/|mailto:|tel:)/i.test(href)) return /\.html$/i.test(href) ? `${name} (${href})` : removingPercentEncoding(href) ?? href;
    return alone ? href.replace(/^(?:mailto|tel):/i, "") : href;
  };
  /** Nur ein Link, auch in einer Hülle. */
  const isLink = (n: HTMLNode): boolean => n.tag === "a" || ((n.tag === "span" || n.tag === "div") && n.children.length === 1 && isLink(n.children[0]!));
  const links = cell.children.every(isLink);
  // Eine Spalte für Adressen nennt „ada@…“, ein Link mitten im Text „mailto:ada@…“.
  const alone = links && cell.children.length === 1;
  return links && cell.children.length > 1 ? cell.children.map(shown).join(", ") : cell.children.map(shown).join("");
}

/** (Name, Farbe) der Auswahl-Chips einer Zelle. */
export function optionValues(node: HTMLNode): [string, string][] {
  const chips = node.all((n) => n.has("selected-value") || n.has("status-value"));
  if (chips.length === 0) {
    const t = node.textContent;
    return t === "" ? [] : t.split(",").filter((s) => s.length > 0).map((s) => [trimSpaces(s), "default"]);
  }
  return chips.map((chip): [string, string] => {
    const colorClass = chip.classList.find((c) => c.startsWith("select-value-color-"))?.slice(19);
    return [chip.textContent, (colorClass !== undefined ? notionColor(colorClass) : undefined) ?? "default"];
  }).filter(([l]) => l !== "");
}

/** „Not done“, „Incomplete“, „Nicht erledigt“: enthalten ein Wort für erledigt und meinen das Gegenteil. */
export const STATUS_NEGATED = /(^|[^\p{L}])(not|never|nicht)([^\p{L}]|$)|incomplete|unvollst|unerledigt|unfertig/u;
export function statusGroups(opts: NonNullable<PropertySchema["options"]>, salt: string): NonNullable<PropertySchema["statusGroups"]> {
  const todo: string[] = [], doing: string[] = [], done: string[] = [];
  for (const o of opts) {
    const n = o.name.toLowerCase();
    const negated = STATUS_NEGATED.test(n);
    if (o.color === "green" || (!negated && ["done", "complete", "completed", "erledigt", "fertig", "closed", "shipped", "abgeschlossen"].some((k) => n.includes(k)))) done.push(o.id);
    else if (o.color === "blue" || (!negated && ["progress", "doing", "arbeit", "review", "active", "started"].some((k) => n.includes(k)))) doing.push(o.id);
    else todo.push(o.id);
  }
  return [
    { id: derivedID(salt, "todo"), name: "To-do", color: "gray", optionIDs: todo },
    { id: derivedID(salt, "doing"), name: "In progress", color: "blue", optionIDs: doing },
    { id: derivedID(salt, "done"), name: "Complete", color: "green", optionIDs: done },
  ];
}

export function numberFormat(values: string[]): string | undefined {
  const v = values.map(trimSpaces).filter((s) => s !== "");
  if (v.length === 0) return undefined;
  const pairs: [string, string][] = [["$", "dollar"], ["€", "euro"], ["£", "pound"], ["¥", "yen"], ["₹", "rupee"], ["₩", "won"], ["R$", "real"], ["₽", "ruble"], ["₺", "lira"], ["CHF", "franc"]];
  for (const [sym, f] of pairs) if (v.every((s) => s.includes(sym))) return f;
  if (v.every((s) => s.endsWith("%"))) return "percent";
  if (v.some((s) => s.includes(","))) return "numberWithCommas";
  return undefined;
}

/** Zahl aus einer Zelle („$1,200.50“, „25%“ → 0.25). */
export function parseNotionNumber(raw: string): number | undefined {
  const t = trimSpaces(raw);
  if (t === "") return undefined;
  const pct = t.endsWith("%");
  const digits = [...t].filter((c) => /\p{N}/u.test(c) || ".,-eE".includes(c)).join("");
  // „1,500“ ist tausendfünfhundert, „1,5“ aber nicht fünfzehn.
  const d = parseSwiftDouble(plainCommas(digits));
  if (d === undefined) return undefined;
  return pct ? d / 100 : d;
}

/** Eine Zahl, wie Notion sie zeigt – strenger als `parseNotionNumber`, das aus jedem Text Ziffern sammelt: „Room 3“ ist keine. */
export const SHOWN_NUMBER = /^[-+]?(?:R\$|CHF|[$€£¥₹₩₽₺])?\s?[-+]?(?:0|[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d*)(?:\.\d+)?(?:e[-+]?\d+)?\s?[%€]?$/i;

export function guessType(cells: HTMLNode[]): string {
  const hasCheckbox = (c: HTMLNode) => c.first((n) => n.has("checkbox")) !== undefined;
  const nonEmpty = cells.filter((c) => c.textContent !== "" || hasCheckbox(c));
  if (nonEmpty.length === 0) return "text";
  if (nonEmpty.every(hasCheckbox)) return "checkbox";
  if (nonEmpty.some((c) => c.first((n) => n.has("status-value")) !== undefined)) return "status";
  if (nonEmpty.some((c) => c.all((n) => n.has("selected-value")).length > 1)) return "multiSelect";
  if (nonEmpty.every((c) => c.first((n) => n.has("selected-value")) !== undefined)) return "select";
  if (nonEmpty.every((c) => c.first((n) => n.has("user")) !== undefined)) return "person";
  if (nonEmpty.every((c) => c.first((n) => n.tag === "time") !== undefined)) return "date";
  if (nonEmpty.every((c) => c.first((n) => n.has("url-value")) !== undefined)) return "url";
  if (nonEmpty.every((c) => c.first((n) => n.has("email-value")) !== undefined)) return "email";
  if (nonEmpty.every((c) => c.first((n) => n.has("phone-value")) !== undefined)) return "phone";
  if (nonEmpty.every((c) => c.first((n) => n.tag === "a" && !(n.attr("href") ?? "").includes("://") && (n.attr("href") ?? "").toLowerCase().includes(".html")) !== undefined)) return "relation";
  if (nonEmpty.every((c) => SHOWN_NUMBER.test(trimSpaces(c.textContent)) && c.elements.every((e) => e.tag === "span" || e.tag === "br"))) return "number";
  return "text";
}

export type { Block };
