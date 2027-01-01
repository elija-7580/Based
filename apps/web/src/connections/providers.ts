// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ordnung des Marktplatzes (Abnahme K2/K3, 22.12.2026; Elijá: „zu inkonsistent, vieles doppelt“). Ein Anbieter mit
// mehreren Einträgen (Google, iCloud, Infomaniak, Fastmail) steht als eine Gruppe da, und jeder Eintrag heißt nach
// dem, was er verbindet. Vorher fand die Suche „Google“ zehn Zeilen, darunter „Google Calendar“ (ein Nur-Lesen-Link)
// neben „Calendar (Google Workspace)“ (Werkzeug für Agenten), und Gmail stand unter „Email (IMAP)“.
//
// Eine Regel für alle, hier an einer Stelle statt in jeder Quelle:
//   1. Name = Anbieter + Teil („Gmail“, „Google Contacts“, „iCloud Mail and Calendar“).
//   2. Ein Abo über einen Link heißt „… calendar link“ und ist „Read only“ – nie wie der Kalender des Anbieters.
//   3. Die Zeile darunter sagt in unter 50 Zeichen, was verbunden wird; `worksIn`, `access` und `how` stehen mit dem
//      Satz des Anbieters erst am offenen Angebot.
//
// Die Kennungen der Angebote bleiben, wie sie sind (`calendar:google`, `account:icloud`, `mail` …): andere Bereiche
// öffnen damit einen Dialog (./intent.ts), und bestehende Verbindungen zeigen darüber ihr Logo. Gespeichert wird hier
// nichts; an den Records ändert sich nichts.
import type { ConnectionItem, ConnectionOffer, ConnectionPart } from "./sources.js";

export interface ProviderFamily {
  id: string;
  name: string;
  /** Am offenen Angebot: wie viele Anmeldungen dieser Anbieter braucht und warum. */
  note: string;
}

/** Reihenfolge der Anbieter im Marktplatz. */
export const PROVIDER_FAMILIES: readonly ProviderFamily[] = [
  { id: "google", name: "Google", note: "Gmail, Calendar, Contacts and the Workspace tools share one sign-in on your Based server." },
  { id: "icloud", name: "iCloud", note: "One app password covers mail and calendars. Turn on contact sync later in the account’s menu." },
  { id: "microsoft", name: "Outlook", note: "For Outlook.com, Hotmail and Microsoft 365." },
  { id: "infomaniak", name: "Infomaniak", note: "Mail needs a device password for each address. Calendar and Contacts share one application password." },
  { id: "fastmail", name: "Fastmail", note: "One app password covers mail and calendars. Turn on contact sync later in the account’s menu." },
];

export const PART_LABEL: Record<ConnectionPart, string> = { mail: "Mail", calendar: "Calendar", contacts: "Contacts", files: "Files", tools: "Agent tools", models: "AI models" };

/** Kennung des Sammelangebots für Googles Werkzeuge (Drive, Docs, Sheets, Slides, Gmail, Calendar, Tasks). */
export const GOOGLE_WORKSPACE = "tool:google-workspace";

type Listing = Pick<ConnectionOffer, "name" | "purpose"> & Required<Pick<ConnectionOffer, "connects" | "worksIn">> & Pick<ConnectionOffer, "provider" | "access" | "how" | "keywords">;

const LINK = "No sign-in";
const link = (provider: string | undefined, name: string, purpose: string, keywords: string[]): Listing => ({
  ...(provider ? { provider } : {}), name, purpose, connects: ["calendar"], worksIn: "Calendar and Home", access: "read", how: LINK,
  keywords: ["calendar", "subscribe", "subscription", "link", "ical", "ics", "webcal", "read only", "events", "agenda", ...keywords],
});
const contacts = (provider: string, name: string, how: string): Listing => ({
  provider, name, purpose: "Two-way sync with People",
  connects: ["contacts"], worksIn: "People", access: "write", how, keywords: ["contacts", "people", "address book", "carddav", "phone"],
});

/** Je Angebot (Kennung): wie es im Marktplatz heißt, was es verbindet und wo es wirkt. */
export const LISTINGS: Readonly<Record<string, Listing>> = {
  // Google
  "mail:google": { provider: "google", name: "Gmail", purpose: "Read and send Gmail in Mail", connects: ["mail", "contacts"], worksIn: "Mail", access: "write", how: "Sign in with Google", keywords: ["gmail", "google", "mail", "email", "inbox"] },
  // Der Kalender selbst, lesen und schreiben (calendar/googleCalendar.tsx); der Nur-Lesen-Link bleibt „… calendar link“.
  "caldav:google": { provider: "google", name: "Google Calendar", purpose: "Read and edit your Google calendars", connects: ["calendar"], worksIn: "Calendar and Home", access: "write", how: "Sign in with Google", keywords: ["google", "calendar", "gcal", "gmail", "events", "agenda", "caldav", "write"] },
  "contacts:google": { ...contacts("google", "Google Contacts", "Sign in with Google"), keywords: ["google", "contacts", "people", "address book", "phone"] },
  [GOOGLE_WORKSPACE]: { provider: "google", name: "Google Workspace tools", purpose: "Drive, Docs, Sheets and more", connects: ["files", "calendar", "tools"], worksIn: "Chat, agents and Drive", access: "write", how: "Sign in with Google", keywords: ["google", "workspace", "drive", "docs", "sheets", "slides", "calendar", "tasks", "gmail", "files", "documents", "mcp", "tools", "agent", "write", "edit"] },
  "calendar:google": link("google", "Google calendar link", "Shows its events, cannot change them", ["google", "gcal"]),
  // iCloud
  "account:icloud": { provider: "icloud", name: "iCloud Mail and Calendar", purpose: "Read and write mail and calendars", connects: ["mail", "calendar", "contacts"], worksIn: "Mail, Calendar and People", access: "write", how: "1 app password", keywords: ["icloud", "apple", "mail", "calendar", "caldav", "imap", "me.com", "contacts", "carddav"] },
  "contacts:icloud": { ...contacts("icloud", "iCloud Contacts", "App password"), keywords: ["icloud", "apple", "contacts", "people", "address book", "carddav", "phone"] },
  "calendar:icloud": link("icloud", "iCloud calendar link", "Shows its events, cannot change them", ["icloud", "apple"]),
  // Outlook
  "contacts:microsoft": { ...contacts("microsoft", "Outlook Contacts", "Sign in with Microsoft"), keywords: ["outlook", "microsoft", "hotmail", "live", "office", "365", "exchange", "contacts", "people", "address book", "phone"] },
  // Infomaniak
  "mail:infomaniak": { provider: "infomaniak", name: "Infomaniak Mail", purpose: "Read and send mail, also on your own domain", connects: ["mail"], worksIn: "Mail", access: "write", how: "Device password", keywords: ["infomaniak", "ksuite", "ik.me", "ikmail", "etik", "imap", "mail", "email"] },
  "caldav:infomaniak": { provider: "infomaniak", name: "Infomaniak Calendar", purpose: "Read and write kSuite calendars", connects: ["calendar"], worksIn: "Calendar and Home", access: "write", how: "Application password", keywords: ["infomaniak", "ksuite", "calendar", "caldav", "write", "ik.me", "events"] },
  "contacts:infomaniak": { ...contacts("infomaniak", "Infomaniak Contacts", "Application password"), keywords: ["infomaniak", "ksuite", "contacts", "people", "address book", "carddav", "phone"] },
  // Fastmail
  "account:fastmail": { provider: "fastmail", name: "Fastmail Mail and Calendar", purpose: "Read and write mail and calendars", connects: ["mail", "calendar", "contacts"], worksIn: "Mail, Calendar and People", access: "write", how: "1 app password", keywords: ["fastmail", "mail", "calendar", "caldav", "imap", "email"] },
  "contacts:fastmail": { ...contacts("fastmail", "Fastmail Contacts", "App password"), keywords: ["fastmail", "contacts", "people", "address book", "carddav", "phone"] },
  // Ohne festen Anbieter
  mail: { name: "Other email account", purpose: "Any mailbox with IMAP and SMTP", connects: ["mail"], worksIn: "Mail", access: "write", how: "Password or app password", keywords: ["imap", "smtp", "mail", "email", "outlook", "gmx", "yahoo", "own domain"] },
  "caldav:other": { name: "Other calendar account", purpose: "Nextcloud, mailbox.org and other CalDAV", connects: ["calendar"], worksIn: "Calendar and Home", access: "write", how: "CalDAV address and password", keywords: ["calendar", "caldav", "manual", "manuell", "nextcloud", "mailbox.org", "write", "events"] },
  "contacts:carddav": { name: "Other contacts account", purpose: "Nextcloud, mailbox.org and other CardDAV", connects: ["contacts"], worksIn: "People", access: "write", how: "Server address and password", keywords: ["contacts", "people", "address book", "carddav", "nextcloud", "owncloud", "mailbox.org", "phone"] },
  "github:issues": { name: "GitHub issues and pull requests", purpose: "Issues as tasks, with pull requests and CI", connects: ["tools"], worksIn: "Tasks and agents", access: "write", how: "Access token", keywords: ["github", "issues", "pull request", "ci", "checks", "labels", "repository", "tasks"] },
  "calendar:ics": link(undefined, "Calendar link", "Shows .ics events, cannot change them", ["outlook", "other"]),
};

const ORDER = Object.keys(LISTINGS);
/** Platz eines Angebots in seinem Abschnitt; unbekannte bleiben hinten in der Reihenfolge ihrer Quelle. */
export const listingRank = (id: string | undefined): number => { const i = id === undefined ? -1 : ORDER.indexOf(id); return i < 0 ? ORDER.length : i; };

const defaults = (o: ConnectionOffer): Pick<ConnectionOffer, "connects" | "worksIn"> =>
  o.group === "models" ? { connects: ["models"], worksIn: "Chat and agents" }
    : o.group === "tools" ? { connects: ["tools"], worksIn: "Chat and agents" }
      : {};

/** Ein Angebot so, wie es überall heißt (Marktplatz, Einrichtung, Dialogtitel). Unbekannte bleiben, wie die Quelle sie meldet. */
export function listOffer(o: ConnectionOffer): ConnectionOffer {
  const listing = LISTINGS[o.id];
  return listing ? { ...o, ...listing } : { ...defaults(o), ...o };
}

/** Titel des Abschnitts eines Anbieters („Google“), sonst nichts. */
export const familyOf = (o: Pick<ConnectionOffer, "provider">): ProviderFamily | undefined => PROVIDER_FAMILIES.find((f) => f.id === o.provider);

/**
 * Liste „All connections“: Googles sieben Werkzeuge stehen als ein Eintrag da (das Sammelangebot). Die einzelnen
 * bleiben Angebote (Liste „MCP servers“, Sprung aus Drive), tragen aber `bundle` und fallen hier weg.
 */
export const withoutBundled = (offers: readonly ConnectionOffer[]): ConnectionOffer[] => offers.filter((o) => !o.bundle || !offers.some((b) => b.id === o.bundle));
/** Liste „MCP servers“: die einzelnen Server, ohne das Sammelangebot. */
export const withoutBundles = (offers: readonly ConnectionOffer[]): ConnectionOffer[] => offers.filter((o) => !offers.some((x) => x.bundle === o.id));

export interface OfferStatus {
  /** Bestehende Verbindungen, die über dieses Angebot entstanden sind. */
  connected: number;
  /** Davon brauchen so viele einen Blick (neu verbinden). */
  broken: number;
  /** Alle angehalten: verbunden, aber es läuft nichts. */
  paused?: boolean;
  mailOnly?: boolean;
  connecting?: boolean;
  empty?: boolean;
  /** „ann@example.org“ oder „3 of 7 tools“: woran man die Verbindung erkennt. */
  detail: string;
}

const first = (i: ConnectionItem) => (i.account ?? i.detail?.split(" · ")[0] ?? i.name) + (i.finishInEdit ? " (mail only)" : "");
export const isMailOffer = (id?: string) => id === "mail" || !!id?.startsWith("mail:");

/**
 * Was von einem Angebot schon verbunden ist (K3: an der Stelle sagen, dass die Verbindung besteht). Zeilen tragen die
 * Kennung ihres Angebots (`offerID`); beim Sammelangebot zählen die Verbindungen seiner Teile.
 */
export function offerStatus(offer: Pick<ConnectionOffer, "id">, offers: readonly Pick<ConnectionOffer, "id" | "bundle">[], items: readonly ConnectionItem[], calendarOnly = false): OfferStatus | undefined {
  const parts = offers.filter((o) => o.bundle === offer.id).map((o) => o.id);
  const ids = new Set([offer.id, ...parts]);
  const mine = items.filter((i) => (i.offerIDs ?? (i.offerID === undefined ? [] : [i.offerID])).some((id) => ids.has(id)) && i.state !== "unavailable");
  if (!mine.length) return undefined;
  const mail = isMailOffer(offer.id);
  const calendar = offer.id.startsWith("caldav:") || (calendarOnly && offer.id.startsWith("account:"));
  const states = mine.map(i => mail ? i.serviceStates?.mail ?? i.state : calendar ? i.serviceStates?.calendar ?? i.state : i.state);
  const broken = states.filter(s => s === "reconnect").length;
  const tools = new Set(mine.map((i) => i.offerID).filter((id) => id !== undefined && parts.includes(id))).size;
  const names = [...new Set(mine.map(first))];
  const detail = parts.length ? `${tools} of ${parts.length} tools` : names.length > 2 ? `${names.length} accounts` : names.join(", ");
  return {
    connected: mine.length, broken, detail,
    ...(states.every(s => s === "paused") ? { paused: true } : {}),
    ...(states.includes("connecting") ? { connecting: true } : {}),
    ...(offer.id.startsWith("account:") && mine.every(i => i.finishInEdit) ? { mailOnly: true } : {}),
    ...(!mail && mine.every(i => i.calendarRead?.empty) ? { empty: true } : {}),
  };
}

/**
 * Die Zeile, die beim Verbinden entstanden ist. Kennt das Formular ihre Kennung, zählt nur die. Sonst muss es eindeutig sein: eine
 * andere Verbindung kann im selben Moment dazukommen, und P hielte dann die falsche an (Astra Runde 2, E8-012).
 */
export function newRow(want: { id?: string | undefined; offer: Pick<ConnectionOffer, "id">; before: ReadonlySet<string> }, offers: readonly Pick<ConnectionOffer, "id" | "bundle">[], items: readonly ConnectionItem[]): ConnectionItem | undefined {
  if (want.id) return items.find((i) => i.id === want.id);
  const parts = offers.filter((o) => o.bundle === want.offer.id).map((o) => o.id);
  const ids = new Set([want.offer.id, ...parts]);
  const mine = items.filter((i) => !want.before.has(i.id) && [i.id, i.offerID, ...(i.offerIDs ?? [])].some((id) => id !== undefined && ids.has(id)));
  return parts.length || mine.length === 1 ? mine[0] : undefined;
}

/** Wo eine neue Verbindung jetzt wirkt: nach dem Verbinden, für jedes Angebot gleich. */
export function afterConnect(offer: Pick<ConnectionOffer, "worksIn"> & { id?: string }, added?: Pick<ConnectionItem, "state" | "stateText" | "serviceStates" | "finishInEdit" | "calendarRead">): string {
  const mail = isMailOffer(offer.id);
  const state = mail ? added?.serviceStates?.mail ?? added?.state : added?.state;
  if (state === "reconnect") return added?.stateText ?? "It is not connected yet.";
  if (mail && state !== "connected") return "";
  // Adressbücher beginnen angehalten; ihre Meldung nennt den nächsten Schritt schon (E8-032)
  if (state === "paused" || (!added && offer.id?.startsWith("contacts:"))) return "";
  if ((added?.finishInEdit && offer.id?.startsWith("account:")) || (!mail && added?.calendarRead?.empty) || state === "connecting") return "";
  return offer.worksIn ? `It now works in ${offer.worksIn}.` : "";
}
