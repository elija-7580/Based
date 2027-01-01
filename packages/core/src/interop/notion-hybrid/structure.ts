// BSD-317: Struktur eines Workspaces aus der Notion-API, ohne Seiteninhalt (`blocks/{id}/children` wird hier nie
// gerufen): Hierarchie, Notion-IDs, Datenbank-Schemas mit Eigenschaftstypen, Relationen, Ansichten, Zeilenwerte,
// Nutzer. Der Inhalt jeder Seite kommt danach aus dem ZIP-Export (`content.ts`). Diese Datei rechnet nur – geschrieben
// wird in `commit.ts`, im Store.
//
// Die Hierarchie ergibt sich aus dem `parent` jedes API-Objekts. Der bestehende Mapper platziert Unterseiten über
// `child_page`-Blöcke im Inhalt; die bauen wir hier aus den Eltern-Verweisen nach, statt den Inhalt zu holen.
import type { JSONValue } from "../../json.js";
import { ImportBuilder, type AssetSink, type LazyAsset } from "../builder.js";
import { derivedID } from "../importids.js";
import { NotionHTMLImporter } from "../notion-html.js";
import { NotionAPIError, type NotionClient } from "../notion-api/client.js";
import { at, jarr, jobj, jstr, nid, NotionCrawler, notionTitle, templateIDs, type NotionRoot, type NotionSnapshot } from "../notion-api/crawler.js";
import { mapNotionSnapshot, notionPropertyID } from "../notion-api/mapper.js";
import type { NotionExportIndex } from "./export-index.js";

export { HYBRID_EDITED_KEY, HYBRID_PAGE_KEY, HYBRID_PARENT_KEY, HYBRID_PENDING_KEY } from "../import-origin.js";

export type HybridSource = "zip" | "api";

export type HybridDeviationKind =
  | "missingInZip" | "editedAfterExport" | "onlyInZip" | "titleDiffers" | "conflict" | "unmatchedDatabase" | "danglingRelation"
  | "deletedInNotion" | "unreadable" | "linkedViews";

/** Eine Abweichung zwischen ZIP, API und Based – steht immer im Bericht, nie still verworfen. */
export interface HybridDeviation { kind: HybridDeviationKind; id: string; title: string; detail?: string }

export interface HybridPageMeta {
  id: string;
  kind: "page" | "database" | "zipOnly";
  /** `last_edited_time` aus der API (ISO). */
  edited?: string;
  /** Elternteil, wie Notion ihn kennt (`w`, `b:<id>`, `d:<id>`). */
  parent: string;
  /** Woher der Inhalt kommt (nur Seiten). */
  source?: HybridSource;
}

export interface HybridStructureStats {
  pages: number; rows: number; databases: number;
  fromZip: number; missingInZip: number; editedAfterExport: number; onlyInZip: number;
}

export interface HybridStructure {
  builder: ImportBuilder;
  /** Seiten, die nur im ZIP stehen (voll gelesen, wie der gewöhnliche ZIP-Import). */
  zipOnly: ImportBuilder | undefined;
  metas: HybridPageMeta[];
  /** Voller Lauf (alle geteilten Seiten gesehen) – nur dann lässt sich in Notion Gelöschtes erkennen. */
  full: boolean;
  deviations: HybridDeviation[];
  stats: HybridStructureStats;
}

export interface HybridStructureOptions {
  downloadFiles?: boolean | undefined;
  /** Delta: nur Änderungen seit diesem Zeitpunkt (ISO). */
  editedSince?: string | undefined;
  /** Exportzeitpunkt (ms seit 1970), falls bekannt; sonst die jüngste Datei im ZIP. */
  exportedAt?: number | undefined;
  /**
   * Sicherheitsabstand vor dem Exportzeitpunkt. ZIP-Zeiten tragen keine Zeitzone; mit 14 h Abstand gilt eine Seite in
   * jeder Zeitzone eher als „nach dem Export geändert“ (dann kommt sie über die API) als fälschlich als aktuell.
   */
  exportSkewHours?: number | undefined;
  /** `false`: Seiten, die nur im Export stehen, nicht dazuholen – die Quelle hat den Export schon ganz gelesen. */
  exportOnly?: boolean | undefined;
  /** `false`: nicht nach Datenbankvorlagen fragen (`NotionImportOptions.templates`). */
  templates?: boolean | undefined;
  assets?: AssetSink | undefined;
  /** Heruntergeladene Dateien auslagern, statt sie bis zum Schreiben im Speicher zu halten (`NotionImportOptions.spill`). */
  spill?: ((data: Uint8Array) => LazyAsset) | undefined;
  onProgress?: ((done: number, total: number, message: string) => void) | undefined;
  now?: (() => number) | undefined;
}

const ZIP_ONLY_ROOT = derivedID("notion-hybrid", "zip-only");
const isRowParent = (t: string | undefined) => t === "data_source_id" || t === "database_id";
/** Was in Notion danach bearbeitet wurde, ist im Export vielleicht schon überholt (ms seit 1970). */
function exportCutoff(index: NotionExportIndex | undefined, opts: HybridStructureOptions): number | undefined {
  const at0 = opts.exportedAt ?? index?.exportedAt;
  return at0 === undefined ? undefined : at0 - (opts.exportSkewHours ?? 14) * 3_600_000;
}
const abortLike = (e: unknown) => !(e instanceof NotionAPIError && (e.kind === "notFound" || e.kind === "restricted"));

/** Holt die Struktur und rechnet sie in Records um. Kein Seiteninhalt, kein Schreiben. */
export async function crawlHybridStructure(client: NotionClient, index: NotionExportIndex | undefined, opts: HybridStructureOptions = {}): Promise<HybridStructure> {
  const crawler = new NotionCrawler(client, {
    rowContent: false, followRelations: true, downloadFiles: opts.downloadFiles ?? true, subpages: true, maxConcurrent: 3,
    blockContent: false, strict: true, spill: opts.spill, templates: opts.templates, ...(opts.editedSince !== undefined ? { editedSince: opts.editedSince } : {}),
  });
  crawler.onProgress = opts.onProgress;
  const snap = await crawler.crawl([]);
  const blockParents = await resolveBlockParents(client, snap, index, exportCutoff(index, opts));
  return planHybridStructure(snap, index, blockParents, opts);
}

/**
 * Seiten und Datenbanken, die in einem Block liegen (Toggle, Spalte …): die API nennt als Elternteil nur den Block.
 * Die Seite dazu steht im Ordner des Exports; fehlt sie dort, wird der Block über `blocks/{id}` (nicht `children`)
 * hochverfolgt. Der Ordner zählt nur, solange weder das Objekt noch die Seite dort seit dem Export bearbeitet wurde.
 */
async function resolveBlockParents(client: NotionClient, snap: NotionSnapshot, index: NotionExportIndex | undefined, cutoff: number | undefined): Promise<Map<string, string>> {
  const fresh = (o: JSONValue | undefined) => cutoff !== undefined && Date.parse(jstr(at(o, "last_edited_time")) ?? "") > cutoff;
  const out = new Map<string, string>();
  const cache = new Map<string, string | null>();
  const walk = async (start: string): Promise<string | null> => {
    const path: string[] = [];
    let cur: string | undefined = start;
    let found: string | null = null;
    for (let hop = 0; hop < 12 && cur !== undefined; hop++) {
      const known = cache.get(cur);
      if (known !== undefined) { found = known; break; }
      path.push(cur);
      let b: JSONValue;
      try { b = await client.get(`blocks/${cur}`); } catch (e) { if (abortLike(e)) throw e; break; }
      const t = jstr(at(b, "parent", "type"));
      if (t === "page_id") { found = nid(at(b, "parent", "page_id")) ?? null; break; }
      cur = t === "block_id" ? nid(at(b, "parent", "block_id")) : undefined;
    }
    for (const p of path) cache.set(p, found);
    return found;
  };
  const objects: [string, JSONValue][] = [...snap.pages, ...snap.databases];
  for (const [id, o] of objects) {
    if (jstr(at(o, "parent", "type")) !== "block_id") continue;
    const owner = index?.ownerOf(id);
    const inFolder = owner !== undefined && snap.pages.has(owner) ? owner : undefined;
    if (inFolder !== undefined && !fresh(o) && !fresh(snap.pages.get(inFolder))) { out.set(id, inFolder); continue; }
    const block = nid(at(o, "parent", "block_id"));
    const page = (block !== undefined ? await walk(block) : null) ?? inFolder;
    if (page) out.set(id, page);
    else snap.warnings.push(`Couldn't find the page that contains “${notionTitle(o) || id}”; it was placed at the top level.`);
  }
  return out;
}

/**
 * Zeilen, die nur die Suche nennt. Kennt der Lauf ihre Datenquelle, gehören sie dorthin. Sonst (Datenbank nicht geteilt)
 * übernimmt sie der Export samt Datenbank, wenn er sie hat; was danach übrig ist, wird eine gewöhnliche Seite.
 */
function placeRows(snap: NotionSnapshot, index: NotionExportIndex | undefined, delta: boolean) {
  const placed = new Set([...[...snap.rows.values()].flat(), ...templateIDs(snap)]);
  for (const [id, p] of [...snap.pages]) {
    const type = jstr(at(p, "parent", "type"));
    if (!isRowParent(type) || placed.has(id)) continue;
    if (at(p, "in_trash") === true || at(p, "archived") === true) { snap.pages.delete(id); continue; }
    const parent = nid(at(p, "parent", type!)) ?? "";
    const sources = type === "data_source_id" ? [parent] : jarr(at(snap.databases.get(parent), "data_sources")).flatMap((x) => { const s = nid(at(x, "id")); return s ? [s] : []; });
    if (sources.length === 1 && snap.dataSources.has(sources[0]!)) { snap.rows.set(sources[0]!, [...(snap.rows.get(sources[0]!) ?? []), id]); continue; }
    if (delta) snap.warnings.push(`“${notionTitle(p) || "Untitled"}” changed in Notion, but its database isn't shared with the integration. It wasn't updated.`);
    else if (index?.has(id)) snap.pages.delete(id);
  }
}

/** Reine Rechnung: Snapshot (ohne Inhalt) + Export-Verzeichnis → Records, Herkunft je Seite, Abweichungen. */
export function planHybridStructure(snap: NotionSnapshot, index: NotionExportIndex | undefined, blockParents: ReadonlyMap<string, string>, opts: HybridStructureOptions = {}): HybridStructure {
  const delta = opts.editedSince !== undefined;
  const deviations: HybridDeviation[] = [];
  const parentPage = (id: string, o: JSONValue): string | undefined => {
    const t = jstr(at(o, "parent", "type"));
    if (t === "page_id") return nid(at(o, "parent", "page_id"));
    if (t === "block_id") return blockParents.get(id);
    return undefined;
  };
  const created = (o: JSONValue) => jstr(at(o, "created_time")) ?? "";

  placeRows(snap, index, delta);

  // Unterseiten und Datenbanken als `child_page`/`child_database` unter ihre Elternseite hängen.
  const kids = new Map<string, { id: string; created: string; block: JSONValue }[]>();
  const roots: NotionRoot[] = [];
  const rows = new Set([...snap.rows.values()].flat());
  const templates = templateIDs(snap);
  const desired = new Map<string, string>();
  for (const [id, p] of snap.pages) {
    if (templates.has(id)) continue;
    const pt = jstr(at(p, "parent", "type"));
    if (isRowParent(pt)) {
      if (!delta && !rows.has(id)) {
        roots.push({ page: id });
        const ds = nid(at(p, "parent", "data_source_id"));
        if (ds !== undefined) desired.set(id, "d:" + ds);
      }
      continue;
    }
    const x = parentPage(id, p);
    if (x !== undefined) desired.set(id, "b:" + x);
    if (x !== undefined && snap.pages.has(x)) {
      const list = kids.get(x) ?? [];
      list.push({ id, created: created(p), block: { object: "block", id, type: "child_page", child_page: { title: notionTitle(p) } } });
      kids.set(x, list);
    } else roots.push({ page: id });
  }
  for (const [id, d] of snap.databases) {
    const x = parentPage(id, d);
    if (x !== undefined) desired.set(id, "b:" + x);
    if (x !== undefined && snap.pages.has(x)) {
      const list = kids.get(x) ?? [];
      list.push({ id, created: created(d), block: { object: "block", id, type: "child_database", child_database: { title: notionTitle(d) } } });
      kids.set(x, list);
    } else roots.push({ database: id });
  }
  snap.children.clear();
  for (const [x, list] of kids) {
    list.sort((a, b) => (a.created < b.created ? -1 : a.created > b.created ? 1 : a.id < b.id ? -1 : 1));
    snap.children.set(x, list.map((k) => k.block));
  }
  snap.roots = roots;

  const builder = new ImportBuilder({ createdBy: null, now: opts.now });
  mapNotionSnapshot(snap, builder);
  // Delta queries still restrict rows to the watermark. Related schemas must be present even
  // when no row on the other side changed, or relations silently become text columns.
  if (snap.pages.size || snap.databases.size) {
    builder.notes.unshift(
      "Comments are not imported unless “Open comments” is on. Resolved discussions stay in Notion. Repeating templates don't repeat in Based.",
      "Synced blocks may become links or static content, tabs become toggles. Check linked views, filters, embeds, columns and page order.",
      "People are names. Permissions and edit history are not copied. Date ranges retain instants, not named time zones.",
      "External URLs and expired links may stop working. Check files, icons and covers. Formatting and number formats may differ.",
    );
  }
  const conversions = new Map<string, Set<string>>();
  const note = (reason: string, name: string) => {
    const names = conversions.get(reason) ?? new Set<string>();
    names.add(name); conversions.set(reason, names);
  };
  for (const [ds, source] of snap.dataSources) {
    const db = builder.database(ds);
    if (!db) continue;
    const types = new Map(db.properties.map(p => [p.id, p.type]));
    for (const [name, raw] of Object.entries(jobj(at(source, "properties")) ?? {})) {
      const kind = jstr(at(raw, "type"));
      const type = types.get(notionPropertyID(ds, jstr(at(raw, "id")) ?? name));
      const label = (notionTitle(source) || "Database") + " (" + ds + ") / " + name;
      if (kind === "button") note("Button actions ignored", label);
      if (kind === "formula" && type !== "formula") note("Formula imported as values only", label);
      if (kind === "rollup" && type !== "rollup") note("Rollup imported as values only", label);
      if (kind === "rollup" && type === "rollup" && at(raw, "rollup", "function") === "show_unique") note("Rollup of unique values repeats them in Based", label);
      if (kind === "relation" && type !== "relation") note("Relation imported as text", label);
    }
  }
  for (const [reason, names] of conversions) builder.notes.push(reason + ": " + [...names].join(", "));
  // Die Struktur kennt den Inhalt nicht: nichts gilt als „vollständig“, also räumt `commitImport` nichts weg.
  builder.complete.clear();

  const cutoff = exportCutoff(index, opts);
  const rootSet = new Set(builder.roots);
  const metas: HybridPageMeta[] = [];
  const stats: HybridStructureStats = { pages: 0, rows: 0, databases: 0, fromZip: 0, missingInZip: 0, editedAfterExport: 0, onlyInZip: 0 };
  for (const b of builder.blocks) {
    if (b.type === "databasePage" || b.type === "databaseInline") {
      const d = snap.databases.get(b.id);
      const meta: HybridPageMeta = { id: b.id, kind: "database", parent: rootSet.has(b.id) ? desired.get(b.id) ?? "w" : b.parent };
      const e = jstr(at(d, "last_edited_time")); if (e !== undefined) meta.edited = e;
      metas.push(meta);
      stats.databases += 1;
      continue;
    }
    if (b.type !== "page") continue;
    const p = snap.pages.get(b.id);
    if (p === undefined) continue;
    if (templates.has(b.id)) {
      // Vorlagen stehen nicht im Export: ihr Inhalt kommt immer über die API, ohne als Abweichung zu gelten.
      const edited = jstr(at(p, "last_edited_time"));
      metas.push({ id: b.id, kind: "page", parent: b.parent, source: "api", ...(edited !== undefined ? { edited } : {}) });
      continue;
    }
    if (b.parent.startsWith("d:")) {
      stats.rows += 1;
      // Keep Notion's original result even for a live formula. Do not shadow Based's own computed cell.
      const original: Record<string, JSONValue> = {};
      for (const [name, raw] of Object.entries(jobj(at(p, "properties")) ?? {})) {
        if (at(raw, "type") !== "formula") continue;
        const result = at(raw, "formula");
        if (result !== undefined) original[notionPropertyID(b.parent.slice(2), jstr(at(raw, "id")) ?? name)] = result;
      }
      if (Object.keys(original).length) Object.assign(b, { notionFormulaValues: original });
    } else stats.pages += 1;
    const edited = jstr(at(p, "last_edited_time"));
    const meta: HybridPageMeta = { id: b.id, kind: "page", parent: rootSet.has(b.id) ? desired.get(b.id) ?? "w" : b.parent };
    if (edited !== undefined) meta.edited = edited;
    const title = notionTitle(p) || "Untitled";
    if (delta || index === undefined) meta.source = "api";
    else if (!index.has(b.id)) {
      meta.source = "api";
      stats.missingInZip += 1;
      deviations.push({ kind: "missingInZip", id: b.id, title });
    } else if (cutoff !== undefined && edited !== undefined && Date.parse(edited) > cutoff) {
      meta.source = "api";
      stats.editedAfterExport += 1;
      deviations.push({ kind: "editedAfterExport", id: b.id, title });
    } else {
      meta.source = "zip";
      stats.fromZip += 1;
    }
    metas.push(meta);
  }

  // Relationen, die auf Seiten außerhalb des Imports zeigen (nicht mit der Integration geteilt).
  if (!delta) {
    const dangling = new Map<string, number>();
    for (const b of builder.blocks) {
      for (const v of Object.values(b.values ?? {})) {
        const rel = (v as { relation?: { _0?: string[] } }).relation?._0;
        if (!rel) continue;
        const n = rel.filter((id) => !snap.pages.has(id)).length;
        if (n > 0) dangling.set(b.id, (dangling.get(b.id) ?? 0) + n);
      }
    }
    for (const [id, n] of dangling) deviations.push({ kind: "danglingRelation", id, title: notionTitle(snap.pages.get(id) ?? null) || "Untitled", detail: String(n) });
  }

  let zipOnly: ImportBuilder | undefined;
  if (!delta && index !== undefined && opts.exportOnly !== false) {
    zipOnly = planZipOnly(snap, index, metas, deviations, opts);
    stats.onlyInZip = deviations.filter((d) => d.kind === "onlyInZip").length;
  }
  if (opts.assets) {
    builder.resolveAssets(opts.assets);
    zipOnly?.resolveAssets(opts.assets);
  }
  return { builder, zipOnly, metas, full: !delta, deviations, stats };
}

/**
 * Seiten, die im ZIP stehen, aber nicht über die API kamen (nicht mit der Integration geteilt, oder seit dem Export
 * gelöscht). Sie gehen nicht verloren: der oberste solche Knoten wird mit allem darunter wie beim gewöhnlichen
 * ZIP-Import gelesen – unter seiner Elternseite, wenn die API die kennt, sonst unter einer Sammelseite.
 */
function planZipOnly(snap: NotionSnapshot, index: NotionExportIndex, metas: HybridPageMeta[], deviations: HybridDeviation[], opts: HybridStructureOptions): ImportBuilder | undefined {
  const known = new Set<string>([...snap.pages.keys(), ...snap.databases.keys(), ...snap.dataSources.keys()]);
  // Zusätzliche Datenquellen einer Datenbank tragen im Export die ID ihres Containers.
  for (const d of snap.databases.values()) for (const s of jarr(at(d, "data_sources"))) { const id = nid(at(s, "id")); if (id) known.add(id); }
  const candidates = new Set<string>();
  for (const id of index.ids) if (!known.has(id)) candidates.add(id);
  if (candidates.size === 0) return undefined;
  const tops = [...candidates].filter((id) => { const o = index.ownerOf(id); return o === undefined || !candidates.has(o); });
  const out = new ImportBuilder({ createdBy: null, now: opts.now });
  const imp = new NotionHTMLImporter(out, index.files, { wholeWorkspace: true });
  let collector = false;
  for (const id of tops) {
    const file = index.pageFile(id)!;
    const owner = index.ownerOf(id);
    const underPage = owner !== undefined && snap.pages.has(owner);
    if (!underPage && !collector) {
      collector = true;
      const now = out.now();
      out.add({ id: ZIP_ONLY_ROOT, type: "page", parent: "w", sk: "", text: "Only in the Notion export", props: { icon: "🗂️" }, createdAt: now, updatedAt: now }, true);
    }
    const parent = underPage ? "b:" + owner : "b:" + ZIP_ONLY_ROOT;
    try {
      const got = imp.importSubtree(file, parent);
      if (got !== undefined) metas.push({ id: got, kind: "zipOnly", parent });
    } catch (e) {
      deviations.push({ kind: "unreadable", id, title: file.split("/").pop() ?? id, detail: e instanceof Error ? e.message : String(e) });
    }
    index.release();
  }
  // Was die API doch kennt (geteilte Seite unter einer ungeteilten), gehört der Struktur – hier wieder heraus.
  const dropped = new Set<string>();
  const kept = new ImportBuilder({ createdBy: null, now: opts.now });
  const topSet = new Set(metas.filter((m) => m.kind === "zipOnly").map((m) => m.id));
  for (const b of out.blocks) {
    const parentID = b.parent.startsWith("b:") ? b.parent.slice(2) : undefined;
    const dbOwner = b.parent.startsWith("d:") ? out.database(b.parent.slice(2))?.blockID : undefined;
    if (known.has(b.id) || (parentID !== undefined && dropped.has(parentID)) || (dbOwner !== undefined && dropped.has(dbOwner))) { dropped.add(b.id); continue; }
    kept.add(b, out.roots.includes(b.id));
    if (b.type === "page" && b.id !== ZIP_ONLY_ROOT) {
      const title = typeof b.text === "string" ? b.text : (b.text ?? []).map((r) => r.t ?? "").join("");
      if (candidates.has(b.id) || topSet.has(b.id)) deviations.push({ kind: "onlyInZip", id: b.id, title: title || "Untitled" });
    }
  }
  for (const d of out.databases) if (!dropped.has(d.blockID)) kept.addDatabase(d);
  for (const v of out.views) if (!dropped.has(v.blockID)) kept.addView(v);
  for (const [id, f] of out.pendingAssets) kept.pendingAssets.set(id, f);
  kept.warnings.push(...out.warnings);
  kept.notes.push(...out.notes);
  return kept.isEmpty ? undefined : kept;
}

export { ZIP_ONLY_ROOT };
