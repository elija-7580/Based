// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Telefonregister fürs iPhone (Elijá, 13.12.2026: „Telefonnummern, die direkt aufs iPhone synchronisiert werden …
// One-Time-Setup und dann läuft alles im Hintergrund“). Der Server bietet die Personen aus Customers – die CRM-Liste
// und deine eigene Personen-Datenbank (Etappe 4b) – als CardDAV-Adressbuch an (RFC 6352, nur Lesen). Am iPhone
// einmal das Profil öffnen (oder Einstellungen → Kontakte → Accounts → CardDAV), danach holt iOS Änderungen selbst.
//
// Nur im Tailnet: die Pfade gehören nicht zum öffentlichen Tor (router.ts, PUBLIC_GATE_PREFIXES). Anmeldung mit HTTP
// Basic; das Passwort ist aus dem Owner-Token abgeleitet (HMAC) und öffnet nur dieses Adressbuch, nicht den Server.
//
//   /.well-known/carddav          → 301 /carddav/
//   /carddav/                     PROPFIND: current-user-principal
//   /carddav/principal/           PROPFIND: addressbook-home-set
//   /carddav/books/               PROPFIND: das eine Adressbuch
//   /carddav/books/people/        PROPFIND (Depth 1: Karten mit ETag), REPORT addressbook-multiget / addressbook-query
//   /carddav/books/people/<id>.vcf  GET
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { WorkspaceStore } from "@based/core";
import { clientAddress, type AuthGuard, type AuthResult } from "./auth-guard.js";
import { requestURL } from "./router.js";
import { allPeople, type PersonItem } from "@based/brain/crm";

export const CARDDAV_USER = "based";
const ROOT = "/carddav/";
const PRINCIPAL = "/carddav/principal/";
const HOME = "/carddav/books/";
const BOOK = "/carddav/books/people/";

/** Passwort fürs Adressbuch: aus dem Owner-Token abgeleitet, öffnet nichts anderes. */
export const carddavPassword = (ownerToken: string) => createHmac("sha256", ownerToken).update("based-carddav-v1").digest("base64url").slice(0, 32);

const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/([,;])/g, "\\$1");
const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** vCard 3.0 einer Person (iOS liest 3.0 am verlässlichsten). */
export function vcardOf(p: PersonItem): string {
  const name = p.name.trim() || p.email || p.phone || "Unnamed";
  const parts = name.split(/\s+/);
  const last = parts.length > 1 ? parts[parts.length - 1]! : "";
  const first = parts.length > 1 ? parts.slice(0, -1).join(" ") : name;
  const lines = ["BEGIN:VCARD", "VERSION:3.0", `UID:${p.id}`, `FN:${esc(name)}`, `N:${esc(last)};${esc(first)};;;`];
  if (p.phone) lines.push(`TEL;TYPE=CELL:${esc(p.phone)}`);
  if (p.email) lines.push(`EMAIL;TYPE=INTERNET:${esc(p.email)}`);
  if (p.companyName) lines.push(`ORG:${esc(p.companyName)}`);
  if (p.title) lines.push(`TITLE:${esc(p.title)}`);
  if (p.linkedin) lines.push(`URL:${esc(p.linkedin)}`);
  lines.push("END:VCARD");
  return lines.join("\r\n") + "\r\n";
}

const etag = (s: string) => `"${createHash("sha1").update(s).digest("hex").slice(0, 20)}"`;
const fileOf = (id: string) => `${encodeURIComponent(id)}.vcf`;

interface Card { id: string; href: string; vcard: string; etag: string }

export interface CardDavOptions {
  store: () => WorkspaceStore;
  ownerToken: string;
  /** Sperre nach falschen Passwörtern (auth-guard.ts). */
  guard: AuthGuard;
}

export class CardDav {
  readonly password: string;
  constructor(private readonly o: CardDavOptions) {
    this.password = carddavPassword(o.ownerToken);
  }

  static handles(path: string): boolean {
    return path === "/.well-known/carddav" || path === "/carddav" || path.startsWith(ROOT);
  }

  /** Zuletzt gebaute Karten; gelten, solange sich im Arbeitsbereich nichts geändert hat. */
  private built: { store: WorkspaceStore; revision: number; cards: Card[] } | undefined;

  /**
   * Alle Karten: Personen mit Telefon oder E-Mail (ohne Archivierte). Das iPhone holt sie in Paketen (2.000 Kontakte:
   * rund 40 Anfragen); ohne das Gemerkte baut jede davon alle Karten neu.
   */
  cards(): readonly Card[] {
    const store = this.o.store();
    if (this.built?.store !== store || this.built.revision !== store.revision) this.built = { store, revision: store.revision, cards: this.build(store) };
    return this.built.cards;
  }

  private build(store: WorkspaceStore): Card[] {
    return allPeople(store).filter((p) => !p.archived && (p.phone || p.email)).map((p) => {
      const vcard = vcardOf(p);
      return { id: p.id, href: BOOK + fileOf(p.id), vcard, etag: etag(vcard) };
    });
  }

  private authorized(req: IncomingMessage): AuthResult<true> {
    const h = String(req.headers.authorization ?? "");
    if (!h.toLowerCase().startsWith("basic ")) return { ok: false };
    return this.o.guard.check(clientAddress(req), h, "/carddav", () => this.matches(h) || undefined, () => ({ kind: "contacts" }));
  }

  private matches(h: string): boolean {
    const [user, ...rest] = Buffer.from(h.slice(6).trim(), "base64").toString("utf8").split(":");
    const pass = Buffer.from(rest.join(":"));
    const want = Buffer.from(this.password);
    return user === CARDDAV_USER && pass.length === want.length && timingSafeEqual(pass, want);
  }

  async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = requestURL(req)!;
    const path = url.pathname;
    const method = req.method ?? "GET";
    const send = (status: number, body = "", headers: Record<string, string> = {}) => {
      res.writeHead(status, { DAV: "1, 3, addressbook", ...headers, ...(body ? { "Content-Length": String(Buffer.byteLength(body)) } : { "Content-Length": "0" }) });
      res.end(method === "HEAD" ? undefined : body);
    };
    if (method === "OPTIONS") return send(200, "", { Allow: "OPTIONS, GET, HEAD, PROPFIND, REPORT" });
    if (path === "/.well-known/carddav") return send(301, "", { Location: ROOT });
    const auth = this.authorized(req);
    if (!auth.ok && auth.retryAfter !== undefined) return send(429, "", { "Retry-After": String(auth.retryAfter) });
    if (!auth.ok) return send(401, "", { "WWW-Authenticate": 'Basic realm="Based contacts", charset="UTF-8"' });
    const body = method === "PROPFIND" || method === "REPORT" ? await readText(req) : "";
    // CardDAV braucht weder eine DTD noch Entity-Deklarationen.
    if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(body)) return send(400);
    const depth = String(req.headers.depth ?? "0");
    const dir = path.endsWith("/") ? path : path + "/";

    if (method === "GET" || method === "HEAD") {
      const card = path.startsWith(BOOK) ? this.cards().find((c) => c.href === path) : undefined;
      return card ? send(200, card.vcard, { "Content-Type": "text/vcard; charset=utf-8", ETag: card.etag }) : send(404);
    }
    if (method === "PROPFIND") {
      if (dir === ROOT || dir === "/carddav/") return send(207, multistatus([principalLink(ROOT)]), XML);
      if (dir === PRINCIPAL) return send(207, multistatus([principal()]), XML);
      if (dir === HOME) return send(207, multistatus([collection(HOME, false), ...(depth !== "0" ? [this.book()] : [])]), XML);
      if (dir === BOOK) return send(207, multistatus([this.book(), ...(depth !== "0" ? this.cards().map((c) => cardProps(c, false)) : [])]), XML);
      const card = this.cards().find((c) => c.href === path);
      return card ? send(207, multistatus([cardProps(card, false)]), XML) : send(404);
    }
    if (method === "REPORT" && dir === BOOK) {
      const cards = this.cards();
      if (/addressbook-multiget/.test(body)) {
        const hrefs = [...body.matchAll(/<(?:[\w-]+:)?href>([^<]+)<\/(?:[\w-]+:)?href>/g)].map((m) => decodeURIComponent(m[1]!.trim()));
        const want = new Set(hrefs.map((h) => new URL(h, "http://localhost").pathname).map((p) => decodeURIComponent(p)));
        return send(207, multistatus(cards.filter((c) => want.has(decodeURIComponent(c.href))).map((c) => cardProps(c, true))), XML);
      }
      if (/addressbook-query/.test(body)) return send(207, multistatus(cards.map((c) => cardProps(c, true))), XML);
      return send(403, `<?xml version="1.0" encoding="utf-8"?><d:error xmlns:d="DAV:"><d:supported-report/></d:error>`, XML);
    }
    if (method === "PUT" || method === "DELETE" || method === "MKCOL" || method === "PROPPATCH" || method === "MOVE" || method === "COPY") return send(403);
    return send(405, "", { Allow: "OPTIONS, GET, HEAD, PROPFIND, REPORT" });
  }

  /** Die Sammlung mit CTag: ändert sich, sobald sich eine Karte ändert (iOS lädt dann neu). */
  private book(): string {
    const ctag = etag(this.cards().map((c) => c.etag).join(""));
    return collection(BOOK, true, ctag);
  }
}

const XML = { "Content-Type": "application/xml; charset=utf-8" };

function multistatus(responses: string[]): string {
  return `<?xml version="1.0" encoding="utf-8"?>\n<d:multistatus xmlns:d="DAV:" xmlns:card="urn:ietf:params:xml:ns:carddav" xmlns:cs="http://calendarserver.org/ns/">${responses.join("")}</d:multistatus>`;
}

const ok = (href: string, props: string) => `<d:response><d:href>${xml(href)}</d:href><d:propstat><d:prop>${props}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
const readOnly = "<d:current-user-privilege-set><d:privilege><d:read/></d:privilege></d:current-user-privilege-set>";

const principalLink = (href: string) => ok(href, `<d:resourcetype><d:collection/></d:resourcetype><d:current-user-principal><d:href>${PRINCIPAL}</d:href></d:current-user-principal>`);

const principal = () => ok(PRINCIPAL, `<d:resourcetype><d:principal/><d:collection/></d:resourcetype><d:displayname>Based</d:displayname><d:current-user-principal><d:href>${PRINCIPAL}</d:href></d:current-user-principal><card:addressbook-home-set><d:href>${HOME}</d:href></card:addressbook-home-set><d:principal-URL><d:href>${PRINCIPAL}</d:href></d:principal-URL>`);

function collection(href: string, book: boolean, ctag?: string): string {
  return ok(href, `<d:resourcetype><d:collection/>${book ? "<card:addressbook/>" : ""}</d:resourcetype><d:displayname>${book ? "Based" : "Address books"}</d:displayname>${ctag ? `<cs:getctag>${ctag}</cs:getctag><d:getetag>${ctag}</d:getetag>` : ""}${readOnly}<d:current-user-principal><d:href>${PRINCIPAL}</d:href></d:current-user-principal>${book ? `<d:supported-report-set><d:supported-report><d:report><card:addressbook-multiget/></d:report></d:supported-report><d:supported-report><d:report><card:addressbook-query/></d:report></d:supported-report></d:supported-report-set>` : ""}`);
}

const cardProps = (c: Card, data: boolean) => ok(c.href, `<d:resourcetype/><d:getetag>${c.etag}</d:getetag><d:getcontenttype>text/vcard; charset=utf-8</d:getcontenttype>${data ? `<card:address-data>${xml(c.vcard)}</card:address-data>` : ""}`);

function readText(req: IncomingMessage, limit = 256 * 1024): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => { size += c.length; if (size > limit) { reject(new Error("too large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/** Konfigurationsprofil fürs iPhone: ein Tipp legt das CardDAV-Konto an (Apple „com.apple.carddav.account“). */
export function mobileconfig(o: { host: string; port: number; ssl: boolean; password: string; id: string }): string {
  const uuid = (seed: string) => {
    const h = createHash("sha1").update(seed).digest("hex");
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`.toUpperCase();
  };
  const s = (v: string) => `<string>${xml(v)}</string>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>PayloadContent</key><array><dict>
<key>CardDAVAccountDescription</key>${s("Based")}
<key>CardDAVHostName</key>${s(o.host)}
<key>CardDAVPort</key><integer>${o.port}</integer>
<key>CardDAVPrincipalURL</key>${s(PRINCIPAL)}
<key>CardDAVUseSSL</key>${o.ssl ? "<true/>" : "<false/>"}
<key>CardDAVUsername</key>${s(CARDDAV_USER)}
<key>CardDAVPassword</key>${s(o.password)}
<key>PayloadDescription</key>${s("People from Based on your phone")}
<key>PayloadDisplayName</key>${s("Based contacts")}
<key>PayloadIdentifier</key>${s(`app.basednotes.carddav.${o.id}`)}
<key>PayloadType</key>${s("com.apple.carddav.account")}
<key>PayloadUUID</key>${s(uuid("account" + o.id + o.host))}
<key>PayloadVersion</key><integer>1</integer>
</dict></array>
<key>PayloadDisplayName</key>${s("Based contacts")}
<key>PayloadIdentifier</key>${s(`app.basednotes.contacts.${o.id}`)}
<key>PayloadRemovalDisallowed</key><false/>
<key>PayloadType</key>${s("Configuration")}
<key>PayloadUUID</key>${s(uuid("profile" + o.id + o.host))}
<key>PayloadVersion</key><integer>1</integer>
</dict></plist>
`;
}
