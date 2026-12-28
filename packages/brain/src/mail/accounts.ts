// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Plan „Based benutzbar machen“, Etappe 2 (12.12.2026): ein Konto je Anbieter, nicht je Funktion. Vorher legte man
// für iCloud dasselbe App-Passwort zweimal an (Mail unter Mail, Kalender unter Connections), und keine der beiden
// Stellen wusste von der anderen. Hier steht, was eine Anmeldung bei einem Anbieter alles öffnet: Mail (IMAP/SMTP)
// und, wo derselbe Login dafür gilt, der Kalender (CalDAV). Der Server legt beides in einem Schritt an
// (apps/server/src/accounts-routes.ts), die App zeigt es als eine Zeile.
import { CALDAV_PRESETS } from "../calendar/caldav.js";
import { mailPreset, guessMailSettings, MAIL_PROVIDERS } from "./presets.js";
import type { MailServerSettings } from "./types.js";

/** Anbieter, bei denen ein Login Mail und Kalender öffnet. `auto`: an der Adresse erkennen. */
export type AccountProvider = "icloud" | "fastmail" | "auto";

export interface AccountPlan {
  /** Name des Anbieters („iCloud“, „Gmail“, „example.org“). */
  provider: string;
  email: string;
  /** Anmeldename, für alle Dienste derselbe. */
  user: string;
  mail: { imap: MailServerSettings; smtp: MailServerSettings };
  /** Fehlt, wenn der Anbieter keinen Kalender mit demselben Login anbietet (Gmail: Kalender nur über Google-Anmeldung). */
  calendar?: { server: string; name: string } | undefined;
  appPassword?: { label: string; url: string } | undefined;
  note?: string | undefined;
}

const CALENDAR_BY_MAIL: Record<string, keyof typeof CALDAV_PRESETS> = { "iCloud Mail": "icloud", Fastmail: "fastmail" };
const PROVIDER_MAIL: Record<Exclude<AccountProvider, "auto">, string> = { icloud: "iCloud Mail", fastmail: "Fastmail" };

/**
 * Was eine Anmeldung mit dieser Adresse öffnet. `provider` für eigene Domains bei iCloud+ oder Fastmail (die Adresse
 * verrät den Anbieter dann nicht). Ohne Adresse: `undefined`.
 */
export function accountPlan(email: string, provider: AccountProvider = "auto"): AccountPlan | undefined {
  const address = email.trim();
  const at = address.lastIndexOf("@");
  if (at <= 0 || at === address.length - 1) return undefined;
  const named = provider === "auto" ? undefined : MAIL_PROVIDERS.find((p) => p.provider === PROVIDER_MAIL[provider]);
  const preset = named ?? mailPreset(address);
  const servers = preset?.imap && preset.smtp ? { imap: { ...preset.imap }, smtp: { ...preset.smtp } } : guessMailSettings(address);
  const cal = preset ? CALENDAR_BY_MAIL[preset.provider] : undefined;
  return {
    provider: cal ? CALDAV_PRESETS[cal].name : preset?.provider ?? address.slice(at + 1),
    email: address,
    user: address,
    mail: servers,
    ...(cal ? { calendar: { server: CALDAV_PRESETS[cal].server, name: CALDAV_PRESETS[cal].name } } : {}),
    ...(preset?.appPassword ? { appPassword: preset.appPassword } : {}),
    ...(preset?.note ? { note: preset.note } : {}),
  };
}

/** Der Kalender, den die Anmeldung an diesem Mailserver ebenfalls öffnet (iCloud, Fastmail); sonst nichts. */
export function calendarForMail(imapHost: string): { server: string; name: string } | undefined {
  const provider = MAIL_PROVIDERS.find((p) => p.imap?.host === imapHost.trim().toLowerCase());
  const cal = provider && CALENDAR_BY_MAIL[provider.provider];
  return cal ? { server: CALDAV_PRESETS[cal].server, name: CALDAV_PRESETS[cal].name } : undefined;
}

/**
 * Gehört dieser Kalender zum Anbieter dieses Mailservers, gilt dort also dieselbe Anmeldung? Verglichen werden die Server,
 * nicht der Anmeldename: Denselben Namen kann man bei mehreren Anbietern haben. iCloud nennt nach der Anmeldung auch
 * Namen wie `p42-caldav.icloud.com`.
 */
export function calendarOfMail(imapHost: string, calendarServer: string): boolean {
  const provider = MAIL_PROVIDERS.find((p) => p.imap?.host === imapHost.trim().toLowerCase());
  const cal = provider && CALENDAR_BY_MAIL[provider.provider];
  if (!cal || !URL.canParse(calendarServer)) return false;
  const is = new URL(calendarServer), own = new URL(CALDAV_PRESETS[cal].server);
  return is.protocol === own.protocol && is.port === own.port && (cal === "icloud" ? is.hostname.replace(/^p\d+-/, "") : is.hostname) === own.hostname;
}

/** Ein Konto, wie `GET /accounts/v1` es meldet: alle Dienste mit demselben Login als eine Zeile. Nie ein Passwort. */
export interface LinkedAccount {
  /** Der Login, klein geschrieben: verbindet Mail- und Kalenderkonto desselben Anbieters. */
  key: string;
  name: string;
  user: string;
  mail?: { id: string; email: string; state: string } | undefined;
  calendar?: { id: string; server: string } | undefined;
}

/** Mail- und Kalenderkonten nach Login zusammenlegen (Reihenfolge: wie die Mail-Konten, dann übrige Kalender). */
export function linkAccounts(
  mail: readonly { id: string; name: string; email: string; user?: string | undefined; state?: string | undefined }[],
  calendars: readonly { id: string; name: string; user: string; server: string }[],
): LinkedAccount[] {
  const out = new Map<string, LinkedAccount>();
  for (const m of mail) {
    const user = m.user ?? m.email;
    const key = user.toLowerCase();
    if (out.has(key)) continue;
    out.set(key, { key, name: m.name, user, mail: { id: m.id, email: m.email, state: m.state ?? "connected" } });
  }
  for (const c of calendars) {
    const key = c.user.toLowerCase();
    const hit = out.get(key);
    if (hit) { if (!hit.calendar) hit.calendar = { id: c.id, server: c.server }; continue; }
    out.set(key, { key, name: c.name, user: c.user, calendar: { id: c.id, server: c.server } });
  }
  return [...out.values()];
}
