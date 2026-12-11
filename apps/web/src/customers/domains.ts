// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich Customers (Elija 11.12.2026): Domains und E-Mail-Adressen – rein, ohne DOM und ohne Store. Eine Firma wird
// über ihre Domain erkannt; Adressen bei allgemeinen Mail-Anbietern gehören zu keiner Firma. Die Liste unten ist
// eine eigene, kurze Auswahl der verbreiteten Anbieter (keine übernommene Liste).

/** Verbreitete Mail-Anbieter für Privatadressen: legen nie eine Firma an. */
const PERSONAL_DOMAINS = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "outlook.de", "hotmail.com", "hotmail.de", "hotmail.co.uk", "hotmail.fr", "live.com", "live.de", "msn.com",
  "yahoo.com", "yahoo.de", "yahoo.co.uk", "yahoo.fr", "ymail.com", "icloud.com", "me.com", "mac.com", "aol.com", "aol.de",
  "proton.me", "protonmail.com", "pm.me", "tutanota.com", "tuta.io", "tutamail.com", "mailbox.org", "posteo.de", "posteo.net", "fastmail.com", "hey.com", "zoho.com",
  "gmx.de", "gmx.net", "gmx.at", "gmx.ch", "gmx.com", "web.de", "t-online.de", "freenet.de", "arcor.de", "mail.de", "online.de", "vodafone.de", "o2online.de", "1und1.de",
  "bluewin.ch", "aon.at", "chello.at", "orange.fr", "free.fr", "wanadoo.fr", "laposte.net", "libero.it", "virgilio.it", "tiscali.it",
  "btinternet.com", "sky.com", "comcast.net", "verizon.net", "att.net", "sbcglobal.net", "cox.net",
  "mail.ru", "yandex.ru", "yandex.com", "qq.com", "163.com", "126.com", "naver.com", "seznam.cz", "wp.pl", "o2.pl", "interia.pl",
  "duck.com", "privaterelay.appleid.com", "pobox.com",
]);

/** Endungen, die nie eine echte Firma sind. */
const RESERVED_SUFFIXES = [".local", ".internal", ".invalid", ".test", ".example", ".localhost"];
const RESERVED = new Set(["localhost", "invalid", "localdomain", "example.com", "example.org", "example.net"]);

/** Anfänge automatischer Absender (kein Mensch): „noreply@…“ legt keinen Kontakt an. */
const ROLE_PREFIXES = ["noreply", "no-reply", "no_reply", "donotreply", "do-not-reply", "notification", "notifications", "newsletter", "mailer-daemon", "postmaster", "bounce", "bounces", "unsubscribe", "alerts", "digest", "automated", "system"];

/**
 * Domain aus beliebiger Eingabe: „https://www.Acme.com/pricing“, „jane@acme.com“, „ acme.com. “ → „acme.com“.
 * Ohne gültige Domain: undefined.
 */
export function normalizeDomain(input: string): string | undefined {
  let s = input.trim().toLowerCase();
  if (!s) return undefined;
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  s = s.split(/[/?#]/)[0]!;
  const at = s.lastIndexOf("@");
  if (at >= 0) s = s.slice(at + 1);
  s = s.split(":")[0]!.replace(/^www\./, "").replace(/\.+$/, "");
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(s) || s.length > 253) return undefined;
  if (/^\d+(\.\d+){3}$/.test(s)) return undefined;
  return s;
}

/** Mehrere Domains aus einer Zelle oder einem Feld („acme.com; acme.io“), ohne Doppelte, in der Reihenfolge der Eingabe. */
export function parseDomains(input: string): string[] {
  const out: string[] = [];
  for (const part of input.split(/[;,\s]+/)) {
    const d = normalizeDomain(part);
    if (d && !out.includes(d)) out.push(d);
  }
  return out;
}

/** Gültige Adresse in Kleinbuchstaben, sonst undefined. Nimmt auch „Jane Doe <jane@acme.com>“. */
export function normalizeEmail(input: string): string | undefined {
  const m = /<([^<>]+)>/.exec(input);
  const s = (m ? m[1]! : input).trim().toLowerCase();
  if (!/^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+$/.test(s)) return undefined;
  return normalizeDomain(s) ? s : undefined;
}

export const domainOfEmail = (email: string): string | undefined => normalizeDomain(email);

export function isPersonalDomain(domain: string): boolean {
  return PERSONAL_DOMAINS.has(domain.toLowerCase().replace(/^www\./, ""));
}

export function isReservedDomain(domain: string): boolean {
  const d = domain.toLowerCase();
  return RESERVED.has(d) || RESERVED_SUFFIXES.some((s) => d.endsWith(s));
}

/** Darf diese Domain eine Firma tragen? (kein Privat-Anbieter, nichts Reserviertes) */
export const isCompanyDomain = (domain: string): boolean => !isPersonalDomain(domain) && !isReservedDomain(domain);

/** Automatischer Absender (noreply, Newsletter …)? */
export function isRoleAddress(email: string): boolean {
  const local = email.toLowerCase().split("@")[0] ?? "";
  return ROLE_PREFIXES.some((p) => local === p || local.startsWith(p + "-") || local.startsWith(p + "+") || local.startsWith(p + ".") || local.startsWith(p + "_"));
}

const SECOND_LEVEL = new Set(["co", "com", "org", "net", "ac", "gov", "edu"]);

/** Name einer Firma aus ihrer Domain, bis jemand einen eigenen einträgt: „acme-labs.co.uk“ → „Acme Labs“. */
export function companyNameFromDomain(domain: string): string {
  const parts = domain.toLowerCase().split(".");
  let i = parts.length - 2;
  if (i > 0 && SECOND_LEVEL.has(parts[i]!) && parts[parts.length - 1]!.length === 2) i -= 1;
  const base = parts[Math.max(0, i)] ?? domain;
  return base.split(/[-_]+/).filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ") || domain;
}

/** Name einer Person aus ihrer Adresse, wenn keiner bekannt ist: „jane.doe@acme.com“ → „Jane Doe“. */
export function personNameFromEmail(email: string): string {
  const local = (email.split("@")[0] ?? "").split("+")[0]!;
  const words = local.split(/[._-]+/).filter((w) => w && !/^\d+$/.test(w));
  return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ") || email;
}
