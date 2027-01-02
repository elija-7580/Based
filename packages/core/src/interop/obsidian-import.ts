// BSD-260 Teil 1: Obsidian-Vault importieren (Ordner oder ZIP mit `.obsidian/`). Rein, ohne DOM.
// - Ordner → Seiten (eine Notiz mit dem Namen des Ordners wird dessen Seite: „Folder Note“), Notizen → Seiten;
//   Titel = Dateiname (wie in Obsidian); eine erste „# Titel“-Zeile mit demselben Namen fällt weg.
// - [[Wikilinks]] (mit |Alias, #Überschrift, ^Block, Pfad) → Erwähnungen; Auflösung wie Obsidian: Pfad, sonst Name
//   im selben Ordner, sonst kürzester Pfad; `aliases` aus dem Frontmatter zählen mit. Unaufgelöst: Text bleibt.
// - ![[Einbettungen]]: Bilder, PDF, Audio, Video, andere Dateien als Datei-Blöcke (Datei in den Speicher); eingebettete
//   Notizen als Erwähnung. Standard-Markdown-Links und -Bilder auf Vault-Dateien ebenso.
// - Frontmatter (YAML) bleibt erhalten: als „Properties“-Codeblock (yaml) oben auf der Seite – Seiten außerhalb von
//   Datenbanken haben in Based keine Properties.
// - %%Kommentare%% und ^Block-IDs fallen weg; Callouts (> [!note]) liest der Markdown-Parser.
// - .obsidian/, .trash/ und Punkt-Dateien werden übersprungen.
// - BSD-566: Obsidian Canvas (.canvas) und Excalidraw-Zeichnungen (….excalidraw.md, .excalidraw) werden Boards.
import type { BlockProps, WireRecord } from "../model/records.js";
import { keyBetween, keysBetween } from "../sortkeys.js";
import { AssetRejected, emptyReport, importAssetFrom, makeBlock, makeRecordID, mimeFor, type AssetRef, type AssetSink, type ImportReport } from "./builder.js";
import { basename, comparePaths, dirname, extname, joinPath, normalizePath, stripExtension, type ImportFiles } from "./files.js";
import { trimSpaces } from "./html.js";
import { MarkdownImporter, type MarkdownBlock } from "./markdown.js";
import { PLAIN, toRichText } from "./runs.js";
import { ImportCancelled } from "./zip.js";
import { bundleTitle, highlightToMark, isBearExport, isBundleDir, isNoteFile } from "./bear.js";
import { canvasToBoard, excalidrawToBoard, isBoardFileName, isExcalidrawMarkdown, readExcalidraw, type BoardFileRef, type BoardImportContext } from "./board-import.js";
import { boardObjectToBlock, BOARD_FORMAT } from "../whiteboard/records.js";
import type { WBObject } from "../whiteboard/model.js";
import { isLogseqGraph, logseqBlockIDs, logseqSkip, logseqTitle, logseqToMarkdown } from "./logseq.js";

export interface ObsidianImportOptions {
  assets?: AssetSink | undefined;
  now?: (() => number) | undefined;
  userID?: string | null | undefined;
  isCancelled?: (() => boolean) | undefined;
  progress?: ((fraction: number) => void) | undefined;
  /** Bezeichnung im Bericht, wenn der Baum aus einer anderen App übersetzt wurde („Roam Research graph“). */
  label?: string | undefined;
  /** Seitentitel je Datei (Pfad relativ zum Vault), wo der Dateiname den Titel nicht tragen kann. */
  titles?: Map<string, string> | undefined;
}

const IMAGE = new Set(["png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "svg", "heic"]);
const VIDEO = new Set(["mp4", "m4v", "mov", "webm", "ogv", "mkv"]);
const AUDIO = new Set(["mp3", "m4a", "wav", "ogg", "flac", "aac", "webm", "3gp"]);
const NOTE_LINK = "obsidian-note:";
const ASSET_LINK = "obsidian-file:";

const hidden = (p: string) => p.split("/").some((s) => s.startsWith("."));

/** Liegt unter `path` ein Obsidian-Vault? Gibt den Vault-Ordner zurück (der Ordner mit `.obsidian/`, sonst `path`, wenn
 *  seine Notizen [[Wikilinks]] enthalten). */
export function findObsidianVault(files: ImportFiles, path: string): string | undefined {
  const root = normalizePath(path);
  // BSD-260 Teil 8: Logseq-Graph (pages/ + journals/ oder logseq/config.edn) – auch ohne [[Links]]
  if (isLogseqGraph(files, root)) return root;
  // BSD-260 Teil 9: Bear-Export mit TextBundles – auch ohne [[Links]]
  if (isBearExport(files, root)) return root;
  const graphs = files.walk(root).filter((f) => f.endsWith("/logseq/config.edn")).map((f) => f.slice(0, -"/logseq/config.edn".length)).sort((a, b) => a.length - b.length);
  if (graphs[0] !== undefined) return graphs[0];
  let best: string | undefined;
  for (const f of files.walk(root)) {
    const i = f.split("/").indexOf(".obsidian");
    if (i < 0) continue;
    const vault = f.split("/").slice(0, i).join("/");
    if (best === undefined || vault.length < best.length) best = vault;
  }
  if (best === undefined && (files.isDirectory(joinPath(root, ".obsidian")))) best = root;
  if (best !== undefined) return best;
  // Ohne `.obsidian/` (Browser lassen Punkt-Ordner beim Ordner-Wählen oft weg; Logseq/Foam): Markdown mit [[Wikilinks]]
  // und kein HTML-Export.
  const all = files.walk(root).filter((f) => !hidden(f));
  if (all.some((f) => ["html", "htm"].includes(extname(f).toLowerCase()))) return undefined;
  // Die [[…]] in einer Zeichnung nennen ihre Bilder, sie machen den Ordner nicht zum Vault.
  const md = all.filter((f) => extname(f).toLowerCase() === "md" && !isBoardFileName(f)).slice(0, 200);
  return md.some((f) => /!?\[\[[^\]\n]+\]\]/.test(files.readText(f) ?? "")) ? root : undefined;
}

/** Einfaches YAML-Frontmatter abtrennen (`---` … `---` am Anfang). */
export function splitFrontmatter(md: string): { yaml: string | undefined; body: string } {
  const text = md.replace(/^\uFEFF/, "").replaceAll("\r\n", "\n");
  if (!text.startsWith("---\n")) return { yaml: undefined, body: text };
  const end = text.indexOf("\n---", 3);
  if (end < 0) return { yaml: undefined, body: text };
  const after = text.indexOf("\n", end + 4);
  const closing = text.slice(end + 1, after < 0 ? undefined : after);
  if (trimSpaces(closing) !== "---") return { yaml: undefined, body: text };
  return { yaml: text.slice(4, end), body: after < 0 ? "" : text.slice(after + 1) };
}

/** `aliases` (Liste oder Einzelwert) aus einfachem YAML. */
export function yamlList(yaml: string, key: string): string[] {
  const lines = yaml.split("\n");
  const out: string[] = [];
  const unquote = (s: string) => trimSpaces(s).replace(/^["']|["']$/g, "");
  for (let i = 0; i < lines.length; i++) {
    const m = new RegExp(`^${key}\\s*:\\s*(.*)$`, "i").exec(lines[i]!);
    if (!m) continue;
    const v = trimSpaces(m[1]!);
    if (v.startsWith("[") && v.endsWith("]")) return v.slice(1, -1).split(",").map(unquote).filter((s) => s !== "");
    if (v !== "") return [unquote(v)];
    for (let j = i + 1; j < lines.length; j++) {
      const item = /^\s*-\s+(.*)$/.exec(lines[j]!);
      if (!item) break;
      out.push(unquote(item[1]!));
    }
    return out.filter((s) => s !== "");
  }
  return out;
}

/** Ein Ziel wie `Folder/Note#Heading|Alias` zerlegen. */
export function parseWikiTarget(inner: string): { target: string; alias: string | undefined; heading: string | undefined } {
  const bar = inner.indexOf("|");
  const head = bar < 0 ? inner : inner.slice(0, bar);
  const alias = bar < 0 ? undefined : trimSpaces(inner.slice(bar + 1));
  const hash = head.indexOf("#");
  const target = trimSpaces(hash < 0 ? head : head.slice(0, hash));
  const heading = hash < 0 ? undefined : trimSpaces(head.slice(hash + 1).replace(/^\^/, ""));
  return { target, alias: alias === "" ? undefined : alias, heading: heading === "" ? undefined : heading };
}

const INLINE_CODE = "`+[^`]*`+";

/** Text außerhalb von Inline-Code bearbeiten (`code` bleibt unberührt). */
function outsideCode(line: string, f: (s: string) => string): string {
  const parts = line.split(new RegExp(`(${INLINE_CODE})`));
  return parts.map((p, i) => (i % 2 === 1 ? p : f(p))).join("");
}

/** Stelle, an der ein `%%Kommentar` aufgeht, oder -1; `%%` in Inline-Code ist Text. */
function commentStart(line: string): number {
  for (const m of line.matchAll(new RegExp(`${INLINE_CODE}|%%`, "g"))) if (m[0] === "%%") return m.index;
  return -1;
}

/**
 * Eingebettete Dateien stehen nach `rewriteLinks` auf eigenen Zeilen (ein Bild ist ein eigener Block). In einem
 * Listenpunkt oder eingerückten Text zerriss das die Liste: leerer Punkt, Bild auf oberster Ebene. Hier bekommen die
 * Zeilen ihre Einrückung zurück – ein Punkt, der nur aus der Datei besteht, wird die Datei an seiner Stelle; Text mit
 * Datei behält den Punkt, die Datei folgt als Kind.
 */
function placeEmbeds(line: string): string[] {
  if (!line.includes("\n")) return [line];
  const parts = line.split("\n");
  const first = parts[0]!;
  const m = /^(\s*)((?:[-*+]|\d+[.)])\s+(?:\[[^\]]\]\s+)?)?(.*)$/.exec(first)!;
  const indent = m[1]!, marker = m[2] ?? "", head = m[3]!;
  if (indent === "" && marker === "") return parts;
  const rest = parts.slice(1).map((l) => l.trim()).filter((l) => l !== "");
  const out: string[] = [];
  if (head.trim() !== "") {
    out.push(indent + marker + head);
    const child = indent + (marker === "" ? "" : "    ");
    for (const r of rest) out.push(child + r);
  } else {
    for (const r of rest) out.push(indent + r);
  }
  return out;
}

export class ObsidianImporter {
  private records: WireRecord[] = [];
  private report = emptyReport();
  private readonly now: () => number;
  private readonly userID: string | null;
  /** Notiz-Pfad (ohne .md, klein) und Name/Alias (klein) → Notiz-Pfade. */
  private byPath = new Map<string, string>();
  private byName = new Map<string, string[]>();
  /** Datei-Name (klein) → Pfade (Anhänge). */
  private filesByName = new Map<string, string[]>();
  private ids = new Map<string, string>();
  private assetCache = new Map<string, AssetRef>();
  private folderNotes = new Set<string>();
  /** BSD-260 Teil 8: Logseq-Graph (Eigenheiten werden vor dem Lesen übersetzt). */
  private readonly logseq: boolean;
  /** BSD-260 Teil 9: Bear-Export (TextBundles, `::Hervorheben::`). */
  private readonly bear: boolean;
  private logseqBlocks: Map<string, string> | undefined;
  private done = 0;
  private total = 1;

  constructor(private readonly files: ImportFiles, private readonly vault: string, private readonly opts: ObsidianImportOptions = {}) {
    this.now = opts.now ?? (() => (Date.now() - 978_307_200_000) / 1000);
    this.userID = opts.userID === undefined ? "me" : opts.userID;
    this.logseq = isLogseqGraph(files, vault);
    this.bear = !this.logseq && isBearExport(files, vault);
  }

  /** Inhalt einer Notiz (Logseq: übersetzt). */
  private text(p: string): string {
    const raw = this.files.readText(p) ?? "";
    if (!this.logseq) return raw;
    if (!this.logseqBlocks) {
      this.logseqBlocks = new Map();
      for (const q of this.ids.keys()) logseqBlockIDs(this.files.readText(q) ?? "", this.logseqBlocks);
    }
    return logseqToMarkdown(raw, this.logseqBlocks);
  }

  private title(p: string): string {
    const given = this.opts.titles?.get(this.rel(p));
    if (given !== undefined) return given;
    if (isBundleDir(dirname(p))) return bundleTitle(p);
    if (this.isBoardFile(p)) return basename(stripExtension(p)).replace(/\.excalidraw$/i, "");
    return this.logseq ? logseqTitle(this.rel(p)) : basename(stripExtension(p));
  }

  private skipped(p: string): boolean {
    const rel = this.rel(p);
    return hidden(rel) || (this.logseq && logseqSkip(rel));
  }

  /** Excalidraw-Zeichnung des Obsidian-Plugins („….excalidraw.md“ bzw. Frontmatter `excalidraw-plugin`): der Inhalt
   *  ist gepacktes JSON – als Seite wäre das Zeichensalat. Wird ein Board (BSD-566). */
  private drawings = new Map<string, boolean>();
  private isDrawing(p: string): boolean {
    if (extname(p).toLowerCase() !== "md") return false;
    let d = this.drawings.get(p);
    if (d === undefined) {
      d = isExcalidrawMarkdown(p, (this.files.readText(p) ?? "").slice(0, 600));
      this.drawings.set(p, d);
    }
    return d;
  }

  /** Wird die Datei ein Board? (Canvas, Excalidraw-Datei oder -Notiz; BSD-566) */
  private isBoardFile(p: string): boolean {
    const ext = extname(p).toLowerCase();
    return ext === "canvas" || ext === "excalidraw" || this.isDrawing(p);
  }

  private rel(p: string): string {
    return this.vault === "" ? p : p.slice(this.vault.length + 1);
  }

  private index() {
    const all = this.files.walk(this.vault).filter((p) => !this.skipped(p));
    for (const p of all) {
      const ext = extname(p).toLowerCase();
      if (ext === "canvas" || ext === "excalidraw") {
        // Boards: verlinkt werden sie mit Endung ([[Board.canvas]]).
        this.ids.set(p, makeRecordID());
        const n = basename(p).toLowerCase();
        this.byName.set(n, [...(this.byName.get(n) ?? []), p]);
      } else if (ext === "md" || isNoteFile(p)) {
        const id = makeRecordID();
        this.ids.set(p, id);
        this.byPath.set(stripExtension(this.rel(isBundleDir(dirname(p)) ? dirname(p) : p)).toLowerCase(), p);
        const name = (isBundleDir(dirname(p)) ? bundleTitle(p) : basename(stripExtension(p))).toLowerCase();
        this.byName.set(name, [...(this.byName.get(name) ?? []), p]);
        const shown = this.title(p).toLowerCase();
        if (shown !== name) this.byName.set(shown, [...(this.byName.get(shown) ?? []), p]);
        const fm = splitFrontmatter(this.logseq ? logseqToMarkdown(this.files.readText(p) ?? "") : this.files.readText(p) ?? "").yaml;
        if (fm) for (const a of [...yamlList(fm, "aliases"), ...yamlList(fm, "alias")]) {
          const k = a.toLowerCase();
          this.byName.set(k, [...(this.byName.get(k) ?? []), p]);
        }
      } else {
        const n = basename(p).toLowerCase();
        this.filesByName.set(n, [...(this.filesByName.get(n) ?? []), p]);
      }
    }
    this.total = Math.max(1, this.ids.size);
  }

  /** Obsidian-Auflösung: Pfad (relativ zum Vault oder zur Notiz), sonst Name – gleicher Ordner, dann kürzester Pfad. */
  private pick(candidates: string[] | undefined, from: string): string | undefined {
    if (!candidates || candidates.length === 0) return undefined;
    const same = candidates.find((c) => dirname(c) === dirname(from));
    if (same) return same;
    return [...candidates].sort((a, b) => a.split("/").length - b.split("/").length || comparePaths(a, b))[0];
  }

  resolveNote(target: string, from: string): string | undefined {
    const t = target.replace(/\.md$/i, "");
    if (t === "") return undefined;
    if (t.includes("/")) {
      const viaVault = this.byPath.get(normalizePath(t).toLowerCase());
      if (viaVault) return viaVault;
      const relative = normalizePath(joinPath(dirname(from), t));
      const viaRelative = this.byPath.get(stripExtension(this.rel(relative + ".md")).toLowerCase());
      // Logseq: „/“ ist ein Namensraum im Seitennamen (Datei A___B.md), kein Ordner
      return viaRelative ?? (this.logseq ? this.pick(this.byName.get(t.toLowerCase()), from) : undefined);
    }
    return this.pick(this.byName.get(t.toLowerCase()), from);
  }

  resolveFile(target: string, from: string): string | undefined {
    if (target.includes("/")) {
      for (const c of [joinPath(this.vault, target), joinPath(dirname(from), target)]) {
        const n = normalizePath(c);
        if (this.files.isFile(n)) return n;
      }
    }
    return this.pick(this.filesByName.get(basename(target).toLowerCase()), from);
  }

  /** Wikilinks, Einbettungen, Kommentare, Block-IDs → Standard-Markdown mit internen Zielen. */
  rewrite(body: string, from: string): string {
    const out: string[] = [];
    let fence: string | undefined;
    let inComment = false;
    for (const raw of body.split("\n")) {
      const f = /^\s*(```+|~~~+)/.exec(raw)?.[1];
      if (fence !== undefined) {
        out.push(raw);
        if (f !== undefined && f[0] === fence[0] && f.length >= fence.length) fence = undefined;
        continue;
      }
      if (f !== undefined && !inComment) { fence = f; out.push(raw); continue; }
      // %%Kommentare%% (auch über mehrere Zeilen)
      let line = "";
      let rest = raw;
      while (rest !== "") {
        const i = inComment ? rest.indexOf("%%") : commentStart(rest);
        if (i < 0) { if (!inComment) line += rest; break; }
        if (!inComment) line += rest.slice(0, i);
        inComment = !inComment;
        rest = rest.slice(i + 2);
      }
      if (inComment && line.trim() === "") continue;
      line = line.replace(/\s+\^[A-Za-z0-9-]+\s*$/, "");
      const rewritten = outsideCode(line, (s) => highlightToMark(this.rewriteLinks(s, from), this.bear));
      out.push(...placeEmbeds(rewritten));
    }
    return out.join("\n");
  }

  private rewriteLinks(s: string, from: string): string {
    const enc = (p: string) => encodeURIComponent(p);
    s = s.replace(/(!?)\[\[([^\]\n]+)\]\]/g, (_m, bang: string, inner: string) => {
      const { target, alias, heading } = parseWikiTarget(inner);
      const label = (alias && !/^\d+(x\d+)?$/.test(alias) ? alias : undefined) ?? (target === "" ? heading ?? "" : basename(target) + (heading && !bang ? ` › ${heading}` : ""));
      const ext = extname(target).toLowerCase();
      if (bang && ext !== "" && ext !== "md") {
        const file = this.resolveFile(target, from);
        if (file) return `\n![${basename(file)}](${ASSET_LINK}${enc(file)})\n`;
        this.warn(`Missing file “${target}” embedded in ${basename(from)}`);
        return label;
      }
      const note = target === "" ? undefined : this.resolveNote(target, from);
      if (note) return `[${label.replaceAll("]", "\\]")}](${NOTE_LINK}${enc(note)})`;
      return label;
    });
    // Standard-Markdown auf Vault-Dateien: ![](Anhang.png), [Text](Notiz.md)
    s = s.replace(/(!?)\[([^\]\n]*)\]\(([^)\n]+)\)/g, (m, bang: string, text: string, href: string) => {
      if (href.includes("://") || href.startsWith(NOTE_LINK) || href.startsWith(ASSET_LINK) || href.startsWith("#") || href.startsWith("mailto:")) return m;
      let target: string;
      try { target = decodeURIComponent(href.replace(/^<|>$/g, "")); } catch { target = href; }
      const ext = extname(target.split("#")[0]!).toLowerCase();
      if (ext === "md" || ext === "") {
        const note = this.resolveNote(target.split("#")[0]!, from);
        return note ? `[${text}](${NOTE_LINK}${enc(note)})` : m;
      }
      const file = this.resolveFile(target, from);
      if (!file) return m;
      return bang ? `\n![${text}](${ASSET_LINK}${enc(file)})\n` : `\n![${text || basename(file)}](${ASSET_LINK}${enc(file)})\n`;
    });
    return s;
  }

  private warn(w: string) {
    if (!this.report.warnings.includes(w)) this.report.warnings.push(w);
  }

  /** Bild, das in der Zeichnung selbst steckt; dasselbe Bild zweimal auf dem Board ist eine Datei. */
  private embeddedImage(key: string, name: string, mime: string, data: Uint8Array): BoardFileRef | undefined {
    let asset = this.assetCache.get(key);
    if (!asset && this.opts.assets) {
      try {
        asset = importAssetFrom(this.opts.assets, { size: data.length, load: () => data }, name, mime);
      } catch (e) {
        this.warn(e instanceof AssetRejected ? e.message : `Couldn't copy file ${name}`);
      }
      if (asset) {
        this.assetCache.set(key, asset);
        this.report.assets += 1;
      }
    }
    return asset ? { ref: "based-asset:" + asset.id, name: asset.name, mime, size: asset.size ?? data.length } : undefined;
  }

  private asset(path: string): { url?: string; asset?: AssetRef } {
    const cached = this.assetCache.get(path);
    if (cached) return { asset: cached };
    if (!this.opts.assets) return { url: basename(path) };
    try {
      const files = this.files;
      const ref = importAssetFrom(this.opts.assets, { size: files.size(path) ?? 0, load: () => files.read(path) }, basename(path), mimeFor(extname(path)));
      if (!ref) { this.warn(`Couldn't read file “${this.rel(path)}”`); return { url: basename(path) }; }
      this.assetCache.set(path, ref);
      this.report.assets += 1;
      return { asset: ref };
    } catch (e) {
      this.warn(e instanceof AssetRejected ? e.message : `Couldn't copy file ${basename(path)}`);
      return { url: basename(path) };
    }
  }

  private put(r: WireRecord) { this.records.push(r); }

  private putBlock(item: MarkdownBlock, parent: string, sk: string) {
    const props: BlockProps = { ...item.props };
    let type = item.type;
    if (type === "image") {
      // ![[datei.pdf]] kommt als Bild aus dem Parser: Art nach der Endung.
      const ext = extname(props.asset?.name ?? props.url ?? "").toLowerCase();
      if (ext === "pdf") type = "pdf";
      else if (VIDEO.has(ext) && !AUDIO.has(ext)) type = "video";
      else if (AUDIO.has(ext)) type = "audio";
      else if (ext !== "" && !IMAGE.has(ext)) type = "file";
    }
    if (type === "table" && props.tableColumns === undefined) props.tableColumns = 2;
    const id = makeRecordID();
    this.put({ kind: "block", data: makeBlock({ id, type, parent, sk, text: toRichText(item.text), props, createdBy: this.userID }, this.now()) });
    const keys = keysBetween(item.children.length, undefined, undefined);
    item.children.forEach((c, i) => this.putBlock(c, "b:" + id, keys[i]!));
  }

  /** Notiz als Seite; `extra` = Kinder nach dem Inhalt (Ordner-Inhalt bei Folder Notes). */
  private note(p: string, parent: string, sk: string, id: string = this.ids.get(p) ?? makeRecordID(), children?: () => void): string {
    if (this.opts.isCancelled?.()) throw new ImportCancelled();
    if (this.isBoardFile(p)) { this.board(p, parent, sk, id); children?.(); return id; }
    const raw = this.text(p);
    const { yaml, body: afterYaml } = splitFrontmatter(raw);
    const title = this.title(p);
    let body = afterYaml;
    const split = MarkdownImporter.splitTitle(body);
    if (split.title !== undefined && split.title.toLowerCase() === title.toLowerCase()) body = split.body;
    const importer = new MarkdownImporter({
      resolveLink: (target) => (target.startsWith(NOTE_LINK) ? this.ids.get(decodeURIComponent(target.slice(NOTE_LINK.length))) : undefined),
      resolveAsset: (src) => (src.startsWith(ASSET_LINK) ? this.asset(decodeURIComponent(src.slice(ASSET_LINK.length))) : { url: src }),
    });
    const blocks = importer.parse(this.rewrite(body, p));
    if (yaml !== undefined && trimSpaces(yaml) !== "") blocks.unshift({ type: "code", text: [{ t: yaml.replace(/\n+$/, ""), m: PLAIN }], props: { language: "yaml" }, children: [] });
    this.put({ kind: "block", data: makeBlock({ id, type: "page", parent, sk, text: title, createdBy: this.userID }, this.now()) });
    this.report.pages += 1;
    const keys = keysBetween(blocks.length, undefined, undefined);
    blocks.forEach((b, i) => this.putBlock(b, "b:" + id, keys[i]!));
    this.done += 1;
    this.opts.progress?.(Math.min(1, this.done / this.total));
    children?.();
    return id;
  }

  /** BSD-566: Canvas bzw. Excalidraw-Zeichnung als Board-Seite; Karten für Notizen verweisen auf deren Seiten. */
  private board(p: string, parent: string, sk: string, id: string) {
    const title = this.title(p);
    const label = this.rel(p);
    const images = new Map<string, string>();
    const ctx: BoardImportContext = {
      image: (imageID, mime, data) => {
        const ext = mime.slice("image/".length).replace("svg+xml", "svg").replace("jpeg", "jpg");
        const name = images.get(imageID) ?? `${title} image ${images.size + 1}.${ext}`;
        images.set(imageID, name);
        return this.embeddedImage(`${p}#${imageID}`, name, mime, data);
      },
      newID: () => makeRecordID(),
      warn: (m) => this.warn(m),
      page: (target) => {
        const direct = normalizePath(joinPath(this.vault, target));
        const note = this.ids.has(direct) ? direct : this.resolveNote(target, p);
        const pid = note ? this.ids.get(note) : undefined;
        return note && pid ? { id: pid, title: this.title(note) } : undefined;
      },
      file: (target) => {
        const f = this.resolveFile(target, p);
        const a = f ? this.asset(f).asset : undefined;
        return f && a ? { ref: "based-asset:" + a.id, name: a.name, mime: a.mime ?? mimeFor(extname(f)) ?? "application/octet-stream", size: a.size ?? this.files.size(f) ?? 0 } : undefined;
      },
    };
    let objs: WBObject[] = [];
    try {
      const text = this.files.readText(p) ?? "";
      objs = extname(p).toLowerCase() === "canvas" ? canvasToBoard(text, ctx, label) : excalidrawToBoard(readExcalidraw(text), ctx, label);
    } catch {
      this.warn(`Couldn't read the drawing in ${label} – imported as an empty board`);
    }
    const now = this.now();
    this.put({ kind: "block", data: makeBlock({ id, type: "page", parent, sk, text: title, props: { board: { v: BOARD_FORMAT } } as BlockProps, createdBy: this.userID }, now) });
    this.report.pages += 1;
    const byID = new Map(objs.map((o) => [o.id, o]));
    for (const o of objs) {
      const b = boardObjectToBlock(o, id, now, undefined, byID);
      this.put({ kind: "block", data: makeBlock({ id: b.id, type: b.type, parent: b.parent, sk: b.sk, ...(b.text !== undefined ? { text: b.text } : {}), ...(b.props ? { props: b.props } : {}), createdBy: this.userID }, now) });
    }
    this.done += 1;
    this.opts.progress?.(Math.min(1, this.done / this.total));
  }

  /** Ordner als Seite: Unterordner und Notizen (Ordner zuerst, dann Notizen, je nach Name). */
  private folder(dir: string, parent: string, sk: string, title: string): string {
    const entries = this.files.list(dir).filter((p) => !this.skipped(p) && !(dir === this.vault && basename(p) === ".obsidian"));
    const folderNote = entries.find((p) => this.files.isFile(p) && extname(p).toLowerCase() === "md" && basename(stripExtension(p)) === basename(dir));
    const fill = (pageID: string, startAfter: string | undefined) => {
      const dirs = entries.filter((p) => this.files.isDirectory(p) && !this.files.isFile(p) && !isBundleDir(p)).sort((a, b) => comparePaths(basename(a), basename(b)));
      // BSD-260 Teil 9: ein TextBundle ist eine Notiz (ihr Text), kein Ordner
      const bundles = entries.filter((p) => isBundleDir(p) && this.files.isDirectory(p)).map((d) => this.files.list(d).find((f) => isNoteFile(f) && dirname(f) === d)).filter((f): f is string => f !== undefined);
      const notes = [...entries.filter((p) => this.files.isFile(p) && (extname(p).toLowerCase() === "md" || this.isBoardFile(p)) && p !== folderNote), ...bundles].sort((a, b) => comparePaths(this.title(a), this.title(b)));
      let k = startAfter;
      for (const d of dirs) {
        if (!this.files.walk(d).some((f) => !this.skipped(f) && (isNoteFile(f) || this.isBoardFile(f)))) continue; // reine Anhang-Ordner
        k = keyBetween(k, undefined);
        // Logseq: die Ordner pages/ und journals/ als „Pages“ und „Journals“
        const name = basename(d);
        this.folder(d, "b:" + pageID, k, this.logseq && dir === this.vault && (name === "pages" || name === "journals") ? name[0]!.toUpperCase() + name.slice(1) : name);
      }
      for (const n of notes) {
        k = keyBetween(k, undefined);
        this.note(n, "b:" + pageID, k);
      }
    };
    if (folderNote) {
      this.folderNotes.add(folderNote);
      const id = this.ids.get(folderNote)!;
      // Kinder nach dem Inhalt der Notiz: Schlüssel hinter den Inhaltsblöcken.
      return this.note(folderNote, parent, sk, id, () => {
        const last = [...this.records].reverse().find((r) => r.kind === "block" && r.data.parent === "b:" + id);
        fill(id, last && last.kind === "block" ? last.data.sk : undefined);
      });
    }
    const id = makeRecordID();
    this.put({ kind: "block", data: makeBlock({ id, type: "page", parent, sk, text: title, createdBy: this.userID }, this.now()) });
    this.report.pages += 1;
    fill(id, undefined);
    return id;
  }

  /** BSD-269: nur diese Zeichnungen, je ein Board unter `w`. Bilder daneben werden gefunden, Notizen nicht mitimportiert. */
  runBoards(paths: readonly string[], afterKey?: string): { records: WireRecord[]; rootKeys: string[]; report: ImportReport } {
    this.index();
    this.ids = new Map(paths.map((p) => [p, this.ids.get(p) ?? makeRecordID()]));
    this.total = Math.max(1, paths.length);
    const rootKeys = keysBetween(paths.length, afterKey, undefined);
    paths.forEach((p, i) => {
      if (this.opts.isCancelled?.()) throw new ImportCancelled();
      const id = this.ids.get(p)!;
      this.board(p, "w", rootKeys[i]!, id);
      this.report.rootIDs.push(id);
    });
    return { records: this.records, rootKeys, report: this.report };
  }

  /** Den ganzen Vault als eine Seite (Titel = Vault-Name) unter `w` mit vorläufigem Schlüssel. */
  run(rootTitle?: string, afterKey?: string): { records: WireRecord[]; rootKeys: string[]; report: ImportReport } {
    this.index();
    const key = keyBetween(afterKey, undefined);
    const title = rootTitle ?? (this.vault === "" ? "Obsidian vault" : basename(this.vault));
    const id = this.folder(this.vault, "w", key, title);
    this.report.rootIDs.push(id);
    if (this.opts.label === undefined) this.report.warnings.unshift(`${this.logseq ? "Logseq graph" : this.bear ? "Bear export" : "Obsidian vault"} “${title}”: ${this.ids.size} notes`);
    this.opts.progress?.(1);
    return { records: this.records, rootKeys: [key], report: this.report };
  }
}
