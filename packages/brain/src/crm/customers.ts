// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich Customers (Elija 11.12.2026, Aufbau nach Vorbild Macro, eigener Code): Firmen, Personen und Pipelines sind
// gewöhnliche Based-Datenbanken – eigene Spalten, Ansichten, Board und Tabelle kommen damit von selbst. Sie hängen
// als Inline-Datenbanken unter einem Markierungs-Block (Typ "crm", oben im Arbeitsbereich). So stehen sie nicht im
// Seitenbaum (eine Inline-Datenbank ohne Seite darüber ist dort kein Eintrag, store/outline.ts – auch in älteren
// Apps), bleiben aber in Library und Suche auffindbar:
//
//   crm (feste ID)                      { type: "crm", parent: "w", props: { crm: { v: 1 } } }
//   ├─ Companies (feste IDs)            Name, Domain, Description, Last interaction, Archived, People (↔ Company)
//   ├─ People (feste IDs)               Name, Email, Phone, LinkedIn, Company (↔ People, höchstens eine), Last contacted, Archived
//   └─ je Pipeline eine Datenbank       Name, Company | Contact (Relation), Stage, Outcome, Revenue, Close date
//
// Feste IDs für Markierung, Companies und People (wie MAIN_AGENT_ID): legen zwei Geräte den Bereich gleichzeitig an,
// entstehen dieselben Records und der Sync führt sie zusammen – keine zweite Firmenliste, nichts geht verloren.
// Pipelines erkennt die App an ihrer Lage (Inline-Datenbank direkt unter dem Markierungs-Block) und an der Relation
// mit der ID "crmRecord"; es gibt keine Liste, die zwei Geräte gegeneinander überschreiben könnten.
// Format: nur vorhandene Record-Formen plus die offene Blockart "crm" (docs/data-format.md).
import {
  FIRST_KEY, TITLE_PROPERTY_ID, ZERO_STAMP, dbops, keyBetween, keysBetween, makeBlock, plainText, rowsOf, setRelation, trashPages, trashedRoot,
  type Block, type Database, type DatabaseView, type PropertySchema, type PropertyValue, type Tx, type WorkspaceStore,
} from "@based/core";
import {
  companyNameFromDomain, domainOfEmail, isCompanyDomain, isPersonalDomain, isRoleAddress, normalizeEmail, parseDomains, personNameFromEmail,
} from "./domains.js";

import { RHYTHMS } from "./types.js";
import { isSourceRow, peopleSource, sourcePerson, sourceRows, sourceValue, type PeopleSource } from "./peopleSource.js";

export { RHYTHMS };

// MARK: feste IDs

export const CRM_BLOCK_ID = "00000000-0000-4000-8000-000000C12000";
export const COMPANIES_BLOCK_ID = "00000000-0000-4000-8000-000000C12001";
export const COMPANIES_DB_ID = "00000000-0000-4000-8000-000000C12002";
const COMPANIES_VIEW_ID = "00000000-0000-4000-8000-000000C12003";
export const PEOPLE_BLOCK_ID = "00000000-0000-4000-8000-000000C12011";
export const PEOPLE_DB_ID = "00000000-0000-4000-8000-000000C12012";
const PEOPLE_VIEW_ID = "00000000-0000-4000-8000-000000C12013";

/** Spalten-IDs (fest, damit jede App dieselben Spalten findet; die Namen darf man ändern). */
export const P = {
  externalID: "crmExternalID",
  domain: "crmDomain", description: "crmDescription", last: "crmLastInteraction", archived: "crmArchived", people: "crmPeople",
  email: "crmEmail", phone: "crmPhone", linkedin: "crmLinkedIn", company: "crmCompany", lastContacted: "crmLastContacted",
  record: "crmRecord", stage: "crmStage", outcome: "crmOutcome", revenue: "crmRevenue", close: "crmCloseDate",
  // Kontakte und Vertrieb (crm/relations.ts, crm/sales.ts): kommen bei der ersten Nutzung dazu, nie durch bloßes Lesen.
  title: "crmTitle", rhythm: "crmRhythm", next: "crmNextStep", nextDate: "crmNextDate", from: "crmFrom", to: "crmTo", kind: "crmKind",
} as const;

/** Stufen einer neuen Pipeline, in dieser Reihenfolge, und die Ergebnisse eines Deals. */
export const DEFAULT_STAGES: readonly { name: string; color: string }[] = [
  { name: "Lead", color: "gray" }, { name: "Qualified", color: "blue" }, { name: "Demo", color: "purple" }, { name: "Trial", color: "orange" },
  { name: "Negotiation", color: "yellow" }, { name: "Customer", color: "green" }, { name: "Churned", color: "red" },
];
export const OUTCOMES: readonly { name: string; color: string }[] = [
  { name: "Open", color: "default" }, { name: "Won", color: "green" }, { name: "Lost", color: "red" }, { name: "Declined", color: "gray" },
];

const SWIFT_EPOCH_MS = 978_307_200_000;
export const toMs = (swift: number) => swift * 1000 + SWIFT_EPOCH_MS;
export const fromMs = (ms: number) => (ms - SWIFT_EPOCH_MS) / 1000;
export const newID = () => crypto.randomUUID().toUpperCase();

// MARK: Typen für die Oberfläche

export type Tracks = "company" | "contact";

export interface CompanyItem {
  id: string;
  name: string;
  /** Erste Domain = Hauptdomain. */
  domains: string[];
  description?: string;
  lastMs?: number;
  archived: boolean;
  people: number;
}

export interface PersonItem {
  externalID?: string;
  id: string;
  name: string;
  email?: string;
  phone?: string;
  linkedin?: string;
  companyID?: string;
  companyName?: string;
  /** Rolle in der Firma („Head of Sales“). */
  title?: string;
  /** In Kontakt bleiben: ID der gewählten Option (RHYTHMS). */
  rhythm?: string;
  lastMs?: number;
  archived: boolean;
  /** Etappe 4b: Zeile deiner eigenen Personen-Datenbank (nicht der CRM-Liste); Name der Datenbank. */
  source?: string;
}

export interface PipelineInfo {
  /** ID der Datenbank. */
  id: string;
  /** Block der Datenbank-Seite (zum Öffnen der Replik). */
  blockID: string;
  name: string;
  tracks: Tracks;
  stages: { id: string; name: string }[];
  count: number;
}

export interface PipelineEntry {
  rowID: string;
  pipelineID: string;
  pipelineName: string;
  title: string;
  stage?: string;
  outcome?: string;
  revenue?: number;
}

export interface CustomersOverview {
  companies: CompanyItem[];
  people: PersonItem[];
  pipelines: PipelineInfo[];
}

export type RecordDetail =
  | { kind: "company"; company: CompanyItem; people: PersonItem[]; entries: PipelineEntry[] }
  | { kind: "person"; person: PersonItem; entries: PipelineEntry[] };

export interface RecordPatch {
  name?: string;
  /** Firma: alle Domains („acme.com, acme.io“). */
  domains?: string;
  description?: string;
  email?: string;
  phone?: string;
  linkedin?: string;
  /** Person: Firma setzen oder (null) lösen. */
  companyID?: string | null;
  /** Person: Firma dem Namen nach (Kontakte-Abgleich): bekannte nehmen, sonst anlegen; "" löst. Gilt nur ohne `companyID`. */
  companyName?: string;
  /** Person: Rolle in der Firma. */
  title?: string;
  /** Person: In Kontakt bleiben (ID aus RHYTHMS) oder (null) aus. */
  rhythm?: string | null;
  archived?: boolean;
}

/** `archived` und `lastMs` stehen im eigenen Export; fremde Dateien kennen sie nicht. */
export interface ImportCompany { name?: string; domains: string[]; description?: string; archived?: boolean; lastMs?: number }
export interface ImportContact {
  externalID?: string;
  name?: string;
  email?: string;
  phone?: string;
  /** Rolle in der Firma (vCard TITLE, CSV „Job title“). */
  title?: string;
  /** Name der Firma (vCard ORG, CSV „Company“): zählt, wenn die Adresse keine Firma ergibt. */
  company?: string;
  linkedin?: string;
  archived?: boolean;
  lastMs?: number;
}

export type BaseQuery =
  | { op: "overview" }
  | { op: "record"; id: string }
  | { op: "createCompany"; name?: string; domain?: string }
  | { op: "createContact"; name?: string; email?: string; companyID?: string; linkCompany?: boolean }
  | { op: "createPipeline"; name: string; tracks: Tracks; stages?: string[] }
  | { op: "addEntry"; pipelineID: string; recordID: string; stageID?: string }
  | { op: "update"; id: string; patch: RecordPatch }
  | { op: "remove"; id: string }
  | { op: "importCompanies"; rows: ImportCompany[] }
  | { op: "importContacts"; rows: ImportContact[] }
  /** Nur für Tests und Bildschirmfotos. */
  | { op: "seed"; companies: number; long?: boolean };

export interface Created { id: string; existed: boolean }
/** `updated`: bekannte Personen, die nur ihr LinkedIn-Profil dazubekommen haben. */
export interface ImportResult { added: number; skipped: number; updated?: number }
export type AddEntryResult = { rowID: string } | { error: "exists" | "missing" };

// MARK: Werte lesen und schreiben

export const raw = (v: PropertyValue | undefined, kind: string): unknown => (v as Record<string, { _0: unknown } | undefined> | undefined)?.[kind]?._0;
export const textOf = (b: Block, prop: string): string => {
  const v = b.values?.[prop];
  const t = raw(v, "text");
  if (t !== undefined) return plainText(t as string).trim();
  for (const k of ["email", "phone", "url"]) {
    const s = raw(v, k);
    if (typeof s === "string") return s.trim();
  }
  return "";
};
export const dateMs = (b: Block, prop: string): number | undefined => {
  const d = raw(b.values?.[prop], "date") as { start?: number } | undefined;
  return typeof d?.start === "number" ? toMs(d.start) : undefined;
};
export const checked = (b: Block, prop: string): boolean => raw(b.values?.[prop], "checkbox") === true;
export const related = (b: Block, prop: string): string[] => (raw(b.values?.[prop], "relation") as string[] | undefined) ?? [];
export const selected = (b: Block, prop: string): string | undefined => raw(b.values?.[prop], "select") as string | undefined;

export const pv = dbops.pv;
export const textValue = (s: string): PropertyValue | null => (s.trim() ? pv("text", s.trim()) : null);
export const dateValue = (ms: number): PropertyValue => pv("date", { start: fromMs(ms), includeTime: true });

export const isRow = (b: Block | undefined): b is Block => !!b && b.trashedAt === undefined && b.props?.isTemplate !== true;
export const liveRows = (store: WorkspaceStore, databaseID: string): Block[] => rowsOf(store, databaseID).filter(isRow);

// MARK: anlegen (einmal, ohne Undo-Schritt)

export function prop(id: string, name: string, type: string, more: Partial<PropertySchema> = {}): PropertySchema {
  return { id, name, type, ...more };
}
const options = (list: readonly { name: string; color: string }[]) => list.map((o) => ({ id: newID(), name: o.name, color: o.color }));

export function putDatabase(store: WorkspaceStore, tx: Tx, o: { blockID: string; databaseID: string; title: string; sk: string; properties: PropertySchema[]; views: DatabaseView[] }) {
  const t = store.now();
  const db: Database = { id: o.databaseID, blockID: o.blockID, title: o.title, properties: o.properties, createdAt: t, updatedAt: t, stamp: { ...ZERO_STAMP } };
  tx.put({ kind: "database", data: db });
  for (const v of o.views) tx.put({ kind: "view", data: v });
  const block = makeBlock({ id: o.blockID, type: "databaseInline", parent: "b:" + CRM_BLOCK_ID, sk: o.sk, props: { databaseID: o.databaseID, viewIDs: o.views.map((v) => v.id) }, createdBy: store.userID ?? undefined }, t);
  tx.put({ kind: "block", data: block });
}

export function view(store: WorkspaceStore, id: string, databaseID: string, blockID: string, name: string, type: string, sortKey: string): DatabaseView {
  const t = store.now();
  return { id, databaseID, blockID, name, type, sortKey, createdAt: t, updatedAt: t, stamp: { ...ZERO_STAMP } };
}

/**
 * Spalten mit festen IDs nachtragen, die einer Datenbank noch fehlen – eine Transaktion, kein Undo-Schritt. Nur vor
 * einer Änderung aufrufen, die die Spalte braucht (Lesen legt nichts an, kein Update schreibt Bestehendes um).
 */
export function ensureColumns(store: WorkspaceStore, databaseID: string, wanted: readonly PropertySchema[]) {
  const db = store.databases.get(databaseID);
  const missing = db ? wanted.filter((w) => !db.properties.some((p) => p.id === w.id)) : [];
  if (!db || !missing.length) return;
  store.transact("Set up Customers", (tx) => {
    const c = structuredClone(db);
    c.properties.push(...missing.map((m) => structuredClone(m)));
    tx.put({ kind: "database", data: c });
  }, { undoable: false });
}

/** People: „Job title“ und „Stay in touch“ (für Bereiche, die vor diesen Spalten angelegt wurden). */
export const ensurePeopleColumns = (store: WorkspaceStore) => ensureColumns(store, PEOPLE_DB_ID, [
  prop(P.title, "Job title", "text"),
  prop(P.rhythm, "Stay in touch", "select", { options: RHYTHMS.map((r) => ({ id: r.id, name: r.name, color: "gray" })) }),
]);

/** Pipeline: „Next step“ und „Next step date“ (für Pipelines, die vor diesen Spalten angelegt wurden). */
export const ensureDealColumns = (store: WorkspaceStore, pipelineID: string) => ensureColumns(store, pipelineID, [prop(P.next, "Next step", "text"), prop(P.nextDate, "Next step date", "date")]);

/** Gibt es den Bereich schon? (Lesen legt nichts an.) */
export const hasSpace = (store: WorkspaceStore): boolean => store.databases.has(COMPANIES_DB_ID) && store.databases.has(PEOPLE_DB_ID);

/** Markierung, Companies und People anlegen, soweit sie fehlen. Eine Transaktion, kein Undo-Schritt. */
export function ensureSpace(store: WorkspaceStore) {
  if (hasSpace(store) && store.blocks.get(CRM_BLOCK_ID)) return;
  store.transact("Set up Customers", (tx) => {
    const t = store.now();
    if (!store.blocks.get(CRM_BLOCK_ID)) {
      tx.put({ kind: "block", data: makeBlock({ id: CRM_BLOCK_ID, type: "crm", parent: "w", sk: FIRST_KEY, text: "Customers", props: { crm: { v: 1 } } as Block["props"] & object }, t) });
    }
    const [k1, k2] = keysBetween(2, undefined, undefined);
    if (!store.databases.has(COMPANIES_DB_ID)) {
      putDatabase(store, tx, {
        blockID: COMPANIES_BLOCK_ID, databaseID: COMPANIES_DB_ID, title: "Companies", sk: k1!,
        properties: [
          prop(TITLE_PROPERTY_ID, "Name", "title"), prop(P.domain, "Domain", "text"), prop(P.description, "Description", "text"),
          prop(P.last, "Last interaction", "date"), prop(P.archived, "Archived", "checkbox"),
          prop(P.people, "People", "relation", { relation: { databaseID: PEOPLE_DB_ID, syncedPropertyID: P.company } }),
        ],
        views: [view(store, COMPANIES_VIEW_ID, COMPANIES_DB_ID, COMPANIES_BLOCK_ID, "All companies", "table", FIRST_KEY)],
      });
    }
    if (!store.databases.has(PEOPLE_DB_ID)) {
      putDatabase(store, tx, {
        blockID: PEOPLE_BLOCK_ID, databaseID: PEOPLE_DB_ID, title: "People", sk: k2!,
        properties: [
          prop(TITLE_PROPERTY_ID, "Name", "title"), prop(P.email, "Email", "email"), prop(P.phone, "Phone", "phone"), prop(P.linkedin, "LinkedIn", "url"),
          prop(P.company, "Company", "relation", { relation: { databaseID: COMPANIES_DB_ID, syncedPropertyID: P.people, limitOne: true } }),
          prop(P.lastContacted, "Last contacted", "date"), prop(P.archived, "Archived", "checkbox"),
          prop(P.title, "Job title", "text"),
          prop(P.rhythm, "Stay in touch", "select", { options: RHYTHMS.map((r) => ({ id: r.id, name: r.name, color: "gray" })) }),
        ],
        views: [view(store, PEOPLE_VIEW_ID, PEOPLE_DB_ID, PEOPLE_BLOCK_ID, "All people", "table", FIRST_KEY)],
      });
    }
  }, { undoable: false });
}

/** Eigene Stufen (leere und doppelte fallen weg, die Farben kommen der Reihe nach), sonst die üblichen. */
function stagesOf(names: readonly string[] | undefined): readonly { name: string; color: string }[] {
  const seen = new Set<string>();
  const own = (names ?? []).map((n) => n.trim()).filter((n) => n !== "" && !seen.has(n.toLowerCase()) && !!seen.add(n.toLowerCase()));
  return own.length ? own.map((n, i) => ({ name: n, color: DEFAULT_STAGES.find((s) => s.name.toLowerCase() === n.toLowerCase())?.color ?? DEFAULT_STAGES[i % DEFAULT_STAGES.length]!.color })) : DEFAULT_STAGES;
}

/** Neue Pipeline: Board nach Stage und eine Tabelle. */
export function createPipeline(store: WorkspaceStore, name: string, tracks: Tracks, stageNames?: readonly string[]): PipelineInfo {
  ensureSpace(store);
  const blockID = newID(), databaseID = newID();
  const stage = prop(P.stage, "Stage", "select", { options: options(stagesOf(stageNames)) });
  const outcome = prop(P.outcome, "Outcome", "select", { options: options(OUTCOMES) });
  const target = tracks === "contact" ? PEOPLE_DB_ID : COMPANIES_DB_ID;
  const title = name.trim() || "Pipeline";
  store.transact("New pipeline", (tx) => {
    const last = pipelineBlocks(store).at(-1)?.sk ?? store.blocks.get(PEOPLE_BLOCK_ID)?.sk;
    const [k1, k2] = keysBetween(2, undefined, undefined);
    const board = view(store, newID(), databaseID, blockID, "Board", "board", k1!);
    board.groupBy = { propertyID: P.stage };
    const table = view(store, newID(), databaseID, blockID, "Table", "table", k2!);
    putDatabase(store, tx, {
      blockID, databaseID, title, sk: keyBetween(last, undefined),
      properties: [
        prop(TITLE_PROPERTY_ID, "Name", "title"),
        prop(P.record, tracks === "contact" ? "Contact" : "Company", "relation", { relation: { databaseID: target, limitOne: true } }),
        stage, outcome, prop(P.revenue, "Revenue", "number"), prop(P.close, "Close date", "date"),
        prop(P.next, "Next step", "text"), prop(P.nextDate, "Next step date", "date"),
      ],
      views: [board, table],
    });
  }, { undoable: false });
  return { id: databaseID, blockID, name: title, tracks, stages: stage.options!.map((o) => ({ id: o.id, name: o.name })), count: 0 };
}

// MARK: lesen

function pipelineBlocks(store: WorkspaceStore): Block[] {
  const out: Block[] = [];
  for (const id of store.children("b:" + CRM_BLOCK_ID)) {
    const b = store.blocks.get(id);
    if (b?.type !== "databaseInline" || b.trashedAt !== undefined) continue;
    if (b.id === COMPANIES_BLOCK_ID || b.id === PEOPLE_BLOCK_ID) continue;
    out.push(b);
  }
  return out;
}

export { pipelineBlocks };

export function listPipelines(store: WorkspaceStore): PipelineInfo[] {
  const out: PipelineInfo[] = [];
  for (const b of pipelineBlocks(store)) {
    const db = b.props?.databaseID ? store.databases.get(b.props.databaseID) : undefined;
    const rec = db?.properties.find((p) => p.id === P.record);
    if (!db || !rec) continue;
    const stage = db.properties.find((p) => p.id === P.stage);
    out.push({
      id: db.id, blockID: b.id, name: plainText(db.title) || "Pipeline", tracks: rec.relation?.databaseID === PEOPLE_DB_ID ? "contact" : "company",
      stages: (stage?.options ?? []).map((o) => ({ id: o.id, name: o.name })), count: liveRows(store, db.id).length,
    });
  }
  return out;
}

export function companyItem(b: Block): CompanyItem {
  const item: CompanyItem = { id: b.id, name: plainText(b.text ?? "").trim(), domains: parseDomains(textOf(b, P.domain)), archived: checked(b, P.archived), people: related(b, P.people).length };
  const d = textOf(b, P.description);
  if (d) item.description = d;
  const last = dateMs(b, P.last);
  if (last !== undefined) item.lastMs = last;
  return item;
}

export function personItem(store: WorkspaceStore, b: Block): PersonItem {
  const item: PersonItem = { id: b.id, name: plainText(b.text ?? "").trim(), archived: checked(b, P.archived) };
  const email = textOf(b, P.email), phone = textOf(b, P.phone), linkedin = textOf(b, P.linkedin);
  if (email) item.email = email;
  if (phone) item.phone = phone;
  if (linkedin) item.linkedin = linkedin;
  const externalID = textOf(b, P.externalID);
  if (externalID) item.externalID = externalID;
  const title = textOf(b, P.title), rhythm = selected(b, P.rhythm);
  if (title) item.title = title;
  if (rhythm && RHYTHMS.some((r) => r.id === rhythm)) item.rhythm = rhythm;
  const company = related(b, P.company).map((id) => store.blocks.get(id)).find(isRow);
  if (company) {
    item.companyID = company.id;
    item.companyName = plainText(company.text ?? "").trim() || parseDomains(textOf(company, P.domain))[0] || "Untitled";
  }
  const last = dateMs(b, P.lastContacted);
  if (last !== undefined) item.lastMs = last;
  return item;
}

/** Etappe 4b: eine Zeile deiner Personen-Datenbank als Person (ohne CRM-Felder wie Rhythmus und Firmen-Verknüpfung). */
export function sourceItem(store: WorkspaceStore, b: Block, src: PeopleSource): PersonItem {
  const p = sourcePerson(store, b, src);
  const item: PersonItem = { id: p.id, name: p.name, archived: false, source: plainText(store.databases.get(src.databaseID)?.title ?? []).trim() || "Your database" };
  if (p.email) item.email = p.email;
  if (p.phone) item.phone = p.phone;
  if (p.linkedin) item.linkedin = p.linkedin;
  if (p.title) item.title = p.title;
  if (p.company) item.companyName = p.company;
  return item;
}

const crmPeople = (store: WorkspaceStore): PersonItem[] => (hasSpace(store) ? liveRows(store, PEOPLE_DB_ID).map((b) => personItem(store, b)) : []);

/** Personen aus deiner eigenen Datenbank; liegt sie im Papierkorb, sind sie es auch. */
function ownPeople(store: WorkspaceStore): PersonItem[] {
  const src = peopleSource(store);
  if (!src || src.databaseID === PEOPLE_DB_ID || trashedRoot(store, store.databases.get(src.databaseID)?.blockID ?? "")) return [];
  return sourceRows(store, src).map((b) => sourceItem(store, b, src));
}

/** Alle Personen: die CRM-Liste und deine eigene Datenbank; steht jemand mit derselben E-Mail in beiden, zählt die CRM-Zeile (dort hängen Deals). */
export function allPeople(store: WorkspaceStore): PersonItem[] {
  const crm = crmPeople(store), own = ownPeople(store);
  if (!own.length) return crm;
  const emails = new Set(crm.flatMap((p) => normalizeEmail(p.email ?? "") ?? []));
  return [...crm, ...own.filter((p) => !p.email || !emails.has(p.email))];
}

/**
 * Die eine Suche nach Personen für Vorschläge: je Adresse alle, die sie tragen, CRM zuerst. Anders als `allPeople` fasst sie
 * niemanden zusammen, denn eine Adresse an zwei Stellen ist keine eindeutige Person.
 */
export function peopleByEmail(store: WorkspaceStore): ReadonlyMap<string, PersonItem[]> {
  const found = new Map<string, PersonItem[]>();
  for (const p of [...crmPeople(store), ...ownPeople(store)]) {
    const email = normalizeEmail(p.email ?? "");
    if (email) found.set(email, [...(found.get(email) ?? []), p]);
  }
  return found;
}

function updateSourceRow(store: WorkspaceStore, b: Block, src: PeopleSource, patch: RecordPatch) {
  const schema = (f: keyof PeopleSource["columns"]) => { const id = src.columns[f]; return id ? store.databases.get(src.databaseID)?.properties.find((p) => p.id === id) : undefined; };
  const set = (f: keyof PeopleSource["columns"], s: string | undefined) => {
    if (s === undefined) return;
    const sc = schema(f);
    const v = sourceValue(sc, f === "email" ? (normalizeEmail(s) ?? "") : s);
    if (sc && v !== undefined) dbops.setValue(store, b.id, sc.id, v);
  };
  store.atomic("Edit person", () => {
    if (patch.name !== undefined) dbops.setRowTitle(store, b.id, patch.name.trim());
    set("email", patch.email);
    set("phone", patch.phone);
    set("linkedin", patch.linkedin);
    set("title", patch.title);
    if (patch.companyID !== undefined) set("company", patch.companyID ? plainText(store.blocks.get(patch.companyID)?.text ?? "").trim() : "");
    else set("company", patch.companyName);
  });
}

export function overview(store: WorkspaceStore): CustomersOverview {
  if (!hasSpace(store)) return { companies: [], people: allPeople(store), pipelines: [] };
  return {
    companies: liveRows(store, COMPANIES_DB_ID).map(companyItem),
    people: allPeople(store),
    pipelines: listPipelines(store),
  };
}

function entriesOf(store: WorkspaceStore, recordID: string, tracks: Tracks): PipelineEntry[] {
  const out: PipelineEntry[] = [];
  for (const p of listPipelines(store)) {
    if (p.tracks !== tracks) continue;
    const db = store.databases.get(p.id)!;
    const name = (propID: string, id: string | undefined) => db.properties.find((x) => x.id === propID)?.options?.find((o) => o.id === id)?.name;
    for (const row of liveRows(store, p.id)) {
      if (!related(row, P.record).includes(recordID)) continue;
      const e: PipelineEntry = { rowID: row.id, pipelineID: p.id, pipelineName: p.name, title: plainText(row.text ?? "").trim() };
      const stage = name(P.stage, selected(row, P.stage)), outcome = name(P.outcome, selected(row, P.outcome));
      if (stage) e.stage = stage;
      if (outcome) e.outcome = outcome;
      const revenue = raw(row.values?.[P.revenue], "number");
      if (typeof revenue === "number") e.revenue = revenue;
      out.push(e);
    }
  }
  return out;
}

export function recordDetail(store: WorkspaceStore, id: string): RecordDetail | undefined {
  const b = store.blocks.get(id);
  if (!isRow(b)) return undefined;
  if (b.parent === "d:" + COMPANIES_DB_ID) {
    const people = related(b, P.people).map((p) => store.blocks.get(p)).filter(isRow).map((p) => personItem(store, p));
    return { kind: "company", company: companyItem(b), people, entries: entriesOf(store, id, "company") };
  }
  if (b.parent === "d:" + PEOPLE_DB_ID) return { kind: "person", person: personItem(store, b), entries: entriesOf(store, id, "contact") };
  const src = peopleSource(store);
  if (src && isSourceRow(b, src)) return { kind: "person", person: sourceItem(store, b, src), entries: [] };
  return undefined;
}

// MARK: finden

/** „Companies“ liegt im Papierkorb: Ihre Firmen zählen nicht, und darunter entsteht keine neue. */
export const companiesGone = (store: WorkspaceStore): boolean => hasSpace(store) && !!trashedRoot(store, COMPANIES_BLOCK_ID);

/** Die eine Suche nach Firmen: alle, die es außerhalb des Papierkorbs gibt. */
export const liveCompanies = (store: WorkspaceStore): Block[] => (hasSpace(store) && !companiesGone(store) ? liveRows(store, COMPANIES_DB_ID) : []);

export function companyByDomain(store: WorkspaceStore, domains: readonly string[], rows = liveCompanies(store)): Block | undefined {
  if (!domains.length) return undefined;
  return rows.find((b) => parseDomains(textOf(b, P.domain)).some((d) => domains.includes(d)));
}

export function personByEmail(store: WorkspaceStore, email: string): Block | undefined {
  // Erst der billige Vergleich: Die gelesene Adresse steht immer im Text der Zelle, auch in `Name <adresse>`.
  return liveRows(store, PEOPLE_DB_ID).find((b) => { const text = textOf(b, P.email); return text.toLowerCase().includes(email) && normalizeEmail(text) === email; })
    ?? store.blocks.get(ownPeople(store).find((p) => p.email === email)?.id ?? "");
}

// MARK: schreiben

/** Firma anlegen; gibt es schon eine mit einer der Domains, bleibt es bei der. */
export function createCompany(store: WorkspaceStore, o: { name?: string; domain?: string; atMs?: number }): Created {
  ensureSpace(store);
  const domains = parseDomains(o.domain ?? "").filter((d) => !isPersonalDomain(d));
  const existing = companyByDomain(store, domains, liveRows(store, COMPANIES_DB_ID));
  if (existing) return { id: existing.id, existed: true };
  const title = o.name?.trim() || (domains[0] ? companyNameFromDomain(domains[0]) : "New company");
  const values: Record<string, PropertyValue> = { [P.last]: dateValue(o.atMs ?? Date.now()) };
  if (domains.length) values[P.domain] = pv("text", domains.join(", "));
  const id = dbops.addRow(store, COMPANIES_DB_ID, { title, values });
  return { id: id!, existed: false };
}

/**
 * Person anlegen. Lokale Fassung der E-Mail-Regel: Eine Arbeitsadresse („jane@acme.com“) verbindet die Person mit der
 * Firma dieser Domain und legt die Firma an, wenn es sie noch nicht gibt; Adressen bei allgemeinen Anbietern
 * (gmail.com …) legen nie eine Firma an.
 */
export function createContact(store: WorkspaceStore, o: { name?: string; email?: string; phone?: string; companyID?: string; atMs?: number; linkCompany?: boolean }): Created {
  ensureSpace(store);
  const email = o.email ? normalizeEmail(o.email) : undefined;
  if (email) {
    const existing = personByEmail(store, email);
    if (existing) return { id: existing.id, existed: true };
  }
  return store.atomic("New contact", () => {
    let companyID = o.companyID;
    const domain = email ? domainOfEmail(email) : undefined;
    if (!companyID && domain && isCompanyDomain(domain) && o.linkCompany !== false && !companiesGone(store)) companyID = createCompany(store, { domain, ...(o.atMs !== undefined ? { atMs: o.atMs } : {}) }).id;
    const values: Record<string, PropertyValue> = {};
    if (email) values[P.email] = pv("email", email);
    if (o.phone?.trim()) values[P.phone] = pv("phone", o.phone.trim());
    if (companyID) values[P.company] = pv("relation", [companyID]);
    if (o.atMs !== undefined) values[P.lastContacted] = dateValue(o.atMs);
    const id = dbops.addRow(store, PEOPLE_DB_ID, { title: o.name?.trim() || (email ? personNameFromEmail(email) : "New contact"), values });
    return { id: id!, existed: false };
  });
}

/** Firma oder Person in eine Pipeline aufnehmen. Eine Firma darf mehrmals (mehrere Deals), eine Person einmal. */
export function addEntry(store: WorkspaceStore, pipelineID: string, recordID: string, stageID?: string): AddEntryResult {
  const p = listPipelines(store).find((x) => x.id === pipelineID);
  const rec = store.blocks.get(recordID);
  const db = store.databases.get(pipelineID);
  if (!p || !db || !isRow(rec)) return { error: "missing" };
  // Eine Person in einer Firmen-Pipeline (oder umgekehrt) zeigte auf die falsche Datenbank: Der Eintrag stünde zwar im
  // Board, aber weder auf der Seite der Person noch im Verlauf.
  if (rec.parent !== "d:" + (p.tracks === "contact" ? PEOPLE_DB_ID : COMPANIES_DB_ID)) return { error: "missing" };
  if (p.tracks === "contact" && liveRows(store, pipelineID).some((r) => related(r, P.record).includes(recordID))) return { error: "exists" };
  const open = db.properties.find((x) => x.id === P.outcome)?.options?.[0]?.id;
  const stage = stageID && p.stages.some((s) => s.id === stageID) ? stageID : p.stages[0]?.id;
  const values: Record<string, PropertyValue> = { [P.record]: pv("relation", [recordID]) };
  if (stage) values[P.stage] = pv("select", stage);
  if (open) values[P.outcome] = pv("select", open);
  const rowID = dbops.addRow(store, pipelineID, { title: plainText(rec.text ?? "").trim() || "Untitled", values });
  return rowID ? { rowID } : { error: "missing" };
}

export function updateRecord(store: WorkspaceStore, id: string, patch: RecordPatch) {
  const b = store.blocks.get(id);
  if (!isRow(b)) return;
  const company = b.parent === "d:" + COMPANIES_DB_ID;
  const src = peopleSource(store);
  if (src && isSourceRow(b, src)) return updateSourceRow(store, b, src, patch);
  if (!company && b.parent !== "d:" + PEOPLE_DB_ID) return;
  if (!company && (patch.title !== undefined || patch.rhythm !== undefined)) ensurePeopleColumns(store);
  store.atomic("Edit record", () => {
    if (!company && patch.companyID === undefined && patch.companyName !== undefined) {
      const name = patch.companyName.trim();
      const hit = name ? liveRows(store, COMPANIES_DB_ID).find((c) => plainText(c.text ?? "").trim().toLowerCase() === name.toLowerCase()) : undefined;
      patch = { ...patch, companyID: name ? (hit?.id ?? createCompany(store, { name }).id) : null };
    }
    if (patch.name !== undefined) dbops.setRowTitle(store, id, patch.name.trim());
    if (patch.archived !== undefined) {
      dbops.setValue(store, id, P.archived, patch.archived ? pv("checkbox", true) : null);
      // Eine archivierte Firma nimmt ihre Personen mit; beim Zurückholen kommen sie wieder.
      if (company) for (const p of related(b, P.people)) if (isRow(store.blocks.get(p))) dbops.setValue(store, p, P.archived, patch.archived ? pv("checkbox", true) : null);
    }
    if (company) {
      if (patch.domains !== undefined) dbops.setValue(store, id, P.domain, textValue(parseDomains(patch.domains).filter((d) => !isPersonalDomain(d)).join(", ")));
      if (patch.description !== undefined) dbops.setValue(store, id, P.description, textValue(patch.description));
      return;
    }
    if (patch.email !== undefined) {
      const email = normalizeEmail(patch.email);
      dbops.setValue(store, id, P.email, email ? pv("email", email) : null);
      // E-Mail-Regel: Arbeitsadresse ohne Firma → mit der Firma dieser Domain verbinden (anlegen, wenn sie fehlt).
      const domain = email ? domainOfEmail(email) : undefined;
      if (domain && isCompanyDomain(domain) && patch.companyID === undefined && related(b, P.company).length === 0 && !companiesGone(store)) {
        setRelation(store, id, P.company, [createCompany(store, { domain }).id]);
      }
    }
    if (patch.phone !== undefined) dbops.setValue(store, id, P.phone, patch.phone.trim() ? pv("phone", patch.phone.trim()) : null);
    if (patch.linkedin !== undefined) dbops.setValue(store, id, P.linkedin, patch.linkedin.trim() ? pv("url", patch.linkedin.trim()) : null);
    if (patch.companyID !== undefined) setRelation(store, id, P.company, patch.companyID ? [patch.companyID] : []);
    if (patch.title !== undefined) dbops.setValue(store, id, P.title, textValue(patch.title));
    if (patch.rhythm !== undefined) dbops.setValue(store, id, P.rhythm, patch.rhythm && RHYTHMS.some((r) => r.id === patch.rhythm) ? pv("select", patch.rhythm) : null);
  });
}

// MARK: viele auf einmal (Import, Testdaten)

interface NewRow { id: string; title: string; values: Record<string, PropertyValue> }

/** Viele Zeilen in einer Transaktion ans Ende; two-way-Relationen werden verlinkt. */
function insertRows(store: WorkspaceStore, tx: Tx, databaseID: string, rows: readonly NewRow[]) {
  if (!rows.length) return;
  const parent = "d:" + databaseID;
  const kids = store.children(parent);
  const last = kids.length ? store.blocks.get(kids[kids.length - 1]!)?.sk : undefined;
  const keys = keysBetween(rows.length, last, undefined);
  const t = store.now();
  rows.forEach((r, i) => {
    tx.put({ kind: "block", data: makeBlock({ id: r.id, type: "page", parent, sk: keys[i]!, text: r.title, values: r.values, createdBy: store.userID ?? undefined }, t) });
  });
  for (const r of rows) dbops.linkMirrors(store, r.id, tx);
}

const IMPORT_MAX = 10_000;

/** Dasselbe LinkedIn-Profil trotz http/https, www, Schrägstrich am Ende oder Anhängseln. */
const profileKey = (url: string) => url.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[?#].*$/, "").replace(/\/+$/, "");

/** Firmen aus einer Tabelle: je Zeile die erste neue Domain; schon bekannte Domains werden übersprungen. */
export function importCompanies(store: WorkspaceStore, rows: readonly ImportCompany[]): ImportResult {
  ensureSpace(store);
  const known = new Set<string>();
  for (const b of liveRows(store, COMPANIES_DB_ID)) for (const d of parseDomains(textOf(b, P.domain))) known.add(d);
  const fresh: NewRow[] = [];
  let skipped = 0;
  const now = Date.now();
  for (const r of rows.slice(0, IMPORT_MAX)) {
    const domains = r.domains.filter((d) => isCompanyDomain(d));
    if (!domains.length || domains.some((d) => known.has(d))) { skipped += 1; continue; }
    for (const d of domains) known.add(d);
    fresh.push({ id: newID(), title: r.name?.trim() || companyNameFromDomain(domains[0]!), values: {
      [P.domain]: pv("text", domains.join(", ")), [P.last]: dateValue(r.lastMs ?? now),
      ...(r.description?.trim() ? { [P.description]: pv("text", r.description.trim()) } : {}), ...(r.archived ? { [P.archived]: pv("checkbox", true) } : {}),
    } });
  }
  skipped += Math.max(0, rows.length - IMPORT_MAX);
  if (fresh.length) store.transact("Import companies", (tx) => insertRows(store, tx, COMPANIES_DB_ID, fresh));
  return { added: fresh.length, skipped };
}

/** Personen aus einer Tabelle; Arbeitsadressen verbinden mit der Firma ihrer Domain (und legen sie an). */
export function importContacts(store: WorkspaceStore, rows: readonly ImportContact[]): ImportResult {
  ensureSpace(store);
  const emails = new Set<string>(), known = new Set<string>(), profiles = new Set<string>();
  /** Personen je Namen, um ein LinkedIn-Profil der einen richtigen zuzuordnen statt sie doppelt anzulegen. */
  const byPerson = new Map<string, PersonItem[]>();
  const external = new Map<string, PersonItem | null>();
  const repeated = new Set<string>(), incoming = new Set<string>();
  for (const r of rows.slice(0, IMPORT_MAX)) {
    const key = r.externalID?.trim();
    if (!key) continue;
    if (incoming.has(key)) repeated.add(key);
    incoming.add(key);
  }
  const fills = new Map<string, { phone?: string; title?: string }>();
  // Ohne Adresse erkennt man dieselbe Person nur an Name, Nummer und Firma zusammen (zweimal dieselbe Datei importiert).
  const sameKey = (name: string, phone = "", company = "") => [name, phone.replace(/\D/g, ""), company].map((x) => x.trim().toLowerCase()).join("\n");
  for (const p of allPeople(store)) {
    if (p.externalID) external.set(p.externalID, external.has(p.externalID) ? null : p);
    if (p.email) emails.add(normalizeEmail(p.email) ?? p.email.toLowerCase());
    known.add(sameKey(p.name, p.phone, p.companyName));
    if (p.linkedin) profiles.add(profileKey(p.linkedin));
    const n = p.name.trim().toLowerCase();
    if (n) byPerson.set(n, [...(byPerson.get(n) ?? []), p]);
  }
  // Unter einer gelöschten „Companies“ entsteht allein aus der Domain keine Firma, aus einem Namen in der Datei schon.
  const byDomain = new Map<string, string>(), byName = new Map<string, string>(), noDomain = new Set<string>(), gone = companiesGone(store);
  for (const b of liveRows(store, COMPANIES_DB_ID)) {
    for (const d of parseDomains(textOf(b, P.domain))) if (!byDomain.has(d)) byDomain.set(d, b.id);
    const n = plainText(b.text ?? "").trim().toLowerCase();
    if (n && !byName.has(n)) byName.set(n, b.id);
    if (!parseDomains(textOf(b, P.domain)).length) noDomain.add(b.id);
  }
  if (rows.some((r) => r.title?.trim())) ensurePeopleColumns(store);
  const companies: NewRow[] = [], people: NewRow[] = [];
  const profileFor = new Map<string, string>();
  let skipped = 0;
  const now = Date.now();
  for (const r of rows.slice(0, IMPORT_MAX)) {
    const email = r.email ? normalizeEmail(r.email) : undefined;
    const keyID = r.externalID?.trim();
    if (keyID && repeated.has(keyID)) { skipped++; continue; }
    if (keyID && external.has(keyID)) {
      const match = external.get(keyID);
      // Fill blanks only when two independent identifiers agree. Never touch private sources.
      if (match && !match.source && email && email === match.email?.toLowerCase()) {
        const phone = !match.phone && r.phone?.trim(), title = !match.title && r.title?.trim();
        if (phone || title) {
          fills.set(match.id, { ...(phone ? { phone } : {}), ...(title ? { title } : {}) });
          continue;
        }
      }
      skipped++;
      continue;
    }
    const name = r.name?.trim() || (email ? personNameFromEmail(email) : "");
    if (!name || (email && emails.has(email))) { skipped += 1; continue; }
    const profile = r.linkedin?.trim() ? profileKey(r.linkedin) : undefined;
    if (profile) {
      if (profiles.has(profile)) { skipped += 1; continue; }
      profiles.add(profile);
      // Nur Name und Profil (LinkedIns Export seit 20.12.2026): genau eine Person heißt so und hat noch keins → dort eintragen.
      const same = byPerson.get(name.toLowerCase()) ?? [];
      if (!keyID && !email && !r.phone && !r.company && same.length === 1 && !same[0]!.linkedin && !profileFor.has(same[0]!.id) && store.blocks.get(same[0]!.id)?.parent === "d:" + PEOPLE_DB_ID) {
        profileFor.set(same[0]!.id, r.linkedin!.trim());
        continue;
      }
    }
    if (!email) {
      const key = sameKey(name, r.phone, r.company);
      if (known.has(key)) { skipped += 1; continue; }
      known.add(key);
    }
    const values: Record<string, PropertyValue> = {};
    if (email) {
      emails.add(email);
      values[P.email] = pv("email", email);
      const domain = domainOfEmail(email);
      if (domain && isCompanyDomain(domain) && (!gone || r.company?.trim())) {
        let companyID = byDomain.get(domain);
        // Dieselbe Firma steht schon ohne Domain da: verbinden statt ein zweites Mal anlegen.
        const named = r.company ? byName.get(r.company.trim().toLowerCase()) : undefined;
        if (!companyID && named && noDomain.has(named)) {
          companyID = named;
          byDomain.set(domain, named);
          noDomain.delete(named);
          const added = companies.find((c) => c.id === named);
          if (added) added.values[P.domain] = pv("text", domain);
        }
        if (!companyID) {
          companyID = newID();
          byDomain.set(domain, companyID);
          const title = r.company?.trim() || companyNameFromDomain(domain);
          companies.push({ id: companyID, title, values: { [P.domain]: pv("text", domain), [P.last]: dateValue(now) } });
          if (!byName.has(title.toLowerCase())) byName.set(title.toLowerCase(), companyID);
        }
        values[P.company] = pv("relation", [companyID]);
      }
    }
    // Firma nur dem Namen nach (private Adresse oder keine): bekannte nehmen, sonst ohne Domain anlegen.
    const org = r.company?.trim();
    if (org && !values[P.company]) {
      let companyID = byName.get(org.toLowerCase());
      if (!companyID) {
        companyID = newID();
        byName.set(org.toLowerCase(), companyID);
        noDomain.add(companyID);
        companies.push({ id: companyID, title: org, values: { [P.last]: dateValue(now) } });
      }
      values[P.company] = pv("relation", [companyID]);
    }
    if (keyID) values[P.externalID] = pv("text", keyID);
    if (r.title?.trim()) values[P.title] = pv("text", r.title.trim());
    if (r.linkedin?.trim()) values[P.linkedin] = pv("url", r.linkedin.trim());
    if (r.lastMs !== undefined) values[P.lastContacted] = dateValue(r.lastMs);
    if (r.archived) values[P.archived] = pv("checkbox", true);
    if (r.phone?.trim()) values[P.phone] = pv("phone", r.phone.trim());
    people.push({ id: newID(), title: name, values });
  }
  skipped += Math.max(0, rows.length - IMPORT_MAX);
  if (people.some(p => p.values[P.externalID])) ensureColumns(store, PEOPLE_DB_ID, [prop(P.externalID, "External ID", "text")]);
  if (people.length || profileFor.size || fills.size) store.atomic("Import contacts", () => {
    store.transact("Import contacts", (tx) => {
      insertRows(store, tx, COMPANIES_DB_ID, companies);
      insertRows(store, tx, PEOPLE_DB_ID, people);
    });
    for (const [id, patch] of fills) {
      if (patch.phone) dbops.setValue(store, id, P.phone, pv("phone", patch.phone));
      if (patch.title) dbops.setValue(store, id, P.title, pv("text", patch.title));
    }
    for (const [id, url] of profileFor) dbops.setValue(store, id, P.linkedin, pv("url", url));
  });
  const updated = new Set([...profileFor.keys(), ...fills.keys()]).size;
  return { added: people.length, skipped, ...(updated ? { updated } : {}) };
}

// MARK: E-Mail → Customers

/** Eine Mail mit jemandem: Adresse der anderen Seite und wann. */
export interface MailContact { email: string; atMs: number }

/**
 * Mails rücken „Last contacted“ und „Last interaction“ vor – nur bei Personen und Firmen, die es schon gibt; angelegt
 * wird nichts. Der Mail-Dienst des Servers ruft das je Abgleich einmal mit allen neuen Mails auf: je Record höchstens
 * ein Schreiben, und nur, wenn das Datum neuer ist (ein zweites Gerät mit demselben Postfach ändert also nichts mehr).
 * Kein Undo-Schritt: niemand hat das von Hand getan. Gibt zurück, wie viele Records geschrieben wurden.
 */
export function noteMailContacts(store: WorkspaceStore, seen: readonly MailContact[]): number {
  if (!hasSpace(store)) return 0;
  const people = new Map<string, number>(), domains = new Map<string, number>();
  const later = (m: Map<string, number>, k: string, ms: number) => { if (ms > (m.get(k) ?? -Infinity)) m.set(k, ms); };
  for (const s of seen) {
    const email = normalizeEmail(s.email), domain = email ? domainOfEmail(email) : undefined;
    if (!email || !domain || isRoleAddress(email) || !Number.isFinite(s.atMs)) continue;
    later(people, email, s.atMs);
    if (isCompanyDomain(domain)) later(domains, domain, s.atMs);
  }
  if (!people.size) return 0;
  const companies = new Map<string, number>();
  const due: { id: string; prop: string; atMs: number }[] = [];
  const add = (b: Block, prop: string, atMs: number) => { if (atMs > (dateMs(b, prop) ?? -Infinity)) due.push({ id: b.id, prop, atMs }); };
  for (const b of liveRows(store, PEOPLE_DB_ID)) {
    const at = people.get(textOf(b, P.email).toLowerCase());
    if (at === undefined) continue;
    add(b, P.lastContacted, at);
    for (const c of related(b, P.company)) later(companies, c, at);
  }
  for (const b of liveRows(store, COMPANIES_DB_ID)) {
    for (const d of parseDomains(textOf(b, P.domain))) { const at = domains.get(d); if (at !== undefined) later(companies, b.id, at); }
    const at = companies.get(b.id);
    if (at !== undefined) add(b, P.last, at);
  }
  if (!due.length) return 0;
  store.transact("Email interaction", (tx) => {
    for (const d of due) tx.update(d.id, (b) => { b.values = { ...b.values, [d.prop]: dateValue(d.atMs) }; });
  }, { undoable: false });
  return due.length;
}

// Die Regel mit Anlegen (unten) ruft niemand: ob Mails von selbst Personen und Firmen anlegen, ist nicht entschieden.

export interface Interaction {
  /** Adresse der anderen Seite. */
  email: string;
  /** Anzeigename aus der Mail. */
  name?: string;
  atMs: number;
  /** true: von mir gesendet; false: empfangen. */
  sent: boolean;
  /** Eigene Domain: Kollegen werden keine Kunden. */
  ownDomain?: string;
}

/**
 * Eine Mail in Customers vermerken – die Regel wie bei Macro, lokal:
 * - Gesendete Mail an eine Arbeitsadresse legt Firma (über die Domain) und Person an.
 * - Empfangene Mail legt nie eine Firma an; gibt es die Firma schon, kommt die Person dazu.
 * - Adressen bei allgemeinen Anbietern: Person ohne Firma, und nur bei gesendeter Mail neu.
 * - „Last interaction“ / „Last contacted“ wandern nur vorwärts (Maximum); der zuerst bekannte Name bleibt.
 * - Automatische Absender (noreply …) und die eigene Domain zählen nicht.
 */
export function noteInteraction(store: WorkspaceStore, i: Interaction): { companyID?: string; contactID?: string } {
  const email = normalizeEmail(i.email);
  const domain = email ? domainOfEmail(email) : undefined;
  if (!email || !domain || isRoleAddress(email)) return {};
  if (i.ownDomain && domain === i.ownDomain.toLowerCase()) return {};
  const work = isCompanyDomain(domain);
  if (!work && !isPersonalDomain(domain)) return {};
  return store.atomic("Email interaction", () => {
    const out: { companyID?: string; contactID?: string } = {};
    let company = work ? companyByDomain(store, [domain]) : undefined;
    const person = personByEmail(store, email);
    if (work && !company) {
      if (!i.sent) {
        // Empfangen von einer unbekannten Firma: nichts anlegen; eine schon bekannte Person rückt trotzdem vor.
        if (person) { bump(store, person, P.lastContacted, i.atMs); out.contactID = person.id; }
        return out;
      }
      if (!companiesGone(store)) company = store.blocks.get(createCompany(store, { domain, atMs: i.atMs }).id);
    }
    if (company) {
      bump(store, company, P.last, i.atMs);
      out.companyID = company.id;
    }
    if (!person) {
      if (!work && !i.sent) return out;
      const made = createContact(store, { email, atMs: i.atMs, linkCompany: false, ...(i.name?.trim() ? { name: i.name.trim() } : {}), ...(company ? { companyID: company.id } : {}) });
      out.contactID = made.id;
      return out;
    }
    bump(store, person, P.lastContacted, i.atMs);
    if (!plainText(person.text ?? "").trim() && i.name?.trim()) dbops.setRowTitle(store, person.id, i.name.trim());
    if (company && related(person, P.company).length === 0) setRelation(store, person.id, P.company, [company.id]);
    out.contactID = person.id;
    return out;
  });
}

export function bump(store: WorkspaceStore, b: Block, propID: string, atMs: number) {
  const cur = dateMs(b, propID);
  if (cur === undefined || atMs > cur) dbops.setValue(store, b.id, propID, dateValue(atMs));
}

// MARK: Testdaten

const SEED_WORDS = ["Acme", "Globex", "Initech", "Umbrella", "Hooli", "Stark", "Wayne", "Wonka", "Tyrell", "Cyberdyne", "Soylent", "Vandelay", "Massive", "Pied", "Aviato", "Gringotts", "Monarch", "Oscorp", "Nakatomi", "Zorg"];
const SEED_FIRST = ["Jane", "Omar", "Mei", "Lena", "Tariq", "Sofia", "Noah", "Aiko", "Lukas", "Priya"];
const SEED_LAST = ["Doe", "Haddad", "Chen", "Bauer", "Okafor", "Rossi", "Klein", "Tanaka", "Novak", "Patel"];

function seed(store: WorkspaceStore, count: number, long: boolean): { companyID?: string; personID?: string; pipelineID?: string } {
  ensureSpace(store);
  const now = Date.now();
  const companies: NewRow[] = [], people: NewRow[] = [];
  for (let n = 0; n < count; n++) {
    const word = SEED_WORDS[n % SEED_WORDS.length]!;
    const suffix = n < SEED_WORDS.length ? "" : " " + (Math.floor(n / SEED_WORDS.length) + 1);
    const domain = `${word.toLowerCase()}${n < SEED_WORDS.length ? "" : Math.floor(n / SEED_WORDS.length) + 1}.com`;
    const name = long && n === 0 ? "Acme International Holdings for Sustainable Infrastructure, Logistics and Renewable Energy Partnerships (Europe, Middle East and Africa)" : word + suffix;
    const id = newID();
    const values: Record<string, PropertyValue> = { [P.domain]: pv("text", n === 0 ? `${domain}, acme.io` : domain), [P.last]: dateValue(now - n * 5 * 3_600_000) };
    if (n === 0) values[P.description] = pv("text", "Builds everything a coyote could need.");
    if (n === 3) values[P.archived] = pv("checkbox", true);
    companies.push({ id, title: name, values });
    if (n < 30) {
      for (let k = 0; k < 2; k++) {
        const first = SEED_FIRST[(n + k * 3) % SEED_FIRST.length]!, last = SEED_LAST[(n * 2 + k) % SEED_LAST.length]!;
        const pvals: Record<string, PropertyValue> = {
          [P.email]: pv("email", `${first}.${last}@${domain}`.toLowerCase()), [P.company]: pv("relation", [id]), [P.lastContacted]: dateValue(now - (n * 7 + k) * 3_600_000),
        };
        if (k === 0) pvals[P.phone] = pv("phone", "+43 660 " + String(1000000 + n * 137).slice(0, 7));
        if (n === 3) pvals[P.archived] = pv("checkbox", true);
        people.push({ id: newID(), title: long && n === 0 && k === 0 ? "Dr. Jane Alexandra Montgomery-Fitzgerald von Hohenstein-Wolkenburg the Third" : `${first} ${last}`, values: pvals });
      }
    }
  }
  if (count > 0) people.push({ id: newID(), title: "Sam Private", values: { [P.email]: pv("email", "sam.private@gmail.com") } });
  store.transact("Seed customers", (tx) => {
    insertRows(store, tx, COMPANIES_DB_ID, companies);
    insertRows(store, tx, PEOPLE_DB_ID, people);
  }, { undoable: false });
  if (!count) return {};
  const pipeline = createPipeline(store, "Sales", "company");
  const db = store.databases.get(pipeline.id)!;
  const open = db.properties.find((x) => x.id === P.outcome)!.options![0]!.id;
  const deals: NewRow[] = companies.slice(0, Math.min(12, count)).map((c, n) => ({
    id: newID(), title: c.title,
    values: { [P.record]: pv("relation", [c.id]), [P.stage]: pv("select", pipeline.stages[n % 5]!.id), [P.outcome]: pv("select", open), [P.revenue]: pv("number", 4000 + n * 2500) },
  }));
  store.transact("Seed deals", (tx) => insertRows(store, tx, pipeline.id, deals), { undoable: false });
  createPipeline(store, "Hiring", "contact");
  return { companyID: companies[0]!.id, personID: people[0]!.id, pipelineID: pipeline.id };
}

// MARK: Anfragen der Oberfläche

export function baseRequest(store: WorkspaceStore, q: BaseQuery): unknown {
  switch (q.op) {
    case "overview": return overview(store);
    case "record": return recordDetail(store, q.id) ?? null;
    case "createCompany": return createCompany(store, q);
    case "createContact": return createContact(store, q);
    case "createPipeline": return createPipeline(store, q.name, q.tracks, q.stages);
    case "addEntry": return addEntry(store, q.pipelineID, q.recordID, q.stageID);
    case "update": updateRecord(store, q.id, q.patch); return true;
    case "remove": trashPages(store, [q.id]); return true;
    case "importCompanies": return importCompanies(store, q.rows);
    case "importContacts": return importContacts(store, q.rows);
    case "seed": return seed(store, q.companies, q.long === true);
  }
}
