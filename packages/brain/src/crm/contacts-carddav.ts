// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kontakte-Abgleich mit dem Handy: ein Adressbuch bei iCloud, Fastmail, Infomaniak, Nextcloud … über CardDAV
// (RFC 6352) lesen und schreiben. Nur das Protokoll; den Weg ins Netz gibt der Aufrufer als `fetch` (am Server).
// Fehler und Multistatus wie beim Kalender (calendar/caldav.ts), kein fremder Code.
import { CalDavError, parseMultistatus, type CalDavCredentials, type CalDavFetch } from "../calendar/caldav.js";

/** Bekannte Anbieter: CardDAV-Startadresse zum CalDAV-Konto mit demselben Login. */
export const CARDDAV_SERVERS: ReadonlyArray<{ calendar: RegExp; server: string }> = [
  { calendar: /^https:\/\/caldav\.icloud\.com\//i, server: "https://contacts.icloud.com/" },
  { calendar: /^https:\/\/caldav\.fastmail\.com\//i, server: "https://carddav.fastmail.com/dav/" },
];

/** CardDAV-Adresse zum Kalender-Server (Nextcloud, Infomaniak und Co. bieten beides unter derselben Adresse an). */
export const carddavServerFor = (calendarServer: string) => CARDDAV_SERVERS.find((s) => s.calendar.test(calendarServer))?.server ?? calendarServer;

export interface CardRef { href: string; etag?: string | undefined }
export interface Card { href: string; etag?: string | undefined; vcard: string }

/** Was der Abgleich von einem Adressbuch braucht (im Test ein Fake). */
export interface ContactBook {
  /** Ändert sich, sobald sich irgendeine Karte ändert; `undefined`, wenn der Server keinen anbietet. */
  ctag(): Promise<string | undefined>;
  list(): Promise<CardRef[]>;
  fetch(hrefs: readonly string[]): Promise<Card[]>;
  /** Ändern, nur wenn unverändert (`etag`); 412 wirft. Gibt das neue ETag, wenn der Server es nennt. */
  put(href: string, vcard: string, etag?: string): Promise<string | undefined>;
  create(uid: string, vcard: string): Promise<CardRef>;
  delete(href: string, etag?: string): Promise<void>;
}

const decode = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16))).replace(/&#13;/g, "\r").replace(/&amp;/g, "&");
const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const plainTag = (props: string, tag: string): string | undefined => {
  const m = new RegExp(`<(?:[A-Za-z][\\w.-]*:)?${tag}(?:\\s[^>]*)?(?:/>|>([\\s\\S]*?)</(?:[A-Za-z][\\w.-]*:)?${tag}>)`).exec(props);
  return m ? (m[1] ?? "") : undefined;
};
const hrefIn = (s: string | undefined) => decode((s ?? "").match(/<(?:[\w-]+:)?href>([\s\S]*?)<\/(?:[\w-]+:)?href>/)?.[1] ?? "").trim();
const abs = (href: string, base: string) => new URL(href, base).toString();
const samePath = (a: string, b: string) => decodeURIComponent(new URL(a).pathname).replace(/\/$/, "") === decodeURIComponent(new URL(b).pathname).replace(/\/$/, "");

const PROPFIND = (props: string) => `<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:" xmlns:card="urn:ietf:params:xml:ns:carddav" xmlns:cs="http://calendarserver.org/ns/"><d:prop>${props}</d:prop></d:propfind>`;

export interface AddressBookInfo { url: string; name: string }

export class CardDavClient {
  private readonly auth: string;
  constructor(private readonly creds: CalDavCredentials, private readonly fetchFn: CalDavFetch) {
    this.auth = "Basic " + btoa(unescape(encodeURIComponent(`${creds.user}:${creds.password}`)));
  }

  private async request(method: string, url: string, o: { body?: string; depth?: "0" | "1"; headers?: Record<string, string>; type?: string } = {}) {
    const headers: Record<string, string> = { Authorization: this.auth, ...(o.depth ? { Depth: o.depth } : {}), ...(o.body !== undefined ? { "Content-Type": o.type ?? "application/xml; charset=utf-8" } : {}), ...(o.headers ?? {}) };
    let res: Awaited<ReturnType<CalDavFetch>>;
    try {
      res = await this.fetchFn(url, { method, headers, ...(o.body !== undefined ? { body: o.body } : {}) });
    } catch (e) {
      throw new CalDavError(`The contacts server could not be reached${e instanceof Error && e.message ? ` (${e.message})` : ""}.`, 0);
    }
    if (res.status === 401 || res.status === 403) throw new CalDavError("The contacts server did not accept the name or password. For iCloud, use an app-specific password.", res.status);
    if (res.status === 412) throw new CalDavError("The contact was changed somewhere else in the meantime.", 412);
    if (res.status === 404) throw new CalDavError("Not found on the contacts server.", 404);
    if (res.status >= 400) throw new CalDavError(`The contacts server answered with HTTP ${res.status}.`, res.status);
    return res;
  }

  private async propfind(url: string, props: string, depth: "0" | "1") {
    const res = await this.request("PROPFIND", url, { body: PROPFIND(props), depth });
    return parseMultistatus(await res.text());
  }

  /** Alle Adressbücher des Kontos (current-user-principal → addressbook-home-set → Sammlungen). */
  async addressBooks(): Promise<AddressBookInfo[]> {
    const start = this.creds.server;
    const who = await this.propfind(start, "<d:current-user-principal/>", "0");
    const principalHref = hrefIn(plainTag(who[0]?.props ?? "", "current-user-principal"));
    const principal = principalHref ? abs(principalHref, start) : start;
    const home = await this.propfind(principal, "<card:addressbook-home-set/>", "0");
    const homeHref = hrefIn(plainTag(home[0]?.props ?? "", "addressbook-home-set"));
    if (!homeHref) throw new CalDavError("This server does not offer contacts for this account.", 404);
    const homeURL = abs(homeHref, principal);
    const list = await this.propfind(homeURL, "<d:displayname/><d:resourcetype/>", "1");
    return list
      .filter((r) => /<(?:[\w-]+:)?addressbook\s*\/?>/.test(plainTag(r.props, "resourcetype") ?? ""))
      .map((r) => ({ url: abs(r.href, homeURL), name: decode(plainTag(r.props, "displayname")?.trim() || "Contacts") }));
  }

  /** Ein Adressbuch als `ContactBook`. */
  book(url: string): ContactBook {
    const request = this.request.bind(this);
    const propfind = this.propfind.bind(this);
    return {
      async ctag() {
        const r = await propfind(url, "<cs:getctag/><d:sync-token/>", "0");
        const props = r[0]?.props ?? "";
        const v = (plainTag(props, "getctag") ?? plainTag(props, "sync-token"))?.trim();
        return v ? decode(v) : undefined;
      },
      async list() {
        const r = await propfind(url, "<d:getetag/><d:resourcetype/>", "1");
        return r.filter((x) => x.ok && !samePath(abs(x.href, url), url) && !/<(?:[\w-]+:)?collection\s*\/?>/.test(plainTag(x.props, "resourcetype") ?? ""))
          .map((x) => { const etag = plainTag(x.props, "getetag")?.trim(); return { href: abs(x.href, url), ...(etag ? { etag: decode(etag) } : {}) }; });
      },
      async fetch(hrefs) {
        const out: Card[] = [];
        for (let i = 0; i < hrefs.length; i += 100) {
          const part = hrefs.slice(i, i + 100);
          const body = `<?xml version="1.0" encoding="utf-8"?><card:addressbook-multiget xmlns:d="DAV:" xmlns:card="urn:ietf:params:xml:ns:carddav"><d:prop><d:getetag/><card:address-data/></d:prop>${part.map((h) => `<d:href>${escape(new URL(h).pathname)}</d:href>`).join("")}</card:addressbook-multiget>`;
          const res = await request("REPORT", url, { body, depth: "1" });
          for (const r of parseMultistatus(await res.text())) {
            if (!r.ok) continue;
            const vcard = decode(plainTag(r.props, "address-data") ?? "");
            if (!/BEGIN:VCARD/i.test(vcard)) continue;
            const etag = plainTag(r.props, "getetag")?.trim();
            out.push({ href: abs(r.href, url), ...(etag ? { etag: decode(etag) } : {}), vcard });
          }
        }
        return out;
      },
      async put(href, vcard, etag) {
        const res = await request("PUT", href, { body: vcard, type: "text/vcard; charset=utf-8", headers: etag ? { "If-Match": etag } : {} });
        return res.headers.get("etag") ?? undefined;
      },
      async create(uid, vcard) {
        const href = abs(`${encodeURIComponent(uid)}.vcf`, url.endsWith("/") ? url : url + "/");
        const res = await request("PUT", href, { body: vcard, type: "text/vcard; charset=utf-8", headers: { "If-None-Match": "*" } });
        const etag = res.headers.get("etag") ?? undefined;
        // Manche Server legen die Karte unter anderem Namen ab und sagen es im Location-Kopf.
        const loc = res.headers.get("location");
        return { href: loc ? abs(loc, href) : href, ...(etag ? { etag } : {}) };
      },
      async delete(href, etag) {
        await request("DELETE", href, etag ? { headers: { "If-Match": etag } } : {});
      },
    };
  }
}
