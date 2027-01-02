// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Reimport-Schutz für Datenbanken und Ansichten (Ergänzung zu BSD-32, das nur Blöcke kennt). Regeln: was in Based
// dazukam oder geändert wurde, gewinnt; was seit dem letzten Import unverändert ist, folgt der Quelle; was importiert,
// unverändert und aus der Quelle verschwunden ist, geht. Dafür merkt sich der Import, was er geschrieben hat – drei
// optionale Zusatzfelder (docs/data-format.md). Fehlen sie, bleibt im Zweifel die Fassung in Based.
import { canonicalEqual, canonicalStringify } from "../json.js";
import type { Block, Database, DatabaseView, PropertySchema, PropertyValue } from "../model/records.js";
import { READ_ONLY_TYPES } from "../query/display.js";
import { keyBetween } from "../sortkeys.js";
import { forgetProperty, uniquePropertyName } from "../store/database-ops.js";
import { keyOf, type Tx, type WorkspaceStore } from "../store/store.js";
import type { ImportBuilder } from "./builder.js";
import { databaseSource, provesColumns, provesRows, unnamedValues } from "./reimport-clear.js";
import { notionPropertyID } from "./notion-api/mapper.js";
import { columnFromName } from "./notion-offline/description.js";
import { IMPORT_TEMPLATES_KEY, type ImportedTemplates } from "./import-origin.js";
import { contentFingerprint, derivedID, IMPORT_FINGERPRINT_KEY, IMPORT_GUESS_KEY, IMPORT_SOURCE_KEY, importFingerprint, versionHash } from "./importids.js";
import { convertShown, lostText, shownText, unitOf } from "./shown-value.js";

/** An der Datenbank: Titel, Beschreibung, Sperre und Spalten, wie sie der letzte Import aus der Quelle kannte. */
export const IMPORT_SCHEMA_KEY = "importedSchema";
/** Am Block der Datenbank: Ansichten des letzten Imports (`ids` = `viewIDs` der Quelle, `sortKeys` auch der Widgets). */
export const IMPORT_VIEWS_KEY = "importViews";

type Fields = Record<string, unknown>;
type Option = NonNullable<PropertySchema["options"]>[number];
type Schema = Fields & { properties: PropertySchema[] };
interface ViewMarks { ids?: string[]; sortKeys: Record<string, string> }

const utf8 = new TextEncoder();
const same = (a: unknown, b: unknown) => canonicalEqual(a ?? null, b ?? null);
const payload = (v: unknown): [string, unknown] | undefined => {
  const e = typeof v === "object" && v !== null ? Object.entries(v)[0] : undefined;
  return e && [e[0], (e[1] as { _0?: unknown } | undefined)?._0];
};
/** Optionen, die ein Zellwert nennt. */
function optionsIn(v: PropertyValue): string[] {
  const p = payload(v);
  if (p?.[0] === "select" || p?.[0] === "status") return [p[1] as string];
  return p?.[0] === "multiSelect" ? (p[1] as string[]) : [];
}
export const isDatabaseContainer = (b: Block) => b.type === "databaseInline" || b.type === "databasePage";

// MARK: Merkfelder lesen

/** Hash dessen, was jemand an einer Ansicht einstellen kann. Zeiten, Stempel und Platz (`sortKey`) zählen nicht. */
export function viewFingerprint(v: DatabaseView): string {
  const { createdAt: _c, updatedAt: _u, stamp: _s, sortKey: _k, [IMPORT_FINGERPRINT_KEY]: _f, ...rest } = v as DatabaseView & Fields;
  return versionHash(utf8.encode(canonicalStringify(rest)));
}
const markOf = (v: DatabaseView) => { const f = (v as Fields)[IMPORT_FINGERPRINT_KEY]; return typeof f === "string" ? f : undefined; };
const marked = (v: DatabaseView, fingerprint = viewFingerprint(v)): DatabaseView => ({ ...v, [IMPORT_FINGERPRINT_KEY]: fingerprint });

/** Eine Änderung des Imports selbst an einer Ansicht: war sie unverändert, gilt sie danach weiter als unverändert. */
export const rewriteView = (before: DatabaseView, after: DatabaseView): DatabaseView => (markOf(before) === viewFingerprint(before) ? marked(after) : after);

function viewMarks(b: Block | undefined): ViewMarks | undefined {
  const m = b === undefined ? undefined : ((b as Fields)[IMPORT_VIEWS_KEY] as ViewMarks | undefined);
  return typeof m === "object" && m !== null && typeof m.sortKeys === "object" && m.sortKeys !== null ? m : undefined;
}

/** Fingerabdruck eines Blocks; am Block einer Datenbank mit der Ansichten-Liste der Quelle statt der gemischten. */
export function importedBlockFingerprint(b: Block): string {
  const m = isDatabaseContainer(b) ? viewMarks(b) : undefined;
  if (m === undefined) return contentFingerprint(b);
  const props: Fields = { ...b.props };
  if (m.ids === undefined) delete props.viewIDs; else props.viewIDs = m.ids;
  return contentFingerprint({ ...b, props } as Block);
}

/** Wie `changedSinceImport`; eigene Ansichten allein machen den Block einer Datenbank nicht zu einem geänderten. */
export function blockChanged(b: Block): boolean {
  const f = importFingerprint(b);
  return f !== undefined && f !== importedBlockFingerprint(b);
}

/** Spalten, Titel und Ansichten einer Datenbank stehen noch so da, wie der letzte Import sie schrieb. Ohne Merkfelder: nein. */
export function databaseUntouched(store: WorkspaceStore, container: Block): boolean {
  const d = store.databases.get(container.props?.databaseID ?? "");
  const s = d && importedSchema(d);
  if (!d || !s || !same(schemaOf(d), s)) return false;
  for (const v of store.views.values()) if (v.blockID === container.id && markOf(v) !== viewFingerprint(v)) return false;
  return true;
}

// MARK: Spalten

/** Was außerhalb des Schemas auf Spalten und Optionen angewiesen ist. */
interface Usage {
  /** Spalten mit Werten in Zeilen, die in Based geändert oder angelegt wurden (und deshalb bleiben). */
  props: Set<string>;
  options: Set<string>;
  /** Gibt es solche geänderten importierten Zeilen? */
  changedRows: boolean;
  /** Kennungen, die eigene oder geänderte Ansichten nennen. */
  views: Set<string>;
  /** Optionen in Zeilen, die dieser Import schreibt. */
  source: Set<string>;
  /** Ginge ein Wert einer Zeile, die bleibt, in diesem Typ verloren? */
  loses(was: PropertySchema, next: PropertySchema): boolean;
  /** Ginge ein Wert der Quelle im Typ verloren, den die Spalte in Based hat? */
  sourceLoses(source: PropertySchema, next: PropertySchema): boolean;
  /** Bleibt ein Wert dieser Spalte stehen, den ein unvollständiger Export nicht nennt? */
  keeps(propertyID: string): boolean;
}

/** Sagt ein Wert in der neuen Spalte noch dasselbe? „Plan“ wird als Kästchen zu „No“, „7“ in einer Spalte für Dollar zu „$7“. */
function survives(store: WorkspaceStore, v: PropertyValue, was: PropertySchema, next: PropertySchema): boolean {
  const { type } = next, options = structuredClone(was.options ?? []), { value } = convertShown(store, v, was, type, options, (name) => name);
  if (value === null) return shownText(v, was) === "";
  if (payload(v)?.[0] === "relation") return true;
  const text = shownText(v, was);
  if (type === "url" && !/^https?:\/\//i.test(text)) return false;
  if (type === "email" && !text.includes("@")) return false;
  if (unitOf(next) !== unitOf(was) && type === "number") return false;
  return shownText(value, { ...was, type, options } as PropertySchema) === text;
}

const ownFields = new Set(["id", "blockID", "createdAt", "updatedAt", "stamp", "templateIDs", "defaultTemplateID", "nextUniqueID", "properties", "legacyProperties", IMPORT_SCHEMA_KEY, IMPORT_TEMPLATES_KEY, IMPORT_SOURCE_KEY, IMPORT_GUESS_KEY]);
const schemaOf = (d: Database): Schema => ({ ...Object.fromEntries(Object.entries(d).filter(([k]) => !ownFields.has(k))), properties: d.properties });
/** Was der letzte Import von dieser Datenbank kannte. */
export function importedSchema(d: Database): Schema | undefined {
  const s = (d as Fields)[IMPORT_SCHEMA_KEY] as Schema | undefined;
  return typeof s === "object" && s !== null && Array.isArray(s.properties) ? s : undefined;
}

/** Eigene Reihenfolge gewinnt, sonst die der Quelle; was nur die andere Seite kennt, kommt hinter seinen Vorgänger. */
function mergeOrder(base: string[] | undefined, local: string[], source: string[], keep: ReadonlySet<string>): string[] {
  const common = base && new Set(base.filter((id) => local.includes(id)));
  const moved = !common || !same(base.filter((id) => common.has(id)), local.filter((id) => common.has(id)));
  const [lead, other] = moved ? [local, source] : [source, local];
  const out = lead.filter((id) => keep.has(id));
  const placed = new Set(out);
  let at = 0;
  for (const id of other) {
    if (placed.has(id)) { at = out.indexOf(id) + 1; continue; }
    if (!keep.has(id)) continue;
    out.splice(at, 0, id);
    placed.add(id);
    at += 1;
  }
  return out;
}

/** Felder einzeln abgleichen. Ohne `base` bleibt, was in Based steht; Fehlendes ergänzt die Quelle. */
function mergeFields<T extends object>(base: T | undefined, local: T, source: T, skip: ReadonlySet<string>): T {
  const b = base as Fields | undefined, l = local as Fields, s = source as Fields, out: Fields = {};
  for (const k of new Set([...Object.keys(s), ...Object.keys(l)])) {
    if (skip.has(k)) continue;
    const v = b ? (same(l[k], b[k]) ? s[k] : l[k]) : l[k] ?? s[k];
    if (v !== undefined) out[k] = v;
  }
  return out as T;
}

const NONE: ReadonlySet<string> = new Set();
const LISTS: ReadonlySet<string> = new Set(["options", "statusGroups"]);
/** Passt zu jedem Typ: geht bei einem Typwechsel mit und sagt nichts darüber, ob jemand den Typ gewählt hat. */
const ANY_TYPE: ReadonlySet<string> = new Set(["id", "name", "description", "autofill", "hideByDefault"]);
/** Wie ein Wert aussieht. Auch das ist keine Wahl des Typs (GitHub #1066). */
const DISPLAY: ReadonlySet<string> = new Set(["numberFormat", "dateFormat"]);
const optionKey = (propertyID: string, optionID: string) => propertyID + "\u001f" + optionID;

function mergeOptions(pid: string, base: Option[] | undefined, local: Option[], source: Option[], use: Usage): Option[] {
  const b = new Map(base?.map((o) => [o.id, o])), l = new Map(local.map((o) => [o.id, o])), s = new Map(source.map((o) => [o.id, o]));
  const out = new Map<string, Option>();
  for (const o of source) {
    const mine = l.get(o.id);
    if (mine) out.set(o.id, mergeFields(b.get(o.id), mine, o, NONE));
    // In Based gelöscht – außer eine Zeile der Quelle trägt sie noch.
    else if (!b.has(o.id) || use.source.has(optionKey(pid, o.id))) out.set(o.id, o);
  }
  for (const o of local) {
    if (s.has(o.id)) continue;
    const was = b.get(o.id);
    if (was === undefined || !same(was, o) || use.options.has(optionKey(pid, o.id)) || use.views.has(o.id)) out.set(o.id, o);
  }
  return mergeOrder(base?.map((o) => o.id), local.map((o) => o.id), source.map((o) => o.id), new Set(out.keys())).map((id) => out.get(id)!);
}

/** Statusgruppen: eigene Einteilung gewinnt; jede Option steht danach in genau einer Gruppe. */
function mergeGroups(base: PropertySchema | undefined, local: PropertySchema, source: PropertySchema, options: Option[]): PropertySchema["statusGroups"] {
  const mine = local.statusGroups, theirs = source.statusGroups;
  if (!mine?.length || (base && same(mine, base.statusGroups) && same(options, source.options))) return theirs ?? mine;
  const out = structuredClone(base && same(mine, base.statusGroups) && theirs?.length ? theirs : mine);
  const open = new Set(options.map((o) => o.id));
  for (const g of out) g.optionIDs = g.optionIDs.filter((id) => open.delete(id));
  for (const id of open) {
    const home = theirs?.find((g) => g.optionIDs.includes(id)) ?? mine.find((g) => g.optionIDs.includes(id));
    (out.find((g) => g.id === home?.id) ?? out.find((g) => g.name === home?.name) ?? out[0]!).optionIDs.push(id);
  }
  return out;
}

const only = (p: PropertySchema, keys: ReadonlySet<string>): Fields => Object.fromEntries(Object.entries(p).filter(([k]) => keys.has(k)));
const without = (p: PropertySchema, ...keys: ReadonlySet<string>[]): Fields => Object.fromEntries(Object.entries(p).filter(([k]) => !keys.some((s) => s.has(k))));
/** Hat jemand den Typ dieser Spalte (oder was ihn ausmacht: Formel, Ziel einer Relation …) in Based gewählt? */
const choseType = (base: PropertySchema, local: PropertySchema): boolean => local.type !== base.type || !same(without(local, ANY_TYPE, LISTS, DISPLAY), without(base, ANY_TYPE, LISTS, DISPLAY));
/** Derselbe Typ wie beim Import, aber ein eigenes Zahlen- oder Datumsformat? */
const choseFormat = (base: PropertySchema, local: PropertySchema): boolean => !choseType(base, local) && !same(only(local, DISPLAY), only(base, DISPLAY));
/** Die Spalte `column` als Merkstand: was zu jedem Typ passt, steht dort wie in der Quelle `p`, Eigenes bleibt so als eigenes erkennbar. */
const asSource = (column: PropertySchema, p: PropertySchema): PropertySchema => structuredClone({ ...without(column, ANY_TYPE), ...only(p, ANY_TYPE) }) as PropertySchema;

function mergeProperty(base: PropertySchema | undefined, local: PropertySchema, source: PropertySchema, use: Usage): PropertySchema {
  const rest = (p: PropertySchema) => without(p, ANY_TYPE, LISTS);
  const named = mergeFields(base && only(base, ANY_TYPE), only(local, ANY_TYPE), only(source, ANY_TYPE), NONE);
  const text = (): PropertySchema => ({ id: local.id, name: local.name, type: "text" }) as PropertySchema;
  let whole: PropertySchema | undefined;
  if (local.type !== source.type) {
    // Zwei Typen: der eigene gewinnt, wenn er in Based gewählt wurde oder ein Wert, der bleibt, nicht in den neuen passt. Ohne Merkfeld zeigt nur
    // eine geänderte Zeile, dass jemand umgestellt haben kann (dabei werden die Werte umgewandelt).
    // Passt auch die Quelle nicht in den alten, wird es Text: der nimmt beide auf.
    const own = base ? choseType(base, local) : use.changedRows || use.props.has(source.id);
    const fits = (p: PropertySchema): boolean => !use.sourceLoses(source, p);
    // Ein eigenes Format hält den Typ nur, solange jeder Wert der Quelle hineinpasst (GitHub #1066). Seine Einheit zählt dabei
    // nicht: „5“ als „$5“ zu zeigen, war der Wunsch. Was die Quelle berechnet, hat hier keine Werte, die passen könnten.
    const { numberFormat: _unit, ...unitless } = local;
    const ownFormat = base !== undefined && choseFormat(base, local) && !READ_ONLY_TYPES.has(source.type) && fits(unitless as PropertySchema);
    whole = own || ownFormat ? local : !use.loses(local, source) ? source : fits(local) ? local : text();
  } else if (local.type === "number" && unitOf(local) !== unitOf(source) && !(base ? choseType(base, local) || choseFormat(base, local) : use.changedRows) && use.keeps(local.id)) {
    // Der Teil zeigt nur „7“, in Based steht „$5“: eine gemeinsame Einheit gibt es nicht.
    whole = text();
  }
  if (whole) return { ...structuredClone(without(whole, ANY_TYPE)), ...named } as PropertySchema;
  const out = { ...mergeFields(base && rest(base), rest(local), rest(source), NONE), ...named } as PropertySchema;
  if (local.options || source.options) {
    out.options = mergeOptions(source.id, base?.options ?? (base && []), local.options ?? [], source.options ?? [], use);
    const groups = mergeGroups(base, local, source, out.options);
    if (groups) out.statusGroups = groups;
  }
  return out;
}

export interface KeptCount { views: number; columns: number; settings: number }
const emptyCount = (): KeptCount => ({ views: 0, columns: 0, settings: 0 });
export const keptTotal = (c: KeptCount) => c.views + c.columns + c.settings;
export function keptText(c: KeptCount): string {
  const parts = ([["view", c.views], ["column", c.columns], ["database setting", c.settings]] as const).filter(([, n]) => n > 0).map(([what, n]) => `${n} ${what}${n === 1 ? "" : "s"}`);
  return parts.length > 2 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]!}` : parts.join(" and ");
}

/** Spalte, deren eigenes Zahlen- oder Datumsformat mit dem Typ gegangen ist. */
export interface LostFormat { id: string; databaseID: string; name: string; from: string; to: string }
/** Wert der Quelle, der nicht (ganz) in den Typ passt, den seine Spalte in Based hat. */
export interface LostValue { row: string; column: string; text: string }

interface DatabaseMerge {
  data: Database;
  /** Spalten der Quelle, die in Based gelöscht sind. */
  deleted: Set<string>;
  /** Spalten mit anderem Typ als in der Quelle: ID → Spalte der Quelle. */
  retyped: Map<string, PropertySchema>;
  /** Spalten, deren Typ jetzt der Quelle folgt: ID → Spalte, wie sie in Based war. */
  followed: Map<string, PropertySchema>;
  lostFormats: LostFormat[];
  /** Vorlagen der Quelle, die in Based gelöscht sind. */
  droppedTemplates: string[];
}

function templateMarks(d: Database | undefined): ImportedTemplates | undefined {
  const m = d === undefined ? undefined : ((d as Fields)[IMPORT_TEMPLATES_KEY] as ImportedTemplates | undefined);
  return typeof m === "object" && m !== null && Array.isArray(m.ids) ? m : undefined;
}

/**
 * Vorlagen: eigene bleiben, neue aus der Quelle kommen dahinter, in Based gelöschte kommen nicht zurück. Die Standardvorlage
 * folgt der Quelle, bis jemand in Based eine andere (oder keine) wählt. Nennt die Quelle diesmal keine Vorlagen, bleibt alles.
 */
function mergeTemplates(data: Database, old: Database | undefined, trashed: (id: string) => boolean): string[] {
  const now = templateMarks(data), base = templateMarks(old);
  if (!old) return [];
  const local = old.templateIDs ?? [];
  const isDropped = (id: string) => trashed(id) || (base?.ids.includes(id) === true && !local.includes(id));
  const dropped = (now?.ids ?? []).filter(isDropped);
  const ids = [...local, ...(now?.ids ?? []).filter((id) => !local.includes(id) && !isDropped(id))];
  const chosen = base?.default === undefined ? old.defaultTemplateID !== undefined : old.defaultTemplateID !== (base.default ?? undefined);
  const known = now?.default !== undefined;
  const standard = chosen || !known ? old.defaultTemplateID : now.default ?? undefined;
  if (ids.length > 0 || old.templateIDs !== undefined) data.templateIDs = ids; else delete data.templateIDs;
  if (standard !== undefined && !dropped.includes(standard)) data.defaultTemplateID = standard; else delete data.defaultTemplateID;
  const keep = known ? now.default : base?.default;
  const marks: ImportedTemplates | undefined = now || base ? { ids: [...new Set([...(base?.ids ?? []), ...(now?.ids ?? [])])], ...(keep !== undefined ? { default: keep } : {}) } : undefined;
  if (marks) (data as Fields)[IMPORT_TEMPLATES_KEY] = marks;
  return dropped;
}

function mergeDatabase(src: Database, old: Database | undefined, trashed: (id: string) => boolean, use: () => Usage, changed: KeptCount, added: KeptCount,
  /** Nennt die Quelle alle Spalten und Optionen? Sonst heißt eine fehlende nicht, dass es sie nicht mehr gibt. */
  allColumns: boolean): DatabaseMerge {
  const data = structuredClone(src);
  const deleted = new Set<string>(), retyped = new Map<string, PropertySchema>(), followed = new Map<string, PropertySchema>();
  const lostFormats: LostFormat[] = [];
  const marks = structuredClone(schemaOf(src));
  if (old) {
    const base = importedSchema(old);
    const mine = schemaOf(old), theirs = schemaOf(src), top = new Set(["properties"]);
    const fields = mergeFields<object>(base, mine, theirs, top) as Fields;
    for (const k of Object.keys(theirs)) if (!top.has(k)) delete (data as Fields)[k];
    Object.assign(data, structuredClone(fields));
    for (const k of new Set([...Object.keys(mine), ...Object.keys(theirs)])) if (!top.has(k) && mine[k] !== undefined && same(fields[k], mine[k]) && !same(mine[k], theirs[k])) changed.settings += 1;

    const b = new Map(base?.properties.map((p) => [p.id, p])), l = new Map(old.properties.map((p) => [p.id, p])), s = new Set(src.properties.map((p) => p.id));
    const out = new Map<string, PropertySchema>();
    for (const p of src.properties) {
      const own = l.get(p.id), was = b.get(p.id);
      if (own === undefined) {
        if (was !== undefined && p.type !== "title") deleted.add(p.id); else out.set(p.id, structuredClone(p));
        continue;
      }
      const m = same(own, p) ? structuredClone(p) : mergeProperty(was, own, p, use());
      if (m.type !== p.type) {
        retyped.set(p.id, p);
        // Diesen Typ hat der Import gewählt, nicht jemand in Based: beim nächsten Mal gilt er wieder als seiner. Blieb der alte, zählt
        // die Spalte, wie der Import sie kannte: ein eigenes Format bleibt so als eigenes erkennbar.
        if (was !== undefined && !choseType(was, own)) marks.properties = marks.properties.map((x) => (x.id === p.id ? asSource(m.type === own.type ? was : m, p) : x));
      }
      if (m.type !== own.type) followed.set(p.id, structuredClone(own));
      if (was !== undefined && m.type !== own.type && choseFormat(was, own)) lostFormats.push({ id: p.id, databaseID: src.id, name: m.name, from: own.type, to: m.type });
      else if (!same(own, was) && !same(m, p)) changed.columns += 1;
      out.set(p.id, m);
    }
    const hasTitle = src.properties.some((p) => p.type === "title");
    const needed = new Set(old.properties.filter((p) => !same(p, b.get(p.id))).flatMap((p) => p.rollup?.relationPropertyID ?? []));
    for (const p of old.properties) {
      if (s.has(p.id) || (p.type === "title" && hasTitle)) continue;
      const was = b.get(p.id);
      const untouched = was !== undefined && same(was, p);
      if (untouched && allColumns && !needed.has(p.id) && !use().props.has(p.id) && !use().views.has(p.id)) continue;
      if (was === undefined) added.columns += 1; else if (!untouched || allColumns) changed.columns += 1;
      out.set(p.id, structuredClone(p));
    }
    // Eine Spalte der Quelle heißt nie wie eine, die nur Based kennt: Formeln finden Spalten über den Namen.
    const localOnly = { ...data, properties: [...out.values()].filter((p) => !s.has(p.id)) };
    for (const p of out.values()) if (s.has(p.id) && l.get(p.id)?.name !== p.name) p.name = uniquePropertyName(p.name, localOnly);
    data.properties = mergeOrder(base?.properties.map((p) => p.id), old.properties.map((p) => p.id), src.properties.map((p) => p.id), new Set(out.keys())).map((id) => out.get(id)!);

    // Nummern sind nie doppelt: ein Teilabgleich kennt nur einen Teil der Zeilen.
    if (old.nextUniqueID !== undefined) data.nextUniqueID = Math.max(old.nextUniqueID, src.nextUniqueID ?? 0);
    data.createdAt = old.createdAt;
    if (![IMPORT_SOURCE_KEY, IMPORT_GUESS_KEY].some((k) => (data as Fields)[k] !== undefined)) {
      for (const k of [IMPORT_SOURCE_KEY, IMPORT_GUESS_KEY]) { const v = (old as Fields)[k]; if (v !== undefined) (data as Fields)[k] = v; }
    }
  }
  // In Based gelöscht und diesmal auch nicht in der Quelle: gemerkt bleibt die Spalte, sonst käme sie später zurück. Ebenso eine,
  // die der Export nur ausblendet: sie ist weiter die der Quelle, keine eigene.
  for (const p of old ? importedSchema(old)?.properties ?? [] : []) {
    if (p.type !== "title" && (!allColumns || !old!.properties.some((x) => x.id === p.id)) && !marks.properties.some((x) => x.id === p.id)) marks.properties.push(structuredClone(p));
  }
  (data as Fields)[IMPORT_SCHEMA_KEY] = marks;
  return { data, deleted, retyped, followed, lostFormats, droppedTemplates: mergeTemplates(data, old, trashed) };
}

// MARK: Ansichten

/** Ansichten eines Datenbank-Blocks abgleichen; Ergebnis: seine `viewIDs`. */
function mergeViews(tx: Tx, container: Block, existing: Block | undefined, source: readonly DatabaseView[], stored: readonly DatabaseView[], changed: KeptCount, added: KeptCount): string[] {
  const base = viewMarks(existing);
  const src = new Map(source.map((v) => [v.id, v]));
  const local = new Map(stored.filter((v) => { const s = src.get(v.id); return s === undefined || s.databaseID === v.databaseID; }).map((v) => [v.id, v]));
  const own = new Set<string>();
  for (const v of local.values()) {
    const f = markOf(v), s = src.get(v.id);
    if (f !== undefined ? f !== viewFingerprint(v) : s === undefined || viewFingerprint(v) !== viewFingerprint(s)) own.add(v.id);
  }
  // Ein Dashboard mit eigenem oder geändertem Widget bleibt als Ganzes: seine Anordnung nennt die Widgets.
  const keep = new Set(own);
  for (const id of own) { const d = local.get(id)!.widgetOf; if (d !== undefined && local.has(d)) keep.add(d); }
  for (const v of local.values()) if (v.widgetOf !== undefined && keep.has(v.widgetOf) && src.get(v.id)?.widgetOf !== v.widgetOf) keep.add(v.id);

  // In Based gelöschte Ansichten kommen nicht zurück – außer es bliebe keine übrig.
  const isTab = (v: DatabaseView) => v.widgetOf === undefined;
  const wasDeleted = (id: string) => existing !== undefined && base?.sortKeys[id] !== undefined && !local.has(id);
  const some = source.some((v) => isTab(v) && !wasDeleted(v.id)) || [...keep].some((id) => isTab(local.get(id)!));
  const gone = (id: string) => some && wasDeleted(id);
  const skip = (v: DatabaseView) => !local.has(v.id) && (gone(v.id) || (v.widgetOf !== undefined && (keep.has(v.widgetOf) || gone(v.widgetOf))));

  // Platz: verschobene Ansichten bleiben, wo sie sind; kein Schlüssel kommt zweimal vor.
  const taken = new Set<string>();
  const stays = (v: DatabaseView, s: DatabaseView) => base?.sortKeys[v.id] === undefined || base.sortKeys[v.id] !== v.sortKey || base.sortKeys[v.id] === s.sortKey;
  for (const v of local.values()) if (isTab(v) && (keep.has(v.id) || (src.has(v.id) && stays(v, src.get(v.id)!)))) taken.add(v.sortKey);
  const placeFor = (s: DatabaseView): string => {
    const v = local.get(s.id);
    if (v && stays(v, s)) return v.sortKey;
    const last = [...taken].reduce<string | undefined>((a, k) => (a === undefined || k > a ? k : a), undefined);
    const k = taken.has(s.sortKey) ? keyBetween(last, undefined) : s.sortKey;
    taken.add(k);
    return k;
  };

  const tabs: string[] = [];
  for (const s of source) {
    if (skip(s)) continue;
    const v = local.get(s.id);
    if (isTab(v && keep.has(v.id) ? v : s)) tabs.push(s.id);
    if (v && keep.has(v.id)) {
      if (own.has(v.id)) changed.views += 1;
      // Ohne Merkfeld: den Stand der Quelle merken, damit die Ansicht auch künftig als geändert gilt.
      if (markOf(v) === undefined) tx.put({ kind: "view", data: marked(v, viewFingerprint(s)) });
      continue;
    }
    tx.put({ kind: "view", data: marked({ ...structuredClone(s), sortKey: isTab(s) ? placeFor(s) : s.sortKey }) });
  }
  for (const v of local.values()) {
    if (src.has(v.id)) continue;
    if (!keep.has(v.id)) { tx.remove(keyOf("view", v.id)); continue; }
    if (own.has(v.id)) (markOf(v) === undefined ? added : changed).views += 1;
    if (isTab(v)) tabs.push(v.id);
  }
  const listed = new Set(tabs), order = (existing?.props?.viewIDs ?? []).filter((id) => listed.has(id) && !src.has(id));
  const ids = container.props?.viewIDs ?? [];
  return [...new Set([...ids.filter((id) => listed.has(id)), ...order, ...tabs])];
}

// MARK: Neue Kennung derselben Datenbank

/** Kennungen in Text-Feldern ersetzen; Namen und Formeln bleiben. */
function renumber<T>(v: T, ids: ReadonlyMap<string, string>, key?: string): T {
  if (key === "name" || key === "description" || key === "formula" || key === "caption") return v;
  if (typeof v === "string") return (ids.get(v) ?? v) as T;
  if (Array.isArray(v)) return v.map((x) => renumber(x as unknown, ids)) as T;
  if (typeof v !== "object" || v === null) return v;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [key === "calculations" ? ids.get(k) ?? k : k, renumber(x as unknown, ids, k)])) as T;
}

/**
 * Neue Kennungen für Bestehendes. Der ganze Block: HTML-Export und API geben derselben Datenbank verschiedene Kennungen;
 * zeigt er jetzt auf die andere, zieht der Bestand vorher um, Spalten und Optionen über ihren Namen. Einzelne Spalten: der
 * Import ohne Token bildet die Kennung aus dem Namen, solange die Beschreibung Notions eigene nicht nennt. Eigene Zeilen,
 * Ansichten und Verweise ziehen mit. Danach gilt der gewöhnliche Abgleich.
 */
function adoptRenumbered(store: WorkspaceStore, tx: Tx, builder: ImportBuilder, stays: (b: Block) => boolean, kept: ReadonlySet<string>) {
  for (const b of builder.blocks) {
    if (!isDatabaseContainer(b) || kept.has(b.id)) continue;
    const from = store.blocks.get(b.id)?.props?.databaseID, next = builder.database(b.props?.databaseID ?? "");
    const old = from === undefined ? undefined : store.databases.get(from);
    if (from === undefined || !old || !next || next.id === from || old.blockID !== b.id || builder.database(from) !== undefined) continue;
    adopt(store, tx, builder, stays, old, next, (p, was, x) => (p.type === "title" ? x.type === "title" : x.type !== "title" && x.name === was.name));
  }
  for (const next of builder.databases) {
    const old = store.databases.get(next.id);
    if (!old) continue;
    const base = importedSchema(old), named = (name: string) => notionPropertyID(next.id, columnFromName(name));
    // Nur zwischen einer Kennung aus dem Namen und Notions eigener, und nur, wenn der Wert in die neue Spalte passt.
    adopt(store, tx, builder, stays, old, next, (p, was, x) => (x.type === was.type || x.type === "formula" || x.type === "rollup")
      && (p.id === named(x.name) || (x.id === named(x.name) && was.name === x.name && base?.properties.some((q) => q.id === p.id) === true)));
  }
}

/** Zeile und ihr ganzer Inhalt stehen so da, wie ein Import sie schrieb. */
export const unchangedInside = (store: WorkspaceStore, id: string): boolean => [id, ...store.descendants(id)].every((x) => { const b = store.blocks.get(x); return b === undefined || (importFingerprint(b) !== undefined && !blockChanged(b)); });

function adopt(store: WorkspaceStore, tx: Tx, builder: ImportBuilder, stays: (b: Block) => boolean, old: Database, next: Database,
  match: (p: PropertySchema, was: PropertySchema, x: PropertySchema) => boolean) {
  const from = old.id, base = importedSchema(old), ids = new Map<string, string>();
  // Auch in Based Gelöschtes bekommt die neue Kennung, sonst käme es unter ihr zurück.
  const all = [...old.properties, ...(base?.properties ?? []).filter((p) => !old.properties.some((x) => x.id === p.id))];
  const known = new Set(all.map((p) => p.id)), free = new Set(next.properties.filter((p) => !known.has(p.id)).map((p) => p.id));
  const options = new Map<string, Map<string, string>>();
  for (const p of all) {
    const was = base?.properties.find((x) => x.id === p.id) ?? p;
    const to = next.properties.find((x) => x.id === p.id) ?? next.properties.find((x) => free.has(x.id) && match(p, was, x));
    if (!to) continue;
    free.delete(to.id);
    if (to.id !== p.id) ids.set(p.id, to.id);
    const own = new Map<string, string>(), had = [...(p.options ?? []), ...(was.options ?? []).filter((o) => !p.options?.some((x) => x.id === o.id))];
    const left = new Set((to.options ?? []).map((o) => o.id).filter((id) => !had.some((o) => o.id === id)));
    for (const o of had) {
      if (to.options?.some((x) => x.id === o.id)) continue;
      const imported = was.options?.find((x) => x.id === o.id);
      if (to.id === p.id && (base === undefined || imported === undefined)) continue; // eigene Option gleichen Namens
      const name = (imported ?? o).name, hit = to.options?.find((x) => x.name === name && left.has(x.id));
      if (hit) { left.delete(hit.id); own.set(o.id, hit.id); ids.set(o.id, hit.id); }
    }
    if (to.id !== p.id) for (const g of p.statusGroups ?? []) { const hit = to.statusGroups?.find((x) => x.name === g.name); if (hit) ids.set(g.id, hit.id); }
    options.set(p.id, own);
  }
  if (from === next.id) {
    if (ids.size === 0) return;
    tx.put({ kind: "database", data: renumber(old, ids) });
  } else {
    ids.set(from, next.id);
    const moved = { ...renumber(old, ids), blockID: next.blockID, title: old.title, id: next.id };
    // Sah Based sie zuletzt unter einer anderen Kennung, kann es eine andere Datenquelle derselben Seite sein: nicht bewiesen.
    const was = databaseSource(moved);
    if (was !== undefined && was !== next.id) { delete (moved as Fields)[IMPORT_SOURCE_KEY]; (moved as Fields)[IMPORT_GUESS_KEY] = was; }
    tx.remove(keyOf("database", from));
    if (next.blockID === old.blockID || !store.databases.has(next.id)) tx.put({ kind: "database", data: moved });
  }
  // Relationen und Rollups anderer Datenbanken
  for (const d of [...store.databases.values()]) {
    if (d.id === next.id || !d.properties.some((p) => p.relation?.databaseID === from)) continue;
    const mark = importedSchema(d);
    tx.put({ kind: "database", data: { ...d, properties: renumber(d.properties, ids), ...(mark ? { [IMPORT_SCHEMA_KEY]: { ...mark, properties: renumber(mark.properties, ids) } } : {}) } });
  }
  const rewriteBlock = (id: string, f: (x: Block) => void) => tx.update(id, (x) => {
    const was = importFingerprint(x) !== undefined && !blockChanged(x);
    f(x);
    if (was) (x as Fields)[IMPORT_FINGERPRINT_KEY] = importedBlockFingerprint(x);
  });
  for (const v of [...store.views.values()]) {
    if (v.databaseID !== from) continue;
    tx.put({ kind: "view", data: rewriteView(v, { ...renumber(v, ids), id: v.id }) });
    if (from !== next.id && store.blocks.get(v.blockID)?.props?.databaseID === from) rewriteBlock(v.blockID, (x) => { x.props = { ...x.props, databaseID: next.id }; });
  }
  for (const id of [...store.children("d:" + from)]) {
    const row = store.blocks.get(id);
    if (!row || (builder.contains(id) && !stays(row))) continue; // schreibt der Import gleich neu
    rewriteBlock(id, (x) => {
      x.parent = "d:" + next.id;
      if (!x.values) return;
      x.values = Object.fromEntries(Object.entries(x.values).map(([pid, v]) => {
        const p = payload(v), map = options.get(pid);
        const to = p && map && optionsIn(v).length > 0 ? { [p[0]]: { _0: Array.isArray(p[1]) ? (p[1] as string[]).map((o) => map.get(o) ?? o) : map.get(p[1] as string) ?? p[1] } } as PropertyValue : v;
        return [ids.get(pid) ?? pid, to];
      }));
    });
  }
}

// MARK: Alles zusammen

export interface DatabaseReimport {
  /** Vor dem Schreiben eines Blocks: Ansichten-Liste und Merkfeld am Datenbank-Block; an der Zeile gelöschte Spalten und Werte, die die Quelle nicht nennt. */
  prepare(b: Block, existing?: Block): void;
  /** Der Block einer Datenbank bleibt, wie er in Based steht – nur die Liste seiner Ansichten wird nachgeführt. */
  keepContainer(id: string): void;
  /** Nach dem Schreiben: Werte der Zeilen in den Typ umwandeln, den ihre Spalte jetzt hat. */
  convertRows(written: readonly string[]): void;
  /** Vorlagen aus der Quelle, die in Based gelöscht sind und es bleiben. */
  droppedTemplates: ReadonlySet<string>;
  changed: KeptCount;
  added: KeptCount;
  lostFormats: readonly LostFormat[];
  /** Steht erst nach `convertRows` fest. */
  lostValues: readonly LostValue[];
}

/**
 * Tabellen in Based, an deren Stelle dieser Import eine andere Datenbank zeigt (früher als eigene gelesene Ansicht, oder eine
 * neue Quelle). Nur wenn der Import jede ihrer Zeilen selbst über deren Kennung führt und an der Tabelle nichts Eigenes ist,
 * tritt die andere an ihre Stelle. Sonst bleibt sie, wie sie ist: gleiche Titel und Werte beweisen nicht, dass es dieselben sind.
 */
export function keptTables(store: WorkspaceStore, builder: ImportBuilder): Set<string> {
  return new Set(builder.blocks.flatMap((b) => {
    const block = isDatabaseContainer(b) ? store.blocks.get(b.id) : undefined, from = block?.props?.databaseID, next = builder.database(b.props?.databaseID ?? "");
    const old = from === undefined ? undefined : store.databases.get(from);
    if (!block || !old || !next || next.id === old.id || next.blockID === b.id || old.blockID !== b.id || builder.database(old.id) !== undefined) return [];
    const replaced = databaseUntouched(store, block) && store.children("d:" + old.id).every((id) => store.blocks.get(id)?.trashedAt !== undefined || builder.contains(id));
    return replaced ? [] : [b.id];
  }));
}

/** Schreibt Datenbanken und Ansichten eines Imports, abgeglichen mit dem Bestand. Die Blöcke schreibt `commitImport`. */
export function reimportDatabases(store: WorkspaceStore, tx: Tx, builder: ImportBuilder, /** Zeilen, die danach weggeräumt werden */ clear: ReadonlySet<string>, /** `keptTables` */ keptBlocks: ReadonlySet<string>): DatabaseReimport {
  /** Bleibt diese vorhandene Zeile, wie sie in Based steht? */
  const stays = (b: Block) => b.trashedAt === undefined && (importFingerprint(b) === undefined ? !builder.contains(b.id) : blockChanged(b));
  adoptRenumbered(store, tx, builder, stays, keptBlocks);

  const rows = new Map<string, Block[]>();
  for (const b of builder.blocks) if (b.parent.startsWith("d:")) { const k = b.parent.slice(2), l = rows.get(k); if (l) l.push(b); else rows.set(k, [b]); }
  const usage = (id: string): Usage => {
    const u: Usage = { props: new Set(), options: new Set(), changedRows: false, views: new Set(), source: new Set(), loses: (was, next) => kept.some((v) => v[was.id] !== undefined && !survives(store, v[was.id]!, was, next)),
      sourceLoses: (source, next) => (rows.get(id) ?? []).some((b) => b.values?.[source.id] !== undefined && !survives(store, b.values[source.id]!, source, next)),
      keeps: (pid) => !provesRows(store, builder, id) && kept.some((v) => v[pid] !== undefined) };
    const kept: Record<string, PropertyValue>[] = [];
    const written = new Set<string>();
    for (const rid of store.children("d:" + id)) {
      const b = store.blocks.get(rid), next = builder.block(rid);
      if (!b || clear.has(rid)) continue;
      // Ohne Änderung bleibt eine Zeile ganz, die der Import nicht führt, und sonst jeder Wert, den er nicht nennt.
      const values = stays(b) || !next || next.parent !== b.parent ? b.values ?? {} : unnamedValues(builder, next, b);
      if (stays(b)) written.add(rid);
      kept.push(values);
      if (stays(b) && importFingerprint(b) !== undefined) u.changedRows = true;
      for (const [pid, v] of Object.entries(values)) { u.props.add(pid); for (const o of optionsIn(v)) u.options.add(optionKey(pid, o)); }
    }
    for (const b of rows.get(id) ?? []) if (!written.has(b.id)) for (const [pid, v] of Object.entries(b.values ?? {})) for (const o of optionsIn(v)) u.source.add(optionKey(pid, o));
    const collect = (v: unknown) => {
      if (typeof v === "string") u.views.add(v);
      else if (typeof v === "object" && v !== null) for (const x of Object.values(v)) collect(x);
    };
    for (const v of store.views.values()) {
      if (v.databaseID !== id || markOf(v) === viewFingerprint(v)) continue;
      const { properties: _p, name: _n, ...rest } = v;
      collect(rest);
      for (const k of Object.keys(v.calculations ?? {})) u.views.add(k);
    }
    return u;
  };

  const changed = emptyCount(), added = emptyCount();
  const merges = new Map<string, DatabaseMerge>();
  for (const src of builder.databases) {
    let u: Usage | undefined;
    const m = mergeDatabase(src, store.databases.get(src.id), (id) => store.blocks.get(id)?.trashedAt !== undefined, () => (u ??= usage(src.id)), changed, added, provesColumns(store, builder, src.id));
    merges.set(src.id, m);
    tx.put({ kind: "database", data: m.data });
  }

  const stored = new Map<string, DatabaseView[]>(), incoming = new Map<string, DatabaseView[]>();
  const group = (to: Map<string, DatabaseView[]>, v: DatabaseView) => { const l = to.get(v.blockID); if (l) l.push(v); else to.set(v.blockID, [v]); };
  for (const v of store.views.values()) group(stored, v);
  for (const v of builder.views) {
    if (keptBlocks.has(v.blockID)) continue;
    const gone = merges.get(v.databaseID)?.deleted;
    const c = gone?.size ? structuredClone(v) : v;
    for (const id of gone ?? []) forgetProperty(c, id);
    group(incoming, c);
  }
  const containers = new Map<string, { viewIDs: string[]; marks: ViewMarks }>();
  for (const b of builder.blocks) {
    if (!isDatabaseContainer(b) || keptBlocks.has(b.id)) continue;
    const source = incoming.get(b.id) ?? [];
    incoming.delete(b.id);
    const marks: ViewMarks = { sortKeys: Object.fromEntries(source.map((v) => [v.id, v.sortKey])) };
    // Wie bei den Spalten: eine gelöschte Ansicht bleibt gemerkt, auch wenn die Quelle sie diesmal nicht nennt.
    const mine = new Set((stored.get(b.id) ?? []).map((v) => v.id));
    for (const [id, k] of Object.entries(viewMarks(store.blocks.get(b.id))?.sortKeys ?? {})) if (!mine.has(id)) marks.sortKeys[id] ??= k;
    if (b.props?.viewIDs !== undefined) marks.ids = [...b.props.viewIDs];
    containers.set(b.id, { viewIDs: mergeViews(tx, b, store.blocks.get(b.id), source, stored.get(b.id) ?? [], changed, added), marks });
  }
  // Ansichten ohne Block in diesem Import
  for (const l of incoming.values()) for (const v of l) tx.put({ kind: "view", data: marked(structuredClone(v)) });

  const setViews = (b: Block) => {
    const c = containers.get(b.id);
    if (!c) return;
    if (c.marks.ids !== undefined || c.viewIDs.length > 0 || b.props?.viewIDs !== undefined) b.props = { ...b.props, viewIDs: c.viewIDs };
    (b as Fields)[IMPORT_VIEWS_KEY] = c.marks;
  };
  const keptValues = new Map<string, ReadonlySet<string>>(), lostValues: LostValue[] = [];
  return {
    changed, added, lostValues,
    lostFormats: [...merges.values()].flatMap((m) => m.lostFormats),
    droppedTemplates: new Set([...merges.values()].flatMap((m) => m.droppedTemplates)),
    prepare(b, existing) {
      setViews(b);
      const merged = b.parent.startsWith("d:") ? merges.get(b.parent.slice(2))?.data : undefined;
      const kept = merged ? Object.entries(unnamedValues(builder, b, existing)).filter(([id]) => merged.properties.some((p) => p.id === id)) : [];
      if (kept.length > 0) { b.values = { ...b.values, ...Object.fromEntries(kept) }; keptValues.set(b.id, new Set(kept.map(([id]) => id))); }
      const gone = b.parent.startsWith("d:") ? merges.get(b.parent.slice(2))?.deleted : undefined;
      if (gone?.size && b.values) for (const id of gone) delete b.values[id];
    },
    keepContainer(id) { if (containers.has(id)) tx.update(id, setViews); },
    convertRows(written) {
      const done = new Set(written);
      for (const [id, m] of merges) {
        if (m.retyped.size === 0 && m.followed.size === 0) continue;
        const db = structuredClone(m.data);
        const convert = (rid: string, pid: string, was: PropertySchema) => {
          const row = store.blocks.get(rid), v = row?.values?.[pid], p = db.properties.find((x) => x.id === pid);
          if (!row || v === undefined || !p) return;
          const options = p.options ?? [], untouched = importFingerprint(row) !== undefined && !blockChanged(row);
          const { value, added: fresh } = convertShown(store, v, was, p.type, options, (name) => derivedID(id, pid, "converted", name));
          if (fresh.length > 0) { p.options = options; p.statusGroups?.[0]?.optionIDs.push(...fresh); }
          const lost = lostText(store, v, was, value, { ...p, options });
          if (lost !== undefined) lostValues.push({ row: rid, column: p.name, text: lost });
          tx.update(rid, (b) => {
            if (value === null) delete b.values![pid]; else b.values![pid] = value;
            if (untouched && !done.has(rid)) (b as Fields)[IMPORT_FINGERPRINT_KEY] = importedBlockFingerprint(b);
          });
        };
        for (const [pid, was] of m.retyped) for (const { id: rid } of rows.get(id) ?? []) if (done.has(rid) && !keptValues.get(rid)?.has(pid)) convert(rid, pid, was);
        // Zeilen, die bleiben, wie sie in Based stehen: ihr Wert muss zum neuen Typ der Spalte passen, sonst wäre er unsichtbar.
        // Dazu gehört eine, die der Import anderswo führt und die hier Ort und Werte behält (`staysInDatabase`).
        const theirs = new Set((rows.get(id) ?? []).map((b) => b.id));
        for (const [pid, was] of m.followed) for (const rid of [...store.children("d:" + id)]) if (!done.has(rid) || !theirs.has(rid) || keptValues.get(rid)?.has(pid)) convert(rid, pid, was);
        if (!same(db, m.data)) tx.put({ kind: "database", data: db });
      }
    },
  };
}
