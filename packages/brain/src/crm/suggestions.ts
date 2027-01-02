// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Vorschläge aus Terminen, Mails und Gesprächen prüfen, übernehmen oder ablehnen (#727). relations.ts findet Personen,
// review.ts Kollegen und Änderungen an Deals, decisions.ts merkt sich, was entschieden ist. Hier läuft nichts von selbst:
// Übernommen wird, was ein Mensch bestätigt, und nur, solange der angezeigte Wert noch gilt.
import { dbops, domainOfEmail, isTrashed, normalizeEmail, type WorkspaceStore } from "@based/core";
import { allPeople, companyItem, COMPANIES_DB_ID, createContact, hasSpace, isRow, liveRows, personByEmail, updateRecord, type CompanyItem, type Created } from "./customers.js";
import { decide, decisionsIn, relationOf, type Subject } from "./decisions.js";
import { link, suggestContacts, SUGGESTIONS_MAX, type ContactSuggestion, type Encounter } from "./relations.js";
import { dealNow, review, stillColleagues, type ReviewAction, type UnclearMatch } from "./review.js";

export interface Suggestions {
  list: ContactSuggestion[];
  actions: ReviewAction[];
  /** Anlässe, die nicht eindeutig zuzuordnen sind: mit Auswahl, nie als fertiger Vorschlag. */
  unclear: UnclearMatch[];
}

const same = (s: string) => s.trim().toLowerCase();

const companiesOf = (store: WorkspaceStore): CompanyItem[] => (hasSpace(store) ? liveRows(store, COMPANIES_DB_ID).map(companyItem) : []);

/** Wen oder was ein Vorschlag meinen könnte, das es schon gibt. Nur ein Hinweis: Zusammengeführt wird nichts. */
function withDoubts(store: WorkspaceStore, list: readonly ContactSuggestion[]): ContactSuggestion[] {
  if (!list.length) return [];
  const people = allPeople(store), companies = companiesOf(store);
  return list.map((item) => {
    const domain = domainOfEmail(item.email) ?? "", company = item.companyName, sameDomain = companies.filter((c) => c.domains.includes(domain));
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
  return withDoubts(store, suggestContacts(store, seen, SUGGESTIONS_MAX, (email, source) => decided.has(["person", email], source)));
}

export const openSuggestions = (store: WorkspaceStore, seen: readonly Encounter[]): Suggestions => ({ list: openContacts(store, seen), ...review(store, seen, decisionsIn(store)) });

function subjectsOf(item: ContactSuggestion | ReviewAction | UnclearMatch): Subject[] {
  if ("candidates" in item) return item.reason === "deal" ? item.candidates.flatMap(({ deal }) => (deal ? [["deal", deal.rowID, deal.field, deal.candidate] as const] : [])) : [["match", normalizeEmail(item.event.email) ?? ""]];
  if (!("event" in item)) return [["person", normalizeEmail(item.email) ?? ""]];
  return [...(item.colleague ? [relationOf(item.person.id, item.colleague.id)] : []), ...(item.deal ? [["deal", item.deal.rowID, item.deal.field, item.deal.candidate] as const] : [])];
}

type NotWritten = { error: "write" };

/** Erfolg gilt erst nach dem Speichern: Scheitert es, nimmt der Store die Änderung zurück und lässt sich nur noch lesen. */
function written<T>(store: WorkspaceStore, name: string, body: () => T): T | NotWritten {
  if (store.isReadOnly) return { error: "write" };
  const result = store.atomic(name, body);
  return store.isReadOnly ? { error: "write" } : result;
}

/** Ablehnen: kommt aus diesen Quellen nicht wieder. Ein neuer Anlass darf erneut vorschlagen. */
export function dismissSuggestion(store: WorkspaceStore, item: ContactSuggestion | ReviewAction | UnclearMatch): { dismissed: number } | NotWritten | { error: "source" } {
  return written(store, "Dismiss suggestion", () => {
    const dismissed = decide(store, subjectsOf(item), "event" in item ? [item.event] : item.sources ?? []);
    return dismissed ? { dismissed } : { error: "source" };
  });
}

/** Was eine frühere Übernahme aus denselben Quellen ergab: das vorhandene Ergebnis, oder dass es inzwischen entfernt ist. */
function earlier(store: WorkspaceStore, subject: Subject, events: readonly Encounter[], decided = decisionsIn(store)): Created | { error: "removed" } | undefined {
  const targets = events.flatMap(({ source }) => (source ? decided.targets(subject, source) : []));
  if (!targets.length) return undefined;
  const id = targets.find((t) => isRow(store.blocks.get(t)) && !isTrashed(store, t));
  return id ? { id, existed: true } : { error: "removed" };
}

export interface AcceptContact {
  name: string;
  email: string;
  linkCompany: boolean;
  rhythm: string;
  /** Woher der Vorschlag kam; ohne bleibt die Übernahme ohne Beleg. */
  sources?: readonly Encounter[];
  /** Welche Firma gemeint ist, wenn mehrere diese Domain haben (`unsure`). Ohne Auswahl bleibt die Person ohne Firma. */
  companyID?: string;
}

/**
 * Person aus einem Vorschlag anlegen. Gibt es die Adresse schon, bleibt alles, wie es ist. Die Kennung ist zufällig: Übernehmen
 * zwei Geräte zugleich, stehen zwei Personen da, die `duplicatesOf` nennt. Mit einer gemeinsamen Kennung gälte nur der spätere
 * Stand, und was am anderen Gerät von Hand dazukam, wäre still weg.
 */
export function acceptContact(store: WorkspaceStore, q: AcceptContact): Created | NotWritten | { error: "removed" } {
  const email = normalizeEmail(q.email), sources = q.sources ?? [];
  const result = written(store, "Add suggested person", () => {
    const known = email && hasSpace(store) && personByEmail(store, email);
    const before = email && !known ? earlier(store, ["person", email], sources) : undefined;
    if (before) return before;
    const firms = email ? companiesOf(store).filter((c) => c.domains.includes(domainOfEmail(email) ?? "")) : [];
    const chosen = q.linkCompany && firms.length > 1 ? firms.find((c) => c.id === q.companyID) : undefined;
    const made = createContact(store, { name: q.name, email: q.email, linkCompany: q.linkCompany && firms.length < 2, ...(chosen ? { companyID: chosen.id } : {}) });
    if (!made.existed && q.rhythm) updateRecord(store, made.id, { rhythm: q.rhythm });
    if (email && sources.length) decide(store, [["person", email]], sources, { target: made.id });
    return made;
  });
  // Der heutige Dialog gibt keine Quellen mit und zeigt nur geworfene Fehler.
  if ("error" in result && result.error === "write" && !q.sources) throw new Error("Saving failed. Nothing was changed.");
  return result;
}

export type ApplyResult = Created | NotWritten
  /** `removed`: schon übernommen und seitdem entfernt. `outdated`: Kontakt, Firma oder Deal passen nicht mehr zum Vorschlag. */
  | { error: "missing" | "source" | "removed" | "outdated" }
  | { error: "changed"; /** Was jetzt dasteht. */ current: string };

/** Einen Vorschlag aus `actions` übernehmen: Kollegen verbinden oder einen Wert am Deal setzen. */
export function applySuggestion(store: WorkspaceStore, { event, person, colleague, deal }: ReviewAction): ApplyResult {
  if (!event.source) return { error: "source" };
  if (colleague) {
    const pair = relationOf(person.id, colleague.id), before = earlier(store, pair, [event]);
    if (before) return before;
    if (!stillColleagues(store, event, person.id, colleague.id)) return { error: "outdated" };
    return written(store, "Apply suggestion", (): ApplyResult => {
      const made = link(store, { fromID: person.id, toID: colleague.id, type: "crmRelColleague" });
      if ("error" in made) return { error: "missing" };
      decide(store, [pair], [event], { target: made.edgeID });
      return { id: made.edgeID, existed: made.existed };
    });
  }
  if (!deal) return { error: "missing" };
  const subject: Subject = ["deal", deal.rowID, deal.field, deal.candidate], decided = decisionsIn(store);
  // Schon übernommen: Was seitdem von Hand geändert wurde, bleibt.
  const before = earlier(store, subject, [event], decided);
  if (before) return before;
  const change = dealNow(store, event, person.id, deal.rowID);
  if (typeof change === "string") return { error: change };
  if (change.field !== deal.field || change.candidate !== deal.candidate || change.current !== deal.current || change.basis !== deal.basis) return { error: "changed", current: change.current };
  if (event.atMs < decided.newest(deal.rowID, change.field)) return { error: "outdated" };
  return written(store, "Apply suggestion", (): ApplyResult => {
    dbops.setValue(store, deal.rowID, change.write.propertyID, change.write.value);
    decide(store, [subject], [event], { target: deal.rowID, field: change.field, before: change.current, after: change.candidate });
    return { id: deal.rowID, existed: false };
  });
}
