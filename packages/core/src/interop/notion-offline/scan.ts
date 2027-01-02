// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bestandsaufnahme eines HTML-Exports, Seite für Seite: Kopf (Titel, Icon, Titelbild), Eigenschaften der Zeilenseiten
// und jede Datenbank-Tabelle mit ihren Zeilen. Der übrige Inhalt bleibt liegen, den setzt später der Hybrid-Import ein.
import type { JSONValue } from "../../json.js";
import { ImportBuilder } from "../builder.js";
import { basename, comparePaths, dirname, extname, joinPath, stripExtension } from "../files.js";
import { HTMLNode, parseHTML } from "../html.js";
import { notionIDInFileName, notionUUID, removingPercentEncoding } from "../importids.js";
import { cleanTitle, databasePageTable, importedEmoji, NotionHTMLImporter, svgType } from "../notion-html.js";
import type { NotionExportIndex } from "../notion-hybrid/export-index.js";
import { plain, type Run } from "../runs.js";
import { ImportCancelled } from "../zip.js";
import { apiType } from "./description.js";

/** Zelle samt Datei, in der sie steht (ihre Links sind relativ dazu), und dem Typ, den der Export nennt. */
export interface Cell { node: HTMLNode; file: string; type: string | undefined }
export interface ScannedPage {
  id: string;
  file: string;
  title: Run[];
  icon: JSONValue;
  cover: JSONValue;
  description: Run[];
  /** Die Datei ist eine ganzseitige Datenbank. */
  database: boolean;
  /** Eigenschaften einer Zeilenseite; `undefined`: die Seite hat keine Tabelle davon. */
  cells: Map<string, Cell> | undefined;
  /** Seiten im eigenen Ordner, auf die der Inhalt verweist. */
  children: Set<string>;
}
export interface ScannedRow { id: string | undefined; file: string | undefined; title: Run[]; icon: JSONValue; cells: Map<string, Cell> }
export interface ScannedTable {
  container: string;
  /** Seite, in deren Inhalt die Tabelle steht; bei ganzseitigen Datenbanken die Datei selbst. */
  page: string;
  inline: boolean;
  title: string;
  columns: { name: string; type: string | undefined }[];
  /** Ordner der Zeilenseiten. */
  folder: string | undefined;
  rows: ScannedRow[];
}
export interface ExportScan { pages: Map<string, ScannedPage>; tables: ScannedTable[]; skipped: string[]; missingFiles: string[]; ownFolder: (file: string) => string }

/** Adresse einer Datei aus dem Export. Sie geht nie ins Netz: der Transport der Quelle liest sie aus dem ZIP. */
export const EXPORT_FILE = "https://notion-export.invalid/";
export const exportFileURL = (path: string) => EXPORT_FILE + path.split("/").map(encodeURIComponent).join("/");

/** Typ aus dem Symbol im Tabellenkopf (Based-Name) → API. */
const SVG_API: Record<string, string> = { multiSelect: "multi_select", createdBy: "created_by", createdTime: "created_time", lastEditedBy: "last_edited_by", lastEditedTime: "last_edited_time", uniqueID: "unique_id" };
export const apiFromBased = (t: string | undefined) => (t === undefined ? undefined : SVG_API[t] ?? apiType(t));

export interface ScanOptions { isCancelled?: (() => boolean) | undefined; onProgress?: ((done: number, total: number) => void) | undefined }

export async function scanExport(index: NotionExportIndex, o: ScanOptions = {}): Promise<ExportScan> {
  const files = index.files;
  const reader = new NotionHTMLImporter(new ImportBuilder({ createdBy: null }), files, { shallow: true, wholeWorkspace: true });
  const missing = new Set<string>();
  const out: ExportScan = {
    pages: new Map(), tables: [], skipped: [], missingFiles: [],
    // „Titel <ID>/“ oder nur „Titel/“ (wie `NotionHTMLImporter.ownFolder`)
    ownFolder: (file) => {
      const withID = stripExtension(file);
      if (files.isDirectory(withID)) return withID;
      const bare = joinPath(dirname(file), cleanTitle(basename(withID)));
      return files.isDirectory(bare) ? bare : withID;
    },
  };
  const local = (href: string, file: string) => {
    // „C# Guide <ID>.html“: Notion schreibt das „#“ des Titels unkodiert in den Link.
    const whole = joinPath(dirname(file), removingPercentEncoding(href) ?? href), at = files.match(whole) ?? whole;
    if (files.isFile(at)) return at;
    const p = joinPath(dirname(file), removingPercentEncoding(href.split(/[?#]/)[0]!) ?? href);
    return files.match(p) ?? p;
  };
  /** Ordner neben einer ganzseitigen Datenbank, wenn ihn sich keine zweite Seite gleichen Namens teilt. */
  const rowFolder = (file: string): string | undefined => {
    const folder = out.ownFolder(file);
    if (!files.isDirectory(folder)) return undefined;
    return files.list(dirname(file)).filter((f) => files.isFile(f) && /^html?$/i.test(extname(f)) && out.ownFolder(f) === folder).length === 1 ? folder : undefined;
  };
  const media = (src: string | undefined, file: string): JSONValue => {
    if (src === undefined || src === "") return null;
    if (src.startsWith("data:")) { out.skipped.push(`An icon or cover embedded in ${file}`); return null; }
    if (src.includes("://")) return { type: "external", external: { url: src } };
    const p = local(src, file);
    if (!files.isFile(p)) { missing.add(p); return null; }
    return { type: "file", file: { url: exportFileURL(p) } };
  };
  const iconOf = (box: HTMLNode | undefined, file: string): JSONValue => {
    if (!box) return null;
    const img = box.first((n) => n.tag === "img");
    if (img) return media(img.attr("src"), file);
    const e = importedEmoji(box.textContent);
    return e === undefined ? null : { type: "emoji", emoji: e };
  };

  const table = (t: HTMLNode, container: string, page: string, file: string, inline: boolean, title: string) => {
    const ths = t.first((n) => n.tag === "thead")?.all((n) => n.tag === "th") ?? [];
    const columns = ths.map((th) => ({ name: th.textContent, type: apiFromBased(svgType(th)) }));
    const trs = (t.first((n) => n.tag === "tbody") ?? t).elements.filter((e) => e.tag === "tr" && e.elements.some((c) => c.tag === "td"));
    let ti = columns.findIndex((c) => c.type === "title");
    if (ti < 0) ti = Math.max(0, trs[0]?.elements.filter((e) => e.tag === "td").findIndex((td) => td.has("cell-title")) ?? 0);
    const rec: ScannedTable = { container, page, inline, title, columns: columns.map((c, i) => (i === ti ? { ...c, type: "title" } : c)), folder: undefined, rows: [] };
    // Zeigt die exportierte Ansicht keine Zeile, liegen die Zeilenseiten trotzdem im Ordner daneben.
    if (!inline && !trs.some((tr) => tr.first((n) => n.tag === "a" && /\.html$/i.test(n.attr("href") ?? "")))) rec.folder = rowFolder(file);
    for (const tr of trs) {
      const tds = tr.elements.filter((e) => e.tag === "td");
      const cell = tds[ti] ?? tds[0]!;
      const a = cell.first((n) => n.tag === "a" && n.attr("href") !== undefined);
      const href = a?.attr("href");
      const at = href === undefined || href.includes("://") ? undefined : local(href, file);
      if (at !== undefined) rec.folder ??= dirname(at);
      const id = notionUUID(tr.attr("id") ?? "") ?? (href === undefined ? undefined : notionIDInFileName(basename(href)));
      const label = (a ?? cell).children.filter((c) => !(c.tag === "span" && c.has("icon")) && c.tag !== "img");
      const cells = new Map<string, Cell>();
      tds.forEach((td, i) => { const c = columns[i]; if (i !== ti && c) cells.set(c.name, { node: td, file, type: c.type }); });
      rec.rows.push({ id, file: at !== undefined && files.isFile(at) ? at : undefined, title: reader.cellText(label, file, id ?? page), icon: iconOf(a?.first((n) => n.has("icon")), file), cells });
    }
    out.tables.push(rec);
  };

  const list = [...index.ids].map((id) => ({ id, file: index.pageFile(id)! })).sort((a, b) => comparePaths(a.file, b.file));
  let done = 0;
  for (const { id, file } of list) {
    if (done % 40 === 0) {
      o.onProgress?.(done, list.length);
      await new Promise<void>((next) => setTimeout(next, 0));
      if (o.isCancelled?.()) throw new ImportCancelled();
    }
    done += 1;
    const text = files.readText(file);
    index.release();
    if (text === undefined || !NotionHTMLImporter.isNotionHTML(text)) { out.skipped.push(`${file} — ${text === undefined ? "unreadable" : "not a Notion page"}`); continue; }
    const doc = parseHTML(text);
    const article = doc.first((n) => n.tag === "article") ?? doc;
    const header = article.first((n) => n.tag === "header");
    const { table: own, page, embedded } = databasePageTable(article, id);
    const database = own !== undefined && page && !embedded;
    const heading = header?.first((n) => n.has("page-title"));
    let title = heading ? reader.cellText(heading.children, file, id) : [];
    if (plain(title) === "") title = [{ t: cleanTitle(basename(stripExtension(file))), m: {} }];
    const about = header?.first((n) => n.has("page-description"));
    const folder = out.ownFolder(file);
    const rec: ScannedPage = {
      id, file, title, database, icon: iconOf(header?.first((n) => n.has("page-header-icon")), file),
      cover: media(header?.first((n) => n.tag === "img" && n.has("page-cover-image"))?.attr("src"), file),
      description: about ? reader.cellText(about.children, file, id) : [], cells: undefined, children: new Set(),
    };
    const properties = header?.first((n) => n.tag === "table" && n.has("properties"));
    if (properties) {
      rec.cells = new Map();
      for (const tr of properties.all((n) => n.tag === "tr")) {
        const th = tr.first((n) => n.tag === "th"), td = tr.first((n) => n.tag === "td");
        if (!th || !td) continue;
        const kind = tr.classList.find((c) => c.startsWith("property-row-"))?.slice("property-row-".length);
        rec.cells.set(th.textContent, { node: td, file, type: apiType(kind) ?? apiFromBased(svgType(th)) });
      }
    }
    out.pages.set(id, rec);
    if (database) { table(own, id, id, file, false, plain(title)); continue; }
    // Tabellen im Inhalt; die ID steht am umgebenden `div.collection-content`.
    const walk = (n: HTMLNode, box: HTMLNode | undefined) => {
      if (n.tag === "a") {
        const href = n.attr("href") ?? "";
        if (!href.includes("://") && /\.html([?#]|$)/i.test(href)) { const p = local(href, file); if (dirname(p) === folder) rec.children.add(p); }
      }
      if (n.tag === "table" && n.has("collection-content")) {
        const container = notionUUID(box?.attr("id") ?? "") ?? notionUUID(n.attr("id") ?? "");
        const name = box?.first((x) => x.has("collection-title"))?.textContent ?? "";
        if (container === undefined) out.skipped.push(`A database on ${file} carries no ID`);
        else table(n, container, id, file, true, name);
        return;
      }
      const inner = n.tag === "div" && n.has("collection-content") ? n : box;
      for (const c of n.children) walk(c, inner);
    };
    const body = article.first((n) => n.has("page-body"));
    if (body) walk(body, undefined);
  }
  // Seiten ohne Notion-ID im Namen findet der Import nicht wieder. `index.html` ist nur das Inhaltsverzeichnis.
  for (const f of files.walk("")) {
    if (!/^html?$/i.test(extname(f)) || basename(f).toLowerCase() === "index.html" || notionIDInFileName(basename(stripExtension(f))) !== undefined) continue;
    const text = files.readText(f);
    index.release();
    if (text !== undefined && NotionHTMLImporter.isNotionHTML(text)) out.skipped.push(`${f} — a page without a Notion ID in its name`);
  }
  out.missingFiles = [...missing];
  o.onProgress?.(list.length, list.length);
  return out;
}
