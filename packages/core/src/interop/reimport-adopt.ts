// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bestand eines früheren Exports übernehmen (GitHub #622). Frühere Fassungen lasen eine ganzseitige Datenbank als Seite mit
// einer Tabelle darin, und Zeilen ohne eigene Datei bekommen ihre Kennung aus Titel oder Platz. Liest der Import dieselbe
// Datenbank heute anders, gelten trotzdem die Kennungen und der Aufbau, die schon in Based stehen: Werte, Spalten,
// Ansichten, eigene Zeilen und Absätze bleiben, wo sie sind, und der gewöhnliche Abgleich (`reimport-merge.ts`) greift.
// Hier wird nur der Import umgeschrieben, nie der Bestand. Zeilen: `reimport-rows.ts`.
import type { Block, BlockProps, Database, DatabaseView, PropertySchema } from "../model/records.js";
import { plainText } from "../richtext.js";
import type { WorkspaceStore } from "../store/store.js";
import { ImportBuilder, type ImportBuilderWire } from "./builder.js";
import { derivedID, IMPORT_SOURCE_KEY, importFingerprint, isDerivedID } from "./importids.js";
import { importedSchema, isDatabaseContainer } from "./reimport-merge.js";
import { adoptRows, importedRows, rowsByDatabase } from "./reimport-rows.js";
import { exactTitle, groupBy } from "./row-titles.js";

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
    // Ziele der Berichtszeilen zeigen auf dieselben Dinge unter ihrer Kennung in Based.
    ...(w.places ? { places: Object.fromEntries(Object.entries(w.places).map(([text, to]) => [text, to.map((p) => ({ ...p, ...(p.id !== undefined ? { id: ids.get(p.id) ?? p.id } : {}), ...(p.databaseID !== undefined ? { databaseID: ids.get(p.databaseID) ?? p.databaseID } : {}) }))])) } : {}),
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

function sameColumns(a: Database, b: Database): boolean {
  const x = columnNames(a), y = columnNames(b);
  return x.size === y.size && [...x].every((name) => y.has(name));
}

/** Aus einem Import stammende Datenbank samt Block. */
function importedDatabase(store: WorkspaceStore, id: string | undefined): { db: Database; block: Block } | undefined {
  const db = id === undefined ? undefined : store.databases.get(id), block = db && store.blocks.get(db.blockID);
  return db && block && block.props?.databaseID === db.id && importFingerprint(block) !== undefined ? { db, block } : undefined;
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

/** Kennungen, die der HTML-Weg den Blöcken einer Seite der Reihe nach gibt, reichen höchstens so weit. */
const MAX_BLOCK_NUMBER = 200;

/** Tabelle, die ein früherer Import in genau dieser Seite gelesen hat: ihre Kennung ist aus der Seite abgeleitet. */
function tableOfPage(store: WorkspaceStore, next: Database): Database | undefined {
  const page = store.blocks.get(next.blockID);
  if (!page || page.type !== "page") return undefined;
  const own = new Set(Array.from({ length: MAX_BLOCK_NUMBER }, (_, i) => derivedID(page.id, "block", String(i + 1))));
  const found = [...own].flatMap((id) => { const b = store.blocks.get(id), x = b && isDatabaseContainer(b) ? importedDatabase(store, b.props?.databaseID) : undefined; return x?.block.id === id ? [x.db] : []; });
  return found.length === 1 ? found[0] : undefined;
}

const importedTitle = (d: Database): string => plainText((importedSchema(d)?.title as Database["title"] | undefined) ?? d.title);

/** Die früheren Kennungen einer Datenbank, an denen der nächste Import sie ohne Vergleich erkennt. */
const sourceOf = (d: Database): string | undefined => { const v = (d as unknown as Record<string, unknown>)[IMPORT_SOURCE_KEY]; return typeof v === "string" ? v : undefined; };

/** Zeilen, wie sie zum Vergleich zählen: mit Notion-ID über diese, sonst über den genauen Titel. */
interface Content { ids: ReadonlySet<string>; titles: ReadonlySet<string> }

function contentOf(rows: readonly Block[]): Content {
  const own = rows.filter((r) => !isDerivedID(r.id));
  return { ids: new Set(own.map((r) => r.id)), titles: new Set(rows.map((r) => exactTitle(plainText(r.text))).filter((t) => t !== "")) };
}
const common = (a: ReadonlySet<string>, b: ReadonlySet<string>): number => { const [few, many] = a.size < b.size ? [a, b] : [b, a]; let n = 0; for (const x of few) if (many.has(x)) n += 1; return n; };

/**
 * Wie viel Inhalt zwei Datenbanken gemeinsam haben, von 0 bis 1. Gleiche Notion-IDs beweisen es, sobald die Mehrheit der
 * wiedergefundenen Zeilen dort steht. Titel allein müssen auf beiden Seiten mindestens die Hälfte ausmachen: ein paar
 * gleichnamige Zeilen („Notizen“) haben auch fremde Datenbanken.
 */
function sharedContent(store: WorkspaceStore, next: Content, oldID: string, old: Content): number {
  const found = [...next.ids].flatMap((id) => { const p = store.blocks.get(id)?.parent; return p?.startsWith("d:") ? [p.slice(2)] : []; });
  const here = found.filter((p) => p === oldID).length;
  if (here * 2 > found.length) return 1 + here / Math.max(next.ids.size, 1);
  if (found.length > 0) return 0;
  const n = common(next.titles, old.titles), most = Math.max(next.titles.size, old.titles.size);
  return n > 0 && n * 2 >= most ? n / most : 0;
}

/** Ein Block und alles, worin er steht: ginge eines davon in den Papierkorb, ginge er mit. */
function withParents(store: WorkspaceStore, id: string): string[] {
  const out = new Set<string>();
  for (let b = store.blocks.get(id); b && !out.has(b.id);) {
    out.add(b.id);
    const parent = b.parent;
    b = store.blocks.get(parent.startsWith("d:") ? (store.databases.get(parent.slice(2))?.blockID ?? "") : parent.slice(2));
  }
  return [...out];
}

interface Matches { old: Map<string, Database>; /** nur am Inhalt erkannt */ byContent: number; /** ähnliche da, aber keine eindeutig */ unsure: string[]; /** Blöcke, die deshalb stehen bleiben */ kept: string[] }

/**
 * Datenbank des Imports → die, als die sie schon in Based steht. Name, Spalten und Reihenfolge allein genügen nie: ohne
 * gemerkte Kennung zählt der Inhalt, und nur, wenn beide füreinander eindeutig die beste sind.
 */
function matchDatabases(store: WorkspaceStore, w: ImportBuilderWire): Matches {
  const rows = rowsByDatabase(w), mine = new Set(w.databases.map((d) => d.id));
  const out: Matches = { old: new Map(), byContent: 0, unsure: [], kept: [] }, taken = new Set<string>();
  const stored = [...store.databases.values()].filter((d) => !mine.has(d.id) && importedDatabase(store, d.id) !== undefined);
  const bySource = new Map(stored.flatMap((d) => { const s = sourceOf(d); return s === undefined ? [] : [[s, d] as const]; }));
  const open: Database[] = [];
  for (const next of w.databases) {
    if (store.databases.has(next.id)) continue;
    const old = bySource.get(next.id) ?? tableOfPage(store, next);
    if (old && !mine.has(old.id) && !taken.has(old.id)) { out.old.set(next.id, old); taken.add(old.id); } else open.push(next);
  }
  if (open.length === 0) return out;
  const free = stored.filter((d) => !taken.has(d.id)), content = new Map(free.map((d) => [d.id, contentOf(importedRows(store, d.id))]));
  const byTitle = groupBy(free, importedTitle);
  const candidates = new Map<string, ReadonlySet<Database>>();
  const scores: { next: Database; old: Database; n: number }[] = [];
  for (const next of open) {
    const own = contentOf(rows.get(next.id) ?? []), homes = homesOfRows(store, rows.get(next.id) ?? []);
    const inPage = free.filter((d) => store.blocks.get(d.blockID)?.parent === "b:" + next.blockID);
    const near = new Set([...(byTitle.get(plainText(next.title)) ?? []), ...inPage, ...free.filter((d) => homes.has(d.id))]);
    for (const old of near) {
      const n = sharedColumns(next, old) === undefined ? 0 : sharedContent(store, own, old.id, content.get(old.id)!);
      if (n > 0) scores.push({ next, old, n });
    }
    // Gleiche Spalten und Zeilen unter anderem Namen an anderer Stelle: umbenannt oder eine Kopie. Das genügt nur, um sie zu behalten.
    const alike = free.filter((d) => !near.has(d) && sameColumns(next, d) && sharedContent(store, own, d.id, content.get(d.id)!) > 0);
    if (near.size + alike.length > 0) candidates.set(next.id, new Set([...near, ...alike]));
  }
  const best = (list: typeof scores) => { const top = Math.max(...list.map((x) => x.n)), first = list.filter((x) => x.n === top); return first.length === 1 ? first[0] : undefined; };
  const forNext = new Map([...groupBy(scores, (x) => x.next.id)].map(([id, l]) => [id, best(l)])), forOld = new Map([...groupBy(scores, (x) => x.old.id)].map(([id, l]) => [id, best(l)]));
  for (const [id, hit] of forNext) {
    if (!hit || forOld.get(hit.old.id) !== hit) continue;
    out.old.set(id, hit.old);
    out.byContent += 1;
  }
  const found = new Set([...out.old.values()].map((d) => d.id));
  const unsure = [...candidates].filter(([id]) => !out.old.has(id));
  out.unsure = unsure.map(([id]) => id);
  out.kept = [...new Set(unsure.flatMap(([, near]) => [...near]).filter((d) => !found.has(d.id)).flatMap((d) => withParents(store, d.blockID)))];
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

const count = (n: number) => `${n} database${n === 1 ? "" : "s"}`;
const matchLines = ({ byContent, unsure }: Matches): string[] => [
  ...(byContent > 0 ? [`Recognized ${count(byContent)} by ${byContent === 1 ? "its" : "their"} rows.`] : []),
  ...(unsure.length > 0 ? [`${count(unsure.length)} ${unsure.length === 1 ? "was" : "were"} added as new: Based has databases with the same name, place or rows, but nothing shows for certain which one it is. Those were kept.`] : []),
];

/** Schreibt Datenbanken, ihre Blöcke und Ansichten auf den Bestand um. */
function adoptDatabases(store: WorkspaceStore, w: ImportBuilderWire): ImportBuilderWire {
  const matches = matchDatabases(store, w);
  const move: Move = { ids: new Map(), blocks: new Map() };
  const inPage = new Map<string, { table: string; title: Database["title"] | undefined }>();
  const byID = new Map(w.blocks.map((b) => [b.id, b])), nextDB = new Map(w.databases.map((d) => [d.id, d]));
  const present: string[] = [], undecided = matches.kept;
  for (const next of w.databases) {
    const old = matches.old.get(next.id), container = byID.get(next.blockID);
    if (!container) continue;
    if (old && old.id !== next.id) { move.ids.set(next.id, old.id); columnIDs(next, old, move.ids); }
    const page = store.blocks.get(container.id);
    const isPage = page !== undefined && page.type === "page" && page.trashedAt === undefined && container.type !== "page";
    // Führt der Import den früheren Block selbst (heute eine verknüpfte Ansicht), zieht die Datenbank an ihren eigenen Block.
    const home = old && (old.blockID === container.id || !byID.has(old.blockID)) ? store.blocks.get(old.blockID) : undefined;
    if (home && home.id !== container.id && home.parent !== "b:" + container.id) {
      // Der Block behält seine Kennung; die Seite gleichen Namens beschreibt nur die Datenbank und bleibt, wie sie ist.
      move.blocks.set(container.id, home.id);
      if (isPage) present.push(container.id);
    } else if (isPage) inPage.set(container.id, { table: home?.id ?? blockBesidePage(container.id), title: old && (importedSchema(old)?.title as Database["title"] | undefined ?? old.title) });
  }
  const warnings = [...w.warnings, ...matchLines(matches)];
  if (move.ids.size === 0 && move.blocks.size === 0 && inPage.size === 0) return { ...w, warnings, undecided };

  // Ansichten stehen an ihrem Block: mit ihm bekommen sie die Kennung, die der Import dort schon vergeben hat.
  const tableOf = (block: string) => move.blocks.get(block) ?? inPage.get(block)?.table ?? block;
  const views: DatabaseView[] = w.views.map((v) => {
    const block = tableOf(v.blockID);
    const id = block !== v.blockID && v.id === derivedID(v.blockID, "view") ? derivedID(block, "view") : v.id;
    if (id !== v.id) move.ids.set(v.id, id);
    return { ...v, id, blockID: block };
  });
  const databases = w.databases.map((d) => ({ ...d, blockID: tableOf(d.blockID), title: inPage.get(d.blockID)?.title ?? d.title }));
  const sources = new Map([...matches.old].map(([id, old]) => [old.id, id]));
  const blocks = w.blocks.flatMap((b): Block[] => {
    const split = inPage.get(b.id);
    if (split) return asPageWithTable(b, nextDB.get(b.props!.databaseID!)?.title ?? "", split.table, store.blocks.get(split.table));
    const to = move.blocks.get(b.id), home = to === undefined ? undefined : store.blocks.get(to);
    if (!home) return [b];
    return [{ ...b, type: home.type, parent: home.parent === "b:" + b.id || byID.has(home.parent.slice(2)) ? home.parent : b.parent }];
  });
  const renamed = renameImport({ ...w, blocks, databases, views }, new Map([...move.ids, ...move.blocks]));
  // Der nächste Import erkennt die Datenbank an dieser Kennung, auch wenn ihr Inhalt dann ein anderer ist.
  const known = renamed.databases.map((d) => (sources.has(d.id) ? { ...d, [IMPORT_SOURCE_KEY]: sources.get(d.id) } : d));
  return { ...renamed, warnings, databases: known, present: [...(renamed.present ?? []), ...present], undecided };
}

/**
 * Mehrere Quellen: welche davon die Seite zeigt, kann beim nächsten Export eine andere sein. Die Seite behält die Quelle,
 * die in Based schon dort steht; die jetzt gezeigte bekommt Block und Kennung, die sie daneben hätte.
 */
function keepShownSource(store: WorkspaceStore, w: ImportBuilderWire): ImportBuilderWire {
  const rows = rowsByDatabase(w);
  let out = w;
  for (const { page, sources } of w.sourceGroups ?? []) {
    const [shown] = sources, old = shown && store.databases.get(shown.database);
    if (!shown || !old) continue;
    const had = contentOf(importedRows(store, old.id));
    const fit = (id: string) => { const d = w.databases.find((x) => x.id === id); return d && sharedColumns(d, old) !== undefined ? sharedContent(store, contentOf(rows.get(id) ?? []), old.id, had) : 0; };
    const best = sources.reduce((a, b) => (fit(b.database) > fit(a.database) ? b : a), shown);
    if (best === shown) continue;
    const beside = derivedID(shown.id, "database"), ids = new Map([[shown.database, beside], [best.database, old.id]]);
    for (const d of w.databases) {
      const to = ids.get(d.id);
      if (to !== undefined) columnIDs(d, store.databases.get(to) ?? { ...d, id: to, properties: [] }, ids);
    }
    const pageTitle = w.databases.find((d) => d.id === shown.database)!.title;
    const viewOf = (block: string) => derivedID(block, "view");
    const container = (id: string, database: string): BlockProps => ({ databaseID: database, viewIDs: [viewOf(id)] });
    const place = (database: string) => (database === shown.database ? shown.id : database === best.database ? page : undefined);
    out = renameImport({
      ...out,
      databases: out.databases.map((d) => { const block = place(d.id); return block === undefined ? d : { ...d, blockID: block, title: block === page ? pageTitle : shown.name }; }),
      views: out.views.map((v) => { const block = [page, best.id].includes(v.blockID) ? place(v.databaseID) : undefined; return block === undefined ? v : { ...v, id: viewOf(block), blockID: block }; }),
      blocks: out.blocks.map((b) => (b.id === page ? { ...b, props: { ...b.props, ...container(page, best.database) } }
        : b.id === best.id ? { ...b, id: shown.id, text: shown.name, props: { ...b.props, ...container(shown.id, shown.database) } } : b)),
      roots: out.roots.map((r) => (r === best.id ? shown.id : r)),
      complete: out.complete.map((c) => (c === "b:" + best.id ? "b:" + shown.id : c)),
    }, ids);
  }
  return out;
}

/**
 * Schreibt einen Export-Import so um, dass er den Bestand trifft. Gibt den Import unverändert zurück, wenn es nichts zu
 * übernehmen gibt. `root`: neue Kennung einer Wurzel (für Sortierschlüssel und Bericht).
 */
export function adoptExisting(store: WorkspaceStore, builder: ImportBuilder): ImportBuilder {
  if (builder.databases.length === 0) return builder;
  const wire = builder.toWire();
  const out = adoptRows(store, adoptDatabases(store, keepShownSource(store, wire)), wire.databases.map((d) => d.id));
  return out === wire ? builder : ImportBuilder.fromWire(out, { now: builder.now });
}
