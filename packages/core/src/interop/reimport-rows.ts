// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zeilen eines Exports den Zeilen in Based zuordnen (GitHub #622). Eine Zeile, die nur in der CSV-Datei steht, hat keine
// Notion-ID; ihre Kennung ist aus Titel oder Platz abgeleitet. Kommt später ihre Seite dazu, fehlt sie oder stehen die
// Zeilen anders, ist es trotzdem dieselbe Zeile: der Import nimmt dann die Kennung, unter der sie schon in Based steht.
// Wann zwei dieselben sind, sagt `identity.ts`. Was danach offen ist, bleibt in Based stehen, die Zeile der Quelle kommt als
// neue dazu, und der Bericht zählt beides.
import { canonicalStringify } from "../json.js";
import type { Block, Database, PropertyValue } from "../model/records.js";
import { plainText } from "../richtext.js";
import type { WorkspaceStore } from "../store/store.js";
import type { ImportBuilderWire, RowHead } from "./builder.js";
import { contentFingerprint, derivedID, IMPORT_FINGERPRINT_KEY, IMPORT_SOURCE_KEY, importFingerprint, isDerivedID } from "./importids.js";
import { identify, type Proof } from "./identity.js";
import { writtenOnPage } from "./reimport-clear.js";
import { onlyOnce, renameImport } from "./reimport-adopt.js";
import { blockChanged, importedSchema, unchangedInside } from "./reimport-merge.js";
import { exactTitle, groupBy, sameHeading } from "./row-titles.js";
import { differs, valueKey, written } from "./same-value.js";
import { convertShown, shownText } from "./shown-value.js";

/** Notion-ID der Seite, deren Inhalt eine Zeile mit abgeleiteter Kennung bekommen hat. */
const sourceOf = (b: Block): string | undefined => { const v = (b as unknown as Record<string, unknown>)[IMPORT_SOURCE_KEY]; return typeof v === "string" ? v : undefined; };
const titleOf = (b: Block): string => exactTitle(plainText(b.text));
/** Werte als Schlüssel. Eine Datei bekommt bei jedem Import eine neue Kennung: es zählen Name, Art und Größe. */
const keyOfValues = (values: Block["values"]): string => canonicalStringify(Object.fromEntries(Object.entries(values ?? {}).map(([id, v]) => {
  const files = (v as { files?: { _0?: unknown } }).files?._0;
  return [id, Array.isArray(files) ? files.map((f: { asset?: object }) => (f.asset ? { ...f, asset: { ...f.asset, id: "" } } : f)) : v];
})));
const valuesKey = (b: Block): string => keyOfValues(b.values);

/**
 * Zeilen der Quelle, mit Werten in den Spaltentypen des letzten Imports. Den Typ einer CSV-Spalte errät der Import aus ihren
 * Werten: eine Zeile mehr, und aus einer Auswahl wird Text. Verglichen werden muss trotzdem derselbe Wert.
 */
function inStoredTypes(store: WorkspaceStore, next: Database, old: Database, rows: readonly Block[], stored: readonly Block[]): Block[] {
  const before = new Map([...old.properties, ...(importedSchema(old)?.properties ?? [])].map((p) => [p.id, p]));
  const changed = next.properties.flatMap((p) => { const was = before.get(p.id); return was && was.type !== p.type ? [[p, was] as const] : []; });
  if (changed.length === 0) return [...rows];
  // Steht derselbe Wert schon als Text in Based („01/02/2026“), zählt dessen Schreibweise.
  const spelled = new Map(changed.filter(([, was]) => was.type === "text").map(([p]) => [p.id, new Map(stored.flatMap((b) => {
    const v = b.values?.[p.id], text = v && "text" in v ? shownText(v, undefined) : "", key = valueKey(text, p.type);
    return key === undefined ? [] : [[key, v!] as const];
  }))]));
  return rows.map((row) => {
    const converted = changed.flatMap(([p, was]) => {
      const v = row.values?.[p.id];
      if (v === undefined) return [];
      const key = valueKey(shownText(v, p), p.type), had = key === undefined ? undefined : spelled.get(p.id)?.get(key);
      if (had !== undefined) return [[p.id, had] as const];
      const { value, added } = convertShown(store, v, p, was.type, structuredClone(was.options ?? []), () => "");
      return value === null || added.length > 0 ? [] : [[p.id, value] as const];
    });
    return converted.length === 0 ? row : { ...row, values: { ...row.values, ...Object.fromEntries(converted) } };
  });
}

/** So viele Fingerabdrücke rechnet eine Datenbank höchstens nach; was darüber hinausgeht, gilt als mehrdeutig. */
const MAX_PROOFS = 50_000;

interface Plan {
  ids: Map<string, string>;
  /** Zeile (alte Kennung) → ihr Record mit Ergänzungen aus dem Bestand. */
  rows: Map<string, Block>;
  /** Ohne Notion-ID zugeordnet, je Beweis. */
  found: Record<"values" | "title" | "simplified", number>;
  /** Zeilen in Based, neben denen eine neue gleichen Titels entsteht (sie bleiben). */
  unsure: string[];
  /** Alle Kennungen dieses Imports: eine Zeile, die er selbst führt, bekommt keine andere. */
  own: ReadonlySet<string>;
}

/** Importierte, nicht gelöschte Zeilen einer Datenbank, ohne Vorlagen. */
export const importedRows = (store: WorkspaceStore, dbID: string): Block[] =>
  store.children("d:" + dbID).flatMap((id) => { const b = store.blocks.get(id); return b && b.trashedAt === undefined && b.props?.isTemplate !== true && importFingerprint(b) !== undefined ? [b] : []; });

/** Nur aus der CSV bekannt, in Based aber mit Seite: was die CSV nicht weiß, bleibt. */
function overExisting(row: Block, old: Block): Block {
  const keep = Object.entries(old.values ?? {}).filter(([k, v]) => row.values?.[k] === undefined || "relation" in (v as object) || "files" in (v as object));
  const values: Record<string, PropertyValue> = { ...(row.values ?? {}), ...Object.fromEntries(keep) };
  const { text: _t, props: _p, ...rest } = row, source = sourceOf(old);
  return { ...rest, ...(old.text !== undefined ? { text: old.text } : {}), ...(old.props ? { props: old.props } : {}), values, ...(source !== undefined ? { [IMPORT_SOURCE_KEY]: source } : {}) };
}

/** Trägt keinen Inhalt einer importierten Seite. */
export const isPageless = (store: WorkspaceStore, b: Block): boolean => sourceOf(b) === undefined && store.children("b:" + b.id).every((c) => importFingerprint(store.blocks.get(c)!) === undefined);

/**
 * Notion-ID einer Zeile in Based, soweit sie feststeht. Frühere Fassungen gaben Zeilen ohne Seite zufällige Kennungen: die
 * sehen aus wie die von Notion, beweisen aber nichts. Das kam nur in Datenbanken vor, deren Kennung selbst zufällig ist.
 */
export const notionIDOf = (store: WorkspaceStore, b: Block, databaseID: string): string | undefined =>
  sourceOf(b) ?? (isDerivedID(b.id) || (!isDerivedID(databaseID) && isPageless(store, b)) ? undefined : b.id);

/** Steht in beiden ein Wert derselben Spalte und ist er verschieden? Beziehungen und Dateien kennt die CSV nur als Text. */
const contradicts = (row: Block, known: NonNullable<Block["values"]>): boolean => Object.entries(row.values ?? {}).some(([k, v]) => {
  const was = known[k];
  return was !== undefined && !("relation" in (was as object)) && !("files" in (was as object)) && canonicalStringify(was) !== canonicalStringify(v);
});

/** Zeile der Quelle, als die eine Zeile in Based zuletzt importiert wurde: Titel und, wenn beweisbar, ihre Werte. */
interface Origin { title: string; values?: NonNullable<Block["values"]> }

/** Kennungen, die der HTML-Weg aus Titel und Nummer bildet: Kennung → Titel. */
function labelled(origin: string, rows: readonly Block[], known: (id: string) => boolean): Map<string, string> {
  const out = new Map<string, string>();
  for (const [label, same] of groupBy(rows, (r) => plainText(r.text))) {
    for (const t of new Set([label, label || "Untitled"])) {
      for (let n = 1; ; n++) {
        const id = derivedID(origin, "row", t, String(n));
        if (n > same.length && !known(id)) break;
        out.set(id, exactTitle(label));
      }
    }
  }
  return out;
}

/**
 * Was stand in der Quelle, als diese Zeile importiert wurde? In Based Geändertes verrät es über den Fingerabdruck: passt er
 * mit Titel oder Werten einer Zeile der Quelle wieder, war es diese. Lässt es sich nicht beweisen, gilt der heutige Titel.
 */
function originsOf(stored: readonly Block[], rows: readonly Block[], asRead: ReadonlyMap<string, Block>, labels: ReadonlyMap<string, string>): Map<Block, Origin> {
  const byTitle = groupBy(rows, titleOf), byID = new Map(rows.map((r) => [r.id, r]));
  const taken = new Set(stored.filter((b) => !blockChanged(b)).map(titleOf));
  const distinct = (list: readonly Block[]) => [...new Map(list.map((r) => [valuesKey(r), r])).values()];
  const perTitle = new Map<string, Block[]>();
  const variants = (title: string) => { let l = perTitle.get(title); if (!l) perTitle.set(title, (l = distinct(byTitle.get(title) ?? []))); return l; };
  let proofs = 0;
  const proven = (old: Block, text: Block["text"], values: Block["values"]): boolean => {
    proofs += 1;
    const { text: _t, values: _v, ...rest } = old;
    return proofs <= MAX_PROOFS && contentFingerprint({ ...rest, ...(text !== undefined ? { text } : {}), ...(values !== undefined ? { values } : {}) } as Block) === importFingerprint(old);
  };
  const out = new Map<Block, Origin>();
  for (const old of stored) {
    const now = titleOf(old), label = labels.get(old.id);
    if (!blockChanged(old)) { out.set(old, { title: label ?? now, values: old.values ?? {} }); continue; }
    const test = (row: Block, title: string): Origin | undefined => (proven(old, row.text, row.values) || (asRead.get(row.id) !== row && proven(old, row.text, asRead.get(row.id)?.values)) ? { title, values: row.values ?? {} } : undefined);
    const among = (title: string) => { for (const row of variants(title)) { const hit = test(row, title); if (hit) return hit; } return undefined; };
    const renamed = (row: Block): Origin | undefined => (proven(old, row.text, old.values) ? { title: titleOf(row), values: old.values ?? {} } : test(row, titleOf(row)));
    const same = byID.get(old.id);
    let found = among(label ?? now);
    if (!found && label === undefined) {
      found = same && renamed(same);
      // Titel, die schon eine unveränderte Zeile trägt, zuletzt: eine umbenannte kann trotzdem ihre Namensschwester sein.
      const titles = [...byTitle].filter(([title]) => title !== now);
      for (const [title, list] of [...titles.filter(([t]) => !taken.has(t)), ...titles.filter(([t]) => taken.has(t))]) {
        if (found || proofs > MAX_PROOFS) break;
        found = renamed(list[0]!) ?? among(title);
      }
    }
    out.set(old, found ?? { title: label ?? now });
  }
  return out;
}

/**
 * Alle Werte je Zeile in Based als Schlüssel. Nennt der Export für eine Zeile nicht jede Spalte (ausgeblendet), zählen nur die
 * übrigen, wenn damit auf beiden Seiten genau eine Zeile dieses Titels gemeint ist und sie keinen Inhalt mitbringt: dann gibt
 * es nichts zu vermischen.
 */
function storedKeys(rows: readonly Block[], stored: readonly Block[], origins: ReadonlyMap<Block, Origin>, hidden: (row: Block) => ReadonlySet<string>): Map<Block, string> {
  const keyed = (title: string, values: Block["values"], without?: ReadonlySet<string>) => title + "\u001f" + keyOfValues(Object.fromEntries(Object.entries(values ?? {}).filter(([id]) => !without?.has(id))));
  const known = stored.flatMap((old) => { const { title, values } = origins.get(old)!; return values ? [{ old, title, values }] : []; });
  const keys = new Map(known.map(({ old, values }) => [old, keyOfValues(values)])), exact = new Set(rows.map((r) => keyed(titleOf(r), r.values)));
  for (const some of groupBy(rows.filter((r) => hidden(r).size > 0), (r) => [...hidden(r)].sort().join()).values()) {
    const without = hidden(some[0]!), inBased = groupBy(known, (k) => keyed(k.title, k.values, without)), inExport = groupBy(rows, (r) => keyed(titleOf(r), r.values, without));
    for (const row of some) {
      const key = keyed(titleOf(row), row.values), [hit, more] = inBased.get(key) ?? [];
      if (hit && !more && inExport.get(key)?.length === 1 && !exact.has(keyed(hit.title, hit.values))) keys.set(hit.old, valuesKey(row));
    }
  }
  return keys;
}

function planRows(store: WorkspaceStore, next: Database, origin: string, source: readonly Block[], complete: ReadonlySet<string>, heads: ReadonlyMap<string, RowHead>, shown: ReadonlyMap<string, Block>, unnamed: ReadonlyMap<string, readonly string[]>, plan: Plan) {
  const dbID = next.id, here = importedRows(store, dbID), rows = inStoredTypes(store, next, store.databases.get(dbID)!, source, here), asRead = new Map(source.map((r) => [r.id, r]));
  const mine = new Set(rows.map((r) => r.id));
  // Steht die Zeile aus Based an anderer Stelle selbst in diesem Import, ist sie hier keine andere.
  const elsewhere = (id: string | undefined) => id !== undefined && plan.own.has(id) && !mine.has(id);
  const stored = here.filter((b) => !elsewhere(b.id) && !elsewhere(sourceOf(b)));
  const labels = labelled(origin, rows, (id) => store.blocks.has(id));
  const hasPage = (b: Block) => complete.has("b:" + b.id);
  const pageless = (b: Block) => isPageless(store, b);
  const origins = originsOf(stored, rows, asRead, labels);
  const notionID = (old: Block) => sourceOf(old) ?? (mine.has(old.id) ? old.id : notionIDOf(store, old, dbID));
  const changed = (old: Block) => !unchangedInside(store, old.id);
  const columns = [...(importedSchema(store.databases.get(dbID)!)?.properties ?? []), ...store.databases.get(dbID)!.properties];
  /** Eine Spalte, die dem Export fehlt, steht auf der Seite der Zeile noch als Text: auch sie darf nicht widersprechen. */
  const wasText = next.properties.filter((p) => p.type !== "title" && p.type !== "relation" && p.type !== "files" && !columns.some((x) => x.name === p.name));
  /** Ebenso umgekehrt: fehlte die Spalte beim letzten Mal, steht ihr Wert in Based als Text auf der Seite. */
  const textContradicts = (row: Block, old: Block) => wasText.some((p) => {
    const v = row.values?.[p.id], line = v && writtenOnPage(store, old.id, p.name);
    return line !== undefined && differs(written(line), written(shownText(v!, p)), p.type);
  });
  const headContradicts = (row: Block, old: Block) => textContradicts(row, old) || (heads.get(row.id)?.lines ?? []).some(([name, value]) => {
    const p = columns.find((x) => x.name === name && x.type !== "relation" && x.type !== "files"), v = p && (origins.get(old)!.values ?? old.values)?.[p.id];
    return v !== undefined && differs(value, written(shownText(v, p)), p!.type);
  });
  const named = new Set(next.properties.map((p) => p.id)), absent = columns.map((p) => p.id).filter((id) => !named.has(id)), none = new Set<string>();
  const hidden = new Map(rows.filter((r) => !hasPage(r)).map((r) => [r, new Set([...absent, ...(unnamed.get(r.id) ?? [])])]));
  const keys = storedKeys(rows, stored, origins, (row) => hidden.get(row) ?? none);
  const { pairs, openA, openB } = identify(rows, stored, {
    idA: (row) => (isDerivedID(row.id) ? undefined : row.id),
    idB: (old) => (isDerivedID(old.id) && sourceOf(old) === undefined ? undefined : notionID(old)),
    titleA: (row) => plainText(row.text),
    titleB: (old) => origins.get(old)!.title,
    contradicts: (row, old) => {
      const was = origins.get(old)!.values;
      // Was die Quelle beim letzten Mal nannte, ist nicht mehr zu beweisen: dann muss alles, was sie heute nennt, schon dastehen.
      if (headContradicts(row, old)) return true;
      return was ? contradicts(row, was) : contradicts(row, old.values ?? {}) || Object.keys(row.values ?? {}).some((k) => old.values?.[k] === undefined);
    },
    values: { a: valuesKey, b: (old) => keys.get(old) },
    // Eine Zeile mit Seite nimmt nur eine, die noch keine hat (sonst ersetzte ihr Inhalt einen fremden), und keine, wenn ihre Seite schon in Based steht: dann ist sie diese.
    // Zeigt in Based schon eine Zeile einer anderen Datenbank diese Seite, ist sie jene (`adoptShownPages`).
    allowed: (row, old) => !(shown.has(row.id) && shown.get(row.id) !== old && shown.get(row.id)!.parent !== "d:" + dbID) && (!hasPage(row) || pageless(old) || row.id === old.id)
      && (isDerivedID(row.id) || store.blocks.get(row.id)?.trashedAt !== undefined || !store.blocks.has(row.id)),
    simplified: (row, old) => hasPage(row) === pageless(old) && sameHeading(plainText(row.text), origins.get(old)!.title, [row, old].some((b) => Array.isArray(b.text) && b.text.some((r) => r.mention !== undefined))),
  });

  const count = (by: Proof, row: Block, old: Block) => {
    if (by === "id" || row.id === old.id) return;
    plan.found[by === "title" && valuesKey(row) === keyOfValues(origins.get(old)!.values) ? "values" : by] += 1;
  };
  for (const { a: row, b: old, by } of pairs) {
    const read = asRead.get(row.id)!;
    count(by, row, old);
    if (hasPage(row)) { if (row.id !== old.id && !isDerivedID(row.id)) plan.rows.set(row.id, { ...read, [IMPORT_SOURCE_KEY]: row.id }); }
    else if (!isDerivedID(old.id) || sourceOf(old) !== undefined || store.children("b:" + old.id).length > 0) plan.rows.set(row.id, overExisting(read, old));
    // Die geänderte Zeile bleibt, wie sie ist. Liest der Import ihre Spalten jetzt als anderen Typ, merkt sie sich die Werte
    // der Quelle in diesem, sonst wäre beim nächsten Mal nicht mehr zu beweisen, welche Zeile sie ist.
    const was = origins.get(old)!.values;
    if (by !== "id" && read !== row && blockChanged(old) && was && keyOfValues(was) === valuesKey(row)) {
      const { text: _t, ...rest } = old, mark = contentFingerprint({ ...rest, ...(read.text !== undefined ? { text: read.text } : {}), values: read.values ?? {} } as Block);
      plan.rows.set(row.id, { ...(plan.rows.get(row.id) ?? read), [IMPORT_FINGERPRINT_KEY]: mark } as Block);
    }
    if (row.id !== old.id) plan.ids.set(row.id, old.id);
  }

  // Steht der Titel noch in der Quelle, kann es dieselbe Zeile sein, nur ohne ihre Seite oder mit anderen Werten: was mehr
  // ist als eine unveränderte Zeile der CSV, bleibt dann stehen.
  const listed = new Set(rows.map(titleOf)), withoutPage = new Set(rows.filter((r) => !hasPage(r)).map(titleOf));
  for (const old of openB) if (pageless(old) ? changed(old) && listed.has(origins.get(old)!.title) : withoutPage.has(origins.get(old)!.title)) plan.unsure.push(old.id);

  // Die übrigen sind neu. Steht unter ihrer Kennung schon eine andere Zeile, bekommen sie eine eigene.
  const claimed = new Set(pairs.map(({ b }) => b.id)), used = new Set([...mine, ...claimed]), current = new Set(here.map((b) => b.id));
  for (const row of openA) {
    if (!isDerivedID(row.id)) continue;
    const old = store.blocks.get(row.id);
    const free = !old || (!current.has(old.id) && (pageless(old) || hasPage(row)) && !contradicts(row, old.values ?? {}) && (labels.get(row.id) ?? titleOf(old)) === titleOf(row));
    if (free && !claimed.has(row.id)) continue;
    let id = row.id;
    do id = derivedID(id, "row", titleOf(row)); while (store.blocks.has(id) || used.has(id));
    used.add(id);
    plan.ids.set(row.id, id);
  }
}

const isLive = (store: WorkspaceStore, id: string): boolean => { const b = store.blocks.get(id); return b !== undefined && b.trashedAt === undefined; };

/** Notion-ID der Seite → Zeile in Based, die sie unter einer abgeleiteten Kennung zeigt. */
export const rowsBySource = (store: WorkspaceStore): Map<string, Block> => new Map([...store.blocks.values()].flatMap((b) => {
  const source = b.trashedAt === undefined && b.parent.startsWith("d:") ? sourceOf(b) : undefined;
  return source === undefined ? [] : [[source, b] as const];
}));

/**
 * Die Seite einer Zeile, die in Based unter einer abgeleiteten Kennung steht, kommt allein oder mit einer anderen Datenbank:
 * sie ist trotzdem diese Zeile. Als neue Seite nähme sie ihr die Absätze weg, denn deren Kennungen sind dieselben.
 */
export function adoptShownPages(store: WorkspaceStore, w: ImportBuilderWire): ImportBuilderWire {
  const open = w.blocks.filter((b) => b.type === "page" && !isDerivedID(b.id) && !isLive(store, b.id));
  if (open.length === 0) return w;
  const own = new Set(w.blocks.map((b) => b.id)), shown = rowsBySource(store);
  const ids = new Map(open.flatMap((b) => { const row = shown.get(b.id); return row && !own.has(row.id) ? [[b.id, row.id] as const] : []; }));
  if (ids.size === 0) return w;
  const out = renameImport(w, ids), sources = new Map([...ids].map(([page, row]) => [row, page]));
  return { ...out, blocks: out.blocks.map((b) => (sources.has(b.id) ? { ...b, [IMPORT_SOURCE_KEY]: sources.get(b.id) } : b)) };
}

const rowsText = (n: number) => `${n} row${n === 1 ? "" : "s"}`;

/**
 * Eine Seite, die der Export keiner Tabelle sicher zuordnet, steht in Based schon als Zeile. Nennt deren Tabelle im Export
 * genau eine Zeile dieses Titels ohne Seite und widerspricht kein Wert, ist es diese: sonst stünde sie doppelt da.
 */
export function returnLoosePages(store: WorkspaceStore, w: ImportBuilderWire): ImportBuilderWire {
  const loose = new Set(w.loosePages ?? []);
  if (loose.size === 0) return w;
  const rows = rowsByDatabase(w), complete = new Set(w.complete), pages = new Map(w.blocks.filter((b) => loose.has(b.id) && !b.parent.startsWith("d:")).map((b) => [b.id, b]));
  const back = new Map<string, Block>(), ids = new Map<string, string>();
  for (const d of w.databases) {
    const old = store.databases.get(d.id), stored = old ? importedRows(store, d.id) : [];
    if (!old || !stored.some((b) => pages.has(b.id))) continue;
    const listed = groupBy(inStoredTypes(store, d, old, rows.get(d.id) ?? [], stored), titleOf), read = new Map((rows.get(d.id) ?? []).map((r) => [r.id, r]));
    for (const [title, [was, more]] of groupBy(stored, titleOf)) {
      const page = pages.get(was!.id), [row, another] = listed.get(title) ?? [];
      if (!page || more || !row || another || !isDerivedID(row.id) || complete.has("b:" + row.id) || contradicts(row, was!.values ?? {})) continue;
      back.set(page.id, { ...page, parent: row.parent, sk: row.sk, values: overExisting(read.get(row.id)!, was!).values! });
      ids.set(row.id, page.id);
    }
  }
  if (back.size === 0) return w;
  return renameImport({ ...w, blocks: w.blocks.filter((b) => !ids.has(b.id)).map((b) => back.get(b.id) ?? b), roots: w.roots.filter((id) => !back.has(id)) }, ids);
}

/** Zeilen je Datenbank eines Imports. */
export const rowsByDatabase = (w: ImportBuilderWire): Map<string, Block[]> => groupBy(w.blocks.filter((b) => b.parent.startsWith("d:") && b.props?.isTemplate !== true), (b) => b.parent.slice(2));

/**
 * Schreibt die Zeilen eines Imports auf die Kennungen um, unter denen sie schon in Based stehen. `origins`: Kennungen der
 * Datenbanken (gleiche Reihenfolge), aus denen der Import die Kennungen seiner Zeilen abgeleitet hat.
 */
export function adoptRows(store: WorkspaceStore, w: ImportBuilderWire, origins: readonly string[]): ImportBuilderWire {
  const rows = rowsByDatabase(w), complete = new Set(w.complete), heads = new Map((w.rowHeads ?? []).map((h) => [h.page, h])), shown = rowsBySource(store), unnamed = new Map(w.unnamed ?? []);
  const plan: Plan = { ids: new Map(), rows: new Map(), found: { values: 0, title: 0, simplified: 0 }, unsure: [], own: new Set(w.blocks.map((b) => b.id)) };
  w.databases.forEach((d, i) => { if (store.databases.has(d.id)) planRows(store, d, origins[i] ?? d.id, rows.get(d.id) ?? [], complete, heads, shown, unnamed, plan); });
  // Wer seine Kennung behält, übernimmt auch nichts von der Zeile, die er sonst getroffen hätte.
  const ids = onlyOnce(w, plan.ids);
  for (const id of plan.ids.keys()) if (!ids.has(id)) plan.rows.delete(id);
  const found = plan.found.values + plan.found.title + plan.found.simplified;
  if (found === 0 && ids.size === 0 && plan.rows.size === 0 && plan.unsure.length === 0) return w;
  const sources = new Map([...plan.rows].flatMap(([id, b]) => { const s = sourceOf(b); return s === undefined ? [] : [[ids.get(id) ?? id, s] as const]; }));
  const out = renameImport({ ...w, blocks: w.blocks.map((b) => plan.rows.get(b.id) ?? b) }, ids);
  const lines: string[] = [], places = { ...out.places };
  if (found > 0) lines.push(`Recognized ${rowsText(found)} without a Notion ID: ${[
    ...(plan.found.values > 0 ? [`${plan.found.values} by title and values`] : []),
    ...(plan.found.title > 0 ? [`${plan.found.title} by a title that occurs only once (no value contradicts it)`] : []),
    ...(plan.found.simplified > 0 ? [`${plan.found.simplified} by a title that the page and the CSV file write differently (no value contradicts it)`] : []),
  ].join(", ")}.`);
  if (plan.unsure.length > 0) {
    const line = `${rowsText(plan.unsure.length)} in Based ${plan.unsure.length === 1 ? "has" : "have"} the same title as a row of this export, but nothing proves it is the same one: nothing was merged, both are there.`;
    lines.push(line);
    places[line] = plan.unsure.slice(0, 50).map((id) => ({ kind: "block", id, title: "" }));
  }
  return {
    ...out, warnings: [...out.warnings, ...lines], places, present: [...(out.present ?? []), ...plan.unsure],
    blocks: out.blocks.map((b) => { const s = sources.get(b.id); return s === undefined ? b : { ...b, [IMPORT_SOURCE_KEY]: s }; }),
  };
}
