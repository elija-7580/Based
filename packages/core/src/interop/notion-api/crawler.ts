// BSD-217: holt alles, was von den Zielen aus erreichbar ist (Port von Swift `NotionCrawler`): Seiten, Blöcke,
// Datenbanken, Datenquellen, Ansichten, Zeilen, abgeschnittene Property-Werte, Dateien, Nutzer. Ergebnis ist ein
// reiner Datenstand (`NotionSnapshot`), den `mapNotionSnapshot` offline in Records übersetzt.
import type { JSONValue } from "../../json.js";
import type { LazyAsset } from "../builder.js";
import { notionUUID } from "../importids.js";
import { NotionAPIError, nextCursor, unreadableAnswer, type NotionClient } from "./client.js";
import type { ImportPlace } from "../import-places.js";

export interface NotionImportOptions {
  /** Inhalt der Datenbankzeilen holen (eine Anfrage je Zeile). */
  rowContent: boolean;
  /** Datenbanken mitnehmen, auf die Relationen zeigen. */
  followRelations: boolean;
  /** Von Notion gehostete Dateien kopieren (ihre URLs laufen nach einer Stunde ab). */
  downloadFiles: boolean;
  subpages: boolean;
  maxConcurrent: number;
  /**
   * BSD-317 (Hybrid): `false` holt keinen Seiteninhalt (`blocks/{id}/children`) – nur Seiten, Datenbanken, Schemas,
   * Ansichten, Zeilen und Nutzer. Den Inhalt liefert dann der ZIP-Export.
   */
  blockContent?: boolean;
  /** BSD-317: in `crawlContent` Datenbanken im Inhalt nicht nachladen (die Struktur kennt sie schon). */
  followDatabases?: boolean;
  /**
   * BSD-317 (Delta): nur, was seit diesem Zeitpunkt (ISO) in Notion bearbeitet wurde – die Suche läuft absteigend nach
   * `last_edited_time` und hört dort auf; Zeilen werden mit demselben Zeitfilter abgefragt.
   */
  editedSince?: string;
  /** BSD-317: Netz- und Serverfehler brechen ab, statt als Warnung zu einem lückenhaften Ergebnis zu führen. */
  strict?: boolean;
  /**
   * Heruntergeladene Dateien gleich auslagern (z. B. auf die Platte), statt sie bis zum Ende der Struktur im Speicher
   * zu halten. Zurück kommt, wie die Datei später gelesen wird.
   */
  spill?: ((data: Uint8Array) => LazyAsset) | undefined;
  /** `false`: nicht nach Datenbankvorlagen fragen (die Quelle kennt den Endpunkt nicht, etwa ein Export ohne Netz). */
  templates?: boolean | undefined;
}

/** Heruntergeladene Datei: im Speicher (`data`) oder ausgelagert (`lazy`). */
export interface NotionFile { name: string; data?: Uint8Array; lazy?: LazyAsset }

export const defaultNotionImportOptions = (): NotionImportOptions => ({ rowContent: true, followRelations: true, downloadFiles: true, subpages: true, maxConcurrent: 3 });

/** Eine Vorlage, wie `data_sources/{id}/templates` sie nennt; ihre Seite steht in `pages`, wenn sie lesbar war. */
export interface NotionTemplate { id: string; name: string; isDefault: boolean }

export type NotionRoot = { page: string } | { database: string };

export interface NotionSnapshot {
  roots: NotionRoot[];
  pages: Map<string, JSONValue>;
  children: Map<string, JSONValue[]>;
  databases: Map<string, JSONValue>;
  dataSources: Map<string, JSONValue>;
  views: Map<string, JSONValue[]>;
  rows: Map<string, string[]>;
  /** Datenquelle → ihre Vorlagen; fehlt der Eintrag, ist die Liste unbekannt (nicht gefragt oder nicht lesbar). */
  templates: Map<string, NotionTemplate[]>;
  propertyItems: Map<string, Map<string, JSONValue[]>>;
  /** `notionFileKey(url)` → heruntergeladene Datei. */
  files: Map<string, NotionFile>;
  users: Map<string, string>;
  warnings: string[];
  /** Ziele zu Zeilen aus `warnings`. */
  places: Map<string, ImportPlace[]>;
}

export const emptySnapshot = (): NotionSnapshot => ({
  roots: [], pages: new Map(), children: new Map(), databases: new Map(), dataSources: new Map(), views: new Map(), rows: new Map(), templates: new Map(),
  propertyItems: new Map(), files: new Map(), users: new Map(), warnings: [], places: new Map(),
});

/** Kennungen aller genannten Vorlagen. Sie sind weder Zeilen noch lose Seiten. */
export const templateIDs = (snap: NotionSnapshot): Set<string> => new Set([...snap.templates.values()].flat().map((t) => t.id));

/** Signierte Datei-URLs ändern sich bei jeder Anfrage; der Pfad bestimmt die Datei. */
export function notionFileKey(url: string): string {
  const i = url.search(/[?#]/);
  return i >= 0 ? url.slice(0, i) : url;
}

type Obj = { [k: string]: JSONValue };
export const jobj = (v: JSONValue | undefined): Obj | undefined => (v && typeof v === "object" && !Array.isArray(v) ? v : undefined);
export const jarr = (v: JSONValue | undefined): JSONValue[] => (Array.isArray(v) ? v : []);
export const jstr = (v: JSONValue | undefined): string | undefined => (typeof v === "string" ? v : undefined);
export const at = (v: JSONValue | undefined, ...path: string[]): JSONValue | undefined => {
  let cur = v;
  for (const k of path) { cur = jobj(cur)?.[k]; if (cur === undefined) return undefined; }
  return cur;
};
/** Normalisierte ID (Striche, klein). */
export const nid = (v: JSONValue | undefined): string | undefined => { const s = jstr(v); return s === undefined ? undefined : notionUUID(s) ?? s; };

/** Ansichten, die nur als Widget in einem Dashboard stehen (keine Reiter). */
export function widgetIDs(views: readonly JSONValue[]): Set<string> {
  const out = new Set<string>();
  for (const v of views) {
    const id = nid(at(v, "id"));
    if (id && nid(at(v, "dashboard_view_id")) !== undefined) out.add(id);
    for (const w of widgetsOf(v)) out.add(w);
  }
  return out;
}
const widgetsOf = (v: JSONValue): string[] =>
  jarr(at(v, "configuration", "rows")).flatMap((row) => jarr(at(row, "widgets"))).flatMap((w) => { const x = nid(at(w, "view_id")); return x ? [x] : []; });

/** Quelle, zu der ein Reiter gehört. Ein Dashboard ohne eigene Quelle gehört zu der seines ersten Widgets. */
export function viewSource(v: JSONValue, find: (id: string) => JSONValue | undefined): string | undefined {
  const own = nid(at(v, "data_source_id"));
  if (own !== undefined || at(v, "type") !== "dashboard") return own;
  for (const w of widgetsOf(v)) { const ds = nid(at(find(w), "data_source_id")); if (ds !== undefined) return ds; }
  return undefined;
}

/** Quellen der Reiter in ihrer Reihenfolge, ohne Quellen, die nur Widgets zeigen. */
export function tabSources(views: readonly JSONValue[]): string[] {
  const widgets = widgetIDs(views);
  const byID = new Map(views.map((v) => [nid(at(v, "id")), v]));
  return [...new Set(views.flatMap((v) => {
    const id = nid(at(v, "id"));
    const ds = id === undefined || widgets.has(id) ? undefined : viewSource(v, (x) => byID.get(x));
    return ds === undefined ? [] : [ds];
  }))];
}

/** Zu jedem Dashboard der Liste die Widgets dazunehmen, die unter einem anderen Container stehen. */
export function addWidgets(views: readonly JSONValue[], all: ReadonlyMap<string, JSONValue>): JSONValue[] {
  const out = [...views];
  const have = new Set(views.map((v) => nid(at(v, "id"))));
  for (const v of views) for (const w of widgetsOf(v)) { const x = all.get(w); if (x !== undefined && !have.has(w)) { have.add(w); out.push(x); } }
  return out;
}

/** So viele Personen oder Erwähnungen nennt ein Seitenobjekt höchstens; ab da kann etwas fehlen, ohne dass Notion es sagt. */
export const INLINE_LIMIT = 25;
function mayBeCut(v: JSONValue): boolean {
  if (at(v, "has_more") === true) return true;
  const type = jstr(at(v, "type"));
  if (type === "people" || type === "relation") return jarr(at(v, type)).length >= INLINE_LIMIT;
  if (type === "title" || type === "rich_text") return jarr(at(v, type)).filter((r) => at(r, "type") === "mention").length >= INLINE_LIMIT;
  return false;
}

/** Antwort auf ein einzelnes Objekt; ohne ID ist sie nicht zu gebrauchen und fiele sonst still weg. */
async function object(client: NotionClient, path: string): Promise<JSONValue> {
  const v = await client.get(path);
  if (nid(at(v, "id")) === undefined) throw unreadableAnswer(`GET /v1/${path}: no id`);
  return v;
}

type Job =
  | { k: "resolve"; id: string } | { k: "search" } | { k: "page"; id: string } | { k: "children"; id: string }
  | { k: "database"; id: string } | { k: "dataSource"; id: string } | { k: "rows"; id: string } | { k: "views"; id: string }
  | { k: "templates"; id: string } | { k: "template"; id: string; name: string; source: string; isDefault: boolean }
  | { k: "propertyItem"; page: string; prop: string } | { k: "download"; url: string; name: string | undefined } | { k: "users" };

// Eine Datei zählt einmal: Suche und Zeilenabfrage nennen dieselbe Datei mit verschiedenen Signaturen.
const jobKey = (j: Job) => (j.k === "download" ? "download:" + notionFileKey(j.url) : JSON.stringify(j));

interface Outcome {
  pages: JSONValue[]; children: [string, JSONValue[]][]; databases: JSONValue[]; dataSources: JSONValue[]; views: [string, JSONValue[]][];
  rows: [string, string[]][]; templates: [string, NotionTemplate[]][]; viewOrders: [string, string[]][]; propertyItems: [string, string, JSONValue[]][];
  files: [string, NotionFile][]; users: [string, string][]; roots: NotionRoot[]; searchResults: JSONValue[];
  warnings: string[]; next: Job[];
}
const outcome = (): Outcome => ({ pages: [], children: [], databases: [], dataSources: [], views: [], rows: [], templates: [], viewOrders: [], propertyItems: [], files: [], users: [], roots: [], searchResults: [], warnings: [], next: [] });

const sameRoot = (a: NotionRoot, b: NotionRoot) => ("page" in a && "page" in b && a.page === b.page) || ("database" in a && "database" in b && a.database === b.database);

export class NotionCrawler {
  onProgress: ((done: number, total: number, message: string) => void) | undefined;
  private readonly snap = emptySnapshot();
  private queue: Job[] = [];
  /** So viele Dateien stehen vorn in der Schlange. */
  private downloads = 0;
  private readonly seen = new Set<string>();
  /** Datei → Seiten und Blöcke, die sie zeigen. */
  private readonly fileUsers = new Map<string, string[]>();
  /** Seiteninhalt und Dateien, solange eine Vorschau offen ist. */
  private held: Job[] | undefined;
  private done = 0;
  private readonly viewOrders = new Map<string, string[]>();

  constructor(private readonly client: NotionClient, private readonly options: NotionImportOptions = defaultNotionImportOptions()) {}

  /** Holt die Ziele (leer = alles, was mit der Integration geteilt ist). */
  async crawl(targets: readonly string[], preview?: (snap: NotionSnapshot, atLeast: boolean) => Promise<void>): Promise<NotionSnapshot> {
    if (preview) this.held = [];
    this.enqueue({ k: "users" });
    if (targets.length === 0) this.enqueue({ k: "search" });
    else for (const id of targets) this.enqueue({ k: "resolve", id });
    await this.drain();
    if (preview && this.held) {
      const held = this.held;
      this.held = undefined;
      // Erst der Inhalt zeigt Unterseiten, die niemand genannt hat.
      await preview(this.snap, (targets.length > 0 && this.options.subpages && held.some((j) => j.k === "children")) || this.client.capped.size > 0);
      for (const j of held) this.queueUp(j);
      await this.drain();
    }
    for (const what of this.client.capped) this.snap.warnings.push(`Notion stopped listing “${what}” at its limit; there is more that wasn't read.`);
    this.finishRows();
    return this.snap;
  }

  private async drain(): Promise<NotionSnapshot> {
    while (this.queue.length > 0) {
      if (this.client.signal?.aborted) throw new NotionAPIError("cancelled", "");
      const batch = this.queue.splice(0, Math.max(1, this.options.maxConcurrent));
      this.downloads = Math.max(0, this.downloads - batch.length);
      const outcomes = await Promise.all(batch.map((j) => this.run(j)));
      for (const o of outcomes) this.merge(o);
      this.done += batch.length;
      this.onProgress?.(this.done, this.done + this.queue.length, this.describe(batch[0]));
    }
    return this.snap;
  }

  /** Zeilenreihenfolge und Abschluss nach `drain` (voller Lauf). */
  private finishRows() {
    const templates = templateIDs(this.snap);
    if (templates.size > 0) for (const [ds, ids] of this.snap.rows) this.snap.rows.set(ds, ids.filter((x) => !templates.has(x)));
    // Zeilenreihenfolge: zuerst die der Hauptansicht, dann der Rest in Abfrage-Reihenfolge.
    for (const [ds, ids] of this.snap.rows) {
      const order = this.viewOrders.get(ds);
      if (!order || order.length === 0) continue;
      const set = new Set(ids);
      const out = order.filter((x) => set.has(x));
      const placed = new Set(out);
      this.snap.rows.set(ds, [...out, ...ids.filter((x) => !placed.has(x))]);
    }
  }

  private get content() { return this.options.blockContent !== false; }

  /**
   * Bricht dieser Fehler den Lauf ab? Immer: Token abgelehnt, abgebrochen. Mit `strict` außerdem alles, was kein
   * „nicht gefunden / nicht geteilt“ ist (Netz weg, 5xx, Ratenlimit erschöpft) – ein lückenhafter Stand wäre sonst
   * nicht von einem vollständigen zu unterscheiden. Ausnahme: eine Datei, die Notion nicht (mehr) herausgibt (4xx).
   * Sie käme bei jedem Versuch wieder und hielte den ganzen Import auf; sie steht als Warnung im Bericht. Dasselbe gilt,
   * wenn Notion den Inhalt einer Seite, eine Ansicht oder einen Property-Wert mit 400 ablehnt, und für das Ziel selbst und
   * eine Datenbank: Die ID einer Datenbank ist keine Seite, eine verknüpfte Datenbank keine eigene; beides meldet Notion mit 400.
   */
  private fatal(e: unknown, job?: Job): boolean {
    if (e instanceof NotionAPIError && (e.kind === "unauthorized" || e.kind === "cancelled")) return true;
    if (job?.k === "download" && e instanceof NotionAPIError && e.status >= 400 && e.status < 500) return false;
    if ((job?.k === "children" || job?.k === "views" || job?.k === "propertyItem" || job?.k === "resolve" || job?.k === "database" || job?.k === "templates" || job?.k === "template") && e instanceof NotionAPIError && e.status === 400) return false;
    return this.options.strict === true && !(e instanceof NotionAPIError && (e.kind === "notFound" || e.kind === "restricted"));
  }

  /** Antwortet Notion selbst? Dann fehlt nur der Server einer Datei (gesperrt, weg), und das hält den Import nicht auf. */
  private async online(): Promise<boolean> {
    try { await this.client.get("users/me"); return true; }
    catch (e) { if (this.fatal(e)) return false; return true; }
  }

  /** BSD-317: nur den Inhalt dieser Seiten holen (Blöcke mit Kindern, Dateien) – ohne Unterseiten. */
  async crawlContent(pages: readonly string[]): Promise<NotionSnapshot> {
    for (const id of pages) this.enqueue({ k: "children", id });
    return this.drain();
  }

  /** BSD-317: Suche absteigend nach Bearbeitungszeit, bis zum ersten Treffer vor `since`. */
  private async searchSince(since: string): Promise<JSONValue[]> {
    const out: JSONValue[] = [];
    const limit = Date.parse(since);
    const seen = new Set<string>();
    let cursor: string | undefined;
    do {
      const body: { [k: string]: JSONValue } = { page_size: 100, sort: { direction: "descending", timestamp: "last_edited_time" }, ...(cursor ? { start_cursor: cursor } : {}) };
      const r = jobj(await this.client.post("search", body));
      if (r === undefined || !Array.isArray(r.results)) throw unreadableAnswer("search: no results");
      let older = false;
      for (const x of r.results) {
        const t = Date.parse(jstr(at(x, "last_edited_time")) ?? "");
        if (Number.isFinite(t) && Number.isFinite(limit) && t < limit) { older = true; continue; }
        out.push(x);
      }
      cursor = older ? undefined : nextCursor(r, seen, "search");
    } while (cursor !== undefined);
    return out;
  }

  private describe(job: Job | undefined): string {
    switch (job?.k) {
      case "page": return "Page " + notionTitle(this.snap.pages.get(job.id) ?? null);
      case "children": return "Reading page content…";
      case "database": case "dataSource": return "Reading databases…";
      case "rows": return "Reading database rows…";
      case "views": return "Reading views…";
      case "templates": case "template": return "Reading templates…";
      case "download": return "Downloading files…";
      case "search": return "Searching pages shared with the integration…";
      default: return "Reading Notion…";
    }
  }

  private enqueue(job: Job) {
    const k = jobKey(job);
    if (this.seen.has(k)) return;
    this.seen.add(k);
    if (this.held && (job.k === "children" || job.k === "download")) this.held.push(job);
    else this.queueUp(job);
  }

  private queueUp(job: Job) {
    // Dateien zuerst: ihre signierten Adressen laufen nach einer Stunde ab, die Struktur kann länger dauern.
    if (job.k === "download") this.queue.splice(this.downloads++, 0, job);
    else this.queue.push(job);
  }

  private merge(o: Outcome) {
    for (const p of o.pages) { const id = nid(at(p, "id")); if (id) this.snap.pages.set(id, p); }
    for (const [id, c] of o.children) this.snap.children.set(id, c);
    for (const d of o.databases) { const id = nid(at(d, "id")); if (id) this.snap.databases.set(id, d); }
    for (const d of o.dataSources) { const id = nid(at(d, "id")); if (id) this.snap.dataSources.set(id, d); }
    for (const [id, v] of o.views) this.snap.views.set(id, v);
    for (const [id, r] of o.rows) this.snap.rows.set(id, r);
    for (const [id, t] of o.templates) this.snap.templates.set(id, t);
    for (const [id, r] of o.viewOrders) this.viewOrders.set(id, r);
    for (const [p, prop, items] of o.propertyItems) {
      const m = this.snap.propertyItems.get(p) ?? new Map<string, JSONValue[]>();
      m.set(prop, items);
      this.snap.propertyItems.set(p, m);
    }
    for (const [k, f] of o.files) this.snap.files.set(k, f);
    for (const [id, n] of o.users) this.snap.users.set(id, n);
    for (const r of o.roots) if (!this.snap.roots.some((x) => sameRoot(x, r))) this.snap.roots.push(r);
    this.snap.warnings.push(...o.warnings);
    if (o.searchResults.length > 0) this.planSearch(o.searchResults);
    for (const j of o.next) this.enqueue(j);
  }

  private async run(job: Job): Promise<Outcome> {
    const o = outcome();
    const c = this.client;
    try {
      switch (job.k) {
        case "users":
          for (const u of await c.paginateGet("users").catch((e: unknown) => { if (this.fatal(e)) throw e; return [] as JSONValue[]; })) {
            const id = nid(at(u, "id")), n = jstr(at(u, "name")) ?? jstr(at(u, "person", "email"));
            if (id && n !== undefined) o.users.push([id, n]);
          }
          break;
        case "search":
          o.searchResults = this.options.editedSince === undefined ? await c.paginatePost("search") : await this.searchSince(this.options.editedSince);
          if (o.searchResults.length === 0 && this.options.editedSince === undefined) o.warnings.push("Nothing is shared with the integration yet. In Notion, open a page → ••• → Connections → add the integration.");
          break;
        case "resolve": await this.resolve(job.id, o); break;
        case "page": {
          const p = await object(c, `pages/${job.id}`);
          o.pages.push(p);
          this.filesOfPage(p, o);
          this.cutValues(p, o);
          if (this.content) o.next.push({ k: "children", id: job.id });
          break;
        }
        case "children": {
          const blocks = await c.paginateGet(`blocks/${job.id}/children`);
          o.children.push([job.id, blocks]);
          for (const b of blocks) this.follow(b, o);
          break;
        }
        case "database": {
          let d: JSONValue;
          try { d = await object(c, `databases/${job.id}`); }
          catch (e) {
            // Verknüpfte Datenbanken gibt die API nicht heraus, wohl aber ihre Ansichten samt Quelle.
            const linked = isMissing(e) ? await this.linkedContainer(job.id) : undefined;
            if (linked === undefined) throw e;
            d = linked;
          }
          o.databases.push(d);
          this.filesOfPage(d, o);
          for (const ds of jarr(at(d, "data_sources"))) { const id = nid(at(ds, "id")); if (id) o.next.push({ k: "dataSource", id }); }
          o.next.push({ k: "views", id: job.id });
          break;
        }
        case "dataSource": {
          const ds = await object(c, `data_sources/${job.id}`);
          o.dataSources.push(ds);
          o.next.push({ k: "rows", id: job.id });
          if (this.options.templates !== false) o.next.push({ k: "templates", id: job.id });
          const owner = nid(at(ds, "parent", "database_id"));
          if (owner) o.next.push({ k: "database", id: owner });
          if (this.options.followRelations) {
            for (const prop of Object.values(jobj(at(ds, "properties")) ?? {})) {
              if (at(prop, "type") !== "relation") continue;
              const target = nid(at(prop, "relation", "data_source_id"));
              const db = nid(at(prop, "relation", "database_id"));
              if (target) o.next.push({ k: "dataSource", id: target });
              else if (db) o.next.push({ k: "database", id: db });
            }
          }
          break;
        }
        case "rows": {
          const since = this.options.editedSince;
          const pages = await c.queryRows(job.id, since === undefined ? undefined : { timestamp: "last_edited_time", last_edited_time: { on_or_after: since } });
          o.rows.push([job.id, pages.flatMap((p) => { const id = nid(at(p, "id")); return id ? [id] : []; })]);
          for (const p of pages) {
            o.pages.push(p);
            this.filesOfPage(p, o);
            const pid = nid(at(p, "id"));
            if (!pid) continue;
            if (this.options.rowContent && this.content) o.next.push({ k: "children", id: pid });
            this.cutValues(p, o);
          }
          break;
        }
        case "templates": {
          const found = (await c.templates(job.id)).flatMap((t): NotionTemplate[] => {
            const id = nid(at(t, "id"));
            return id ? [{ id, name: jstr(at(t, "name")) ?? "", isDefault: at(t, "is_default") === true }] : [];
          });
          o.templates.push([job.id, found]);
          for (const t of found) o.next.push({ k: "template", ...t, source: job.id });
          break;
        }
        case "template": {
          const p = await object(c, `pages/${job.id}`);
          o.pages.push(p);
          this.filesOfPage(p, o);
          this.cutValues(p, o);
          if (this.content) o.next.push({ k: "children", id: job.id });
          break;
        }
        case "views": await this.views(job.id, o); break;
        case "propertyItem": {
          // Property-IDs kommen URL-kodiert („%3AeAg“); alles andere, was nicht pfadsicher ist, kodieren.
          const enc = [...job.prop].map((ch) => (/[A-Za-z0-9%\-._~]/.test(ch) ? ch : encodeURIComponent(ch))).join("");
          const items = await c.paginateGet(`pages/${job.page}/properties/${enc}`);
          o.propertyItems.push([job.page, job.prop, items]);
          break;
        }
        case "download": {
          const f = await c.download(job.url, job.name).catch(async (e: unknown) => {
            if (e instanceof NotionAPIError || !(await this.online())) throw e;
            return c.download(job.url, job.name).catch((again: unknown) => { if (again instanceof NotionAPIError) throw again; return undefined; });
          });
          if (!f) {
            const text = `${describeJob(job)}: Its server couldn't be reached.`;
            o.warnings.push(text);
            this.snap.places.set(text, this.placesOf(job));
            break;
          }
          o.files.push([notionFileKey(job.url), this.options.spill ? { name: f.name, lazy: this.options.spill(f.data) } : f]);
          break;
        }
      }
    } catch (e) {
      if (this.fatal(e, job)) throw e;
      const sourceName = (id: string) => notionTitle(this.snap.dataSources.get(id) ?? null) || id;
      if (job.k === "templates") { o.warnings.push(`Templates of “${sourceName(job.id)}” couldn't be read. Templates already in Based stay as they are.`); return o; }
      if (job.k === "template") {
        o.warnings.push(`Template “${job.name || "Untitled"}” of “${sourceName(job.source)}” couldn't be read and was left out.${job.isDefault ? " It is the default template in Notion." : ""}`);
        return o;
      }
      const text = `${describeJob(job)}: ${e instanceof Error ? e.message : String(e)}`;
      o.warnings.push(text);
      this.snap.places.set(text, this.placesOf(job));
    }
    return o;
  }

  private placesOf(job: Job): ImportPlace[] {
    switch (job.k) {
      case "download": return (this.fileUsers.get(notionFileKey(job.url)) ?? []).map((id) => ({ kind: "block", id, title: "" }));
      case "page": case "children": return [{ kind: "block", id: job.id, title: notionTitle(this.snap.pages.get(job.id) ?? null) }];
      case "propertyItem": return [{ kind: "block", id: job.page, title: notionTitle(this.snap.pages.get(job.page) ?? null) }];
      case "database": case "dataSource": case "rows": case "views": case "templates":
        return [{ kind: "database", id: job.id, title: notionTitle(this.snap.databases.get(job.id) ?? this.snap.dataSources.get(job.id) ?? null) || "Database" }];
      default: return [];
    }
  }

  /** Ein Link kann auf eine Seite, eine Datenbank oder eine Datenquelle zeigen. */
  private async resolve(id: string, o: Outcome): Promise<void> {
    let last: unknown;
    const rethrow = (e: unknown) => { if (this.fatal(e, { k: "resolve", id })) throw e; last = e; };
    try {
      const p = await object(this.client, `pages/${id}`);
      o.pages.push(p); this.filesOfPage(p, o); this.cutValues(p, o);
      o.roots.push({ page: id }); if (this.content) o.next.push({ k: "children", id });
      return;
    } catch (e) { rethrow(e); }
    try {
      const d = await object(this.client, `databases/${id}`);
      o.databases.push(d); this.filesOfPage(d, o);
      o.roots.push({ database: id });
      for (const ds of jarr(at(d, "data_sources"))) { const x = nid(at(ds, "id")); if (x) o.next.push({ k: "dataSource", id: x }); }
      o.next.push({ k: "views", id });
      return;
    } catch (e) { rethrow(e); }
    try {
      const ds = await object(this.client, `data_sources/${id}`);
      o.dataSources.push(ds);
      const db = nid(at(ds, "parent", "database_id"));
      if (db) { o.roots.push({ database: db }); o.next.push({ k: "database", id: db }); }
      o.next.push({ k: "rows", id });
      if (this.options.templates !== false) o.next.push({ k: "templates", id });
      return;
    } catch (e) { rethrow(e); }
    const linked = await this.linkedContainer(id);
    if (linked !== undefined) {
      o.databases.push(linked);
      o.roots.push({ database: id });
      for (const ds of jarr(at(linked, "data_sources"))) { const x = nid(at(ds, "id")); if (x) o.next.push({ k: "dataSource", id: x }); }
      o.next.push({ k: "views", id });
      return;
    }
    o.warnings.push(`Couldn't open ${id} — is it shared with the integration (••• → Connections)? ${last instanceof Error ? last.message : ""}`);
  }

  /** Ersatz-Objekt für eine verknüpfte Datenbank: Inline-Container mit den Quellen, die seine Ansichten zeigen. */
  private async linkedContainer(id: string): Promise<JSONValue | undefined> {
    const views = await readContainerViews(this.client, id, (e) => { if (this.fatal(e, { k: "views", id })) throw e; }).catch((e: unknown) => { if (!isMissing(e)) throw e; return [] as JSONValue[]; });
    const sources = tabSources(views);
    if (sources.length === 0) return undefined;
    return { object: "database", id, is_inline: true, title: [], data_sources: sources.map((x) => ({ id: x })) };
  }

  private async views(dbID: string, o: Outcome): Promise<void> {
    let refs: JSONValue[];
    try { refs = await this.client.paginateGet("views", { database_id: dbID }); }
    catch (e) {
      if (this.fatal(e, { k: "views", id: dbID })) throw e;
      o.warnings.push(`Views of database ${dbID} unavailable (${e instanceof Error ? e.message : String(e)}); a default table view is used.`);
      return;
    }
    const full = await readViews(this.client, refs, (e, what) => {
      if (this.fatal(e, { k: "views", id: dbID })) throw e;
      o.warnings.push(`${what} of database ${dbID} couldn't be read (${e instanceof Error ? e.message : String(e)}).`);
    });
    // Datenbanken mitnehmen, die Widgets zeigen.
    for (const v of full) {
      if (nid(at(v, "dashboard_view_id")) === undefined) continue;
      const other = nid(at(v, "parent", "database_id"));
      if (other && other !== nid(dbID)) o.next.push({ k: "database", id: other });
    }
    o.views.push([dbID, full]);
    // Reiter und Widgets können Quellen zeigen, die der Container nicht als seine nennt.
    for (const v of full) { const ds = nid(at(v, "data_source_id")); if (ds) o.next.push({ k: "dataSource", id: ds }); }
    // Handsortierte Reihenfolge aus einer ungefilterten, unsortierten Ansicht (am liebsten einer Tabelle).
    const bySource = new Map<string, JSONValue[]>();
    const widgets = widgetIDs(full);
    const quick = (v: JSONValue) => Object.values(jobj(at(v, "quick_filters")) ?? {}).some((x) => Object.keys(jobj(x) ?? {}).length > 0);
    for (const v of full) { const ds = nid(at(v, "data_source_id")); if (ds && !widgets.has(nid(at(v, "id")) ?? "") && !quick(v)) bySource.set(ds, [...(bySource.get(ds) ?? []), v]); }
    const plainView = (v: JSONValue) => {
      const f = at(v, "filter");
      const s = jarr(at(v, "sorts"));
      return (f === undefined || f === null || (jobj(f) !== undefined && Object.keys(jobj(f)!).length === 0)) && s.length === 0;
    };
    for (const [ds, vs] of bySource) {
      const pick = vs.find((v) => plainView(v) && at(v, "type") === "table") ?? vs.find(plainView) ?? vs.find((v) => at(v, "filter") === undefined || at(v, "filter") === null);
      const vid = jstr(at(pick, "id"));
      if (!vid) continue;
      try {
        const order = await this.client.viewOrder(vid);
        o.viewOrders.push([ds, order.map((x) => notionUUID(x) ?? x)]);
      } catch (e) {
        // Es fehlt nur die Reihenfolge, keine Zeile: melden, nicht anhalten.
        if (e instanceof NotionAPIError && e.status === 200) o.warnings.push(`The manual row order of database ${dbID} couldn't be read (${e.message}).`);
        else if (this.fatal(e, { k: "views", id: dbID })) throw e;
      }
    }
  }

  private follow(b: JSONValue, o: Outcome) {
    const id = nid(at(b, "id")), type = jstr(at(b, "type"));
    if (!id || !type) return;
    if (type === "child_page") { if (this.options.subpages) o.next.push({ k: "page", id }); }
    else if (type === "child_database") { if (this.options.followDatabases !== false) o.next.push({ k: "database", id }); }
    else if (at(b, "has_children") === true) o.next.push({ k: "children", id });
    const body = at(b, type);
    const url = jstr(at(body, "file", "url"));
    if (["image", "video", "audio", "file", "pdf"].includes(type) && at(body, "type") === "file" && url) this.download(url, jstr(at(body, "name")), o, id);
    if (type === "callout") { const icon = at(body, "icon"); if (icon !== undefined) this.fileOfIcon(icon, o, id); }
  }

  private filesOfPage(p: JSONValue, o: Outcome) {
    const icon = at(p, "icon"), id = nid(at(p, "id"));
    if (icon !== undefined) this.fileOfIcon(icon, o, id);
    const cover = at(p, "cover");
    const cu = jstr(at(cover, "file", "url"));
    if (at(cover, "type") === "file" && cu) this.download(cu, undefined, o, id);
    for (const v of Object.values(jobj(at(p, "properties")) ?? {})) {
      if (at(v, "type") !== "files") continue;
      for (const f of jarr(at(v, "files"))) {
        const u = jstr(at(f, "file", "url"));
        if (at(f, "type") === "file" && u) this.download(u, jstr(at(f, "name")), o, id);
      }
    }
  }

  /** Werte nachlesen, die das Seitenobjekt gekürzt nennt. */
  private cutValues(p: JSONValue, o: Outcome) {
    const page = nid(at(p, "id"));
    if (!page) return;
    for (const v of Object.values(jobj(at(p, "properties")) ?? {})) {
      const prop = jstr(at(v, "id"));
      if (prop && mayBeCut(v)) o.next.push({ k: "propertyItem", page, prop });
    }
  }

  private fileOfIcon(icon: JSONValue, o: Outcome, user: string | undefined) {
    const fu = jstr(at(icon, "file", "url"));
    if (at(icon, "type") === "file" && fu) this.download(fu, undefined, o, user);
    const cu = jstr(at(icon, "custom_emoji", "url"));
    if (at(icon, "type") === "custom_emoji" && cu) this.download(cu, undefined, o, user);
  }

  private download(url: string, name: string | undefined, o: Outcome, user: string | undefined) {
    if (!this.options.downloadFiles) return;
    const key = notionFileKey(url);
    if (user !== undefined) this.fileUsers.set(key, [...(this.fileUsers.get(key) ?? []), user]);
    o.next.push({ k: "download", url, name });
  }

  /** Suche: Wurzeln sind Objekte, deren Elternteil nicht zum geteilten Bestand gehört. */
  private planSearch(results: JSONValue[]) {
    const ids = new Set<string>();
    for (const r of results) { const id = nid(at(r, "id")); if (id) ids.add(id); }
    const dbOfSource = new Map<string, string>();
    for (const r of results) {
      if (at(r, "object") !== "data_source") continue;
      const id = nid(at(r, "id")), db = nid(at(r, "parent", "database_id"));
      if (id && db) { dbOfSource.set(id, db); ids.add(db); }
    }
    for (const r of results) {
      const id = nid(at(r, "id"));
      if (!id) continue;
      const kind = jstr(at(r, "object"));
      if (kind === "page") {
        this.snap.pages.set(id, r);
        this.seen.add(jobKey({ k: "page", id }));
        const ptype = jstr(at(r, "parent", "type")) ?? "workspace";
        const pid = nid(at(r, "parent", ptype));
        if ((ptype === "database_id" || ptype === "data_source_id") && pid && (ids.has(pid) || dbOfSource.has(pid))) continue;
        if (ptype === "workspace" || pid === undefined || !ids.has(pid)) {
          if (!this.snap.roots.some((x) => "page" in x && x.page === id)) this.snap.roots.push({ page: id });
        }
        if (this.content) this.enqueue({ k: "children", id });
        // Delta: die Zeile braucht das Schema ihrer Datenquelle (und deren geänderte Geschwister).
        if (this.options.editedSince !== undefined && (ptype === "data_source_id" || ptype === "database_id") && pid) this.enqueue(ptype === "data_source_id" ? { k: "dataSource", id: pid } : { k: "database", id: pid });
        const o = outcome();
        this.filesOfPage(r, o);
        this.cutValues(r, o);
        for (const j of o.next) this.enqueue(j);
      } else if (kind === "data_source" || kind === "database") {
        const db = dbOfSource.get(id) ?? id;
        const parent = at(r, "database_parent") ?? at(r, "parent");
        const ptype = jstr(at(parent, "type")) ?? "workspace";
        const pid = nid(at(parent, ptype));
        if (ptype === "workspace" || pid === undefined || !ids.has(pid)) {
          if (!this.snap.roots.some((x) => "database" in x && x.database === db)) this.snap.roots.push({ database: db });
        }
        this.enqueue({ k: "database", id: db });
      }
    }
  }
}

/** „Gibt es nicht / nicht geteilt / keine echte Datenbank“ – im Gegensatz zu Netz- und Serverfehlern. */
export const isMissing = (e: unknown): boolean =>
  e instanceof NotionAPIError && (e.kind === "notFound" || e.kind === "restricted" || (e.kind === "http" && e.status === 400));

/** Volle Ansichten zu einer Liste von Verweisen, bei Dashboards samt ihren Widget-Ansichten. */
async function readViews(client: NotionClient, refs: readonly JSONValue[], onError: (e: unknown, what: string) => void): Promise<JSONValue[]> {
  const full: JSONValue[] = [];
  for (const r of refs) {
    const vid = jstr(at(r, "id"));
    if (!vid) continue;
    try { full.push(await object(client, `views/${vid}`)); } catch (e) { onError(e, `View ${jstr(at(r, "name")) ?? vid}`); }
  }
  const have = new Set(full.flatMap((v) => { const id = nid(at(v, "id")); return id ? [id] : []; }));
  for (const v of [...full]) {
    if (at(v, "type") !== "dashboard") continue;
    for (const row of jarr(at(v, "configuration", "rows"))) {
      for (const w of jarr(at(row, "widgets"))) {
        const wid = nid(at(w, "view_id"));
        if (!wid || have.has(wid)) continue;
        have.add(wid);
        try { full.push(await object(client, `views/${wid}`)); } catch (e) { onError(e, `Dashboard widget ${wid}`); }
      }
    }
  }
  return full;
}

/** Ansichten eines Containers – auch einer verknüpften Datenbank, die `databases/{id}` nicht herausgibt. */
export async function readContainerViews(client: NotionClient, container: string, onError: (e: unknown, what: string) => void): Promise<JSONValue[]> {
  return readViews(client, await client.paginateGet("views", { database_id: container }), onError);
}

/** Alle Ansichten einer Datenquelle, auch die auf anderen Seiten; der Container steht in `parent.database_id`. */
export async function readSourceViews(client: NotionClient, dataSource: string, onError: (e: unknown, what: string) => void): Promise<JSONValue[]> {
  return readViews(client, await client.paginateGet("views", { data_source_id: dataSource }), onError);
}

function describeJob(j: Job): string {
  switch (j.k) {
    case "page": return `Page ${j.id}`;
    case "children": return `Content of ${j.id}`;
    case "database": return `Database ${j.id}`;
    case "dataSource": return `Data source ${j.id}`;
    case "rows": return `Rows of ${j.id}`;
    case "views": return `Views of ${j.id}`;
    case "templates": return `Templates of ${j.id}`;
    case "template": return `Template ${j.id}`;
    case "propertyItem": return `Property ${j.prop} of ${j.page}`;
    case "download": return `File ${(j.url.split(/[?#]/)[0] ?? "").split("/").pop() ?? j.url}`;
    case "resolve": return `Link ${j.id}`;
    case "search": return "Search";
    case "users": return "Users";
  }
}

/** Reiner Titel einer Seite oder Datenbank. */
export function notionTitle(page: JSONValue): string {
  for (const v of Object.values(jobj(at(page, "properties")) ?? {})) {
    // Bei einer Datenquelle steht hier das Schema (`title: {}`), ihr Name folgt unten.
    if (at(v, "type") === "title" && Array.isArray(at(v, "title"))) return jarr(at(v, "title")).map((x) => jstr(at(x, "plain_text")) ?? "").join("");
  }
  const t = at(page, "title");
  if (Array.isArray(t)) return t.map((x) => jstr(at(x, "plain_text")) ?? "").join("");
  return jstr(at(page, "child_page", "title")) ?? "";
}
