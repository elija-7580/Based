// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die eine Stelle, die entscheidet, was ein erneuter Import wegräumt und was er nicht beweisen kann (GitHub #622). Gilt für
// jeden Weg: Markdown, HTML, API. Eine fehlende Zeile kommt nur in den Papierkorb, wenn
//
// 1. der Import jede Zeile ihrer Datenbank kennt (`provenLists`: „X_all.csv“ ohne offene Zuordnung, oder die API),
// 2. die Datenbank über ihre Notion-ID feststeht (`provenByID`). Gleicher Titel, gleiche Spalten oder Zeilen genügen nie,
// 3. die Zeile seit dem letzten Import unverändert ist, mit allem darin, und keine Seiten enthält,
// 4. nichts Eigenes auf sie zeigt: Erwähnung, Kommentar, Beziehung, Ansicht, Favorit, Startseite.
//
// Alles andere bleibt und steht im Bericht. Ebenso Werte: was die Quelle nicht nennt, bleibt, wie es in Based steht.
import type { Block, Database, PropertyValue } from "../model/records.js";
import { plainText } from "../richtext.js";
import type { WorkspaceStore } from "../store/store.js";
import type { ImportBuilder } from "./builder.js";
import { changedSinceImport, IMPORT_GUESS_KEY, IMPORT_SOURCE_KEY, importFingerprint, isDerivedID } from "./importids.js";
import { blockChanged, databaseUntouched, isDatabaseContainer } from "./reimport-merge.js";
import { convertShown } from "./shown-value.js";

export const isPageLike = (b: Block) => b.type === "page" || b.type === "databasePage";

export function ownsDatabase(store: WorkspaceStore, b: Block): boolean {
  const db = b.props?.databaseID;
  return db !== undefined && store.databases.get(db)?.blockID === b.id;
}

/** Seite oder eigene Datenbank (kommt in den Papierkorb statt gelöscht zu werden). */
export const isTrashable = (store: WorkspaceStore, b: Block): boolean => isPageLike(b) || (isDatabaseContainer(b) && ownsDatabase(store, b));

/** Seiten und eigene Datenbanken in einem Block, ohne was wiederum in ihnen liegt. */
export function nestedPages(store: WorkspaceStore, id: string): string[] {
  const out: string[] = [], stack = [...store.children("b:" + id)].reverse();
  while (stack.length) {
    const cur = stack.pop()!, b = store.blocks.get(cur);
    if (!b) continue;
    if (isTrashable(store, b)) out.push(cur); else stack.push(...[...store.children("b:" + cur)].reverse());
  }
  return out;
}

export const wasImported = (store: WorkspaceStore, id: string) => {
  const b = store.blocks.get(id);
  return b !== undefined && importFingerprint(b) !== undefined;
};

/** `id` und alles darunter (bis zu verschachtelten Seiten) kam aus einem Import und ist seitdem unverändert. */
export function isUnchangedImport(store: WorkspaceStore, id: string): boolean {
  const stack = [id];
  while (stack.length) {
    const cur = stack.pop()!;
    const b = store.blocks.get(cur);
    if (!b) continue;
    if (cur !== id && isTrashable(store, b)) continue;
    if (!wasImported(store, cur) || changedSinceImport(b)) return false;
    // Mit einer eigenen Datenbank gingen ihre Zeilen, Spalten und Ansichten: auch dort darf nichts Eigenes stehen.
    if (isDatabaseContainer(b) && ownsDatabase(store, b)) {
      if (!databaseUntouched(store, b)) return false;
      for (const r of store.children("d:" + b.props!.databaseID!)) if (store.blocks.get(r)?.trashedAt === undefined && !isUnchangedImport(store, r)) return false;
    }
    stack.push(...store.children("b:" + cur));
  }
  return true;
}

const RECORD_ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** Mehr Kennungen sucht ein Durchgang nicht einzeln, er liest dann jeden Block. */
const MAX_NEEDLES = 50;

/** Welche dieser Blöcke (oder etwas in ihnen) nennt etwas, das in Based entstand oder geändert wurde? */
export function ownReferences(store: WorkspaceStore, ids: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  if (ids.size === 0) return out;
  const owner = new Map([...ids].flatMap((id) => [id, ...store.descendants(id)].map((x) => [x.toLowerCase(), id] as const)));
  const named = (record: unknown): string[] => (JSON.stringify(record).match(RECORD_ID) ?? []).flatMap((x) => owner.get(x.toLowerCase()) ?? []);
  store.scanBlocks(owner.size > MAX_NEEDLES ? [] : [...owner.keys()], (b) => {
    if (b.trashedAt !== undefined || owner.has(b.id.toLowerCase())) return;
    const hits = named({ ...b, id: "", parent: "" });
    if (hits.length > 0 && (importFingerprint(b) === undefined || blockChanged(b))) for (const id of hits) out.add(id);
  });
  for (const v of store.views.values()) for (const id of named({ ...v, id: "", blockID: "", databaseID: "" })) out.add(id);
  for (const id of named([store.workspace.favorites, store.workspace.homePageID ?? ""])) out.add(id);
  return out;
}

const markOf = (d: Database | undefined, key: string): string | undefined => { const v = (d as Record<string, unknown> | undefined)?.[key]; return typeof v === "string" ? v : undefined; };
/** Kennung, unter der ein Export diese Datenbank führt, über eine Notion-ID zugeordnet. */
export const databaseSource = (d: Database | undefined) => markOf(d, IMPORT_SOURCE_KEY);
/** Ebenso, aber nur über Titel, Spalten und Zeilen zugeordnet. */
export const databaseGuess = (d: Database | undefined) => markOf(d, IMPORT_GUESS_KEY);

/**
 * Ist die Datenbank in Based über ihre Notion-ID (oder die daraus abgeleitete Kennung) sicher die des Imports? Wurde sie je
 * nur an Titel oder Zeilen erkannt, nie. Ebenso wenig, wenn Based sie zuletzt unter einer anderen Kennung der Quelle sah:
 * dann zeigt dieselbe Seite vielleicht eine andere ihrer Datenquellen.
 */
export function provenByID(store: WorkspaceStore, builder: ImportBuilder, databaseID: string): boolean {
  const next = builder.database(databaseID), old = store.databases.get(databaseID), was = databaseSource(old);
  if (next === undefined || databaseGuess(next) !== undefined || databaseGuess(old) !== undefined) return false;
  return was === undefined || was === databaseID || was === databaseSource(next) || !isDerivedID(databaseID);
}

/** Nennt der Import beweisbar jede Zeile genau dieser Datenbank? */
export const provesRows = (store: WorkspaceStore, builder: ImportBuilder, databaseID: string): boolean => builder.provenLists.has(databaseID) && provenByID(store, builder, databaseID);
/** Ebenso jede Spalte. */
export const provesColumns = (store: WorkspaceStore, builder: ImportBuilder, databaseID: string): boolean => builder.provenColumns.has(databaseID) && provenByID(store, builder, databaseID);

/** Zeilen, die dieser Import wegräumen darf. Vor dem Schreiben gefragt: danach zeigt der Bestand schon die neue Fassung. */
export function rowsToClear(store: WorkspaceStore, builder: ImportBuilder): Set<string> {
  const found = builder.databases.filter((d) => provesRows(store, builder, d.id)).flatMap((d) => {
    // Steht dieselbe Datenbank noch unter einer anderen Kennung in Based, ziehen ihre Zeilen beim Schreiben um.
    const before = store.blocks.get(d.blockID)?.props?.databaseID, was = before === undefined ? undefined : store.databases.get(before);
    const same = before !== undefined && before !== d.id && was?.blockID === d.blockID && databaseGuess(was) === undefined && [undefined, d.id].includes(databaseSource(was)) && builder.database(before) === undefined ? [before] : [];
    return [d.id, ...same].flatMap((id) => store.children("d:" + id));
  }).filter((id) => {
    const b = store.blocks.get(id);
    return b !== undefined && b.trashedAt === undefined && b.props?.isTemplate !== true && !builder.contains(id) && !builder.present.has(id)
      && isUnchangedImport(store, id) && nestedPages(store, id).length === 0;
  });
  const own = ownReferences(store, new Set(found));
  return new Set(found.filter((id) => !own.has(id)));
}

function isShown(store: WorkspaceStore, builder: ImportBuilder, databaseID: string): boolean {
  const blockID = store.databases.get(databaseID)?.blockID ?? "";
  if (builder.contains(blockID)) return true; // schreibt dieser Import gleich
  let b = store.blocks.get(blockID);
  for (let n = 0; b && n < 1000; n++) {
    if (b.trashedAt !== undefined) return false;
    if (b.parent === "w") return true;
    b = store.blocks.get(b.parent.startsWith("d:") ? store.databases.get(b.parent.slice(2))?.blockID ?? "" : b.parent.slice(2));
  }
  return false;
}

/**
 * Der Import führt eine Zeile aus Based ohne ihre Datenbank (einzeln exportiert) oder in einer anderen, deren Zeilen er
 * nicht alle kennt. Dann beweist er nicht, dass sie umgezogen ist: sie behält Ort und Werte.
 */
export function staysInDatabase(store: WorkspaceStore, builder: ImportBuilder, b: Block, existing: Block): boolean {
  if (!existing.parent.startsWith("d:") || b.parent === existing.parent || b.type !== "page") return false;
  return !(b.parent.startsWith("d:") && provesRows(store, builder, b.parent.slice(2))) && isShown(store, builder, existing.parent.slice(2));
}

/** Was unter „Name: Wert“ im Text einer Seite steht: so liest der Import eine Spalte, die dem Export fehlt. */
export function writtenOnPage(store: WorkspaceStore, pageID: string, name: string): string | undefined {
  for (const id of store.children("b:" + pageID)) {
    const b = store.blocks.get(id), line = b?.type === "text" ? plainText(b.text).split("\n").find((l) => l.startsWith(name + ": ")) : undefined;
    if (line !== undefined) return line.slice(name.length + 2);
  }
  return undefined;
}

/**
 * Werte einer Zeile, die in ihrer Datenbank bleibt: die aus Based. Stand ein Wert dort bisher nur als Text auf der Seite und
 * liest der Import ihn jetzt als Spalte, fiele er sonst weg: er kommt in die Spalte gleichen Namens, oder er bleibt Text (`lines`).
 */
export function valuesInPlace(store: WorkspaceStore, builder: ImportBuilder, b: Block, existing: Block): { values: Record<string, PropertyValue>; lines: [string, string][] } {
  const values = structuredClone(existing.values ?? {}), lines: [string, string][] = [];
  const from = b.parent.startsWith("d:") ? builder.database(b.parent.slice(2)) : undefined, to = store.databases.get(existing.parent.slice(2));
  for (const p of from?.properties ?? []) {
    const v = b.values?.[p.id], text = v === undefined || p.type === "title" ? undefined : writtenOnPage(store, existing.id, p.name);
    if (v === undefined || text === undefined) continue;
    const own = to?.properties.find((x) => x.name === p.name && x.type !== "title");
    const fits = own && values[own.id] === undefined ? convertShown(store, v, p, own.type, structuredClone(own.options ?? []), () => "") : undefined;
    if (own && fits?.value && fits.added.length === 0) values[own.id] = fits.value; else lines.push([p.name, text]);
  }
  return { values, lines };
}

/** Werte einer Zeile in Based, zu denen der Import nichts sagt: die Spalte fehlt ihm, oder er nennt sie für diese Zeile nicht. */
export function unnamedValues(builder: ImportBuilder, b: Block, existing: Block | undefined): Record<string, PropertyValue> {
  const d = b.parent.startsWith("d:") && existing?.parent === b.parent ? builder.database(b.parent.slice(2)) : undefined;
  if (!d || !existing?.values) return {};
  const columns = new Set(d.properties.map((p) => p.id)), open = builder.unnamed.get(b.id);
  return Object.fromEntries(Object.entries(existing.values).filter(([id]) => b.values?.[id] === undefined && (!columns.has(id) || open?.has(id) === true)));
}
