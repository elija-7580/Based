// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Vorschläge aus Terminen, Mails und Gesprächen prüfen, übernehmen oder ablehnen (#727). relations.ts findet Personen,
// review.ts Kollegen und Änderungen an Deals, decisions.ts merkt sich, was entschieden ist. Hier läuft nichts von selbst:
// Übernommen wird, was ein Mensch bestätigt, und nur, solange der angezeigte Wert noch gilt.
import { dbops, domainOfEmail, keyOf, normalizeEmail, type WorkspaceStore } from "@based/core";
import { allPeople, companyItem, COMPANIES_DB_ID, createContact, hasSpace, liveRows, updateRecord, type Created } from "./customers.js";
import { decide, decidedIn, type Subject } from "./decisions.js";
import { link, suggestContacts, SUGGESTIONS_MAX, type ContactSuggestion, type Encounter } from "./relations.js";
import { dealChange, review, type ReviewAction, type UnclearMatch } from "./review.js";

export interface Suggestions {
  list: ContactSuggestion[];
  actions: ReviewAction[];
  /** Anlässe, die nicht eindeutig zuzuordnen sind: mit Auswahl, nie als fertiger Vorschlag. */
  unclear: UnclearMatch[];
}

const same = (s: string) => s.trim().toLowerCase();

/** Wen oder was ein Vorschlag meinen könnte, das es schon gibt. Nur ein Hinweis: Zusammengeführt wird nichts. */
function withDoubts(store: WorkspaceStore, list: readonly ContactSuggestion[]): ContactSuggestion[] {
  if (!list.length) return [];
  const people = allPeople(store), companies = hasSpace(store) ? liveRows(store, COMPANIES_DB_ID).map(companyItem) : [];
  return list.map((item) => {
    const domain = domainOfEmail(item.email) ?? "", company = item.companyName;
    const unsure = [
      ...people.filter((p) => same(p.name) === same(item.name)).map(({ id, name }) => ({ reason: "name", id, name })),
      ...(company && !companies.some((c) => c.domains.includes(domain)) ? companies.filter((c) => same(c.name) === same(company)).map(({ id, name }) => ({ reason: "company", id, name })) : []),
    ];
    return unsure.length ? { ...item, unsure } : item;
  });
}

/** Wer neu ist, ohne was schon entschieden wurde. */
export function openContacts(store: WorkspaceStore, seen: readonly Encounter[]): ContactSuggestion[] {
  const decided = decidedIn(store);
  return withDoubts(store, suggestContacts(store, seen, SUGGESTIONS_MAX, (email, source) => decided(["person", email], source)));
}

export const openSuggestions = (store: WorkspaceStore, seen: readonly Encounter[]): Suggestions => ({ list: openContacts(store, seen), ...review(store, seen, decidedIn(store)) });

const relationOf = (a: string, b: string): Subject => (a < b ? ["relation", a, b] : ["relation", b, a]);

function subjectsOf(item: ContactSuggestion | ReviewAction | UnclearMatch): Subject[] {
  if ("candidates" in item) return item.reason === "deal" ? item.candidates.flatMap(({ deal }) => (deal ? [["deal", deal.rowID, deal.field, deal.candidate] as const] : [])) : [["match", normalizeEmail(item.event.email) ?? ""]];
  if (!("event" in item)) return [["person", normalizeEmail(item.email) ?? ""]];
  return [...(item.colleague ? [relationOf(item.person.id, item.colleague.id)] : []), ...(item.deal ? [["deal", item.deal.rowID, item.deal.field, item.deal.candidate] as const] : [])];
}

/** Ablehnen: kommt aus diesen Quellen nicht wieder. Ein neuer Anlass darf erneut vorschlagen. */
export function dismissSuggestion(store: WorkspaceStore, item: ContactSuggestion | ReviewAction | UnclearMatch): { dismissed: number } | { error: "source" } {
  const dismissed = decide(store, subjectsOf(item), "event" in item ? [item.event] : item.sources ?? []);
  return dismissed ? { dismissed } : { error: "source" };
}

export interface AcceptContact { name: string; email: string; linkCompany: boolean; rhythm: string; /** Woher der Vorschlag kam; ohne bleibt die Übernahme ohne Beleg. */ sources?: readonly Encounter[] }

/**
 * Person aus einem Vorschlag anlegen. Gibt es die Adresse schon, bleibt alles, wie es ist. Die Kennung ist zufällig: Übernehmen
 * zwei Geräte zugleich, stehen zwei Personen da, die `duplicatesOf` nennt. Mit einer gemeinsamen Kennung gälte nur der spätere
 * Stand, und was am anderen Gerät von Hand dazukam, wäre still weg.
 */
export function acceptContact(store: WorkspaceStore, q: AcceptContact): Created {
  return store.atomic("Add suggested person", () => {
    const made = createContact(store, { name: q.name, email: q.email, linkCompany: q.linkCompany });
    if (!made.existed && q.rhythm) updateRecord(store, made.id, { rhythm: q.rhythm });
    const email = normalizeEmail(q.email);
    if (email && q.sources?.length) decide(store, [["person", email]], q.sources, { target: made.id });
    return made;
  });
}

export type ApplyResult = Created | { error: "missing" | "source" } | { error: "changed"; /** Was jetzt dasteht. */ current: string };

/** Einen Vorschlag aus `actions` übernehmen: Kollegen verbinden oder einen Wert am Deal setzen. */
export function applySuggestion(store: WorkspaceStore, { event, person, colleague, deal }: ReviewAction): ApplyResult {
  if (!event.source) return { error: "source" };
  const decided = decidedIn(store);
  if (colleague) {
    return store.atomic("Apply suggestion", (): ApplyResult => {
      const made = link(store, { fromID: person.id, toID: colleague.id, type: "crmRelColleague" });
      if ("error" in made) return { error: "missing" };
      decide(store, [relationOf(person.id, colleague.id)], [event], { target: made.edgeID });
      return { id: made.edgeID, existed: made.existed };
    });
  }
  if (!deal) return { error: "missing" };
  const subject: Subject = ["deal", deal.rowID, deal.field, deal.candidate];
  // Schon übernommen: Was seitdem von Hand geändert wurde, bleibt.
  if (decided(subject, event.source, "accepted")) return { id: deal.rowID, existed: true };
  const change = dealChange(store, deal.rowID, event.title);
  if (!change) return { error: "missing" };
  if (change.field !== deal.field || change.candidate !== deal.candidate || change.current !== deal.current) return { error: "changed", current: change.current };
  return store.atomic("Apply suggestion", (): ApplyResult => {
    dbops.setValue(store, deal.rowID, change.write.propertyID, change.write.value);
    // Setzt zugleich jemand auf einem anderen Gerät den Wert von Hand, gilt der.
    store.transact("Apply suggestion", (tx) => tx.yields(keyOf("block", deal.rowID)));
    decide(store, [subject], [event], { target: deal.rowID, field: change.field, before: change.current, after: change.candidate });
    return { id: deal.rowID, existed: false };
  });
}
