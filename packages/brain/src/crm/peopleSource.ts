// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Etappe 4b (Plan „Based benutzbar machen“, entschieden von Elijá am 13.12.2026: „Eigene DB verknüpfen“): Personen
// leben in deiner eigenen Datenbank. Du wählst sie und ordnest die Spalten zu (E-Mail, Telefon, Firma, Rolle,
// LinkedIn; der Name ist der Zeilentitel). Based liest diese Zeilen als Personen: Customers, @-Menü, Verlauf,
// person_context, Telefonregister fürs iPhone. Nichts wird kopiert, die Zeilen bleiben, wo du sie pflegst. Die feste
// Liste „People“ des CRM bleibt für Deals, Pipelines und Beziehungen.
//
// Format (additiv, docs/data-format.md): ein Record `peopleSource` unter „w“ mit fester, abgeleiteter Kennung (zwei
// Geräte teilen dieselbe Wahl). `databaseID: ""` heißt: keine eigene Datenbank.
import { derivedID, plainText, rowsOf, type Block, type PropertySchema, type PropertyValue, type WorkspaceStore } from "@based/core";
import { dataOf, putRecord, updateRecord } from "../agents/records.js";

export const PEOPLE_SOURCE_TYPE = "peopleSource";
export const PEOPLE_SOURCE_ID = derivedID("peopleSource", "people");

/** Spalten, die eine Person ausmachen (außer dem Namen = Zeilentitel). */
export const SOURCE_FIELDS = ["email", "phone", "company", "title", "linkedin"] as const;
export type SourceField = (typeof SOURCE_FIELDS)[number];
export type SourceColumns = Partial<Record<SourceField, string>>;

export interface PeopleSourceData {
  v: 1;
  databaseID: string;
  columns: SourceColumns;
  [key: string]: unknown;
}

export interface PeopleSource {
  databaseID: string;
  columns: SourceColumns;
}

/** Die gewählte Datenbank, wenn es sie (noch) gibt. */
export function peopleSource(store: WorkspaceStore): PeopleSource | undefined {
  const d = dataOf<PeopleSourceData>(store.blocks.get(PEOPLE_SOURCE_ID), PEOPLE_SOURCE_TYPE);
  if (!d || typeof d.databaseID !== "string" || !d.databaseID || !store.databases.has(d.databaseID)) return undefined;
  const db = store.databases.get(d.databaseID)!;
  const known = new Set(db.properties.map((p) => p.id));
  const columns: SourceColumns = {};
  for (const f of SOURCE_FIELDS) {
    const id = d.columns?.[f];
    if (typeof id === "string" && known.has(id)) columns[f] = id;
  }
  return { databaseID: d.databaseID, columns };
}

/** Wählen (`undefined` = wieder die feste Liste allein). */
export function setPeopleSource(store: WorkspaceStore, src: PeopleSource | undefined): PeopleSource | undefined {
  const exists = dataOf<PeopleSourceData>(store.blocks.get(PEOPLE_SOURCE_ID), PEOPLE_SOURCE_TYPE) !== undefined;
  const columns: SourceColumns = {};
  for (const f of SOURCE_FIELDS) if (src?.columns[f]) columns[f] = src.columns[f];
  store.transact("People database", (tx) => {
    if (!exists) {
      putRecord(store, tx, PEOPLE_SOURCE_TYPE, PEOPLE_SOURCE_ID, "", { v: 1, databaseID: src?.databaseID ?? "", columns } satisfies PeopleSourceData);
      return;
    }
    updateRecord<PeopleSourceData>(tx, PEOPLE_SOURCE_TYPE, PEOPLE_SOURCE_ID, (d) => { d.databaseID = src?.databaseID ?? ""; d.columns = columns; });
  });
  return peopleSource(store);
}

// wie isRow in customers.ts (kein Import, sonst Kreis)
const isLiveRow = (b: Block | undefined): b is Block => !!b && b.trashedAt === undefined && b.props?.isTemplate !== true;

/** Zeilen der eigenen Datenbank (ohne Papierkorb). */
export function sourceRows(store: WorkspaceStore, src = peopleSource(store)): Block[] {
  return src ? rowsOf(store, src.databaseID).filter(isLiveRow) : [];
}

export const isSourceRow = (b: Block | undefined, src: PeopleSource | undefined): b is Block => !!src && isLiveRow(b) && b.parent === "d:" + src.databaseID;

const val = (v: PropertyValue | undefined, kind: string): unknown => (v as Record<string, { _0: unknown } | undefined> | undefined)?.[kind]?._0;

/** Inhalt einer Zelle als Text: Text, E-Mail, Telefon, URL, Zahl, Auswahl (Namen), Relation (Titel der Zeilen). */
export function cellText(store: WorkspaceStore, b: Block, schema: PropertySchema | undefined): string {
  if (!schema) return "";
  const v = b.values?.[schema.id];
  const t = val(v, "text");
  if (t !== undefined) return plainText(t as Parameters<typeof plainText>[0]).trim();
  for (const k of ["email", "phone", "url"]) { const s = val(v, k); if (typeof s === "string") return s.trim(); }
  const n = val(v, "number");
  if (typeof n === "number") return String(n);
  const option = (id: unknown) => schema.options?.find((o) => o.id === id)?.name ?? "";
  for (const k of ["select", "status"]) { const s = val(v, k); if (typeof s === "string") return option(s); }
  const multi = val(v, "multiSelect");
  if (Array.isArray(multi)) return multi.map(option).filter(Boolean).join(", ");
  const rel = val(v, "relation");
  if (Array.isArray(rel)) return rel.map((id) => plainText(store.blocks.get(id as string)?.text ?? "").trim()).filter(Boolean).join(", ");
  return "";
}

export interface SourcePerson {
  id: string;
  name: string;
  email?: string;
  phone?: string;
  company?: string;
  title?: string;
  linkedin?: string;
}

export function sourcePerson(store: WorkspaceStore, b: Block, src: PeopleSource): SourcePerson {
  const db = store.databases.get(src.databaseID);
  const out: SourcePerson = { id: b.id, name: plainText(b.text ?? "").trim() };
  for (const f of SOURCE_FIELDS) {
    const id = src.columns[f];
    const s = id ? cellText(store, b, db?.properties.find((p) => p.id === id)) : "";
    if (s) out[f] = f === "email" ? s.toLowerCase() : s;
  }
  return out;
}

/** Schreibbar ist eine Spalte mit Text, E-Mail, Telefon oder URL; Auswahl und Relation bleiben in deiner Datenbank. */
export function sourceValue(schema: PropertySchema | undefined, s: string): PropertyValue | null | undefined {
  if (!schema) return undefined;
  const kind = schema.type === "email" || schema.type === "phone" || schema.type === "url" ? schema.type : schema.type === "text" ? "text" : undefined;
  if (!kind) return undefined;
  return s.trim() ? ({ [kind]: { _0: s.trim() } } as PropertyValue) : null;
}

const NAME_HINTS: Record<SourceField, RegExp> = {
  email: /e-?mail|mail/i,
  phone: /phone|telefon|handy|mobil|tel\b|nummer/i,
  company: /company|firma|unternehmen|organi[sz]ation|org\b|arbeitgeber/i,
  title: /title|rolle|role|position|job/i,
  linkedin: /linkedin/i,
};

/** Vorschlag für die Zuordnung: nach Spaltentyp (E-Mail, Telefon), sonst nach Namen (deutsch und englisch). */
export function guessColumns(properties: readonly PropertySchema[]): SourceColumns {
  const out: SourceColumns = {};
  const used = new Set<string>();
  const take = (f: SourceField, p: PropertySchema | undefined) => { if (p && !used.has(p.id)) { out[f] = p.id; used.add(p.id); } };
  const usable = properties.filter((p) => p.type !== "title");
  take("email", usable.find((p) => p.type === "email") ?? usable.find((p) => p.type === "text" && NAME_HINTS.email.test(p.name)));
  take("phone", usable.find((p) => p.type === "phone") ?? usable.find((p) => p.type === "text" && NAME_HINTS.phone.test(p.name)));
  take("linkedin", usable.find((p) => NAME_HINTS.linkedin.test(p.name)));
  for (const f of ["company", "title"] as const) take(f, usable.find((p) => !used.has(p.id) && NAME_HINTS[f].test(p.name) && ["text", "select", "multiSelect", "relation", "status"].includes(p.type)));
  return out;
}

export interface PeopleSourceChoice {
  databaseID: string;
  title: string;
  rows: number;
  /** Spalten, die zugeordnet werden können (ohne Titel). */
  columns: { id: string; name: string; type: string }[];
  guess: SourceColumns;
}

/** Datenbanken, die als Personen-Datenbank taugen: alle außer den festen des CRM und den Pipelines; größte zuerst. */
export function peopleSourceChoices(store: WorkspaceStore, pipelines: ReadonlySet<string> = new Set()): PeopleSourceChoice[] {
  const out: PeopleSourceChoice[] = [];
  for (const [id, db] of store.databases) {
    if (isCrmDatabase(id) || pipelines.has(id)) continue;
    const title = plainText(db.title ?? []).trim();
    if (!title) continue;
    const columns = db.properties.filter((p) => p.type !== "title").map((p) => ({ id: p.id, name: p.name, type: p.type }));
    out.push({ databaseID: id, title, rows: sourceRows(store, { databaseID: id, columns: {} }).length, columns, guess: guessColumns(db.properties) });
  }
  return out.sort((a, b) => b.rows - a.rows || a.title.localeCompare(b.title)).slice(0, 100);
}

/** Feste Datenbanken des CRM (…C12…: Companies, People, Relationships); Pipelines kommen als Liste dazu. */
function isCrmDatabase(id: string): boolean {
  return /^00000000-0000-4000-8000-000000c12/i.test(id);
}
