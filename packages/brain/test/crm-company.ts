// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Beispiel-Firma für #727: 100 Kontakte, mehrere Ansprechpartner, Dubletten, ein Mailwechsel, ein Termin, ein Gespräch
// und ein privates Gegenbeispiel. Alles erfunden. Nur Daten und `seedCompany` über die Anfragen des CRM: So nutzen sie
// Unit-Tests (`customersRequest`), Worker-Tests und die App im Browser gleich.
import type { CustomersQuery, Encounter, ImportContact } from "../src/crm/index.js";

export const COMPANY = { name: "Nordhafen Optik", domain: "nordhafen-optik.org" } as const;
const at = (local: string) => `${local}@${COMPANY.domain}`;

/** Ansprechpartner mit verschiedenen Aufgaben. */
export const CONTACTS = {
  purchasing: { name: "Ada Beispiel", email: at("ada.beispiel"), phone: "+49 30 5550101", title: "Head of Purchasing" },
  technology: { name: "Bo Muster", email: at("bo.muster"), phone: "+49 30 5550102", title: "IT Lead" },
  management: { name: "Cleo Probe", email: at("cleo.probe"), phone: "+49 30 5550103", title: "Managing Director" },
} as const;

/** Zwei verschiedene Menschen mit demselben Namen: nie zusammenführen. */
export const NAMESAKES = [{ name: "Kim Vorlage", email: at("kim.vorlage") }, { name: "Kim Vorlage", email: at("kim.vorlage2") }] as const;

/** Dieselbe Person ein zweites Mal, mit anderer Schreibweise und Adresse: nur die Telefonnummer verrät es. */
export const SAME_PHONE = { name: "A. Beispiel", email: at("einkauf.ada"), phone: "+49 (30) 555 0101" } as const;

const NAMED: readonly ImportContact[] = [...Object.values(CONTACTS), ...NAMESAKES, SAME_PHONE].map((c) => ({ ...c, company: COMPANY.name }));
/** Genau 100 Kontakte einer Firma. */
export const PEOPLE: readonly ImportContact[] = [
  ...NAMED,
  ...Array.from({ length: 100 - NAMED.length }, (_, i) => ({ name: `Kontakt ${i + 1}`, company: COMPANY.name, email: at(`kontakt${i + 1}`) })),
];

const DAY = 86_400_000;
export const START_MS = Date.UTC(2026, 11, 7, 9);

/** Steht noch nicht im CRM und kommt in Mail, Termin und Gespräch vor. */
export const NEWCOMER = { name: "Dana Neu", email: at("dana.neu") } as const;

const THREAD = { kind: "mail", id: "thread-angebot" } as const;
/** Ein Mailwechsel: dieselben Beteiligten, jede Antwort macht den Verlauf nur neuer. */
export const MAIL: readonly (readonly Encounter[])[] = [0, 1, 2].map((reply) =>
  [CONTACTS.purchasing, NEWCOMER].map(({ name, email }) => ({ name, email, title: reply ? "Re: Angebot Messgeräte" : "Angebot Messgeräte", atMs: START_MS + reply * DAY, source: THREAD })));
export const LAST_MAIL: readonly Encounter[] = MAIL.at(-1)!;

/** Ein Termin, der sich wöchentlich wiederholt: Jeder Tag hat seine eigene Kennung, wie aus einem Kalender-Abo. */
const occurrence = (atMs: number) => ({ kind: "calendar", id: `termin-auftakt@${atMs}` }) as const;
export const MEETING: readonly Encounter[] = [0, 7].flatMap((days) =>
  [CONTACTS.purchasing, CONTACTS.technology, NEWCOMER].map(({ name, email }) => ({ name, email, title: "Auftakt Messgeräte", atMs: START_MS + days * DAY, source: occurrence(START_MS + days * DAY) })));

/** Ein Gespräch: Teilnehmende und eine Adresse, die nur im Transkript steht. */
export const CALL = { title: "Rückfragen Messgeräte", attendees: [CONTACTS.technology.email], transcript: `Schreib bitte an ${NEWCOMER.email}, danke.` } as const;

/** Privat: gleicher Name wie ein Kontakt der Firma, private Adresse, privater Anlass. Hat mit der Firma nichts zu tun. */
export const PRIVATE = {
  person: { name: "Kim Vorlage", email: "kim.vorlage@gmail.com" },
  mail: { name: "Kim Vorlage", email: "kim.vorlage@gmail.com", title: "Geburtstag am Samstag", atMs: START_MS + DAY, source: { kind: "mail", id: "thread-privat" } },
  voiceNote: { title: "Private Notiz", transcript: "Geschenk für familie@gmail.com besorgen." },
} as const satisfies { person: object; mail: Encounter; voiceNote: object };

/** Die Firma mit ihren 100 Kontakten über den Import anlegen. */
export const seedCompany = (request: (q: CustomersQuery) => unknown): unknown => request({ op: "importContacts", rows: [...PEOPLE] });
