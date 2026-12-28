// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { keyReach, marketCategories, marketplace, offerFacts, partCategory, searchOffers } from "./model.js";
import { afterConnect, GOOGLE_WORKSPACE, LISTINGS, listOffer, offerStatus, PROVIDER_FAMILIES, withoutBundled, withoutBundles } from "./providers.js";
import { connectionSources, registerConnectionSource, type ConnectionItem, type ConnectionOffer } from "./sources.js";

// Abnahme K2/K3 (22.12.2026): die Ordnung des Marktplatzes als Regel an der Registry. Vorher fand „Google“ zehn Zeilen,
// darunter einen Nur-Lesen-Link namens „Google Calendar“; Gmail stand unter „Email (IMAP)“.

const Form = () => null;
/** Angebote, wie die Quellen sie melden (alte Namen): die Registry benennt und ordnet sie. */
const raw = (id: string, group: ConnectionOffer["group"], name: string, more: Partial<ConnectionOffer> = {}): ConnectionOffer => ({ id, group, name, purpose: "From the source.", icon: "link", Form, ...more });
const SOURCES: ConnectionOffer[] = [
  raw("account:icloud", "accounts", "iCloud"), raw("account:fastmail", "accounts", "Fastmail"),
  raw("contacts:google", "accounts", "Google Contacts"), raw("contacts:icloud", "accounts", "iCloud Contacts"), raw("contacts:infomaniak", "accounts", "Infomaniak Contacts"),
  raw("contacts:microsoft", "accounts", "Outlook"), raw("contacts:fastmail", "accounts", "Fastmail"), raw("contacts:carddav", "accounts", "CardDAV"),
  raw("calendar:google", "accounts", "Google Calendar"), raw("calendar:icloud", "accounts", "iCloud Calendar"), raw("calendar:ics", "accounts", "Other calendar"),
  raw("caldav:other", "accounts", "CalDAV calendar"), raw("caldav:infomaniak", "accounts", "Infomaniak Calendar"), raw("caldav:google", "accounts", "Google Calendar (CalDAV)"),
  raw(GOOGLE_WORKSPACE, "tools", "Google Workspace tools"),
  raw("tool:google-drive", "tools", "Google Drive", { category: "Google Workspace", bundle: GOOGLE_WORKSPACE, keywords: ["google"] }),
  raw("tool:google-calendar", "tools", "Calendar (Google Workspace)", { category: "Google Workspace", bundle: GOOGLE_WORKSPACE, keywords: ["google"] }),
  raw("tool:notion", "tools", "Notion", { category: "Docs & notes", access: "write", how: "Sign in with Notion" }),
  raw("model:anthropic", "models", "Anthropic"),
  raw("mail:google", "accounts", "Gmail"), raw("mail", "accounts", "Email (IMAP)"), raw("mail:infomaniak", "accounts", "Infomaniak Mail"),
];
const offers = SOURCES.map(listOffer);
const all = withoutBundled(offers);
const names = (list: readonly { name: string }[]) => list.map((o) => o.name);
const item = (id: string, offerID: string | undefined, more: Partial<ConnectionItem> = {}): ConnectionItem => ({ id, group: "accounts", name: id, icon: "mail", state: "connected", actions: [], ...(offerID ? { offerID } : {}), ...more });

describe("Ordnung nach Anbieter", () => {
  it("„Google“ findet fünf Einträge, jeder nach dem benannt, was er verbindet", () => {
    const hits = marketplace(searchOffers(all, "google"));
    expect(hits.map((g) => g.title)).toEqual(["Google"]);
    expect(names(hits[0]!.items)).toEqual(["Gmail", "Google Calendar", "Google Contacts", "Google Workspace tools", "Google calendar link"]);
    expect(hits[0]!.provider?.note).toContain("one sign-in");
    // Was jeder verbindet und wo es wirkt, steht in der Zeile.
    expect(hits[0]!.items.map(offerFacts)).toEqual([
      "Works in Mail · Read and write · Sign in with Google",
      "Works in Calendar and Home · Read and write · Sign in with Google",
      "Works in People · Read and write · Sign in with Google",
      "Works in Chat, agents and Drive · Reads and edits · Sign in with Google",
      "Works in Calendar and Home · Read only · No sign-in",
    ]);
  });

  it("ein Kalender-Link heißt nie wie der Kalender des Anbieters und ist als Nur-Lesen ausgewiesen", () => {
    const links = offers.filter((o) => /^calendar:/.test(o.id));
    expect(names(links)).toEqual(["Google calendar link", "iCloud calendar link", "Calendar link"]);
    for (const o of links) {
      expect(o.access).toBe("read");
      expect(o.how).toBe("No sign-in");
      expect(o.purpose).toContain("cannot change them");
    }
    // „Google Calendar“ heißt nur der Eintrag, der den Kalender selbst verbindet (lesen und schreiben, mit der
    // Google-Anmeldung des Servers) – nie ein Link.
    expect(offers.filter((o) => o.name === "Google Calendar")).toMatchObject([{ id: "caldav:google", provider: "google", connects: ["calendar"], worksIn: "Calendar and Home", access: "write", how: "Sign in with Google" }]);
    // Wer Termine anlegen will, findet über „calendar write“ die Einträge, die schreiben – keinen Link.
    expect(names(searchOffers(all, "calendar write"))).toContain("Google Calendar");
    expect(names(searchOffers(all, "calendar write"))).not.toContain("Google calendar link");
    expect(names(searchOffers(all, "calendar read only"))).toEqual(["Google calendar link", "iCloud calendar link", "Calendar link"]);
  });

  it("dieselbe Regel für iCloud, Infomaniak und Fastmail: eine Gruppe je Anbieter, Mail vor Kalender vor Kontakten, der Link zuletzt", () => {
    const sections = marketplace(all);
    expect(sections.map((g) => g.title)).toEqual(["Google", "iCloud", "Outlook", "Infomaniak", "Fastmail", "Other mail & calendar", "Docs & notes", "AI models"]);
    const by = (title: string) => names(sections.find((g) => g.title === title)!.items);
    expect(by("iCloud")).toEqual(["iCloud Mail and Calendar", "iCloud Contacts", "iCloud calendar link"]);
    expect(by("Infomaniak")).toEqual(["Infomaniak Mail", "Infomaniak Calendar", "Infomaniak Contacts"]);
    expect(by("Fastmail")).toEqual(["Fastmail Mail and Calendar", "Fastmail Contacts"]);
    expect(by("Outlook")).toEqual(["Outlook Contacts"]);
    expect(by("Other mail & calendar")).toEqual(["Other email account", "Other calendar account", "Other contacts account", "Calendar link"]);
    // Jeder Eintrag eines Anbieters trägt dessen Namen, sagt, was er verbindet und wo er wirkt.
    for (const family of PROVIDER_FAMILIES) {
      const mine = Object.values(LISTINGS).filter((l) => l.provider === family.id);
      expect(mine.length, family.id).toBeGreaterThan(0);
      for (const l of mine) {
        expect(l.name === "Gmail" || l.name.startsWith(family.name), l.name).toBe(true);
        expect(l.connects.length, l.name).toBeGreaterThan(0);
        expect(l.worksIn, l.name).toBeTruthy();
      }
    }
  });

  it("Kennungen bleiben, wie sie sind; unbekannte Angebote behalten Namen und Text ihrer Quelle", () => {
    expect(offers.map((o) => o.id)).toEqual(SOURCES.map((o) => o.id));
    expect(listOffer(raw("tool:notion", "tools", "Notion"))).toMatchObject({ name: "Notion", purpose: "From the source.", connects: ["tools"], worksIn: "Chat and agents" });
    expect(listOffer(raw("model:anthropic", "models", "Anthropic"))).toMatchObject({ connects: ["models"] });
    expect(listOffer(raw("calendar:new", "accounts", "New source")).name).toBe("New source");
  });

  it("Googles Werkzeuge: ein Eintrag in „All connections“, die einzelnen Server in „MCP servers“", () => {
    expect(names(all)).toContain("Google Workspace tools");
    expect(names(all)).not.toContain("Google Drive");
    const servers = withoutBundles(offers.filter((o) => o.id.startsWith("tool:")));
    expect(names(servers)).toEqual(["Google Drive", "Calendar (Google Workspace)", "Notion"]);
    // Ohne Sammelangebot (Drive nicht nutzbar) bleiben die einzelnen sichtbar.
    expect(names(withoutBundled(offers.filter((o) => o.id !== GOOGLE_WORKSPACE)))).toContain("Google Drive");
  });

  it("Filter „was verbindet es“: Calendar zeigt über alle Anbieter nur, was einen Kalender verbindet", () => {
    expect(marketCategories(all).map((c) => c.label)).toEqual(["All", "Mail", "Calendar", "Contacts", "Docs & notes", "AI models"]);
    const calendar = marketplace(all, { category: partCategory("calendar") }).flatMap((g) => g.items);
    expect(names(calendar)).toEqual(["Google Calendar", "Google Workspace tools", "Google calendar link", "iCloud Mail and Calendar", "iCloud calendar link", "Infomaniak Calendar", "Fastmail Mail and Calendar", "Other calendar account", "Calendar link"]);
    expect(names(marketplace(all, { category: partCategory("contacts") }).flatMap((g) => g.items))).toEqual(["Gmail", "Google Contacts", "iCloud Mail and Calendar", "iCloud Contacts", "Outlook Contacts", "Infomaniak Contacts", "Fastmail Mail and Calendar", "Fastmail Contacts", "Other contacts account"]);
    expect(names(marketplace(all, { category: partCategory("mail") }).flatMap((g) => g.items))).toEqual(["Gmail", "iCloud Mail and Calendar", "Infomaniak Mail", "Fastmail Mail and Calendar", "Other email account"]);
    // Die Suche nach „calendar“ zeigt kein reines Google-Adressbuch mehr (vorher traf der Gruppentitel „Mail & calendar“).
    expect(names(searchOffers(all, "calendar"))).not.toContain("Google Contacts");
  });
});

describe("Was schon verbunden ist (K3)", () => {
  it("steht am Angebot: Konto, Anzahl der Werkzeuge, oder dass etwas einen Blick braucht", () => {
    const items = [
      item("mail:1", "mail:google", { account: "ann@gmail.com" }),
      item("tool:a", "tool:google-drive", { group: "tools" }), item("tool:b", "tool:google-calendar", { group: "tools", state: "reconnect" }),
      item("calendar:1", "calendar:ics", { detail: "calendar.test · read-only link" }),
      item("x", undefined),
    ];
    expect(offerStatus({ id: "mail:google" }, offers, items)).toEqual({ connected: 1, broken: 0, detail: "ann@gmail.com" });
    expect(offerStatus({ id: GOOGLE_WORKSPACE }, offers, items)).toEqual({ connected: 2, broken: 1, detail: "2 of 2 tools" });
    expect(offerStatus({ id: "calendar:ics" }, offers, items)?.detail).toBe("calendar.test");
    expect(offerStatus({ id: "contacts:google" }, offers, items)).toBeUndefined();
    // Mail und Kalender eines Kontos als eine Zeile: beide Angebote gelten als verbunden.
    const merged = [item("account:ann@example.org", "caldav:other", { account: "ann@example.org", offerIDs: ["mail", "caldav:other"] })];
    expect(offerStatus({ id: "mail" }, offers, merged)?.detail).toBe("ann@example.org");
    expect(offerStatus({ id: "caldav:other" }, offers, merged)?.connected).toBe(1);
    // Was hier nicht läuft (z. B. lokaler Befehl im Browser), zählt nicht als verbunden.
    expect(offerStatus({ id: "tool:notion" }, offers, [item("t", "tool:notion", { state: "unavailable" })])).toBeUndefined();
  });

  it("nach dem Verbinden sagt ein Satz, wo es wirkt und wo man es wieder trennt", () => {
    expect(afterConnect(offers.find((o) => o.id === "calendar:google")!)).toBe("It now works in Calendar and Home. Manage or remove it in its row.");
    expect(afterConnect(offers.find((o) => o.id === "tool:notion")!)).toBe("It now works in Chat and agents. Manage or remove it in its row.");
    expect(afterConnect({})).toBe("Manage or remove it in its row.");
  });

  it("ein API-Key am Gerät sagt, ob der Server (Agenten im Hintergrund) denselben Anbieter hat", () => {
    expect(keyReach("anthropic", [])).toBeUndefined();
    expect(keyReach("anthropic", [{ id: "openai", ready: true }])).toBeUndefined();
    expect(keyReach("anthropic", [{ id: "anthropic", ready: true }])).toBe("also set up on your server");
    expect(keyReach("anthropic", [{ id: "anthropic", ready: false }])).toContain("this device only");
  });
});

it("die Registry liefert die Angebote schon benannt und in der Reihenfolge der Regel (auch für die geführte Einrichtung)", () => {
  const off = registerConnectionSource({ id: "test-order", subscribe: () => () => {}, getVersion: () => 0, items: () => [], offers: () => SOURCES });
  try {
    const mine = connectionSources.offers().filter((o) => SOURCES.some((r) => r.id === o.id));
    expect(names(mine.filter((o) => o.id.startsWith("mail") || o.id.startsWith("account:")))).toEqual(["Gmail", "iCloud Mail and Calendar", "Infomaniak Mail", "Fastmail Mail and Calendar", "Other email account"]);
    // Was die Regel nicht kennt, behält seinen Platz hinter dem Geordneten.
    expect(names(mine).slice(-4)).toEqual(["Google Drive", "Calendar (Google Workspace)", "Notion", "Anthropic"]);
  } finally { off(); }
});
