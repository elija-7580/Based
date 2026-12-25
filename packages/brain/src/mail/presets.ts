// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail: Voreinstellungen der gängigen Anbieter, damit der Mensch beim Verbinden nur Adresse und Passwort eingibt.
// Erkannt wird an der Domain der Adresse; eigene Domains (IONOS, Strato, Zoho, Google Workspace …) kann die App
// über `MAIL_PROVIDERS` als Auswahl anbieten. Stand der Serverdaten: Dezember 2026.
import type { MailServerSettings } from "./types.js";

export interface MailPreset {
  /** Name des Anbieters, wie man ihn zeigt („Gmail“). */
  provider: string;
  /** Fehlt (mit `smtp`), wenn es keine festen Serverdaten gibt (Proton: nur über die Bridge auf dem eigenen Gerät). */
  imap?: MailServerSettings | undefined;
  smtp?: MailServerSettings | undefined;
  /** Der Anbieter verlangt ein eigenes Passwort für Mail-Programme; hier legt man es an. */
  appPassword?: { label: string; url: string; /** Wie der Anbieter es nennt, wenn nicht „App password“. */ name?: string | undefined } | undefined;
  /** Ein Satz, den man vor dem Verbinden wissen muss. */
  note?: string | undefined;
}

export interface MailProvider extends MailPreset {
  /** Domains der Adressen dieses Anbieters (klein). Leer: nur eigene Domains. */
  domains: readonly string[];
}

const tls = (host: string, port = 993): MailServerSettings => ({ host, port, secure: true });
const starttls = (host: string, port = 587): MailServerSettings => ({ host, port, secure: false });

const GMX_NOTE = "Turn on “POP3 & IMAP” in the GMX settings (Email → Settings → POP3 & IMAP) first, or the sign-in is refused.";
const ZOHO_NOTE = "Turn on IMAP access in Zoho Mail (Settings → Mail Accounts → IMAP) first. With two-factor sign-in you need an application-specific password. Accounts on your own domain use imappro.zoho.com and smtppro.zoho.com (or the .eu hosts).";

export const MAIL_PROVIDERS: readonly MailProvider[] = [
  {
    provider: "Gmail", domains: ["gmail.com", "googlemail.com"],
    imap: tls("imap.gmail.com"), smtp: tls("smtp.gmail.com", 465),
    appPassword: { label: "Create a Google app password", url: "https://myaccount.google.com/apppasswords" },
    note: "To sign in with a password, create a Google app password. This requires 2-Step Verification.",
  },
  {
    provider: "iCloud Mail", domains: ["icloud.com", "me.com", "mac.com"],
    imap: tls("imap.mail.me.com"), smtp: starttls("smtp.mail.me.com"),
    appPassword: { label: "Create an app-specific password", url: "https://account.apple.com" },
    note: "Apple needs an app-specific password (Sign-In and Security → App-Specific Passwords); your Apple Account password does not work.",
  },
  {
    provider: "Outlook.com", domains: ["outlook.com", "outlook.de", "outlook.at", "outlook.fr", "outlook.it", "outlook.es", "hotmail.com", "hotmail.de", "hotmail.co.uk", "hotmail.fr", "hotmail.it", "hotmail.es", "live.com", "live.de", "live.at", "live.co.uk", "live.fr", "live.it", "live.nl", "msn.com"],
    imap: tls("outlook.office365.com"), smtp: starttls("smtp-mail.outlook.com"),
    note: "Microsoft has largely turned off password sign-in for IMAP and SMTP, so Outlook.com may refuse this connection even with the right password.",
  },
  {
    provider: "Yahoo Mail", domains: ["yahoo.com", "yahoo.de", "yahoo.co.uk", "yahoo.fr", "yahoo.it", "yahoo.es", "yahoo.at", "ymail.com", "rocketmail.com"],
    imap: tls("imap.mail.yahoo.com"), smtp: tls("smtp.mail.yahoo.com", 465),
    appPassword: { label: "Generate a Yahoo app password", url: "https://login.yahoo.com/account/security" },
    note: "Yahoo needs an app password for mail programs; your normal password does not work.",
  },
  {
    provider: "Fastmail", domains: ["fastmail.com", "fastmail.fm", "fastmail.de", "fastmail.net", "fastmail.org", "fastmail.co.uk", "fastmail.to", "sent.com", "messagingengine.com"],
    imap: tls("imap.fastmail.com"), smtp: tls("smtp.fastmail.com", 465),
    appPassword: { label: "Create a Fastmail app password", url: "https://app.fastmail.com/settings/security" },
    note: "Fastmail needs an app password with IMAP and SMTP access; your normal password does not work.",
  },
  { provider: "GMX", domains: ["gmx.de", "gmx.net", "gmx.at", "gmx.ch"], imap: tls("imap.gmx.net"), smtp: starttls("mail.gmx.net"), note: GMX_NOTE },
  { provider: "GMX", domains: ["gmx.com", "gmx.us", "gmx.co.uk", "gmx.fr", "gmx.es"], imap: tls("imap.gmx.com"), smtp: starttls("mail.gmx.com"), note: GMX_NOTE },
  {
    provider: "WEB.DE", domains: ["web.de"], imap: tls("imap.web.de"), smtp: starttls("smtp.web.de"),
    note: "Turn on “POP3/IMAP Abruf” in the WEB.DE settings (E-Mail → Einstellungen → POP3/IMAP Abruf) first, or the sign-in is refused.",
  },
  {
    provider: "T-Online", domains: ["t-online.de", "magenta.de"], imap: tls("secureimap.t-online.de"), smtp: tls("securesmtp.t-online.de", 465),
    note: "Telekom needs a separate email password (“Passwort für E-Mail-Programme”) that you set in the Telekom customer centre; the Telekom login password does not work.",
  },
  { provider: "Posteo", domains: ["posteo.de", "posteo.net", "posteo.org", "posteo.eu", "posteo.at", "posteo.ch"], imap: tls("posteo.de"), smtp: tls("posteo.de", 465) },
  { provider: "mailbox.org", domains: ["mailbox.org"], imap: tls("imap.mailbox.org"), smtp: tls("smtp.mailbox.org", 465) },
  {
    provider: "Proton Mail", domains: ["proton.me", "protonmail.com", "protonmail.ch", "pm.me"],
    note: "Proton Mail only works through Proton Mail Bridge (paid plans): install it on the computer that runs your Based server and enter the server (127.0.0.1), ports and password that the Bridge shows.",
  },
  { provider: "IONOS", domains: ["ionos.de", "online.de", "onlinehome.de", "1und1.de"], imap: tls("imap.ionos.de"), smtp: tls("smtp.ionos.de", 465) },
  { provider: "IONOS", domains: ["ionos.com", "ionos.co.uk"], imap: tls("imap.ionos.com"), smtp: tls("smtp.ionos.com", 465) },
  {
    // Quellen (Infomaniak, offizielle Hilfe): https://www.infomaniak.com/en/support/faq/2427 (IMAP mail.infomaniak.com
    // 993 SSL, SMTP mail.infomaniak.com 587 STARTTLS, Benutzer = ganze Adresse, Passwort der Adresse),
    // https://www.infomaniak.com/en/support/faq/1321 (25. 12. 2026: für andere Programme ein Gerätepasswort je Adresse unter
    // Devices → Add a device; das Passwort des Infomaniak-Kontos wird abgelehnt) und
    // https://news.infomaniak.com/en/create-free-email-address (freie Adressen @ik.me, @ikmail.com, @etik.com).
    provider: "Infomaniak", domains: ["ik.me", "ikmail.com", "etik.com"],
    imap: tls("mail.infomaniak.com"), smtp: starttls("mail.infomaniak.com"),
    appPassword: { label: "Open Infomaniak Manager", url: "https://manager.infomaniak.com/", name: "Device password" },
    note: "Infomaniak needs a device password for this address, not the password you use to sign in to Infomaniak. In the Manager, open Mail Service → your domain → this address → Devices → Add a device. The password is shown only once.",
  },
  { provider: "Strato", domains: ["strato.de"], imap: tls("imap.strato.de"), smtp: tls("smtp.strato.de", 465) },
  { provider: "Zoho Mail", domains: ["zoho.com", "zohomail.com"], imap: tls("imap.zoho.com"), smtp: tls("smtp.zoho.com", 465), appPassword: { label: "Create a Zoho application-specific password", url: "https://accounts.zoho.com" }, note: ZOHO_NOTE },
  { provider: "Zoho Mail", domains: ["zoho.eu", "zohomail.eu"], imap: tls("imap.zoho.eu"), smtp: tls("smtp.zoho.eu", 465), appPassword: { label: "Create a Zoho application-specific password", url: "https://accounts.zoho.eu" }, note: ZOHO_NOTE },
];

/** Domain einer Adresse (klein), `""` wenn keine da ist. */
function domainOf(email: string): string {
  const s = email.trim().toLowerCase();
  const at = s.lastIndexOf("@");
  return at >= 0 ? s.slice(at + 1).replace(/[>\s].*$/, "") : "";
}

/** Voreinstellung für die Adresse, wenn ihr Anbieter bekannt ist. */
export function mailPreset(email: string): MailPreset | undefined {
  const domain = domainOf(email);
  if (!domain) return undefined;
  const hit = MAIL_PROVIDERS.find((p) => p.domains.includes(domain));
  if (!hit) return undefined;
  const { domains: _domains, ...preset } = hit;
  return { ...preset, ...(preset.imap ? { imap: { ...preset.imap } } : {}), ...(preset.smtp ? { smtp: { ...preset.smtp } } : {}) };
}

/** Voreinstellung eines Anbieters nach Namen – für Adressen auf eigener Domain (Infomaniak, IONOS, Strato …). */
export function mailProviderPreset(provider: string): MailPreset | undefined {
  const hit = MAIL_PROVIDERS.find((p) => p.provider === provider);
  if (!hit) return undefined;
  const { domains: _domains, ...preset } = hit;
  return { ...preset, ...(preset.imap ? { imap: { ...preset.imap } } : {}), ...(preset.smtp ? { smtp: { ...preset.smtp } } : {}) };
}

/**
 * Serverdaten zum Vorbelegen des Formulars: die des Anbieters, sonst die übliche Vermutung `imap.<domain>` (993, TLS)
 * und `smtp.<domain>` (465, TLS). Ohne Domain bleiben die Hosts leer.
 */
export function guessMailSettings(email: string): { imap: MailServerSettings; smtp: MailServerSettings } {
  const preset = mailPreset(email);
  if (preset?.imap && preset.smtp) return { imap: preset.imap, smtp: preset.smtp };
  const domain = domainOf(email);
  return { imap: tls(domain ? `imap.${domain}` : ""), smtp: tls(domain ? `smtp.${domain}` : "", 465) };
}
