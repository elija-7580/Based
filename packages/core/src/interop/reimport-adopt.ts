// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bestand eines früheren Exports übernehmen (GitHub #622). Frühere Fassungen lasen eine ganzseitige Datenbank als Seite mit
// einer Tabelle darin, und Zeilen ohne eigene Datei bekommen ihre Kennung aus Titel oder Platz. Liest der Import dieselbe
// Datenbank heute anders, gelten trotzdem die Kennungen und der Aufbau, die schon in Based stehen: Werte, Spalten,
// Ansichten, eigene Zeilen und Absätze bleiben, wo sie sind, und der gewöhnliche Abgleich (`reimport-merge.ts`) greift.
// Hier wird nur der Import umgeschrieben, nie der Bestand. Zeilen: `reimport-rows.ts`.
import type { Block, Database, DatabaseView, PropertySchema } from "../model/records.js";
import { plainText } from "../richtext.js";
import type { WorkspaceStore } from "../store/store.js";
import { ImportBuilder, type ImportBuilderWire } from "./builder.js";
import { derivedID, importFingerprint } from "./importids.js";
import { importedSchema, isDatabaseContainer } from "./reimport-merge.js";
import { adoptRows } from "./reimport-rows.js";

type IDs = ReadonlyMap<string, string>;

/** Kennung eines Datenbank-Blocks, dessen eigene schon eine Seite trägt (wie im Markdown-Import). */
const blockBesidePage = (pageID: string) => derivedID(pageID, "database-block");

const renameLink = (link: string, ids: IDs) => link.replace(/^(based:\/\/[a-z]+\/)([0-9a-f-]{36})/i, (all, head: string, id: string) => { const to = ids.get(id); return to === undefined ? all : head + to; });

/** Kennungen in einem Record ersetzen: ganze Werte, Schlüssel und Ziele von `based://`-Links. */
export function renameDeep<T>(v: T, ids: IDs): T {
  if (typeof v === "string") return (ids.get(v) ?? (v.startsWith("based:") ? renameLink(v, ids) : v)) as T;
  if (Array.isArray(v)) return v.map((x) => renameDeep(x as unknown, ids)) as T;
  if (typeof v !== "object" || v === null) return v;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [ids.get(k) ?? k, renameDeep(x as unknown, ids)])) as T;
}

/** `b:<id>` oder `d:<id>` mit neuer Kennung. */
export const renameParent = (parent: string, ids: IDs): string => {
  const to = ids.get(parent.slice(2));
  return to === undefined || parent[1] !== ":" ? parent : parent.slice(0, 2) + to;
};

/** Der ganze Import mit neuen Kennungen. */
export function renameImport(w: ImportBuilderWire, ids: IDs): ImportBuilderWire {
  if (ids.size === 0) return w;
  return {
    ...w,
    blocks: w.blocks.map((b) => ({ ...renameDeep(b, ids), parent: renameParent(b.parent, ids) })),
    databases: w.databases.map((d) => renameDeep(d, ids)),
    views: w.views.map((v) => renameDeep(v, ids)),
    roots: w.roots.map((r) => ids.get(r) ?? r),
    complete: w.complete.map((c) => renameParent(c, ids)),
    present: (w.present ?? []).map((p) => ids.get(p) ?? p),
    partialRows: (w.partialRows ?? []).map(([d, kind]) => [ids.get(d) ?? d, kind]),
  };
}

// MARK: Welche Datenbank ist es?

const columnNames = (d: Database): Set<string> => new Set((importedSchema(d)?.properties ?? d.properties).filter((p) => p.type !== "title").map((p) => p.name));

/** Mindestens die Hälfte der Spalten der schmaleren Datenbank heißt gleich (ohne eigene Spalten: immer). */
function sharedColumns(a: Database, b: Database): number | undefined {
  const x = columnNames(a), y = columnNames(b), fewer = Math.min(x.size, y.size);
  const n = [...x].filter((name) => y.has(name)).length;
  return n * 2 >= fewer ? n : undefined;
}

/** Aus einem Import stammende Datenbank samt Block. */
function importedDatabase(store: WorkspaceStore, id: string | undefined): { db: Database; block: Block } | undefined {
  const db = id === undefined ? undefined : store.databases.get(id), block = db && store.blocks.get(db.blockID);
  return db && block && block.props?.databaseID === db.id && importFingerprint(block) !== undefined ? { db, block } : undefined;
}

/**
 * Datenbanken, die schon zu dieser Seite gehören: in ihr oder daneben mit demselben Namen (der Markdown-Weg vergab dort
 * früher zufällige Kennungen).
 */
function databasesOfPage(store: WorkspaceStore, next: Database): Database[] {
  const page = store.blocks.get(next.blockID);
  if (!page || page.type !== "page") return [];
  const owned = (ids: readonly string[]) => ids.flatMap((id) => { const b = store.blocks.get(id), found = b && isDatabaseContainer(b) ? importedDatabase(store, b.props?.databaseID) : undefined; return found?.block.id === id ? [found.db] : []; });
  const title = plainText(next.title);
  const beside = title === "" ? [] : owned(store.children(page.parent)).filter((d) => plainText((importedSchema(d) as Database | undefined)?.title ?? d.title) === title);
  return [...owned(store.children("b:" + page.id)), ...beside];
}

/** Wo die Zeilen mit eigener Notion-ID heute stehen: Datenbank → Anzahl. */
function homesOfRows(store: WorkspaceStore, rows: readonly Block[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) {
    const parent = store.blocks.get(r.id)?.parent;
    if (parent?.startsWith("d:")) out.set(parent.slice(2), (out.get(parent.slice(2)) ?? 0) + 1);
  }
  return out;
}

interface Match { next: Database; old: Database; score: number }

/** Datenbank des Imports → die, als die sie schon in Based steht (jede höchstens einmal). */
function matchDatabases(store: WorkspaceStore, w: ImportBuilderWire): Map<string, Database> {
  const rows = new Map<string, Block[]>();
  for (const b of w.blocks) if (b.parent.startsWith("d:")) { const l = rows.get(b.parent.slice(2)); if (l) l.push(b); else rows.set(b.parent.slice(2), [b]); }
  const mine = new Set(w.databases.map((d) => d.id));
  const groupOf = new Map((w.sourceGroups ?? []).flatMap((g) => g.map((id) => [id, g] as const)));
  const found: Match[] = [];
  for (const next of w.databases) {
    const homes = homesOfRows(store, rows.get(next.id) ?? []), total = [...homes.values()].reduce((a, b) => a + b, 0);
    const offer = (old: Database | undefined, bonus: number) => {
      const columns = old && sharedColumns(next, old);
      if (old && columns !== undefined) found.push({ next, old, score: bonus + (homes.get(old.id) ?? 0) * 1000 + columns });
    };
    const known = store.databases.get(next.id), group = groupOf.get(next.id) ?? [];
    if (known && group.length < 2) continue;
    // Mehrere Quellen: welche davon die Seite zeigt, kann beim nächsten Export eine andere sein.
    if (group.length > 1) for (const id of group) offer(importedDatabase(store, id)?.db, id === next.id ? 1 : 0);
    if (known) continue;
    for (const d of databasesOfPage(store, next)) if (!mine.has(d.id)) offer(d, 1e9);
    for (const [id, n] of homes) if (n * 2 > total && !mine.has(id)) offer(importedDatabase(store, id)?.db, 0);
  }
  const out = new Map<string, Database>(), taken = new Set<string>();
  for (const { next, old } of found.sort((a, b) => b.score - a.score)) {
    if (out.has(next.id) || taken.has(old.id)) continue;
    out.set(next.id, old);
    taken.add(old.id);
  }
  // Wessen Kennung eine andere Quelle bekommt, braucht selbst eine: die frei gewordene.
  for (const group of w.sourceGroups ?? []) {
    const free = group.filter((id) => !taken.has(id));
    for (const id of group) {
      if (out.has(id) || !taken.has(id)) continue;
      const spare = free.shift(), d = w.databases.find((x) => x.id === spare);
      if (d) out.set(id, d);
    }
  }
  return out;
}

// MARK: Kennungen der Spalten, Optionen und Ansichten

/** Spalten und Optionen über den Namen, unter dem der letzte Import sie kannte; neue bekommen, was `old` ihnen gäbe. */
function columnIDs(next: Database, old: Database, ids: Map<string, string>) {
  const known = [...(importedSchema(old)?.properties ?? []), ...old.properties], taken = new Set<string>();
  for (const p of next.properties) {
    if (p.type === "title") continue;
    const was: PropertySchema | undefined = known.find((x) => x.type !== "title" && x.name === p.name && !taken.has(x.id));
    const to = was?.id ?? (p.id === derivedID(next.id, "property", p.name) ? derivedID(old.id, "property", p.name) : p.id);
    taken.add(to);
    if (to !== p.id) ids.set(p.id, to);
    const had = known.filter((x) => x.id === to);
    for (const o of p.options ?? []) {
      const option = had.flatMap((x) => x.options ?? []).find((x) => x.name === o.name);
      const id = option?.id ?? (o.id === derivedID(next.id, p.name, o.name) ? derivedID(old.id, p.name, o.name) : o.id);
      if (id !== o.id) ids.set(o.id, id);
    }
    for (const g of p.statusGroups ?? []) {
      const group = had.flatMap((x) => x.statusGroups ?? []).find((x) => x.name === g.name);
      if (group && group.id !== g.id) ids.set(g.id, group.id);
    }
  }
}

// MARK: Aufbau

/** Die Datenbank steht schon als Tabelle in ihrer Seite (oder dort steht eine Seite mit Inhalt): dieser Aufbau bleibt. */
function asPageWithTable(container: Block, title: Database["title"], table: string, existing: Block | undefined): [Block, Block] {
  const { databaseID, viewIDs, ...props } = container.props ?? {};
  const page: Block = { ...container, type: "page", props, text: container.text ?? title };
  const { text: _t, values: _v, ...rest } = container;
  const inline: Block = { ...rest, id: table, type: existing?.type ?? "databaseInline", parent: "b:" + container.id, sk: existing?.sk ?? "a0", props: { databaseID: databaseID!, ...(viewIDs ? { viewIDs } : {}) } };
  return [page, inline];
}

interface Move { ids: Map<string, string>; /** Block einer Datenbank → sein neuer */ blocks: Map<string, string> }

/** Schreibt Datenbanken, ihre Blöcke und Ansichten auf den Bestand um. */
function adoptDatabases(store: WorkspaceStore, w: ImportBuilderWire): ImportBuilderWire {
  const matches = matchDatabases(store, w);
  // Getauschte Quellen behalten ihren Block, sonst zieht der Block mit.
  const swapped = new Set((w.sourceGroups ?? []).flatMap((g) => g.filter((id) => g.includes(matches.get(id)?.id ?? ""))));
  const move: Move = { ids: new Map(), blocks: new Map() };
  const inPage = new Map<string, { table: string; title: Database["title"] | undefined }>();
  const byID = new Map(w.blocks.map((b) => [b.id, b])), nextDB = new Map(w.databases.map((d) => [d.id, d]));
  const present: string[] = [];
  for (const next of w.databases) {
    const old = matches.get(next.id), container = byID.get(next.blockID);
    if (!container) continue;
    if (old && old.id !== next.id) { move.ids.set(next.id, old.id); columnIDs(next, old, move.ids); }
    const page = store.blocks.get(container.id);
    const isPage = page !== undefined && page.type === "page" && page.trashedAt === undefined && container.type !== "page";
    const home = old && !swapped.has(next.id) ? store.blocks.get(old.blockID) : undefined;
    if (home && home.id !== container.id && home.parent !== "b:" + container.id) {
      // Der Block behält seine Kennung; die Seite gleichen Namens beschreibt nur die Datenbank und bleibt, wie sie ist.
      move.blocks.set(container.id, home.id);
      if (isPage) present.push(container.id);
    } else if (isPage) inPage.set(container.id, { table: home?.id ?? blockBesidePage(container.id), title: old && (importedSchema(old)?.title as Database["title"] | undefined ?? old.title) });
  }
  if (move.ids.size === 0 && move.blocks.size === 0 && inPage.size === 0) return w;

  // Ansichten stehen an ihrem Block: mit ihm bekommen sie die Kennung, die der Import dort schon vergeben hat.
  const tableOf = (block: string) => move.blocks.get(block) ?? inPage.get(block)?.table ?? block;
  const placed = (d: Database) => (swapped.has(d.id) ? nextDB.get(matches.get(d.id)!.id)!.blockID : tableOf(d.blockID));
  const views: DatabaseView[] = w.views.map((v) => {
    const db = nextDB.get(v.databaseID), block = db && db.blockID === v.blockID ? placed(db) : tableOf(v.blockID);
    const id = block !== v.blockID && v.id === derivedID(v.blockID, "view") ? derivedID(block, "view") : v.id;
    if (id !== v.id && !swapped.has(v.databaseID)) move.ids.set(v.id, id);
    return { ...v, id, blockID: block };
  });
  const titleAt = new Map(w.databases.map((d) => [d.blockID, d.title]));
  const databases = w.databases.map((d) => {
    const block = placed(d), kept = inPage.get(d.blockID)?.title;
    return { ...d, blockID: block, title: swapped.has(d.id) ? titleAt.get(block) ?? d.title : kept ?? d.title };
  });
  // Getauschte Quellen: die Blöcke bleiben und zeigen weiter auf ihre Datenbank, nur deren Inhalt zieht um.
  const fixed = new Map(w.blocks.flatMap((b) => (swapped.has(b.props?.databaseID ?? "") && isDatabaseContainer(b) ? [[b.id, b.props!] as const] : [])));
  const blocks = w.blocks.flatMap((b): Block[] => {
    const split = inPage.get(b.id);
    if (split) return asPageWithTable(b, nextDB.get(b.props!.databaseID!)?.title ?? "", split.table, store.blocks.get(split.table));
    const to = move.blocks.get(b.id), home = to === undefined ? undefined : store.blocks.get(to);
    if (!home) return [b];
    return [{ ...b, type: home.type, parent: home.parent === "b:" + b.id || byID.has(home.parent.slice(2)) ? home.parent : b.parent }];
  });
  const renamed = renameImport({ ...w, blocks, databases, views }, new Map([...move.ids, ...move.blocks]));
  return {
    ...renamed,
    blocks: renamed.blocks.map((b) => { const props = fixed.get(b.id); return props ? { ...b, props: { ...b.props, databaseID: props.databaseID!, ...(props.viewIDs ? { viewIDs: props.viewIDs } : {}) } } : b; }),
    present: [...(renamed.present ?? []), ...present],
  };
}

/**
 * Schreibt einen Export-Import so um, dass er den Bestand trifft. Gibt den Import unverändert zurück, wenn es nichts zu
 * übernehmen gibt. `root`: neue Kennung einer Wurzel (für Sortierschlüssel und Bericht).
 */
export function adoptExisting(store: WorkspaceStore, builder: ImportBuilder): ImportBuilder {
  if (builder.databases.length === 0) return builder;
  const wire = builder.toWire();
  const out = adoptRows(store, adoptDatabases(store, wire));
  return out === wire ? builder : ImportBuilder.fromWire(out, { now: builder.now });
}
