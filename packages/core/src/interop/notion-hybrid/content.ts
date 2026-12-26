// BSD-317: Inhalt EINER Seite – aus dem ZIP-Export (schnell, ohne Ratenlimit) oder, wo das ZIP nichts Aktuelles hat,
// gezielt über die API. Beide Wege liefern dieselbe Form: die Blöcke unter der Seite, mit Platzhaltern (`page`,
// `databaseInline`) an den Stellen, an denen Unterseiten und Datenbanken stehen. `commitHybridContent` setzt sie ein.
import type { BlockProps, DatabaseView, PropertySchema } from "../../model/records.js";
import { ImportBuilder, type AssetSink, type ImportBuilderWire } from "../builder.js";
import { NotionHTMLImporter, SHALLOW_SOURCE_KEY } from "../notion-html.js";
import type { NotionClient } from "../notion-api/client.js";
import { at, jstr, nid, NotionCrawler, type NotionSnapshot } from "../notion-api/crawler.js";
import { mapNotionSnapshot } from "../notion-api/mapper.js";
import type { NotionExportIndex } from "./export-index.js";
import type { LinkedDatabases } from "./linked.js";
import type { HybridSource } from "./structure.js";

export interface HybridPageContent {
  pageID: string;
  source: HybridSource;
  /** Die Seite selbst (nur als Träger von Titel/Format aus dem ZIP) und ihre Blöcke in Dokumentreihenfolge. */
  builder: ImportBuilderWire;
  /** Titel laut ZIP (zum Abgleich mit der API). */
  title?: string;
  /** Seitenformat, das nur der Export kennt (Schrift, volle Breite, kleine Schrift, Cover-Position). */
  format?: BlockProps["format"];
  /** Die Datei war nicht lesbar: die Seite bleibt offen und wird über die API geholt. */
  failed?: string;
  /** Die Seite gibt es in Notion nicht mehr (oder sie ist nicht mehr geteilt): nicht noch einmal versuchen. */
  gone?: boolean;
  /** Verknüpfte Datenbanken auf der Seite: Platzhalter-ID → Ansichten, wie sie in Notion eingestellt sind. */
  linked?: Record<string, DatabaseView[]>;
  /** Zeitspalten, auf die sich diese Ansichten beziehen; fehlen sie der Quelle in Based, kommen sie verborgen dazu. */
  linkedProperties?: { databaseID: string; property: PropertySchema }[];
  /** Platzhalter-IDs, deren Ansichten Notion (ganz oder teilweise) mit Serverfehlern verweigert hat. */
  linkedUnreadable?: string[];
  /** Blöcke, deren Kinder Notion nicht hergab: was Based darunter schon hat, bleibt stehen. */
  incomplete?: string[];
  warnings: string[];
}

const plain = (t: unknown): string => (typeof t === "string" ? t : Array.isArray(t) ? t.map((r: { t?: string }) => r.t ?? "").join("") : "");

/** Liest den Inhalt einer Seite aus dem Export. `undefined`, wenn das ZIP die Seite nicht hat. */
export function readZipPageContent(index: NotionExportIndex, pageID: string, opts: { assets?: AssetSink | undefined; now?: (() => number) | undefined } = {}): HybridPageContent | undefined {
  const file = index.pageFile(pageID);
  if (file === undefined) return undefined;
  const builder = new ImportBuilder({ createdBy: null, now: opts.now });
  const out: HybridPageContent = { pageID, source: "zip", builder: builder.toWire(), warnings: [] };
  try {
    const imp = new NotionHTMLImporter(builder, index.files, { shallow: true, wholeWorkspace: true });
    const got = imp.importPageShallow(file);
    if (got === undefined) {
      // Unlesbar, oder die Datei sieht nach ganzseitiger Datenbank aus, obwohl die API hier eine Seite kennt. Nie als
      // „leere Seite“ einsetzen (das räumte vorhandenen Inhalt weg): die API holt sie.
      out.failed = builder.warnings.length > 0 ? builder.warnings.join("; ") : "the export shows it as a database";
      return out;
    }
    const page = builder.block(pageID);
    if (page) {
      const t = plain(page.text);
      if (t !== "") out.title = t;
      if (page.props?.format) out.format = page.props.format;
    }
    if (opts.assets) builder.resolveAssets(opts.assets);
    out.warnings = [...builder.warnings];
    out.builder = builder.toWire();
  } catch (e) {
    out.failed = e instanceof Error ? e.message : String(e);
  } finally {
    index.release();
  }
  return out;
}

/** Holt die Ansichten der verknüpften Datenbanken, die der Inhalt aus dem Export nennt. */
export function addLinkedViews(content: HybridPageContent, linked: LinkedDatabases): Promise<HybridPageContent> {
  return withLinked(content, linked, content.builder.blocks.flatMap((b) => {
    if (b.type !== "databaseInline") return [];
    const source = (b as Record<string, unknown>)[SHALLOW_SOURCE_KEY];
    // Zeilen aus dem eigenen Ordner: die Datenbank selbst, keine Verknüpfung.
    return source === b.id ? [] : [{ id: b.id, source: typeof source === "string" ? source : undefined }];
  }));
}

async function withLinked(content: HybridPageContent, linked: LinkedDatabases, containers: readonly { id: string; source?: string | undefined }[]): Promise<HybridPageContent> {
  const views: Record<string, DatabaseView[]> = {};
  const properties: NonNullable<HybridPageContent["linkedProperties"]> = [];
  const unreadable: string[] = [];
  for (const { id, source } of containers) {
    const got = await linked.container(id, source);
    if (got === undefined) continue;
    if (got.views.length > 0) views[id] = got.views;
    properties.push(...got.properties);
    if (got.unreadable) unreadable.push(id);
  }
  const out = { ...content };
  if (Object.keys(views).length > 0) out.linked = views;
  if (properties.length > 0) out.linkedProperties = properties;
  if (unreadable.length > 0) out.linkedUnreadable = unreadable;
  return out;
}

/** Blöcke, die laut Notion Kinder haben, deren Kinder aber nicht lesbar waren (nicht geteilt, abgelehnt). */
function unreadChildren(snap: NotionSnapshot): string[] {
  return [...snap.children.values()].flat().flatMap((k) => {
    const id = nid(at(k, "id")), type = jstr(at(k, "type"));
    if (id === undefined || at(k, "has_children") !== true || snap.children.has(id) || type === "child_page" || type === "child_database") return [];
    return at(k, "in_trash") === true || at(k, "archived") === true ? [] : [id];
  });
}

/** Holt den Inhalt einer Seite über die API (`blocks/{id}/children`, mit verschachtelten Blöcken; ohne Unterseiten). */
export async function fetchApiPageContent(client: NotionClient, pageID: string, opts: { assets?: AssetSink | undefined; downloadFiles?: boolean | undefined; now?: (() => number) | undefined; linked?: LinkedDatabases | undefined } = {}): Promise<HybridPageContent> {
  const crawler = new NotionCrawler(client, { rowContent: false, followRelations: false, downloadFiles: opts.downloadFiles ?? true, subpages: false, maxConcurrent: 3, followDatabases: false, strict: true });
  const snap = await crawler.crawlContent([pageID]);
  const failed = snap.warnings.find((w) => w.startsWith(`Content of ${pageID}`));
  // Der Mapper braucht die Seite als Träger; ihre Eigenschaften hat die Struktur schon geschrieben.
  snap.pages.set(pageID, { object: "page", id: pageID, properties: {} });
  snap.roots = [{ page: pageID }];
  const builder = new ImportBuilder({ createdBy: null, now: opts.now });
  mapNotionSnapshot(snap, builder, { assumeImported: true });
  if (opts.assets) builder.resolveAssets(opts.assets);
  // Datenbanken im Inhalt sind hier nur Platzhalter; dass sie „nicht gelesen“ wurden, ist kein Befund.
  const warnings = builder.warnings.filter((w) => !w.startsWith("Database “") && w !== failed);
  const out: HybridPageContent = { pageID, source: "api", builder: builder.toWire(), warnings };
  const incomplete = unreadChildren(snap);
  if (incomplete.length > 0) out.incomplete = incomplete;
  if (failed !== undefined || !snap.children.has(pageID)) {
    // Mit `strict` bleibt hier nur „nicht gefunden / nicht mehr geteilt“ – erneutes Holen hilft nicht.
    out.failed = failed ?? `Content of ${pageID} couldn't be read`;
    out.gone = true;
  }
  if (!opts.linked) return out;
  return withLinked(out, opts.linked, [...snap.children.values()].flat().flatMap((k) => {
    const id = nid(at(k, "id"));
    return id === undefined || jstr(at(k, "type")) !== "child_database" ? [] : [{ id }];
  }));
}
