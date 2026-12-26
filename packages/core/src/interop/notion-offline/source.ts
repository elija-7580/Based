// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Notion ohne Netz: aus dem HTML-Export und der Beschreibung entsteht ein Transport, der die Fragen des Hybrid-Imports
// in der Form der öffentlichen API beantwortet. Struktur, Mapper, verknüpfte Ansichten und das Einsetzen des Inhalts
// laufen dadurch unverändert, und Seiten, Zeilen, Datenbanken und Ansichten behalten Notions Kennungen.
//
// Der Export zählt für Werte, die Beschreibung für Typen, Farben, Relationen und Ansichten. Wo eines fehlt, wird das
// andere genommen und der Fall gemeldet.
import type { JSONValue } from "../../json.js";
import { SWIFT_REFERENCE_DATE_UNIX_MS } from "../../json.js";
import { parseDate, type DateValue } from "../../query/value.js";
import { basename, comparePaths, dirname, extname, joinPath, stripExtension } from "../files.js";
import { HTMLNode } from "../html.js";
import { ImportBuilder } from "../builder.js";
import { derivedID, notionIDInFileName, notionUUID, removingPercentEncoding } from "../importids.js";
import { decodeCSV } from "../markdown.js";
import type { NotionTransport } from "../notion-api/client.js";
import { at, jarr, jstr } from "../notion-api/crawler.js";
import { convertNotionFormula } from "../notion-api/mapper.js";
import { Formula, referencedProperties, type FormulaExpr } from "../../query/formula.js";
import { cleanTitle, guessType, NotionHTMLImporter, numberFormat, optionValues, parseNotionNumber, people } from "../notion-html.js";
import type { NotionExportIndex } from "../notion-hybrid/export-index.js";
import { plain, type Run } from "../runs.js";
import { columnFromName, describedIcon, describedID, describedProperties, finishIDs, OfflineFindings, propertyJSON, propertyNamed, sourceName, squash, viewJSON,
  type NotionDescription, type OfflineProperty } from "./description.js";
import { apiFromBased, EXPORT_FILE, exportFileURL, scanExport, type Cell, type ExportScan, type ScannedPage, type ScannedRow, type ScannedTable, type ScanOptions } from "./scan.js";

type Obj = { [k: string]: JSONValue };

interface Row { id: string; title: Run[]; icon: JSONValue; page: ScannedPage | undefined; cells: Map<string, Cell> }
interface Source {
  id: string;
  database: string;
  title: string;
  described: boolean;
  properties: OfflineProperty[];
  rows: Map<string, Row>;
  /** Spaltennamen aus dem Export, in ihrer Reihenfolge, mit dem dort genannten Typ. */
  columns: Map<string, string | undefined>;
}
interface Container { id: string; kind: "own" | "linked"; sources: string[]; table: ScannedTable | undefined; described: boolean; title: string; parent: string | undefined }

export interface OfflineStats {
  pages: number; rows: number; databases: number; linkedDatabases: number; sources: number;
  /** Container im Export ohne Zeile in der Beschreibung. */
  undescribed: string[];
  /** Beschriebene Container, die der Export nicht enthält. */
  notExported: string[];
}

export interface OfflineNotionSource {
  transport: NotionTransport;
  findings: OfflineFindings;
  stats: OfflineStats;
  /** Zeilen ohne eigene Datei im Export (in Notion leer – oder ihr Teil des Exports fehlt). */
  rowsWithoutFile: Set<string>;
}

const KIND = {
  noLine: "Databases in the export without a line in the description (types guessed, no views)",
  noLineLinked: "Linked databases without a line in the description (a plain table without filters is shown)",
  noViews: "Databases without views in the description (a plain table is shown)",
  notExported: "Described databases that aren't in the export (left out)",
  unknownLinked: "Linked databases whose source couldn't be found",
  noPlace: "Databases without a place of their own in the export (put at the top level)",
  rowNoFile: "Rows without a file of their own in the export (empty in Notion, or a part of the export is missing)",
  rowNoID: "Rows without a Notion ID (a later import with a token would add them again)",
  rowCSV: "Rows that only the CSV file knows",
  rowCount: "Databases whose CSV file lists more rows than the pages and tables",
  template: "Template pages of databases (left out)",
  parent: "Pages whose parent page isn't in the export (put under the next page above, or at the top level)",
  parentUnclear: "Pages whose parent page is ambiguous (two pages share a folder)",
  extra: "Properties in the export but not in the description (type taken from the export)",
  typeDiffers: "Properties whose type differs between export and description (the description counts)",
  option: "Options used in the export but not in the description (added)",
  value: "Values that couldn't be read",
  computed: "Formulas and rollups without an expression (kept as fixed values)",
  formula: "Formulas Based can't work out here (kept as fixed values)",
  relationTarget: "Relations to a database that isn't in the export (kept as text)",
  relationPair: "Relations that may be two sides of one relation (couldn't be confirmed, kept separate)",
  relationLink: "Relation entries without a link to a page (left out)",
  file: "Files the export mentions but doesn't contain",
  skipped: "Files in the export that aren't usable pages",
  ambiguous: "Tables whose data source is ambiguous (the first one was taken)",
  ambiguousRow: "Rows of a database with several data sources whose columns fit more than one",
} as const;

const text = (s: string): JSONValue => (s === "" ? [] : [{ type: "text", plain_text: s, text: { content: s } }]);
const iso = (swift: number) => new Date(SWIFT_REFERENCE_DATE_UNIX_MS + swift * 1000).toISOString();
const dateJSON = (d: DateValue & { day?: string; endDay?: string }): JSONValue => (d.includeTime
  ? { start: iso(d.start), end: d.end === undefined ? null : iso(d.end) }
  : { start: d.day ?? iso(d.start).slice(0, 10), end: d.endDay ?? null });

/** Läufe → `rich_text` der API. */
function richJSON(runs: readonly Run[], alias: (id: string) => string): JSONValue {
  return runs.map((r): JSONValue => {
    const { b, i, s, u, c, color, link } = r.m;
    const annotations = { bold: b === true, italic: i === true, strikethrough: s === true, underline: u === true, code: c === true, color: color === undefined ? "default" : color.replace(/Background$/, "_background") };
    const base = { plain_text: r.t, annotations };
    if (r.eq !== undefined) return { ...base, type: "equation", equation: { expression: r.eq } };
    const m = r.mention as { page?: { _0: string }; user?: { _0: string }; date?: { _0: DateValue } } | undefined;
    if (m?.page) { const id = alias(m.page._0); return { ...base, type: "mention", mention: { type: "page", page: { id } }, href: link ?? "https://www.notion.so/" + id.replaceAll("-", "") }; }
    if (m?.user) return { ...base, type: "mention", mention: { type: "user", user: { name: m.user._0 } } };
    if (m?.date) return { ...base, type: "mention", mention: { type: "date", date: dateJSON(m.date._0) } };
    const page = link?.startsWith("based://page/") ? "https://www.notion.so/" + alias(link.slice("based://page/".length)).replaceAll("-", "") : link;
    return { ...base, type: "text", text: { content: r.t, ...(page !== undefined ? { link: { url: page } } : {}) } };
  });
}

/** Eine Zahl, wie Notion sie zeigt – strenger als `parseNotionNumber`, das aus jedem Text Ziffern sammelt. */
const NUMBER = /^[-+]?(?:R\$|CHF|[$€£¥₹₩₽₺])?\s?[-+]?(?:0|[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d*)(?:\.\d+)?(?:e[-+]?\d+)?\s?[%€]?$/i;

/** Datum einer Zelle. „5. Januar, 15:00 → 17:00“ nennt den Tag nur einmal. */
function cellDate(raw: string): { date: DateValue | undefined; complete: boolean } {
  const s = raw.replace(/^@/, "");
  const d = parseDate(s);
  if (!d || d.end !== undefined || !s.includes("→")) return { date: d, complete: d !== undefined };
  const [from, to] = s.split("→").map((x) => x.trim());
  const time = /\s*\d{1,2}:\d{2}(\s*[AP]M)?(\s*\([^)]*\))?$/i;
  const end = /^\d{1,2}:\d{2}/.test(to ?? "") ? parseDate(from!.replace(time, "") + " " + to!) : undefined;
  return end ? { date: { ...d, end: end.start }, complete: true } : { date: d, complete: false };
}

const cellText = (c: Cell) => c.node.textContent;
const hasCheckbox = (c: Cell) => c.node.first((n) => n.has("checkbox")) !== undefined;
const isBlank = (c: Cell) => cellText(c) === "" && !hasCheckbox(c);
const checked = (c: Cell) => { const box = c.node.first((n) => n.has("checkbox")); return box ? box.has("checkbox-on") : ["yes", "true", "✓", "☑"].includes(cellText(c).toLowerCase()); };

/** Verweise einer Relationszelle: Links der Seite, in der CSV-Datei die Pfade im Text. */
function relationIDs(c: Cell): { ids: string[]; unlinked: number } {
  const links = c.node.all((n) => n.tag === "a" && n.attr("href") !== undefined);
  if (links.length === 0) {
    const s = cellText(c), found = (removingPercentEncoding(s) ?? s).match(/[0-9a-f]{32}/gi) ?? [];
    return { ids: [...new Set(found.map((x) => notionUUID(x)!))], unlinked: found.length === 0 && s !== "" ? 1 : 0 };
  }
  const ids = links.map((a) => { const h = a.attr("href")!; return notionIDInFileName(h.includes("://") ? h : basename(h.split(/[?#]/)[0]!)); });
  return { ids: [...new Set(ids.filter((x): x is string => x !== undefined))], unlinked: ids.filter((x) => x === undefined).length };
}

/**
 * Zeilen der CSV-Datei mit demselben Titel ohne die, die schon da sind. Bei gleichen Titeln entscheiden die Werte: was in
 * den meisten Spalten übereinstimmt, ist dieselbe Zeile. `sure`: keine Zuordnung blieb unter verschiedenen Zeilen offen.
 */
function withoutRows(rows: string[][], had: readonly Row[], header: readonly string[]): { rest: string[][]; sure: boolean } {
  if (had.length === 0 || rows.length <= had.length) return { rest: rows.slice(had.length), sure: true };
  if (had.length * rows.length > 1e6) return { rest: rows.slice(had.length), sure: false };
  const bare = (t: string) => squash(t).replace(/^@/, "");
  const listed = rows.map((x) => header.slice(1).map((_, i) => bare(x[i + 1] ?? "")));
  const scores = had.flatMap((r) => {
    const own = header.slice(1).map((h) => { const c = r.cells.get(h); return c === undefined ? "" : hasCheckbox(c) ? (checked(c) ? "Yes" : "No") : bare(cellText(c)); });
    return listed.map((x, at) => ({ r, at, n: own.filter((v, i) => v === x[i]).length }));
  }).sort((a, b) => b.n - a.n);
  const found = new Map<Row, { at: number; n: number }>(), taken = new Set<number>();
  for (const { r, at, n } of scores) if (!found.has(r) && !taken.has(at)) { found.set(r, { at, n }); taken.add(at); }
  const sure = !scores.some(({ r, at, n }) => { const f = found.get(r)!; return !taken.has(at) && n === f.n && listed[at]!.some((v, i) => v !== listed[f.at]![i]); });
  return { rest: rows.filter((_, i) => !taken.has(i)), sure };
}

/** Spalten anderer Seiten, die ein Ausdruck nennt: `current.prop("…")`. */
function pageProperties(e: FormulaExpr, out = new Set<string>()): Set<string> {
  if (e.k === "call" && e.name === "prop" && e.args.length > 1 && e.args[1]!.k === "string") out.add(e.args[1]!.v);
  for (const x of e.k === "call" ? e.args : e.k === "list" ? e.items : e.k === "unary" ? [e.x] : e.k === "binary" ? [e.a, e.b] : e.k === "ternary" ? [e.c, e.a, e.b] : []) pageProperties(x, out);
  return out;
}

class Assembly {
  readonly findings: OfflineFindings;
  readonly sources = new Map<string, Source>();
  readonly containers = new Map<string, Container>();
  readonly rowsWithoutFile = new Set<string>();
  readonly undescribed: string[] = [];
  /** Zeile → Datenquelle. */
  private readonly rowSource = new Map<string, string>();
  /** Ordner der Zeilenseiten → Datenquelle. */
  private readonly folders = new Map<string, string>();
  /** Block im Export → Datenbank, wo beide verschiedene Kennungen tragen. */
  private readonly aliases = new Map<string, string>();
  private readonly parents = new Map<string, string | undefined>();
  private readonly dropped = new Set<string>();
  private readonly owners = new Map<string, string[]>();
  private readonly text: NotionHTMLImporter;

  constructor(private readonly index: NotionExportIndex, private readonly scan: ExportScan, private readonly d: NotionDescription) {
    this.findings = d.findings;
    this.text = new NotionHTMLImporter(new ImportBuilder({ createdBy: null }), index.files, { shallow: true, wholeWorkspace: true });
  }

  private readonly alias = (id: string) => this.aliases.get(id) ?? id;
  private titleOf(id: string) { const p = this.scan.pages.get(id); return p ? plain(p.title) || "Untitled" : id; }

  run() {
    for (const p of this.scan.pages.values()) { const f = this.scan.ownFolder(p.file); this.owners.set(f, [...(this.owners.get(f) ?? []), p.id]); }
    this.placeTables();
    this.assignRows();
    this.csvRows();
    this.placeContainers();
    this.schemas();
    for (const id of this.d.databases.keys()) if (!this.containers.has(id)) this.findings.add(KIND.notExported, this.d.databases.get(id)!.title || id);
    for (const x of this.scan.skipped) this.findings.add(KIND.skipped, x);
    for (const x of this.scan.missingFiles) this.findings.add(KIND.file, x);
  }

  // MARK: Tabellen → Datenquellen

  private source(id: string, database: string, title: string): Source {
    const had = this.sources.get(id);
    if (had) return had;
    const described = this.d.sources.get(id);
    const s: Source = { id, database: described?.database ?? database, title: described ? sourceName(described) : title, described: described !== undefined,
      properties: described ? describedProperties(described, this.findings) : [], rows: new Map(), columns: new Map() };
    this.sources.set(id, s);
    return s;
  }

  private ownedBy(database: string) { return [...this.d.sources.values()].filter((s) => s.database === database).map((s) => s.id); }

  /** Welche der möglichen Quellen die Tabelle zeigt: nach der Kennung ihres Ordners, sonst nach den Spaltennamen. */
  private pick(candidates: string[], t: ScannedTable): string {
    if (candidates.length === 1) return candidates[0]!;
    const byFolder = t.folder === undefined ? undefined : this.folders.get(t.folder) ?? notionIDInFileName(basename(t.folder));
    if (byFolder !== undefined && candidates.includes(byFolder)) return byFolder;
    const score = candidates.map((id) => this.columnsKnown(id, t.columns.map((c) => c.name)));
    const best = Math.max(...score);
    if (score.filter((x) => x === best).length > 1) this.findings.add(KIND.ambiguous, this.tableName(t));
    return candidates[score.indexOf(best)]!;
  }

  /** Wie viele dieser Spalten die beschriebene Quelle kennt. */
  private columnsKnown(id: string, names: readonly string[]) {
    const props = describedProperties(this.d.sources.get(id)!, new OfflineFindings());
    return names.filter((n) => propertyNamed(props, n) !== undefined).length;
  }

  private tableName(t: ScannedTable) { return `“${t.title || "Untitled"}”${t.inline ? ` on “${this.titleOf(t.page)}”` : ""} (${t.container})`; }

  private use(t: ScannedTable, kind: Container["kind"], sources: string[], shown: string, described: boolean) {
    if (!this.containers.has(t.container)) this.containers.set(t.container, { id: t.container, kind, sources, table: t, described, title: t.title, parent: undefined });
    if (t.folder !== undefined && !this.folders.has(t.folder)) this.folders.set(t.folder, shown);
    const s = this.sources.get(shown);
    if (s) for (const c of t.columns) if (c.type !== "title" && !s.columns.has(c.name)) s.columns.set(c.name, c.type);
    this.shown.push({ table: t, source: shown, own: kind === "own" });
  }
  private readonly shown: { table: ScannedTable; source: string; own: boolean }[] = [];

  private placeTables() {
    const open: ScannedTable[] = [];
    const usable = (ids: readonly string[]) => ids.filter((x) => this.d.sources.has(x));
    for (const t of this.scan.tables) {
      const own = this.ownedBy(t.container), line = this.d.databases.get(t.container);
      if (own.length > 0) {
        const all = [...own, ...usable(line?.sources ?? []).filter((x) => !own.includes(x))];
        for (const x of all) this.source(x, t.container, t.title);
        if (!line && !this.undescribed.includes(t.container)) { this.undescribed.push(t.container); this.findings.add(KIND.noLine, this.tableName(t) + " – schema known from another line"); }
        this.use(t, "own", all, this.pick(all, t), line !== undefined);
      } else if (line && usable(line.sources).length > 0) {
        const all = usable(line.sources);
        for (const x of all) this.source(x, this.d.sources.get(x)!.database, "");
        this.use(t, "linked", all, this.pick(all, t), true);
      } else open.push(t);
    }
    // Ohne Zeile in der Beschreibung: der Ordner der Zeilen sagt, wem sie gehören. Zuerst die, die im Ordner ihrer
    // Seite liegen (die Datenbank selbst), dann die Verweise darauf.
    const page = (t: ScannedTable) => this.scan.pages.get(t.page)!;
    const inside = (t: ScannedTable) => !t.inline || (t.folder !== undefined && t.folder.startsWith(this.scan.ownFolder(page(t).file) + "/"));
    const known = (t: ScannedTable) => {
      if (t.folder === undefined) return undefined;
      const id = notionIDInFileName(basename(t.folder));
      return this.folders.get(t.folder) ?? (id === undefined ? undefined : this.d.sources.has(id) ? id : this.ownedBy(id)[0]);
    };
    for (const t of [...open.filter(inside), ...open.filter((x) => !inside(x))]) {
      this.undescribed.push(t.container);
      const ds = known(t);
      if (ds !== undefined) {
        const s = this.source(ds, this.d.sources.get(ds)?.database ?? t.container, t.title);
        const elsewhere = this.scan.tables.some((x) => x !== t && x.container === s.database);
        if (inside(t) && !elsewhere && !this.containers.has(s.database)) {
          this.aliases.set(t.container, s.database);
          this.findings.add(KIND.noLine, `${this.tableName(t)} – is the block of database ${s.database}`);
          this.use({ ...t, container: s.database }, "own", [ds], ds, this.d.databases.has(s.database));
        } else {
          this.findings.add(KIND.noLineLinked, this.tableName(t));
          this.use(t, "linked", [ds], ds, false);
        }
        continue;
      }
      const csv = t.folder === undefined && t.inline ? this.csv(t.container) : undefined;
      if (csv !== undefined && csv.rows.length > 0) {
        this.findings.add(KIND.unknownLinked, this.tableName(t));
        this.containers.set(t.container, { id: t.container, kind: "linked", sources: [], table: t, described: false, title: t.title, parent: undefined });
        continue;
      }
      if (t.folder !== undefined && !inside(t)) {
        // Verweis auf eine Datenbank, die selbst nirgends im Export steht: sie entsteht aus ihrem Ordner.
        const s = this.folderDatabase(t.folder);
        this.findings.add(KIND.noLineLinked, this.tableName(t));
        this.use(t, "linked", [s.id], s.id, false);
        continue;
      }
      this.findings.add(KIND.noLine, this.tableName(t));
      const s = this.source(derivedID(t.container, "database"), t.container, t.title);
      this.use(t, "own", [s.id], s.id, false);
    }
  }

  /** Datenbank, von der es im Export nur den Ordner mit den Zeilen gibt. */
  private folderDatabase(folder: string): Source {
    const id = notionIDInFileName(basename(folder)) ?? derivedID("notion-folder", folder);
    const title = cleanTitle(basename(folder));
    const own = this.ownedBy(id)[0] ?? (this.d.sources.has(id) ? id : undefined);
    const s = this.source(own ?? derivedID(id, "database"), id, title);
    this.folders.set(folder, s.id);
    if (!this.containers.has(s.database)) {
      const up = this.owners.get(dirname(folder))?.[0];
      this.containers.set(s.database, { id: s.database, kind: "own", sources: [s.id], table: undefined, described: this.d.databases.has(s.database), title: s.title, parent: up });
      if (up === undefined) this.findings.add(KIND.noPlace, `“${s.title || "Untitled"}” (${s.database})`);
      if (!this.d.databases.has(s.database)) { this.undescribed.push(s.database); this.findings.add(KIND.noLine, `“${title}” (${s.database})`); }
    }
    return s;
  }

  // MARK: Zeilen und Seiten

  private addRow(s: Source, id: string, page: ScannedPage | undefined, from: ScannedRow | undefined) {
    const at = this.rowSource.get(id);
    if (at !== undefined && at !== s.id) return;
    this.rowSource.set(id, s.id);
    let row = s.rows.get(id);
    if (!row) {
      row = { id, title: page?.title ?? from?.title ?? [], icon: page?.icon ?? from?.icon ?? null, page, cells: new Map(page?.cells ?? []) };
      s.rows.set(id, row);
      for (const [n, c] of page?.cells ?? []) if (!s.columns.has(n)) s.columns.set(n, c.type);
    }
    // Die Zeilenseite nennt alles; die Tabelle füllt nur, was dort fehlt.
    for (const [n, c] of from?.cells ?? []) if (!row.cells.has(n)) row.cells.set(n, c);
  }

  private sourceOfPage(ds: string, p: ScannedPage): string {
    const all = this.ownedBy(this.sources.get(ds)!.database);
    const named = notionIDInFileName(basename(dirname(p.file)));
    if (all.length < 2 || !p.cells || (named !== undefined && this.d.sources.has(named))) return ds;
    const names = [...p.cells.keys()], score = all.map((id) => this.columnsKnown(id, names)), best = Math.max(...score);
    const hit = all.filter((_, i) => score[i] === best);
    if (hit.length > 1) this.findings.add(KIND.ambiguousRow, `${this.sources.get(ds)!.title || "Untitled"} / ${plain(p.title) || "Untitled"}`);
    const id = hit.length === 1 ? hit[0]! : ds;
    this.source(id, this.d.sources.get(id)?.database ?? "", "");
    return id;
  }

  private assignRows() {
    const pageOf = (r: ScannedRow) => { const id = r.id; const p = id === undefined ? undefined : this.scan.pages.get(id); return p !== undefined && !p.database ? p : undefined; };
    const take = (own: boolean) => {
      for (const x of this.shown) {
        if (x.own !== own) continue;
        const seen = new Map<string, number>();
        for (const r of x.table.rows) {
          let id = r.id;
          if (id === undefined) {
            const t = plain(r.title), n = (seen.get(t) ?? 0) + 1;
            seen.set(t, n);
            id = derivedID(x.source, "row", t, String(n));
            this.findings.add(KIND.rowNoID, `${this.sources.get(x.source)!.title} / ${t || "Untitled"}`);
          }
          this.addRow(this.sources.get(x.source)!, id, pageOf(r), r);
        }
      }
    };
    take(true);
    // Vorlagen stehen in keiner Tabelle; als Seite erschienen sie lose.
    const templates = new Set([...this.d.sources.values()].flatMap((s) => [describedID(s.state.default_page_template), ...jarr(s.state.page_templates).map((t) => describedID(at(t, "url")))]).filter((x): x is string => x !== undefined));
    const pages = [...this.scan.pages.values()].filter((p) => !p.database).sort((a, b) => comparePaths(a.file, b.file));
    for (const p of pages) {
      if (this.rowSource.has(p.id)) continue;
      if (templates.has(p.id)) { this.dropped.add(p.id); this.findings.add(KIND.template, plain(p.title)); continue; }
      const dir = dirname(p.file), up = this.owners.get(dir);
      let ds = this.folders.get(dir);
      if (ds === undefined && dir !== "") {
        const id = notionIDInFileName(basename(dir));
        ds = id === undefined ? undefined : this.d.sources.has(id) ? id : this.ownedBy(id)[0];
        if (ds !== undefined) this.source(ds, this.d.sources.get(ds)!.database, "");
      }
      if (ds !== undefined && !this.sources.has(ds)) ds = undefined;
      // Mehrere Quellen teilen sich einen Ordner: die Spalten der Seite sagen, zu welcher sie gehört.
      if (ds !== undefined && p.cells?.size) ds = this.sourceOfPage(ds, p);
      if (ds !== undefined && (p.cells !== undefined || up === undefined)) { if (!this.folders.has(dir)) this.folders.set(dir, ds); this.addRow(this.sources.get(ds)!, p.id, p, undefined); continue; }
      if (up === undefined && p.cells !== undefined && dir !== "") this.addRow(this.folderDatabase(dir), p.id, p, undefined);
    }
    take(false);
    for (const p of this.scan.pages.values()) if (!this.rowSource.has(p.id) && !this.dropped.has(p.id)) this.parents.set(p.id, this.parentOf(p));
    // Alles unter einer Vorlage geht mit ihr.
    for (let again = true; again;) {
      again = false;
      for (const [id, up] of this.parents) if (up !== undefined && this.dropped.has(up)) { this.parents.delete(id); this.dropped.add(id); this.findings.add(KIND.template, this.titleOf(id)); again = true; }
    }
    for (const s of this.sources.values()) for (const r of s.rows.values()) if (!r.page) this.noFile(s, r);
  }

  private noFile(s: Source, r: Row) { this.rowsWithoutFile.add(r.id); this.findings.add(KIND.rowNoFile, `${s.title || "Untitled"} / ${plain(r.title) || "Untitled"}`); }

  /** Elternseite: wem der Ordner gehört, in dem die Datei liegt. */
  private parentOf(p: ScannedPage): string | undefined {
    let skipped = false;
    for (let dir = dirname(p.file); dir !== ""; dir = dirname(dir)) {
      const up = (this.owners.get(dir) ?? []).filter((x) => x !== p.id);
      if (up.length > 0) {
        const linking = up.filter((x) => this.scan.pages.get(x)!.children.has(p.file));
        if (up.length > 1 && linking.length !== 1) this.findings.add(KIND.parentUnclear, plain(p.title));
        if (skipped) this.findings.add(KIND.parent, plain(p.title));
        return linking[0] ?? up[0];
      }
      // Ordner ohne Kennung ganz oben sind Teamspaces oder die Hülle des Exports.
      if (notionIDInFileName(basename(dir)) !== undefined) skipped = true;
    }
    if (skipped) this.findings.add(KIND.parent, plain(p.title));
    return undefined;
  }

  // MARK: CSV

  private csvFiles: Map<string, { all: string | undefined; other: string | undefined }> | undefined;
  private csv(container: string): { header: string[]; rows: string[][]; file: string } | undefined {
    if (!this.csvFiles) {
      this.csvFiles = new Map();
      for (const f of this.index.files.walk("")) {
        if (extname(f).toLowerCase() !== "csv") continue;
        const m = /([0-9a-f]{32})(_.*)?$/i.exec(basename(stripExtension(f)));
        if (!m) continue;
        const id = notionUUID(m[1]!)!, had = this.csvFiles.get(id) ?? { all: undefined, other: undefined };
        if (m[2]?.toLowerCase() === "_all") had.all ??= f; else had.other ??= f;
        this.csvFiles.set(id, had);
      }
    }
    const hit = this.csvFiles.get(container), file = hit?.all ?? hit?.other;
    if (file === undefined) return undefined;
    const t = decodeCSV(this.index.files.readText(file) ?? "").filter((r) => r.some((x) => x !== ""));
    this.index.release();
    return t[0] ? { header: t[0].map((h) => squash(h.replace(/^\uFEFF/, ""))), rows: t.slice(1), file } : undefined;
  }

  /**
   * Die CSV-Datei neben einer Datenbank nennt alle Zeilen, die Tabelle nur die der exportierten Ansicht. Eine Zeile, die
   * allein dort steht, wird angelegt – aber nur, wenn die Rechnung genau aufgeht; sonst entstünde sie womöglich doppelt.
   */
  private csvRows() {
    for (const c of [...this.containers.values()]) {
      const s = c.kind === "own" && c.sources.length === 1 ? this.sources.get(c.sources[0]!) : undefined;
      const blocks = [c.id, ...[...this.aliases].filter(([, db]) => db === c.id).map(([block]) => block)];
      const csv = s === undefined ? undefined : blocks.map((x) => this.csv(x)).find((x) => x !== undefined);
      if (!s || !csv || csv.rows.length <= s.rows.size) continue;
      const name = (t: string) => squash(t) || "Untitled";
      const have = new Map<string, Row[]>(), listed = new Map<string, string[][]>();
      for (const r of s.rows.values()) { const t = name(plain(r.title)), l = have.get(t); if (l) l.push(r); else have.set(t, [r]); }
      for (const r of csv.rows) { const t = name(r[0] ?? ""), l = listed.get(t); if (l) l.push(r); else listed.set(t, [r]); }
      const unsure = new Set<string[]>();
      const missing = new Set([...listed].flatMap(([t, rows]) => { const x = withoutRows(rows, have.get(t) ?? [], csv.header); if (!x.sure) for (const r of x.rest) unsure.add(r); return x.rest; }));
      const only = csv.rows.filter((r) => missing.has(r));
      if (only.length !== csv.rows.length - s.rows.size) { this.findings.add(KIND.rowCount, `${s.title || "Untitled"}: ${csv.rows.length} rows in the CSV file, ${s.rows.size} found`); continue; }
      const seen = new Map<string, number>();
      for (const r of only) {
        const t = name(r[0] ?? "");
        // Zeilen der Tabelle ohne Kennung zählen im selben Raum: eine vergebene Nummer wird übersprungen.
        let n = (seen.get(t) ?? 0) + 1;
        while (this.rowSource.has(derivedID(s.id, "row", t, String(n)))) n += 1;
        seen.set(t, n);
        const cells = new Map<string, Cell>();
        csv.header.forEach((h, i) => { if (i > 0 && h !== "") cells.set(h, { node: new HTMLNode("td", new Map(), [new HTMLNode("", new Map(), [], r[i] ?? "")]), file: csv.file, type: undefined }); });
        const id = derivedID(s.id, "row", t, String(n));
        this.addRow(s, id, undefined, { id, file: undefined, title: [{ t, m: {} }], icon: null, cells });
        this.findings.add(KIND.rowCSV, `${s.title || "Untitled"} / ${t}${unsure.has(r) ? " (several rows have this title and nothing tells them apart: compare them)" : ""}`);
        this.noFile(s, s.rows.get(id)!);
        this.findings.add(KIND.rowNoID, `${s.title || "Untitled"} / ${t}`);
      }
    }
  }

  // MARK: Orte der Datenbanken

  private placeContainers() {
    for (const c of this.containers.values()) {
      if (c.table) c.parent = c.table.inline ? c.table.page : this.parents.get(c.table.page);
      if (c.parent !== undefined && this.dropped.has(c.parent)) { this.containers.delete(c.id); continue; }
      const line = this.d.databases.get(c.id);
      if (line?.title !== undefined && line.title !== "") c.title = line.title;
      if (line && line.views.length === 0) this.findings.add(KIND.noViews, `“${c.title || "Untitled"}” (${c.id})`);
    }
    // Quellen, die nur über Verweise oder Zeilen bekannt sind: ihre Datenbank hat keinen eigenen Ort im Export.
    for (const s of this.sources.values()) {
      if (this.containers.has(s.database)) continue;
      const line = this.d.databases.get(s.database);
      if (s.rows.size === 0) { this.sources.delete(s.id); this.findings.add(KIND.notExported, `“${s.title || "Untitled"}” (${s.database})`); continue; }
      const folder = [...this.folders].find(([, ds]) => ds === s.id)?.[0];
      const up = folder === undefined ? undefined : this.owners.get(dirname(folder))?.[0];
      // Lag sie in einer Vorlage, die wegbleibt, gehen ihre Zeilen nicht mit: sie steht oben und im Bericht.
      const parent = up !== undefined && this.dropped.has(up) ? undefined : up;
      this.containers.set(s.database, { id: s.database, kind: "own", sources: [s.id], table: undefined, described: line !== undefined, title: line?.title ?? s.title, parent });
      if (parent === undefined) this.findings.add(KIND.noPlace, `“${s.title || "Untitled"}” (${s.database})`);
      if (!line) { this.undescribed.push(s.database); this.findings.add(KIND.noLine, `“${s.title || "Untitled"}” (${s.database}) – schema known from another line`); }
    }
  }

  // MARK: Schema

  private readonly byName = new Map<string, Map<string, OfflineProperty>>();
  private cellsOf(s: Source, p: OfflineProperty): Cell[] {
    return [...s.rows.values()].flatMap((r) => [...r.cells].flatMap(([n, c]) => (this.byName.get(s.id)?.get(n) === p ? [c] : [])));
  }

  private schemas() {
    for (const s of this.sources.values()) {
      const names = new Map<string, OfflineProperty>();
      this.byName.set(s.id, names);
      const label = (n: string) => `${s.title || "Untitled"} / ${n}`;
      if (!s.properties.some((p) => p.type === "title")) {
        const n = this.shown.find((x) => x.source === s.id)?.table.columns.find((c) => c.type === "title")?.name;
        s.properties.unshift({ id: "title", name: n || "Name", type: "title" });
      }
      const columns = new Map(s.columns);
      for (const r of s.rows.values()) for (const [n, c] of r.cells) if (columns.get(n) === undefined) columns.set(n, c.type);
      for (const [n, seen] of columns) {
        let p = propertyNamed(s.properties, n);
        if (!p) {
          const cells = [...s.rows.values()].flatMap((r) => { const c = r.cells.get(n); return c ? [c.node] : []; });
          p = { id: columnFromName(n), name: n, type: seen ?? apiFromBased(guessType(cells)) ?? "rich_text" };
          s.properties.push(p);
          if (s.described) this.findings.add(KIND.extra, label(n));
        } else if (seen !== undefined && seen !== p.type) this.findings.add(KIND.typeDiffers, `${label(n)}: ${seen} in the export, ${p.type} in the description`);
        names.set(n, p);
      }
      for (const p of s.properties) {
        const cells = this.cellsOf(s, p), filled = cells.filter((c) => !isBlank(c));
        if (p.type === "number" || p.type === "formula" || p.type === "rollup") {
          const f = numberFormat(filled.map(cellText));
          if (f !== undefined) p.format ??= f === "numberWithCommas" ? "number_with_commas" : f;
        }
        if (p.type === "formula" || p.type === "rollup") {
          p.result = filled.length === 0 ? p.declared ?? "string" : filled.every(hasCheckbox) ? "boolean" : filled.every((c) => NUMBER.test(cellText(c))) ? "number"
            : filled.every((c) => c.node.first((n) => n.tag === "time") !== undefined && cellDate(cellText(c)).complete) ? "date" : "string";
        }
        if (p.type === "select" || p.type === "multi_select" || p.type === "status") {
          p.options ??= [];
          if (p.type === "status" && !p.groups) p.groups = [["to_do", "To-do", "gray"], ["in_progress", "In progress", "blue"], ["complete", "Complete", "green"]].map(([id, name, color]) => ({ id: id!, name: name!, color: color!, option_ids: [] }));
          for (const c of filled) {
            for (const [name, color] of this.options(c, p)) {
              if (this.option(p, name)) continue;
              p.options.push({ id: "", name, color: color.replace(/Background$/, "_background") });
              if (s.described) this.findings.add(KIND.option, `${label(p.name)}: ${name}`);
              // Ohne Beschreibung sagt nur die Farbe, wohin eine Statusoption gehört (Notions Vorgabe).
              if (p.type === "status" && !s.described) p.groups!.find((g) => g.id === (color === "green" ? "complete" : color === "blue" ? "in_progress" : "to_do"))!.option_ids.push(name);
            }
          }
        }
        if (p.type === "relation") {
          if (p.target === undefined) {
            const votes = new Map<string, number>();
            for (const c of filled) for (const id of relationIDs(c).ids) { const t = this.rowSource.get(id); if (t !== undefined) votes.set(t, (votes.get(t) ?? 0) + 1); }
            p.target = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0];
          }
          if (p.target === undefined || !this.sources.has(p.target)) this.findings.add(KIND.relationTarget, label(p.name));
        }
      }
    }
    this.formulas();
    this.pairRelations();
    for (const s of this.sources.values()) for (const p of s.properties) finishIDs(s.id, p);
  }

  /** Welche Formeln Based selbst rechnet: der Ausdruck muss sich übersetzen lassen und finden, wovon er spricht. */
  private formulas() {
    const everywhere = [...this.sources.values()].flatMap((s) => s.properties);
    // Based sucht Spalten ohne Groß und Klein.
    const named = (list: readonly OfflineProperty[], n: string) => list.filter((q) => q.name.toLowerCase() === n.toLowerCase());
    const usable = (q: OfflineProperty) => (q.type === "relation" ? q.target !== undefined && this.sources.has(q.target) : q.type !== "rollup" || q.result !== "string");
    const why = (s: Source, expression: string): string | undefined => {
      const text = convertNotionFormula(expression, new Map());
      if (text === undefined) return "unknown function or syntax";
      const e = new Formula(text).expr;
      for (const n of referencedProperties(e)) if (!named(s.properties, n).some(usable)) return `“${n}” is missing or only text here`;
      for (const n of pageProperties(e)) if (!named(everywhere, n).some(usable)) return `“${n}” of a related page is missing or only text here`;
      return undefined;
    };
    for (const s of this.sources.values()) for (const p of s.properties) {
      if (p.type !== "formula" && p.type !== "rollup") continue;
      const problem = p.expression === undefined ? undefined : why(s, p.expression);
      p.live = p.expression !== undefined && problem === undefined;
      if (p.live) continue;
      const kept = `${s.title || "Untitled"} / ${p.name} (${p.type}, kept as ${p.result === "string" ? "text" : p.result})`;
      this.findings.add(problem === undefined ? KIND.computed : KIND.formula, problem === undefined ? kept : `${kept}: ${problem}`);
    }
  }

  private option(p: OfflineProperty, name: string) { return p.options?.find((o) => o.name === name) ?? p.options?.find((o) => squash(o.name) === squash(name)); }

  /** Optionen einer Zelle. Ohne Chips (CSV) trennen Kommas; ein bekannter Name mit Komma gilt ganz. */
  private options(c: Cell, p: OfflineProperty): [string, string][] {
    const whole = cellText(c);
    if ((p.type !== "multi_select" || this.option(p, whole)) && c.node.first((n) => n.has("selected-value") || n.has("status-value")) === undefined) return whole === "" ? [] : [[whole, "default"]];
    return optionValues(c.node);
  }

  /**
   * Gegenrichtungen und Kennungen der Relationen. Die `propertyUrl` einer Relation nennt die Gegenspalte in der
   * Zielquelle, nicht die Spalte selbst; ihre eigene Kennung steht deshalb bei der Gegenspalte. Gibt es mehrere
   * Relationen zwischen zwei Quellen, entscheiden bekannte Kennungen, dann die Werte (dieselben Paare, nur umgekehrt),
   * dann, was übrig bleibt. Was offen bleibt, wird nicht verbunden und steht im Bericht.
   */
  private pairRelations() {
    interface R { s: Source; p: OfflineProperty }
    const all: R[] = [...this.sources.values()].flatMap((s) => s.properties.filter((p) => p.type === "relation" && p.target !== undefined && this.sources.has(p.target)).map((p) => ({ s, p })));
    const taken = new Set([...this.sources.values()].flatMap((s) => s.properties.filter((p) => p.own).map((p) => `${s.id}/${p.id}`)));
    const setID = (s: Source, p: OfflineProperty, id: string) => { const k = `${s.id}/${id}`; if (!p.own && id !== "title" && !taken.has(k)) { taken.add(k); p.id = id; p.own = true; } };
    // Eine Adresse in der eigenen Quelle kann nur die Spalte selbst meinen – außer die Relation zeigt auf ihre Quelle.
    for (const s of this.sources.values()) for (const p of s.properties) if (p.url?.source === s.id && p.type !== "title" && (p.type !== "relation" || p.target !== s.id)) setID(s, p, p.url.id);
    const links = new Map<OfflineProperty, Set<string>>();
    for (const { s, p } of all) {
      const set = new Set<string>();
      for (const r of s.rows.values()) for (const [n, c] of r.cells) if (this.byName.get(s.id)?.get(n) === p) for (const id of relationIDs(c).ids) if (this.rowSource.get(id) === p.target) set.add(`${r.id}|${id}`);
      links.set(p, set);
    }
    const mirrored = (a: R, b: R) => { const x = links.get(a.p)!, y = links.get(b.p)!; return x.size > 0 && x.size === y.size && [...x].every((k) => y.has(k.split("|").reverse().join("|"))); };
    /** Kennung der Gegenspalte, wie die Relation sie nennt. */
    const other = ({ p }: R) => (p.url !== undefined && p.url.source === p.target && !(p.own && p.url.id === p.id) ? p.url.id : undefined);
    const denies = (a: R, b: R) => { const id = other(a); return id !== undefined && b.p.own === true && b.p.id !== id; };
    const names = (a: R, b: R) => b.p.own === true && other(a) === b.p.id;
    const free = (r: R) => (r.p.synced ? [] : all.filter((q) => q.p !== r.p && !q.p.synced && q.s.id === r.p.target && q.p.target === r.s.id && !denies(r, q) && !denies(q, r)));
    const only = (r: R, test: (a: R, b: R) => boolean) => {
      const mine = free(r).filter((q) => test(r, q)), hit = mine.length === 1 ? mine[0]! : undefined;
      return hit && free(hit).filter((q) => test(hit, q)).length === 1 ? hit : undefined;
    };
    const rules: ((a: R, b: R) => boolean)[] = [(a, b) => names(a, b) || names(b, a), mirrored, (a, b) => other(a) !== undefined && other(b) !== undefined];
    const pairs: [R, R][] = [];
    const step = (): boolean => {
      for (const rule of rules) for (const r of all) {
        const hit = only(r, rule);
        if (!hit) continue;
        const [there, here] = [other(r), other(hit)];
        r.p.synced = { id: "", name: hit.p.name };
        hit.p.synced = { id: "", name: r.p.name };
        if (there !== undefined) setID(hit.s, hit.p, there);
        if (here !== undefined) setID(r.s, r.p, here);
        pairs.push([r, hit]);
        return true;
      }
      return false;
    };
    // Jedes gefundene Paar schließt anderswo etwas aus, deshalb danach von vorn.
    while (step());
    for (const r of all) if (free(r).length > 0) this.findings.add(KIND.relationPair, `${r.s.title || "Untitled"} / ${r.p.name}`);
    for (const [a, b] of pairs) { a.p.synced!.id = b.p.id; b.p.synced!.id = a.p.id; }
  }

  // MARK: Antworten in der Form der API

  private valueJSON(p: OfflineProperty, c: Cell, row: string, where: string): JSONValue | undefined {
    const v = (type: string, body: JSONValue): JSONValue => ({ id: p.id, type, [type]: body });
    const rich = () => richJSON(this.text.cellText(c.node.children, c.file, row), this.alias);
    const unread = () => { this.findings.add(KIND.value, `${where}: “${cellText(c).slice(0, 80)}”`); return undefined; };
    const raw = cellText(c);
    if (p.type === "checkbox") return v("checkbox", checked(c));
    if (isBlank(c)) return undefined;
    const date = () => { const d = cellDate(raw); if (!d.complete) unread(); return d.date; };
    switch (p.type) {
      case "title": case "button": return undefined;
      // Der Export nennt nur den angezeigten Text; der Mapper macht aus der Spalte ohnehin Text.
      case "verification": return /^unverified$/i.test(raw) ? undefined : v("rich_text", rich());
      case "number": { const n = parseNotionNumber(raw); return n === undefined ? unread() : v("number", n); }
      case "select": case "status": { const o = this.options(c, p)[0], hit = o && this.option(p, o[0]); return hit ? v(p.type, { id: hit.id, name: hit.name, color: hit.color }) : unread(); }
      case "multi_select": return v("multi_select", this.options(c, p).flatMap(([n]) => { const hit = this.option(p, n); return hit ? [{ id: hit.id, name: hit.name, color: hit.color }] : []; }));
      case "date": { const d = date(); return d ? v("date", dateJSON(d)) : undefined; }
      case "people": return v("people", people(c.node).map((name) => ({ object: "user", name })));
      case "created_by": case "last_edited_by": { const name = people(c.node)[0]; return name === undefined ? undefined : v(p.type, { object: "user", name }); }
      case "created_time": case "last_edited_time": { const d = date(); return d ? v(p.type, iso(d.start)) : undefined; }
      case "files": return v("files", this.files(c));
      case "url": return v("url", c.node.first((n) => n.tag === "a")?.attr("href") ?? raw);
      case "email": return v("email", (c.node.first((n) => n.tag === "a")?.attr("href") ?? raw).replace(/^mailto:/, ""));
      case "phone_number": return v("phone_number", (c.node.first((n) => n.tag === "a")?.attr("href") ?? raw).replace(/^tel:/, ""));
      case "unique_id": { const m = /^(?:(.*)-)?(\d+)$/.exec(raw); return m ? v("unique_id", { prefix: m[1] ?? null, number: Number(m[2]) }) : unread(); }
      case "place": return v("place", { name: raw });
      case "relation": {
        if (p.target === undefined || !this.sources.has(p.target)) return v("rich_text", rich());
        const { ids, unlinked } = relationIDs(c);
        if (unlinked > 0) this.findings.add(KIND.relationLink, `${where}: “${raw.slice(0, 80)}”`);
        return ids.length === 0 ? undefined : v("relation", ids.map((id) => ({ id })));
      }
      case "formula": case "rollup": {
        if (p.result === "number") { const n = parseNotionNumber(raw)!; return p.format !== undefined && !p.live ? v("number", n) : v(p.type, { type: "number", number: n }); }
        if (p.result === "boolean") return v(p.type, { type: "boolean", boolean: checked(c) });
        if (p.result === "date") return v(p.type, { type: "date", date: dateJSON(date()!) });
        return v(p.type, { type: "string", string: raw });
      }
      default: return v("rich_text", rich());
    }
  }

  private files(c: Cell): JSONValue {
    const links = c.node.all((n) => n.tag === "a" && n.attr("href") !== undefined);
    if (links.length === 0) return cellText(c).split(",").map((s) => s.trim()).filter((s) => s !== "").map((name) => ({ name }));
    return links.map((a): JSONValue => {
      const href = a.attr("href")!, bare = href.split(/[?#]/)[0]!, plainPath = removingPercentEncoding(bare) ?? bare;
      const name = a.textContent || basename(plainPath);
      if (href.includes("://")) return { name, type: "external", external: { url: href } };
      const path = joinPath(dirname(c.file), plainPath), file = this.index.files.match(path) ?? path;
      if (this.index.files.isFile(file)) return { name, type: "file", file: { url: exportFileURL(file) } };
      this.findings.add(KIND.file, file);
      return { name };
    });
  }

  private pageJSON(id: string, title: JSONValue, icon: JSONValue, cover: JSONValue, parent: JSONValue, titleName = "title"): Obj {
    return { object: "page", id, icon, cover, parent, properties: { [titleName]: { id: "title", type: "title", title } } };
  }

  /** Titel einer Zeile, solange keine zweite in ihrer Quelle so heißt. */
  private readonly titles = new Map<string, Map<string, number>>();
  private uniqueTitle(id: string): string | undefined {
    const s = this.sources.get(this.rowSource.get(id) ?? ""), title = (r: Row) => plain(r.title) || "Untitled";
    if (!s) return undefined;
    let n = this.titles.get(s.id);
    if (!n) { n = new Map(); for (const r of s.rows.values()) n.set(title(r), (n.get(title(r)) ?? 0) + 1); this.titles.set(s.id, n); }
    const t = title(s.rows.get(id)!);
    return n.get(t) === 1 ? t : undefined;
  }

  build(): { api: OfflineAPI; stats: OfflineStats } {
    const rich = (runs: Run[]) => richJSON(runs, this.alias);
    const under = (id: string | undefined): JSONValue => (id === undefined ? { type: "workspace", workspace: true } : { type: "page_id", page_id: id });
    const api: OfflineAPI = { pages: new Map(), databases: new Map(), sources: new Map(), rows: new Map(), views: new Map(), contentless: this.rowsWithoutFile };
    for (const p of this.scan.pages.values()) {
      if (p.database || this.rowSource.has(p.id) || this.dropped.has(p.id)) continue;
      api.pages.set(p.id, this.pageJSON(p.id, rich(p.title), p.icon, p.cover, under(this.parents.get(p.id))));
    }
    const schemaJSON = (p: OfflineProperty): JSONValue => (p.format !== undefined && p.result === "number" && !p.live
      // Eine Formel mit „%“ oder „€“ bleibt als Zahl mit ihrem Format lesbar.
      ? { id: p.id, name: p.name, type: "number", number: { format: p.format }, description: `${p.description === undefined ? "" : p.description + " "}${p.type === "formula" ? "Formula" : "Rollup"} in Notion${p.expression === undefined ? "" : ": " + p.expression} — imported as values.` } : propertyJSON(p));
    for (const s of this.sources.values()) {
      const line = this.d.sources.get(s.id);
      const titleProperty = s.properties.find((p) => p.type === "title")!;
      const rows: string[] = [];
      for (const r of s.rows.values()) {
        const page = this.pageJSON(r.id, rich(r.title), r.icon, r.page?.cover ?? null, { type: "data_source_id", data_source_id: s.id }, titleProperty.name);
        const values: [string, JSONValue][] = [];
        for (const [n, c] of r.cells) {
          const p = this.byName.get(s.id)!.get(n)!;
          const v = this.valueJSON(p, c, r.id, `${s.title || "Untitled"} / ${plain(r.title) || "Untitled"} / ${p.name}`);
          if (v === undefined) continue;
          values.push([p.name, v]);
          if (["created_time", "last_edited_time", "created_by", "last_edited_by"].includes(p.type)) page[p.type] = at(v, p.type)!;
        }
        // Nicht einzeln zuweisen: ein Spaltenname wie „__proto__“ ginge dabei verloren.
        page.properties = Object.fromEntries([...Object.entries(page.properties as Obj), ...values]);
        api.pages.set(r.id, page);
        rows.push(r.id);
      }
      api.rows.set(s.id, rows);
      const icon = describedIcon(line?.state.icon, this.findings);
      api.sources.set(s.id, { object: "data_source", id: s.id, parent: { type: "database_id", database_id: s.database }, title: text(s.title), icon,
        properties: Object.fromEntries(s.properties.map((p) => [p.name, schemaJSON(p)])) });
    }
    for (const c of this.containers.values()) {
      const line = this.d.databases.get(c.id), file = this.scan.pages.get(c.id);
      const sources = c.sources.filter((x) => this.sources.has(x));
      const views = (line?.views ?? []).filter((v) => {
        if (this.sources.has(v.source)) return true;
        this.findings.add("Views left out because their data source isn't in the export", `“${jstr(v.json.name) ?? ""}” of ${c.title || c.id}`);
        return false;
      }).map((v) => viewJSON(v, c.id, { properties: (ds) => this.sources.get(ds)!.properties, pageTitle: (id) => this.uniqueTitle(id), findings: this.findings }));
      // Ein Verweis ohne Ansichten zeigt eine schlichte Tabelle, mit derselben Kennung wie der Platzhalter des Hybrid-Wegs.
      if (c.kind === "linked" && views.length === 0 && sources[0] !== undefined) {
        views.push({ object: "view", id: derivedID(c.id, "view"), name: "Table", type: "table", data_source_id: sources[0], parent: { type: "database_id", database_id: c.id }, filter: null, sorts: [], configuration: { type: "table" } });
      }
      api.views.set(c.id, views);
      // Einen Verweis im Inhalt nennt die API nicht als Datenbank; nur einer mit eigener Datei braucht seinen Platz im Baum.
      if (c.kind === "linked" && c.table?.inline !== false) continue;
      const own = this.d.sources.get(sources[0] ?? "");
      api.databases.set(c.id, { object: "database", id: c.id, title: text(c.title || (own ? sourceName(own) : "")), is_inline: line?.inline ?? c.table?.inline ?? false,
        icon: describedIcon(own?.state.icon, new OfflineFindings()) ?? file?.icon ?? null, cover: file?.cover ?? null, description: file ? rich(file.description) : [], parent: under(c.parent), data_sources: sources.map((id) => ({ id })) });
    }
    const linked = [...this.containers.values()].filter((c) => c.kind === "linked").length;
    const rows = [...api.rows.values()].reduce((n, r) => n + r.length, 0);
    return { api, stats: { pages: api.pages.size - rows, rows, databases: this.containers.size - linked, linkedDatabases: linked, sources: this.sources.size,
      undescribed: [...new Set(this.undescribed)], notExported: [...this.d.databases.keys()].filter((id) => !this.containers.has(id)) } };
  }

  /** Alle Kennungen, unter denen Notion eine Datenbank dieses Exports kennt. */
  containerIDs() { return { own: [...this.containers.values()].filter((c) => c.kind === "own").map((c) => c.id), linked: [...this.containers.values()].filter((c) => c.kind === "linked").map((c) => c.id), blocks: [...this.aliases.keys()] }; }
}

interface OfflineAPI {
  pages: Map<string, JSONValue>; databases: Map<string, JSONValue>; sources: Map<string, JSONValue>; rows: Map<string, string[]>; views: Map<string, JSONValue[]>;
  /** Seiten ohne Datei im Export: ihr Inhalt ist leer. */
  contentless: ReadonlySet<string>;
}

const encoder = new TextEncoder();
const PAGE = 100;

/** Beantwortet die Leseanfragen des Hybrid-Imports aus dem Speicher; Dateien kommen aus dem ZIP. Kein Netz. */
function offlineTransport(api: OfflineAPI, index: NotionExportIndex): NotionTransport {
  const viewByID = new Map([...api.views.values()].flat().map((v) => [jstr(at(v, "id"))!, v]));
  const list = (results: JSONValue[], cursor: string | null | undefined): JSONValue => {
    const start = Number(cursor ?? 0), end = start + PAGE, more = end < results.length;
    return { object: "list", results: results.slice(start, end), has_more: more, next_cursor: more ? String(end) : null };
  };
  const everything = [...[...api.pages.values()].filter((p) => at(p, "parent", "type") !== "data_source_id"), ...api.databases.values()];
  const refs = (views: JSONValue[]) => views.map((v): JSONValue => ({ object: "view", id: at(v, "id")! }));
  const answer = (method: string, path: string, query: URLSearchParams, body: JSONValue | undefined): JSONValue | undefined => {
    const [kind, id = "", sub] = path.split("/");
    const cursor = jstr(at(body, "start_cursor")) ?? query.get("start_cursor");
    if (method === "POST") {
      if (path === "search") return list(everything, cursor);
      // Ein Filter (Namen zu Personen-IDs) lässt sich ohne Netz nicht beantworten.
      if (kind === "data_sources" && sub === "query" && api.rows.has(id)) return list(at(body, "filter") !== undefined ? [] : api.rows.get(id)!.map((r) => api.pages.get(r)!), cursor);
      return undefined;
    }
    if (method !== "GET") return undefined;
    if (path === "users") return list([], undefined);
    if (path === "users/me") return { object: "user", type: "bot" };
    if (kind === "pages" && sub === undefined) return api.pages.get(id);
    if (kind === "databases" && sub === undefined) return api.databases.get(id);
    if (kind === "data_sources" && sub === undefined) return api.sources.get(id);
    if (kind === "blocks" && sub === "children") return api.contentless.has(id) ? list([], undefined) : undefined;
    if (path === "views") {
      const source = query.get("data_source_id"), container = query.get("database_id") ?? "";
      const views = source !== null ? [...viewByID.values()].filter((v) => at(v, "data_source_id") === source) : api.views.get(container);
      return views === undefined ? undefined : list(refs(views), cursor);
    }
    if (kind === "views" && sub === undefined) return viewByID.get(id);
    return undefined;
  };
  return {
    send(method, url, _headers, body, signal) {
      if (signal?.aborted) return Promise.reject(new DOMException("aborted", "AbortError"));
      if (url.startsWith(EXPORT_FILE)) {
        const data = method === "GET" ? index.files.read(url.slice(EXPORT_FILE.length).split("/").map(decodeURIComponent).join("/")) : undefined;
        index.release();
        return Promise.resolve({ status: data === undefined ? 404 : 200, headers: {}, body: data ?? new Uint8Array(0) });
      }
      const u = new URL(url);
      const r = answer(method, u.pathname.replace(/^\/v1\//, ""), u.searchParams, body === undefined ? undefined : (JSON.parse(body) as JSONValue));
      return Promise.resolve({ status: r === undefined ? 404 : 200, headers: {}, body: encoder.encode(JSON.stringify(r ?? { object: "error", code: "object_not_found", message: "Not in the export or the description" })) });
    },
  };
}

export const EMPTY_DESCRIPTION = (): NotionDescription => ({ databases: new Map(), sources: new Map(), errors: [], findings: new OfflineFindings() });

/** Export und Beschreibung lesen und zusammenführen. Schreibt nichts und fragt nichts im Netz. */
export async function offlineNotionSource(index: NotionExportIndex, description: NotionDescription, o: ScanOptions = {}): Promise<OfflineNotionSource> {
  const a = new Assembly(index, await scanExport(index, o), description);
  a.run();
  const { api, stats } = a.build();
  return { transport: offlineTransport(api, index), findings: a.findings, stats, rowsWithoutFile: a.rowsWithoutFile };
}

/**
 * Kennungen aller Datenbank-Container im Export: eigene, verknüpfte, und Blöcke, deren Kennung von der ihrer Datenbank
 * abweicht (`blocks`). Ohne Beschreibung ist die Einteilung eine Schätzung nach den Ordnern, die Kennungen nicht.
 */
export async function notionExportDatabases(index: NotionExportIndex, o: ScanOptions = {}): Promise<{ own: string[]; linked: string[]; blocks: string[] }> {
  const a = new Assembly(index, await scanExport(index, o), EMPTY_DESCRIPTION());
  a.run();
  return a.containerIDs();
}

export { KIND as OFFLINE_FINDING };
