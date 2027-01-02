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
import { derivedID, IMPORT_GUESS_KEY, IMPORT_SOURCE_KEY, importFingerprint, isDerivedID } from "./importids.js";
import { databaseGuess, databaseSource } from "./reimport-clear.js";
import { blockChanged, importedSchema, isDatabaseContainer } from "./reimport-merge.js";
import { adoptRows, adoptShownPages, importedRows, notionIDOf, returnLoosePages, rowsBySource, rowsByDatabase } from "./reimport-rows.js";
import { exactTitle, groupBy, isNameless } from "./row-titles.js";
import { identify } from "./identity.js";
import { differs, sameValue, written } from "./same-value.js";
import { shownText } from "./shown-value.js";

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

/**
 * Jede Kennung in Based wird je Import höchstens einmal vergeben: bekäme ein zweiter Record dieselbe, oder eine, die ein
 * anderer schon trägt, behält er seine eigene.
 */
export function onlyOnce(w: ImportBuilderWire, ids: IDs): Map<string, string> {
  const own = [...w.blocks, ...w.databases, ...w.views].map((x) => x.id), taken = new Set(own.filter((id) => (ids.get(id) ?? id) === id)), out = new Map(ids);
  for (let again = true; again;) {
    again = false;
    const used = new Set(taken);
    for (const id of own) {
      const to = out.get(id);
      if (to === undefined || to === id) continue;
      if (!used.has(to)) { used.add(to); continue; }
      out.delete(id);
      taken.add(id);
      again = true;
    }
  }
  return out;
}

/** Der ganze Import mit neuen Kennungen. */
export function renameImport(w: ImportBuilderWire, wanted: IDs): ImportBuilderWire {
  if (wanted.size === 0) return w;
  const ids = onlyOnce(w, wanted);
  return {
    ...w,
    blocks: w.blocks.map((b) => ({ ...renameDeep(b, ids), parent: renameParent(b.parent, ids) })),
    databases: w.databases.map((d) => renameDeep(d, ids)),
    views: w.views.map((v) => renameDeep(v, ids)),
    roots: w.roots.map((r) => ids.get(r) ?? r),
    complete: w.complete.map((c) => renameParent(c, ids)),
    present: (w.present ?? []).map((p) => ids.get(p) ?? p),
    guessedViews: (w.guessedViews ?? []).map((p) => ids.get(p) ?? p),
    provenLists: (w.provenLists ?? []).map((l) => ({ ...l, database: ids.get(l.database) ?? l.database })),
    provenColumns: (w.provenColumns ?? []).map((d) => ids.get(d) ?? d),
    unnamed: (w.unnamed ?? []).map(([row, columns]) => [ids.get(row) ?? row, columns.map((c) => ids.get(c) ?? c)]),
    // Ziele der Berichtszeilen zeigen auf dieselben Dinge unter ihrer Kennung in Based.
    ...(w.places ? { places: Object.fromEntries(Object.entries(w.places).map(([text, to]) => [text, to.map((p) => ({ ...p, ...(p.id !== undefined ? { id: ids.get(p.id) ?? p.id } : {}), ...(p.databaseID !== undefined ? { databaseID: ids.get(p.databaseID) ?? p.databaseID } : {}) }))])) } : {}),
  };
}

// MARK: Welche Datenbank ist es?

const columnNames = (d: Database): Set<string> => new Set((importedSchema(d)?.properties ?? d.properties).filter((p) => p.type !== "title").map((p) => p.name));

function sameColumns(a: Database, b: Database): boolean {
  const x = columnNames(a), y = columnNames(b);
  return x.size === y.size && [...x].every((name) => y.has(name));
}

/** In Notion kam eine Spalte dazu oder fiel eine weg (oder der Export blendet sie aus), die übrigen heißen gleich. */
function moreColumns(a: Database, b: Database): boolean {
  const [few, many] = [columnNames(a), columnNames(b)].sort((x, y) => x.size - y.size) as [Set<string>, Set<string>];
  return few.size > 0 && few.size < many.size && [...few].every((name) => many.has(name));
}

/** Aus einem Import stammende Datenbank samt Block. */
function importedDatabase(store: WorkspaceStore, id: string | undefined): { db: Database; block: Block } | undefined {
  const db = id === undefined ? undefined : store.databases.get(id), block = db && store.blocks.get(db.blockID);
  return db && block && block.props?.databaseID === db.id && importFingerprint(block) !== undefined ? { db, block } : undefined;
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

/** Die gemerkte Kennung einer Datenbank, an der der nächste Import sie ohne Vergleich erkennt, ob bewiesen oder nicht. */
const sourceOf = (d: Database): string | undefined => databaseSource(d) ?? databaseGuess(d);

/** Notion-ID einer Datenbank in Based, soweit sie feststeht. Der Markdown-Weg gab früher zufällige Kennungen: unbekannt. */
function knownID(d: Database, block: Block): string | undefined {
  if (sourceOf(d) !== undefined) return sourceOf(d);
  if (!isDerivedID(d.blockID)) return d.id === derivedID(d.blockID, "database") ? d.id : undefined;
  return block.parent.startsWith("b:") ? derivedID(block.parent.slice(2), "database") : undefined;
}

/** Werte einer Zeile mit ihrem Typ, je Spaltenname. Beziehungen und Dateien kennt nicht jeder Weg gleich: sie zählen nicht. */
function texts(d: Database, row: Block): Map<string, [string, string]> {
  return new Map(d.properties.flatMap((p) => { const v = row.values?.[p.id]; return v === undefined || p.type === "relation" || p.type === "files" ? [] : [[p.name, [written(shownText(v, p)), p.type]] as const]; }));
}

/** Den Typ einer CSV-Spalte errät der Import aus ihren Werten; stand dort früher Text, zählt der genauere von beiden. */
const typed = (a: string, b: string): string | undefined => (a === "text" ? b : b === "text" ? a : undefined);

/** Was der Vergleich zweier Datenbanken über ihre Zeilen sagt. */
type RowProof = "same" | "different" | "none";

/**
 * Stehen in beiden dieselben Zeilen? Verglichen werden Titel, die auf beiden Seiten genau einmal vorkommen; ein
 * widersprechender Wert genügt, und es ist eine andere. Notion-IDs der Zeilen sind nur ein Gegenbeweis: Zeilen ziehen in
 * Notion um, dieselben Zeilen machen also nicht dieselbe Datenbank. Stehen aber alle bekannten woanders, ist sie es nicht,
 * und ebenso wenig, wenn eine Zeile hier und dort gleich heißt, aber eine andere Seite ist. Zeilen ohne Titel zählen nicht.
 */
function compareRows(store: WorkspaceStore, w: ImportBuilderWire, next: Database, rows: readonly Block[], old: Database): RowProof {
  const homes = new Set(rows.flatMap((r) => { const p = isDerivedID(r.id) ? undefined : store.blocks.get(r.id)?.parent; return p?.startsWith("d:") ? [p.slice(2)] : []; }));
  if (homes.size > 0 && !homes.has(old.id)) return "different";
  const title = (b: Block) => exactTitle(plainText(b.text)), complete = new Set(w.complete);
  /** Ohne eigene Notion-ID bekommen Datenbank und Zeile zufällige Kennungen; eine mit Seite hat ihre ID aus deren Datei. */
  const pageOf = (row: Block) => (isDerivedID(row.id) || !(isDerivedID(next.id) || complete.has("b:" + row.id)) ? undefined : row.id);
  const had = importedRows(store, old.id), before = groupBy(had, title), was = { ...old, properties: importedSchema(old)?.properties ?? old.properties };
  let common = 0;
  for (const [t, [row, more]] of groupBy(rows, title)) {
    const [known, moreKnown] = before.get(t) ?? [];
    if (row === undefined || more !== undefined || known === undefined || moreKnown !== undefined || isNameless(t)) continue;
    const page = pageOf(row), knownPage = notionIDOf(store, known, old.id);
    if (page !== undefined && knownPage !== undefined && page !== knownPage) return "different";
    common += 1;
    // Dieselbe Zeile nach ihrer Notion-ID: ein anderer Wert ist eine Änderung in Notion. Ist die Zeile in Based geändert,
    // steht hier nicht mehr, was die Quelle damals nannte.
    if (known.id === row.id || blockChanged(known)) continue;
    const a = texts(next, row), b = texts(was, known);
    if ([...a].some(([name, [v, type]]) => { const was = b.get(name); return was !== undefined && differs(v, was[0], type === was[1] ? type : typed(type, was[1])); })) return "different";
  }
  // Bei anderen Spalten sagen die Werte weniger: dann muss die kürzere Liste zur Hälfte in der anderen stehen.
  if (!sameColumns(next, old)) return common > 0 && moreColumns(next, old) && common * 2 >= Math.min(rows.length, had.length) ? "same" : "different";
  return common > 0 || had.length === 0 ? "same" : "none";
}

interface Matches { old: Map<string, Database>; /** davon die, für die keine Notion-ID spricht */ guessed: Set<string>; /** ohne Notion-ID erkannt */ byContent: number; /** gleichnamige da, aber nichts beweist, dass es dieselbe ist */ unsure: string[] }

/** Datenbank des Imports → die, als die sie schon in Based steht, nach der Regel in `identity.ts`. */
function matchDatabases(store: WorkspaceStore, w: ImportBuilderWire): Matches {
  const rows = rowsByDatabase(w), rowsOf = (d: Database) => rows.get(d.id) ?? [], mine = new Set(w.databases.map((d) => d.id));
  const stored = [...store.databases.values()].flatMap((d) => importedDatabase(store, d.id) ?? []);
  const by = (key: (x: (typeof stored)[number]) => string | undefined) => new Map(stored.flatMap((x) => { const k = key(x); return k === undefined ? [] : [[k, x.db] as const]; }));
  const bySource = by((x) => sourceOf(x.db)), byBlock = by((x) => x.block.id), besides = by((x) => blockBesidePage(x.block.id)), ids = new Map(stored.map((x) => [x.db.id, knownID(x.db, x.block)]));
  // Dieselbe Kennung an zwei Stellen beweist nur, dass es keine andere ist.
  for (const same of groupBy(ids, ([, id]) => id ?? "").values()) if (same.length > 1 && same[0]![1] !== undefined) for (const [id] of same) ids.set(id, id);

  // Über Kennungen: dieselbe, die gemerkte, derselbe Block (auch wenn die Datei ihrer Seite einmal fehlt) oder die Tabelle, die ein früherer Import in genau dieser Seite las.
  const sure = new Map<string, Database>(), taken = new Set<string>();
  const settle = (next: Database, old: Database | undefined) => { if (old && !sure.has(next.id) && !taken.has(old.id) && (old.id === next.id || !mine.has(old.id))) { sure.set(next.id, old); taken.add(old.id); } };
  for (const next of w.databases) settle(next, store.databases.get(next.id));
  for (const next of w.databases) settle(next, bySource.get(next.id) ?? byBlock.get(next.blockID) ?? byBlock.get(blockBesidePage(next.blockID)) ?? besides.get(next.blockID) ?? tableOfPage(store, next));
  const { pairs, openA } = identify(w.databases, stored.map((x) => x.db), {
    idA: (next) => sure.get(next.id)?.id ?? (isDerivedID(next.blockID) ? undefined : next.id),
    idB: (old) => (taken.has(old.id) ? old.id : ids.get(old.id)),
    titleA: (next) => plainText(next.title), titleB: importedTitle,
    contradicts: (next, old) => compareRows(store, w, next, rowsOf(next), old) !== "same",
    allowed: (next, old) => !sure.has(next.id) && !taken.has(old.id) && !mine.has(old.id),
  });
  const old = new Map(pairs.flatMap(({ a, b }) => (a.id === b.id ? [] : [[a.id, b] as const])));
  const byContent = pairs.filter((p) => p.by !== "id").length, guessed = new Set(pairs.flatMap((p) => (p.by !== "id" || databaseGuess(p.b) !== undefined ? [p.a.id] : [])));
  const found = new Set(pairs.map(({ b }) => b.id)), left = new Set(stored.filter((x) => !found.has(x.db.id) && ids.get(x.db.id) === undefined).map((x) => exactTitle(importedTitle(x.db))));
  return { old, guessed, byContent, unsure: [...openA].filter((d) => !isNameless(plainText(d.title)) && left.has(exactTitle(plainText(d.title)))).map((d) => d.id) };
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

const counted = (n: number) => `${n} database${n === 1 ? "" : "s"}`;
const matchLines = ({ byContent, unsure }: Matches): string[] => [
  ...(byContent > 0 ? [`Recognized ${counted(byContent)} without a Notion ID by ${byContent === 1 ? "its" : "their"} columns and rows.`] : []),
  ...(unsure.length > 0 ? [`${counted(unsure.length)} ${unsure.length === 1 ? "was" : "were"} added as new: Based already has one with the same name from an earlier import, but nothing proves it is the same one. Both are there.`] : []),
];

/** Merkt an einer Datenbank, unter welcher Kennung die Quelle sie führt, und ob das feststeht (`provenByID`). */
function withSource(d: Database, source: string, guessed: boolean): Database {
  const { [IMPORT_SOURCE_KEY]: _s, [IMPORT_GUESS_KEY]: guess, ...rest } = d as Database & Record<string, unknown>;
  return { ...rest, [guessed || guess !== undefined ? IMPORT_GUESS_KEY : IMPORT_SOURCE_KEY]: source } as Database;
}

/** Schreibt Datenbanken, ihre Blöcke und Ansichten auf den Bestand um. */
function adoptDatabases(store: WorkspaceStore, w: ImportBuilderWire): ImportBuilderWire {
  const matches = matchDatabases(store, w);
  const move: Move = { ids: new Map(), blocks: new Map() };
  const inPage = new Map<string, { table: string; title: Database["title"] | undefined }>();
  const byID = new Map(w.blocks.map((b) => [b.id, b])), nextDB = new Map(w.databases.map((d) => [d.id, d]));
  const present: string[] = [];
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
  if (move.ids.size === 0 && move.blocks.size === 0 && inPage.size === 0) return { ...w, warnings };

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
  const known = renamed.databases.map((d) => { const s = sources.get(d.id); return s === undefined ? d : withSource(d, s, matches.guessed.has(s)); });
  return { ...renamed, warnings, databases: known, present: [...(renamed.present ?? []), ...present] };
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
    // Welche Quelle dort steht, hat sich der letzte Import gemerkt. Ältere taten das nicht: dann müssen Spalten und Zeilen passen.
    const mark = sourceOf(old);
    const fits = (s: { id: string; database: string }) => { const d = w.databases.find((x) => x.id === s.database); return d !== undefined && (mark !== undefined ? mark === derivedID(s.id, "database") : sameColumns(d, old) && compareRows(store, w, d, rows.get(d.id) ?? [], old) === "same"); };
    if (fits(shown)) continue;
    const [best, more] = sources.filter((s) => s !== shown && fits(s));
    if (best === undefined || more !== undefined) {
      // Keine ist es sicher: dann beweist auch keine Liste, dass hier eine Zeile fehlt.
      if (mark !== undefined || compareRows(store, w, w.databases.find((d) => d.id === shown.database)!, rows.get(shown.database) ?? [], old) !== "same") {
        out = { ...out, provenLists: (out.provenLists ?? []).filter((l) => l.database !== shown.database), provenColumns: (out.provenColumns ?? []).filter((d) => d !== shown.database), sourceGroups: (out.sourceGroups ?? []).filter((g) => g.page !== page) };
      }
      continue;
    }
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
      sourceGroups: (out.sourceGroups ?? []).map((g) => (g.page !== page ? g : { page, sources: g.sources.map((s) => ({ ...s, database: s === shown ? beside : s === best ? old.id : s.database })) })),
    }, ids);
  }
  return out;
}

/**
 * Merkt sich an der Datenbank einer Seite, welche ihrer Quellen sie zeigt (`keepShownSource`). Stand sie schon in Based, ohne
 * dass ein Import sich das gemerkt hat, sagen es nur Spalten und Zeilen.
 */
function markShownSource(store: WorkspaceStore, w: ImportBuilderWire): ImportBuilderWire {
  const shown = new Map((w.sourceGroups ?? []).flatMap(({ page, sources }) => { const d = w.databases.find((x) => x.blockID === page), s = sources.find((x) => x.database === d?.id); return d && s ? [[d.id, derivedID(s.id, "database")] as const] : []; }));
  return shown.size === 0 ? w : { ...w, databases: w.databases.map((d) => { const s = shown.get(d.id); return s === undefined ? d : withSource(d, s, store.databases.has(d.id) && databaseSource(store.databases.get(d.id)) === undefined); }) };
}

/**
 * Eine verknüpfte Ansicht, deren Quelle nur über gleiche Zeilen gefunden wurde, ersetzt keine Tabelle, die in Based an
 * dieser Stelle steht: dafür müsste die Quelle über eine Notion-ID feststehen.
 */
function keepOwnTables(store: WorkspaceStore, w: ImportBuilderWire): ImportBuilderWire {
  const guessed = new Set(w.guessedViews ?? []), known = new Set(w.databases.map((d) => d.id));
  const kept = new Set(w.blocks.flatMap((b) => {
    const old = guessed.has(b.id) ? importedDatabase(store, store.blocks.get(b.id)?.props?.databaseID) : undefined;
    return old && old.block.id === b.id && old.db.id !== b.props?.databaseID && !known.has(old.db.id) ? [b.id] : [];
  }));
  if (kept.size === 0) return w;
  return { ...w, blocks: w.blocks.filter((b) => !kept.has(b.id)), views: w.views.filter((v) => !kept.has(v.blockID)), present: [...(w.present ?? []), ...kept],
    warnings: [...w.warnings, `${counted(kept.size)} ${kept.size === 1 ? "was" : "were"} kept: this export shows ${kept.size === 1 ? "it" : "them"} as a view of another database, but only the same rows say so.`] };
}

/**
 * Eine Zeile aus Based, deren Datei mit „Spalte: Wert“ beginnt, während dem Export die Datenbank oder diese Spalte fehlt: der
 * Import hat diese Zeilen als Absätze gelesen. In Based stehen sie in den Spalten. Was dort genauso steht, fällt hier weg, ein
 * anderer Wert bleibt als Absatz zu sehen. So behalten die Absätze danach ihre Nummern, also ihre Kennungen.
 */
function dropRowHeads(store: WorkspaceStore, w: ImportBuilderWire): ImportBuilderWire {
  const inImport = new Set(w.blocks.map((b) => b.id)), ids = new Map<string, string>(), gone = new Set<string>();
  const shown = (w.rowHeads ?? []).length === 0 ? undefined : rowsBySource(store);
  for (const { page, lines, blocks } of w.rowHeads ?? []) {
    const own = store.blocks.get(page), old = own && own.trashedAt === undefined ? own : shown!.get(page) ?? own, db = old?.parent.startsWith("d:") ? store.databases.get(old.parent.slice(2)) : undefined;
    if (!old || !db || !inImport.has(page)) continue;
    const known = new Set([...(importedSchema(db)?.properties ?? []), ...db.properties].map((p) => p.name)), had = texts(db, old);
    if (!lines.every(([name]) => known.has(name))) continue;
    const samePages = (value: string, name: string) => {
      const p = db.properties.find((x) => x.name === name && x.type === "relation"), v = p && (old.values?.[p.id] as { relation?: { _0: string[] } } | undefined)?.relation?._0;
      return v !== undefined && v.length > 0 && [...value.matchAll(/ \(([0-9a-f]{32})\)(?=, |$)/g)].map((m) => m[1]!).sort().join() === v.map((id) => id.replaceAll("-", "").toLowerCase()).sort().join();
    };
    lines.forEach(([name, value], i) => {
      const id = derivedID(page, "md-block", String(i)), was = had.get(name);
      if ((was !== undefined && sameValue(value, was[0], was[1])) || samePages(value, name)) gone.add(id); else ids.set(id, derivedID(page, "md-head", name));
    });
    for (let i = lines.length; i < blocks; i++) ids.set(derivedID(page, "md-block", String(i)), derivedID(page, "md-block", String(i - lines.length)));
  }
  return ids.size === 0 && gone.size === 0 ? w : renameImport({ ...w, blocks: w.blocks.filter((b) => !gone.has(b.id)) }, ids);
}

/**
 * Schreibt einen Export-Import so um, dass er den Bestand trifft. Gibt den Import unverändert zurück, wenn es nichts zu
 * übernehmen gibt. `root`: neue Kennung einer Wurzel (für Sortierschlüssel und Bericht).
 */
export function adoptExisting(store: WorkspaceStore, builder: ImportBuilder): ImportBuilder {
  const given = builder.toWire(), wire = dropRowHeads(store, given);
  if (builder.databases.length === 0) {
    const pages = adoptShownPages(store, wire);
    return pages === given ? builder : ImportBuilder.fromWire(pages, { now: builder.now });
  }
  const placed = keepOwnTables(store, adoptDatabases(store, markShownSource(store, keepShownSource(store, wire))));
  const out = adoptShownPages(store, adoptRows(store, returnLoosePages(store, placed), wire.databases.map((d) => d.id)));
  return out === given ? builder : ImportBuilder.fromWire(out, { now: builder.now });
}
