// Notion-Export importieren – das heruntergeladene .zip (auch verschachtelte „Part-1.zip“), ein entpackter Ordner,
// „Markdown & CSV“ oder „HTML“ – oder einzelne .md/.csv/.html-Dateien. Port von Swift Interop/NotionImport.swift.
//
// Zwei Schritte, damit die schwere Arbeit in einem Worker laufen kann:
//   1. `prepareImport(files, items, opts)` – rein: entpackt ZIPs (mit Grenzen), liest HTML-Exporte in einen
//      `ImportBuilder` und Markdown/CSV in fertige Records; Fortschritt und Abbruch (`ImportCancelled`).
//   2. `commitPreparedImport(store, prepared)` – im Hauptthread: eine Transaktion je Teil, Reimport-Schutz.
// `importNotionItems(store, …)` macht beides nacheinander.
import type { Block, BlockProps, Database, DatabaseView, PropertySchema, PropertyValue, WireRecord } from "../model/records.js";
import { parseDate, parseSwiftDouble } from "../query/value.js";
import { keyBetween, keysBetween } from "../sortkeys.js";
import { ZERO_STAMP } from "../hlc.js";
import { recordKey, type WorkspaceStore } from "../store/store.js";
import { adoptExisting } from "./reimport-adopt.js";
import { AssetRejected, commitImport, importAssetFrom, emptyReport, ImportBuilder, looksLikeLocalFile, makeBlock, makeRecordID, mimeFor, type AssetRef, type AssetSink, type ImportBuilderWire, type ImportReport, type ProvenList, type RowHead } from "./builder.js";
import { basename, comparePaths, dirname, extname, ImportFiles, joinPath, normalizePath, stripExtension } from "./files.js";
import { graphemes, trimSpaces } from "./html.js";
import { derivedID, notionIDInName, notionUUID, removingPercentEncoding } from "./importids.js";
import { decodeCSV, MarkdownImporter, unguardCSVFormula, type MarkdownBlock } from "./markdown.js";
import { decodeTextBytes, parseDelimited, sniffDelimiter } from "./file-preview.js";
import { STATUS_NEGATED, cleanTitle, NotionHTMLImporter, parseNotionNumber } from "./notion-html.js";
import { toRichText } from "./runs.js";
import { extractZip, ImportCancelled, isExportPart, isZip, type ZipLimits } from "./zip.js";
import { isBoardFileName, isExcalidrawMarkdown } from "./board-import.js";
import { findObsidianVault, ObsidianImporter, splitFrontmatter } from "./obsidian-import.js";
import { EnexImporter } from "./enex-import.js";
import { importOPML } from "./opml.js";
import { planJSONImport, type JSONImportPlan } from "./json-import.js";
import { DocxImporter } from "./docx-import.js";
import { convertForeignExport } from "./foreign/index.js";
import { FILE_COLUMN, HINT } from "./foreign/table.js";
import { extractTar } from "./tar.js";
import { listsEveryRow, matchRowFiles } from "./row-files.js";
import { exactTitle, groupBy, MAX_NAMESAKES, plainTitle } from "./row-titles.js";
import { ownerOf } from "./row-owner.js";
import { comparedKind, differs, written, type Place } from "./same-value.js";
import { databaseDescription, fileTokens, isAttachmentPath, isNotionMarkdownExport, isNotionName, linkPropertyFiles, plainMentions, sourceCSV, teamspaceID, type SortLine } from "./notion-markdown-layout.js";

/** Prüfung Pass 37: Dateiendung → Blockart für alleinstehende Datei-Links im Markdown. */
const FILE_BLOCK_BY_EXT: Record<string, string> = {
  pdf: "pdf", mp4: "video", m4v: "video", mov: "video", webm: "video", mp3: "audio", m4a: "audio", wav: "audio", ogg: "audio", aac: "audio", flac: "audio",
};

export interface NotionImportOptions {
  /** Wohin Bilder und Dateien kommen; ohne Speicher bleiben nur externe URLs. */
  assets?: AssetSink | undefined;
  /** Elternteil der neuen Seiten (`w`, `b:<id>`). */
  parent?: string | undefined;
  progress?: ((fraction: number) => void) | undefined;
  isCancelled?: (() => boolean) | undefined;
  zipLimits?: Partial<ZipLimits> | undefined;
  /** Zeit für neue Records (Swift-Datum). */
  now?: (() => number) | undefined;
  /** Autor neuer Markdown-Seiten (Swift `store.userID`). */
  userID?: string | null | undefined;
  /** Verweise auf Dateien, die im Import fehlen, als Warnung in den Bericht (die Swift-App meldet sie nicht). */
  warnMissingFiles?: boolean | undefined;
}

/** Ein Teil des Imports: ein Dateibaum und ein Pfad darin (Ordner oder Datei). */
export interface ImportSource { files: ImportFiles; path: string }

export interface PreparedImport {
  /** Notion-HTML-Exporte, mit voller Treue gelesen (`commitImport`). */
  builder: ImportBuilder | undefined;
  /** Markdown/CSV: Records in Schreibreihenfolge; Wurzeln mit vorläufigen Sortierschlüsseln (`rootKeys`). */
  markdown: { records: WireRecord[]; rootKeys: string[]; report: ImportReport; reimport?: MarkdownReimport | undefined } | undefined;
  notes: string[];
}

/**
 * BSD-611: der Teil eines „Markdown & CSV“-Exports aus Notion, dessen Records stabile IDs tragen (Dateien und
 * Datenbanken mit Notion-ID im Namen, IDs wie im HTML-Weg). Er wird wie der HTML-Export über den Reimport-Schutz
 * (`commitImport`, BSD-32) geschrieben: ein zweiter Import aktualisiert, in Based Geändertes bleibt.
 */
export interface MarkdownReimport {
  /** Schlüssel (`kind:id`) der Records in `records`, die zu diesem Teil gehören. */
  keys: string[];
  /** Container, deren ganzer Inhalt aus diesem Import stammt (`b:<id>`, `d:<id>`). */
  complete: string[];
  /** Datenbanken, von denen der Export beweisbar jede Zeile und Spalte nennt (`ImportBuilder.provenLists`). */
  provenLists?: ProvenList[];
  /** Verknüpfte Ansichten, deren Quelle nur über gleiche Zeilen gefunden wurde. */
  guessedViews?: string[];
  /** Zeile → Spalten, zu denen der Export nichts sagt. */
  unnamed?: [string, string[]][];
  /** Zeilenseiten mit Eigenschaften, die der Export nur auf der Seite nennt. */
  rowHeads?: RowHead[];
  loosePages?: string[];
}

/** Archive: ZIP, Joplin (.jex/.tar), Bear-Sicherung (.bear2bk) und gepackte TextBundles (.textpack) – die letzten beiden sind ZIPs. */
const ARCHIVE_EXT = new Set(["zip", "jex", "tar", "bear2bk", "textpack"]);
/** Formate, die sich nicht lesen lassen – mit dem Weg, der stattdessen geht. */
const UNREADABLE: Record<string, string> = {
  one: "OneNote sections can't be read directly — in OneNote, export the notebook as Word (.docx) and import that",
  onepkg: "OneNote packages can't be read directly — in OneNote, export the notebook as Word (.docx) and import that",
  pages: "Pages documents can't be read directly — export as Word (.docx) from Pages and import that",
  pdf: "PDFs aren't imported as pages — drop a PDF into a page to attach it",
};
/** Dateiname ohne Endung und ohne „_all“ (für die Notion-ID im Namen einer CSV). */
const cleanTitleSource = (f: string) => basename(stripExtension(f)).replace(/_all$/i, "");
/**
 * Neuere Exporte hängen den Namen der Ansicht an: „Untitled <32 hex>_Lab Journal.csv“ enthält nur die Zeilen dieser
 * Ansicht (mit ihrem Filter), „Untitled <32 hex>_all.csv“ daneben alle. `stem` = der gemeinsame Teil davor.
 */
function viewCSV(f: string): { stem: string; view: string } | undefined {
  const m = extname(f).toLowerCase() === "csv" ? /^(.*\s[0-9a-f]{32})_(.+)$/i.exec(basename(stripExtension(f))) : null;
  return m && m[2]!.toLowerCase() !== "all" && sourceCSV(f) === undefined ? { stem: m[1]!, view: m[2]! } : undefined;
}
/** Dateiname einer Seite oder Tabelle ohne Endung, „_all“, Ansicht und Quelle: so heißt der Ordner mit ihrem Inhalt. */
const folderStem = (f: string) => sourceCSV(f)?.container ?? viewCSV(f)?.stem ?? cleanTitleSource(f);
/** BSD-269: was neben Zeichnungen einen eigenen Importer hat; ohne solche Dateien ist ein Ordner mit Zeichnungen wie ein Vault zu lesen. */
const OTHER_IMPORTS = new Set(["html", "htm", "csv", "txt", "markdown", "json", "jsonl", "enex", "opml", "docx"]);
const swiftNow = () => (Date.now() - 978_307_200_000) / 1000;
const isDir = (files: ImportFiles, p: string) => files.isDirectory(p) && !files.isFile(p);
const containsExt = (files: ImportFiles, dir: string, exts: string[]) => files.walk(dir).some((f) => exts.includes(extname(f).toLowerCase()));

/** Derselbe Dateibaum ohne einige Dateien; gelesen wird weiter erst bei Bedarf. */
function withoutFiles(files: ImportFiles, drop: ReadonlySet<string>): ImportFiles {
  const out = new ImportFiles();
  for (const f of files.walk("")) if (!drop.has(f)) out.addLazy(f, { size: files.size(f) ?? 0, load: () => files.read(f) });
  return out;
}

/** Zerlegt Quellen: ZIPs auspacken, HTML-Exporte lesen, Markdown/CSV vormerken (Swift `NotionImporter.prepare`). */
export function prepareImport(sources: ImportSource[], opts: NotionImportOptions = {}): PreparedImport {
  const progress = opts.progress ?? (() => {});
  const out: PreparedImport = { builder: undefined, markdown: undefined, notes: [] };
  const html: ImportSource[] = [];
  const md: ImportSource[] = [];
  // BSD-260: Obsidian-Vaults (Ordner mit `.obsidian/`) liest ein eigener Importer (Wikilinks, Einbettungen, Frontmatter).
  const vaults: { files: ImportFiles; vault: string; title: string | undefined; label?: string | undefined; titles?: Map<string, string> | undefined }[] = [];
  /** Export einer anderen App (Joplin, Roam, Keep, ChatGPT …): übersetzter Baum → Vault- bzw. Markdown-Import. */
  const takeForeign = (files: ImportFiles, root: string, name: string): boolean => {
    const converted = convertForeignExport(files, root, name);
    if (!converted) return false;
    out.notes.push(converted.note);
    if (converted.vault) vaults.push({ files: converted.files, vault: "", title: converted.title, label: converted.label, titles: converted.titles });
    else md.push({ files: converted.files, path: "" });
    return true;
  };
  // BSD-269: Zeichnungen (.excalidraw, .canvas) ohne Vault – einzeln gewählt oder neben Dateien, die ein anderer Importer liest.
  const boards: { files: ImportFiles; vault: string; paths: string[] }[] = [];
  const takeBoards = (files: ImportFiles, vault: string, paths: string[]) => {
    if (paths.length === 0) return;
    const last = boards.at(-1);
    if (last && last.files === files && last.vault === vault) last.paths.push(...paths);
    else boards.push({ files, vault, paths });
  };
  /** Ein Ordner oder ZIP ohne Vault: nur Notizen und Zeichnungen → wie ein Vault lesen (`true`), sonst die Zeichnungen einzeln. */
  const takeBoardTree = (files: ImportFiles, root: string, title: string | undefined): boolean => {
    const all = files.walk(root).filter((f) => !f.split("/").some((s) => s.startsWith(".")));
    const found = all.filter(isBoardFileName);
    // In einem Notion-Export sind sie Anhänge ihrer Seite.
    if (found.length === 0 || all.some((f) => notionIDInName(cleanTitleSource(f)) !== undefined)) return false;
    if (!all.some((f) => OTHER_IMPORTS.has(extname(f).toLowerCase()))) {
      vaults.push({ files, vault: root, title, label: "Folder" });
      return true;
    }
    takeBoards(files, root, found);
    return false;
  };
  // BSD-260: Evernote-Notizbücher (.enex), Gliederungen (.opml) und Word-Dokumente (.docx), auch in ZIPs und Ordnern.
  const enex: { files: ImportFiles; path: string }[] = [];
  // BSD-260 Teil 7: JSON/JSONL – Seiten-JSON als Seite, Tabellen als CSV-Datenbank.
  const jsonPages: Extract<JSONImportPlan, { kind: "page" }>[] = [];
  const enexIn = (files: ImportFiles, dir: string) => files.walk(dir).filter((f) => ["enex", "opml", "docx"].includes(extname(f).toLowerCase()));
  // HTML-Quellen, in denen danach noch Markdown/CSV stehen kann (nach dem HTML-Import entschieden, s. unten).
  const htmlTrees: ImportSource[] = [];
  /** Ein Dateibaum (entpacktes ZIP) einordnen: Notizbücher, Vault, HTML-Export, Markdown/CSV. */
  const classifyTree = (files: ImportFiles, name: string) => {
    if (takeForeign(files, "", name)) return;
    if (findObsidianVault(files, "") === undefined && takeBoardTree(files, "", name)) return;
    const notebooks = enexIn(files, "");
    if (notebooks.length > 0 && !containsExt(files, "", ["md", "csv", "html", "htm"])) {
      for (const f of notebooks) enex.push({ files, path: f });
      return;
    }
    const vault = findObsidianVault(files, "");
    if (vault !== undefined) {
      vaults.push({ files, vault, title: vault === "" ? name : undefined });
      return;
    }
    const hasHTML = containsExt(files, "", ["html", "htm"]) && !isNotionMarkdownExport(files, "");
    if (hasHTML) { html.push({ files, path: "" }); htmlTrees.push({ files, path: "" }); }
    else md.push({ files, path: "" });
  };
  // Notions Teil-Archive („Export-…-Part-1.zip“, „…-Part-2.zip“), einzeln gewählt: EIN Export – zusammen lesen.
  const parts = new Map<string, ImportFiles>();
  const trees: { files: ImportFiles; name: string }[] = [];
  sources.forEach((src, i) => {
    const p = normalizePath(src.path);
    const ext = extname(p).toLowerCase();
    const exists = src.files.exists(p);
    // BSD-254: das ZIP nicht ganz laden – als Quelle (im Worker: die gewählte Datei) lesen
    const zip = src.files.isFile(p) ? src.files.source(p) : undefined;
    if (zip && (ARCHIVE_EXT.has(ext) || (ext === "" && isZip(zip.read(0, Math.min(4, zip.size)))))) {
      if (!isZip(zip.read(0, Math.min(4, zip.size)))) {
        // Joplin-Export (.jex) ist ein tar-Archiv
        const tar = ext === "jex" || ext === "tar" ? extractTar(zip.read(0, zip.size)) : undefined;
        if (tar) trees.push({ files: tar, name: stripExtension(basename(p)) });
        else out.notes.push(`Skipped ${basename(p)} (not a readable archive)`);
        progress((i + 1) / sources.length * 0.5);
        return;
      }
      const r = extractZip(zip, { limits: opts.zipLimits, isCancelled: opts.isCancelled, progress: (f) => progress((i + f * 0.5) / sources.length) });
      out.notes.push(`Unpacked ${basename(p)}: ${r.count} files`);
      for (const s of r.skipped) out.notes.push(`Skipped ${s}`);
      const name = stripExtension(basename(p));
      const key = isExportPart(p) ? name.replace(/-Part-\d+$/i, "").toLowerCase() : undefined;
      const first = key !== undefined ? parts.get(key) : undefined;
      if (first) first.mount("", r.files);
      else {
        if (key !== undefined) parts.set(key, r.files);
        trees.push({ files: r.files, name });
      }
    } else if (exists && src.files.isFile(p) && (ext === "json" || ext === "jsonl")) {
      const text = src.files.readText(p) ?? "";
      const single = new ImportFiles([[basename(p), new TextEncoder().encode(text)]]);
      if (ext === "json" && takeForeign(single, "", stripExtension(basename(p)))) {
        progress((i + 1) / sources.length * 0.5);
        return;
      }
      const plan = planJSONImport(text, stripExtension(basename(p)), ext === "jsonl");
      if (plan.kind === "csv") md.push({ files: new ImportFiles([[plan.name, new TextEncoder().encode(plan.csv)]]), path: plan.name });
      else if (plan.kind === "page") jsonPages.push(plan);
      else md.push({ files: src.files, path: p }); // wie bisher: übersprungen mit Hinweis
    } else if (exists && (ext === "enex" || ext === "opml" || ext === "docx")) {
      enex.push({ files: src.files, path: p });
    } else if (exists && isDir(src.files, p) && takeForeign(src.files, p, basename(p))) {
      // übersetzt (s. takeForeign)
    } else if (exists && src.files.isFile(p) && (isBoardFileName(p) || (ext === "md" && isExcalidrawMarkdown(p, (src.files.readText(p) ?? "").slice(0, 600))))) {
      takeBoards(src.files, dirname(p), [p]);
    } else if (exists && isDir(src.files, p) && findObsidianVault(src.files, p) === undefined && takeBoardTree(src.files, p, undefined)) {
      // als Ordner mit Notizen und Zeichnungen gelesen (s. takeBoardTree)
    } else if (exists && isDir(src.files, p) && enexIn(src.files, p).length > 0 && !containsExt(src.files, p, ["md", "csv", "html", "htm"])) {
      for (const f of enexIn(src.files, p)) enex.push({ files: src.files, path: f });
    } else if (exists && isDir(src.files, p) && findObsidianVault(src.files, p) !== undefined) {
      vaults.push({ files: src.files, vault: findObsidianVault(src.files, p)!, title: undefined });
    } else if (exists && isDir(src.files, p) && containsExt(src.files, p, ["html", "htm"]) && !isNotionMarkdownExport(src.files, p)) {
      html.push({ files: src.files, path: p });
      htmlTrees.push({ files: src.files, path: p });
    } else if (exists && (ext === "html" || ext === "htm")) {
      html.push({ files: src.files, path: p });
    } else {
      md.push({ files: src.files, path: p });
    }
    progress((i + 1) / sources.length * 0.5);
  });
  for (const t of trees) classifyTree(t.files, t.name);
  /** Dateien, die der HTML-Import schon als Anhang einer Seite übernommen hat. */
  const attached = new Map<ImportFiles, ReadonlySet<string>>();
  if (html.length > 0) {
    const builder = new ImportBuilder({ createdBy: null, now: opts.now });
    html.forEach((src, i) => {
      const imp = new NotionHTMLImporter(builder, src.files, {
        progress: (f) => progress(0.5 + (i + f) / html.length * 0.4),
        isCancelled: opts.isCancelled,
        warnMissingFiles: opts.warnMissingFiles,
      });
      imp.importExport(src.path);
      attached.set(src.files, new Set([...(attached.get(src.files) ?? []), ...imp.attached]));
    });
    if (opts.assets) builder.resolveAssets(opts.assets);
    out.builder = builder;
  }
  // Notions HTML-Export legt Datenbanken zusätzlich als CSV daneben („Tasks <id>.csv“, „…_all.csv“). Die Datenbank
  // steht schon im HTML (mit Typen, Farben, Zeilenseiten) – die CSV noch einmal zu lesen, legte sie doppelt an.
  for (const t of htmlTrees) {
    const all = t.files.walk(t.path);
    const notionHTML = all.some((f) => ["html", "htm"].includes(extname(f).toLowerCase()) && notionIDInName(basename(stripExtension(f))) !== undefined);
    if (notionHTML) for (const f of all) if (extname(f).toLowerCase() === "csv" && notionIDInName(cleanTitleSource(f)) !== undefined) t.files.remove(f);
    // Hochgeladene .md- und .csv-Dateien hängen schon an ihrer Seite; eigene Seiten würden daraus bei jedem Import neue.
    const used = notionHTML ? attached.get(t.files) : undefined;
    const rest = used && used.size > 0 ? { ...t, files: withoutFiles(t.files, used) } : t;
    if (containsExt(rest.files, rest.path, ["md", "csv"])) md.push(rest);
  }
  if (md.length > 0) out.markdown = new MarkdownNotionImporter(opts, boards).run(md);
  const extra: (() => { records: WireRecord[]; rootKeys: string[]; report: ImportReport })[] = [];
  const common = { assets: opts.assets, now: opts.now, userID: opts.userID, isCancelled: opts.isCancelled };
  for (const v of vaults) extra.push(() => new ObsidianImporter(v.files, v.vault, { ...common, label: v.label, titles: v.titles }).run(v.title, out.markdown?.rootKeys.at(-1)));
  for (const b of boards) extra.push(() => new ObsidianImporter(b.files, b.vault, common).runBoards(b.paths, out.markdown?.rootKeys.at(-1)));
  for (const j of jsonPages) extra.push(() => j.run({ now: opts.now, userID: opts.userID, afterKey: out.markdown?.rootKeys.at(-1) }));
  for (const e of enex) {
    extra.push(() => {
      const title = stripExtension(basename(e.path));
      if (extname(e.path).toLowerCase() === "docx") {
        const src = e.files.source(e.path);
        if (!src) throw new Error(`Couldn't read ${basename(e.path)}`);
        const doc = extractZip(src, { limits: opts.zipLimits, isCancelled: opts.isCancelled });
        return new DocxImporter(doc.files, "", common).run(title, out.markdown?.rootKeys.at(-1));
      }
      const xml = e.files.readStrictText(e.path) ?? e.files.readText(e.path) ?? "";
      if (extname(e.path).toLowerCase() === "opml") return importOPML(xml, title, { now: opts.now, userID: opts.userID, afterKey: out.markdown?.rootKeys.at(-1) });
      return new EnexImporter(common).run(xml, title, out.markdown?.rootKeys.at(-1));
    });
  }
  for (const run of extra) {
    const prev = out.markdown;
    const r = run();
    if (!prev) out.markdown = r;
    else {
      for (const x of r.records) prev.records.push(x); // BSD-435: kein Spread (große Datenbanken)
      for (const x of r.rootKeys) prev.rootKeys.push(x);
      const a = prev.report, b = r.report;
      a.pages += b.pages; a.databases += b.databases; a.rows += b.rows; a.assets += b.assets;
      a.warnings.push(...b.warnings); a.rootIDs.push(...b.rootIDs);
    }
  }
  progress(1);
  return out;
}

/** `PreparedImport` als reine Daten (über `postMessage` zwischen Workern). */
export interface PreparedImportWire {
  builder: ImportBuilderWire | undefined;
  markdown: PreparedImport["markdown"];
  notes: string[];
}

export function preparedImportToWire(p: PreparedImport): PreparedImportWire {
  return { builder: p.builder?.toWire(), markdown: p.markdown, notes: p.notes };
}

export function preparedImportFromWire(w: PreparedImportWire): PreparedImport {
  return { builder: w.builder ? ImportBuilder.fromWire(w.builder) : undefined, markdown: w.markdown, notes: w.notes };
}

/** Schreibt einen vorbereiteten Import: HTML zuerst, dann Markdown/CSV (Swift `importPrepared`). */
export function commitPreparedImport(store: WorkspaceStore, prepared: PreparedImport, opts: NotionImportOptions = {}): ImportReport {
  const parent = opts.parent ?? "w";
  let r = emptyReport();
  const b = prepared.builder;
  if (b && !b.isEmpty) {
    b.resolveAssets(opts.assets);
    r = commitImport(store, adoptExisting(store, b), parent, "Import");
    r.assets = b.storedAssets;
  }
  const m = prepared.markdown;
  if (m) {
    // Wurzeln ans Ende von `parent`: vorläufige Schlüssel (ab nichts) auf die echten abbilden.
    const kids = store.children(parent);
    const start = kids.length ? store.blocks.get(kids[kids.length - 1]!)?.sk : undefined;
    // Alle vorläufigen Schlüssel stammen aus der Kette keyBetween(…, nil) ab nichts: Platz j ↦ Platz j ab `start`.
    const real = new Map<string, string>();
    let o: string | undefined, k: string | undefined = start;
    for (let j = 0; j <= m.rootKeys.length; j++) { o = keyBetween(o, undefined); k = keyBetween(k, undefined); real.set(o, k); }
    // BSD-611: Notion-Markdown mit stabilen IDs wie der HTML-Weg über den Reimport-Schutz; der Rest wie bisher.
    let plainRecords = m.records;
    const renamedRoots = new Map<string, string>();
    if (m.reimport && m.reimport.keys.length > 0) {
      const keys = new Set(m.reimport.keys);
      const part = new ImportBuilder({ createdBy: null, now: opts.now });
      const rootSK = new Map<string, string>();
      plainRecords = [];
      for (const rec of m.records) {
        if (!keys.has(recordKey(rec))) { plainRecords.push(rec); continue; }
        const c = structuredClone(rec);
        if (c.kind === "block") {
          const root = c.data.parent === "w";
          if (root) rootSK.set(c.data.id, real.get(c.data.sk) ?? c.data.sk);
          part.add(c.data, root);
        } else if (c.kind === "database") part.addDatabase(c.data);
        else if (c.kind === "view") part.addView(c.data);
      }
      for (const c of m.reimport.complete) part.markComplete(c);
      for (const d of m.reimport.provenLists ?? []) part.markProven(d);
      for (const id of m.reimport.guessedViews ?? []) part.guessedViews.add(id);
      for (const [id, columns] of m.reimport.unnamed ?? []) part.unnamed.set(id, new Set(columns));
      part.rowHeads.push(...(m.reimport.rowHeads ?? []));
      for (const id of m.reimport.loosePages ?? []) part.loosePages.add(id);
      // Eine Datenbank, die schon unter anderer Kennung in Based steht, behält sie.
      const adopted = adoptExisting(store, part);
      part.roots.forEach((id, i) => { const to = adopted.roots[i]; if (to !== undefined && to !== id) renamedRoots.set(id, to); });
      const pr = commitImport(store, adopted, parent, "Import", (id) => rootSK.get(id));
      // Zahlen stehen schon im Markdown-Bericht; von hier nur „Updated …“/„Kept …“.
      r.warnings.push(...pr.warnings);
      if (pr.places) r.places = { ...r.places, ...pr.places };
      r.keptLocalChanges += pr.keptLocalChanges;
      r.keptLocalAdditions += pr.keptLocalAdditions;
    }
    if (plainRecords.length > 0) store.transact("Import", (tx) => {
      for (const rec of plainRecords) {
        const c = structuredClone(rec);
        if (c.kind === "block" && c.data.parent === "w") {
          c.data.parent = parent;
          c.data.sk = real.get(c.data.sk) ?? c.data.sk;
        }
        tx.put(c);
      }
    });
    r.pages += m.report.pages; r.databases += m.report.databases; r.rows += m.report.rows; r.assets += m.report.assets;
    r.warnings.push(...m.report.warnings);
    r.rootIDs.push(...m.report.rootIDs.map((id) => renamedRoots.get(id) ?? id));
  }
  r.warnings.unshift(...prepared.notes);
  const seen = new Set<string>();
  r.warnings = r.warnings.filter((w) => (seen.has(w) ? false : (seen.add(w), true)));
  return r;
}

/** Vorbereiten und schreiben in einem Schritt (Swift `NotionImporter.importItems`). */
export function importNotionItems(store: WorkspaceStore, sources: ImportSource[], opts: NotionImportOptions = {}): ImportReport {
  const o: NotionImportOptions = { now: () => store.now(), userID: store.userID, ...opts };
  return commitPreparedImport(store, prepareImport(sources, o), o);
}

// MARK: Markdown & CSV (Swift `NotionImporter`, Pass 1 + 2)

const ATTACHMENTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "heic", "pdf", "svg", "mp4", "mov", "mp3", "m4a"]);
const PALETTE = ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"];

class MarkdownNotionImporter {
  private ids = new Map<string, string>();
  private consumed = new Set<string>();
  private report = emptyReport();
  private records: WireRecord[] = [];
  private files!: ImportFiles;
  /** Datenbank-ID je CSV (Pfad ohne Endung und ohne „_all“) – vorab, damit Relationen auf sie zeigen können. */
  private dbIDs = new Map<string, string>();
  /** Notion-ID im Dateinamen → .md-Datei (Ziele von Relationen stehen in der CSV als „Titel (Pfad.md)“). */
  private byNotionID = new Map<string, string>();
  /** Die Quelle ist ein Notion-Export: .txt-Dateien in Ordnern sind dort Anhänge, keine Notizen. */
  private notionExport = false;
  private readonly now: () => number;
  private readonly userID: string | null;
  /** Relationsspalten, aufgelöst erst nach allen Quellen (das Ziel kann später importiert werden). */
  private relations: { db: Database; prop: PropertySchema; cells: { rowID: string; links: RelationLink[] }[] }[] = [];
  private rowDatabase = new Map<string, string>();
  /**
   * BSD-611: IDs aus der Notion-ID im Dateinamen (Seiten wie im HTML-Weg die Notion-ID, Datenbanken deren abgeleitete
   * IDs), je Lauf höchstens einmal vergeben. Records unter diesen IDs gehen über den Reimport-Schutz (`reimport`).
   */
  private stable = new Set<string>();
  /** Schlüssel der Records aus Quellen mit stabilen IDs (für `MarkdownReimport.keys`). */
  private stableKeys: string[] = [];
  private complete: string[] = [];
  /** Wie am `ImportBuilder`: bewiesene Zeilenlisten, geratene Ansichten und Werte, zu denen der Export nichts sagt. */
  private provenLists: ProvenList[] = [];
  private guessedViews: string[] = [];
  private unnamed: [string, string[]][] = [];
  private rowHeads: RowHead[] = [];
  /** Container-ID je CSV-Datenbank (Schlüssel wie `dbIDs`). */
  private dbBlocks = new Map<string, string>();
  /** Abnahme F3: CSV, die nur eine verknüpfte Ansicht einer anderen Datenbank des Exports ist → Schlüssel der Quelle. */
  private linkedTo = new Map<string, string>();
  private linkedViews = 0;
  /** GitHub #622: „X <id>.md“, das nur die Datenbank „X <id>_all.csv“ beschreibt → deren CSV und Angaben zur Ansicht. */
  private descriptions = new Map<string, { csv: string; title: string | undefined; sorts: SortLine[]; filters: string[] }>();
  /** Notion-ID im Dateinamen → Block der Datenbank (Ziele von Links, deren Pfad im Export nicht stimmt). */
  private databaseByNotionID = new Map<string, string>();
  /** Ordner → Seiten und Tabellen, denen er gehört: ohne ID im Namen teilen sich gleichnamige Nachbarn einen. */
  private folderOwners = new Map<string, string[]>();
  /** Zeilenseite → CSV, wenn mehrere Tabellen ihre Zeilen in denselben Ordner schreiben. */
  private rowOwner = new Map<string, string>();
  /** Tabellen, zu denen eine Seite aus dem gemeinsamen Ordner gehören könnte: ihre Liste beweist nichts. */
  private openTables = new Set<string>();
  private usedFiles = new Set<string>();
  private filteredViews = 0;

  /** `boards`: Zeichnungen, die schon als Boards gelesen werden (BSD-269). */
  constructor(private readonly opts: NotionImportOptions, private readonly boards: readonly { files: ImportFiles; paths: readonly string[] }[] = []) {
    this.now = opts.now ?? swiftNow;
    this.userID = opts.userID === undefined ? "me" : opts.userID;
  }

  private put(r: WireRecord) { this.records.push(r); }

  /** Die CSV mit allen Zeilen neben `u` („X_all.csv“), auch wenn `u` nur eine Ansicht davon ist. */
  private allCSV(u: string): string | undefined {
    const all = this.local(joinPath(dirname(u), (viewCSV(u)?.stem ?? basename(stripExtension(u))) + "_all.csv"));
    return this.files.isFile(all) ? all : undefined;
  }

  /** Schlüssel einer CSV-Datenbank; eine Ansicht neben „X_all.csv“ gehört zu X, ohne sie steht sie für sich. */
  private dbKey(csv: string): string {
    const v = viewCSV(csv);
    return v && this.allCSV(csv) !== undefined ? joinPath(dirname(csv), v.stem) : dbKey(csv);
  }

  /** Datei aus dem Ordner „attachments/“ oder eine hochgeladene .html-Datei: nie eine eigene Seite. */
  private isAttachment(p: string): boolean {
    return this.notionExport && (isAttachmentPath(p) || (["html", "htm"].includes(extname(p).toLowerCase()) && this.files.isFile(p)));
  }

  /** BSD-611: Notion-ID aus „Titel <32 hex>.md“ bzw. „Titel <32 hex>(_all).csv“; nur so geschriebene Namen zählen. */
  private notionID(p: string): string | undefined {
    const stem = sourceCSV(p)?.source ?? viewCSV(p)?.stem ?? cleanTitleSource(p);
    return isNotionName(stem) ? notionUUID(stem.slice(-32)) : undefined;
  }

  /** Stabile ID, falls in diesem Lauf noch frei – sonst (dieselbe Notion-ID zweimal) eine neue wie bisher. */
  private claim(id: string | undefined): string {
    if (id === undefined || this.stable.has(id)) return makeRecordID();
    this.stable.add(id);
    return id;
  }

  /** IDs für die Blöcke im Inhalt einer Seite: stabil (Zähler in Lesereihenfolge) unter einer stabilen Seite. */
  private childIDs(pageID: string): () => string {
    if (!this.stable.has(pageID)) return makeRecordID;
    let n = 0;
    return () => derivedID(pageID, "md-block", String(n++));
  }

  run(sources: ImportSource[]): { records: WireRecord[]; rootKeys: string[]; report: ImportReport; reimport?: MarkdownReimport } {
    const rootKeys: string[] = [];
    let key: string | undefined;
    for (const src of sources) {
      this.files = src.files;
      this.ids = new Map();
      this.dbIDs = new Map();
      this.dbBlocks = new Map();
      this.byNotionID = new Map();
      this.descriptions = new Map();
      this.databaseByNotionID = new Map();
      this.folderOwners = new Map();
      this.rowOwner = new Map();
      this.openTables = new Set();
      this.usedFiles = new Set();
      this.consumed = new Set(this.boards.filter((b) => b.files === src.files).flatMap((b) => b.paths));
      const root = normalizePath(src.path);
      this.notionExport = isDir(this.files, root) && this.files.walk(root).some((f) => ["md", "csv"].includes(extname(f).toLowerCase()) && isNotionName(basename(stripExtension(f))) && !isAttachmentPath(f));
      this.suffixIndex = undefined;
      if (this.notionExport) this.findDescriptions(root);
      const stableBefore = this.stable.size, first = this.records.length;
      this.assignIDs(root);
      for (const [md, d] of this.descriptions) this.ids.set(md, this.ids.get(d.csv)!);
      if (this.notionExport) this.findFolderOwners();
      this.findLinkedViews();
      if (this.opts.isCancelled?.()) throw new ImportCancelled();
      // Ein Ordner kann mehrere Wurzeln angelegt haben: hinter der letzten weiter.
      key = keyBetween(rootKeys.at(-1) ?? key, undefined);
      rootKeys.push(key);
      const id = this.importItem(normalizePath(src.path), "w", key, rootKeys);
      if (id !== undefined) this.report.rootIDs.push(id);
      if (this.notionExport) { this.importUnreached(rootKeys); this.reportUnusedFiles(root); }
      // BSD-611: eine Quelle mit Notion-IDs geht ganz über den Reimport-Schutz (auch ihre Seiten ohne Notion-ID).
      if (this.stable.size > stableBefore) for (let i = first; i < this.records.length; i++) this.stableKeys.push(recordKey(this.records[i]!));
    }
    this.resolveRelations();
    if (this.linkedViews > 0) this.warn(`${this.linkedViews} linked database view${this.linkedViews === 1 ? " shows" : "s show"} all rows of the source database — filters and sorting of a view aren't part of the export`);
    if (this.filteredViews > 0) this.warn(`${this.filteredViews} database${this.filteredViews === 1 ? " had a filter" : "s had filters"} in Notion — the export names only the columns, so the table shows all rows`);
    const out: { records: WireRecord[]; rootKeys: string[]; report: ImportReport; reimport?: MarkdownReimport } = { records: this.records, rootKeys, report: this.report };
    if (this.stableKeys.length > 0) out.reimport = { keys: this.stableKeys, complete: this.complete, provenLists: this.provenLists, guessedViews: this.guessedViews, unnamed: this.unnamed, rowHeads: this.rowHeads, loosePages: [...this.rowOwner].flatMap(([f, csv]) => (csv === NO_TABLE ? this.ids.get(f) ?? [] : [])) };
    return out;
  }

  /** Beschreibungen ganzseitiger Datenbanken finden: dieselbe Notion-ID wie die Tabelle, keine eigene Seite. */
  private findDescriptions(root: string) {
    const files = this.files.walk(root).filter((f) => !isAttachmentPath(f));
    // Ordner + Notion-ID: die Tabelle kann anders heißen als die Seite („Rezeptbuch <id>.md“ neben „Rezepte <id>_all.csv“).
    const key = (p: string) => joinPath(dirname(p), this.notionID(p) ?? "");
    const tables = new Map(files.filter((f) => /_all\.csv$/i.test(f) && this.notionID(f) !== undefined).map((f) => [key(f), f]));
    for (const p of files) {
      const csv = extname(p).toLowerCase() === "md" && this.notionID(p) !== undefined ? tables.get(key(p)) : undefined;
      const text = csv !== undefined ? this.files.readStrictText(p) : undefined;
      if (csv === undefined || text === undefined) continue;
      const { title, body } = MarkdownImporter.splitTitle(text);
      const d = databaseDescription(body, p, csv);
      if (d) { this.descriptions.set(p, { csv, title, ...d }); this.consumed.add(p); }
    }
  }

  private findFolderOwners() {
    for (const p of this.ids.keys()) {
      if (this.descriptions.has(p) || (extname(p).toLowerCase() === "csv" && (this.allCSV(p) ?? p) !== p)) continue;
      const folder = this.childFolder(p);
      if (folder !== undefined) this.folderOwners.set(folder, [...(this.folderOwners.get(folder) ?? []), p]);
    }
    const absent = this.absentTableFolders();
    for (const [folder, owners] of this.folderOwners) {
      const tables = owners.filter((p) => extname(p).toLowerCase() === "csv");
      if (tables.length > 1) this.assignRowPages(folder, tables);
      // Liegen hier auch Seiten eines anderen, sagt ein gleicher Titel nicht, dass eine zur Tabelle gehört: kein Beweis.
      const isShared = (csv: string) => absent.has(folder) || owners.some((o) => !tables.includes(o) && this.notionID(o) !== this.notionID(csv));
      for (const csv of tables) if (isShared(csv)) this.openTables.add(csv);
    }
  }

  /** Ordner der Zeilenseiten von Tabellen, auf die eine Seite verweist, deren CSV dem Export aber fehlt. */
  private absentTableFolders(): Set<string> {
    const out = new Set<string>();
    for (const p of this.ids.keys()) {
      if (extname(p).toLowerCase() !== "md") continue;
      for (const [, link] of (this.files.readStrictText(p) ?? "").matchAll(/\]\((.+?\.csv)\)/gi)) {
        const decoded = link!.includes("://") ? undefined : removingPercentEncoding(link!);
        if (decoded === undefined) continue;
        const csv = this.local(joinPath(dirname(p), decoded)), stem = folderStem(csv);
        if (isNotionName(stem) && !this.files.isFile(csv) && this.allCSV(csv) === undefined) out.add(joinPath(dirname(csv), cleanTitle(stem)));
      }
    }
    return out;
  }

  /** Mehrere Tabellen, ein Ordner: jede Zeilenseite gehört zu der einen, die in Frage kommt, oder zu keiner (`row-owner.ts`). */
  private assignRowPages(folder: string, csvs: string[]) {
    const tables = csvs.map((csv) => {
      const [header = [], ...rows] = decodeCSV(this.files.readStrictText(csv) ?? this.legacyText(csv) ?? "");
      const kinds = header.map((name, i) => { const column = rows.map((r) => r[i] ?? ""); return comparedKind(inferCSVType(name, column), column); });
      const titled = rows.map((cells) => ({ cells, title: this.titleText(cells[0] ?? "", dirname(csv)) }));
      return { csv, header, kinds, place: this.place(csv), exact: groupBy(titled, (r) => exactTitle(r.title)), plain: groupBy(titled, (r) => plainTitle(r.title)) };
    });
    let loose = 0;
    for (const f of this.files.list(folder)) {
      if (extname(f).toLowerCase() !== "md" || isDir(this.files, f) || this.descriptions.has(f)) continue;
      const title = this.rowHeading(f) ?? cleanTitle(basename(f)), place = this.place(f), text = written(this.files.readStrictText(f) ?? "");
      const claims = tables.map((t) => {
        const lines = this.propertyLines(f, t.header);
        // Wie in `matchRowFiles`: von einem mehrzeiligen Wert nennt die Eigenschaftszeile nur den Anfang.
        const agrees = ({ cells }: { cells: readonly string[] }) => t.header.every((n, i) => { const v = i === 0 ? "" : written(cells[i] ?? "", t.place); return !differs(v, written(lines.get(n) ?? "", place), t.kinds[i]) || (v.includes("\n") && text.includes(`${n}: ${v}`)); });
        const exact = (t.exact.get(exactTitle(title)) ?? []).filter(agrees), rows = exact.length > 0 ? exact : (t.plain.get(plainTitle(title)) ?? []).filter(agrees);
        return { title: exact.length > 0 ? 2 : rows.length > 0 ? 1 : 0, columns: lines.size, shared: sharedValues(lines, t.header, rows), complete: listsEveryRow(t.csv) } as const;
      });
      const { owner, open } = ownerOf(claims);
      for (const i of open) this.openTables.add(tables[i]!.csv);
      if (owner === undefined) loose += 1;
      this.rowOwner.set(f, owner === undefined ? NO_TABLE : tables[owner]!.csv);
    }
    if (loose > 0) this.warn(`${cleanTitle(basename(folder)) || "A database"}: ${loose} row page${loose === 1 ? "" : "s"} could belong to more than one of the tables that share its folder; ${loose === 1 ? "it was" : "they were"} kept as ${loose === 1 ? "a page" : "pages"} of ${loose === 1 ? "its" : "their"} own, and no row was replaced`);
  }

  /** Titel ohne die Exportpfade erwähnter Seiten. */
  private titleText(raw: string, dir: string): string {
    return plainMentions(raw, (path) => {
      const decoded = removingPercentEncoding(path);
      const nid = decoded === undefined ? undefined : this.notionID(decoded);
      const file = nid === undefined ? undefined : this.byNotionID.get(nid) ?? this.local(joinPath(dir, decoded!));
      return file !== undefined && this.files.isFile(file) ? this.rowHeading(file) : undefined;
    });
  }

  /**
   * Seiten und Tabellen, zu denen kein Weg geführt hat (Ordner „@Not found/“, Ordner unter einer Datenbank ohne
   * Zeilenseite): unter die nächste Seite darüber, sonst nach oben. Vorher fehlten sie ohne Hinweis.
   */
  private importUnreached(rootKeys: string[]) {
    const left = () => [...this.ids.keys()].filter((p) => !this.consumed.has(p) && ["md", "csv"].includes(extname(p).toLowerCase()) && (this.allCSV(p) ?? p) === p)
      .sort((a, b) => a.split("/").length - b.split("/").length || comparePaths(a, b));
    let found = 0;
    for (const p of left()) {
      if (this.consumed.has(p)) continue;
      const parent = this.pageAbove(p);
      let key: string;
      if (parent !== undefined) {
        const last = this.lastKey.get(parent);
        key = keyBetween(last, undefined);
        this.lastKey.set(parent, key);
      } else { key = keyBetween(rootKeys.at(-1), undefined); rootKeys.push(key); }
      const at = parent === undefined ? "w" : "b:" + parent;
      const id = extname(p).toLowerCase() === "csv" ? this.importDatabase(p, at, key, false) : this.importPage(p, at, key);
      if (id === undefined) continue;
      if (parent === undefined) this.report.rootIDs.push(id);
      found += 1;
    }
    if (found > 0) this.warn(`${found} page${found === 1 ? " wasn't" : "s weren't"} linked from ${found === 1 ? "its" : "their"} place in the export and ${found === 1 ? "was" : "were"} added below the nearest page`);
  }

  /** Letzter Sortierschlüssel je Seite (für Nachzügler aus `importUnreached`). */
  private lastKey = new Map<string, string | undefined>();

  private pageAbove(p: string): string | undefined {
    for (let dir = dirname(p); dir !== "" && dir !== "."; dir = dirname(dir)) {
      const owner = (this.folderOwners.get(dir) ?? []).find((o) => extname(o).toLowerCase() === "md" && this.consumed.has(o));
      if (owner !== undefined && owner !== p) return this.ids.get(owner);
      if (dirname(dir) === dir) break;
    }
    return undefined;
  }

  private reportUnusedFiles(root: string) {
    if (!this.opts.assets) return;
    const n = this.files.walk(root).filter((f) => isAttachmentPath(f) && !this.usedFiles.has(f) && !this.ids.has(f)).length;
    if (n > 0) this.warn(`${n} file${n === 1 ? "" : "s"} in the export ${n === 1 ? "isn't" : "aren't"} used by any page and ${n === 1 ? "wasn't" : "weren't"} imported`);
  }

  private assignIDs(p: string) {
    if (!this.files.exists(p) || this.isAttachment(p) || this.descriptions.has(p)) return;
    if (isDir(this.files, p)) { for (const c of this.files.list(p)) this.assignIDs(c); }
    else if (NOTE_EXT.has(extname(p).toLowerCase()) || extname(p).toLowerCase() === "csv") {
      if (extname(p).toLowerCase() === "csv") {
        // BSD-611: „X <id>.csv“ und „X <id>_all.csv“ sind dieselbe Datenbank – ein Container, IDs wie im HTML-Weg
        // (Container = Notion-ID, Datenbank = derivedID(Container, "database")).
        const k = this.dbKey(p);
        let block = this.dbBlocks.get(k);
        if (block === undefined) {
          const nid = this.notionID(p);
          // Steht unter derselben ID schon eine Seite, bekommt die Datenbank eine eigene, aber feste.
          block = this.claim(nid !== undefined && this.stable.has(nid) ? derivedID(nid, "database-block") : nid);
          this.dbBlocks.set(k, block);
          const container = sourceCSV(p)?.container.slice(-32);
          for (const id of [nid, container === undefined ? undefined : notionUUID(container)]) if (id !== undefined && !this.databaseByNotionID.has(id)) this.databaseByNotionID.set(id, block);
        }
        this.ids.set(p, block);
        if (!this.dbIDs.has(k)) this.dbIDs.set(k, this.stable.has(block) ? derivedID(block, "database") : makeRecordID());
      } else {
        this.ids.set(p, this.claim(extname(p).toLowerCase() === "md" ? this.notionID(p) : undefined));
        // „RW#2 <id>.md“: `notionIDInName` liest eine Adresse und hört am „#“ auf.
        const nid = this.notionID(p) ?? notionIDInName(basename(stripExtension(p)));
        if (nid !== undefined && !this.byNotionID.has(nid)) this.byNotionID.set(nid, p);
      }
    }
  }

  /**
   * Abnahme F3: eine verknüpfte Ansicht („linked view“) exportiert Notion als eigene CSV im Ordner der Seite, mit
   * eigener ID und – in „…_all.csv“ – allen Zeilen der Quelle, aber ohne Zeilenseiten. Als eigene Datenbank gelesen,
   * stünde jede Zeile doppelt im Workspace (ohne Inhalt, ohne Rückrelationen). Erkennung am Inhalt: gleiche
   * Titelspalte, dieselben Zeilentitel, Spalten Teilmenge der Quelle – und genau eine der gleichen hat Zeilenseiten.
   */
  private findLinkedViews() {
    this.linkedTo = new Map();
    const pick = new Map<string, string>();
    for (const p of this.ids.keys()) {
      if (extname(p).toLowerCase() !== "csv") continue;
      const all = this.allCSV(p);
      const k = this.dbKey(p);
      if (all !== undefined) pick.set(k, all); else if (!pick.has(k)) pick.set(k, p);
    }
    if (pick.size < 2) return;
    type Table = { key: string; header: string[]; rows: string[][] };
    const groups = new Map<string, Table[]>();
    for (const [key, file] of pick) {
      const raw = this.files.readStrictText(file) ?? this.legacyText(file);
      const table = raw === undefined ? [] : decodeCSV(raw);
      const header = table[0];
      if (!header || header.length === 0 || table.length < 2) continue;
      const sig = header[0] + "\u001e" + table.slice(1).map((r) => trimSpaces(r[0] ?? "")).sort().join("\u001f");
      groups.set(sig, [...(groups.get(sig) ?? []), { key, header, rows: table.slice(1) }]);
    }
    const rowPages = (key: string) => { const f = this.childFolder(pick.get(key)!); return f !== undefined && this.files.list(f).some((x) => extname(x).toLowerCase() === "md"); };
    // Gleiche Titel allein genügen nicht: jede Spalte der Ansicht muss in der Quelle genau dasselbe sagen. Pfade zählen mit
    // ihrem Ort im Export, denn die beiden Dateien liegen in verschiedenen Ordnern.
    const sameValues = (x: Table, src: Table) => {
      const cols = x.header.map((h, i) => [i, src.header.indexOf(h)] as const);
      const lines = (t: Table, side: 0 | 1) => { const place = this.place(pick.get(t.key)!); return t.rows.map((r) => cols.map((c) => written(r[c[side]] ?? "", place)).join("\u001f")).sort().join("\u001e"); };
      return lines(x, 0) === lines(src, 1);
    };
    for (const g of groups.values()) {
      if (g.length < 2) continue;
      let sources = g.filter((x) => rowPages(x.key));
      if (sources.length === 0) sources = g.filter((x) => cleanTitle(basename(x.key)) !== "Untitled");
      if (sources.length !== 1) continue;
      const src = sources[0]!;
      for (const x of g) if (x !== src && !rowPages(x.key) && x.header.every((h) => src.header.includes(h)) && sameValues(x, src)) this.linkedTo.set(x.key, src.key);
    }
  }

  /** Ordner einer Datei, von dem aus ihre Pfade gelten. */
  private place(file: string): Place { return { dir: dirname(file), isFile: (path) => this.files.isFile(this.local(path)) }; }

  /** Verknüpfte Ansicht: ein Block mit eigener Ansicht auf die Datenbank der Quelle (wie der HTML-Weg). */
  private importLinkedView(p: string, parent: string, sortKey: string, view: string | undefined, sourceDB: string): string {
    const blockID = this.ids.get(p) ?? makeRecordID();
    const now = this.now();
    const v: DatabaseView = { id: this.stable.has(blockID) ? derivedID(blockID, "view") : makeRecordID(), databaseID: sourceDB, blockID, name: view ?? "Table", type: "table", sortKey: keyBetween(undefined, undefined), createdAt: now, updatedAt: now, stamp: { ...ZERO_STAMP } };
    this.put({ kind: "view", data: v });
    this.put({ kind: "block", data: makeBlock({ id: blockID, type: "databaseInline", parent, sk: sortKey, props: { databaseID: sourceDB, viewIDs: [v.id] }, createdBy: this.userID }, now) });
    this.linkedViews += 1;
    this.guessedViews.push(blockID);
    return blockID;
  }

  /** Einträge einer Datei-Zelle („Ordner/a.pdf, Name (https://…)“), soweit alle Pfade im Export liegen. */
  private cellFiles(cell: string, dir: string): { path?: string; name?: string; url?: string }[] | undefined {
    const tokens = fileTokens(cell, (path) => this.files.isFile(this.local(joinPath(dir, path))));
    const ok = tokens?.every((t) => {
      if (t.path === undefined) return true;
      const u = this.local(joinPath(dir, t.path));
      const ext = extname(t.path).toLowerCase();
      return this.files.isFile(u) && (this.isAttachment(u) || (ext !== "" && ext !== "md" && ext !== "csv"));
    });
    return ok ? tokens : undefined;
  }

  private isFilesColumn(column: string[], dir: string): boolean {
    const cells = column.filter((v) => trimSpaces(v) !== "").map((v) => this.cellFiles(v, dir));
    return cells.every((c) => c !== undefined) && cells.some((c) => c!.some((t) => t.path !== undefined));
  }

  private fileCell(cell: string, dir: string): { name: string; asset?: AssetRef; url?: string }[] {
    return (this.cellFiles(cell, dir) ?? []).map((t) => {
      if (t.path === undefined) return { name: t.name === "" || t.name === undefined ? t.url! : t.name, url: t.url! };
      const r = this.asset(t.path, dir);
      return { name: basename(t.path), ...(r.asset ? { asset: r.asset } : {}), ...(r.url !== undefined ? { url: r.url } : {}) };
    });
  }

  /** Titel einer Zeilenseite („# Titel“ in der ersten Zeile) – der Dateiname ist gekürzt und ohne Sonderzeichen. */
  private rowHeading(f: string): string | undefined {
    const text = this.files.readStrictText(f) ?? this.legacyText(f);
    return text === undefined ? undefined : MarkdownImporter.splitTitle(text).title;
  }

  /** Eigenschaftszeilen („Name: Wert“) am Anfang einer Zeilenseite. Eine Spalte, die `names` nicht kennt (ausgeblendet), beendet den Kopf nicht. */
  private propertyLines(f: string, names: string[]): Map<string, string> {
    const out = new Map<string, string>();
    const text = this.files.readStrictText(f) ?? this.legacyText(f);
    if (text === undefined) return out;
    const lines = MarkdownImporter.splitTitle(text).body.split("\n");
    while (lines.length > 0 && trimSpaces(lines[0]!) === "") lines.shift();
    for (const l of lines) {
      const colon = l.indexOf(": ");
      if (colon < 0) break;
      const name = names.find((n) => n.toLowerCase() === l.slice(0, colon).toLowerCase());
      if (name === undefined) continue;
      out.set(name, trimSpaces(l.slice(colon + 2)));
    }
    return out;
  }

  /** Ein gewöhnlicher Ordner mit Notizen (kein Notion-Export-Ordner): wird eine Seite mit seinem Namen. */
  private isPlainFolder(dir: string): boolean {
    if (isNotionName(basename(dir)) || this.isAttachment(dir)) return false;
    // Auch eine Ebene tiefer: „Export-<uuid>/Private & Shared/Seite <id>.md“.
    if (this.notionExport && this.files.walk(dir).some((f) => !isAttachmentPath(f) && isNotionName(basename(stripExtension(f))))) return false;
    const kids = this.files.list(dir);
    // Ordner um Notion-Inhalt herum („Export-…“, Teamspace-Ordner) bleiben durchsichtig wie bisher.
    if (kids.some((k) => isNotionName(basename(isDir(this.files, k) ? k : stripExtension(k))))) return false;
    return this.files.walk(dir).some((f) => !hiddenPath(f.slice(dir.length + 1)) && (NOTE_EXT.has(extname(f).toLowerCase()) || extname(f).toLowerCase() === "csv"));
  }

  /** Ordner als Seite, sein Inhalt darunter. */
  private importFolder(dir: string, parent: string, sortKey: string, id = makeRecordID()): string {
    this.put({ kind: "block", data: makeBlock({ id, type: "page", parent, sk: sortKey, text: basename(dir), createdBy: this.userID }, this.now()) });
    this.report.pages += 1;
    this.appendItems(dir, "b:" + id, undefined);
    return id;
  }

  /** Ordner, der selbst eine Seite wird: gewöhnlicher Ordner mit Notizen oder ein Teamspace (feste ID). */
  private folderPage(dir: string, parent: string, sortKey: string): string | undefined {
    const space = this.notionExport ? teamspaceID(this.files, dir) : undefined;
    if (space !== undefined) return this.importFolder(dir, parent, sortKey, this.claim(derivedID(notionUUID(space)!, "teamspace")));
    return this.isPlainFolder(dir) ? this.importFolder(dir, parent, sortKey) : undefined;
  }

  /** Einträge eines Ordners hinter `after` unter `parent` anlegen; gibt den letzten Sortierschlüssel zurück. */
  private appendItems(dir: string, parent: string, after: string | undefined): string | undefined {
    let key = after;
    for (const item of this.topLevelItems(dir)) {
      if (this.consumed.has(item)) continue;
      if (isDir(this.files, item)) {
        const k = keyBetween(key, undefined);
        if (this.folderPage(item, parent, k) !== undefined) key = k;
        else key = this.appendItems(item, parent, key);
        continue;
      }
      key = keyBetween(key, undefined);
      if (extname(item).toLowerCase() === "csv") this.importDatabase(item, parent, key, false);
      else this.importPage(item, parent, key);
    }
    return key;
  }

  /**
   * BSD-661: Pfad aus einem Link so, wie er im Export steht – NFC-Link, NFD-Dateiname (neu gepackt auf dem Mac) oder
   * umgekehrt (wie BSD-656 im HTML-Import). Pfade im Baum, Schlüssel und abgeleitete IDs bleiben, wie sie sind.
   */
  private local(u: string): string {
    return this.files.match(u) ?? u;
  }

  private resolver(dir: string): (target: string) => string | undefined {
    return (target) => {
      if (target.includes("://")) return undefined;
      const decoded = removingPercentEncoding(target);
      if (decoded === undefined) return undefined;
      const u = this.local(joinPath(dir, decoded));
      const direct = this.ids.get(u);
      if (direct !== undefined) return direct;
      if (this.isAttachment(u)) return undefined;
      // HTML-Exporte verlinken Seiten, die Datenbanken wurden („.md“ → „.csv“).
      if (extname(u) === "md") { const id = this.ids.get(this.local(stripExtension(u) + ".csv")); if (id !== undefined) return id; }
      // CSV-Links neuerer Exporte zeigen auf „X.csv“, die Zeilen liegen in „X_all.csv“.
      if (extname(u) === "csv") { const all = this.allCSV(u); if (all !== undefined) return this.ids.get(all); }
      return this.byID(u);
    };
  }

  /** Neuere Exporte schreiben Linkpfade, die es so nicht gibt („@Titel/…“ statt „@Not found/…“): dann zählt die Notion-ID. */
  private byID(u: string): string | undefined {
    const nid = this.notionExport ? this.notionID(u) : undefined;
    if (nid === undefined) return undefined;
    const page = this.byNotionID.get(nid);
    return page !== undefined ? this.ids.get(page) : this.databaseByNotionID.get(nid);
  }

  private importItem(p: string, parent: string, sortKey: string, rootKeys?: string[]): string | undefined {
    if (!this.files.exists(p)) return undefined;
    if (isDir(this.files, p)) {
      // Ein Export-Ordner: seine oberste Ebene unter `parent`.
      let key: string | undefined = sortKey;
      let first: string | undefined;
      for (const item of this.topLevelItems(p)) {
        let k = sortKey;
        if (first !== undefined) { k = keyBetween(key, undefined); rootKeys?.push(k); }
        key = k;
        const id = isDir(this.files, item) ? this.folderPage(item, parent, k) ?? this.importItem(item, parent, k, rootKeys) : this.importItem(item, parent, k);
        if (id !== undefined && first === undefined) first = id;
      }
      return first;
    }
    const ext = extname(p).toLowerCase();
    if (ext === "md" || ext === "markdown" || ext === "txt") return this.importPage(p, parent, sortKey);
    if (ext === "csv") return this.importDatabase(p, parent, sortKey, false);
    if (UNREADABLE[ext] !== undefined && rootKeys !== undefined) { this.warn(`Skipped ${basename(p)}: ${UNREADABLE[ext]}`); return undefined; }
    if (ATTACHMENTS.has(ext)) return undefined; // Anhänge kommen mit der Seite, die sie verwendet
    this.report.warnings.push(`Skipped ${basename(p)} (not a Markdown, CSV, HTML or ZIP file)`);
    return undefined;
  }

  /** .md- und .csv-Dateien eines Ordners („X_all.csv“ vor „X.csv“), dann Ordner ohne passende Seite. */
  private topLevelItems(dir: string): string[] {
    const all = this.files.list(dir).sort((a, b) => comparePaths(basename(a), basename(b)));
    const names = new Set(all.map(basename));
    const out: string[] = [];
    for (const u of all) {
      if (isDir(this.files, u)) continue;
      const ext = extname(u).toLowerCase();
      if (hiddenPath(basename(u)) || this.isAttachment(u) || this.descriptions.has(u)) continue;
      if (ext === "md" || (!this.notionExport && NOTE_EXT.has(ext))) out.push(u);
      if (ext === "csv") {
        const base = basename(stripExtension(u));
        if (!base.endsWith("_all") && names.has((viewCSV(u)?.stem ?? base) + "_all.csv")) continue;
        out.push(u);
      }
    }
    // Ordner ohne ID („Tasks/“) gehören der Datei mit ID daneben („Tasks <id>.md“, „Tasks <id>.csv“).
    const owned = new Set<string>();
    for (const u of all) {
      if (isDir(this.files, u)) continue;
      const ext = extname(u).toLowerCase();
      if (ext !== "md" && ext !== "csv") continue;
      const stem = folderStem(u);
      if (isNotionName(stem)) owned.add(cleanTitle(stem));
    }
    for (const u of all) {
      if (!isDir(this.files, u)) continue;
      const n = basename(u);
      if (hiddenPath(n)) continue;
      if (!names.has(n + ".md") && !names.has(n + ".markdown") && !names.has(n + ".csv") && !names.has(n + "_all.csv") && !owned.has(n) && !this.isAssetFolder(u) && !(this.notionExport && n === "attachments" && this.files.list(u).every(isAttachmentPath))) out.push(u);
    }
    return out;
  }

  private isAssetFolder(u: string): boolean {
    const files = this.files.list(u);
    return files.length > 0 && files.every((f) => !NOTE_EXT.has(extname(f).toLowerCase()) && extname(f).toLowerCase() !== "csv" && !isDir(this.files, f));
  }

  private childFolder(file: string): string | undefined {
    let base = sourceCSV(file)?.container ?? viewCSV(file)?.stem ?? basename(stripExtension(file));
    if (base.endsWith("_all")) base = base.slice(0, -4);
    const dir = joinPath(dirname(file), base);
    if (isDir(this.files, dir)) return dir;
    // Abnahme F3: manche Exporte schreiben den Ordner ohne die Notion-ID („Tasks <id>.csv“ neben „Tasks/“).
    const bare = isNotionName(base) ? joinPath(dirname(file), cleanTitle(base)) : dir;
    if (bare !== dir && isDir(this.files, bare)) return bare;
    // Heißt die Seite der Datenbank anders als die Tabelle, trägt der Ordner den Namen der Seite.
    const page = [...this.descriptions].find(([, d]) => d.csv === file)?.[0];
    return page !== undefined && stripExtension(page) !== stripExtension(file).replace(/_all$/i, "") ? this.childFolder(page) : undefined;
  }

  private asset(src: string, dir: string): { url?: string; asset?: AssetRef } {
    if (src.includes("://")) return { url: src };
    const u = this.local(joinPath(dir, src));
    if (!this.files.isFile(u)) {
      if (this.opts.warnMissingFiles && looksLikeLocalFile(src)) this.warn(`Missing file “${u}” — it isn't in the import`);
      return { url: src };
    }
    this.usedFiles.add(u);
    if (!this.opts.assets) return { url: src };
    try {
      const files = this.files;
      const ref = importAssetFrom(this.opts.assets, { size: files.size(u) ?? 0, load: () => files.read(u) }, basename(u), mimeFor(extname(u)));
      if (!ref) {
        this.warn(`Couldn't read file “${u}”`);
        return { url: src };
      }
      this.report.assets += 1;
      return { asset: ref };
    } catch (e) {
      this.warn(e instanceof AssetRejected ? e.message : `Couldn't copy file ${basename(u)}`);
      return { url: src };
    }
  }

  private warn(w: string) {
    if (!this.report.warnings.includes(w)) this.report.warnings.push(w);
  }

  private putImported(item: MarkdownBlock, parent: string, sortKey: string, nextID: () => string = makeRecordID) {
    const props: BlockProps = { ...item.props };
    if (item.type === "table" && props.tableColumns === undefined) props.tableColumns = 2;
    const id = nextID();
    this.put({ kind: "block", data: makeBlock({ id, type: item.type, parent, sk: sortKey, text: toRichText(item.text), props, createdBy: this.userID }, this.now()) });
    const keys = keysBetween(item.children.length, undefined, undefined);
    item.children.forEach((c, i) => this.putImported(c, "b:" + id, keys[i]!, nextID));
  }

  private importPage(p: string, parent: string, sortKey: string, values: Record<string, PropertyValue> = {}, db?: Database, rowTitle?: string, cells?: ReadonlyMap<string, string>): string | undefined {
    if (this.consumed.has(p)) return undefined;
    // BSD-260 Teil 13: alte Markdown-Dateien sind oft Windows-1252 (oder UTF-16) – vorher fiel die Datei still weg.
    const text = this.files.readStrictText(p) ?? this.legacyText(p);
    if (text === undefined) return undefined;
    this.consumed.add(p);
    if (this.opts.isCancelled?.()) throw new ImportCancelled();
    // Prüfung Pass 37: YAML-Frontmatter (unser Export mit „Frontmatter“, Obsidian & Co.) nicht als Text übernehmen;
    // der Titel daraus zählt (die „# Titel“-Zeile danach fällt dann wie sonst weg).
    const fm = splitFrontmatter(text);
    const raw = fm.yaml !== undefined ? fm.body : text;
    const fmTitle = fm.yaml !== undefined ? yamlTitle(fm.yaml) : undefined;
    const id = this.ids.get(p) ?? makeRecordID();
    const dir = dirname(p);
    // `rowTitle`: Seite einer übersetzten Zeile – Titel steht in der Tabelle, der Inhalt bleibt, wie er ist
    const split = rowTitle !== undefined ? { title: rowTitle, body: raw } : MarkdownImporter.splitTitle(raw);
    let body = split.body;
    if (db && rowTitle === undefined) body = stripPropertyLines(body, db, cells);
    const head = this.notionExport && rowTitle === undefined && this.stable.has(id) ? headLines(body) : [];
    const near = this.resolver(dir);
    // Eigenschaftszeilen, die stehen bleiben (Seite ohne ihre Datenbank im Export: einzeln exportiert, Vorlage; oder
    // eine Zeile, deren Spalte die Tabelle nicht kennt): Notion schreibt eine Relation dort als
    // „Titel (../Ordner/Titel%20<id>.md)“. Das blieb als roher Pfad im Text stehen. Jetzt wird daraus eine Verknüpfung
    // zur Seite, und ohne Ziel im Export bleibt nur der Titel (wie in der CSV-Spalte).
    const found = new Map<string, string>();
    if (rowTitle === undefined) body = linkPropertyLines(body, (path) => {
      const id = near(path) ?? this.resolveBySuffix(path);
      if (id !== undefined) found.set(path, id);
      return id !== undefined;
    });
    if (this.notionExport && !db) body = linkPropertyFiles(body, (path) => this.files.isFile(this.local(joinPath(dir, path))) && isAttachmentPath(this.local(joinPath(dir, path))));
    const importer = new MarkdownImporter({ resolveLink: (target) => found.get(target) ?? near(target), resolveAsset: (src) => this.asset(src, dir) });
    let title = this.notionExport && rowTitle === undefined ? this.titleText(split.title ?? fmTitle ?? cleanTitle(basename(p)), dir) : split.title ?? fmTitle ?? cleanTitle(basename(p));
    const props: BlockProps = {};
    const lead = leadingEmoji(title);
    if (lead && !db && lead[1] !== "") { props.icon = lead[0]; title = lead[1]; }
    this.put({ kind: "block", data: makeBlock({ id, type: "page", parent, sk: sortKey, text: title, props, values, createdBy: this.userID }, this.now()) });
    this.report.pages += 1;
    if (db) this.report.rows += 1;

    const blocks = importer.parse(body);
    const folder = this.childFolder(p);
    const numbered = this.childIDs(id);
    let count = 0;
    const nextID = () => { count += 1; return numbered(); };
    if (this.stable.has(id)) this.complete.push("b:" + id);
    // Einzelne Links auf Dateien im Unterordner werden an Ort und Stelle die Unterseiten selbst.
    const keys = keysBetween(blocks.length, undefined, undefined);
    let lastKey: string | undefined;
    blocks.forEach((b, i) => {
      const k = keys[i]!;
      lastKey = k;
      const target = b.linkTarget;
      const decoded = target !== undefined ? removingPercentEncoding(target) : undefined;
      // Notion schreibt Lesezeichen und Einbettungen als Absatz „[https://…](https://…)“ – wieder ein Lesezeichen.
      if (target !== undefined && /^https?:\/\//i.test(target) && b.children.length === 0 && b.text.map((r) => r.t).join("").trim() === target) {
        this.putImported({ type: "bookmark", text: [], props: { url: target }, children: [] }, "b:" + id, k, nextID);
        return;
      }
      if (target !== undefined && decoded !== undefined && !target.includes("://")) {
        let u = this.local(joinPath(dir, decoded));
        // Pfad stimmt nicht, die Notion-ID schon: eine Unterseite, wenn der Link eine Ebene unter diese Seite zeigt.
        const moved = !this.files.isFile(u) && /^[^/]+\/[^/]+$/.test(decoded) && !decoded.startsWith("..") ? this.byNotionID.get(this.notionID(decoded) ?? "") : undefined;
        if (moved !== undefined && this.notionExport && !this.consumed.has(moved)) { this.importPage(moved, "b:" + id, k); return; }
        const described = this.descriptions.get(u);
        if (described) u = described.csv;
        if (extname(u).toLowerCase() === "md" && !this.files.isFile(u)) {
          const csv = this.local(stripExtension(u) + ".csv");
          if (this.files.isFile(csv)) u = csv;
        }
        const ext = extname(u).toLowerCase();
        // BSD-473: nur Dateien direkt im Unterordner dieser Seite sind ihre Kinder. Ein Link auf eine Seite oder
        // Datenbank anderswo (z. B. oben im Export) bleibt ein Link und wird später zur Erwähnung aufgelöst.
        // Ein Ordner, dessen Name zu keiner Datei passt („A 1-2“ für „A 1/2“), gehört der Seite, die hineinzeigt.
        const own = dirname(u) === folder || (this.notionExport && dirname(dirname(u)) === dir && !this.folderOwners.has(dirname(u)) && !this.isAttachment(u));
        if (ext === "md" && own && this.files.isFile(u) && !this.consumed.has(u)) { this.importPage(u, "b:" + id, k); return; }
        if (ext === "csv" && own) {
          const pick = this.allCSV(u) ?? u;
          if (this.files.isFile(pick) && !this.consumed.has(pick)) { this.importDatabase(pick, "b:" + id, k, !described, viewCSV(u)?.view); return; }
        }
        // Prüfung Pass 37: ein Absatz, der nur auf eine Datei im Import zeigt (so schreibt der Markdown-Export PDF- und
        // Datei-Blöcke), wird wieder ein Datei-Block mit der Datei – vorher blieb ein Link ins Leere.
        const kind = FILE_BLOCK_BY_EXT[ext] ?? (ext !== "" && !["md", "csv", "html", "htm"].includes(ext) ? "file" : undefined) ?? (this.isAttachment(u) ? "file" : undefined);
        if (kind && this.files.isFile(u) && !this.consumed.has(u)) {
          const label = b.text.map((r) => r.t).join("").trim();
          const props: BlockProps = { ...this.asset(decoded, dir) };
          if (label !== "" && label !== basename(u) && label !== decoded && label !== target) props.caption = label;
          this.putImported({ type: kind, text: [], props, children: [] }, "b:" + id, k, nextID);
          return;
        }
      }
      this.putImported(b, "b:" + id, k, nextID);
    });
    // Je Eigenschaft genau ein Absatz, sonst steht nicht fest, welche Nummern der Kopf hat.
    const isLine = (b: MarkdownBlock | undefined, name: string) => b?.type === "text" && b.children.length === 0 && b.linkTarget === undefined && b.text.map((r) => r.t).join("").startsWith(name + ":");
    if (head.length > 0 && head.every(([name], i) => isLine(blocks[i], name)) && !isLine(blocks[head.length], head.at(-1)![0])) {
      const place = this.place(p);
      this.rowHeads.push({ page: id, lines: head.map(([name, value]) => [name, written(value, place)]), blocks: count });
    }
    // Übrige Kinder im Ordner (vom Inhalt nicht verlinkt).
    // Auch Unterordner ohne eigene Seite: ihr Inhalt ging vorher verloren.
    // Teilen sich gleichnamige Seiten den Ordner, erst wenn alle gelesen sind: sonst nähme die erste der zweiten ihre Kinder.
    if (folder !== undefined && !(this.folderOwners.get(folder) ?? []).some((o) => o !== p && !this.consumed.has(o))) lastKey = this.appendItems(folder, "b:" + id, lastKey);
    this.lastKey.set(id, lastKey);
    return id;
  }

  /** Nicht-UTF-8-Text (UTF-16 mit BOM, Windows-1252); Binärdaten → undefined. */
  private legacyText(p: string): string | undefined {
    const d = this.files.read(p);
    return d === undefined ? undefined : decodeTextBytes(d)?.text;
  }

  /** `view`: Name der Ansicht, über die die Seite auf die Datenbank zeigt. */
  private importDatabase(p: string, parent: string, sortKey: string, inline: boolean, view = viewCSV(p)?.view): string | undefined {
    if (this.consumed.has(p)) return undefined;
    // BSD-260 Teil 13: CSV aus Excel unter Windows ist oft Windows-1252 (oder UTF-16) – vorher fiel die Datei still weg.
    const raw = this.files.readStrictText(p) ?? this.legacyText(p);
    if (raw === undefined) return undefined;
    this.consumed.add(p);
    // „X.csv“ neben „X_all.csv“ ist dieselbe Datenbank.
    const base = basename(stripExtension(p));
    if (base.endsWith("_all")) this.consumed.add(joinPath(dirname(p), base.slice(0, -4) + ".csv"));
    const linkedSource = inline ? this.linkedTo.get(this.dbKey(p)) : undefined;
    const sourceDB = linkedSource !== undefined ? this.dbIDs.get(linkedSource) : undefined;
    if (sourceDB !== undefined) return this.importLinkedView(p, parent, sortKey, view, sourceDB);
    let table = decodeCSV(raw);
    // BSD-260 Teil 13: nur eine Spalte mit Komma → anderes Trennzeichen (Semikolon aus deutschem Excel, Tab, |)?
    // Notion-Exporte haben immer Kommas und mehr als eine Spalte; die bleiben unverändert.
    if ((table[0]?.length ?? 0) === 1) {
      const d = sniffDelimiter(raw);
      if (d !== ",") table = parseDelimited(raw, d).rows;
    }
    // Prüfung Pass 37: von unserem Export gegen Formel-Injection geschützte Zellen („'=…“) wieder wie im Original.
    table = table.map((r) => r.map(unguardCSVFormula));
    let header = table[0];
    if (!header || header.length === 0) return undefined;
    let rows = table.slice(1);
    // Übersetzte Exporte anderer Apps (foreign/table.ts): Typangabe im Kopf („Tags\u0000multiSelect“) und eine letzte
    // Spalte mit dem Pfad der Seite je Zeile. In echten CSV-Dateien kommt das Zeichen nicht vor.
    const hints = header.map((h) => (h.includes(HINT) ? h.slice(h.indexOf(HINT) + 1) : undefined));
    let pageOf: (string | undefined)[] | undefined;
    if (hints.some((h) => h !== undefined)) {
      const fileCol = header.indexOf(FILE_COLUMN);
      if (fileCol >= 0) {
        pageOf = rows.map((r) => (r[fileCol] ? joinPath(dirname(p), r[fileCol]!) : undefined));
        rows = rows.map((r) => r.filter((_, i) => i !== fileCol));
        hints.splice(fileCol, 1);
      }
      header = header.filter((_, i) => i !== fileCol).map((h) => (h.includes(HINT) ? h.slice(0, h.indexOf(HINT)) : h));
    }
    const blockID = this.ids.get(p) ?? makeRecordID();
    const now = this.now();
    // BSD-611: Datenbank mit Notion-ID – Eigenschaften, Optionen, Ansicht und Zeilen ohne Datei wie im HTML-Weg.
    const stableDB = this.stable.has(blockID) ? this.dbIDs.get(this.dbKey(p)) : undefined;

    // Zeilenseiten mit Inhalt liegen im Ordner neben der CSV.
    const names = header.map((h) => h), isWhole = listsEveryRow(p), folder = this.childFolder(p);
    const allRowFiles = (folder === undefined ? [] : this.files.list(folder).sort(comparePaths))
      .filter((f) => extname(f).toLowerCase() === "md" && !isDir(this.files, f) && !this.descriptions.has(f) && (this.rowOwner.get(f) ?? p) === p);
    // Eine gefilterte CSV nennt nicht jede Zeile: was die Seiten daneben in einer Spalte haben, muss auch in ihren Typ passen.
    const pageLines = stableDB === undefined || isWhole ? [] : allRowFiles.map((f) => this.propertyLines(f, names));

    const props: PropertySchema[] = [{ id: "title", name: header[0] === "" ? "Name" : header[0]!, type: "title" }];
    header.forEach((name, ci) => {
      if (ci === 0) return;
      const column = rows.map((r) => (ci < r.length ? r[ci]! : ""));
      const hint = hints[ci];
      // Relationsspalten („Titel (Pfad.md), …“) löst resolveRelations auf, auch über Quellen hinweg (#44).
      const relation = hint === undefined && isRelationColumn(column);
      // Abnahme F3: Datei-Eigenschaft – jede Zelle nennt Dateien, die im Export liegen. Vorher blieb der rohe Pfad
      // als Text stehen und die Datei selbst kam nicht mit.
      const filesColumn = hint === undefined && !relation && this.isFilesColumn(column, dirname(p));
      const propName = name === "" ? `Column ${ci}` : name;
      const taken = stableDB !== undefined && props.some((x) => x.name === propName);
      const prop: PropertySchema = { id: stableDB !== undefined && !taken ? derivedID(stableDB, "property", propName) : makeRecordID(), name: propName, type: (relation ? "relation" : filesColumn ? "files" : hint ?? inferCSVType(name, column)) as PropertySchema["type"] };
      const nf = hint !== undefined || relation || filesColumn || prop.type === "number" ? undefined : csvNumberFormat(column);
      if (nf !== undefined) { prop.type = "number"; prop.numberFormat = nf as never; }
      if (hint === undefined && pageLines.some((l) => !fitsGuess(l.get(name) ?? "", name, prop))) { prop.type = "text"; delete prop.numberFormat; }
      if (prop.type === "select" || prop.type === "multiSelect" || prop.type === "status") {
        const options: NonNullable<PropertySchema["options"]> = [];
        for (const v of column) {
          const tokens = prop.type === "multiSelect" ? v.split(",").filter((s) => s.length > 0).map(trimSpaces) : [trimSpaces(v)];
          for (const t of tokens) {
            if (t !== "" && !options.some((o) => o.name === t)) options.push({ id: stableDB !== undefined && !taken ? derivedID(stableDB, propName, t) : makeRecordID(), name: t, color: PALETTE[options.length % PALETTE.length] as never });
          }
        }
        prop.options = options;
        // Abnahme F3: die CSV kennt weder Gruppen noch Farben. Nach dem Namen wie der HTML-Weg („Done“ ist erledigt,
        // „In progress“ läuft) und in Notions Standardfarben – vorher stand jede Option unter „To-do“.
        if (prop.type === "status") {
          const kind = (n: string) => { const l = n.toLowerCase(); if (STATUS_NEGATED.test(l)) return "todo"; return STATUS_DONE.some((k) => l.includes(k)) ? "done" : STATUS_DOING.some((k) => l.includes(k)) && !l.includes("not started") ? "doing" : "todo"; };
          const group = (k: string, name: string, color: string) => ({ id: stableDB !== undefined && !taken ? derivedID(stableDB + propName, k) : makeRecordID(), name, color: color as never, optionIDs: options.filter((o) => kind(o.name) === k).map((o) => o.id) });
          for (const o of options) o.color = ({ todo: "gray", doing: "blue", done: "green" })[kind(o.name)] as never;
          prop.statusGroups = [group("todo", "To-do", "gray"), group("doing", "In progress", "blue"), group("done", "Complete", "green")];
        }
      }
      if (prop.type === "uniqueID") prop.idPrefix = uniqueIDPrefix(column.map(trimSpaces).filter((v) => v !== ""))!;
      props.push(prop);
    });
    // Eine Datenbank ohne Namen heißt in der Datei „Untitled“: dann zählt der Name ihrer Ansicht („Lab Journal“), und
    // ohne einen bleibt sie namenlos wie in Notion (BSD-375), statt „Untitled“ als echten Titel zu bekommen.
    const named = cleanTitle(sourceCSV(p)?.source ?? viewCSV(p)?.stem ?? basename(p));
    const described = [...this.descriptions.values()].find((x) => x.csv === p);
    const title = named === "Untitled" ? view ?? "" : described?.title ?? named;
    const db: Database = { id: this.dbIDs.get(this.dbKey(p)) ?? makeRecordID(), blockID, title, properties: props, createdAt: now, updatedAt: now, stamp: { ...ZERO_STAMP } };
    // BSD-487: neue Zeilen zählen nach der höchsten importierten Unique-ID weiter (wie der Notion-HTML-Import).
    props.forEach((prop, ci) => {
      if (prop.type !== "uniqueID") return;
      const max = Math.max(0, ...rows.map((r) => Number(UNIQUE_ID.exec(trimSpaces(r[ci] ?? ""))?.[2] ?? 0)));
      if (max > 0) db.nextUniqueID = Math.max(db.nextUniqueID ?? 0, max + 1);
    });
    this.put({ kind: "database", data: db });
    if (stableDB !== undefined) this.complete.push("d:" + db.id);
    const tableView: DatabaseView = { id: stableDB !== undefined ? derivedID(blockID, "view") : makeRecordID(), databaseID: db.id, blockID, name: "Table", type: "table", sortKey: keyBetween(undefined, undefined), createdAt: now, updatedAt: now, stamp: { ...ZERO_STAMP } };
    const sorts = (described?.sorts ?? []).flatMap((x) => { const prop = props.find((q) => q.name === x.name); return prop ? [{ propertyID: prop.id, ascending: x.ascending }] : []; });
    if (sorts.length > 0) tableView.sorts = sorts;
    if (described && described.filters.length > 0) this.filteredViews += 1;
    this.put({ kind: "view", data: tableView });
    this.put({ kind: "block", data: makeBlock({ id: blockID, type: inline ? "databaseInline" : "databasePage", parent, sk: sortKey, props: { databaseID: db.id, viewIDs: [tableView.id] }, createdBy: this.userID }, now) });
    this.report.databases += 1;

    const titleAt = (r: readonly string[]) => (this.notionExport ? this.titleText(r[0] ?? "", dirname(p)) : r[0] ?? "");
    const { files: rowFiles, unsure } = matchRowFiles(rows.map((r) => ({ title: titleAt(r), cells: r })), allRowFiles.filter((f) => !this.consumed.has(f)).map((f) => ({
      path: f, name: cleanTitle(basename(f)), heading: this.rowHeading(f), lines: () => this.propertyLines(f, names), text: () => this.files.readStrictText(f) ?? "", place: this.place(f),
    })), { names, kinds: props.map((x) => x.type), place: this.place(p), complete: isWhole });
    if (unsure > 0) this.warn(`${db.title === "" ? "A database" : db.title}: ${unsure} rows have the same title and values that don’t tell their pages apart — compare them`);
    const taken = new Set<string>();
    const near = this.resolver(dirname(p));
    const resolve = (target: string) => near(target) ?? this.resolveBySuffix(target);
    const relCells = new Map<string, { rowID: string; links: RelationLink[] }[]>();
    for (const prop of props) if (prop.type === "relation") { const cells: { rowID: string; links: RelationLink[] }[] = []; relCells.set(prop.id, cells); this.relations.push({ db, prop, cells }); }
    const keys = keysBetween(rows.length, undefined, undefined);
    rows.forEach((r, ri) => {
      const k = keys[ri]!;
      const values: Record<string, PropertyValue> = {};
      const pending: { propID: string; links: RelationLink[] }[] = [];
      const track = (rowID: string) => { this.rowDatabase.set(rowID, db.id); for (const x of pending) relCells.get(x.propID)!.push({ rowID, links: x.links }); };
      props.forEach((prop, ci) => {
        if (ci === 0 || ci >= r.length) return;
        if (prop.type === "relation") {
          const links = parseRelationCell(r[ci]!);
          if (links.length > 0) pending.push({ propID: prop.id, links: links.map((l) => ({ ...l, id: l.path === undefined ? undefined : resolve(l.path) })) });
          return;
        }
        if (prop.type === "files" && hints[ci] === undefined) {
          const files = this.fileCell(r[ci]!, dirname(p));
          if (files.length > 0) values[prop.id] = ev("files", files);
          return;
        }
        const v = parseCSVValue(prop.type === "text" && this.notionExport ? this.titleText(r[ci]!, dirname(p)) : r[ci]!, prop);
        if (v !== undefined) values[prop.id] = v;
      });
      const rowTitle = titleAt(r);
      const own = pageOf?.[ri];
      if (own !== undefined && this.files.isFile(own) && this.importPage(own, "d:" + db.id, k, values, db, rowTitle) !== undefined) return;
      const f = rowFiles.get(ri);
      if (f !== undefined && !this.consumed.has(f)) {
        taken.add(f);
        const pid = this.importPage(f, "d:" + db.id, k, values, db, undefined, new Map(names.map((n, ci) => [n.toLowerCase(), r[ci] ?? ""])));
        if (pid !== undefined) { track(pid); return; }
      }
      const rid = stableDB !== undefined ? this.claim(derivedID(stableDB, "row", String(ri))) : makeRecordID();
      track(rid);
      this.put({ kind: "block", data: makeBlock({ id: rid, type: "page", parent: "d:" + db.id, sk: k, text: rowTitle, values, createdBy: this.userID }, now) });
      this.report.rows += 1;
    });
    // Abnahme F3: Zeilenseiten, die in der CSV nicht vorkommen (die exportierte Ansicht zeigte sie nicht, oder ihr
    // Titel passt zu keiner Zeile), gingen vorher still verloren. Sie werden Zeilen, mit den Werten aus ihren
    // Eigenschaftszeilen.
    let key = keys.at(-1), extra = 0;
    for (const f of allRowFiles) {
      if (taken.has(f) || this.consumed.has(f)) continue;
      const lines = this.propertyLines(f, props.map((x) => x.name));
      const values: Record<string, PropertyValue> = {};
      const pending: { propID: string; links: RelationLink[] }[] = [];
      for (const prop of props) {
        const rawValue = lines.get(prop.name);
        if (prop.type === "title" || rawValue === undefined || rawValue === "") continue;
        if (prop.type === "relation") {
          const near2 = this.resolver(dirname(f));
          const links = parseRelationCell(rawValue).map((l) => ({ ...l, id: l.path === undefined ? undefined : near2(l.path) ?? this.resolveBySuffix(l.path) }));
          if (links.length > 0) pending.push({ propID: prop.id, links });
          continue;
        }
        if (prop.type === "files") {
          const files = this.fileCell(rawValue, dirname(f));
          if (files.length > 0) values[prop.id] = ev("files", files);
          continue;
        }
        if (prop.type === "select" || prop.type === "multiSelect" || prop.type === "status") {
          const tokens = prop.type === "multiSelect" ? rawValue.split(",").filter((x) => x.length > 0).map(trimSpaces) : [trimSpaces(rawValue)];
          for (const t of tokens) {
            if (t === "" || optionNamed(prop, t)) continue;
            const options = (prop.options ??= []);
            const o = { id: stableDB !== undefined ? derivedID(stableDB, prop.name, t) : makeRecordID(), name: t, color: PALETTE[options.length % PALETTE.length] as never };
            options.push(o);
            if (prop.type === "status") prop.statusGroups?.[0]?.optionIDs.push(o.id);
          }
        }
        const v = parseCSVValue(rawValue, prop);
        if (v !== undefined) values[prop.id] = v;
      }
      key = keyBetween(key, undefined);
      const pid = this.importPage(f, "d:" + db.id, key, values, db);
      if (pid === undefined) continue;
      // Die Seite lässt manche gefüllte Spalte weg: eine fehlende heißt nicht, dass sie leer ist.
      const silent = props.filter((x) => x.type !== "title" && !lines.has(x.name)).map((x) => x.id);
      if (stableDB !== undefined && silent.length > 0) this.unnamed.push([pid, silent]);
      this.rowDatabase.set(pid, db.id);
      for (const x of pending) relCells.get(x.propID)!.push({ rowID: pid, links: x.links });
      extra += 1;
    }
    // Nur „X_all.csv“ nennt jede Zeile, und nur, wenn jede Seite daneben zu einer davon gehört (`reimport-clear.ts`).
    if (stableDB !== undefined && isWhole && extra === 0 && unsure === 0 && !this.openTables.has(p)) this.provenLists.push({ database: db.id, rows: decodeCSV(raw, true).length - 1, byID: false });
    if (extra > 0) this.warn(`${db.title === "" ? "A database" : db.title}: ${extra} row page${extra === 1 ? " isn't" : "s aren't"} listed in the CSV of the exported view; ${extra === 1 ? "it is a row" : "they are rows"} all the same`);
    return blockID;
  }

  /** Relationspfade sind relativ zur CSV, aber Ordnernamen weichen je nach Export ab (mit/ohne ID, gekürzt):
   *  dann die einzige .md-Datei mit gleichem Dateinamen (und möglichst gleichem Elternordner). */
  private suffixIndex: Map<string, string[]> | undefined;
  private resolveBySuffix(target: string): string | undefined {
    const decoded = removingPercentEncoding(target);
    if (decoded === undefined) return undefined;
    if (!this.suffixIndex) {
      this.suffixIndex = new Map();
      for (const k of this.ids.keys()) { const b = basename(k); this.suffixIndex.set(b, [...(this.suffixIndex.get(b) ?? []), k]); }
    }
    const hits = this.suffixIndex.get(basename(decoded)) ?? [];
    if (hits.length === 1) return this.ids.get(hits[0]!);
    const tail = decoded.split("/").slice(-2).join("/");
    const exact = hits.filter((h) => h.endsWith("/" + tail) || h === tail);
    return exact.length === 1 ? this.ids.get(exact[0]!) : undefined;
  }

  /** Relationsziel: die Datenbank mit den meisten verknüpften Zeilen (wie der HTML-Import). Ohne auflösbares Ziel
   *  bleibt die Spalte Text – mit den Seitentiteln statt der rohen Export-Pfade. Werte landen direkt in den
   *  schon geschriebenen Records (dieselben Objekte). */
  private resolveRelations() {
    if (this.relations.length === 0) return;
    const blocks = new Map<string, Block>();
    for (const r of this.records) if (r.kind === "block") blocks.set(r.data.id, r.data);
    const set = (rowID: string, propID: string, v: PropertyValue) => { const b = blocks.get(rowID); if (b) b.values = { ...(b.values ?? {}), [propID]: v }; };
    for (const { db, prop, cells } of this.relations) {
      const votes = new Map<string, number>();
      for (const c of cells) for (const l of c.links) {
        const t = l.id === undefined ? undefined : this.rowDatabase.get(l.id);
        if (t !== undefined) votes.set(t, (votes.get(t) ?? 0) + 1);
      }
      let target: [string, number] | undefined;
      for (const [k, v] of votes) if (!target || v > target[1]) target = [k, v];
      if (target) {
        const t = target[0];
        prop.relation = { databaseID: t };
        let missing = 0;
        for (const c of cells) {
          const ids = c.links.map((l) => l.id).filter((id): id is string => id !== undefined && this.rowDatabase.get(id) === t);
          missing += c.links.length - ids.length;
          if (ids.length > 0) set(c.rowID, prop.id, ev("relation", [...new Set(ids)]));
        }
        if (missing > 0) this.warn(`${db.title} → ${prop.name}: ${missing} linked page${missing === 1 ? " wasn't" : "s weren't"} part of this export`);
      } else {
        prop.type = "text";
        prop.description = "Relation in Notion (related pages weren't part of this export).";
        for (const c of cells) set(c.rowID, prop.id, ev("text", c.links.map((l) => l.title).join(", ")));
      }
    }
    this.relations = [];
  }
}

/** Relationsspalte aus Notions „Markdown & CSV“-Export: jede Zelle „Titel (Pfad.md), …“ (Swift-Parität: `inferCSVType`
 *  sagt dazu „text“; aufgelöst wird in `importDatabase` → `resolveRelations`). */
function isRelationColumn(column: string[]): boolean {
  const values = column.map(trimSpaces).filter((v) => v !== "");
  return values.length > 0 && values.every((v) => { const l = parseRelationCell(v); return l.length > 0 && l.every((x) => x.path !== undefined && !mentionInText(x.title, x.path)); });
}

/** „Siehe Untitled (Pfad.md)“: Text mit einer Erwähnung. In einer Relation steht vor dem Pfad nur der Titel der Seite. */
const mentionInText = (title: string, path: string): boolean => /\sUntitled$/.test(title) && !looseTitle(removingPercentEncoding(basename(path)) ?? path).startsWith(looseTitle(title));

interface RelationLink { title: string; path?: string | undefined; id?: string | undefined }

/** Zelle einer Relationsspalte aus Notions „Markdown & CSV“-Export: „Titel (Pfad.md), Titel 2 (Pfad2.md)“.
 *  Pfade sind URL-kodiert (keine Leerzeichen), Titel dürfen Kommas und Klammern enthalten. */
export function parseRelationCell(raw: string): { title: string; path?: string }[] {
  const out: { title: string; path?: string }[] = [];
  const re = /\s*(.*?)\s*\(((?:[^\s()]|\([^\s()]*\))+\.md)\)\s*(?:,|$)/gy;
  let m: RegExpExecArray | null;
  let last = 0;
  while ((m = re.exec(raw)) !== null) {
    if (m[0] === "") break;
    out.push({ title: m[1]!, path: m[2]! });
    last = re.lastIndex;
  }
  const rest = trimSpaces(raw.slice(last));
  if (rest !== "") for (const t of rest.split(",").map(trimSpaces)) if (t !== "") out.push({ title: t });
  return out;
}

/** Namen von Status-Optionen, die „erledigt“ bzw. „läuft“ bedeuten (wie `statusGroups` im HTML-Weg). */
const STATUS_DONE = ["done", "complete", "completed", "erledigt", "fertig", "closed", "shipped", "abgeschlossen"];
const STATUS_DOING = ["progress", "doing", "arbeit", "review", "active", "started"];


/** Notizen im Markdown-Import. */
const NOTE_EXT = new Set(["md", "markdown", "txt"]);
/** Punkt-Dateien und -Ordner (.DS_Store, .git, .obsidian …). */
const hiddenPath = (rel: string) => rel.split("/").some((part) => part.startsWith("."));
/** Schlüssel einer CSV-Datenbank: Pfad ohne Endung und ohne „_all“ (= der Ordner ihrer Zeilenseiten). */
const dbKey = (csv: string) => joinPath(dirname(csv), basename(stripExtension(csv)).replace(/_all$/i, ""));

const GROUPED = /^\D*\d{1,3}(,\d{3})+(\.\d+)?\D*$/;
const DECIMAL_COMMA = /^\D*\d+,\d+\D*$/;
/** Kommas trennen entweder überall Tausender („1,234“) oder überall Nachkommastellen („12,5“). Gemischt ist nicht zu entscheiden. */
function commasAgree(values: string[]): boolean {
  const v = values.filter((x) => x.includes(","));
  return v.every((x) => GROUPED.test(x)) || v.every((x) => DECIMAL_COMMA.test(x) && !GROUPED.test(x));
}
/** Zahl ohne Tausenderkommas; ein Dezimalkomma wird zum Punkt. */
export const plainCommas = (s: string) => (DECIMAL_COMMA.test(s) && !GROUPED.test(s) ? s.replace(",", ".") : s.replaceAll(",", ""));

/** Zahlenformat einer Spalte, deren Werte alle Währung oder Prozent sind („$1,200.00“, „12,5 €“, „50%“). */
function csvNumberFormat(column: string[]): string | undefined {
  const v = column.map(trimSpaces).filter((x) => x !== "");
  if (v.length === 0) return undefined;
  const SYM: [string, string][] = [["R$", "real"], ["CHF", "franc"], ["$", "dollar"], ["€", "euro"], ["£", "pound"], ["¥", "yen"], ["₹", "rupee"], ["₩", "won"], ["₽", "ruble"], ["₺", "lira"]];
  if (!commasAgree(v)) return undefined;
  const num = "-?\\d[\\d,]*(?:\\.\\d+)?";
  if (v.every((x) => new RegExp(`^${num} ?%$`).test(x))) return "percent";
  for (const [sym, f] of SYM) {
    const q = sym.replace(/[$]/g, "\\$");
    if (v.every((x) => new RegExp(`^-?${q} ?${num}$|^${num} ?${q}$`).test(x))) return f;
  }
  return undefined;
}

/** Erstes Zeichen als Icon, wenn es ein Emoji in Emoji-Darstellung ist (Swift `leadingEmoji`). */
export function leadingEmoji(s: string): [string, string] | undefined {
  const c = graphemes(s)[0];
  const scalar = c?.codePointAt(0);
  if (c === undefined || scalar === undefined || !/\p{Emoji_Presentation}/u.test(String.fromCodePoint(scalar))) return undefined;
  return [c, trimSpaces(s.slice(c.length))];
}

/** Zeilenseiten wiederholen ihre Properties als „Name: Wert“ unter dem Titel; mehrzeilige Werte (`cells`: Spalte → Zelle) ganz. */
function stripPropertyLines(body: string, db: Database, cells?: ReadonlyMap<string, string>): string {
  const lines = body.split("\n");
  while (lines.length > 0 && trimSpaces(lines[0]!) === "") lines.shift();
  let n = 0;
  while (n < lines.length) {
    const colon = lines[n]!.indexOf(": ");
    if (colon < 0) break;
    const name = lines[n]!.slice(0, colon).toLowerCase();
    if (!db.properties.some((p) => p.name.toLowerCase() === name)) break;
    n += 1;
    const more = trimSpaces(cells?.get(name) ?? "").split(/\r?\n/).slice(1);
    if (more.length > 0 && more.every((l, i) => looseTitle(l) === looseTitle(lines[n + i] ?? ""))) n += more.length;
  }
  return lines.slice(n).join("\n");
}

/**
 * Eigenschaftszeilen („Name: Wert“) am Anfang einer Seite, die keine Zeile einer importierten Datenbank ist: Verweise
 * der Form „Titel (Pfad.md)“ werden Markdown-Links (der Import macht daraus die Verknüpfung zur Seite). Zeigt der Pfad
 * auf eine Notion-Seite, die nicht im Export liegt, bleibt der Titel ohne Pfad. Alles andere bleibt, wie es ist.
 */
export function linkPropertyLines(body: string, known: (path: string) => boolean): string {
  const lines = body.split("\n");
  let i = 0;
  while (i < lines.length && trimSpaces(lines[i]!) === "") i += 1;
  for (; i < lines.length; i += 1) {
    const l = lines[i]!;
    const colon = l.indexOf(": ");
    // Eine Eigenschaft hat einen kurzen Namen ohne Satzzeichen davor; die erste andere Zeile beendet den Kopf.
    if (colon <= 0 || colon > 80 || /^[#>\-*\d[|`]/.test(l) || trimSpaces(l) === "") break;
    const value = l.slice(colon + 2);
    if (!/\.md\)/.test(value)) continue;
    const links = parseRelationCell(value);
    if (!links.some((x) => x.path !== undefined)) continue;
    let changed = false;
    const parts = links.map((x) => {
      if (x.path === undefined) return x.title;
      // Der Titel einer Erwähnung wird wörtlich übernommen (kein Markdown darin), nur „](“ würde den Link beenden.
      if (!x.title.includes("](") && known(x.path)) { changed = true; return `[${x.title}](${x.path})`; }
      const stem = stripExtension(basename(removingPercentEncoding(x.path) ?? x.path));
      if (isNotionName(stem)) { changed = true; return x.title; }
      return `${x.title} (${x.path})`;
    });
    if (changed) lines[i] = l.slice(0, colon + 2) + parts.join(", ");
  }
  return lines.join("\n");
}

/** Der Absatz „Name: Wert“ am Anfang einer Seite, Zeile für Zeile; leer, wenn eine davon anders aussieht. */
function headLines(body: string): [string, string][] {
  const lines = body.replace(/^\s*\n/, "").split("\n"), end = lines.findIndex((l) => trimSpaces(l) === "");
  const head = (end < 0 ? lines : lines.slice(0, end)).map((l): [string, string] => { const colon = l.indexOf(": "); return [l.slice(0, Math.max(colon, 0)), l.slice(colon + 2)]; });
  return head.every(([name]) => name !== "") ? head : [];
}

/** Titel zum Vergleichen: nur Buchstaben und Ziffern, klein. */
const looseTitle = (t: string) => t.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** Wie viele Werte einer Zeilenseite die ähnlichste der Zeilen `rows` auch hat. */
/** Keine Datei heißt so: die Seite gehört zu keiner Tabelle. */
const NO_TABLE = "";

const sharedValues = (lines: ReadonlyMap<string, string>, header: readonly string[], rows: readonly { cells: readonly string[] }[]) =>
  Math.max(0, ...rows.slice(0, MAX_NAMESAKES).map(({ cells }) => header.filter((n, i) => i > 0 && (cells[i] ?? "") !== "" && lines.get(n) === trimSpaces(cells[i]!)).length));

const isSwiftDouble = (s: string) => parseSwiftDouble(s) !== undefined;

/** Passt dieser Wert in den Typ, den der Import aus den übrigen Werten der Spalte erraten hat? */
function fitsGuess(value: string, name: string, p: PropertySchema): boolean {
  const v = trimSpaces(value);
  if (v === "") return true;
  switch (p.type) {
    case "number": return p.numberFormat !== undefined ? csvNumberFormat([v]) === p.numberFormat : isSwiftDouble(v.replaceAll(",", "")) && commasAgree([v]);
    case "checkbox": case "url": case "email": return inferCSVType(name, [v]) === p.type;
    case "date": return parseDate(v) !== undefined;
    case "uniqueID": return UNIQUE_ID.test(v);
    default: return true;
  }
}

/** Property-Typ einer CSV-Spalte (Swift `NotionImporter.inferType`). */
export function inferCSVType(name: string, column: string[]): string {
  const values = column.map(trimSpaces).filter((v) => v !== "");
  const lname = name.toLowerCase();
  if (lname === "status") return "status";
  if (values.length === 0) return "text";
  if (values.every((v) => v === "Yes" || v === "No")) return "checkbox";
  if (values.every((v) => isSwiftDouble(v.replaceAll(",", ""))) && commasAgree(values)) return "number";
  // BSD-487/543: Unique-ID nur, wenn die Spalte so heißt („ID“, „Task ID“ – Notions Standardname; dann auch mit leeren
  // Zellen) oder mindestens drei Zeilen dicht nummeriert sind. Sonst würde eine Textspalte mit „COVID-19“ oder
  // „JIRA-12, JIRA-40“ eine gesperrte Nummernspalte, die nicht mehr bearbeitbar ist und selbst weiterzählt.
  if (/\bid\b/i.test(name) ? uniqueIDPrefix(values) !== undefined : values.length === column.length && denseUniqueIDs(values)) return "uniqueID";
  if (values.every((v) => parseDate(v) !== undefined)) return "date";
  if (values.every((v) => v.startsWith("http://") || v.startsWith("https://"))) return "url";
  if (values.every((v) => v.includes("@") && v.includes(".") && !v.includes(" "))) return "email";
  if (values.some((v) => v.includes(".md)"))) return "text";
  const tokens = values.flatMap((v) => v.split(",").filter((s) => s.length > 0).map(trimSpaces));
  const unique = new Set(tokens);
  const short = tokens.every((t) => graphemes(t).length <= 40);
  if (short && values.some((v) => v.includes(", ")) && (unique.size < tokens.length || lname.includes("tag"))) return "multiSelect";
  if (short && unique.size <= Math.max(1, Math.floor(values.length / 2)) && values.length >= 2) return "select";
  if (lname.includes("tag") && short) return "multiSelect";
  return "text";
}

const UNIQUE_ID = /^([A-Za-z][A-Za-z0-9_]*)-(\d+)$/;

/** BSD-543: ohne „ID“ im Namen: mindestens 3 Werte mit gemeinsamem Präfix, Nummern dicht (Spanne ≤ doppelte Anzahl). */
function denseUniqueIDs(values: string[]): boolean {
  if (values.length < 3 || uniqueIDPrefix(values) === undefined) return false;
  const nums = values.map((v) => Number(UNIQUE_ID.exec(v)![2]));
  return Math.max(...nums) - Math.min(...nums) + 1 <= 2 * values.length;
}

/** BSD-487: Präfix einer Unique-ID-Spalte („TASK-1“, „TASK-2“ …) – alle Werte mit demselben Präfix, keine Nummer doppelt.
 *  So schreiben unser Markdown-Export und Notions CSV-Export die Eigenschaft; sonst `undefined`. */
export function uniqueIDPrefix(values: string[]): string | undefined {
  let prefix: string | undefined;
  const seen = new Set<number>();
  for (const v of values) {
    const m = UNIQUE_ID.exec(v);
    if (!m) return undefined;
    if (prefix !== undefined && m[1] !== prefix) return undefined;
    prefix = m[1]!;
    const n = Number(m[2]);
    if (seen.has(n)) return undefined;
    seen.add(n);
  }
  return prefix;
}

const optionNamed = (p: PropertySchema, name: string) => p.options?.find((o) => o.name === name) ?? p.options?.find((o) => o.name.toLowerCase() === name.toLowerCase());
const ev = (kind: string, v: unknown): PropertyValue => ({ [kind]: { _0: v } }) as PropertyValue;

/** Wert einer CSV-Zelle (Swift `NotionImporter.parseValue`). */
export function parseCSVValue(raw: string, p: PropertySchema): PropertyValue | undefined {
  const s = trimSpaces(raw);
  if (s === "") return p.type === "checkbox" ? ev("checkbox", false) : undefined;
  switch (p.type) {
    case "number": {
      const n = p.numberFormat !== undefined && p.numberFormat !== "number" ? parseNotionNumber(plainCommas(s.replace(/[^\d.,%eE+-]/g, ""))) : parseSwiftDouble(plainCommas(s));
      return n === undefined ? undefined : ev("number", n);
    }
    case "checkbox": return ev("checkbox", s === "Yes");
    case "date": { const d = parseDate(s); return d ? ev("date", d) : undefined; }
    case "url": return ev("url", s);
    case "email": return ev("email", s);
    case "uniqueID": { const m = UNIQUE_ID.exec(s); return m ? ev("uniqueID", Number(m[2])) : undefined; }
    case "select": case "status": { const o = optionNamed(p, s); return o ? ev(p.type, o.id) : undefined; }
    case "multiSelect": {
      const ids = s.split(",").filter((x) => x.length > 0).map((x) => optionNamed(p, trimSpaces(x))?.id).filter((x): x is string => x !== undefined);
      return ids.length === 0 ? undefined : ev("multiSelect", ids);
    }
    default: return ev("text", s);
  }
}

export type { Block };

/** `title:` aus YAML-Frontmatter (einfacher Wert oder in Anführungszeichen, wie unser Export ihn schreibt). */
function yamlTitle(yaml: string): string | undefined {
  const m = /^title:[ \t]*(.*)$/m.exec(yaml);
  if (!m) return undefined;
  const v = m[1]!.trim();
  if (v.startsWith('"')) { try { return JSON.parse(v) as string; } catch { return v.slice(1, -1); } }
  if (v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replaceAll("''", "'");
  return v === "" ? undefined : v;
}
