// BSD-317: die Store-Seite des Hybrid-Imports. Alles hier ist synchron, idempotent und läuft dort, wo der Store lebt
// (in der App: im Store-Worker). Drei Schritte:
//   1. `commitHybridStructure` – Baum, Datenbanken, Ansichten, Zeilenwerte. Jede Seite merkt sich, woher ihr Inhalt
//      kommt (`importPending`: "zip" | "api"), Notions Bearbeitungszeit und Notions Elternteil.
//   2. `hybridPending` – was noch Inhalt braucht, zuletzt bearbeitete Seiten zuerst. Die Markierung steht an den
//      Seiten selbst: nach einem Neustart ist die Warteschlange einfach wieder da, ohne zweites Buch.
//   3. `commitHybridContent` – Inhalt einer Seite einsetzen und die Markierung löschen. Zweimal dasselbe schreiben
//      ändert nichts (gleiche IDs); eine Seite ohne Markierung wird übersprungen.
// Regeln (Entscheidungen BSD-317): was in Based geändert wurde, gewinnt; nichts wird gelöscht, weil es in Notion fehlt.
import { ZERO_STAMP } from "../../hlc.js";
import { dateToSwift } from "../../json.js";
import type { Block, Database, DatabaseView, RichText } from "../../model/records.js";
import { FIRST_KEY, keyBetween } from "../../sortkeys.js";
import { keyOf, type Tx, type WorkspaceStore } from "../../store/store.js";
import { cleanBlock, commitImport, emptyReport, ImportBuilder, type ImportBuilderWire, type ImportReport } from "../builder.js";
import { changedSinceImport, contentFingerprint, derivedID, IMPORT_FINGERPRINT_KEY, importFingerprint } from "../importids.js";
import { rewriteView } from "../reimport-merge.js";
import { notionAnchor, notionPageLink } from "../notion-api/client.js";
import { notionPageURL, stampPropertyID } from "../notion-api/mapper.js";
import { SHALLOW_HREF_KEY, SHALLOW_SOURCE_KEY, SHALLOW_TITLE_KEY } from "../notion-html.js";
import { uniquePropertyName } from "../../store/database-ops.js";
import { normalize, runsOf, toRichText } from "../runs.js";
import type { HybridPageContent } from "./content.js";
import { HYBRID_EDITED_KEY, HYBRID_PAGE_KEY, HYBRID_PARENT_KEY, HYBRID_PENDING_KEY, type HybridDeviation, type HybridPageMeta, type HybridSource, type HybridStructure, type HybridStructureStats } from "./structure.js";

type Extra = Record<string, unknown>;
const extra = (b: Block, key: string): unknown => (b as Extra)[key];
const plain = (t: Block["text"]): string => (typeof t === "string" ? t : (t ?? []).map((r) => r.t ?? "").join(""));
const live = (b: Block | undefined): b is Block => b !== undefined && b.trashedAt === undefined;
const isDBBlock = (b: Block) => b.type === "databasePage" || b.type === "databaseInline";

/** Wartet diese Seite noch auf ihren Inhalt? (Die Oberfläche sperrt sie so lange.) */
export function importPendingSource(b: Block | undefined): HybridSource | undefined {
  const v = b === undefined ? undefined : extra(b, HYBRID_PENDING_KEY);
  return v === "zip" || v === "api" ? v : undefined;
}

// MARK: Struktur

export interface HybridStructureWire {
  builder: ImportBuilderWire;
  zipOnly: ImportBuilderWire | undefined;
  metas: HybridPageMeta[];
  full: boolean;
  deviations: HybridDeviation[];
  stats: HybridStructureStats;
}

export const hybridStructureToWire = (s: HybridStructure): HybridStructureWire =>
  ({ builder: s.builder.toWire(), zipOnly: s.zipOnly?.toWire(), metas: s.metas, full: s.full, deviations: s.deviations, stats: s.stats });

export interface HybridStructureResult {
  report: ImportReport;
  /** Seiten, die jetzt auf Inhalt warten. */
  pending: number;
  deviations: HybridDeviation[];
}

/** Schreibt die Struktur. Vorhandenes bleibt an seinem Platz, außer Notion hat es verschoben. */
export function commitHybridStructure(store: WorkspaceStore, wire: HybridStructureWire, parent = "w"): HybridStructureResult {
  const deviations = [...wire.deviations];
  keepContainers(store, wire);
  const metas = new Map(wire.metas.map((m) => [m.id, m]));

  // In Based gelöschte Seiten bleiben gelöscht (mit allem darunter).
  const containerOf = new Map(wire.builder.databases.map((d) => ["d:" + d.id, d.blockID]));
  const dropped = new Set<string>();
  const blocks = wire.builder.blocks.filter((b) => {
    const up = b.parent.startsWith("b:") ? b.parent.slice(2) : containerOf.get(b.parent);
    const existing = store.blocks.get(b.id);
    if ((existing !== undefined && existing.trashedAt !== undefined) || (up !== undefined && dropped.has(up))) { dropped.add(b.id); return false; }
    return true;
  });
  const builder = ImportBuilder.fromWire({
    ...wire.builder, blocks, roots: wire.builder.roots.filter((r) => !dropped.has(r)),
    databases: wire.builder.databases.filter((d) => !dropped.has(d.blockID)), views: wire.builder.views.filter((v) => !dropped.has(v.blockID)),
  }, { now: () => store.now() });

  const ends = new Map<string, string | undefined>();
  const end = (p: string): string => {
    let k = ends.has(p) ? ends.get(p) : (() => { const kids = store.children(p); return kids.length ? store.blocks.get(kids[kids.length - 1]!)?.sk : undefined; })();
    k = keyBetween(k, undefined);
    ends.set(p, k);
    return k;
  };
  const inStore = (p: string) => p === "w" || (p.startsWith("b:") ? live(store.blocks.get(p.slice(2))) : store.databases.has(p.slice(2)));
  const known = (p: string) => inStore(p) || (p.startsWith("b:") ? builder.contains(p.slice(2)) : builder.database(p.slice(2)) !== undefined);
  const unroot = (id: string) => { const i = builder.roots.indexOf(id); if (i >= 0) builder.roots.splice(i, 1); };
  /** Dieselbe Datenbank, die der ZIP-Import unter eigener Kennung angelegt hat: `commitImport` zieht sie auf Notions Kennung um, die Zeile geht mit. */
  const renumbered = (from: string, to: string) => {
    if (from === to || !from.startsWith("d:") || !to.startsWith("d:")) return false;
    const old = store.databases.get(from.slice(2)), next = builder.database(to.slice(2));
    return old !== undefined && next !== undefined && old.blockID === next.blockID && builder.database(old.id) === undefined;
  };
  const roots = new Set(builder.roots);
  const localOnly: string[] = [];

  for (const b of builder.blocks) {
    const m = metas.get(b.id);
    if (m === undefined) continue;
    const existing = store.blocks.get(b.id);
    if (live(existing)) {
      const before = extra(existing, HYBRID_PARENT_KEY);
      if (typeof before === "string" && before !== m.parent && known(m.parent)) {
        // In Notion verschoben.
        unroot(b.id);
        b.parent = m.parent;
        b.sk = end(m.parent);
      } else {
        unroot(b.id);
        b.parent = renumbered(existing.parent, m.parent) ? m.parent : existing.parent;
        b.sk = existing.sk;
      }
      // Format kennt nur der Export (Schrift, volle Breite …) – die API-Fassung darf es nicht löschen.
      const fmt = existing.props?.format;
      if (fmt !== undefined) b.props = { ...(b.props ?? {}), format: { ...fmt, ...(b.props?.format ?? {}) } };
      // Die Datenbank dieser Zeile war diesmal nicht lesbar: ihre Werte kennt der Lauf nicht, also bleiben sie.
      if (b.parent.startsWith("d:") && b.values === undefined && existing.values !== undefined && builder.database(b.parent.slice(2)) === undefined) b.values = structuredClone(existing.values);
      if (changedSinceImport(existing)) {
        localOnly.push(b.id);
        const previous = extra(existing, HYBRID_EDITED_KEY);
        if (m.kind === "page" && typeof previous === "string" && previous !== m.edited && m.edited !== undefined) {
          deviations.push({ kind: "conflict", id: b.id, title: plain(existing.text) || "Untitled" });
          // commitImport protects the edited row itself. Do not replace its body in the following phase.
          (b as Extra)[HYBRID_EDITED_KEY] = m.edited;
          (b as Extra)[HYBRID_PARENT_KEY] = m.parent;
          continue;
        }
      }
    } else if (roots.has(b.id)) {
      if (m.parent !== "w" && inStore(m.parent)) {
        unroot(b.id);
        b.parent = m.parent;
        b.sk = end(m.parent);
      }
    } else if (inStore(b.parent) && store.children(b.parent).length > 0) {
      b.sk = end(b.parent);
    }
    const x = b as Extra;
    x[HYBRID_PARENT_KEY] = m.parent;
    if (m.edited !== undefined) x[HYBRID_EDITED_KEY] = m.edited;
    if (m.kind === "page" && m.source !== undefined) {
      const loaded = live(existing) && importPendingSource(existing) === undefined && extra(existing, HYBRID_EDITED_KEY) !== undefined;
      const unchanged = loaded && extra(existing!, HYBRID_EDITED_KEY) === m.edited;
      if (!unchanged) x[HYBRID_PENDING_KEY] = m.source;
    }
  }

  keepStampProperties(store, builder);
  const report = builder.isEmpty ? emptyReport() : commitImport(store, builder, parent, "Import from Notion");
  if (builder.isEmpty) report.warnings.push(...builder.report().warnings);

  // Seiten, deren Titel/Eigenschaften in Based geändert wurden, lässt `commitImport` unangetastet (BSD-32). Die
  // Markierungen brauchen sie trotzdem, sonst würde ihr Inhalt nie nachgeladen.
  if (localOnly.length > 0) {
    store.transact("Import from Notion", (tx) => {
      tx.preserveTimestamps = true;
      for (const id of localOnly) {
        const src = builder.block(id) as Extra | undefined;
        if (!src) continue;
        tx.update(id, (b) => {
          const x = b as Extra;
          for (const k of [HYBRID_PARENT_KEY, HYBRID_EDITED_KEY, HYBRID_PENDING_KEY]) if (src[k] !== undefined) x[k] = src[k];
        });
      }
    }, { undoable: false });
  }

  // Nur im ZIP: wie ein gewöhnlicher ZIP-Import, an die Elternseite gehängt.
  if (wire.zipOnly) {
    const z = ImportBuilder.fromWire(wire.zipOnly, { now: () => store.now() });
    for (const b of z.blocks) {
      const m = metas.get(b.id);
      const existing = store.blocks.get(b.id);
      if (live(existing)) { b.parent = existing.parent; b.sk = existing.sk; }
      else if (m?.kind === "zipOnly" && inStore(b.parent)) b.sk = end(b.parent);
    }
    const r = commitImport(store, z, parent, "Import from Notion");
    report.pages += r.pages; report.databases += r.databases; report.rows += r.rows;
    report.keptLocalChanges += r.keptLocalChanges; report.keptLocalAdditions += r.keptLocalAdditions;
    report.warnings.push(...r.warnings.filter((w) => !report.warnings.includes(w)));
    if (r.places) report.places = { ...report.places, ...r.places };
    report.rootIDs.push(...r.rootIDs);
  }

  // Voller Lauf: was Based aus Notion kennt, Notion aber nicht mehr zeigt. Bleibt – nur gemeldet.
  if (wire.full) {
    for (const b of store.blocks.values()) {
      if (!live(b) || metas.has(b.id) || extra(b, HYBRID_PARENT_KEY) === undefined) continue;
      if (b.type !== "page" && !isDBBlock(b)) continue;
      // Notion nennt nur Vorlagen, die die Verbindung lesen darf: eine fehlende muss nicht gelöscht sein.
      if (b.props?.isTemplate === true) continue;
      deviations.push({ kind: "deletedInNotion", id: b.id, title: plain(b.text) || "Untitled" });
    }
  }
  let pending = 0;
  for (const b of store.blocks.values()) if (live(b) && importPendingSource(b) !== undefined) pending += 1;
  return { report, pending, deviations };
}

/**
 * Zeigt ein Container mehrere Quellen, trägt die erste seine ID und jede weitere eine abgeleitete. Nennt Notion sie später
 * in anderer Reihenfolge oder gibt nicht mehr alle her, bleibt jede Quelle trotzdem in ihrem Block: sonst stünde sie samt
 * ihren Ansichten im Block einer anderen, und deren Zeilen wären nirgends zu sehen.
 */
function keepContainers(store: WorkspaceStore, wire: HybridStructureWire) {
  const { blocks, databases, views, roots } = wire.builder;
  const renamed = new Map<string, string>();
  for (const d of databases) {
    const was = store.databases.get(d.id)?.blockID;
    if (was === undefined || was === d.blockID || store.blocks.get(was)?.props?.databaseID !== d.id) continue;
    if (was === derivedID(d.blockID, "source", d.id) || d.blockID === derivedID(was, "source", d.id)) renamed.set(d.blockID, was);
  }
  if (renamed.size === 0) return;
  // Steht dort jetzt eine Quelle, die es in Based noch nicht gab, wird sie eine der weiteren.
  const taken = new Set(renamed.values());
  for (const b of blocks) {
    if (taken.has(b.id) && !renamed.has(b.id) && b.props?.databaseID !== undefined) renamed.set(b.id, derivedID(b.id, "source", b.props.databaseID));
  }
  const standIns = new Map([...renamed].map(([from, to]) => [derivedID(from, "view"), derivedID(to, "view")]));
  for (const b of blocks) {
    if (!renamed.has(b.id)) continue;
    b.id = renamed.get(b.id)!;
    if (b.props?.viewIDs) b.props.viewIDs = b.props.viewIDs.map((v) => standIns.get(v) ?? v);
  }
  for (const d of databases) d.blockID = renamed.get(d.blockID) ?? d.blockID;
  for (const v of views) { v.id = standIns.get(v.id) ?? v.id; v.blockID = renamed.get(v.blockID) ?? v.blockID; }
  for (const m of wire.metas) m.id = renamed.get(m.id) ?? m.id;
  roots.forEach((r, i) => { roots[i] = renamed.get(r) ?? r; });
}

// MARK: Zeitspalten für verknüpfte Ansichten

const stampIDs = (databaseID: string) => [stampPropertyID(databaseID, "created_time"), stampPropertyID(databaseID, "last_edited_time")];

/** Ergänzte Zeitspalten bleiben in Tabellen verborgen; ohne Eintrag erschienen sie dort von selbst. */
function hideStampProperties(v: DatabaseView, db: Database | undefined) {
  if (db === undefined || v.type !== "table") return;
  for (const id of stampIDs(db.id)) {
    if (db.properties.some((p) => p.id === id) && !v.properties?.some((p) => p.id === id)) v.properties = [...(v.properties ?? []), { id, visible: false }];
  }
}

/** Die Struktur aus Notion kennt die ergänzten Zeitspalten nicht: beim erneuten Einlesen nicht wieder entfernen. */
function keepStampProperties(store: WorkspaceStore, builder: ImportBuilder) {
  for (const d of builder.databases) {
    const ids = stampIDs(d.id);
    const kept = (store.databases.get(d.id)?.properties ?? []).filter((p) => ids.includes(p.id) && !d.properties.some((x) => x.id === p.id));
    if (kept.length === 0) continue;
    d.properties.push(...structuredClone(kept));
    for (const v of builder.views) if (v.databaseID === d.id) hideStampProperties(v, d);
  }
}

/** Fehlende Zeitspalten anlegen. Vorhandene Spalten bleiben, wie sie sind. */
function addStampProperties(store: WorkspaceStore, tx: Tx, wanted: NonNullable<HybridPageContent["linkedProperties"]>) {
  for (const { databaseID, property } of wanted) {
    const db = store.databases.get(databaseID);
    if (db === undefined || db.properties.some((p) => p.id === property.id)) continue;
    const next = structuredClone(db);
    next.properties.push({ ...property, name: uniquePropertyName(property.name, db) });
    tx.put({ kind: "database", data: next });
    for (const v of [...store.views.values()]) {
      if (v.databaseID !== databaseID) continue;
      const copy = structuredClone(v);
      hideStampProperties(copy, next);
      if (copy.properties?.length !== v.properties?.length) tx.put({ kind: "view", data: rewriteView(v, copy) });
    }
  }
}

// MARK: Warteschlange

export interface HybridPendingPage { id: string; source: HybridSource; updatedAt: number; title: string }

/** Seiten ohne Inhalt, zuletzt bearbeitete zuerst. */
export function hybridPending(store: WorkspaceStore): HybridPendingPage[] {
  const out: HybridPendingPage[] = [];
  // Nur Seiten tragen die Markierung: das Gerüst reicht (ADR 0017 Stufe B, lädt nichts nach).
  for (const b of store.skeletonBlocks()) {
    const source = importPendingSource(b);
    if (source === undefined || !live(b)) continue;
    out.push({ id: b.id, source, updatedAt: b.updatedAt, title: plain(b.text) });
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? -1 : 1));
}

// MARK: Inhalt

export interface HybridContentResult {
  /** Seiten, deren Inhalt geschrieben wurde. */
  pages: number;
  blocks: number;
  /** Seiten, die übersprungen wurden (schon geladen, gelöscht). */
  skipped: number;
  /** Aus dem ZIP nicht lesbar – jetzt für die API vorgemerkt. */
  retryViaApi: string[];
  deviations: HybridDeviation[];
  warnings: string[];
}

const PAGE_LINK = "based://page/";

/** Links auf Notion-Seiten führen zur Seite in Based, wenn es sie gibt. Sonst bleibt die Adresse, wie sie in Notion steht. */
function keepLinksAlive(store: WorkspaceStore, b: Block, own: ReadonlySet<string>) {
  const missing = (id: string) => !own.has(id) && !store.blocks.has(id);
  const fix = (t: RichText): RichText => {
    if (typeof t === "string") return t;
    let changed = false;
    const runs = runsOf(t).map((r) => {
      const { link, ...marks } = r.m;
      const page = (r.mention as { page?: { _0?: string } } | undefined)?.page?._0;
      if (page !== undefined) {
        if (missing(page)) { changed = true; return { t: r.t, m: { ...marks, link: link ?? notionPageURL(page) } }; }
        // Eine Erwähnung kennt keinen Block: springt der Link zu einem, bleibt er ein Link.
        const anchor = link === undefined ? "" : notionAnchor(link);
        if (anchor !== "") { changed = true; return { t: r.t, m: { ...marks, link: PAGE_LINK + page + anchor } }; }
        if (link !== undefined) { changed = true; return { ...r, m: marks }; }
        return r;
      }
      if (link === undefined) return r;
      const inBased = link.startsWith(PAGE_LINK) ? link.slice(PAGE_LINK.length).replace(/#.*$/, "") : undefined;
      const target = inBased ?? notionPageLink(link);
      if (target === undefined || missing(target) === (inBased === undefined)) return r;
      changed = true;
      return { ...r, m: { ...marks, link: inBased === undefined ? PAGE_LINK + target + notionAnchor(link) : notionPageURL(target) + notionAnchor(link).replaceAll("-", "") } };
    });
    return changed ? toRichText(normalize(runs)) : t;
  };
  if (b.text !== undefined) b.text = fix(b.text);
  if (b.props?.caption !== undefined) b.props.caption = fix(b.props.caption);
  if (b.props?.cells !== undefined) b.props.cells = b.props.cells.map(fix);
  const x = b as Extra, target = b.props?.linkTarget;
  if (b.type === "linkToPage" && target !== undefined && missing(target)) {
    const title = x[SHALLOW_TITLE_KEY], href = x[SHALLOW_HREF_KEY];
    b.type = "text";
    b.text = [{ t: typeof title === "string" ? title : "Notion page", m: { link: typeof href === "string" ? href : notionPageURL(target) } }];
    delete b.props!.linkTarget;
  }
  delete x[SHALLOW_TITLE_KEY];
  delete x[SHALLOW_HREF_KEY];
}

/** Die Tabelle, die wir setzen, wenn Notion keine Ansichten nennt – unverändert. Verborgene Zeitspalten zählen nicht. */
const isStandIn = (o: DatabaseView) => o.id === derivedID(o.blockID, "view") && o.name === "Table" && o.type === "table"
  && o.filter === undefined && o.sorts === undefined && o.groupBy === undefined
  && (o.properties ?? []).every((p) => !p.visible && stampIDs(o.databaseID).includes(p.id));

/** Dieselben Ansichten mit eigenen IDs für einen anderen Block; Widgets und Dashboards zeigen weiter aufeinander. */
function ownViews(blockID: string, views: readonly DatabaseView[]): DatabaseView[] {
  const id = (v: string) => derivedID(blockID, "view", v);
  return views.map((v) => {
    const o: DatabaseView = { ...structuredClone(v), id: id(v.id), blockID };
    if (o.widgetOf !== undefined) o.widgetOf = id(o.widgetOf);
    for (const r of o.dashboard?.rows ?? []) for (const w of r.widgets) w.viewID = id(w.viewID);
    return o;
  });
}

/** Die Seite, in der ein Block steht (`undefined`: in keiner, etwa weil ihr Block fehlt). */
function pageOf(store: WorkspaceStore, b: Block): Block | undefined {
  let cur: Block | undefined = b;
  for (let n = 0; cur !== undefined && n < 1000; n++) {
    cur = cur.parent.startsWith("b:") ? store.blocks.get(cur.parent.slice(2)) : undefined;
    if (cur !== undefined && (cur.type === "page" || isDBBlock(cur))) return cur;
  }
  return undefined;
}

/**
 * Ein Block aus Notion steht in Based außerhalb der Seite, die ihn jetzt nennt. Bleibt er dort? Ja, wenn er in Based
 * geändert oder verschoben wurde; nein, wenn Notion ihn verschoben hat (dann steht er noch, wo der Import ihn einsetzte).
 * Ohne Herkunft (frühere Importe) bleibt er – außer seine Seite wird gleich neu gelesen, die ihn dann entfernt.
 */
function staysElsewhere(store: WorkspaceStore, id: string): boolean {
  const there = store.blocks.get(id);
  if (!live(there)) return false;
  if (importFingerprint(there) === undefined || changedSinceImport(there)) return true;
  const home = pageOf(store, there), from = extra(there, HYBRID_PAGE_KEY);
  if (home === undefined) return false;
  return from !== undefined ? from !== home.id : importPendingSource(home) === undefined;
}

const isStubType = (b: Block) => b.type === "page" || isDBBlock(b);

/** Setzt den Inhalt mehrerer Seiten in einem Schritt ein (nicht im Rückgängig-Verlauf: es läuft im Hintergrund). */
export function commitHybridContent(store: WorkspaceStore, batch: readonly HybridPageContent[]): HybridContentResult {
  const res: HybridContentResult = { pages: 0, blocks: 0, skipped: 0, retryViaApi: [], deviations: [], warnings: [] };
  if (batch.length === 0) return res;
  store.transact("Import from Notion", (tx) => {
    tx.preserveTimestamps = true;
    for (const c of batch) writeContent(store, tx, c, res);
  }, { undoable: false });
  return res;
}

function writeContent(store: WorkspaceStore, tx: Tx, c: HybridPageContent, res: HybridContentResult) {
  const P = c.pageID;
  const page = store.blocks.get(P);
  if (!live(page) || importPendingSource(page) === undefined) { res.skipped += 1; return; }
  const title = plain(page.text) || "Untitled";
  if (c.failed !== undefined) {
    res.deviations.push({ kind: "unreadable", id: P, title, detail: c.failed });
    if (c.source === "zip") {
      tx.update(P, (b) => { (b as Extra)[HYBRID_PENDING_KEY] = "api"; });
      res.retryViaApi.push(P);
    } else if (c.gone) {
      tx.update(P, (b) => { delete (b as Extra)[HYBRID_PENDING_KEY]; });
    }
    return;
  }

  // Bestand unter der Seite: Inhalt (wird ersetzt) und Struktur (Unterseiten, Datenbanken – bleiben, werden platziert).
  const region: string[] = [];
  const structural = new Set<string>();
  let conflict = false;
  const stack = [...store.children("b:" + P)];
  while (stack.length) {
    const id = stack.pop()!;
    const b = store.blocks.get(id);
    if (!b) continue;
    if (b.type === "page" || b.type === "databasePage" || (b.type === "databaseInline" && extra(b, HYBRID_PARENT_KEY) !== undefined)) { structural.add(id); continue; }
    region.push(id);
    // Eine von einer anderen Seite hierher verschobene verknüpfte Datenbank ist eine Änderung an dieser Seite.
    const from = extra(b, HYBRID_PAGE_KEY);
    if (importFingerprint(b) === undefined || changedSinceImport(b) || (from !== undefined && from !== P)) conflict = true;
    stack.push(...store.children("b:" + id));
  }
  if (conflict) {
    // In Notion und in Based geändert: Based gewinnt, die Seite bleibt unangetastet.
    res.deviations.push({ kind: "conflict", id: P, title });
    tx.update(P, (b) => { delete (b as Extra)[HYBRID_PENDING_KEY]; });
    res.skipped += 1;
    return;
  }

  const incoming = c.builder.blocks.filter((b) => b.id !== P);
  const own = new Set(incoming.map((b) => b.id));
  // Ansichten verknüpfter Datenbanken auf dieser Seite, wie sie jetzt in Based stehen.
  const inRegion = new Set(region);
  const before = new Map<string, DatabaseView[]>();
  if (region.some((id) => store.blocks.get(id)?.type === "databaseInline")) {
    for (const v of store.views.values()) if (inRegion.has(v.blockID)) before.set(v.blockID, [...(before.get(v.blockID) ?? []), v]);
  }

  // Welcher Platzhalter welche Unterseite oder Datenbank dieser Seite meint. Sicheres zuerst: gleiche ID, dann der
  // Ordner der Zeilen, zuletzt der Titel. Eine verknüpfte Datenbank mit eigenen Ansichten beansprucht nie das Original.
  const target = new Map<string, string>();
  const referenced = new Set<string>();
  const claim = (src: Block, id: string) => { target.set(src.id, id); referenced.add(id); };
  const sourceOf = (b: Block) => { const s = extra(b, SHALLOW_SOURCE_KEY); return typeof s === "string" ? s : undefined; };
  const unreadable = new Set(c.linkedUnreadable ?? []);
  const isLinked = (b: Block) => c.linked?.[b.id] !== undefined || unreadable.has(b.id);
  const dbTitle = (b: Block) => plain(b.text) || plain(store.databases.get(b.props?.databaseID ?? "")?.title);
  const stubs = incoming.filter(isStubType);
  for (const b of stubs) if (structural.has(b.id)) claim(b, b.id);
  const open = stubs.filter((b) => b.type === "databaseInline" && !target.has(b.id) && !isLinked(b));
  for (const b of open) { const s = sourceOf(b); if (s !== undefined && structural.has(s) && !referenced.has(s)) claim(b, s); }
  for (const b of open) {
    const t = extra(b, SHALLOW_TITLE_KEY), s = sourceOf(b);
    // Kennt Based die Quelle der Zeilen, ist eine gleichnamige andere Datenbank nicht gemeint.
    if (target.has(b.id) || typeof t !== "string" || t === "" || (s !== undefined && store.blocks.has(s))) continue;
    for (const id of structural) {
      const x = store.blocks.get(id);
      if (x && isDBBlock(x) && !referenced.has(id) && dbTitle(x) === t) { claim(b, id); break; }
    }
  }

  // Verknüpfte Datenbanken, deren Ansichten Notion diesmal nicht (vollständig) hergibt: Block und Ansichten bleiben.
  // Ein Widget ohne sein Dashboard hat keinen Reiter, in dem es stehen könnte.
  const usable = (id: string) => {
    const known = (c.linked?.[id] ?? []).filter((v) => store.databases.has(v.databaseID)), ids = new Set(known.map((v) => v.id));
    return known.filter((v) => v.widgetOf === undefined || ids.has(v.widgetOf));
  };
  const ownLinkID = (id: string) => derivedID(P, "linked", id);
  /** Platzhalter → Block, der stehen bleibt. */
  const keptLinks = new Map<string, string>();
  for (const src of stubs) {
    const at = [ownLinkID(src.id), src.id].find((id) => inRegion.has(id));
    const old = at === undefined ? undefined : store.blocks.get(at);
    const databaseID = old?.type === "databaseInline" ? old.props?.databaseID : undefined;
    if (target.has(src.id) || databaseID === undefined || !store.databases.has(databaseID)) continue;
    if (usable(src.id).length > 0 && !unreadable.has(src.id)) continue;
    // Zeigt der Container inzwischen eine andere Quelle, gehören die alten Ansichten nicht mehr dazu.
    const s = sourceOf(src);
    const now = s === undefined ? undefined : store.blocks.get(s)?.props?.databaseID;
    if (now !== undefined && now !== databaseID) continue;
    if ((before.get(old!.id) ?? []).some((v) => !isStandIn(v))) keptLinks.set(src.id, old!.id);
  }
  const keptIDs = new Set(keptLinks.values());
  const extraSource = (b: Block) => [...keptIDs].find((id) => b.type === "databaseInline" && b.props?.databaseID !== undefined && b.id === derivedID(id, "source", b.props.databaseID));

  /** Nicht zurückholen: in Based auf eine andere Seite gezogen oder dort geändert. */
  const away = new Set(incoming.filter((b) => !isStubType(b) && !inRegion.has(b.id) && staysElsewhere(store, b.id)).map((b) => b.id));
  /** Was hier blieb, obwohl der Block darum herum in Based weggezogen ist: kommt ans Ende dieser Seite. */
  const left: string[] = [];

  const keep = new Set(incoming.filter((b) => !isStubType(b)).map((b) => b.id));
  // Kinder, die Notion diesmal nicht hergab: was hier schon steht, bleibt, samt Unterseiten an ihrem Platz.
  const unread = new Set(c.incomplete ?? []);
  for (const id of unread) {
    for (const child of inRegion.has(id) ? store.descendants(id) : []) { if (structural.has(child)) referenced.add(child); else keep.add(child); }
  }
  const keptExtras = new Map<string, string[]>();
  for (const id of region) {
    const b = store.blocks.get(id);
    if (keep.has(id) || keptIDs.has(id) || b === undefined) continue;
    const main = extraSource(b);
    if (main !== undefined) { keptExtras.set(main, [...(keptExtras.get(main) ?? []), id]); continue; }
    for (const v of before.get(id) ?? []) tx.remove(keyOf("view", v.id));
    tx.remove(keyOf("block", id));
  }
  if (c.linkedProperties) addStampProperties(store, tx, c.linkedProperties);

  const now = store.now();
  // Der Export nennt keine Zeiten je Block: es gilt die der Seite in Notion, nicht die des Imports.
  const pageEdited = Date.parse(String(extra(page, HYBRID_EDITED_KEY) ?? ""));
  const edited = Number.isFinite(pageEdited) ? dateToSwift(new Date(pageEdited)) : now;
  const times = { createdAt: Math.min(page.createdAt, edited), updatedAt: edited };
  let lastTop: string | undefined;
  let links = 0;
  const place = (b: Block) => {
    if (b.parent === "b:" + P && (lastTop === undefined || b.sk > lastTop)) lastTop = b.sk;
    if (b.createdBy === undefined && store.userID !== null) b.createdBy = store.userID;
    if (b.updatedBy === undefined && b.createdBy !== undefined) b.updatedBy = b.createdBy;
    cleanBlock(b);
    (b as Extra)[HYBRID_PAGE_KEY] = P;
    (b as Extra)[IMPORT_FINGERPRINT_KEY] = contentFingerprint(b);
    tx.put({ kind: "block", data: b });
    res.blocks += 1;
  };
  const linkedBlock = (id: string, src: Block, sk: string, databaseID: string, viewIDs: string[]) =>
    place({ id, type: "databaseInline", parent: src.parent, sk, props: { databaseID, viewIDs }, ...times });
  /**
   * Unter welcher ID eine verknüpfte Datenbank hier steht. Liegt der Block schon auf einer anderen Seite, hat ihn
   * entweder jemand dorthin verschoben (dann bleibt er dort: `undefined`), oder Notion zeigt denselben Container auf
   * zwei Seiten (dann bekommt diese Seite ihren eigenen Block).
   */
  const linkedID = (id: string): string | undefined => {
    const mine = ownLinkID(id);
    if (inRegion.has(mine)) return mine;
    for (const x of [id, mine]) {
      const there = store.blocks.get(x);
      if (there === undefined) return x;
      if (extra(there, HYBRID_PAGE_KEY) === P) return undefined;
    }
    return undefined;
  };
  const oldViews = new Map([...before.values()].flat().map((v) => [v.id, v]));
  for (const src of incoming) {
    if (away.has(src.id)) continue;
    const inAway = src.parent.startsWith("b:") && away.has(src.parent.slice(2));
    if (src.parent === "b:" + P && (lastTop === undefined || src.sk > lastTop)) lastTop = src.sk;
    if (!isStubType(src)) {
      const b = structuredClone(src);
      if (inAway && inRegion.has(b.id)) { b.parent = "b:" + P; left.push(b.id); }
      keepLinksAlive(store, b, own);
      if (c.source === "zip") Object.assign(b, times);
      place(b);
      continue;
    }
    const at = target.get(src.id);
    if (inAway && (at !== undefined || keptLinks.has(src.id) || live(store.blocks.get(src.id)))) {
      const stay = at ?? keptLinks.get(src.id);
      if (stay !== undefined) { referenced.add(stay); left.push(stay); }
      continue;
    }
    if (at !== undefined) {
      tx.update(at, (b) => { b.parent = src.parent; b.sk = src.sk; });
      continue;
    }
    const next = incoming.find((b) => b.parent === src.parent && b.sk > src.sk)?.sk;
    if (unreadable.has(src.id) || keptLinks.has(src.id) || usable(src.id).length < (c.linked?.[src.id]?.length ?? 0)) {
      const s = store.blocks.get(sourceOf(src) ?? "");
      const name = extra(src, SHALLOW_TITLE_KEY) ?? (s !== undefined ? dbTitle(s) : plain(store.databases.get(store.blocks.get(keptLinks.get(src.id) ?? "")?.props?.databaseID ?? "")?.title));
      res.deviations.push({ kind: "linkedViews", id: P, title, detail: typeof name === "string" && name !== "" ? name : "database" });
    }
    const kept = keptLinks.get(src.id);
    if (kept !== undefined) {
      let sk = src.sk;
      for (const id of [kept, ...(keptExtras.get(kept) ?? [])]) {
        if (id !== kept) sk = keyBetween(sk, next);
        const k = sk;
        tx.update(id, (b) => { b.parent = src.parent; b.sk = k; });
        if (src.parent === "b:" + P && (lastTop === undefined || k > lastTop)) lastTop = k;
      }
      continue;
    }
    // Verknüpfte Datenbank mit den Ansichten aus Notion.
    const linked = usable(src.id);
    if (linked.length > 0) {
      const base = linkedID(src.id);
      if (base === undefined) continue;
      let sk = src.sk;
      [...new Set(linked.filter((v) => v.widgetOf === undefined).map((v) => v.databaseID))].forEach((databaseID, i) => {
        // Zeigt ein Container mehrere Quellen, bekommt jede ihren Block (wie bei eigenen Datenbanken).
        const id = i === 0 ? base : derivedID(base, "source", databaseID);
        if (i > 0) {
          if (store.blocks.has(id)) return;
          sk = keyBetween(sk, next);
        }
        const mine = linked.filter((v) => v.databaseID === databaseID && v.widgetOf === undefined);
        const ids = new Set(mine.map((v) => v.id));
        let views = [...mine, ...linked.filter((v) => v.widgetOf !== undefined && ids.has(v.widgetOf))];
        // Eigener Block neben dem Original auf einer anderen Seite, oder eine Ansicht steht inzwischen an einem anderen
        // Block: dann auch eigene Ansichten.
        if (base !== src.id || views.some((v) => { const x = store.views.get(v.id); return x !== undefined && x.blockID !== id && store.blocks.has(x.blockID); })) views = ownViews(id, views);
        const tabs = new Set((before.get(id) ?? []).filter((o) => o.widgetOf === undefined && o.databaseID === databaseID).map((o) => o.id));
        const old = (before.get(id) ?? []).filter((o) => tabs.has(o.widgetOf ?? o.id));
        // Vorhandene Ansichten bleiben, wie sie sind: ob jemand sie in Based umgestellt hat, sieht man ihnen nicht an –
        // außer sie zeigen eine andere Quelle als der Container heute.
        // In Based angelegte kommen hinter die aus Notion; nur die frühere Ersatz-Tabelle fällt weg, solange sie leer ist.
        const added = old.filter((o) => !isStandIn(o) && store.databases.has(o.databaseID) && !views.some((v) => v.id === o.id));
        const final = new Set([...views, ...added].map((v) => v.id));
        for (const v of [...views, ...added]) {
          const was = oldViews.get(v.id) ?? store.views.get(v.id);
          const data = structuredClone(was !== undefined && was.databaseID === v.databaseID ? was : v);
          // Widgets, deren Datenbank es in Based nicht gibt, zeigten ins Leere.
          if (data.dashboard) data.dashboard.rows = data.dashboard.rows.map((r) => ({ ...r, widgets: r.widgets.filter((w) => final.has(w.viewID)) })).filter((r) => r.widgets.length > 0);
          data.blockID = id;
          hideStampProperties(data, store.databases.get(data.databaseID));
          tx.put({ kind: "view", data });
        }
        linkedBlock(id, src, sk, databaseID, [...views, ...added].filter((v) => v.widgetOf === undefined).map((v) => v.id));
      });
      continue;
    }
    // Kein eigenes Kind dieser Seite: ein Verweis auf etwas, das woanders liegt.
    if (extra(store.blocks.get(src.id) ?? src, HYBRID_PAGE_KEY) === P) continue; // hierher importiert und in Based verschoben
    const elsewhere = [src.id, sourceOf(src)].find((id): id is string => id !== undefined && live(store.blocks.get(id)));
    const other = elsewhere !== undefined ? store.blocks.get(elsewhere) : undefined;
    const dbID = other && isDBBlock(other) ? other.props?.databaseID : undefined;
    links += 1;
    if (src.type === "databaseInline" && other && dbID !== undefined && store.databases.has(dbID)) {
      // Verknüpfte Ansicht einer Datenbank, die woanders liegt.
      const id = linkedID(src.id);
      if (id === undefined) continue;
      const vid = derivedID(id, "view");
      const view: DatabaseView = { id: vid, databaseID: dbID, blockID: id, name: "Table", type: "table", sortKey: FIRST_KEY, createdAt: now, updatedAt: now, stamp: { ...ZERO_STAMP } };
      hideStampProperties(view, store.databases.get(dbID));
      tx.put({ kind: "view", data: view });
      linkedBlock(id, src, src.sk, dbID, [vid]);
    } else if (other) {
      const id = derivedID(P, "link", other.id, String(links));
      if (!inRegion.has(id) && staysElsewhere(store, id)) continue; // in Based auf eine andere Seite gezogen
      place({ id, type: "linkToPage", parent: src.parent, sk: src.sk, props: { linkTarget: other.id }, ...times });
    } else {
      const t = extra(src, SHALLOW_TITLE_KEY);
      res.deviations.push({ kind: "unmatchedDatabase", id: P, title, detail: typeof t === "string" ? t : src.type === "page" ? "sub-page" : "database" });
    }
  }
  // Unterseiten und Datenbanken, die der Inhalt nicht nennt: ans Ende der Seite.
  const rest = [...structural].filter((id) => !referenced.has(id)).sort((a, b) => {
    const x = store.blocks.get(a)!, y = store.blocks.get(b)!;
    return x.sk < y.sk ? -1 : x.sk > y.sk ? 1 : a < b ? -1 : 1;
  });
  for (const id of [...left, ...rest]) {
    lastTop = keyBetween(lastTop, undefined);
    const k = lastTop;
    tx.update(id, (b) => { b.parent = "b:" + P; b.sk = k; });
  }

  if (away.size > 0) res.deviations.push({ kind: "conflict", id: P, title, detail: `${away.size} block${away.size === 1 ? "" : "s"} moved to another page or edited there in Based — left there` });
  const zipTitle = c.title?.trim();
  if (c.source === "zip" && zipTitle !== undefined && zipTitle !== "" && zipTitle !== plain(page.text).trim() && !changedSinceImport(page)) {
    res.deviations.push({ kind: "titleDiffers", id: P, title, detail: zipTitle });
  }
  tx.update(P, (b) => {
    const x = b as Extra;
    delete x[HYBRID_PENDING_KEY];
    // Ohne Zeitmarke gilt die Seite nicht als geladen: der nächste volle Lauf holt das Fehlende nach.
    if (unread.size > 0) delete x[HYBRID_EDITED_KEY];
    const local = importFingerprint(b) !== undefined && changedSinceImport(b);
    if (c.format !== undefined && !local) {
      b.props = { ...(b.props ?? {}), format: { ...c.format, ...(b.props?.format ?? {}) } };
      if (importFingerprint(b) !== undefined) x[IMPORT_FINGERPRINT_KEY] = contentFingerprint(b);
    }
  });
  if (unread.size > 0) res.deviations.push({ kind: "unreadable", id: P, title, detail: `${unread.size} nested block${unread.size === 1 ? "" : "s"} couldn't be read` });
  res.warnings.push(...c.warnings);
  res.pages += 1;
}
