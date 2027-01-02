// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zeilen eines Exports den Zeilen in Based zuordnen (GitHub #622). Eine Zeile, die nur in der CSV-Datei steht, hat keine
// Notion-ID; ihre Kennung ist aus Titel oder Platz abgeleitet. Kommt später ihre Seite dazu, fehlt sie oder stehen die
// Zeilen anders, ist es trotzdem dieselbe Zeile: der Import nimmt dann die Kennung, unter der sie schon in Based steht.
// Im Zweifel nie zusammenführen: erst die Kennung, dann der genaue Titel, den die Zeile beim letzten Import hatte. Was
// danach mehrdeutig ist, bleibt in Based stehen, die Zeile der Quelle kommt als neue dazu, und der Bericht zählt beides.
import { canonicalStringify } from "../json.js";
import type { Block, Database, PropertyValue } from "../model/records.js";
import { plainText } from "../richtext.js";
import { convertValue } from "../store/conversion.js";
import type { WorkspaceStore } from "../store/store.js";
import type { ImportBuilderWire } from "./builder.js";
import { contentFingerprint, derivedID, IMPORT_FINGERPRINT_KEY, IMPORT_SOURCE_KEY, importFingerprint, isDerivedID } from "./importids.js";
import { renameImport } from "./reimport-adopt.js";
import { blockChanged, importedSchema, unchangedInside } from "./reimport-merge.js";
import { exactTitle, groupBy, uniquePairs } from "./row-titles.js";

/** Notion-ID der Seite, deren Inhalt eine Zeile mit abgeleiteter Kennung bekommen hat. */
const sourceOf = (b: Block): string | undefined => { const v = (b as unknown as Record<string, unknown>)[IMPORT_SOURCE_KEY]; return typeof v === "string" ? v : undefined; };
const titleOf = (b: Block): string => exactTitle(plainText(b.text));
const valuesKey = (b: Block): string => canonicalStringify(b.values ?? {});

/**
 * Zeilen der Quelle, mit Werten in den Spaltentypen des letzten Imports. Den Typ einer CSV-Spalte errät der Import aus ihren
 * Werten: eine Zeile mehr, und aus einer Auswahl wird Text. Verglichen werden muss trotzdem derselbe Wert.
 */
function inStoredTypes(store: WorkspaceStore, next: Database, old: Database, rows: readonly Block[]): Block[] {
  const before = new Map((importedSchema(old)?.properties ?? old.properties).map((p) => [p.id, p]));
  const changed = next.properties.flatMap((p) => { const was = before.get(p.id); return was && was.type !== p.type ? [[p, was] as const] : []; });
  if (changed.length === 0) return [...rows];
  return rows.map((row) => {
    const converted = changed.flatMap(([p, was]) => {
      const v = row.values?.[p.id];
      if (v === undefined) return [];
      const { value, added } = convertValue(store, v, p, was.type, structuredClone(was.options ?? []), () => "");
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
  /** Über Titel und Werte zugeordnet, davon über den vereinfachten Titel. */
  byTitle: number;
  simplified: number;
  /** Zeilen in Based, die zu keiner der gleichnamigen sicher gehören (sie bleiben). */
  unsure: string[];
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

/** Steht in beiden ein Wert derselben Spalte und ist er verschieden? Beziehungen und Dateien kennt die CSV nur als Text. */
const contradicts = (row: Block, old: Block): boolean => Object.entries(row.values ?? {}).some(([k, v]) => {
  const was = old.values?.[k];
  return was !== undefined && !("relation" in (was as object)) && !("files" in (was as object)) && canonicalStringify(was) !== canonicalStringify(v);
});

/** Zeile der Quelle, als die eine Zeile in Based zuletzt importiert wurde: Titel und, wenn beweisbar, ihre Werte. */
interface Origin { title: string; values?: string }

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
function originsOf(stored: readonly Block[], rows: readonly Block[], labels: ReadonlyMap<string, string>): Map<Block, Origin> {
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
    if (!blockChanged(old)) { out.set(old, { title: label ?? now, values: valuesKey(old) }); continue; }
    const test = (row: Block, title: string): Origin | undefined => (proven(old, row.text, row.values) ? { title, values: valuesKey(row) } : undefined);
    const among = (title: string) => { for (const row of variants(title)) { const hit = test(row, title); if (hit) return hit; } return undefined; };
    const renamed = (row: Block): Origin | undefined => (proven(old, row.text, old.values) ? { title: titleOf(row), values: valuesKey(old) } : test(row, titleOf(row)));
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

function planRows(store: WorkspaceStore, next: Database, origin: string, source: readonly Block[], complete: ReadonlySet<string>, plan: Plan) {
  const dbID = next.id, rows = inStoredTypes(store, next, store.databases.get(dbID)!, source), asRead = new Map(source.map((r) => [r.id, r]));
  const stored = importedRows(store, dbID);
  const open = new Map(stored.map((b) => [b.id, b]));
  const titleCount = new Map([...groupBy(rows, titleOf)].map(([t, l]) => [t, l.length])), oldCount = new Map([...groupBy(stored, titleOf)].map(([t, l]) => [t, l.length]));
  const labels = labelled(origin, rows, (id) => store.blocks.has(id));
  const hasPage = (b: Block) => complete.has("b:" + b.id);
  const left = new Set(rows);
  const join = (row: Block, old: Block) => {
    left.delete(row);
    open.delete(old.id);
    const paged = !isDerivedID(old.id) || sourceOf(old) !== undefined || store.children("b:" + old.id).length > 0;
    if (hasPage(row)) { if (row.id !== old.id && !isDerivedID(row.id)) plan.rows.set(row.id, { ...asRead.get(row.id)!, [IMPORT_SOURCE_KEY]: row.id }); }
    else if (paged) plan.rows.set(row.id, overExisting(asRead.get(row.id)!, old));
    if (row.id !== old.id) plan.ids.set(row.id, old.id);
  };

  // 1. Notions eigene Kennung, auch die gemerkte.
  const bySource = new Map(stored.flatMap((b) => { const s = sourceOf(b); return s === undefined ? [] : [[s, b] as const]; }));
  for (const row of rows) {
    if (isDerivedID(row.id)) continue;
    const old = bySource.get(row.id) ?? open.get(row.id);
    if (old && open.has(old.id)) join(row, old);
  }

  // 2. Der genaue Titel; bei mehreren entscheiden die Werte. Eine Zeile mit Seite nimmt nur eine, die noch keine hat.
  const pageless = (b: Block) => sourceOf(b) === undefined && store.children("b:" + b.id).every((c) => importFingerprint(store.blocks.get(c)!) === undefined);
  // Eine Seite ohne Notion-ID hat selbst nur eine abgeleitete Kennung: dann ist ihr früherer Inhalt kein Gegenbeweis.
  const unnamed = (row: Block, old: Block) => isDerivedID(row.id) && isDerivedID(old.id) && sourceOf(old) === undefined;
  const fits = (row: Block, old: Block) => !hasPage(row) || pageless(old) || unnamed(row, old);
  // Ohne gleiche Werte reicht der Titel nur, wenn nichts unter eine fremde Zeile geraten kann: was in Based geändert ist,
  // bleibt dann für sich, und eine Zeile ohne Seite bekommt nicht den Text einer anderen.
  const changed = (old: Block) => !unchangedInside(store, old.id);
  // Ausnahme: gibt es den Titel auf beiden Seiten nur einmal, ist es dieselbe Zeile, die nur aus der gezeigten Ansicht fiel.
  const only = (row: Block, old: Block) => titleCount.get(titleOf(row)) === 1 && oldCount.get(titleOf(old)) === 1;
  const enough = (row: Block, old: Block) => fits(row, old) && !changed(old) && (hasPage(row) || pageless(old) || !contradicts(row, old) || only(row, old));
  const pair = (row: Block, old: Block) => {
    // Steht die Seite schon woanders, zieht sie nur um, wenn sonst Geändertes verloren ginge.
    const page = hasPage(row) ? store.blocks.get(row.id) : undefined;
    if (page && page.trashedAt === undefined && (!blockChanged(old) || blockChanged(page))) { left.delete(row); open.delete(old.id); return; }
    if (row.id !== old.id) plan.byTitle += 1;
    join(row, old);
    // Die geänderte Zeile bleibt, wie sie ist. Liest der Import ihre Spalten jetzt als anderen Typ, merkt sie sich die Werte
    // der Quelle in diesem, sonst wäre beim nächsten Mal nicht mehr zu beweisen, welche Zeile sie ist.
    const read = asRead.get(row.id)!;
    if (read !== row && blockChanged(old) && origins.get(old)?.values === valuesKey(row)) {
      const mark = contentFingerprint({ ...old, ...(read.text !== undefined ? { text: read.text } : {}), values: read.values ?? {} } as Block);
      plan.rows.set(row.id, { ...(plan.rows.get(row.id) ?? read), [IMPORT_FINGERPRINT_KEY]: mark } as Block);
    }
  };
  const origins = originsOf([...open.values()], [...left], labels);
  const olds = groupBy(open.values(), (b) => origins.get(b)!.title);
  for (const [title, same] of groupBy(left, titleOf)) {
    const there = olds.get(title);
    if (there) for (const old of pairSameTitle(same, there, origins, { hasPage, pageless, changed, fits, enough, pair })) { plan.unsure.push(old.id); open.delete(old.id); }
  }

  // 3. Titel, die Notion in Seite und CSV verschieden schreibt: nur eindeutig, und nur zwischen Seite und CSV.
  const title = (b: Block) => origins.get(b)?.title ?? titleOf(b);
  for (const [row, old] of uniquePairs(rows, stored, left, new Set(open.values()), (b) => plainText(b.text), title)) {
    if (hasPage(row) === !pageless(old) || !enough(row, old)) continue;
    plan.simplified += 1;
    pair(row, old);
  }

  // 4. Die übrigen sind neu. Steht unter ihrer Kennung schon eine andere Zeile, bekommen sie eine eigene.
  const claimed = new Set(plan.ids.values()), used = new Set([...rows.map((r) => r.id), ...claimed]), here = new Set(stored.map((b) => b.id));
  for (const row of left) {
    if (!isDerivedID(row.id)) continue;
    const old = store.blocks.get(row.id);
    const free = !old || (!here.has(old.id) && (pageless(old) || hasPage(row)) && !contradicts(row, old) && (labels.get(row.id) ?? titleOf(old)) === titleOf(row));
    if (free && !claimed.has(row.id)) continue;
    let id = row.id;
    do id = derivedID(id, "row", titleOf(row)); while (store.blocks.has(id) || used.has(id));
    used.add(id);
    plan.ids.set(row.id, id);
  }
}

interface Rules {
  hasPage: (row: Block) => boolean;
  /** Trägt noch keinen Inhalt einer Notion-Seite. */
  pageless: (old: Block) => boolean;
  /** In Based geändert, sie selbst oder ihr Inhalt. */
  changed: (old: Block) => boolean;
  fits: (row: Block, old: Block) => boolean;
  /** Genügt der gleiche Titel, obwohl die Werte verschieden sind? */
  enough: (row: Block, old: Block) => boolean;
  pair: (row: Block, old: Block) => void;
}

/** Zeilen gleichen Titels zuordnen; zurück kommen die aus Based, von denen offen bleibt, ob die Quelle sie noch nennt. */
function pairSameTitle(rows: readonly Block[], olds: readonly Block[], origins: ReadonlyMap<Block, Origin>, { hasPage, pageless, changed, fits, enough, pair }: Rules): Block[] {
  const openRows = new Set(rows), openOlds = new Set(olds);
  const take = (row: Block, old: Block) => { openRows.delete(row); openOlds.delete(old); pair(row, old); };
  // Dieselben Werte wie beim letzten Import: erst unter derselben Kennung, dann in der Reihenfolge der Quelle.
  const byID = new Map(rows.map((r) => [r.id, r]));
  for (const old of olds) { const row = byID.get(old.id); if (row && origins.get(old)!.values === valuesKey(row) && fits(row, old)) take(row, old); }
  const byValues = groupBy(openRows, valuesKey);
  // Unveränderte zuerst: die Geänderte bleibt notfalls stehen.
  for (const old of [...openOlds].sort((a, b) => Number(blockChanged(a)) - Number(blockChanged(b)))) {
    const list = byValues.get(origins.get(old)!.values ?? "");
    const at = list?.findIndex((row) => fits(row, old)) ?? -1;
    if (at >= 0) take(list!.splice(at, 1)[0]!, old);
  }
  // Unverändertes folgt ohnehin der Quelle: welche der gleichnamigen es wird, macht keinen Unterschied.
  const free = { page: [...openRows].filter(hasPage), bare: [...openRows].filter((r) => !hasPage(r)) };
  for (const old of [...openOlds]) for (const list of [free.bare, free.page]) {
    const row = list[0];
    if (row && openOlds.has(old) && enough(row, old)) take(list.shift()!, old);
  }
  // Eine Zeile mit Notion-Seite ist nur offen, wenn die Quelle ihren Titel auch ohne Seite nennt: sonst trennt sie die Kennung.
  const bare = !rows.every(hasPage);
  return [...openOlds].filter((b) => (pageless(b) ? changed(b) : bare));
}

const rowsText = (n: number) => `${n} row${n === 1 ? "" : "s"}`;

/** Zeilen je Datenbank eines Imports. */
export const rowsByDatabase = (w: ImportBuilderWire): Map<string, Block[]> => groupBy(w.blocks.filter((b) => b.parent.startsWith("d:") && b.props?.isTemplate !== true), (b) => b.parent.slice(2));

/**
 * Schreibt die Zeilen eines Imports auf die Kennungen um, unter denen sie schon in Based stehen. `origins`: Kennungen der
 * Datenbanken (gleiche Reihenfolge), aus denen der Import die Kennungen seiner Zeilen abgeleitet hat.
 */
export function adoptRows(store: WorkspaceStore, w: ImportBuilderWire, origins: readonly string[]): ImportBuilderWire {
  const rows = rowsByDatabase(w), complete = new Set(w.complete);
  const plan: Plan = { ids: new Map(), rows: new Map(), byTitle: 0, simplified: 0, unsure: [] };
  w.databases.forEach((d, i) => { if (store.databases.has(d.id)) planRows(store, d, origins[i] ?? d.id, rows.get(d.id) ?? [], complete, plan); });
  if (plan.byTitle === 0 && plan.ids.size === 0 && plan.rows.size === 0 && plan.unsure.length === 0) return w;
  const sources = new Map([...plan.rows].flatMap(([id, b]) => { const s = sourceOf(b); return s === undefined ? [] : [[plan.ids.get(id) ?? id, s] as const]; }));
  const out = renameImport({ ...w, blocks: w.blocks.map((b) => plan.rows.get(b.id) ?? b) }, plan.ids);
  const lines: string[] = [], places = { ...out.places };
  if (plan.byTitle > 0) lines.push(`Recognized ${rowsText(plan.byTitle)} without a Notion ID by title and values${plan.simplified > 0 ? ` (${plan.simplified} of them written differently in the page and the CSV file)` : ""}.`);
  if (plan.unsure.length > 0) {
    const line = `${rowsText(plan.unsure.length)} in Based can’t be told apart from others with the same title: nothing was merged, and they were kept next to the rows of the source.`;
    lines.push(line);
    places[line] = plan.unsure.slice(0, 50).map((id) => ({ kind: "block", id, title: "" }));
  }
  return {
    ...out, warnings: [...out.warnings, ...lines], places, present: [...(out.present ?? []), ...plan.unsure],
    blocks: out.blocks.map((b) => { const s = sources.get(b.id); return s === undefined ? b : { ...b, [IMPORT_SOURCE_KEY]: s }; }),
  };
}
