// BSD-217: übersetzt einen `NotionSnapshot` (rohe API-Objekte) in Based-Blöcke, -Datenbanken und -Ansichten (Port von
// Swift `NotionAPIMapper`). IDs sind Notions eigene: ein zweiter Import derselben Seite aktualisiert sie an Ort und
// Stelle. Reine Funktion über den Snapshot; Golden Fixtures: fixtures/import/notion-api.utc.json.
import { stampDay } from "../../model/calendar-day.js";
import type { JSONValue } from "../../json.js";
import { canonicalStringify, SWIFT_REFERENCE_DATE_UNIX_MS } from "../../json.js";
import type { Block, BlockProps, Database, DatabaseView, PropertySchema, PropertyValue, RichText } from "../../model/records.js";
import type { FilterCondition, FilterGroup, FilterItem, FilterValue } from "../../model/records.js";
import { Formula, FUNCTION_NAMES, referencedProperties } from "../../query/formula.js";
import { plainNumber } from "../../query/value.js";
import { formatDateValue } from "../../store/conversion.js";
import { DASHBOARD_COLUMNS, defaultViewName, evenWidths } from "../../store/database-ops.js";
import { FIRST_KEY, keyBetween } from "../../sortkeys.js";
import { ZERO_STAMP } from "../../hlc.js";
import { ImportBuilder, type AssetRef } from "../builder.js";
import { derivedID, notionUUID, removingPercentEncoding } from "../importids.js";
import { notionAnchor, notionPageLink } from "./client.js";
import { localizedStandardCompare } from "../../query/value.js";
import { normalize, toRichText, type Marks, type Run } from "../runs.js";
import type { ImportPlace } from "../import-places.js";
import { at, emptySnapshot, INLINE_LIMIT, jarr, jobj, jstr, nid, notionFileKey, notionTitle, viewSource, widgetIDs, templateIDs, type NotionFile, type NotionSnapshot } from "./crawler.js";
import { IMPORT_TEMPLATES_KEY, type ImportedTemplates } from "../import-origin.js";

type DateValue = { start: number; end?: number; includeTime: boolean };
type ViewProperty = NonNullable<DatabaseView["properties"]>[number];
type ChartConfig = NonNullable<DatabaseView["chart"]>;
type Obj = { [k: string]: JSONValue };
/** Ergebnis einer Filterbedingung: `none` = in Notion ohne Wirkung (leer), `lost` = Based kann sie nicht ausdrücken. */
type MappedFilter = FilterItem | "none" | "lost";
type StampKind = "created_time" | "last_edited_time";

const TITLE_ID = "title";
const AVAILABLE_VIEWS = ["table", "board", "list", "gallery", "calendar", "timeline", "chart", "map", "form", "dashboard"];
const VIEW_TYPES = ["board", "calendar", "chart", "dashboard", "feed", "form", "gallery", "list", "map", "table", "timeline"];
const TCOLORS = new Set(["default", "gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red",
  "grayBackground", "brownBackground", "orangeBackground", "yellowBackground", "greenBackground", "blueBackground", "purpleBackground", "pinkBackground", "redBackground"]);
const tcolor = (s: string | undefined, fallback: string) => (s !== undefined && TCOLORS.has(s) ? s : fallback);
const num = (v: JSONValue | undefined) => (typeof v === "number" ? v : undefined);
const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);
const pct = (s: string) => removingPercentEncoding(s) ?? s;
const isEmptyRT = (t: RichText) => (typeof t === "string" ? t === "" : t.length === 0);
const plainRT = (t: RichText) => (typeof t === "string" ? t : t.map((r) => r.t ?? "").join(""));
/** Swift `JSONValue.text`: sortierte Schlüssel, „/“ maskiert. */
const swiftJSONText = (v: JSONValue | undefined) => (v === undefined ? "null" : canonicalStringify(v).replaceAll("/", "\\/"));
const ISO_FULL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/;

export function notionColor(s: string | undefined): string | undefined {
  if (s === undefined || s === "default") return undefined;
  const c = s.endsWith("_background") ? s.slice(0, -"_background".length) + "Background" : s;
  return TCOLORS.has(c) ? c : undefined;
}

export function numberFormat(s: string | undefined): string | undefined {
  if (s === undefined || s === "number") return undefined;
  const map: Record<string, string> = { number_with_commas: "numberWithCommas", percent: "percent", euro: "euro", pound: "pound", yen: "yen", franc: "franc",
    rupee: "rupee", won: "won", yuan: "yuan", real: "real", ruble: "ruble", lira: "lira" };
  return map[s] ?? (s.endsWith("dollar") ? "dollar" : "numberWithCommas");
}

export function rollupFunction(s: string | undefined): string | undefined {
  const map: Record<string, string> = {
    show_original: "showOriginal", show_unique: "showOriginal", count: "countAll", count_all: "countAll", count_values: "countValues",
    unique: "countUnique", count_unique_values: "countUnique", empty: "countEmpty", count_empty: "countEmpty", not_empty: "countNotEmpty",
    count_not_empty: "countNotEmpty", percent_empty: "percentEmpty", percent_not_empty: "percentNotEmpty", sum: "sum", average: "average",
    median: "median", min: "min", max: "max", range: "range", earliest_date: "earliest", latest_date: "latest", date_range: "dateRange",
    checked: "checked", unchecked: "unchecked", percent_checked: "percentChecked", percent_unchecked: "percentUnchecked",
  };
  return map[s ?? "show_original"];
}

const PLACEHOLDER = /\{\{notion:block_property:([^:}]+)(?::[^}]*)?\}\}/g;
/** Texte in Anführungszeichen und Kommentare: ein Spaltenname wie „Price (USD)“ ist kein Funktionsaufruf. */
const FORMULA_TEXT = /"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|“(?:\\[\s\S]|[^”\\])*”|\/\*[\s\S]*?\*\//g;
const replacePlaceholders = (s: string, f: (id: string) => string) => s.replace(PLACEHOLDER, (_m, id: string) => f(id));

/** `{{notion:block_property:ID:…}}` → `prop("Name")`; `undefined`, wenn Based die Formel nicht auswerten kann. */
export function convertNotionFormula(expr: string, names: ReadonlyMap<string, string>): string | undefined {
  if (expr === "") return undefined;
  let ok = true;
  const out = replacePlaceholders(expr, (id) => {
    const n = names.get(pct(id)) ?? names.get(id);
    if (n === undefined) { ok = false; return 'prop("?")'; }
    return 'prop("' + n.replace(/["\\]/g, "\\$&") + '")';
  });
  if (!ok) return undefined;
  try { new Formula(out); } catch { return undefined; }
  const known = new Set<string>(FUNCTION_NAMES);
  for (const m of out.replace(FORMULA_TEXT, '""').matchAll(/([A-Za-z_][A-Za-z0-9_]*)\s*\(/g)) if (!known.has(m[1]!)) return undefined;
  return out;
}

export function readableNotionFormula(expr: string, names: ReadonlyMap<string, string>): string {
  return replacePlaceholders(expr, (id) => `prop("${names.get(pct(id)) ?? names.get(id) ?? id}")`);
}

/** Merkmal einer Datenquelle, die nicht von Notion kommt, sondern aus einem Export, der vielleicht nicht jede Spalte nennt. */
export const SOME_COLUMNS = "based_some_columns";
/** Spalten, deren Wert Notion selbst bestimmt. */
const COMPUTED_TYPES: ReadonlySet<string> = new Set(["formula", "rollup", "unique_id", "created_time", "last_edited_time", "created_by", "last_edited_by", "last_visited_time", "button", "verification"]);
const isBlankValue = (v: JSONValue | undefined) => v === undefined || v === null || v === "" || (Array.isArray(v) ? v.length === 0 : typeof v === "object" && Object.keys(v).length === 0);

/** Adresse einer Seite in Notion, wenn nur ihre ID bekannt ist. */
export const notionPageURL = (id: string) => "https://www.notion.so/" + id.replaceAll("-", "");
export const notionPropertyID = (ds: string, notionID: string) => derivedID(ds, "prop", pct(notionID));
const sameID = (a: string, b: string) => a === b || pct(a) === pct(b);

/** Swift-Datum (Sekunden seit 2001) aus ISO-Zeit. */
function isoSeconds(s: string): number | undefined {
  if (!ISO_FULL.test(s)) return undefined;
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? (ms - SWIFT_REFERENCE_DATE_UNIX_MS) / 1000 : undefined;
}
function daySeconds(s: string): number | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return undefined;
  return (new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() - SWIFT_REFERENCE_DATE_UNIX_MS) / 1000;
}

export interface NotionMapOptions {
  /**
   * Nur der Inhalt einzelner Seiten liegt vor (Hybrid): welche Ziele es in Based gibt, weiß erst, wer den Inhalt
   * einsetzt. Links behalten deshalb ihre Notion-Adresse, Seitenerwähnungen tragen sie zusätzlich als Link.
   */
  assumeImported?: boolean;
}

const NOT_SHARED = "its database isn't shared with the integration";

export function mapNotionSnapshot(snap: NotionSnapshot, builder: ImportBuilder, opts: NotionMapOptions = {}): void {
  new Mapper(snap, builder, opts).run();
}

/** Eine verknüpfte Datenbank: ihr Container auf der Seite, ihre Ansichten und die Quellen, die sie zeigen. */
export interface NotionLinkedDatabase {
  container: string;
  views: JSONValue[];
  /** Datenquelle → API-Objekt mit Schema. */
  sources: ReadonlyMap<string, JSONValue>;
  users?: ReadonlyMap<string, string>;
  /** Relationsziele, die Notion nicht hergibt: solche Spalten sind in Based Text, wie beim Import der Quelle selbst. */
  missing?: ReadonlySet<string>;
}

/** Spalte „Created time“ / „Last edited time“, die Notion nicht führt, ein Filter oder eine Sortierung aber braucht. */
export const stampPropertyID = (ds: string, kind: StampKind) => derivedID(ds, "prop", kind);

export interface MappedLinkedDatabase {
  views: DatabaseView[];
  notes: string[];
  /** Zeitspalten, auf die sich die Ansichten beziehen und die der Quelle vielleicht noch fehlen. */
  properties: { databaseID: string; property: PropertySchema }[];
}

/** Ansichten einer verknüpften Datenbank übersetzen, ohne deren Quelle noch einmal zu importieren. */
export function mapLinkedDatabase(linked: NotionLinkedDatabase, now?: () => number): MappedLinkedDatabase {
  const snap = emptySnapshot();
  snap.views.set(linked.container, linked.views);
  for (const [id, n] of linked.users ?? []) snap.users.set(id, n);
  for (const [id, src] of linked.sources) {
    snap.dataSources.set(id, src);
    // Ziele von Relationen müssen bekannt sein, sonst gilt die Eigenschaft als Text und ihr Filter passt nicht.
    for (const prop of Object.values(jobj(at(src, "properties")) ?? {})) {
      const db = nid(at(prop, "relation", "database_id"));
      const target = nid(at(prop, "relation", "data_source_id")) ?? db;
      if (target !== undefined && linked.missing?.has(target)) continue;
      if (target === db && db !== undefined) snap.databases.set(db, { id: db, data_sources: [{ id: db }] });
      if (target && !linked.sources.has(target)) snap.dataSources.set(target, {});
    }
  }
  const builder = new ImportBuilder({ createdBy: null, now });
  const mapper = new Mapper(snap, builder);
  mapper.runLinked(linked.container, [...linked.sources.keys()]);
  return { views: [...builder.views], notes: [...builder.notes], properties: mapper.stampProperties };
}

/** Zahl der einzelnen Bedingungen in einem Notion-Filter. */
function leafCount(f: JSONValue): number {
  const items = at(f, "and") ?? at(f, "or");
  return Array.isArray(items) ? items.reduce<number>((n, x) => n + leafCount(x), 0) : 1;
}

class Mapper {
  private readonly reachable = new Set<string>();
  private readonly blockIDs = new Set<string>();
  private importedIDs = new Set<string>();
  private readonly mappedPages = new Set<string>();
  private readonly mappedContainers = new Set<string>();
  private readonly schemas = new Map<string, PropertySchema[]>();
  private readonly propIndex = new Map<string, Map<string, PropertySchema>>();
  private readonly owner = new Map<string, string>();
  private readonly liveFormula = new Set<string>();
  private readonly unsupported = new Map<string, number>();
  private readonly unsupportedAt: ImportPlace[] = [];
  private approximations = 0;
  /** Weggelassene Filterbedingungen der Ansicht, die gerade übersetzt wird. */
  private lost = 0;
  /** Bedingungen dieser Ansicht, die in Based mehr durchlassen als in Notion. */
  private widened = 0;
  /** Was an der Ansicht, die gerade übersetzt wird, in Based anders aussieht (außer dem Filter). */
  private differs: string[] = [];
  readonly stampProperties: { databaseID: string; property: PropertySchema }[] = [];
  /** Werte ohne Spalte im Schema: „Datenbank / Spalte“ → Anzahl. */
  private readonly unplaced = new Map<string, number>();
  /** Feste Werte von Formeln und Rollups, die Notion nicht oder nur gekürzt nennt: „Datenbank / Spalte“ → Anzahl. */
  private readonly unread = new Map<string, number>();
  private readonly unreadAt: ImportPlace[] = [];
  /** „heute“, „jetzt“ und „ich“ in Vorlagen: Based füllt sie beim Anlegen einer Zeile nicht aus. */
  private placeholders = 0;
  private widgetCache: Set<string> | undefined;

  constructor(private readonly snap: NotionSnapshot, private readonly builder: ImportBuilder, private readonly opts: NotionMapOptions = {}) {}

  /** Nur die Ansichten eines Containers; Quellen ohne Ansicht dort bleiben außen vor. */
  runLinked(container: string, sources: readonly string[]) {
    for (const ds of sources) this.buildSchema(ds);
    const tabs = this.tabs(container);
    // Ein Reiter ohne erkennbare Quelle kommt zur ersten, statt zu verschwinden.
    const first = tabs.map((t) => t.source).find((x) => x !== undefined && sources.includes(x)) ?? sources[0];
    for (const ds of sources) {
      if (tabs.some((t) => (t.source ?? first) === ds)) this.mapViews(container, container, ds, ds === first);
    }
    if (this.approximations > 0) this.builder.notes.push(`${this.approximations} view filter(s) were approximated.`);
  }

  private known(id: string) { return this.opts.assumeImported === true || this.importedIDs.has(id); }

  run() {
    this.precompute();
    const sources = [...this.snap.dataSources.keys()].sort();
    for (const ds of sources) this.buildSchema(ds);
    for (const root of this.snap.roots) {
      if ("page" in root) { if (!this.reachable.has(root.page)) { this.warnLoneRow(root.page); this.mapPage(root.page, "w", true, undefined); } }
      else if (!this.reachable.has(root.database)) this.mapContainer(root.database, "w", true, false, undefined);
    }
    for (const ds of sources) {
      if (this.owner.has(ds)) continue;
      const db = nid(at(this.snap.dataSources.get(ds), "parent", "database_id"));
      // Liegt sie im Inhalt einer Zeile, bekommt sie ihren Platz erst, wenn die Zeile dran ist (`finish`).
      if (db && this.reachable.has(db)) continue;
      this.mapUnowned(ds);
    }
    this.finish();
  }

  /** Eine Zeile im Bericht und wohin sie zeigt. */
  private warn(to: readonly ImportPlace[], text: string) { this.builder.warnings.push(text); this.builder.point(text, ...to); }
  private note(to: readonly ImportPlace[], text: string) { this.builder.notes.push(text); this.builder.point(text, ...to); }

  private mapUnowned(ds: string) {
    const db = nid(at(this.snap.dataSources.get(ds), "parent", "database_id"));
    if (db && this.snap.databases.has(db) && !this.mappedContainers.has(db)) this.mapContainer(db, "w", true, false, undefined);
    if (!this.owner.has(ds)) this.mapOrphanSource(ds);
  }

  /** Eine Zeile, deren Datenbank nicht lesbar war, kommt als gewöhnliche Seite – ohne ihre übrigen Eigenschaften. */
  private warnLoneRow(id: string) {
    const p = this.snap.pages.get(id);
    const type = jstr(at(p, "parent", "type"));
    if (p === undefined || (type !== "data_source_id" && type !== "database_id")) return;
    const names = Object.entries(jobj(at(p, "properties")) ?? {}).filter(([, v]) => at(v, "type") !== "title").map(([n]) => n);
    this.warn([{ kind: "page", id, title: this.pageTitle(id) }], `“${this.pageTitle(id)}” is a row of a database that couldn't be read — imported as a page${names.length > 0 ? ` without its properties (${names.join(", ")})` : ""}. Share the database with the integration (••• → Connections) and import again.`);
  }

  private precompute() {
    for (const kids of this.snap.children.values()) {
      for (const k of kids) {
        const id = nid(at(k, "id"));
        if (!id) continue;
        this.blockIDs.add(id);
        const t = jstr(at(k, "type"));
        if (t === "child_page" || t === "child_database") this.reachable.add(id);
      }
    }
    for (const rows of this.snap.rows.values()) for (const r of rows) this.reachable.add(r);
    for (const t of templateIDs(this.snap)) this.reachable.add(t);
    this.importedIDs = new Set([...this.snap.pages.keys(), ...this.snap.databases.keys(), ...this.blockIDs]);
    this.learnUsers();
  }

  /** Gäste und frühere Mitglieder fehlen in `GET /users`; ihre Namen stehen in den Werten der Zeilen. */
  private learnUsers() {
    const learn = (u: JSONValue | undefined) => {
      const id = nid(at(u, "id")), name = jstr(at(u, "name"));
      if (id && name && !this.snap.users.has(id)) this.snap.users.set(id, name);
    };
    for (const p of this.snap.pages.values()) {
      learn(at(p, "created_by")); learn(at(p, "last_edited_by"));
      for (const v of Object.values(jobj(at(p, "properties")) ?? {})) {
        const type = jstr(at(v, "type"));
        if (type === "people") for (const u of jarr(at(v, "people"))) learn(u);
        else if (type === "created_by" || type === "last_edited_by") learn(at(v, type));
      }
    }
  }

  // MARK: Seiten und Blöcke

  private mapPage(id: string, parent: string, root: boolean, fallbackTitle: string | undefined) {
    if (this.mappedPages.has(id)) return;
    this.mappedPages.add(id);
    const p = this.snap.pages.get(id);
    if (p === undefined) {
      const now = this.builder.now();
      const b: Block = { id, type: "page", parent, sk: "", text: fallbackTitle ?? "Untitled", createdAt: now, updatedAt: now };
      if (this.builder.createdBy !== null) { b.createdBy = this.builder.createdBy; b.updatedBy = this.builder.createdBy; }
      this.builder.add(b, root);
      return;
    }
    const props: BlockProps = {};
    const icon = this.icon(at(p, "icon")); if (icon !== undefined) props.icon = icon;
    const cover = this.cover(at(p, "cover")); if (cover !== undefined) props.cover = cover;
    if (at(p, "is_locked") === true) props.format = { locked: true };
    let text = this.titleText(p);
    if (isEmptyRT(text) && fallbackTitle !== undefined) text = fallbackTitle;
    this.builder.add(this.block("page", p, parent, text, props), root);
    this.mapChildren(id, "b:" + id);
  }

  private mapChildren(owner: string, parent: string) {
    const kids = this.snap.children.get(owner);
    if (!kids) return;
    for (const k of kids) this.mapBlock(k, parent);
    this.builder.markComplete(parent);
  }

  private mapBlock(j: JSONValue, parent: string) {
    const type = jstr(at(j, "type")), id = nid(at(j, "id"));
    if (!type || !id) return;
    if (at(j, "in_trash") === true || at(j, "archived") === true) return;
    const body = at(j, type);
    const props: BlockProps = {};
    let text: RichText = "";
    let bt: string;
    let childrenAllowed = true;
    const c = notionColor(jstr(at(body, "color"))); if (c !== undefined) props.color = c;
    const rich = (k = "rich_text") => this.richText(at(body, k));
    const caption = () => { const cp = rich("caption"); if (!isEmptyRT(cp)) props.caption = cp; };
    switch (type) {
      case "paragraph": bt = "text"; text = rich(); break;
      case "heading_1": case "heading_2": case "heading_3": case "heading_4":
        bt = "heading" + type.slice(-1); text = rich();
        if (at(body, "is_toggleable") === true) props.toggleable = true;
        break;
      case "bulleted_list_item": bt = "bulletedList"; text = rich(); break;
      case "numbered_list_item": bt = "numberedList"; text = rich(); break;
      case "to_do": bt = "todo"; text = rich(); props.checked = at(body, "checked") === true; break;
      case "toggle": bt = "toggle"; text = rich(); break;
      case "quote": bt = "quote"; text = rich(); break;
      case "callout": { bt = "callout"; text = rich(); const i = this.icon(at(body, "icon")); if (i !== undefined) props.icon = i; break; }
      case "code": {
        bt = "code"; text = plainRT(rich());
        const lang = jstr(at(body, "language")); if (lang !== undefined) props.language = lang.toLowerCase();
        caption(); childrenAllowed = false; break;
      }
      case "equation": bt = "equation"; props.expression = jstr(at(body, "expression")) ?? ""; childrenAllowed = false; break;
      case "divider": bt = "divider"; childrenAllowed = false; break;
      case "breadcrumb": bt = "breadcrumb"; childrenAllowed = false; break;
      case "table_of_contents": bt = "tableOfContents"; childrenAllowed = false; break;
      case "image": case "video": case "audio": case "file": case "pdf": {
        bt = type;
        const m = this.media(body);
        if (m.asset) props.asset = m.asset; if (m.url !== undefined) props.url = m.url;
        caption(); childrenAllowed = false; break;
      }
      case "bookmark": case "link_preview": case "embed": {
        bt = type === "embed" ? "embed" : "bookmark";
        const u = jstr(at(body, "url")); if (u !== undefined) props.url = u;
        caption(); childrenAllowed = false; break;
      }
      case "child_page": this.mapPage(id, parent, false, jstr(at(body, "title"))); return;
      case "child_database": {
        const inline = at(this.snap.databases.get(id), "is_inline");
        this.mapContainer(id, parent, false, typeof inline === "boolean" ? inline : true, jstr(at(body, "title")));
        return;
      }
      case "link_to_page": {
        bt = "linkToPage";
        const kind = jstr(at(body, "type")) ?? "page_id";
        const t = nid(at(body, kind)) ?? nid(at(body, "page_id")) ?? nid(at(body, "database_id"));
        childrenAllowed = false;
        if (t !== undefined && !this.known(t)) {
          // Ziel außerhalb des Imports: ein Link zu Notion statt eines Verweises ins Leere.
          bt = "text"; text = toRichText([{ t: "Notion page", m: { link: notionPageURL(t) } }]);
          break;
        }
        if (t !== undefined) props.linkTarget = t;
        break;
      }
      case "column_list": bt = "columnList"; break;
      case "column": { bt = "column"; const r = num(at(body, "width_ratio")); if (r !== undefined) props.ratio = r; break; }
      case "table": {
        bt = "table";
        const w = num(at(body, "table_width"));
        props.tableColumns = w !== undefined ? Math.trunc(w) : 2;
        props.tableHeaderRow = at(body, "has_column_header") === true;
        props.tableHeaderColumn = at(body, "has_row_header") === true;
        break;
      }
      case "table_row": bt = "tableRow"; props.cells = jarr(at(body, "cells")).map((x) => this.richText(x)); childrenAllowed = false; break;
      case "synced_block": {
        bt = "syncedBlock";
        const src = nid(at(body, "synced_from", "block_id"));
        if (src && this.blockIDs.has(src)) { props.syncSource = src; childrenAllowed = false; }
        break;
      }
      case "tab": this.mapTabs(id, parent); return;
      case "template": bt = "toggle"; text = rich(); if (isEmptyRT(text)) text = "Template"; break;
      case "transcription": case "meeting_notes": bt = "toggle"; text = rich("title"); if (isEmptyRT(text)) text = "Meeting notes"; break;
      default:
        this.unsupported.set(type, (this.unsupported.get(type) ?? 0) + 1);
        this.unsupportedAt.push({ kind: "block", id, title: "" });
        bt = "callout";
        props.icon = "⚠️"; props.color = "grayBackground";
        text = `This Notion block (${type.replaceAll("_", " ")}) isn't available through the Notion API.`;
        childrenAllowed = at(j, "has_children") === true;
    }
    this.builder.add(this.block(bt, j, parent, text, props));
    if (childrenAllowed) this.mapChildren(id, "b:" + id);
    else if (bt === "syncedBlock" || bt === "code" || ["image", "video", "audio", "file", "pdf"].includes(bt)) this.builder.markComplete("b:" + id);
  }

  /**
   * Reiter: Based hat dafür keinen Block. Jeder Reiter (ein Absatz mit Kindern) wird ein Toggle mit seinem Namen, der
   * Inhalt bleibt vollständig und in der Reihenfolge.
   */
  private mapTabs(id: string, parent: string) {
    for (const t of this.snap.children.get(id) ?? []) {
      const tid = nid(at(t, "id"));
      const type = jstr(at(t, "type"));
      if (!tid || type !== "paragraph") { this.mapBlock(t, parent); continue; }
      if (at(t, "in_trash") === true || at(t, "archived") === true) continue;
      const emoji = jstr(at(t, "paragraph", "icon", "emoji"));
      const lead: JSONValue[] = emoji !== undefined ? [{ type: "text", plain_text: emoji + " ", text: { content: emoji + " " } }] : [];
      const text = this.richText([...lead, ...jarr(at(t, "paragraph", "rich_text"))]);
      this.builder.add(this.block("toggle", t, parent, isEmptyRT(text) ? "Tab" : text));
      this.mapChildren(tid, "b:" + tid);
    }
  }

  private block(type: string, j: JSONValue, parent: string, text: RichText = "", props: BlockProps = {}, values: Record<string, PropertyValue> = {}): Block {
    const id = nid(at(j, "id")) ?? globalThis.crypto.randomUUID().toLowerCase();
    const created = this.time(at(j, "created_time")) ?? this.builder.now();
    const b: Block = { id, type: type as Block["type"], parent, sk: "", createdAt: created, updatedAt: this.time(at(j, "last_edited_time")) ?? created };
    if (!isEmptyRT(text)) b.text = text;
    if (Object.keys(props).length > 0) b.props = props;
    if (Object.keys(values).length > 0) b.values = values;
    const by = this.user(at(j, "created_by")) ?? this.builder.createdBy ?? undefined;
    if (by !== undefined) b.createdBy = by;
    const ub = this.user(at(j, "last_edited_by")) ?? by;
    if (ub !== undefined) b.updatedBy = ub;
    return b;
  }

  // MARK: Datenbanken

  private mapContainer(dbID: string, parent: string, root: boolean, inline: boolean, fallbackTitle: string | undefined) {
    if (this.mappedContainers.has(dbID)) return;
    this.mappedContainers.add(dbID);
    const db = this.snap.databases.get(dbID);
    if (db === undefined) {
      const now = this.builder.now();
      const b: Block = { id: dbID, type: "page", parent, sk: "", text: fallbackTitle ?? "Database", props: { icon: "🗃️" }, createdAt: now, updatedAt: now };
      if (this.builder.createdBy !== null) { b.createdBy = this.builder.createdBy; b.updatedBy = this.builder.createdBy; }
      this.builder.add(b, root);
      this.warn([{ kind: "page", id: dbID, title: fallbackTitle ?? "Database" }], `Database “${fallbackTitle ?? dbID}” couldn't be read — share it with the integration (••• → Connections) and import again.`);
      return;
    }
    const title = this.richText(at(db, "title"));
    let sources = jarr(at(db, "data_sources")).flatMap((x) => { const id = nid(at(x, "id")); return id && this.snap.dataSources.has(id) ? [id] : []; });
    // Reiter einer anderen Datenbank im selben Container: Notion nennt ihre Quelle nur an der Ansicht.
    for (const t of this.tabs(dbID)) {
      if (t.source === undefined || sources.includes(t.source)) continue;
      if (this.schemas.has(t.source)) sources.push(t.source);
      else this.warn([{ kind: "view", title: jstr(at(t.view, "name")) ?? "Untitled", missing: NOT_SHARED }], `View “${jstr(at(t.view, "name")) ?? "Untitled"}” of “${plainRT(title) || fallbackTitle || "Untitled"}” shows a database that isn't shared with the integration and was skipped.`);
    }
    if (sources.length === 0) {
      const any = (this.snap.views.get(dbID) ?? []).map((v) => nid(at(v, "data_source_id"))).find((x) => x !== undefined && this.snap.dataSources.has(x));
      if (any) sources = [any];
    }
    const isInline = inline && !root;
    const containers: { id: string; ds: string | undefined }[] = sources.length === 0 ? [{ id: dbID, ds: undefined }] : [];
    sources.forEach((ds, i) => containers.push({ id: i === 0 ? dbID : derivedID(dbID, "source", ds), ds }));
    containers.forEach((c, i) => {
      const p: BlockProps = {};
      if (i === 0) {
        const icon = this.icon(at(db, "icon")); if (icon !== undefined) p.icon = icon;
        const cover = this.cover(at(db, "cover")); if (cover !== undefined) p.cover = cover;
        if (at(db, "is_locked") === true) p.format = { locked: true };
      }
      let text: RichText = "";
      if (c.ds !== undefined) {
        p.databaseID = c.ds;
        if (!this.owner.has(c.ds)) {
          const own = nid(at(this.snap.dataSources.get(c.ds), "parent", "database_id"));
          // Eine verknüpfte Datenbank wird nie Besitzer einer Quelle, deren eigener Container bekannt ist.
          if (own === dbID || own === undefined || !this.snap.databases.has(own)) this.owner.set(c.ds, c.id);
        }
        p.viewIDs = this.mapViews(c.id, dbID, c.ds, i === 0);
      }
      if (!isInline || i > 0) {
        text = i === 0 ? title : c.ds !== undefined ? this.richText(at(this.snap.dataSources.get(c.ds), "title")) : title;
        if (isEmptyRT(text)) text = fallbackTitle ?? "Untitled";
      }
      const b = this.block(isInline ? "databaseInline" : "databasePage", db, parent, text, p);
      b.id = c.id;
      this.builder.add(b, root);
      if (c.ds === undefined) this.warn([{ kind: "block", id: c.id, title: plainRT(title) }], `The data source of “${plainRT(title)}” couldn't be read.`);
    });
  }

  private mapOrphanSource(ds: string) {
    const src = this.snap.dataSources.get(ds);
    if (src === undefined) return;
    const id = nid(at(src, "parent", "database_id")) ?? derivedID(ds, "container");
    if (this.mappedContainers.has(id)) { this.mapExtraSource(ds, id); return; }
    this.mappedContainers.add(id);
    this.owner.set(ds, id);
    const p: BlockProps = { databaseID: ds };
    const icon = this.icon(at(src, "icon")); if (icon !== undefined) p.icon = icon;
    p.viewIDs = this.mapViews(id, id, ds, true);
    let text = this.richText(at(src, "title")); if (isEmptyRT(text)) text = "Untitled";
    const b = this.block("databasePage", src, "w", text, p);
    b.id = id;
    this.builder.add(b, true);
  }

  /** Eine weitere Quelle, die ihr Container nicht nennt: ein eigener Block neben ihm, sonst wären ihre Zeilen nirgends zu sehen. */
  private mapExtraSource(ds: string, container: string) {
    const src = this.snap.dataSources.get(ds)!;
    const id = derivedID(container, "source", ds);
    this.owner.set(ds, id);
    const p: BlockProps = { databaseID: ds };
    const icon = this.icon(at(src, "icon")); if (icon !== undefined) p.icon = icon;
    p.viewIDs = this.mapViews(id, container, ds, false);
    let text = this.richText(at(src, "title")); if (isEmptyRT(text)) text = "Untitled";
    const beside = this.builder.block(container);
    const b = this.block("databasePage", src, beside?.parent ?? "w", text, p);
    b.id = id;
    this.builder.add(b, beside === undefined || this.builder.roots.includes(container));
  }

  private finish() {
    // Beim Lesen der Zeilen tauchen Datenbanken auf, die in ihnen liegen: so lange weiter, bis nichts mehr dazukommt.
    // Was dann noch keinen Platz hat (etwa zwei Datenbanken ineinander), kommt auf die oberste Ebene.
    const open = new Set([...this.snap.dataSources.keys()].sort());
    while (open.size > 0) {
      const ready = [...open].filter((ds) => this.owner.has(ds));
      if (ready.length === 0) {
        const ds = [...open][0]!;
        this.mapUnowned(ds);
        if (!this.owner.has(ds)) open.delete(ds);
        continue;
      }
      for (const ds of ready) { open.delete(ds); this.mapSource(ds, this.owner.get(ds)!); }
    }
    this.addStampProperties();
    if (this.unplaced.size > 0) {
      this.builder.warnings.push(`${[...this.unplaced].map(([where, n]) => `${where} (${n})`).join(", ")}: values of a property that the database doesn't have (anymore) were left out. If it changed in Notion during the import, import again.`);
    }
    if (this.unread.size > 0) {
      this.warn(this.unreadAt, `${[...this.unread].map(([where, n]) => `${where} (${n})`).join(", ")}: Notion didn't return the complete result of these formulas or rollups. The cells are empty or may lack entries.`);
    }
    const skipped = [...this.unsupported.values()].reduce((a, b) => a + b, 0);
    if (skipped > 0) {
      const kinds = [...this.unsupported.keys()].sort().join(", ");
      this.warn(this.unsupportedAt, `${skipped} block(s) aren't available through the Notion API (${kinds}) and were replaced by a note.`);
    }
    if (this.placeholders > 0) this.builder.warnings.push(`${this.placeholders} placeholder(s) like “Today”, “Now” or “Me” in templates are plain text in Based. They aren't filled in when a page is created.`);
    if (this.approximations > 0) this.builder.notes.push(`${this.approximations} view filter(s) were approximated.`);
    this.builder.warnings.push(...this.snap.warnings);
    for (const [text, to] of this.snap.places) this.builder.point(text, ...to);
  }

  /**
   * Zeitspalten, die erst eine Ansicht in einer Zeile verlangt hat: da stand das Schema der Quelle schon fest. In den
   * übrigen Tabellen bleiben sie verborgen; ohne Eintrag erschienen sie dort von selbst.
   */
  private addStampProperties() {
    for (const { databaseID, property } of this.stampProperties) {
      const db = this.builder.database(databaseID);
      if (db === undefined) continue;
      if (!db.properties.some((p) => p.id === property.id)) db.properties.push(property);
      for (const v of this.builder.views) {
        if (v.databaseID === databaseID && v.type === "table" && !v.properties?.some((p) => p.id === property.id)) v.properties = [...(v.properties ?? []), { id: property.id, visible: false }];
      }
    }
  }

  /** Eine Datenquelle mit Schema und Zeilen. */
  private mapSource(ds: string, container: string) {
    const src = this.snap.dataSources.get(ds)!;
    const dbID = nid(at(src, "parent", "database_id"));
    const dbObj = dbID !== undefined ? this.snap.databases.get(dbID) : undefined;
    const primary = nid(at(jarr(at(dbObj, "data_sources"))[0], "id")) === ds;
    let title = primary ? this.richText(at(dbObj, "title")) : this.richText(at(src, "title"));
    if (isEmptyRT(title)) title = this.richText(at(src, "title"));
    const now = this.builder.now();
    const db: Database = { id: ds, blockID: container, title, properties: [...(this.schemas.get(ds) ?? [])], createdAt: now, updatedAt: now, stamp: { ...ZERO_STAMP } };
    const summary = this.richText(at(dbObj, "description") ?? at(src, "description"));
    if (!isEmptyRT(summary)) db.summary = summary;
    if (at(dbObj, "is_locked") === true) db.locked = true;
    const ct = this.time(at(src, "created_time")); if (ct !== undefined) db.createdAt = ct;
    const ut = this.time(at(src, "last_edited_time")); if (ut !== undefined) db.updatedAt = ut;
    let maxUnique = 0;
    for (const rid of this.snap.rows.get(ds) ?? []) {
      const page = this.snap.pages.get(rid);
      if (page === undefined || this.mappedPages.has(rid)) continue;
      this.mappedPages.add(rid);
      const values: Record<string, PropertyValue> = {}, silent = new Set((this.schemas.get(ds) ?? []).filter((s) => s.type !== "title").map((s) => s.id));
      for (const [name, v] of Object.entries(jobj(at(page, "properties")) ?? {})) {
        const s = this.prop(ds, v, name);
        if (s) silent.delete(s.id);
        if (!s) { const where = `“${plainRT(title)}” / ${name}`; this.unplaced.set(where, (this.unplaced.get(where) ?? 0) + 1); }
        if (!s || s.type === "title") continue;
        const pv = this.value(v, s, ds, rid);
        if (pv !== undefined) {
          values[s.id] = pv;
          if ("uniqueID" in pv) maxUnique = Math.max(maxUnique, (pv as { uniqueID: { _0: number } }).uniqueID._0);
        }
      }
      if (silent.size > 0) this.builder.unnamed.set(rid, silent);
      const props: BlockProps = {};
      const icon = this.icon(at(page, "icon")); if (icon !== undefined) props.icon = icon;
      const cover = this.cover(at(page, "cover")); if (cover !== undefined) props.cover = cover;
      if (at(page, "is_locked") === true) props.format = { locked: true };
      this.builder.add(this.block("page", page, "d:" + ds, this.titleText(page), props, values));
      this.mapChildren(rid, "b:" + rid);
    }
    if (maxUnique > 0) db.nextUniqueID = maxUnique + 1;
    this.mapTemplates(ds, db);
    this.builder.addDatabase(db);
    if (at(src, SOME_COLUMNS) !== true) this.builder.provenColumns.add(ds);
    const rows = this.snap.rows.get(ds);
    if (rows === undefined) return;
    this.builder.markComplete("d:" + ds);
    // Die Abfrage nennt jede Zeile. Ließ sich eine nicht lesen, sähe sie aus wie gelöscht.
    if (rows.every((id) => this.snap.pages.has(id))) this.builder.provenLists.set(ds, { database: ds, rows: new Set(rows).size, byID: true });
  }

  /** Vorlagen einer Quelle: Zeilen mit `isTemplate`. Welche es in Notion gibt, merkt sich die Datenbank für den nächsten Lauf. */
  private mapTemplates(ds: string, db: Database) {
    const listed = this.snap.templates.get(ds);
    if (listed === undefined) return;
    const marks: ImportedTemplates = { ids: [], default: null };
    for (const t of listed) {
      const page = this.snap.pages.get(t.id);
      if (page === undefined || this.mappedPages.has(t.id) || at(page, "in_trash") === true) {
        // Nicht lesbar (steht im Bericht): Welche Vorlage der Standard ist, lässt sich dann in Based nicht sagen.
        if (t.isDefault) delete marks.default;
        continue;
      }
      this.mappedPages.add(t.id);
      const props: BlockProps = { isTemplate: true };
      const icon = this.icon(at(page, "icon")); if (icon !== undefined) props.icon = icon;
      const cover = this.cover(at(page, "cover")); if (cover !== undefined) props.cover = cover;
      const text = this.titleText(page);
      this.builder.add(this.block("page", page, "d:" + ds, isEmptyRT(text) ? t.name || "Untitled" : text, props, this.templateValues(ds, page, t, db)));
      this.mapChildren(t.id, "b:" + t.id);
      marks.ids.push(t.id);
      if (t.isDefault) marks.default = t.id;
    }
    if (marks.ids.length > 0) db.templateIDs = [...marks.ids];
    if (typeof marks.default === "string") db.defaultTemplateID = marks.default;
    Object.assign(db, { [IMPORT_TEMPLATES_KEY]: marks });
  }

  private templateValues(ds: string, page: JSONValue, t: { id: string; name: string }, db: Database): Record<string, PropertyValue> {
    const values: Record<string, PropertyValue> = {}, lost: string[] = [];
    for (const [name, v] of Object.entries(jobj(at(page, "properties")) ?? {})) {
      const type = jstr(at(v, "type")) ?? "";
      // Nummer, Zeiten, Formeln und Rollups entstehen für jede Zeile neu.
      if (type === "title" || COMPUTED_TYPES.has(type)) continue;
      const s = this.prop(ds, v, name);
      const pv = s === undefined ? undefined : this.value(v, s, ds, t.id);
      if (s !== undefined && pv !== undefined) values[s.id] = pv;
      else if (!isBlankValue(at(v, type))) lost.push(name);
    }
    if (lost.length > 0) this.warn([{ kind: "page", id: t.id, title: t.name || "Untitled" }], `Template “${t.name || "Untitled"}” of “${plainRT(db.title) || "Untitled"}”: the values of ${lost.join(", ")} can't be used in Based and were left out.`);
    return values;
  }

  // MARK: Schema

  private buildSchema(ds: string) {
    const src = this.snap.dataSources.get(ds);
    if (src === undefined) return;
    const props = jobj(at(src, "properties")) ?? {};
    const viewOrder = ((): string[] => {
      for (const key of [...this.snap.views.keys()].sort()) {
        for (const v of this.snap.views.get(key)!) {
          if (nid(at(v, "data_source_id")) !== ds) continue;
          const ids = jarr(at(v, "configuration", "properties")).flatMap((p) => { const x = jstr(at(p, "property_id")); return x !== undefined ? [x] : []; });
          if (ids.length > 0) return ids;
        }
      }
      return [];
    })();
    const rank = (name: string, p: JSONValue): [number, string] => {
      if (at(p, "type") === "title") return [-1, name];
      const pid = jstr(at(p, "id")) ?? "";
      const i = viewOrder.findIndex((x) => sameID(x, pid) || x === name);
      return i >= 0 ? [i, name] : [Number.MAX_SAFE_INTEGER, name.toLowerCase()];
    };
    const cmp = (a: [number, string], b: [number, string]) => (a[0] !== b[0] ? a[0] - b[0] : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0);
    const ordered = Object.entries(props).sort((a, b) => cmp(rank(a[0], a[1]), rank(b[0], b[1])));
    const schema: PropertySchema[] = [];
    const index = new Map<string, PropertySchema>();
    const addDescription = (s: PropertySchema, d: string) => { s.description = s.description !== undefined ? `${s.description} ${d}` : d; };
    for (const [name, p] of ordered) {
      const ntype = jstr(at(p, "type")) ?? "rich_text";
      const pnid = jstr(at(p, "id")) ?? name;
      const s: PropertySchema = { id: ntype === "title" ? TITLE_ID : notionPropertyID(ds, pnid), name, type: "text" };
      const cfg = at(p, ntype);
      const d = jstr(at(p, "description")); if (d) s.description = d;
      switch (ntype) {
        case "title": s.type = "title"; break;
        case "rich_text": s.type = "text"; break;
        case "number": { s.type = "number"; const f = numberFormat(jstr(at(cfg, "format"))); if (f !== undefined) s.numberFormat = f; break; }
        case "select": case "multi_select": case "status":
          s.type = ntype === "select" ? "select" : ntype === "status" ? "status" : "multiSelect";
          s.options = jarr(at(cfg, "options")).map((o) => ({
            id: jstr(at(o, "id")) ?? derivedID(ds, pnid, jstr(at(o, "name")) ?? ""), name: jstr(at(o, "name")) ?? "", color: tcolor(jstr(at(o, "color")), "default"),
          }));
          if (ntype === "status") {
            s.statusGroups = jarr(at(cfg, "groups")).map((g) => ({
              id: jstr(at(g, "id")) ?? derivedID(ds, pnid, "group", jstr(at(g, "name")) ?? ""), name: jstr(at(g, "name")) ?? "", color: tcolor(jstr(at(g, "color")), "gray"),
              optionIDs: jarr(at(g, "option_ids")).flatMap((x) => (typeof x === "string" ? [x] : [])),
            }));
          }
          break;
        case "date": { s.type = "date"; const f = jstr(at(cfg, "date_format")); if (f) s.dateFormat = f; break; }
        case "people": s.type = "person"; break;
        case "files": s.type = "files"; break;
        case "checkbox": s.type = "checkbox"; break;
        case "url": s.type = "url"; break;
        case "email": s.type = "email"; break;
        case "phone_number": s.type = "phone"; break;
        case "created_time": { s.type = "createdTime"; const f = jstr(at(cfg, "date_format")); if (f) s.dateFormat = f; break; }
        case "created_by": s.type = "createdBy"; break;
        case "last_edited_time": { s.type = "lastEditedTime"; const f = jstr(at(cfg, "date_format")); if (f) s.dateFormat = f; break; }
        case "last_edited_by": s.type = "lastEditedBy"; break;
        case "unique_id": { s.type = "uniqueID"; const pre = jstr(at(cfg, "prefix")); if (pre) s.idPrefix = pre; break; }
        case "button": s.type = "button"; break;
        // Based prüft nichts nach: der Stand in Notion bleibt als Text lesbar.
        case "verification": addDescription(s, "Verification in Notion, imported as text."); break;
        case "place": case "location": s.type = "place"; break;
        case "relation": {
          const target = this.relationTarget(cfg);
          if (target && this.snap.dataSources.has(target)) {
            s.type = "relation";
            const synced = jstr(at(cfg, "dual_property", "synced_property_id"));
            s.relation = synced !== undefined ? { databaseID: target, syncedPropertyID: notionPropertyID(target, synced) } : { databaseID: target };
          } else {
            s.type = "text";
            addDescription(s, "Relation in Notion (the related database wasn't imported).");
          }
          break;
        }
        case "formula": case "rollup": s.type = "text"; break;
        default: s.type = "text"; addDescription(s, `Notion property type “${ntype}”.`);
      }
      schema.push(s);
      index.set(pnid, s); index.set(pct(pnid), s); index.set("name:" + name, s);
    }
    this.schemas.set(ds, schema);
    this.propIndex.set(ds, index);
    // Formeln und Rollups
    const names = new Map<string, string>();
    for (const [key, p] of Object.entries(props)) {
      const k = removingPercentEncoding(jstr(at(p, "id")) ?? key) ?? key;
      if (!names.has(k)) names.set(k, key);
    }
    // Spalten, die hier nur Text sind: eine Formel darauf ergäbe nichts oder etwas anderes als in Notion.
    const textOnly = new Set(ordered.flatMap(([name, p]) => (at(p, "type") === "relation" && index.get("name:" + name)?.type === "text" ? [index.get("name:" + name)!.id] : [])));
    const usable = (n: string) => schema.some((q) => q.name.toLocaleLowerCase() === n.toLocaleLowerCase() && !textOnly.has(q.id));
    const isRollup = ([, p]: [string, JSONValue]) => at(p, "type") === "rollup";
    // Rollups zuerst: ob eine Formel lebt, hängt auch an ihnen.
    for (const [name, p] of [...ordered.filter(isRollup), ...ordered.filter((x) => !isRollup(x))]) {
      const ntype = jstr(at(p, "type"));
      const pnid = jstr(at(p, "id"));
      if ((ntype !== "formula" && ntype !== "rollup") || pnid === undefined) continue;
      const old = index.get(pnid);
      if (!old) continue;
      const s: PropertySchema = { ...old };
      if (ntype === "formula") {
        const expr = jstr(at(p, "formula", "expression")) ?? "";
        const f = convertNotionFormula(expr, names);
        if (f !== undefined && [...referencedProperties(new Formula(f).expr)].every(usable)) { s.type = "formula"; s.formula = f; this.liveFormula.add(ds + "|" + s.id);
          // Formate und `kept_expression` nennt nur der Import ohne Token (notion-offline), nicht die API.
          const nf = numberFormat(jstr(at(p, "formula", "number_format"))); if (nf !== undefined) s.numberFormat = nf;
          const df = jstr(at(p, "formula", "date_format")); if (df) s.dateFormat = df;
        } else {
          const shown = expr === "" ? jstr(at(p, "formula", "kept_expression")) ?? "" : expr;
          s.type = this.staticType(ds, pnid, "formula");
          addDescription(s, `Formula in Notion${shown === "" ? "" : ": " + readableNotionFormula(shown, names)} — imported as values.`);
        }
      } else {
        const cfg = at(p, "rollup");
        const relID = jstr(at(cfg, "relation_property_id"));
        const relName = jstr(at(cfg, "relation_property_name"));
        const rel = relID !== undefined ? index.get(relID) ?? index.get(pct(relID)) : relName !== undefined ? index.get("name:" + relName) : undefined;
        let target: PropertySchema | undefined;
        const tds = rel?.type === "relation" ? rel.relation?.databaseID : undefined;
        const tsrc = tds !== undefined ? this.snap.dataSources.get(tds) : undefined;
        if (tds !== undefined && tsrc !== undefined) {
          const tid = jstr(at(cfg, "rollup_property_id")), tname = jstr(at(cfg, "rollup_property_name"));
          // Die ID ist eindeutig; der Name kann veraltet sein und inzwischen eine andere Spalte meinen. Führt sie ins Leere,
          // bleiben die Werte aus Notion.
          const all = Object.entries(jobj(at(tsrc, "properties")) ?? {});
          const hit = all.find(([tn, tp]) => (tid !== undefined ? sameID(jstr(at(tp, "id")) ?? "", tid) : tn === tname));
          if (hit) {
            const [tn, tp] = hit;
            target = { id: at(tp, "type") === "title" ? TITLE_ID : notionPropertyID(tds, jstr(at(tp, "id")) ?? tn), name: tn, type: "text" };
          }
        }
        const fn = rollupFunction(jstr(at(cfg, "function")));
        if (rel && target && fn !== undefined) {
          s.type = "rollup";
          s.rollup = { relationPropertyID: rel.id, targetPropertyID: target.id, function: fn };
          if (jstr(at(cfg, "function")) === "show_unique") addDescription(s, "Shows unique values in Notion; here repeated values appear each time.");
        } else {
          s.type = this.staticType(ds, pnid, "rollup");
          if (s.type === "text") textOnly.add(s.id);
          const how = jstr(at(cfg, "function"));
          addDescription(s, `Rollup in Notion${how === undefined ? "" : ` (${how})`} — imported as values.`);
        }
      }
      const i = schema.findIndex((x) => x.id === s.id);
      if (i >= 0) schema[i] = s;
      index.set(pnid, s); index.set(pct(pnid), s); index.set("name:" + name, s);
    }
    this.schemas.set(ds, schema);
    this.propIndex.set(ds, index);
    this.learnOptions(ds);
  }

  /** Quelle, auf die eine Relation zeigt; nennt Notion nur die Datenbank, gilt deren einzige Quelle. */
  private relationTarget(cfg: JSONValue | undefined): string | undefined {
    const ds = nid(at(cfg, "data_source_id"));
    if (ds !== undefined) return ds;
    const db = nid(at(cfg, "database_id"));
    if (db === undefined) return undefined;
    const sources = jarr(at(this.snap.databases.get(db), "data_sources")).flatMap((x) => { const id = nid(at(x, "id")); return id ? [id] : []; });
    return sources.length === 1 ? sources[0] : undefined;
  }

  /** Optionen, die nur in Zeilen stehen, gehören ins Schema: sonst zeigten die Zellen nichts an. */
  private learnOptions(ds: string) {
    for (const rid of this.snap.rows.get(ds) ?? []) {
      for (const [name, v] of Object.entries(jobj(at(this.snap.pages.get(rid), "properties")) ?? {})) {
        const type = jstr(at(v, "type"));
        if (type !== "select" && type !== "status" && type !== "multi_select") continue;
        const s = this.prop(ds, v, name);
        if (s?.options === undefined) continue;
        const body = at(v, type);
        for (const o of Array.isArray(body) ? body : [body]) if (jobj(o) !== undefined) this.optionID(o!, ds, s.id);
      }
    }
  }

  /** Spaltentyp fester Werte. Ergibt eine Formel je Zeile Verschiedenes (Zahl oder Text), ist die Spalte Text. */
  private staticType(ds: string, pnid: string, kind: string): string {
    const found = new Set<string>();
    for (const rid of this.snap.rows.get(ds) ?? []) {
      const page = this.snap.pages.get(rid);
      if (page === undefined) continue;
      for (const v of Object.values(jobj(at(page, "properties")) ?? {})) {
        if (!sameID(jstr(at(v, "id")) ?? "", pnid)) continue;
        const r = at(v, kind);
        switch (jstr(at(r, "type"))) {
          case "number": if (num(at(r, "number")) !== undefined) found.add("number"); break;
          case "boolean": if (typeof at(r, "boolean") === "boolean") found.add("checkbox"); break;
          case "date": { const d = at(r, "date"); if (d !== undefined && d !== null) found.add("date"); break; }
          case "string": if (jstr(at(r, "string"))) found.add("text"); break;
        }
      }
      if (found.size > 1) return "text";
    }
    return [...found][0] ?? "text";
  }

  /** Spalte eines Zeilenwerts. Kennt das Schema seine ID nicht, gilt der Name nur, wenn auch die Art stimmt. */
  private prop(ds: string, value: JSONValue, name: string): PropertySchema | undefined {
    const idx = this.propIndex.get(ds);
    if (!idx) return undefined;
    const pnid = jstr(at(value, "id"));
    if (pnid !== undefined) {
      const s = idx.get(pnid) ?? idx.get(pct(pnid));
      if (s) return s;
      if (at(this.snap.dataSources.get(ds), "properties", name, "type") !== at(value, "type")) return undefined;
    }
    return idx.get("name:" + name);
  }

  private propRef(ds: string, ref: string | undefined): PropertySchema | undefined {
    if (ref === undefined) return undefined;
    if (ref === "title") return this.schemas.get(ds)?.find((s) => s.type === "title");
    const idx = this.propIndex.get(ds);
    return idx?.get(ref) ?? idx?.get(pct(ref)) ?? idx?.get("name:" + ref);
  }

  // MARK: Werte

  private value(v: JSONValue, s: PropertySchema, ds: string, page: string): PropertyValue | undefined {
    const ntype = jstr(at(v, "type")) ?? "";
    const body = at(v, ntype);
    const pid = jstr(at(v, "id")) ?? "";
    const items = (): JSONValue[] => {
      const m = this.snap.propertyItems.get(page);
      const full = m?.get(pid) ?? m?.get(pct(pid));
      if (full) return full.map((x) => at(x, ntype) ?? x);
      return jarr(body);
    };
    const c = <K extends string>(k: K, v: unknown) => ({ [k]: { _0: v } }) as unknown as PropertyValue;
    switch (ntype) {
      case "rich_text": { const rt = this.richText(items()); return isEmptyRT(rt) ? undefined : c("text", rt); }
      case "number": return typeof body === "number" ? c("number", body) : undefined;
      case "select": return body === undefined || body === null ? undefined : c("select", this.optionID(body, ds, s.id));
      case "status": return body === undefined || body === null ? undefined : c("status", this.optionID(body, ds, s.id));
      case "multi_select": { const ids = jarr(body).map((o) => this.optionID(o, ds, s.id)); return ids.length === 0 ? undefined : c("multiSelect", ids); }
      case "date": { const d = this.dateValue(body); return d ? c("date", d) : undefined; }
      case "people": { const names = items().flatMap((x) => { const n = this.user(x); return n !== undefined ? [n] : []; }); return names.length === 0 ? undefined : c("person", names); }
      case "files": {
        const files = jarr(body).map((f) => {
          const m = this.media(f);
          const lastPath = m.url !== undefined ? (() => { try { return decodeURIComponent(new URL(m.url).pathname.split("/").pop() ?? ""); } catch { return undefined; } })() : undefined;
          const fv: { name: string; asset?: AssetRef; url?: string } = { name: jstr(at(f, "name")) ?? lastPath ?? "File" };
          if (m.asset) fv.asset = m.asset;
          if (m.url !== undefined) fv.url = m.url;
          return fv;
        });
        return files.length === 0 ? undefined : c("files", files);
      }
      case "checkbox": return c("checkbox", body === true);
      case "url": return typeof body === "string" && body !== "" ? c("url", body) : undefined;
      case "email": return typeof body === "string" && body !== "" ? c("email", body) : undefined;
      case "phone_number": return typeof body === "string" && body !== "" ? c("phone", body) : undefined;
      case "unique_id": { const n = num(at(body, "number")); return n !== undefined ? c("uniqueID", Math.trunc(n)) : undefined; }
      case "relation": {
        const ids = items().flatMap((x) => { const id = nid(at(x, "id")); return id ? [id] : []; });
        if (ids.length === 0) return undefined;
        return s.type === "relation" ? c("relation", ids) : c("text", this.pageLinks(ids));
      }
      case "verification": {
        const state = jstr(at(body, "state"));
        if (state === undefined || state === "unverified") return undefined;
        const by = this.user(at(body, "verified_by")), d = this.dateValue(at(body, "date"));
        return c("text", cap(state) + (by !== undefined ? " by " + by : "") + (d ? ", " + formatDateValue(d) : ""));
      }
      case "formula": return this.liveFormula.has(ds + "|" + s.id) ? undefined : this.fixed(body, s, ds);
      case "rollup": return s.type === "rollup" ? undefined : this.fixed(body, s, ds);
      case "place": case "location": {
        if (body === undefined || body === null) return undefined;
        const pv = { name: jstr(at(body, "name")), address: jstr(at(body, "address")), lat: num(at(body, "lat")), lon: num(at(body, "lon")), google_place_id: jstr(at(body, "google_place_id")) };
        if (pv.name === undefined && pv.address === undefined && pv.lat === undefined && pv.lon === undefined) return undefined;
        const raw = pv.lat === undefined && pv.lon === undefined && pv.address === undefined && pv.google_place_id === undefined ? pv.name ?? "" : canonicalStringify(pv).replaceAll("/", "\\/");
        return c("place", raw);
      }
      default: return undefined;
    }
  }

  /** Fester Wert einer Formel oder eines Rollups; was Notion nicht ganz nennt, steht im Bericht. */
  private fixed(r: JSONValue | undefined, s: PropertySchema, ds: string): PropertyValue | undefined {
    const type = jstr(at(r, "type"));
    if (type === "unsupported" || type === "incomplete" || (type === "array" && jarr(at(r, "array")).length >= INLINE_LIMIT)) {
      const where = `“${plainRT(this.richText(at(this.snap.dataSources.get(ds), "title")))}” / ${s.name}`;
      if (!this.unread.has(where)) this.unreadAt.push({ kind: "column", id: s.id, databaseID: ds, title: s.name });
      this.unread.set(where, (this.unread.get(where) ?? 0) + 1);
    }
    return this.computed(r, s);
  }

  private computed(r: JSONValue | undefined, s: PropertySchema): PropertyValue | undefined {
    if (r === undefined) return undefined;
    const c = <K extends string>(k: K, v: unknown) => ({ [k]: { _0: v } }) as unknown as PropertyValue;
    switch (jstr(at(r, "type")) ?? "") {
      case "string": { const t = jstr(at(r, "string")); return t ? c("text", t) : undefined; }
      case "number": {
        const n = num(at(r, "number"));
        if (n === undefined) return undefined;
        return s.type === "number" ? c("number", n) : c("text", plainNumber(n));
      }
      case "boolean": { const b = at(r, "boolean"); if (typeof b !== "boolean") return undefined; return s.type === "checkbox" ? c("checkbox", b) : c("text", b ? "true" : "false"); }
      case "date": {
        const d = this.dateValue(at(r, "date"));
        if (!d) return undefined;
        return s.type === "date" ? c("date", d) : c("text", formatDateValue(d));
      }
      case "array": {
        const parts = jarr(at(r, "array")).flatMap((x) => { const t = this.displayText(x); return t ? [t] : []; });
        return parts.length === 0 ? undefined : c("text", parts.join(", "));
      }
      default: return undefined;
    }
  }

  private displayText(v: JSONValue): string | undefined {
    const t = jstr(at(v, "type")) ?? "";
    const body = at(v, t);
    switch (t) {
      case "title": case "rich_text": return plainRT(this.richText(body));
      case "number": return typeof body === "number" ? plainNumber(body) : undefined;
      case "select": case "status": return jstr(at(body, "name"));
      case "multi_select": return jarr(body).flatMap((x) => { const n = jstr(at(x, "name")); return n !== undefined ? [n] : []; }).join(", ");
      case "date": { const d = this.dateValue(body); return d ? formatDateValue(d) : undefined; }
      case "people": return jarr(body).flatMap((x) => { const n = this.user(x); return n !== undefined ? [n] : []; }).join(", ");
      case "created_by": case "last_edited_by": return this.user(body);
      case "files": return jarr(body).flatMap((x) => { const n = jstr(at(x, "name")); return n ? [n] : []; }).join(", ");
      case "place": case "location": return jstr(at(body, "name")) ?? jstr(at(body, "address"));
      case "checkbox": return body === true ? "✓" : "✗";
      case "url": case "email": case "phone_number": return jstr(body);
      case "relation": return jarr(body).flatMap((x) => { const id = nid(at(x, "id")); return id ? [this.pageTitle(id)] : []; }).join(", ");
      case "formula": {
        const pv = this.computed(body, { id: "", name: "", type: "text" });
        return pv && "text" in pv ? plainRT((pv as { text: { _0: RichText } }).text._0) : undefined;
      }
      case "unique_id": { const n = num(at(body, "number")); return n !== undefined ? (jstr(at(body, "prefix")) !== undefined ? jstr(at(body, "prefix")) + "-" : "") + String(Math.trunc(n)) : undefined; }
      default:
        if (typeof body === "string") return body;
        if (typeof body === "number") return body === Math.round(body) ? String(Math.trunc(body)) : String(body);
        if (typeof body === "boolean") return body ? "true" : "false";
        return undefined;
    }
  }

  private optionID(o: JSONValue, ds: string, prop: string): string {
    const name = jstr(at(o, "name")) ?? "";
    const schema = this.schemas.get(ds);
    const i = schema?.findIndex((x) => x.id === prop) ?? -1;
    if (!schema || i < 0) return jstr(at(o, "id")) ?? name;
    const opts = schema[i]!.options ?? [];
    const id = jstr(at(o, "id"));
    if (id !== undefined && opts.some((x) => x.id === id)) return id;
    const hit = opts.find((x) => x.name === name);
    if (hit) return hit.id;
    const created = { id: id ?? derivedID(ds, prop, name), name, color: tcolor(jstr(at(o, "color")), "default") };
    const next: PropertySchema = { ...schema[i]!, options: [...opts, created] };
    schema[i] = next;
    // Filter und Gruppen schlagen im Verzeichnis nach: es muss dieselbe Fassung kennen.
    const index = this.propIndex.get(ds);
    if (index) for (const [k, s] of index) if (s.id === prop) index.set(k, next);
    return created.id;
  }

  private pageTitle(id: string): string {
    const p = this.snap.pages.get(id);
    const t = p !== undefined ? notionTitle(p) : "";
    return t === "" ? "Untitled" : t;
  }

  private pageLinks(ids: string[]): RichText {
    const runs: Run[] = [];
    ids.forEach((id, i) => {
      if (i > 0) runs.push({ t: ", ", m: {} });
      if (this.importedIDs.has(id)) runs.push({ t: this.pageTitle(id), m: {}, mention: { page: { _0: id } } });
      else runs.push({ t: this.pageTitle(id), m: { link: "https://www.notion.so/" + id.replaceAll("-", "") } });
    });
    return toRichText(normalize(runs));
  }

  // MARK: Ansichten

  /** Reiter eines Containers (ohne Widgets) und die Quelle, zu der jeder gehört. */
  private tabs(container: string): { view: JSONValue; source: string | undefined }[] {
    const widgets = this.widgetViewIDs();
    return (this.snap.views.get(container) ?? []).flatMap((view) => {
      const id = nid(at(view, "id"));
      return id === undefined || widgets.has(id) ? [] : [{ view, source: viewSource(view, (x) => this.notionView(x)) }];
    });
  }

  private mapViews(container: string, dbID: string, ds: string, primary: boolean): string[] {
    const vs = this.tabs(dbID).filter((t) => t.source === ds || (t.source === undefined && primary)).map((t) => t.view);
    const ids: string[] = [];
    let key: string | undefined;
    for (const v of vs) {
      const vid = nid(at(v, "id"));
      if (!vid) continue;
      key = keyBetween(key, undefined);
      if (at(v, "type") === "dashboard") {
        const dash = this.mapDashboard(v, vid, container, ds, key);
        if (dash) { this.builder.addView(dash); ids.push(dash.id); }
        continue;
      }
      const view = this.mapView(v, vid, container, ds, key);
      if (view) { this.builder.addView(view); ids.push(view.id); }
    }
    if (ids.length === 0) {
      const vid = derivedID(container, "view");
      const now = this.builder.now();
      const v: DatabaseView = { id: vid, databaseID: ds, blockID: container, name: "Table", type: "table", sortKey: FIRST_KEY,
        properties: (this.schemas.get(ds) ?? []).map((s) => ({ id: s.id, visible: true })), createdAt: now, updatedAt: now, stamp: { ...ZERO_STAMP } };
      this.builder.addView(v);
      return [vid];
    }
    return ids;
  }

  private widgetViewIDs(): Set<string> {
    if (this.widgetCache) return this.widgetCache;
    return (this.widgetCache = widgetIDs([...this.snap.views.values()].flat()));
  }

  private notionView(id: string): JSONValue | undefined {
    for (const list of this.snap.views.values()) { const v = list.find((x) => nid(at(x, "id")) === id); if (v !== undefined) return v; }
    return undefined;
  }

  private mapDashboard(v: JSONValue, id: string, container: string, ds: string, sortKey: string): DatabaseView | undefined {
    let name = jstr(at(v, "name")) ?? "";
    if (name === "") name = "Dashboard";
    const now = this.builder.now();
    const dash: DatabaseView = { id, databaseID: ds, blockID: container, name, type: "dashboard", sortKey, createdAt: now, updatedAt: now, stamp: { ...ZERO_STAMP } };
    const ct = this.time(at(v, "created_time")); if (ct !== undefined) dash.createdAt = ct;
    dash.updatedAt = this.time(at(v, "last_edited_time")) ?? dash.createdAt;
    const rows: NonNullable<DatabaseView["dashboard"]>["rows"] = [];
    jarr(at(v, "configuration", "rows")).forEach((row, ri) => {
      const widgets: { id: string; viewID: string; width: number }[] = [];
      jarr(at(row, "widgets")).forEach((w, wi) => {
        const wid = nid(at(w, "view_id"));
        if (!wid) return;
        const wjson = this.notionView(wid);
        if (wjson === undefined) { this.note([{ kind: "view", id, title: name }], `Dashboard “${name}”: a widget view wasn't returned by the API and was skipped.`); return; }
        const wds = nid(at(wjson, "data_source_id")) ?? ds;
        if (!this.schemas.has(wds)) {
          this.note([{ kind: "view", id, title: name }, { kind: "view", title: jstr(at(wjson, "name")) ?? "Widget", missing: NOT_SHARED }], `Dashboard “${name}”: widget “${jstr(at(wjson, "name")) ?? wid}” shows a database that isn't shared with the integration — skipped.`);
          return;
        }
        const wv = this.mapView(wjson, wid, container, wds, FIRST_KEY);
        if (!wv) return;
        wv.widgetOf = id;
        this.builder.addView(wv);
        const width = num(at(w, "width")) !== undefined ? Math.trunc(num(at(w, "width"))!) : 0;
        widgets.push({ id: jstr(at(w, "id")) ?? derivedID(id, `w${ri}-${wi}`), viewID: wv.id, width: width > 0 ? Math.min(width, DASHBOARD_COLUMNS) : 0 });
      });
      if (widgets.length === 0) return;
      if (widgets.some((x) => x.width === 0) || widgets.reduce((a, x) => a + x.width, 0) > DASHBOARD_COLUMNS) {
        const even = evenWidths(widgets.length);
        widgets.forEach((x, i) => { x.width = even[i]!; });
      }
      const r: { id: string; widgets: typeof widgets; height?: number } = { id: jstr(at(row, "id")) ?? derivedID(id, `row${ri}`), widgets };
      const h = num(at(row, "height")); if (h !== undefined) r.height = h;
      rows.push(r);
    });
    dash.dashboard = { rows };
    return dash;
  }

  private mapView(v: JSONValue, id: string, container: string, ds: string, sortKey: string): DatabaseView | undefined {
    const ntype = jstr(at(v, "type")) ?? "table";
    const cfg = at(v, "configuration");
    let type = VIEW_TYPES.includes(ntype) ? ntype : "table";
    if (type !== ntype || !AVAILABLE_VIEWS.includes(type) || type === "dashboard") {
      this.note([{ kind: "view", id, title: jstr(at(v, "name")) ?? ntype }], `“${jstr(at(v, "name")) ?? ntype}” is a ${ntype} view in Notion — imported as a table.`);
      type = "table";
    }
    let name = jstr(at(v, "name")) ?? "";
    if (name === "") name = defaultViewName(type);
    const now = this.builder.now();
    const view: DatabaseView = { id, databaseID: ds, blockID: container, name, type, sortKey, createdAt: now, updatedAt: now, stamp: { ...ZERO_STAMP } };
    const ct = this.time(at(v, "created_time")); if (ct !== undefined) view.createdAt = ct;
    view.updatedAt = this.time(at(v, "last_edited_time")) ?? view.createdAt;
    this.differs = [];
    // Eigenschaften
    const vp: ViewProperty[] = [];
    for (const p of jarr(at(cfg, "properties"))) {
      const s = this.propRef(ds, jstr(at(p, "property_id")));
      if (!s || vp.some((x) => x.id === s.id)) continue;
      const vis = at(p, "visible");
      const e: ViewProperty = { id: s.id, visible: typeof vis === "boolean" ? vis : true };
      const w = num(at(p, "width")); if (w !== undefined) e.width = w;
      vp.push(e);
    }
    if (vp.length > 0) {
      if (type !== "table") for (const s of this.schemas.get(ds) ?? []) if (!vp.some((x) => x.id === s.id) && s.type !== "title") vp.push({ id: s.id, visible: false });
      view.properties = vp;
    }
    // Gruppierung
    const g = at(cfg, "group_by");
    if (g !== undefined && g !== null) {
      const s = this.viewRef(ds, at(g, "property_id"), "its groups");
      if (s) {
        const rule: NonNullable<DatabaseView["groupBy"]> = { propertyID: s.id };
        if (at(g, "hide_empty_groups") === true) rule.hideEmptyGroups = true;
        const gb = jstr(at(g, "group_by"));
        if (gb === "relative" || gb === "day" || gb === "week" || gb === "month" || gb === "year") rule.dateGrouping = gb;
        // „Alphabetisch“ gibt es in Based nicht als Regel: die Reihenfolge der Optionen steht dann fest in der Ansicht.
        const dir = jstr(at(g, "sort", "type")) ?? jstr(at(g, "sort"));
        if ((dir === "ascending" || dir === "descending") && s.options !== undefined) {
          const sorted = [...s.options].sort((a, b) => localizedStandardCompare(a.name, b.name)).map((o) => o.id);
          rule.groupOrder = ["", ...(dir === "ascending" ? sorted : sorted.reverse())];
        }
        // Nach Statusgruppen gruppiert Based nicht: die Optionen stehen dann in der Reihenfolge der Gruppen.
        if (gb === "group" && s.type === "status") {
          const all = (s.statusGroups ?? []).map((x) => x.optionIDs);
          rule.groupOrder = ["", ...(dir === "descending" ? all.reverse() : all).flat()];
          this.differs.push(`grouped by the groups of “${s.name}” in Notion, here by its options`);
        } else if (gb === "alphabet_prefix" || num(at(g, "range_size")) !== undefined || jobj(at(g, "group_by")) !== undefined) {
          this.differs.push(`“${s.name}” is grouped into ranges in Notion, here by single values`);
        }
        if (dir === "descending" && s.options === undefined) this.differs.push("groups are in descending order in Notion");
        // Von Hand geordnete und verborgene Gruppen nennt die API nicht, die Beschreibung (notion-offline) schon.
        const keys = (v: JSONValue | undefined) => jarr(v).flatMap((k) => (typeof k !== "string" ? [] : k === "" || s.options === undefined ? [k] : s.options.filter((o) => o.id === k).map((o) => o.id)));
        const order = keys(at(g, "group_order")), hidden = keys(at(g, "hidden_groups"));
        if (order.length > 0) rule.groupOrder = order;
        if (hidden.length > 0) rule.hiddenGroups = hidden;
        if (["board", "table", "list", "gallery"].includes(type)) view.groupBy = rule;
      }
    }
    if (type === "board") {
      const lane = this.viewRef(ds, at(cfg, "sub_group_by", "property_id"), "its sub-groups");
      if (lane) view.swimlanePropertyID = lane.id;
    }
    // Daten
    const dp = this.viewRef(ds, at(cfg, "date_property_id"), "its dates"); if (dp) view.datePropertyID = dp.id;
    const ep = this.propRef(ds, jstr(at(cfg, "end_date_property_id"))); if (ep) view.endDatePropertyID = ep.id;
    if ((type === "calendar" || type === "timeline") && view.datePropertyID === undefined) {
      const d = this.schemas.get(ds)?.find((x) => x.type === "date"); if (d) view.datePropertyID = d.id;
    }
    // Karten
    const cover = at(cfg, "cover");
    if (cover !== undefined && cover !== null) {
      switch (jstr(at(cover, "type"))) {
        case "page_cover": view.cardCover = { pageCover: {} }; break;
        case "page_content": view.cardCover = { pageContent: {} }; break;
        case "property": { const s = this.propRef(ds, jstr(at(cover, "property_id"))); view.cardCover = s ? { property: { _0: s.id } } : { none: {} }; break; }
      }
    } else if ((type === "gallery" || type === "board") && cover === null) view.cardCover = { none: {} };
    const size = jstr(at(cfg, "cover_size"));
    if (size === "small" || size === "medium" || size === "large") view.cardSize = size;
    const wrap = at(cfg, "wrap_cells"); if (typeof wrap === "boolean") view.wrapCells = wrap;
    if (type === "chart") view.chart = this.chart(cfg, ds);
    if (type === "map") {
      const m = this.viewRef(ds, at(cfg, "map_by"), "its places")?.id ?? this.schemas.get(ds)?.find((x) => x.type === "place")?.id;
      if (m !== undefined) view.mapPropertyID = m;
      const h = jstr(at(cfg, "height")); if (h !== undefined) view.mapHeight = h;
    }
    // Filter und Sortierung
    const f = at(v, "filter");
    this.lost = 0;
    this.widened = 0;
    if (f !== undefined && f !== null) {
      const grp = this.filterGroup(f, ds, view);
      if (typeof grp !== "string") view.filter = grp;
    }
    // Schnellfilter (die Filter-Chips über der Ansicht) gelten zusätzlich zum Filter.
    const quick: FilterItem[] = [];
    for (const [prop, cond] of Object.entries(jobj(at(v, "quick_filters")) ?? {})) {
      // `{}` ist ein Chip ohne gewählten Wert.
      if (Object.keys(jobj(cond) ?? {}).length === 0) continue;
      const item = this.condition({ property: prop, ...jobj(cond) }, ds, view);
      if (item === "lost") this.lost++;
      else if (item !== "none") quick.push(item);
    }
    if (this.lost > 0) {
      this.note([{ kind: "view", id, title: name }], `View “${name}”: ${this.lost} filter condition${this.lost === 1 ? "" : "s"} couldn't be carried over and ${this.lost === 1 ? "was" : "were"} left out, so it may show more rows than in Notion.`);
    }
    if (this.widened > 0) {
      this.note([{ kind: "view", id, title: name }], `View “${name}”: ${this.widened} filter condition${this.widened === 1 ? " is" : "s are"} wider in Based, so it may show more rows than in Notion.`);
    }
    if (quick.length > 0) {
      const base: FilterItem[] = view.filter === undefined ? [] : view.filter.combinator === "and" ? view.filter.items : [{ group: { _0: view.filter } }];
      view.filter = { combinator: "and", items: [...base, ...quick] };
    }
    const sorts: { propertyID: string; ascending: boolean }[] = [];
    for (const s of jarr(at(v, "sorts"))) {
      const asc = (jstr(at(s, "direction")) ?? "ascending") === "ascending";
      const ts = jstr(at(s, "timestamp"));
      const tp = ts === "created_time" || ts === "last_edited_time" ? this.timestampProperty(ts, ds, view) : undefined;
      if (tp !== undefined) sorts.push({ propertyID: tp, ascending: asc });
      else { const p = this.viewRef(ds, at(s, "property") ?? ts, "a sort"); if (p) sorts.push({ propertyID: p.id, ascending: asc }); }
    }
    if (sorts.length > 0) view.sorts = sorts;
    const scope = jstr(at(cfg, "subtasks", "filter_scope"));
    if (view.filter !== undefined && (scope === "parents" || scope === "subitems") && at(cfg, "subtasks", "display_mode") !== "disabled") {
      this.differs.push(`the filter only applies to ${scope === "parents" ? "parent items" : "sub-items"} in Notion, here to every row, so other rows may show than in Notion`);
    }
    for (const d of new Set(this.differs)) this.note([{ kind: "view", id, title: name }], `View “${name}”: ${d}.`);
    return view;
  }

  /** Spalte, die eine Ansicht nennt. Fehlt sie (gelöscht, oder eine Relation auf etwas nicht Geteiltes), steht es im Bericht. */
  private viewRef(ds: string, ref: JSONValue | undefined, what: string): PropertySchema | undefined {
    const id = jstr(ref), s = this.propRef(ds, id);
    if (id !== undefined && s === undefined) this.differs.push(`the property for ${what} isn't in the database (deleted, or related to something that isn't shared)`);
    return s;
  }

  private chart(cfg: JSONValue | undefined, ds: string): ChartConfig {
    const c: ChartConfig = { kind: "bar", aggregate: "count", dateBucket: "month", showLegend: true, showValues: true, sortByValue: false };
    switch (jstr(at(cfg, "chart_type"))) {
      case "bar": c.kind = "horizontalBar"; break;
      case "line": c.kind = at(cfg, "hide_line_fill_area") === false ? "area" : "line"; break;
      case "donut": c.kind = "donut"; break;
      case "number": c.kind = "number"; break;
      default: c.kind = "bar";
    }
    const theme = jstr(at(cfg, "color_theme")); if (theme !== undefined) c.colorTheme = theme;
    const h = jstr(at(cfg, "height")); if (h !== undefined) c.height = h;
    const capt = jstr(at(cfg, "caption")); if (capt) c.caption = capt;
    const x = at(cfg, "x_axis");
    if (x !== undefined && x !== null) {
      const xp = this.viewRef(ds, at(x, "property_id"), "its axis")?.id; if (xp !== undefined) c.xPropertyID = xp;
      const gb = jstr(at(x, "group_by"));
      if (gb === "day" || gb === "week" || gb === "quarter" || gb === "year") c.dateBucket = gb;
    } else {
      const xp = this.viewRef(ds, at(cfg, "x_axis_property_id"), "its axis"); if (xp) c.xPropertyID = xp.id;
    }
    const agg = at(cfg, "y_axis") ?? at(cfg, "value");
    if (agg !== undefined && agg !== null) {
      const a = jstr(at(agg, "aggregator")) ?? "count";
      const known = ["average", "max", "median", "min", "sum"].includes(a);
      const yp = known ? this.viewRef(ds, at(agg, "property_id"), "its values")?.id : undefined;
      // Gezählt werden Zeilen: mit einer Wertspalte zählte Based nur die, in denen eine Zahl steht.
      if (yp !== undefined) { c.yPropertyID = yp; c.aggregate = a; }
      else if (!known && a !== "count") this.differs.push(`the chart shows “${a}” in Notion, here the number of rows`);
    } else {
      // Ein Diagramm ohne Berechnung zeigt je Zeile ihren Wert.
      const yp = this.viewRef(ds, at(cfg, "y_axis_property_id"), "its values")?.id;
      if (yp !== undefined) { c.yPropertyID = yp; c.aggregate = "sum"; }
    }
    if (at(cfg, "stack_by", "property_id") !== undefined) this.differs.push("the chart is split into series in Notion, here it has one");
    const l = at(cfg, "show_data_labels"); if (typeof l === "boolean") c.showValues = l;
    if (at(cfg, "legend_position") === "off") c.showLegend = false;
    const s = jstr(at(cfg, "sort")); if (s !== undefined) c.sortByValue = s.startsWith("y_");
    if (s === "x_descending" || s === "y_ascending") this.differs.push("the chart is sorted the other way round in Notion");
    return c;
  }

  private timestampProperty(kind: StampKind, ds: string, view: DatabaseView): string {
    const type = kind === "created_time" ? "createdTime" : "lastEditedTime";
    const hit = this.schemas.get(ds)?.find((x) => x.type === type);
    const s: PropertySchema = hit ?? { id: stampPropertyID(ds, kind), name: type === "createdTime" ? "Created time" : "Last edited time", type };
    if (!hit) {
      this.schemas.set(ds, [...(this.schemas.get(ds) ?? []), s]);
      this.stampProperties.push({ databaseID: ds, property: s });
    }
    if (s.id === stampPropertyID(ds, kind) && !view.properties?.some((p) => p.id === s.id)) view.properties = [...(view.properties ?? []), { id: s.id, visible: false }];
    return s.id;
  }

  /**
   * Was sich nicht übersetzen lässt, fällt weg – aber nie so, dass die Ansicht dadurch weniger zeigt: in einer
   * „und“-Gruppe die einzelne Bedingung, in einer „oder“-Gruppe die ganze Gruppe.
   */
  private filterGroup(f: JSONValue, ds: string, view: DatabaseView): FilterGroup | "none" | "lost" {
    const and = at(f, "and"), or = at(f, "or");
    const items = Array.isArray(and) ? and : Array.isArray(or) ? or : undefined;
    const combinator = items === undefined || items === and ? "and" : "or";
    const before = this.lost;
    const out: FilterItem[] = [];
    let lost = false;
    for (const i of items ?? [f]) {
      if (items !== undefined && (at(i, "and") !== undefined || at(i, "or") !== undefined)) {
        const g = this.filterGroup(i, ds, view);
        if (g === "lost") lost = true;
        else if (g !== "none") out.push({ group: { _0: g } });
      } else {
        const c = this.condition(i, ds, view);
        if (c === "lost") { lost = true; this.lost++; }
        else if (c !== "none") out.push(c);
      }
    }
    if (lost && combinator === "or") { this.lost = before + leafCount(f); return "lost"; }
    if (out.length === 0) return lost ? "lost" : "none";
    return { combinator, items: out };
  }

  private condition(f: JSONValue, ds: string, view: DatabaseView): MappedFilter {
    let pid: string;
    let schema: PropertySchema | undefined;
    const ts = jstr(at(f, "timestamp"));
    if (ts !== undefined) {
      if (ts !== "created_time" && ts !== "last_edited_time") { this.approximations++; return "lost"; }
      const p = this.timestampProperty(ts, ds, view);
      pid = p; schema = this.schemas.get(ds)?.find((x) => x.id === p);
    } else {
      const s = this.propRef(ds, jstr(at(f, "property")));
      if (!s) { this.approximations++; return "lost"; }
      pid = s.id; schema = s;
    }
    const typeKey = Object.keys(jobj(f) ?? {}).find((k) => !["property", "timestamp", "type"].includes(k));
    if (typeKey === undefined) return "none";
    let body = at(f, typeKey);
    if (typeKey === "formula" || typeKey === "rollup") {
      const inner = Object.entries(jobj(body) ?? {})[0];
      if (inner && ["any", "every", "none"].includes(inner[0])) return this.quantified(inner[0], inner[1], schema, view);
      if (inner) {
        body = inner[1];
        // Ob eine Formel ein Datum ergibt, sagt der Filter selbst – ihr Spaltentyp hier ist „Formel“ oder Text.
        let kind = inner[0];
        const deeper = Object.entries(jobj(body) ?? {})[0];
        if (deeper && jobj(deeper[1]) !== undefined && ["rich_text", "select", "multi_select", "number", "date", "checkbox", "status", "people"].includes(deeper[0])) { body = deeper[1]; kind = deeper[0]; }
        if (kind === "date" && schema !== undefined) schema = { ...schema, type: "date" };
      }
    }
    const first = Object.entries(jobj(body) ?? {})[0];
    if (!first) return "none";
    const [opKey, raw] = first;
    // Eine nicht importierte Relation steht als Text da; eine Seiten-ID fände darin nichts.
    if (typeKey === "relation" && schema?.type !== "relation" && opKey !== "is_empty" && opKey !== "is_not_empty") { this.approximations++; return "lost"; }
    if (Array.isArray(raw) && raw.length === 0) return "none";
    let op: string;
    let value: FilterValue | undefined;
    const rel = (r: string): FilterValue => ({ relative: { _0: r } }) as FilterValue;
    const make = (op: string, value: FilterValue | undefined, part = ""): FilterItem => {
      const c: FilterCondition = { id: derivedID(view.id, "filter", pid, opKey + part, swiftJSONText(raw)), propertyID: pid, op };
      if (value !== undefined) c.value = value;
      return { condition: { _0: c } };
    };
    // Mitlaufende Grenzen: als „vorher oder im Zeitraum“ bleiben sie relativ, statt am Tag des Imports einzufrieren.
    const widen = (item: FilterItem): FilterItem => { this.approximations++; this.widened++; return item; };
    const either = (a: [string, string], b: [string, string]): FilterItem =>
      ({ group: { _0: { combinator: "or", items: [make(a[0], rel(a[1]), ":a"), make(b[0], rel(b[1]), ":b")] } } });
    const ahead = raw === "one_week_from_now" ? "nextWeek" : raw === "one_month_from_now" ? "nextMonth" : undefined;
    const back = raw === "one_week_ago" ? "pastWeek" : raw === "one_month_ago" ? "pastMonth" : undefined;
    if (schema !== undefined && ["date", "createdTime", "lastEditedTime"].includes(schema.type)) {
      if (ahead !== undefined && (opKey === "on_or_before" || opKey === "before")) {
        const item = either(["before", "today"], ["within", ahead]);
        return opKey === "before" ? widen(item) : item;
      }
      if (back !== undefined && (opKey === "on_or_after" || opKey === "after")) {
        const item = either(["after", "today"], ["within", back]);
        return opKey === "after" ? widen(item) : item;
      }
      // Based kennt nur Zeiträume: „vor pastWeek“ endet genau an ihrem Anfang, „nach nextWeek“ beginnt genau hinter ihr.
      // Wo der Rand nicht passt, gilt die nächstweitere Grenze.
      const week = ahead === "nextWeek" || back === "pastWeek";
      if (back !== undefined && opKey === "before") return make("before", rel(back));
      if (back !== undefined && opKey === "on_or_before") return widen(make("before", rel(week ? "yesterday" : "pastWeek")));
      if (ahead !== undefined && opKey === "after") return make("after", rel(ahead));
      if (ahead !== undefined && opKey === "on_or_after") return widen(make("after", rel(week ? "tomorrow" : "nextWeek")));
      if ((back ?? ahead) !== undefined && opKey === "equals") return widen(make("within", rel((back ?? ahead)!)));
    }
    // Based kennt keine Kalenderwoche als Filter: lieber einige Tage zu viel zeigen als kommende Einträge verstecken.
    if (opKey === "this_week") return widen(either(["within", "pastWeek"], ["within", "nextWeek"]));
    if (opKey === "this_month") return widen(either(["within", "pastMonth"], ["within", "nextMonth"]));
    switch (opKey) {
      case "equals": case "group_equals": op = "equals"; break;
      case "does_not_equal": case "group_does_not_equal": op = "notEquals"; break;
      case "contains": op = "contains"; break;
      case "does_not_contain": op = "notContains"; break;
      case "starts_with": op = "startsWith"; break;
      case "ends_with": op = "endsWith"; break;
      case "is_empty": op = "isEmpty"; break;
      case "is_not_empty": op = "isNotEmpty"; break;
      case "greater_than": op = "greater"; break;
      case "less_than": op = "less"; break;
      case "greater_than_or_equal_to": op = "greaterOrEqual"; break;
      case "less_than_or_equal_to": op = "lessOrEqual"; break;
      case "before": op = "before"; break;
      case "after": op = "after"; break;
      case "on_or_before": op = "onOrBefore"; break;
      case "on_or_after": op = "onOrAfter"; break;
      case "past_week": op = "within"; value = rel("pastWeek"); break;
      case "past_month": op = "within"; value = rel("pastMonth"); break;
      case "past_year": op = "within"; value = rel("pastYear"); break;
      case "next_week": op = "within"; value = rel("nextWeek"); break;
      case "next_month": op = "within"; value = rel("nextMonth"); break;
      case "next_year": op = "within"; value = rel("nextYear"); break;
      default: this.approximations++; return "lost";
    }
    if (op !== "isEmpty" && op !== "isNotEmpty" && value === undefined) {
      value = this.filterValue(raw, schema, opKey.startsWith("group_"));
      if (value === undefined) { this.approximations++; return "lost"; }
    }
    return make(op, value);
  }

  /**
   * Rollup mit „mindestens eins / alle / keins“. Based vergleicht die Werte als einen Text und kennt keine Quantoren:
   * „mindestens eins“ wird zu „enthält“ (zeigt eher mehr), leer/nicht leer ist genau, alles andere fällt weg.
   */
  private quantified(quantor: string, cond: JSONValue, schema: PropertySchema | undefined, view: DatabaseView): MappedFilter {
    const [kind, test] = Object.entries(jobj(cond) ?? {})[0] ?? [];
    const [op, raw] = Object.entries(jobj(test) ?? {})[0] ?? [];
    if (kind === undefined || op === undefined || raw === undefined || schema === undefined) return "none";
    const make = (o: string, value?: string): FilterItem => {
      const c: FilterCondition = { id: derivedID(view.id, "filter", schema.id, quantor + ":" + op, swiftJSONText(raw)), propertyID: schema.id, op: o };
      if (value !== undefined) c.value = { text: { _0: value } } as FilterValue;
      return { condition: { _0: c } };
    };
    const list = schema.type === "text" || (schema.type === "rollup" && schema.rollup?.function === "showOriginal");
    if (list && op === "is_not_empty" && quantor === "any") return make("isNotEmpty");
    if (list && ((op === "is_not_empty" && quantor === "none") || (op === "is_empty" && quantor === "every"))) return make("isEmpty");
    this.approximations++;
    const user = kind === "people" && typeof raw === "string" ? this.snap.users.get(notionUUID(raw) ?? raw) : undefined;
    const text = kind === "people" ? user : ["title", "rich_text", "select", "status", "multi_select", "url", "email", "phone_number"].includes(kind) && typeof raw === "string" ? raw : undefined;
    if (!list || quantor !== "any" || !text || !["equals", "contains", "starts_with", "ends_with"].includes(op)) return "lost";
    this.widened++;
    return make("contains", text);
  }

  private filterValue(raw: JSONValue, schema: PropertySchema | undefined, group = false): FilterValue | undefined {
    const fv = (k: string, v: unknown) => ({ [k]: { _0: v } }) as FilterValue;
    if (Array.isArray(raw)) {
      // Mehrere Werte heißen in Notion „einer davon“ – genau so liest Based eine Optionsliste.
      // Fehlt einer davon in Based („ich“, unbekannte Person), ginge mit ihm ein Teil der Zeilen verloren: dann keiner.
      const all: string[] = [];
      for (const x of raw) {
        const one = (this.filterValue(x, schema, group) as { options?: { _0: string[] } } | undefined)?.options?._0;
        if (one === undefined) return undefined;
        all.push(...one);
      }
      return all.length > 0 ? fv("options", [...new Set(all)]) : undefined;
    }
    if (typeof raw === "boolean") return fv("bool", raw);
    if (typeof raw === "number") return fv("number", raw);
    if (typeof raw !== "string") return undefined;
    const s = raw;
    if (!schema) return fv("text", s);
    switch (schema.type) {
      case "select": case "status": case "multiSelect":
      {
        const option = group ? undefined : schema.options?.find((o) => o.name === s || o.id === s)?.id;
        // Statusfilter dürfen eine ganze Gruppe nennen („In progress“): alle ihre Optionen.
        const members = option === undefined ? schema.statusGroups?.find((g) => g.name === s || g.id === s)?.optionIDs : undefined;
        // Eine Option, die es hier nicht gibt, träfe auf nichts zu und leerte die Ansicht.
        const ids = option !== undefined ? [option] : members;
        return ids !== undefined && ids.length > 0 ? fv("options", [...ids]) : undefined;
      }
      case "person": case "createdBy": case "lastEditedBy":
      {
        const id = notionUUID(s);
        const name = id === undefined ? (s === "me" ? undefined : s) : this.snap.users.get(id);
        return name === undefined ? undefined : fv("options", [name]);
      }
      case "relation": return fv("options", [notionUUID(s) ?? s]);
      case "date": case "createdTime": case "lastEditedTime":
        switch (s) {
          case "today": return fv("relative", "today");
          case "tomorrow": return fv("relative", "tomorrow");
          case "yesterday": return fv("relative", "yesterday");
          default: { const p = this.parseDate(s); return p ? fv("date", p.date) : undefined; }
        }
      case "number": case "uniqueID": { const n = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(s.trim()) && s.trim() === s ? Number(s) : NaN; return Number.isFinite(n) ? fv("number", n) : fv("text", s); }
      case "checkbox": return fv("bool", s === "true");
      default: return fv("text", s);
    }
  }

  // MARK: Text

  richText(arr: JSONValue | undefined): RichText {
    const runs: Run[] = [];
    for (const r of jarr(arr)) {
      const a = at(r, "annotations");
      const m: Marks = {};
      if (at(a, "bold") === true) m.b = true;
      if (at(a, "italic") === true) m.i = true;
      if (at(a, "strikethrough") === true) m.s = true;
      if (at(a, "underline") === true) m.u = true;
      if (at(a, "code") === true) m.c = true;
      const color = notionColor(jstr(at(a, "color"))); if (color !== undefined) m.color = color as Marks["color"];
      const plain = jstr(at(r, "plain_text")) ?? "";
      switch (jstr(at(r, "type"))) {
        case "equation": { const ex = jstr(at(r, "equation", "expression")) ?? plain; runs.push({ t: ex, m, eq: ex }); break; }
        case "mention": {
          const men = at(r, "mention");
          const kind = jstr(at(men, "type")) ?? "";
          switch (kind) {
            case "page": case "database": {
              const id = nid(at(men, kind, "id"));
              if (id && this.known(id)) {
                const href = this.opts.assumeImported === true ? jstr(at(r, "href")) : undefined;
                if (href !== undefined) m.link = this.link(href);
                runs.push({ t: plain === "" ? this.pageTitle(id) : plain, m, mention: { page: { _0: id } } });
              } else {
                const href = jstr(at(r, "href")) ?? (id ? "https://www.notion.so/" + id.replaceAll("-", "") : undefined);
                if (href !== undefined) m.link = href;
                runs.push({ t: plain === "" ? "Untitled" : plain, m });
              }
              break;
            }
            case "user": {
              const name = this.user(at(men, "user")) ?? plain.replaceAll("@", "");
              runs.push({ t: plain === "" ? "@" + name : plain, m, mention: { user: { _0: name } } });
              break;
            }
            case "date": {
              const d = this.dateValue(at(men, "date"));
              runs.push(d ? { t: plain, m, mention: { date: { _0: d } } } : { t: plain, m });
              break;
            }
            case "link_preview": case "link_mention": {
              const url = jstr(at(men, kind, "url")) ?? jstr(at(men, kind, "href")) ?? jstr(at(r, "href")) ?? plain;
              runs.push({ t: plain === "" ? url : plain, m, mention: { link: { _0: url } } });
              break;
            }
            default: {
              if (kind === "template_mention") this.placeholders += 1;
              const h = jstr(at(r, "href")); if (h !== undefined) m.link = this.link(h);
              runs.push({ t: plain, m });
            }
          }
          break;
        }
        default: {
          const content = jstr(at(r, "text", "content")) ?? plain;
          const h = jstr(at(r, "text", "link", "url")) ?? jstr(at(r, "href"));
          if (h !== undefined) m.link = this.link(h);
          runs.push({ t: content, m });
        }
      }
    }
    return toRichText(normalize(runs));
  }

  private link(href: string): string {
    const url = href.startsWith("/") ? "https://www.notion.so" + href : href;
    if (this.opts.assumeImported === true) return url;
    const id = notionPageLink(url);
    return id !== undefined && this.importedIDs.has(id) ? "based://page/" + id + notionAnchor(url) : url;
  }

  // MARK: Symbole, Dateien, Personen, Daten

  private icon(j: JSONValue | undefined): BlockProps["icon"] | undefined {
    if (j === undefined || j === null) return undefined;
    switch (jstr(at(j, "type"))) {
      case "emoji": return jstr(at(j, "emoji"));
      case "external": { const u = jstr(at(j, "external", "url")); return u !== undefined ? { url: u } : undefined; }
      case "file": case "file_upload": { const m = this.media(j); return m.asset ? { asset: m.asset } : m.url !== undefined ? { url: m.url } : undefined; }
      case "custom_emoji": {
        const url = jstr(at(j, "custom_emoji", "url"));
        if (url === undefined) return undefined;
        const local = this.snap.files.get(notionFileKey(url));
        if (local) {
          const ext = local.name.includes(".") ? local.name.slice(local.name.lastIndexOf(".") + 1) : "";
          return { asset: this.fileAsset(notionFileKey(url), local, (jstr(at(j, "custom_emoji", "name")) ?? "emoji") + "." + ext) };
        }
        return { url };
      }
      case "icon": return { url: `https://www.notion.so/icons/${jstr(at(j, "icon", "name")) ?? "document"}_${jstr(at(j, "icon", "color")) ?? "gray"}.svg` };
      default: return undefined;
    }
  }

  private cover(j: JSONValue | undefined): BlockProps["cover"] | undefined {
    if (j === undefined || j === null) return undefined;
    const m = this.media(j);
    return m.asset ? { asset: { _0: m.asset } } : m.url !== undefined ? { url: { _0: m.url } } : undefined;
  }

  /** Datei aus dem Snapshot, ohne eine ausgelagerte jetzt schon zu lesen. */
  private fileAsset(key: string, f: NotionFile, name: string): AssetRef {
    return f.lazy ? this.builder.assetLazy(key, f.lazy.size, f.lazy.load, name) : this.builder.asset(key, f.data ?? new Uint8Array(0), name);
  }

  private media(j: JSONValue | undefined): { asset?: AssetRef; url?: string } {
    if (j === undefined) return {};
    const t = jstr(at(j, "type")) ?? "";
    const url = jstr(at(j, t, "url")) ?? jstr(at(j, "external", "url")) ?? jstr(at(j, "file", "url"));
    if (url === undefined) return {};
    const local = t !== "external" ? this.snap.files.get(notionFileKey(url)) : undefined;
    if (local) return { asset: this.fileAsset(notionFileKey(url), local, jstr(at(j, "name")) ?? local.name) };
    return { url };
  }

  private user(j: JSONValue | undefined): string | undefined {
    if (j === undefined || j === null) return undefined;
    const n = jstr(at(j, "name"));
    if (n) return n;
    const id = nid(at(j, "id"));
    if (id && this.snap.users.has(id)) return this.snap.users.get(id);
    return jstr(at(j, "person", "email"));
  }

  private time(j: JSONValue | undefined): number | undefined {
    const s = jstr(j);
    return s === undefined ? undefined : isoSeconds(s);
  }

  private parseDate(s: string): { date: number; time: boolean } | undefined {
    if ([...s].length <= 10) { const d = daySeconds(s); return d !== undefined ? { date: d, time: false } : undefined; }
    const t = isoSeconds(s);
    if (t !== undefined) return { date: t, time: true };
    const d = daySeconds(s.slice(0, 10));
    return d !== undefined ? { date: d, time: false } : undefined;
  }

  private dateValue(j: JSONValue | undefined): DateValue | undefined {
    const start = jstr(at(j, "start"));
    if (start === undefined) return undefined;
    const s = this.parseDate(start);
    if (!s) return undefined;
    const endRaw = jstr(at(j, "end"));
    const e = endRaw !== undefined ? this.parseDate(endRaw) : undefined;
    const d: DateValue = { start: s.date, includeTime: s.time };
    if (e) d.end = e.date;
    // BSD-578: ohne Uhrzeit ein Kalendertag – der Tag steht mit im Wert
    return d.includeTime ? d : stampDay(d);
  }

  private titleText(page: JSONValue): RichText {
    for (const v of Object.values(jobj(at(page, "properties")) ?? {})) {
      if (at(v, "type") !== "title") continue;
      const m = this.snap.propertyItems.get(nid(at(page, "id")) ?? ""), pid = jstr(at(v, "id")) ?? "";
      const full = (m?.get(pid) ?? m?.get(pct(pid)))?.map((x) => at(x, "title") ?? x);
      return this.richText(full ?? at(v, "title"));
    }
    return this.richText(at(page, "title"));
  }
}

export type { Obj as NotionObject };
