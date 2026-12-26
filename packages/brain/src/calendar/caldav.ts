// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// „KI überall, auch schreiben“ (Elijá, 11.12.2026): Kalender lesen UND schreiben über CalDAV (RFC 4791) – iCloud,
// Fastmail, Nextcloud und jeder andere CalDAV-Server mit Benutzername und (App-)Passwort.
//
// Google Calendar (Abnahme 22.12.2026, Elijá: „Kalender Google und iCloud am wichtigsten“) läuft für die
// Kalender-Ansicht ebenfalls hierüber: Google bietet CalDAV nur mit OAuth (`Authorization: Bearer …`), das Token
// kommt aus der Google-Anmeldung des Based-Servers (`googleCalDavClient`). Agenten erreichen Google Calendar weiter
// nur über Googles MCP-Server (docs/connections.md, „Google Workspace“).
//
// Hier steht nur das Protokoll, ohne Netz und ohne Speicher: Anfragen bauen, Antworten (Multistatus) lesen, Termine
// als iCalendar schreiben. Den Weg ins Netz gibt der Aufrufer als `fetch` (am Server, weil Browser CalDAV nicht
// direkt dürfen). Nach Verhalten von RFC 4791/6638 gebaut, kein fremder Code.

/** `fresh`: das zuletzt gelieferte Token wurde abgelehnt (401) – ein neues holen statt des gemerkten. */
export type CalDavBearer = (fresh?: boolean) => Promise<string>;

export interface CalDavCredentials {
  /** Startadresse, z. B. https://caldav.icloud.com/ */
  server: string;
  user: string;
  password: string;
}

/** OAuth statt Passwort (Google Calendar): das Token gibt der Aufrufer, samt Erneuerung. */
export interface CalDavBearerCredentials { server: string; user: string; bearer: CalDavBearer }

export interface CalDavCalendar {
  /** Volle Adresse der Sammlung, mit „/“ am Ende. */
  url: string;
  name: string;
  color?: string | undefined;
  /** Nur lesen (abonniert, geteilt ohne Schreibrecht). */
  readOnly: boolean;
  /** Stand des Inhalts (CTag und Sync-Token, soweit der Server sie nennt): ein anderer Wert heißt, etwas hat sich geändert. */
  tag?: string | undefined;
}

export interface CalDavObject {
  /** Volle Adresse der .ics-Datei. */
  url: string;
  etag?: string | undefined;
  ics: string;
}

export class CalDavError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "CalDavError";
  }
}

export type CalDavFetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<{ status: number; headers: { get(name: string): string | null }; text(): Promise<string> }>;

/** Bekannte Anbieter: Startadresse und wie man an ein App-Passwort kommt. */
export const CALDAV_PRESETS = {
  icloud: { name: "iCloud", server: "https://caldav.icloud.com/", help: "Use your Apple ID and an app-specific password (appleid.apple.com → Sign-In and Security → App-Specific Passwords)." },
  fastmail: { name: "Fastmail", server: "https://caldav.fastmail.com/dav/", help: "Use your Fastmail address and an app password." },
  // Quelle (Infomaniak, offizielle Hilfe): https://www.infomaniak.com/en/support/faq/1544 – CalDAV und CardDAV unter
  // https://sync.infomaniak.com, Benutzer ist die Infomaniak-Kennung (nicht die Mailadresse), Anwendungspasswort bei 2FA.
  infomaniak: { name: "Infomaniak", server: "https://sync.infomaniak.com/", help: "Use your Infomaniak ID (for example AB12345, not your email address) and an application password from the Infomaniak Manager. Infomaniak shows both at config.infomaniak.com." },
} as const;

/** Google Calendar über CalDAV (developers.google.com/workspace/calendar/caldav/v2/guide): nur https, nur OAuth 2.0. */
export const GOOGLE_CALDAV_HOST = "apidata.googleusercontent.com";
const GOOGLE_CALDAV = `https://${GOOGLE_CALDAV_HOST}/caldav/v2/`;
/** Prinzipal eines Google-Kontos; die Kennung des Hauptkalenders ist die Mailadresse. */
export const googleCalDavServer = (email: string) => `${GOOGLE_CALDAV}${encodeURIComponent(email)}/user`;
/** Der Hauptkalender, wie Google ihn dokumentiert – Rückfall, falls die Suche der Kalender nichts liefert. */
export const googleCalDavPrimary = (email: string) => `${GOOGLE_CALDAV}${encodeURIComponent(email)}/events/`;
/** OAuth-Scope, den Googles CalDAV verlangt (Lesen und Schreiben). */
export const GOOGLE_CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar";

/** Sätze für die Google-Anmeldung (Bearer). Der erste endet auf das, was die Oberfläche als Knopf anbietet. */
export const GOOGLE_CALENDAR_SIGN_IN = "Google no longer lets Based use this calendar. Sign in again to bring it back.";
const GOOGLE_CALENDAR_DENIED = "Google refused access to this calendar. Check that the CalDAV API is enabled for your Google client and that Calendar was allowed when signing in.";
const GOOGLE_CALENDAR_READ_ONLY = "Google did not allow this change. The calendar may be read-only for your account.";

/** Was bei einer abgelehnten Anmeldung zu tun ist – je Anbieter, erkannt an Server oder Benutzername. */
function authHint(server: string, user: string): string {
  if (/googleusercontent\.com|google\.com/i.test(server)) return "Google calendars need a Google sign-in instead of a password: choose Google Calendar in Connections.";
  if (/icloud\.com/i.test(server) || /@(icloud|me|mac)\.com$/i.test(user)) return "For iCloud, use an app-specific password.";
  if (/infomaniak\.com/i.test(server)) return "For Infomaniak, use your Infomaniak ID (for example AB12345) as the user name and an application password.";
  if (/fastmail\.com/i.test(server)) return "For Fastmail, use an app password.";
  return "Check both. Many providers need an app password here instead of the account password.";
}

// MARK: XML (klein, nur was Multistatus-Antworten brauchen)

const decode = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, "&");
const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Namensraum-Präfixe entfernen (`<d:href>` → `<href>`), damit Antworten verschiedener Server gleich aussehen. */
const plain = (xml: string) => xml.replace(/<(\/?)[A-Za-z][\w.-]*:/g, "<$1").replace(/\s+xmlns(:\w+)?="[^"]*"/g, "");
/** Inhalt des ersten Elements `tag` (ohne Attribute); `undefined`, wenn es fehlt. */
const first = (xml: string, tag: string): string | undefined => {
  const m = new RegExp(`<${tag}(?:\\s[^>]*)?(?:/>|>([\\s\\S]*?)</${tag}>)`).exec(xml);
  return m ? (m[1] ?? "") : undefined;
};
const all = (xml: string, tag: string): string[] => [...xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "g"))].map((m) => m[1]!);

interface DavResponse { href: string; props: string; ok: boolean }

/** Antworten eines Multistatus: Adresse und die Eigenschaften mit Status 200. */
export function parseMultistatus(xml: string): DavResponse[] {
  return all(plain(xml), "response").map((r) => {
    const href = decode((first(r, "href") ?? "").trim());
    const good = all(r, "propstat").filter((p) => /\s2\d\d\s/.test(first(p, "status") ?? " 200 ")).map((p) => first(p, "prop") ?? "").join("");
    return { href, props: good, ok: good !== "" };
  });
}

const absolute = (href: string, base: string) => new URL(href, base).toString();

/**
 * Zweiter Satz zu „could not be reached“ (Abnahme K2, 22.12.2026): vorher stand die Meldung des Transports in Klammern
 * („fetch failed“), mit der niemand etwas anfangen kann. Eine Meldung, die etwas sagt, bleibt erhalten.
 */
export function unreachableHint(e: unknown): string {
  const raw = e instanceof Error ? e.message.trim() : "";
  if (!raw || /fetch failed|failed to fetch|networkerror|load failed|invalid url|econnrefused|enotfound|etimedout|socket/i.test(raw)) return "Check the address and that the server is online.";
  return /[.!?]$/.test(raw) ? raw : raw + ".";
}

// MARK: Anfragen

const PROPFIND = (props: string) => `<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/" xmlns:cs="http://calendarserver.org/ns/"><d:prop>${props}</d:prop></d:propfind>`;

/** UTC im iCalendar-Format: 20261211T153000Z */
export const icsUTC = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
/** Ganztägig: 20261211 (Kalendertag in UTC-Mitternacht gezählt; Aufrufer geben lokale Tage als UTC-Mitternacht). */
const icsDay = (ms: number) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, "");

export function calendarQuery(fromMs: number, toMs: number): string {
  return `<?xml version="1.0" encoding="utf-8"?><c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:getetag/><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="${icsUTC(fromMs)}" end="${icsUTC(toMs)}"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`;
}

export class CalDavClient {
  /** Basic steht fest; ein Bearer-Token wird je Anfrage geholt (es läuft ab und wird erneuert). */
  private readonly basic: string | undefined;
  private readonly bearer: CalDavBearer | undefined;
  constructor(private readonly creds: CalDavCredentials | CalDavBearerCredentials, private readonly fetch: CalDavFetch) {
    if ("bearer" in creds) this.bearer = creds.bearer;
    else this.basic = "Basic " + btoa(unescape(encodeURIComponent(`${creds.user}:${creds.password}`)));
  }

  private async authorization(fresh = false): Promise<string> {
    if (!this.bearer) return this.basic!;
    try {
      return "Bearer " + await this.bearer(fresh);
    } catch (e) {
      // Der Aufrufer sagt selbst, was fehlt (Netz weg, Zustimmung widerrufen); alles andere heißt: neu anmelden.
      throw e instanceof CalDavError ? e : new CalDavError(GOOGLE_CALENDAR_SIGN_IN, 401);
    }
  }

  private async request(method: string, url: string, o: { body?: string; depth?: "0" | "1"; headers?: Record<string, string> } = {}) {
    // Adressen stehen in den Antworten des Servers. Die Anmeldung geht nie unverschlüsselt weiter, wenn sie verschlüsselt begann.
    const target = URL.canParse(url) ? new URL(url) : undefined;
    if (this.basic && (!target || (target.protocol !== "https:" && !(target.protocol === "http:" && /^http:/i.test(this.creds.server))))) throw new CalDavError("The calendar server named an address that is not secure (https).", 400);
    const send = async (fresh: boolean) => {
      const headers: Record<string, string> = { Authorization: await this.authorization(fresh), ...(o.depth ? { Depth: o.depth } : {}), ...(o.body ? { "Content-Type": method === "PUT" ? "text/calendar; charset=utf-8" : "application/xml; charset=utf-8" } : {}), ...(o.headers ?? {}) };
      try {
        return await this.fetch(url, { method, headers, ...(o.body !== undefined ? { body: o.body } : {}) });
      } catch (e) {
        if (e instanceof CalDavError) throw e;
        throw new CalDavError(`The calendar server could not be reached. ${unreachableHint(e)}`, 0);
      }
    };
    let res = await send(false);
    // Abgelaufen oder zurückgezogen, obwohl es nach der Uhr noch galt: genau einmal mit einem neuen Token wiederholen.
    if (res.status === 401 && this.bearer) res = await send(true);
    if (this.bearer && res.status === 401) throw new CalDavError(GOOGLE_CALENDAR_SIGN_IN, 401);
    if (this.bearer && res.status === 403) throw new CalDavError(method === "PUT" || method === "DELETE" ? GOOGLE_CALENDAR_READ_ONLY : GOOGLE_CALENDAR_DENIED, 403);
    if (res.status === 401 || res.status === 403) throw new CalDavError(`The calendar server did not accept the name or password. ${authHint(this.creds.server, this.creds.user)}`, res.status);
    if (res.status === 412) throw new CalDavError("The event was changed somewhere else in the meantime. Read it again and retry.", 412);
    if (res.status === 404) throw new CalDavError("Not found on the calendar server.", 404);
    if (res.status >= 400) throw new CalDavError(`The calendar server answered with HTTP ${res.status}.`, res.status);
    return res;
  }

  private async propfind(url: string, props: string, depth: "0" | "1") {
    const res = await this.request("PROPFIND", url, { body: PROPFIND(props), depth });
    return parseMultistatus(await res.text());
  }

  /** Wo die Kalender des Kontos liegen (calendar-home-set), nach `calendars()`. */
  home: string | undefined;

  /**
   * Alle Kalender des Kontos (nur Sammlungen mit Terminen; Erinnerungen und Adressbücher nicht). `home`: die zuletzt
   * gefundene Adresse, dann genügt eine Anfrage statt drei. Gibt es sie nicht mehr oder liegt dort nichts, wird neu gesucht.
   */
  async calendars(home?: string): Promise<CalDavCalendar[]> {
    if (home) {
      try {
        const found = await this.collections(home);
        if (found.length) { this.home = home; return found; }
      } catch (e) {
        if (!(e instanceof CalDavError) || [0, 401, 403].includes(e.status) || e.status >= 500) throw e;
      }
    }
    const homeURL = await this.findHome();
    const found = await this.collections(homeURL);
    this.home = homeURL;
    return found;
  }

  private async findHome(): Promise<string> {
    const start = this.creds.server;
    const who = await this.propfind(start, "<d:current-user-principal/>", "0");
    const principalHref = decode((first(who[0]?.props ?? "", "current-user-principal")?.match(/<href>([\s\S]*?)<\/href>/)?.[1] ?? "").trim());
    const principal = principalHref ? absolute(principalHref, start) : start;
    const home = await this.propfind(principal, "<c:calendar-home-set/>", "0");
    const homeHref = decode((first(home[0]?.props ?? "", "calendar-home-set")?.match(/<href>([\s\S]*?)<\/href>/)?.[1] ?? "").trim());
    if (!homeHref) throw new CalDavError("This server does not offer calendars for this account.", 404);
    return absolute(homeHref, principal);
  }

  private async collections(homeURL: string): Promise<CalDavCalendar[]> {
    const list = await this.propfind(homeURL, "<d:displayname/><d:resourcetype/><c:supported-calendar-component-set/><a:calendar-color/><d:current-user-privilege-set/><cs:getctag/><d:sync-token/>", "1");
    const out: CalDavCalendar[] = [];
    for (const r of list) {
      if (!/<calendar\s*\/?>/.test(first(r.props, "resourcetype") ?? "")) continue;
      const comps = first(r.props, "supported-calendar-component-set");
      if (comps !== undefined && comps.trim() && !/name="VEVENT"/i.test(comps)) continue;
      const privs = first(r.props, "current-user-privilege-set");
      const readOnly = privs !== undefined && privs.trim() !== "" && !/<(write|write-content|all)\s*\/?>/.test(privs);
      const color = first(r.props, "calendar-color")?.trim();
      const ctag = first(r.props, "getctag")?.trim(), sync = first(r.props, "sync-token")?.trim();
      out.push({ url: absolute(r.href, homeURL), name: decode(first(r.props, "displayname")?.trim() || "Calendar"), ...(color ? { color: color.slice(0, 7) } : {}), readOnly, ...(ctag || sync ? { tag: `${ctag ?? ""} ${sync ?? ""}` } : {}) });
    }
    return out;
  }

  /** Termine (Dateien) mit einem Vorkommen im Zeitraum. `whole`: hat der Server die Antwort gekürzt (507), ist das ein Fehler. */
  async objects(calendarURL: string, fromMs: number, toMs: number, o: { whole?: boolean } = {}): Promise<CalDavObject[]> {
    const res = await this.request("REPORT", calendarURL, { body: calendarQuery(fromMs, toMs), depth: "1" });
    const xml = await res.text();
    if (o.whole && /<(?:[\w.-]+:)?status(?:\s[^>]*)?>\s*HTTP\/[\d.]+\s+507\b/i.test(xml)) throw new CalDavError("The calendar server shortened its answer.", 507);
    return parseMultistatus(xml).filter((r) => r.ok).map((r) => {
      const etag = first(r.props, "getetag")?.trim();
      return { url: absolute(r.href, calendarURL), ...(etag ? { etag: decode(etag) } : {}), ics: decode(first(r.props, "calendar-data") ?? "") };
    }).filter((o) => o.ics.includes("BEGIN:VCALENDAR"));
  }

  async get(url: string): Promise<CalDavObject> {
    const res = await this.request("GET", url);
    const etag = res.headers.get("etag") ?? undefined;
    return { url, ...(etag ? { etag } : {}), ics: await res.text() };
  }

  /**
   * Neu anlegen (`etag` fehlt: nur, wenn es die Datei noch nicht gibt) oder ändern (nur, wenn sie unverändert ist).
   * Google kennt von den `If-*`-Köpfen nur `If-Match` (CalDAV API Developer's Guide); neu angelegt wird dort ohne
   * Vorbedingung – die Adresse trägt eine frische UID, eine Datei unter ihr gibt es nicht.
   */
  async put(url: string, ics: string, etag?: string): Promise<string | undefined> {
    const res = await this.request("PUT", url, { body: ics, headers: etag ? { "If-Match": etag } : this.bearer ? {} : { "If-None-Match": "*" } });
    return res.headers.get("etag") ?? undefined;
  }

  async delete(url: string, etag?: string): Promise<void> {
    await this.request("DELETE", url, etag ? { headers: { "If-Match": etag } } : {});
  }
}

/**
 * Google Calendar: derselbe Client mit Bearer statt Passwort. Zwei Dinge sind anders als bei einem Passwort-Konto:
 * das Token geht nur an Googles CalDAV-Host (eine Adresse aus einer Antwort kann es nie woandershin tragen), und
 * liefert die Suche der Kalender nichts Brauchbares, gilt der dokumentierte Hauptkalender des Kontos.
 */
export function googleCalDavClient(email: string, bearer: CalDavBearer, fetch: CalDavFetch): CalDavClient {
  const guarded: CalDavFetch = (url, init) => {
    const target = URL.canParse(url) ? new URL(url) : undefined;
    if (!target || target.protocol !== "https:" || target.hostname !== GOOGLE_CALDAV_HOST || target.port || target.username || target.password) {
      throw new CalDavError("Unexpected calendar server address.", 400);
    }
    return fetch(url, init);
  };
  return new GoogleCalDavClient({ server: googleCalDavServer(email), user: email, bearer }, guarded);
}

class GoogleCalDavClient extends CalDavClient {
  constructor(private readonly account: CalDavBearerCredentials, fetch: CalDavFetch) { super(account, fetch); }
  override async calendars(home?: string): Promise<CalDavCalendar[]> {
    try {
      const found = await super.calendars(home);
      if (found.length) return found;
    } catch (e) {
      // Anmeldung, Freigabe und Netz sind echte Gründe; nur „hier gibt es keine Suche“ führt zum Hauptkalender.
      if (!(e instanceof CalDavError) || [0, 401, 403].includes(e.status) || e.status >= 500) throw e;
    }
    return [{ url: googleCalDavPrimary(this.account.user), name: this.account.user, readOnly: false }];
  }
}

// MARK: iCalendar schreiben

export interface EventDraft {
  title: string;
  startMs: number;
  endMs: number;
  allDay?: boolean | undefined;
  location?: string | undefined;
  description?: string | undefined;
  url?: string | undefined;
  free?: boolean | undefined;
  /** Gäste (E-Mail-Adressen). Der Server verschickt dann Einladungen – das braucht immer die Zustimmung des Menschen. */
  attendees?: readonly string[] | undefined;
  organizer?: string | undefined;
}

/** Text für eine iCalendar-Zeile: Sonderzeichen maskiert, auf 75 Bytes gefaltet. */
function prop(name: string, value: string): string {
  const v = value.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r\n?|\n/g, "\\n");
  const line = `${name}:${v}`;
  const out: string[] = [];
  let cur = "";
  for (const ch of line) {
    if (new TextEncoder().encode(cur + ch).length > (out.length ? 74 : 75)) { out.push(cur); cur = ""; }
    cur += ch;
  }
  out.push(cur);
  return out.join("\r\n ");
}

function eventLines(uid: string, d: EventDraft, nowMs: number, sequence = 0): string[] {
  const lines = [
    "BEGIN:VEVENT", `UID:${uid}`, `DTSTAMP:${icsUTC(nowMs)}`,
    d.allDay ? `DTSTART;VALUE=DATE:${icsDay(d.startMs)}` : `DTSTART:${icsUTC(d.startMs)}`,
    d.allDay ? `DTEND;VALUE=DATE:${icsDay(Math.max(d.endMs, d.startMs + 86_400_000))}` : `DTEND:${icsUTC(Math.max(d.endMs, d.startMs))}`,
    prop("SUMMARY", d.title),
  ];
  if (d.location) lines.push(prop("LOCATION", d.location));
  if (d.description) lines.push(prop("DESCRIPTION", d.description));
  if (d.url) {
    const u = new URL(d.url);
    if (!/^https?:$/.test(u.protocol) || u.username || u.password) throw new Error("Choose a web link.");
    lines.push("URL:" + u.href);
  }
  if (d.free) lines.push("TRANSP:TRANSPARENT");
  if (sequence) lines.push(`SEQUENCE:${sequence}`);
  if (d.attendees?.length) {
    if (d.organizer) lines.push(`ORGANIZER:mailto:${d.organizer}`);
    for (const a of d.attendees) lines.push(`ATTENDEE;RSVP=TRUE;PARTSTAT=NEEDS-ACTION;ROLE=REQ-PARTICIPANT:mailto:${a}`);
  }
  lines.push("END:VEVENT");
  return lines;
}

export function eventICS(uid: string, d: EventDraft, nowMs: number): string {
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Based//Based Calendar//EN", "CALSCALE:GREGORIAN", ...eventLines(uid, d, nowMs), "END:VCALENDAR", ""].join("\r\n");
}

/**
 * Einen bestehenden Termin ändern: der erste VEVENT ohne RECURRENCE-ID wird ersetzt, alles andere (Zeitzonen,
 * Ausnahmen, Alarme anderer Termine) bleibt. Wiederkehrende Termine lehnt der Aufrufer vorher ab.
 */
export function replaceEvent(ics: string, uid: string, d: EventDraft, nowMs: number, preserveTimes = false): string {
  const text = ics.replace(/\r?\n[ \t]/g, "");
  const m = /^BEGIN:VEVENT\r?\n([\s\S]*?)^END:VEVENT\r?\n?/im.exec(text);
  if (!m) return eventICS(uid, d, nowMs);
  const seq = Number(/^SEQUENCE:(\d+)/m.exec(m[1]!)?.[1] ?? 0) + 1;
  const alarms = (m[1]!.match(/BEGIN:VALARM[\s\S]*?END:VALARM\r?\n?/g) ?? []).map((x) => x.trim());
  // Ohne neue Gästeliste bleiben Einladende und Gäste, wie sie sind.
  const properties = m[1]!.replace(/BEGIN:VALARM[\s\S]*?END:VALARM\r?\n?/gi, "").split(/\r?\n/);
  const people = d.attendees ? [] : properties.filter((l) => /^(ORGANIZER|ATTENDEE)[;:]/i.test(l));
  // Keep third-party fields such as color, categories, availability and video-conference metadata.
  const extra = properties.filter((l) =>
    !!l && !/^(UID|DTSTAMP|DTSTART|DTEND|DURATION|SUMMARY|LOCATION|DESCRIPTION|SEQUENCE|ORGANIZER|ATTENDEE|LAST-MODIFIED)[;:]/i.test(l)
      && !(d.url !== undefined && /^URL[;:]/i.test(l)) && !(d.free !== undefined && /^TRANSP[;:]/i.test(l)));
  const lines = eventLines(uid, d, nowMs, seq);
  // A notes or attendee edit must keep the provider's original TZID, floating time or DURATION.
  if (preserveTimes) {
    const timing = /^(DTSTART|DTEND|DURATION)[;:]/i;
    const originalTimes = properties.filter((line) => timing.test(line));
    if (originalTimes.length) lines.splice(lines.findIndex((line) => timing.test(line)), 2, ...originalTimes);
  }
  lines.splice(lines.length - 1, 0, ...extra, ...people, ...alarms.flatMap((a) => a.split(/\r?\n/)));
  return text.slice(0, m.index).replace(/\r?\n/g, "\r\n") + lines.join("\r\n") + "\r\n" + text.slice(m.index + m[0].length).replace(/\r?\n/g, "\r\n");
}

/** Hat die Datei Wiederholungen (RRULE, RDATE oder Ausnahmen)? Die ändert die KI nicht. */
export const isRecurring = (ics: string) => {
  // Clock changes in VTIMEZONE carry their own yearly RRULEs.
  const events = ics.replace(/\r?\n[ \t]/g, "").replace(/^BEGIN:VTIMEZONE\s*$[\s\S]*?^END:VTIMEZONE\s*$/gim, "");
  return /^(RRULE|RDATE|RECURRENCE-ID)[:;]/im.test(events);
};

/** Hat der Termin Gäste außer dem Einladenden? Änderungen daran benachrichtigen sie. */
export const hasGuests = (ics: string) => /^ATTENDEE[;:]/im.test(ics.replace(/\r?\n[ \t]/g, ""));

/** UID des ersten Termins einer Datei. */
export const uidOf = (ics: string) => /^UID:(.+)$/m.exec(ics.replace(/\r?\n[ \t]/g, ""))?.[1]?.trim();

export { escape as xmlEscape };
