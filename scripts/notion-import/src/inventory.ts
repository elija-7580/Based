// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bestand des Test-Workspaces als Zahlen, zum Abgleich mit Notion: was angekommen ist und was nicht auflösbar ist.
// Reine Zählung über den Store; geändert wird nichts.
import { archiveAssetRefs, runsOf, type Block, type RichText, type WorkspaceStore } from "@based/core";

type Counts = Record<string, number>;
const bump = (c: Counts, k: string, n = 1) => { c[k] = (c[k] ?? 0) + n; };
const sorted = (c: Counts): Counts => Object.fromEntries(Object.entries(c).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)));
const plain = (t: RichText | undefined): string => (typeof t === "string" ? t : (t ?? []).map((r) => r.t ?? "").join(""));
const PAGE_LINK = "based://page/";
const NOTION_HOST = /(^|\.)notion\.(so|site|com)$/;
/** Dateien, die Notion hostet: ohne lokale Kopie ist der Link nach einer Stunde tot. */
const notionFile = (url: string) => /[?&]X-Amz-|secure\.notion-static\.com|prod-files-secure|file\.notion\.so/i.test(url);

export interface DatabaseInventory {
  id: string;
  title: string;
  rows: number;
  rowsWithContent: number;
  /** Eigene Ansichten nach Art (ohne die verknüpfter Datenbanken auf anderen Seiten). */
  views: Counts;
  linkedViews: Counts;
  properties: Counts;
}

export interface Inventory {
  version: 1;
  createdAt: string;
  pages: { total: number; topLevel: number; withContent: number; stillWaitingForContent: number };
  databases: { total: number; inline: number; fullPage: number; linkedBlocks: number };
  rows: { total: number; withContent: number };
  views: { total: number; byType: Counts; onLinkedDatabases: number; withFilter: number; withSort: number; withGroup: number };
  properties: { total: number; byType: Counts };
  relations: { properties: number; twoWay: number; withoutTargetDatabase: number; links: number; linksToMissingPages: number };
  rollups: { properties: number; broken: number };
  formulas: { properties: number };
  blocks: { total: number; byType: Counts };
  icons: { total: number; byKind: Counts };
  covers: { total: number; byKind: Counts };
  assets: { referenced: number; bytes: number };
  missingFiles: { total: number; notStored: string[]; onlyOnNotion: number; brokenLocalPaths: number };
  deadLinks: { total: number; toMissingPages: number; brokenRelativeLinks: number; linkBlocksWithoutTarget: number; stillPointingToNotion: number };
  unsupportedBlocks: { total: number; byKind: Counts };
  perDatabase: DatabaseInventory[];
}

const isRow = (b: Block) => b.type === "page" && b.parent.startsWith("d:");
const caseName = (v: unknown): string => (typeof v === "string" ? "emoji" : v && typeof v === "object" ? Object.keys(v).filter((k) => (v as Record<string, unknown>)[k] !== undefined)[0] ?? "empty" : "empty");

/** `hasAsset`: liegt die Datei mit dieser ID im Asset-Ordner? */
export function takeInventory(store: WorkspaceStore, hasAsset: (id: string, size: number | undefined) => boolean): Inventory {
  const live = [...store.blocks.values()].filter((b) => b.trashedAt === undefined);
  const parentsWithContent = new Set<string>();
  for (const b of live) if (b.parent.startsWith("b:")) parentsWithContent.add(b.parent.slice(2));
  const exists = (id: string) => { const b = store.blocks.get(id); return b !== undefined && b.trashedAt === undefined; };
  const inv: Inventory = {
    version: 1, createdAt: new Date().toISOString(),
    pages: { total: 0, topLevel: 0, withContent: 0, stillWaitingForContent: 0 },
    databases: { total: store.databases.size, inline: 0, fullPage: 0, linkedBlocks: 0 },
    rows: { total: 0, withContent: 0 },
    views: { total: 0, byType: {}, onLinkedDatabases: 0, withFilter: 0, withSort: 0, withGroup: 0 },
    properties: { total: 0, byType: {} },
    relations: { properties: 0, twoWay: 0, withoutTargetDatabase: 0, links: 0, linksToMissingPages: 0 },
    rollups: { properties: 0, broken: 0 }, formulas: { properties: 0 },
    blocks: { total: 0, byType: {} }, icons: { total: 0, byKind: {} }, covers: { total: 0, byKind: {} },
    assets: { referenced: 0, bytes: 0 },
    missingFiles: { total: 0, notStored: [], onlyOnNotion: 0, brokenLocalPaths: 0 },
    deadLinks: { total: 0, toMissingPages: 0, brokenRelativeLinks: 0, linkBlocksWithoutTarget: 0, stillPointingToNotion: 0 },
    unsupportedBlocks: { total: 0, byKind: {} }, perDatabase: [],
  };
  const perDB = new Map<string, DatabaseInventory>();
  const relations = new Map<string, Set<string>>();
  for (const d of store.databases.values()) {
    const e: DatabaseInventory = { id: d.id, title: plain(d.title), rows: 0, rowsWithContent: 0, views: {}, linkedViews: {}, properties: {} };
    perDB.set(d.id, e);
    const own = new Set<string>();
    relations.set(d.id, own);
    for (const p of d.properties) {
      inv.properties.total += 1;
      bump(inv.properties.byType, p.type);
      bump(e.properties, p.type);
      if (p.type === "relation") {
        own.add(p.id);
        inv.relations.properties += 1;
        if (p.relation?.syncedPropertyID !== undefined) inv.relations.twoWay += 1;
        if (p.relation === undefined || !store.databases.has(p.relation.databaseID)) inv.relations.withoutTargetDatabase += 1;
      }
      if (p.type === "formula") inv.formulas.properties += 1;
      if (p.type === "rollup") {
        inv.rollups.properties += 1;
        const via = d.properties.find((x) => x.id === p.rollup?.relationPropertyID);
        const target = store.databases.get(via?.relation?.databaseID ?? "");
        if (!target?.properties.some((x) => x.id === p.rollup?.targetPropertyID)) inv.rollups.broken += 1;
      }
    }
  }
  for (const v of store.views.values()) {
    const d = store.databases.get(v.databaseID);
    const linked = d !== undefined && d.blockID !== v.blockID;
    inv.views.total += 1;
    bump(inv.views.byType, v.type);
    if (linked) inv.views.onLinkedDatabases += 1;
    const e = perDB.get(v.databaseID);
    if (e) bump(linked ? e.linkedViews : e.views, v.type);
    if (v.filter !== undefined && v.filter.items.length > 0) inv.views.withFilter += 1;
    if ((v.sorts?.length ?? 0) > 0) inv.views.withSort += 1;
    if (v.groupBy !== undefined) inv.views.withGroup += 1;
  }

  const link = (href: string) => {
    if (href.startsWith(PAGE_LINK)) { if (!exists(href.slice(PAGE_LINK.length).split(/[/?#]/)[0]!)) inv.deadLinks.toMissingPages += 1; return; }
    if (!/^[a-z][a-z0-9+.-]*:/i.test(href)) { if (href !== "" && !href.startsWith("#") && !href.startsWith("/")) inv.deadLinks.brokenRelativeLinks += 1; return; }
    try { if (NOTION_HOST.test(new URL(href).hostname) && !notionFile(href)) inv.deadLinks.stillPointingToNotion += 1; } catch { /* keine Adresse */ }
  };
  const text = (t: RichText | undefined) => {
    if (t === undefined || typeof t === "string") return;
    for (const r of runsOf(t)) {
      if (r.m.link !== undefined) link(r.m.link);
      const page = (r.mention as { page?: { _0?: string } } | undefined)?.page?._0;
      if (page !== undefined && !exists(page)) inv.deadLinks.toMissingPages += 1;
    }
  };
  /** Datei nur als Adresse (Icon, Titelbild, Medienblock, Datei-Eigenschaft). */
  const remote = (url: string | undefined) => {
    if (url === undefined || url === "") return;
    if (notionFile(url)) inv.missingFiles.onlyOnNotion += 1;
    else if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) inv.missingFiles.brokenLocalPaths += 1;
  };
  for (const b of live) {
    const full = parentsWithContent.has(b.id);
    if (isRow(b)) {
      inv.rows.total += 1;
      if (full) inv.rows.withContent += 1;
      const e = perDB.get(b.parent.slice(2));
      if (e) { e.rows += 1; if (full) e.rowsWithContent += 1; }
    } else if (b.type === "page") {
      inv.pages.total += 1;
      if (full) inv.pages.withContent += 1;
      if (b.parent === "w") inv.pages.topLevel += 1;
    } else if (b.type === "databasePage" || b.type === "databaseInline") {
      const own = store.databases.get(b.props?.databaseID ?? "")?.blockID === b.id;
      if (!own) inv.databases.linkedBlocks += 1; else if (b.type === "databaseInline") inv.databases.inline += 1; else inv.databases.fullPage += 1;
    } else {
      inv.blocks.total += 1;
      bump(inv.blocks.byType, b.type);
    }
    if ((b as Record<string, unknown>).importPending !== undefined) inv.pages.stillWaitingForContent += 1;
    const p = b.props;
    if (b.type === "page" || b.type.startsWith("database")) {
      if (p?.icon !== undefined) { inv.icons.total += 1; bump(inv.icons.byKind, caseName(p.icon)); if (typeof p.icon === "object") remote(p.icon.asset ? undefined : p.icon.url); }
      if (p?.cover !== undefined) { inv.covers.total += 1; bump(inv.covers.byKind, caseName(p.cover)); remote((p.cover as { url?: { _0?: string } }).url?._0); }
    }
    if (["image", "video", "audio", "file", "pdf"].includes(b.type) && p?.asset === undefined) remote(p?.url);
    if (b.type === "linkToPage" && (p?.linkTarget === undefined || !exists(p.linkTarget))) inv.deadLinks.linkBlocksWithoutTarget += 1;
    const missing = b.type === "callout" ? /^This Notion block \((.+)\) isn't available through the Notion API\.$/.exec(plain(b.text)) : null;
    if (missing) { inv.unsupportedBlocks.total += 1; bump(inv.unsupportedBlocks.byKind, missing[1]!); }
    text(b.text);
    text(p?.caption);
    for (const c of p?.cells ?? []) text(c);
    const own = b.parent.startsWith("d:") ? relations.get(b.parent.slice(2)) : undefined;
    for (const [id, v] of Object.entries(b.values ?? {})) {
      const x = v as { relation?: { _0?: string[] }; files?: { _0?: { asset?: unknown; url?: string }[] }; text?: { _0?: RichText } };
      if (own?.has(id)) for (const to of x.relation?._0 ?? []) { inv.relations.links += 1; if (!exists(to)) inv.relations.linksToMissingPages += 1; }
      for (const f of x.files?._0 ?? []) if (f.asset === undefined) remote(f.url);
      text(x.text?._0);
    }
  }
  for (const ref of archiveAssetRefs(store.exportRecords())) {
    inv.assets.referenced += 1;
    inv.assets.bytes += ref.size ?? 0;
    if (!hasAsset(ref.id, ref.size)) inv.missingFiles.notStored.push(ref.name);
  }
  inv.missingFiles.total = inv.missingFiles.notStored.length + inv.missingFiles.onlyOnNotion + inv.missingFiles.brokenLocalPaths;
  inv.deadLinks.total = inv.deadLinks.toMissingPages + inv.deadLinks.brokenRelativeLinks + inv.deadLinks.linkBlocksWithoutTarget;
  for (const c of [inv.views, inv.properties, inv.blocks]) c.byType = sorted(c.byType);
  for (const c of [inv.icons, inv.covers, inv.unsupportedBlocks]) c.byKind = sorted(c.byKind);
  inv.perDatabase = [...perDB.values()].sort((a, b) => b.rows - a.rows || (a.title < b.title ? -1 : 1));
  return inv;
}
