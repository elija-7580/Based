// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kontakte (Elija 11.12.2026: „das Beste heraussuchen und spezifisch und dateneffizient nachbauen“). Verglichen wurden
// Monica, Twenty, Atomic CRM und Relaticle; übernommen sind Ideen, kein Code:
//
// - Beziehungen zwischen Personen: EIN Record je Beziehung (Zeile in der Datenbank „Relationships“: From, To, Type).
//   Die Gegenrichtung wird nie gespeichert – der Typ kennt beide Namen („Reports to“ ↔ „Manages“) und die Seite der
//   anderen Person liest dieselbe Zeile andersherum.
// - Verlauf je Kontakt: nichts wird kopiert. Der Verlauf wird beim Lesen aus dem zusammengesetzt, was ohnehin da ist
//   (Aufnahmen, Deals, Beziehungen, letzter Kontakt).
// - In Kontakt bleiben: gespeichert ist nur der Abstand (eine Auswahl an der Person); fällig = letzter Kontakt + Abstand.
// - Dubletten: Adresse und Domain sind beim Anlegen eindeutig (customers.ts); was trotzdem doppelt ist, wird
//   zusammengeführt – der behaltene Record gewinnt, Leeres wird gefüllt, Verweise ziehen um.
import { historyOf } from "./history.js";
import { canonicalStringify, meetingTranscript, meetingBlocks, FIRST_KEY, dbops, isTrashed, keyBetween, plainText, setRelation, trashPages, type Block, type PropertyValue, type WorkspaceStore } from "@based/core";
import { objectLinks } from "../domain/links.js";
import { absorbIncoming, absorbLinks, absorbMentions, absorbPrivateNote, absorbRow } from "./absorb.js";
import { absorbDecisions, DECISION_TYPE, evidenceKeys, notedLines } from "./decisions.js";
import {
  allPeople, companiesGone, COMPANIES_DB_ID, P, PEOPLE_BLOCK_ID, PEOPLE_DB_ID, RHYTHMS, bump, companyItem, dateMs, dateValue, hasSpace, isRow, listPipelines, liveCompanies, liveRows,
  peopleByEmail, personItem, pipelineBlocks, prop, putDatabase, pv, related, selected, textOf, toMs, view, type CompanyItem, type PersonItem,
} from "./customers.js";
import { companyNameFromDomain, domainOfEmail, isCompanyDomain, isRoleAddress, normalizeEmail, parseDomains, personNameFromEmail } from "./domains.js";
import { RELATION_CHOICES, RELATION_TYPES } from "./types.js";

export const LINKS_BLOCK_ID = "00000000-0000-4000-8000-000000C12021";
export const LINKS_DB_ID = "00000000-0000-4000-8000-000000C12022";
const LINKS_VIEW_ID = "00000000-0000-4000-8000-000000C12023";

export { RELATION_CHOICES, RELATION_TYPES };

const DAY_MS = 86_400_000;

export interface RelationItem {
  /** Zeile in „Relationships“. */
  edgeID: string;
  /** Die andere Person. */
  personID: string;
  name: string;
  companyName?: string;
  /** Aus Sicht der gefragten Person: „Reports to“ bzw. „Manages“. */
  label: string;
  note?: string;
}

export type LinkResult = { edgeID: string; existed: boolean } | { error: "missing" | "same" | "type" };

/**
 * Die Datenbank „Relationships“ anlegen, wenn sie fehlt (feste IDs, eine Transaktion, kein Undo-Schritt). Vor einem
 * rückgängig machbaren Schritt aufrufen, nicht darin: Sonst nähme ein Undo die Datenbank auch anderen Geräten weg.
 */
export function ensureLinks(store: WorkspaceStore) {
  if (store.databases.has(LINKS_DB_ID)) return;
  store.transact("Set up Customers", (tx) => {
    const last = pipelineBlocks(store).at(-1)?.sk ?? store.blocks.get(PEOPLE_BLOCK_ID)?.sk;
    putDatabase(store, tx, {
      blockID: LINKS_BLOCK_ID, databaseID: LINKS_DB_ID, title: "Relationships", sk: keyBetween(last, undefined),
      properties: [
        prop("title", "Note", "title"),
        prop(P.from, "From", "relation", { relation: { databaseID: PEOPLE_DB_ID, limitOne: true } }),
        prop(P.kind, "Type", "select", { options: RELATION_TYPES.map((t) => ({ id: t.id, name: t.name, color: "gray" })) }),
        prop(P.to, "To", "relation", { relation: { databaseID: PEOPLE_DB_ID, limitOne: true } }),
      ],
      views: [view(store, LINKS_VIEW_ID, LINKS_DB_ID, LINKS_BLOCK_ID, "All relationships", "table", FIRST_KEY)],
    });
  }, { undoable: false });
}

const edges = (store: WorkspaceStore): Block[] => (store.databases.has(LINKS_DB_ID) ? liveRows(store, LINKS_DB_ID) : []);
const ends = (e: Block) => ({ from: related(e, P.from)[0], to: related(e, P.to)[0], kind: selected(e, P.kind) });
const isPerson = (b: Block | undefined): b is Block => isRow(b) && b.parent === "d:" + PEOPLE_DB_ID;
const isCompany = (b: Block | undefined): b is Block => isRow(b) && b.parent === "d:" + COMPANIES_DB_ID;

function kindLabel(store: WorkspaceStore, kind: string | undefined, reversed: boolean): string {
  const t = RELATION_TYPES.find((x) => x.id === kind);
  // Der Name der Option gilt (man darf ihn in der Datenbank ändern); die Gegenrichtung steht nur hier.
  const name = store.databases.get(LINKS_DB_ID)?.properties.find((p) => p.id === P.kind)?.options?.find((o) => o.id === kind)?.name;
  if (reversed && t?.reverse) return t.reverse;
  return name ?? t?.name ?? "Knows";
}

/**
 * Kennung einer Beziehung ohne ihre Zeile, und nur für die Arten, die Based mitbringt, solange sie so heißen: dieselbe Art zwischen
 * denselben, ohne Richtung nur bei beidseitigen. Was eine eigene oder umbenannte Art bedeutet, weiß Based nicht. Eine solche Zeile
 * steht für sich und ist nie ein Doppel, ebenso eine ohne lesbare Art.
 */
function edgeKey(store: WorkspaceStore, e: Block, { from = "", to = "", kind } = ends(e)): string {
  const known = RELATION_TYPES.find((t) => t.id === kind);
  const column = store.databases.get(LINKS_DB_ID)?.properties.find((c) => c.id === P.kind);
  if (!known || column?.options?.find((o) => o.id === kind)?.name !== known.name) return e.id;
  return JSON.stringify([kind, ...(known.reverse ? [from, to] : [from, to].sort())]);
}

/** Der Titel als Notiz. `undefined`: Er trägt mehr als reinen Text (eine Erwähnung, ein Format, ein unbekanntes Feld). */
function noteOf({ text }: Pick<Block, "text">): string | undefined {
  const bare = !Array.isArray(text) || text.every(({ t, m, ...more }) => typeof t === "string" && !Object.keys({ ...m, ...more }).length);
  return bare ? plainText(text ?? "") : undefined;
}

/**
 * Beziehungen einer Person, aus ihrer Sicht. Haben zwei Geräte dieselbe Beziehung angelegt, erscheint sie einmal; zwei
 * verschiedene Notizen bleiben beide sichtbar.
 */
export function relationsOf(store: WorkspaceStore, personID: string): RelationItem[] {
  const out: RelationItem[] = [], twins = new Map<string, RelationItem[]>();
  for (const e of edges(store)) {
    const { from, to, kind } = ends(e);
    if (from !== personID && to !== personID) continue;
    const other = store.blocks.get(from === personID ? to ?? "" : from ?? "");
    if (!isPerson(other)) continue;
    const p = personItem(store, other);
    const item: RelationItem = { edgeID: e.id, personID: other.id, name: p.name || p.email || "Untitled", label: kindLabel(store, kind, to === personID) };
    if (p.companyName) item.companyName = p.companyName;
    const note = plainText(e.text ?? "").trim();
    if (note) item.note = note;
    const key = edgeKey(store, e), known = twins.get(key) ?? [];
    if (known.some((x) => !note || x.note === note)) continue;
    const bare = known.find((x) => !x.note);
    if (bare) out.splice(out.indexOf(bare), 1);
    twins.set(key, [...known.filter((x) => x !== bare), item]);
    out.push(item);
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Art aus ID („crmRelReports“, „crmRelReports:reverse“) oder Name („manages“) lesen. */
export function parseRelationType(input: string | undefined): { id: string; reversed: boolean } | undefined {
  const q = (input ?? "").trim().toLowerCase();
  if (!q) return { id: RELATION_TYPES[0]!.id, reversed: false };
  for (const t of RELATION_TYPES) {
    if (q === t.id.toLowerCase() || q === t.name.toLowerCase()) return { id: t.id, reversed: false };
    if (t.reverse && (q === t.id.toLowerCase() + ":reverse" || q === t.reverse.toLowerCase())) return { id: t.id, reversed: true };
  }
  // „friend“, „colleague“ ohne das Verhältniswort
  const short = RELATION_TYPES.find((t) => q === t.name.toLowerCase().replace(/ (of|by|to)$/, ""));
  return short ? { id: short.id, reversed: false } : undefined;
}

/**
 * Zwei Personen verbinden: „from [Art] to“ („Jane reports to Omar“). Dieselbe Beziehung gibt es nur einmal – bei
 * Arten, die in beide Richtungen gelten, unabhängig von der Reihenfolge.
 */
export function link(store: WorkspaceStore, o: { fromID: string; toID: string; type?: string; note?: string }): LinkResult {
  const type = parseRelationType(o.type);
  if (!type) return { error: "type" };
  if (o.fromID === o.toID) return { error: "same" };
  if (!isPerson(store.blocks.get(o.fromID)) || !isPerson(store.blocks.get(o.toID))) return { error: "missing" };
  const [fromID, toID] = type.reversed ? [o.toID, o.fromID] : [o.fromID, o.toID];
  const symmetric = !RELATION_TYPES.find((t) => t.id === type.id)?.reverse;
  const existing = edges(store).find((e) => {
    const x = ends(e);
    return x.kind === type.id && ((x.from === fromID && x.to === toID) || (symmetric && x.from === toID && x.to === fromID));
  });
  if (existing) {
    if (o.note?.trim() && noteOf(existing)?.trim() === "") dbops.setRowTitle(store, existing.id, o.note.trim());
    return { edgeID: existing.id, existed: true };
  }
  ensureLinks(store);
  const values: Record<string, PropertyValue> = { [P.from]: pv("relation", [fromID]), [P.to]: pv("relation", [toID]), [P.kind]: pv("select", type.id) };
  const edgeID = dbops.addRow(store, LINKS_DB_ID, { title: o.note?.trim() ?? "", values });
  return edgeID ? { edgeID, existed: false } : { error: "missing" };
}

/** Was jede Zeile hat. Titel und Zellen prüft `isBare` selbst. */
const ROW_FIELDS: ReadonlySet<string> = new Set(["id", "type", "parent", "sk", "createdAt", "updatedAt", "createdBy", "updatedBy", "stamp", "text", "values"]);

/**
 * Genau so gespeichert, wie `link` es schreibt: je Seite eine Person und eine Art aus der Auswahl, in Spalten, die noch ihren Typ
 * haben. Nur dann steht `edgeKey` für die ganze Zeile. In einer umgestellten Spalte steht vielleicht eine Notiz.
 */
function isPlain(store: WorkspaceStore, e: Block): boolean {
  const { from, to, kind } = ends(e), columns = store.databases.get(LINKS_DB_ID)?.properties ?? [];
  const holds = (id: string, type: "relation" | "select", value: string | string[]) =>
    columns.find((c) => c.id === id)?.type === type && canonicalStringify(e.values?.[id] ?? null) === canonicalStringify(pv(type, value));
  return !!from && !!to && !!kind && holds(P.from, "relation", [from]) && holds(P.to, "relation", [to]) && holds(P.kind, "select", kind)
    && !!columns.find((c) => c.id === P.kind)?.options?.some((o) => o.id === kind);
}

/**
 * Eine Zeile, die außer Kennung, Platz und Zeitstempeln genau das ist, was `link` anlegt: kein Titel, kein Wert in einer weiteren
 * Spalte (auch kein „Nein“ und keine 0, nur eine vergebene Nummer), kein Feld, das Based hier nicht schreibt, auch kein
 * unbekanntes. Und kein anderer Block nennt sie, also kein Seiteninhalt, kein Kommentar und kein Link. Nur ihre Belege zählen nicht.
 */
function isBare(store: WorkspaceStore, e: Block): boolean {
  const own = new Set<string>([P.from, P.to, P.kind]), id = e.id.toUpperCase();
  const more = Object.entries(e).filter(([field, v]) => !ROW_FIELDS.has(field) && v !== undefined && !(field === "props" && !Object.keys(v as object).length));
  const plain = e.type === "page" && isPlain(store, e) && !more.length && noteOf(e) === ""
    && Object.entries(e.values ?? {}).every(([column, v]) => own.has(column) || v === undefined || Object.keys(v).join() === "uniqueID");
  if (!plain) return false;
  let named = false;
  store.scanBlocks([e.id], (b) => { named ||= b.id !== e.id && b.type !== DECISION_TYPE && JSON.stringify(b).toUpperCase().includes(id); }, { ignoreCase: true });
  return !named;
}

/**
 * Eine Beziehung lösen. Ein leeres Doppel von einem anderen Gerät stünde sonst gleich wieder da und geht mit. Eines mit
 * weiteren Personen, eigenem Inhalt, einer umgestellten Spalte, einem Kommentar oder einem Beleg aus einer anderen Quelle bleibt.
 */
export function unlink(store: WorkspaceStore, edgeID: string): boolean {
  const e = store.blocks.get(edgeID);
  if (!isRow(e) || e.parent !== "d:" + LINKS_DB_ID) return false;
  const key = edgeKey(store, e), twins = isPlain(store, e) ? edges(store).filter((x) => x.id !== edgeID && edgeKey(store, x) === key && isBare(store, x)) : [];
  const mine = new Set(twins.length ? evidenceKeys(store, edgeID) : []);
  trashPages(store, [edgeID, ...twins.map((x) => x.id).filter((id) => evidenceKeys(store, id).every((k) => mine.has(k)))]);
  return true;
}

// MARK: Netz

export interface NetworkNode {
  id: string;
  name: string;
  /** 0: die Person selbst, 1: direkt verbunden, 2: über eine Person aus Ring 1. */
  ring: 0 | 1 | 2;
  /** Ring 1: Beziehung aus Sicht der Person in der Mitte; Ring 2: aus Sicht von `via`. */
  label?: string;
  /** Ring 2: über wen (ID aus Ring 1). */
  via?: string;
}

export interface Network { nodes: NetworkNode[]; links: [string, string][]; more: number }

export const NETWORK_RING1 = 10;
export const NETWORK_RING2 = 12;

/** Das Netz um eine Person: wen sie kennt und wen diese kennen (zwei Schritte, gedeckelt). Gerechnet, nicht gespeichert. */
export function network(store: WorkspaceStore, personID: string): Network {
  const me = store.blocks.get(personID);
  if (!isPerson(me)) return { nodes: [], links: [], more: 0 };
  const p = personItem(store, me);
  const nodes: NetworkNode[] = [{ id: personID, name: p.name || p.email || "Untitled", ring: 0 }];
  const links: [string, string][] = [];
  const seen = new Set([personID]);
  let more = 0;
  const first = relationsOf(store, personID).filter((r) => (seen.has(r.personID) ? false : (seen.add(r.personID), true)));
  more += Math.max(0, first.length - NETWORK_RING1);
  const ring1 = first.slice(0, NETWORK_RING1);
  for (const r of ring1) {
    nodes.push({ id: r.personID, name: r.name, ring: 1, label: r.label });
    links.push([personID, r.personID]);
  }
  let outer = 0;
  for (const r of ring1) {
    for (const x of relationsOf(store, r.personID)) {
      if (x.personID === personID) continue;
      if (seen.has(x.personID)) {
        // Zwei Personen aus dem Netz kennen sich auch untereinander: nur die Linie.
        if (!links.some(([a, b]) => (a === r.personID && b === x.personID) || (a === x.personID && b === r.personID))) links.push([r.personID, x.personID]);
        continue;
      }
      if (outer >= NETWORK_RING2) { more += 1; continue; }
      seen.add(x.personID);
      outer += 1;
      nodes.push({ id: x.personID, name: x.name, ring: 2, label: x.label, via: r.personID });
      links.push([r.personID, x.personID]);
    }
  }
  return { nodes, links, more };
}

// MARK: In Kontakt bleiben

export interface Reconnect { id: string; name: string; companyName?: string; rhythm: string; lastMs?: number; dueMs: number }

/** Wann der nächste Kontakt fällig ist (ohne Abstand: nie). Ohne letzten Kontakt zählt der Tag des Anlegens. */
export function dueMs(person: Pick<PersonItem, "rhythm" | "lastMs">, createdMs: number): number | undefined {
  const r = RHYTHMS.find((x) => x.id === person.rhythm);
  return r ? (person.lastMs ?? createdMs) + r.days * DAY_MS : undefined;
}

/** Personen, bei denen der Kontakt fällig ist; die am längsten überfällige zuerst. */
export function reconnects(store: WorkspaceStore, nowMs: number): Reconnect[] {
  if (!hasSpace(store)) return [];
  const out: Reconnect[] = [];
  for (const b of liveRows(store, PEOPLE_DB_ID)) {
    const p = personItem(store, b);
    const due = p.archived ? undefined : dueMs(p, toMs(b.createdAt));
    if (due === undefined || due > nowMs) continue;
    const item: Reconnect = { id: p.id, name: p.name || p.email || "Untitled", rhythm: RHYTHMS.find((r) => r.id === p.rhythm)!.name, dueMs: due };
    if (p.companyName) item.companyName = p.companyName;
    if (p.lastMs !== undefined) item.lastMs = p.lastMs;
    out.push(item);
  }
  return out.sort((a, b) => a.dueMs - b.dueMs);
}

/** „Heute Kontakt gehabt“: letzter Kontakt der Person (und ihrer Firma) rückt vor, nie zurück. */
export function touch(store: WorkspaceStore, id: string, atMs: number): boolean {
  const b = store.blocks.get(id);
  if (!isPerson(b)) return false;
  store.atomic("Log contact", () => {
    bump(store, b, P.lastContacted, atMs);
    const company = related(b, P.company).map((c) => store.blocks.get(c)).find(isRow);
    if (company) bump(store, company, P.last, atMs);
  });
  return true;
}

// MARK: Vorschläge aus Kalender und Mail

/** Jemand, mit dem man zu tun hatte oder haben wird: Teilnehmer eines Termins, Absender einer Mail. */
export interface Encounter { source?: { kind: "calendar" | "mail" | "call"; id: string }; email: string; name?: string; title: string; atMs: number }

/** A selected call only. Never return transcript excerpts, draft segments or voice notes. */
export function reviewCalls(store: WorkspaceStore) {
  return meetingBlocks(store).filter(b => !isTrashed(store, b.id) && !b.props?.meeting?.voiceNote)
    .map(b => ({ id: b.id, title: plainText(b.text) || "Call", atMs: toMs(b.props?.meeting?.startedAt ?? b.createdAt) }))
    .sort((a, b) => b.atMs - a.atMs);
}

export function callEncounters(store: WorkspaceStore, id: string): Encounter[] {
  const call = reviewCalls(store).find(c => c.id === id);
  if (!call) return [];
  const addresses = new Set<string>();
  for (const attendee of store.blocks.get(id)?.props?.meeting?.attendees ?? []) {
    const email = normalizeEmail(attendee);
    if (email) addresses.add(email);
  }
  for (const segment of meetingTranscript(store, id, false)) {
    for (const match of segment.t.matchAll(/(?<![\w.+@-])[\w.+-]{1,64}@[\w-]+(?:\.[\w-]+)+\b/g)) {
      const email = normalizeEmail(match[0]);
      if (email) addresses.add(email);
    }
  }
  return [...addresses].map(email => ({ email, title: call.title, atMs: call.atMs, source: { kind: "call", id } }));
}

/**
 * Dieselben Anlässe, noch einmal gelesen: ein Gespräch aus dem Workspace, nie aus der Anfrage. Die Beteiligten von Mails und
 * Terminen stehen nicht im Workspace, sie gelten so, wie die Anfrage sie nennt.
 */
export function reread(store: WorkspaceStore, seen: readonly Encounter[]): Encounter[] {
  const calls = new Set(seen.flatMap(({ source }) => (source?.kind === "call" ? [source.id] : [])));
  return [...seen.filter(({ source }) => source?.kind !== "call"), ...[...calls].flatMap((id) => callEncounters(store, id))];
}

export interface ContactSuggestion {
  sources?: Encounter[];
  /** Was es schon gibt und gemeint sein könnte: gleicher Name (`name`), gleichnamige Firma mit anderer Domain (`company`) oder mehrere Firmen mit dieser Domain (`domain`). */
  unsure?: { reason: "name" | "company" | "domain" | (string & {}); id: string; name: string }[];
  email: string;
  name: string;
  /** Firma, zu der die Adresse gehört (bekannt oder aus der Domain benannt). */
  companyName?: string;
  /** Der nächste bzw. letzte Anlass und wie viele es insgesamt sind. */
  title: string;
  atMs: number;
  count: number;
}

export const SUGGESTIONS_MAX = 8;
const SYSTEM_DOMAIN = /(^|\.)(calendar\.google\.com|resource\.calendar\.google\.com|calendar\.apple\.com|icloud\.com\.invalid)$/;

// A refreshed thread or recording replaces the previous snapshot, even when
// participants changed. A recurring calendar event can have several dates.
export function currentEncounters(seen: readonly Encounter[]): Encounter[] {
  const latest = new Map<string, number>();
  const entries = seen.flatMap(row => {
    if (!Number.isFinite(row.atMs) || (row.source && !row.source.id.trim())) return [];
    const key = row.source && row.source.kind !== "calendar" ? JSON.stringify([row.source.kind, row.source.id]) : undefined;
    if (key) latest.set(key, Math.max(latest.get(key) ?? -Infinity, row.atMs));
    return [{ row, key }];
  });
  return entries.filter(({ row, key }) => !key || latest.get(key) === row.atMs).map(({ row }) => row);
}

/**
 * Wer noch nicht in Customers steht, aber in Terminen (oder Mails) vorkommt. Nichts wird angelegt oder gespeichert –
 * die Oberfläche zeigt die Liste, der Mensch übernimmt mit einem Klick. Nicht vorgeschlagen werden automatische
 * Absender, Räume und Kalender-Adressen und die eigene Adresse (wer in den meisten Anlässen steht, ist man selbst).
 */
export function suggestContacts(store: WorkspaceStore, seen: readonly Encounter[], limit = SUGGESTIONS_MAX, /** Aus dieser Quelle schon entschieden. */ decided?: (email: string, event: Encounter) => boolean): ContactSuggestion[] {
  const { list, own } = newcomers(store, seen, decided);
  return list.filter((x) => x.email !== own).sort((a, b) => b.count - a.count || a.atMs - b.atMs || a.email.localeCompare(b.email)).slice(0, limit);
}

/** Alle, die in diesen Anlässen vorkommen und noch nicht bekannt sind, und die vermutlich eigene Adresse. */
export function newcomers(store: WorkspaceStore, seen: readonly Encounter[], decided?: (email: string, event: Encounter) => boolean): { list: ContactSuggestion[]; own?: string } {
  // Etappe 4b: auch wer in deiner eigenen Personen-Datenbank steht, ist bekannt
  const known = peopleByEmail(store);
  // Ohne „Companies“ legt die Übernahme keine Firma an, also steht auch keine dabei
  const gone = companiesGone(store);
  const companies = new Map<string, string[]>();
  for (const b of liveCompanies(store)) for (const d of parseDomains(textOf(b, P.domain))) companies.set(d, [...(companies.get(d) ?? []), plainText(b.text ?? "").trim() || companyNameFromDomain(d)]);
  const byEmail = new Map<string, ContactSuggestion>();
  const occasions = new Set<string>();
  const unique = new Set<string>();
  const attendance = new Map<string, number>();
  for (const s of currentEncounters(seen)) {
    const email = normalizeEmail(s.email), domain = email ? domainOfEmail(email) : undefined;
    const occasion = JSON.stringify([s.source?.kind, s.source?.id ?? s.title, s.atMs]);
    if ((!s.source || s.source.kind === "calendar")) occasions.add(occasion);
    if (!email || !domain || isRoleAddress(email) || SYSTEM_DOMAIN.test(domain)) continue;
    const key = JSON.stringify([email, occasion]);
    if (unique.has(key)) continue;
    unique.add(key);
    if ((!s.source || s.source.kind === "calendar")) attendance.set(email, (attendance.get(email) ?? 0) + 1);
    if (decided?.(email, s)) continue;
    const cur = byEmail.get(email);
    if (cur) {
      cur.count += 1;
      if (s.source) (cur.sources ??= []).push(s);
      if (!s.name?.trim()) continue;
      if (cur.name === personNameFromEmail(email)) cur.name = s.name.trim();
      continue;
    }
    const item: ContactSuggestion = { email, name: s.name?.trim() || personNameFromEmail(email), title: s.title, atMs: s.atMs, count: 1 };
    if (s.source) item.sources = [s];
    // Mehrere Firmen mit dieser Domain: Welche gemeint ist, entscheidet der Mensch (suggestions.ts, `unsure`)
    const firms = companies.get(domain) ?? [];
    if (isCompanyDomain(domain) && firms.length < 2 && !gone) item.companyName = firms[0] ?? companyNameFromDomain(domain);
    byEmail.set(email, item);
  }
  // Die eigene Adresse: steht in mehr als der Hälfte der Anlässe (ab drei Anlässen) und häufiger als jede andere.
  const [first, second] = [...attendance].sort((a, b) => b[1] - a[1]);
  const own = occasions.size >= 3 && first && first[1] * 2 > occasions.size && first[1] > (second?.[1] ?? 0) ? first[0] : undefined;
  return { list: [...byEmail.values()].filter((x) => !known.has(x.email)), ...(own ? { own } : {}) };
}

// MARK: Verlauf (beim Lesen zusammengesetzt, nichts wird gespeichert)

export interface TimelineEvent {
  atMs: number;
  kind: "call" | "deal" | "relation" | "contact" | "added" | "history";
  title: string;
  detail?: string;
  /** Wohin der Eintrag führt: Aufnahme (Meeting-Block), Deal (Zeile) oder Person. */
  target?: { kind: "call" | "page" | "customer"; id: string };
  /** Bei einer Firma: um wen es geht. */
  who?: string;
}

/** Aufnahmen mit diesen Personen: sie sprechen oder nehmen teil (Name, Adresse) oder sind von Hand verbunden („Connected“). */
function meetingsOf(store: WorkspaceStore, people: readonly PersonItem[], ids: ReadonlySet<string>): TimelineEvent[] {
  const names = new Set<string>(), emails = new Set<string>();
  for (const p of people) {
    if (p.name.trim()) names.add(p.name.trim().toLowerCase());
    if (p.email) emails.add(p.email.toLowerCase());
  }
  const linked = new Set(objectLinks(store).flatMap(({ data: { a, b } }) => (ids.has(a.id) ? [b.id] : ids.has(b.id) ? [a.id] : [])));
  if (!names.size && !emails.size && !linked.size) return [];
  // A name alone cannot identify which of two contacts participated. Load the
  // directory only when there is a matching name without an explicit address.
  let ambiguous: Set<string> | undefined;
  const hit = (who: string) => {
    const w = who.trim().toLowerCase();
    const email = normalizeEmail(w);
    if (email) return emails.has(email);
    if (!names.has(w)) return false;
    if (!ambiguous) {
      ambiguous = new Set();
      const seen = new Set<string>();
      for (const person of allPeople(store)) {
        const name = person.name.trim().toLowerCase();
        if (seen.has(name)) ambiguous.add(name);
        seen.add(name);
      }
    }
    return !ambiguous.has(w);
  };
  const out: TimelineEvent[] = [];
  for (const b of meetingBlocks(store)) {
    if (isTrashed(store, b.id)) continue;
    const info = b.props?.meeting;
    if (!linked.has(b.id) && (info?.voiceNote || ![...(info?.speakers ?? []).map((s) => s.name), ...(info?.attendees ?? [])].some(hit))) continue;
    const e: TimelineEvent = { atMs: toMs(info?.startedAt ?? b.createdAt), kind: "call", title: plainText(b.text) || "Call", target: { kind: "call", id: b.id } };
    if (info?.duration !== undefined) e.detail = `${Math.max(1, Math.round(info.duration / 60))} min`;
    out.push(e);
  }
  return out;
}

/** Was mit dieser Person oder Firma war, neuestes zuerst. */
export function timeline(store: WorkspaceStore, id: string, limit = 50): TimelineEvent[] {
  const b = store.blocks.get(id);
  if (!isPerson(b) && !isCompany(b)) return [];
  const company = isCompany(b);
  const people = company ? related(b, P.people).map((p) => store.blocks.get(p)).filter(isPerson).map((p) => personItem(store, p)) : [personItem(store, b)];
  const out: TimelineEvent[] = [...meetingsOf(store, people, new Set([id, ...people.map((p) => p.id)]))];
  for (const p of listPipelines(store)) {
    if ((p.tracks === "company") !== company) continue;
    for (const row of liveRows(store, p.id)) {
      if (!related(row, P.record).includes(id)) continue;
      const stage = p.stages.find((s) => s.id === selected(row, P.stage))?.name;
      out.push({ atMs: toMs(row.createdAt), kind: "deal", title: `Added to ${p.name}`, ...(stage ? { detail: `Now at ${stage}` } : {}), target: { kind: "page", id: row.id } });
    }
  }
  // Geschriebener Verlauf (history.ts); bei einer Firma auch der ihrer Personen. Die Vermerke dazu werden dafür einmal gelesen.
  const lines = notedLines(store), now = Date.now();
  for (const e of historyOf(store, id, now, lines)) out.push({ atMs: e.atMs, kind: "history", title: e.text });
  if (company) for (const p of people) for (const e of historyOf(store, p.id, now, lines)) out.push({ atMs: e.atMs, kind: "history", title: e.text, who: p.name || p.email || "", target: { kind: "customer", id: p.id } });
  for (const p of people) {
    for (const r of relationsOf(store, p.id)) {
      const e = store.blocks.get(r.edgeID)!;
      out.push({ atMs: toMs(e.createdAt), kind: "relation", title: `${r.label} ${r.name}`, ...(r.note ? { detail: r.note } : {}), target: { kind: "customer", id: r.personID }, ...(company ? { who: p.name || p.email || "" } : {}) });
    }
    if (p.lastMs !== undefined && !out.some((e) => e.kind === "call" && Math.abs(e.atMs - p.lastMs!) < 60_000)) {
      out.push({ atMs: p.lastMs, kind: "contact", title: "In contact", ...(company ? { who: p.name || p.email || "", target: { kind: "customer" as const, id: p.id } } : {}) });
    }
  }
  out.push({ atMs: toMs(b.createdAt), kind: "added", title: "Added to People" });
  return out.sort((x, y) => y.atMs - x.atMs).slice(0, limit);
}

// MARK: Dubletten

const digits = (s: string | undefined) => (s ?? "").replace(/\D/g, "");

/** Andere Records, die vermutlich dasselbe meinen: gleicher Name, gleiche Domain (Firmen), gleiche Adresse oder Telefonnummer (Personen). */
export function duplicatesOf(store: WorkspaceStore, id: string): (PersonItem | CompanyItem)[] {
  const b = store.blocks.get(id);
  if (isCompany(b)) {
    const me = companyItem(b), name = me.name.trim().toLowerCase();
    return liveRows(store, COMPANIES_DB_ID).filter((o) => o.id !== id).map(companyItem)
      .filter((c) => (name !== "" && c.name.trim().toLowerCase() === name) || c.domains.some((d) => isCompanyDomain(d) && me.domains.includes(d)));
  }
  if (!isPerson(b)) return [];
  const me = personItem(store, b), name = me.name.trim().toLowerCase(), phone = digits(me.phone), email = normalizeEmail(me.email ?? "");
  if (!name && phone.length < 6 && !email) return [];
  return liveRows(store, PEOPLE_DB_ID).filter((o) => o.id !== id).map((o) => personItem(store, o))
    .filter((p) => (name !== "" && p.name.trim().toLowerCase() === name) || (phone.length >= 6 && digits(p.phone) === phone) || (email !== undefined && normalizeEmail(p.email ?? "") === email));
}

/** Spalten mit eigener Regel beim Zusammenführen: Archivzustand bleibt, Datum rückt vor, Domains und Personen kommen zusammen. */
const OWN_RULES: ReadonlySet<string> = new Set([P.archived, P.last, P.lastContacted, P.domain, P.people]);

/**
 * Dieselbe Beziehung stand an beiden Personen: Die behaltene Zeile übernimmt Notiz und Belege der anderen. `false`: Auf der anderen
 * steht mehr als das, oder die Notizen lassen sich nicht verbinden. Dann bleiben beide stehen.
 */
function absorbEdge(store: WorkspaceStore, keepID: string, drop: Block): boolean {
  const mine = noteOf(store.blocks.get(keepID)!)?.trim(), theirs = noteOf(drop)?.trim();
  if (theirs === undefined || (theirs && mine === undefined) || !isBare(store, { ...drop, text: "" })) return false;
  if (theirs && theirs !== mine) dbops.setRowTitle(store, keepID, mine ? `${mine} · ${theirs}` : theirs);
  absorbDecisions(store, keepID, drop.id);
  return true;
}

/**
 * `dropID` in `keepID` zusammenführen (beide Personen oder beide Firmen). Der behaltene Record gewinnt; was bei ihm
 * leer ist, kommt vom anderen. Deals, Beziehungen, (bei Firmen) Personen, Notizen, private Notiz, Verbindungen von
 * Hand und Erwähnungen ziehen um (absorb.ts), der andere Record geht in den Papierkorb. Ein Undo-Schritt.
 */
export function merge(store: WorkspaceStore, keepID: string, dropID: string): boolean {
  const keep = store.blocks.get(keepID), drop = store.blocks.get(dropID);
  if (keepID === dropID || !isRow(keep) || !isRow(drop) || keep.parent !== drop.parent) return false;
  const company = isCompany(keep);
  if (!company && !isPerson(keep)) return false;
  store.atomic(company ? "Merge companies" : "Merge people", () => {
    absorbRow(store, keepID, dropID, OWN_RULES);
    if (company) {
      const all = [...new Set([...parseDomains(textOf(keep, P.domain)), ...parseDomains(textOf(drop, P.domain))])];
      if (all.length) dbops.setValue(store, keepID, P.domain, pv("text", all.join(", ")));
    }
    for (const id of [P.last, P.lastContacted]) {
      const t = dateMs(drop, id);
      if (t !== undefined && t > (dateMs(keep, id) ?? 0)) dbops.setValue(store, keepID, id, dateValue(t));
    }
    if (company) {
      for (const person of related(drop, P.people)) if (isRow(store.blocks.get(person))) setRelation(store, person, P.company, [keepID]);
    } else {
      // Beziehungen umhängen; was dadurch doppelt oder zur Beziehung mit sich selbst würde, entfällt, wenn sonst nichts darauf steht.
      const touches = (e: Block) => ends(e).from === dropID || ends(e).to === dropID;
      const seen = new Map(edges(store).filter((e) => !touches(e)).map((e) => [edgeKey(store, e), e.id] as const));
      for (const e of edges(store).filter(touches)) {
        const x = ends(e), from = x.from === dropID ? keepID : x.from, to = x.to === dropID ? keepID : x.to;
        const key = edgeKey(store, e, { from, to, kind: x.kind }), twin = seen.get(key);
        if (from === to ? isBare(store, e) : twin && absorbEdge(store, twin, e)) {
          trashPages(store, [e.id]);
          continue;
        }
        seen.set(key, twin ?? e.id);
        if (x.from === dropID) setRelation(store, e.id, P.from, [keepID]);
        if (x.to === dropID) setRelation(store, e.id, P.to, [keepID]);
      }
    }
    for (const p of listPipelines(store)) {
      if ((p.tracks === "company") !== company) continue;
      const rows = liveRows(store, p.id);
      const has = rows.find((r) => related(r, P.record).includes(keepID));
      for (const r of rows) {
        if (!related(r, P.record).includes(dropID)) continue;
        // Eine Person steht in einer Pipeline nur einmal: der Eintrag der behaltenen bekommt, was ihm fehlt.
        if (!company && has) {
          absorbRow(store, has.id, r.id, new Set([P.record]));
          absorbLinks(store, has.id, r.id);
          absorbIncoming(store, has.id, r.id);
          absorbMentions(store, has.id, r.id);
          trashPages(store, [r.id]);
        }
        else setRelation(store, r.id, P.record, [keepID]);
      }
    }
    absorbPrivateNote(store, keepID, dropID);
    absorbDecisions(store, keepID, dropID);
    absorbLinks(store, keepID, dropID);
    absorbIncoming(store, keepID, dropID);
    absorbMentions(store, keepID, dropID);
    trashPages(store, [dropID]);
  });
  return true;
}
