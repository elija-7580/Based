// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Vorschläge aus Terminen, Mails und Gesprächen prüfen, übernehmen oder ablehnen (#727). relations.ts findet Personen,
// review.ts Kollegen und Änderungen an Deals, decisions.ts merkt sich, was entschieden ist. Hier läuft nichts von selbst:
// Übernommen wird, was ein Mensch bestätigt, und nur, solange der angezeigte Wert noch gilt.
import { dbops, domainOfEmail, isCompanyDomain, isTrashed, normalizeEmail, type WorkspaceStore } from "@based/core";
import { allPeople, companiesGone, companyItem, createContact, ensurePeopleColumns, ensureSpace, isRow, liveCompanies, peopleByEmail, updateRecord, type CompanyItem, type Created } from "./customers.js";
import { decide, decisionsIn, relationOf, type Decisions, type Subject } from "./decisions.js";
import { ensureLinks, link, newcomers, reread, suggestContacts, SUGGESTIONS_MAX, type ContactSuggestion, type Encounter } from "./relations.js";
import { dealNow, offeredNow, review, sourceKey, type ReviewAction, type UnclearMatch } from "./review.js";

export interface Suggestions {
  list: ContactSuggestion[];
  actions: ReviewAction[];
  /** Anlässe, die nicht eindeutig zuzuordnen sind: mit Auswahl, nie als fertiger Vorschlag. */
  unclear: UnclearMatch[];
}

const same = (s: string) => s.trim().toLowerCase();

const companiesOf = (store: WorkspaceStore): CompanyItem[] => liveCompanies(store).map(companyItem).filter((c) => !isTrashed(store, c.id));

/** Wem diese Adresse gehören kann. Eine private Domain sagt nichts über die Firma, auch wenn sie dort eingetragen ist. */
const firmsOf = (companies: readonly CompanyItem[], email: string): CompanyItem[] => {
  const domain = domainOfEmail(email) ?? "";
  return isCompanyDomain(domain) ? companies.filter((c) => c.domains.includes(domain)) : [];
};

/** Wen oder was ein Vorschlag meinen könnte, das es schon gibt. Nur ein Hinweis: Zusammengeführt wird nichts. */
function withDoubts(store: WorkspaceStore, list: readonly ContactSuggestion[]): ContactSuggestion[] {
  if (!list.length) return [];
  const people = allPeople(store), companies = companiesOf(store);
  return list.map((item) => {
    const company = item.companyName, sameDomain = firmsOf(companies, item.email);
    const unsure = [
      ...people.filter((p) => same(p.name) === same(item.name)).map(({ id, name }) => ({ reason: "name", id, name })),
      ...(sameDomain.length > 1 ? sameDomain.map(({ id, name }) => ({ reason: "domain", id, name })) : []),
      ...(company && !sameDomain.length ? companies.filter((c) => same(c.name) === same(company)).map(({ id, name }) => ({ reason: "company", id, name })) : []),
    ];
    return unsure.length ? { ...item, unsure } : item;
  });
}

/** Wer neu ist, ohne was schon entschieden wurde. */
export function openContacts(store: WorkspaceStore, seen: readonly Encounter[]): ContactSuggestion[] {
  const decided = decisionsIn(store);
  return withDoubts(store, suggestContacts(store, seen, SUGGESTIONS_MAX, (email, event) => decided.has(["person", email], event)));
}

export const openSuggestions = (store: WorkspaceStore, seen: readonly Encounter[]): Suggestions => ({ list: openContacts(store, seen), ...review(store, seen, decisionsIn(store)) });

/** Die vorgeschlagenen Adressen, wie sie an den Quellen stehen. Nur sie machen den Vorschlag aus, nicht eine beim Übernehmen berichtigte. */
const addressesOf = (sources: readonly Encounter[]): string[] => [...new Set(sources.flatMap((s) => normalizeEmail(s.email) ?? []))];

function subjectsOf(item: ReviewAction | UnclearMatch): Subject[] {
  if ("candidates" in item) return item.reason === "deal" ? item.candidates.flatMap(({ deal }) => (deal ? [["deal", deal.rowID, deal.field, deal.candidate] as const] : [])) : [["match", normalizeEmail(item.event.email) ?? ""]];
  return [...(item.colleague ? [relationOf(item.person.id, item.colleague.id)] : []), ...(item.deal ? [["deal", item.deal.rowID, item.deal.field, item.deal.candidate] as const] : [])];
}

/**
 * Was diese Quellen heute über die eine Adresse sagen, die an ihnen steht, mit genau diesen Quellen. `undefined`: Es gibt die
 * Person inzwischen, oder eine der Quellen nennt sie nicht mehr. Die eigene Adresse lässt sich an einzelnen Quellen nicht
 * erkennen, darum geht es hier nicht um sie.
 */
function contactNow(store: WorkspaceStore, sources: readonly Encounter[]): ContactSuggestion | undefined {
  const [email, ...others] = addressesOf(sources), asked = new Set(sources.map(sourceKey));
  if (!email || others.length) return undefined;
  const now = newcomers(store, reread(store, sources)).list.find((c) => c.email === email);
  const offered = (now?.sources ?? []).filter((s) => asked.delete(sourceKey(s)));
  return now && !asked.size ? { ...now, sources: offered } : undefined;
}

type NotWritten = { error: "write" };

/** Erfolg gilt erst nach dem Speichern: Scheitert es, nimmt der Store die Änderung zurück und lässt sich nur noch lesen. */
function written<T>(store: WorkspaceStore, name: string, body: () => T): T | NotWritten {
  if (store.isReadOnly) return { error: "write" };
  const result = store.atomic(name, body);
  return store.isReadOnly ? { error: "write" } : result;
}

/**
 * Ablehnen: kommt aus diesen Quellen nicht wieder. Ein neuer Anlass darf erneut vorschlagen. `outdated`: So steht der Vorschlag
 * nicht mehr da. Gespeichert wird dann nichts, sonst wäre etwas abgelehnt, das niemand gesehen hat.
 */
export function dismissSuggestion(store: WorkspaceStore, item: ContactSuggestion | ReviewAction | UnclearMatch): { dismissed: number } | NotWritten | { error: "source" | "outdated" } {
  const sources = ("event" in item ? [item.event] : item.sources ?? []).filter((s) => s.source);
  if (!sources.length) return { error: "source" };
  const now = "event" in item ? offeredNow(store, item, decisionsIn(store)) : contactNow(store, sources);
  if (!now || (!("event" in now) && now.email !== normalizeEmail((item as ContactSuggestion).email))) return { error: "outdated" };
  const [subjects, events]: [Subject[], readonly Encounter[]] = "event" in now ? [subjectsOf(now), [now.event]] : [[["person", now.email]], now.sources ?? []];
  return written(store, "Dismiss suggestion", () => ({ dismissed: decide(store, subjects, events) }));
}

/**
 * Was zu genau diesem Vorschlag schon entschieden ist. Abgelehnt: Er gilt nicht mehr, auch wenn ihn noch jemand vor sich hat oder
 * ein anderes Gerät ihn übernommen hat. Übernommen: das vorhandene Ergebnis, oder dass es inzwischen entfernt ist.
 */
function settled(store: WorkspaceStore, decided: Decisions, subjects: readonly Subject[], events: readonly Encounter[]): Created | { error: "removed" | "outdated" } | undefined {
  const asked = subjects.flatMap((subject) => events.map((event) => [subject, event] as const));
  if (asked.some(([subject, event]) => decided.dismissed(subject, event))) return { error: "outdated" };
  const targets = asked.flatMap(([subject, event]) => decided.targets(subject, event));
  if (!targets.length) return undefined;
  const id = targets.find((t) => isRow(store.blocks.get(t)) && !isTrashed(store, t));
  return id ? { id, existed: true } : { error: "removed" };
}

export interface AcceptContact {
  name: string;
  email: string;
  linkCompany: boolean;
  rhythm: string;
  /** Woher der Vorschlag kam, je Quelle mit der vorgeschlagenen Adresse; `email` ist die eingetragene. Ohne bleibt die Übernahme ohne Beleg. */
  sources?: readonly Encounter[];
  /** Die Firma, die am Vorschlag stand. Steht dort heute eine andere, ist es `outdated`. */
  companyName?: string;
  /** Welche Firma gemeint ist, wenn mehrere diese Domain haben (`unsure`). Ohne Auswahl bleibt die Person ohne Firma. */
  companyID?: string;
}

/**
 * Person aus einem Vorschlag anlegen, solange seine Quellen sie noch nennen und es sie noch nicht gibt, sonst `outdated`. Wurde die
 * Adresse dabei auf eine korrigiert, die es schon gibt, bleibt alles, wie es ist: Der Beleg geht an diese Person, wenn es genau eine
 * ist und sie im CRM steht.
 * Die Kennung ist zufällig: Übernehmen zwei Geräte zugleich, stehen zwei Personen da, die `duplicatesOf` nennt. Mit einer
 * gemeinsamen Kennung gälte nur der spätere Stand, und was am anderen Gerät von Hand dazukam, wäre still weg.
 */
export function acceptContact(store: WorkspaceStore, q: AcceptContact): Created | NotWritten | { error: "removed" | "outdated" } {
  const email = normalizeEmail(q.email), given = (q.sources ?? []).filter((s) => s.source), subjects = addressesOf(given).map((e): Subject => ["person", e]);
  const before = settled(store, decisionsIn(store), subjects, given);
  if (before) return before;
  const now = given.length ? contactNow(store, given) : undefined, sources = now?.sources ?? [];
  const known = given.length ? peopleByEmail(store).get(email ?? "") ?? [] : [];
  if (given.length) {
    if (!now || known.length > 1 || known.some((p) => p.source) || (q.companyName !== undefined && q.companyName !== now.companyName)) return { error: "outdated" };
  }
  const firms = email ? firmsOf(companiesOf(store), email) : [];
  if (q.companyID !== undefined && !firms.some((c) => c.id === q.companyID)) return { error: "outdated" };
  const chosen = q.linkCompany ? q.companyID : undefined;
  // Die Einrichtung gehört nicht in den Schritt, den Undo zurücknimmt: Andere Geräte arbeiten vielleicht schon darin.
  if (!store.isReadOnly) {
    ensureSpace(store);
    if (q.rhythm) ensurePeopleColumns(store);
  }
  const result = written(store, "Add suggested person", () => {
    const made = known[0] ? { id: known[0].id, existed: true } : createContact(store, {
      name: q.name, email: q.email, linkCompany: q.linkCompany && !chosen && firms.length < 2 && !companiesGone(store), searched: !!given.length, ...(chosen ? { companyID: chosen } : {}),
    });
    if (!made.existed && q.rhythm) updateRecord(store, made.id, { rhythm: q.rhythm });
    if (sources.length) decide(store, subjects, sources, { target: made.id });
    return made;
  });
  // Der heutige Dialog gibt keine Quellen mit und zeigt nur geworfene Fehler.
  if ("error" in result && result.error === "write" && !q.sources) throw new Error("Saving failed. Nothing was changed.");
  return result;
}

export type ApplyResult = Created | NotWritten
  /** `removed`: schon übernommen und seitdem entfernt. `outdated`: abgelehnt, oder Kontakt, Firma oder Deal passen nicht mehr zum Vorschlag. */
  | { error: "missing" | "source" | "removed" | "outdated" }
  | { error: "changed"; /** Was jetzt dasteht. */ current: string };

/** Einen Vorschlag aus `actions` übernehmen: Kollegen verbinden oder einen Wert am Deal setzen. */
export function applySuggestion(store: WorkspaceStore, item: ReviewAction): ApplyResult {
  const { event, person, colleague, deal } = item;
  if (!event.source) return { error: "source" };
  const decided = decisionsIn(store);
  if (colleague) {
    const before = settled(store, decided, [relationOf(person.id, colleague.id)], [event]);
    if (before) return before;
    const now = offeredNow(store, item, decided), other = now?.colleague;
    if (!other) return { error: "outdated" };
    if (!store.isReadOnly) ensureLinks(store);
    return written(store, "Apply suggestion", (): ApplyResult => {
      const made = link(store, { fromID: now.person.id, toID: other.id, type: "crmRelColleague" });
      if ("error" in made) return { error: "missing" };
      decide(store, [relationOf(now.person.id, other.id)], [now.event], { target: made.edgeID });
      return { id: made.edgeID, existed: made.existed };
    });
  }
  if (!deal) return { error: "missing" };
  const subject: Subject = ["deal", deal.rowID, deal.field, deal.candidate];
  // Schon übernommen: Was seitdem von Hand geändert wurde, bleibt.
  const before = settled(store, decided, [subject], [event]);
  if (before) return before;
  const change = dealNow(store, event, person.id, deal.rowID);
  if (typeof change === "string") return { error: change };
  if (change.field !== deal.field || change.candidate !== deal.candidate || change.current !== deal.current || change.was !== deal.was) return { error: "changed", current: change.current };
  const now = offeredNow(store, item, decided), rowID = now?.deal?.rowID;
  if (!rowID) return { error: "outdated" };
  // `dealNow` liest nur eine Zelle, in der genau das steht, was die Vorschau zeigt. Mehr kann hier nicht verloren gehen.
  const was = store.blocks.get(rowID)?.values?.[change.write.propertyID] ?? null;
  return written(store, "Apply suggestion", (): ApplyResult => {
    dbops.setValue(store, rowID, change.write.propertyID, change.write.value);
    decide(store, [["deal", rowID, change.field, change.candidate]], [now.event], { target: rowID, field: change.field, before: change.current, after: change.candidate, cell: { id: change.write.propertyID, was } });
    return { id: rowID, existed: false };
  });
}
