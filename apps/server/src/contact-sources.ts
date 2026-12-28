// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { createHash, randomBytes } from "node:crypto";
import { derivedID } from "@based/core";
import { CardDavClient, type ContactBook } from "@based/brain/crm";
import { CalDavError, type CalDavFetch } from "@based/brain/calendar";
import { GoogleContactsBook } from "./google-contacts.js";
import { MicrosoftContactsBook } from "./microsoft-contacts.js";
import { MailVault } from "./mail/store.js";

const dav = { icloud: "https://contacts.icloud.com/", infomaniak: "https://sync.infomaniak.com/", fastmail: "https://carddav.fastmail.com/dav/" };
/** Anbieter mit Benutzer und Passwort; `carddav` ist jeder andere Server (Nextcloud, mailbox.org …) mit eigener Adresse. */
export type DavProvider = keyof typeof dav | "carddav";
export const isDavProvider = (p: string | undefined): p is DavProvider => p === "carddav" || (p !== undefined && Object.hasOwn(dav, p));
type Provider = DavProvider | "google" | "microsoft";
const names = { google: "Google Contacts", icloud: "iCloud Contacts", infomaniak: "Infomaniak Contacts", fastmail: "Fastmail Contacts", microsoft: "Outlook Contacts" };
const scope = "https://www.googleapis.com/auth/contacts";

export interface StoredContactSource {
  provider: Provider;
  user: string;
  sealed: string;
  /** Nur `carddav`: die Adresse, unter der der Server sein Adressbuch anbietet. */
  server?: string;
}
interface Enrollment {
  id: string;
  source: StoredContactSource;
  book: string;
  bookName: string;
}

interface GoogleClient { client_id: string; client_secret: string }
interface Pending { client: GoogleClient; redirect_uri: string; code_verifier: string; expiry: number }
interface DeviceSignIn { client: string; device: string; expiry: number; every: number; next: number }
interface MicrosoftGrant { client_id: string; refresh_token: string }
const microsoft = "https://login.microsoftonline.com/common/oauth2/v2.0/";
const microsoftScope = "openid email profile offline_access https://graph.microsoft.com/Contacts.ReadWrite";
/**
 * Öffentlicher Client für die Anmeldung mit Code (kein Secret, keine Rückkehr-Adresse): einmal bei Microsoft Entra
 * registriert, gilt er für jeden Based-Server. Ohne ihn fragt das Formular nach einer eigenen Client-ID.
 */
export const microsoftClient = (): string | undefined => {
  const id = process.env.BASED_MICROSOFT_CLIENT_ID?.trim();
  return id && guid.test(id) ? id : undefined;
};
const guid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
interface Refresh extends GoogleClient { refresh_token: string }
const random = () => randomBytes(32).toString("base64url");
const invalid = (message: string) => new CalDavError(message, 400);

/**
 * Wo ein CardDAV-Server antworten kann: die Adresse, wie sie eingetragen ist, sonst der übliche Weg (RFC 6764) und der
 * von Nextcloud. So genügt „cloud.example.com“.
 */
export function davStarts(address: string): string[] {
  const text = address.trim();
  const full = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : "https://" + text;
  const url = text && URL.canParse(full) ? new URL(full) : undefined;
  if (!url || url.protocol !== "https:" || url.username || url.password) throw invalid("Enter the server address, starting with https://.");
  url.search = url.hash = "";
  if (url.pathname !== "/") return [url.href];
  return ["/.well-known/carddav", "/remote.php/dav/", "/"].map((path) => url.origin + path);
}

/** Adresse aus dem id_token. Es kommt direkt von Microsofts Token-Adresse über TLS, deshalb genügt das Lesen. */
function accountOf(token: unknown): string | undefined {
  try {
    const claims = JSON.parse(Buffer.from(String(token).split(".")[1]!, "base64url").toString("utf8")) as Record<string, unknown>;
    return [claims.email, claims.preferred_username].find((x): x is string => typeof x === "string" && x.includes("@"));
  } catch { return undefined; }
}

/** Separate credentials for contact-only connections. No mail, calendar or workspace access tokens. */
export class ContactSources {
  private readonly pending = new Map<string, Pending>();
  private readonly devices = new Map<string, DeviceSignIn>();
  private vault: MailVault | undefined;
  constructor(private readonly davFetch: CalDavFetch, private readonly keyFile?: string,
    private readonly request: typeof fetch = fetch, private readonly now = Date.now) {}

  private storage() { return this.vault ??= new MailVault(this.keyFile); }

  private enroll(provider: Provider, user: string, secret: string, book: string, bookName: string, server?: string): Enrollment {
    const id = derivedID("contact-source", provider, ...(server ? [new URL(server).origin] : []), user.toLowerCase());
    return { id, source: { provider, user, ...(server ? { server } : {}), sealed: Buffer.from(this.storage().seal(id, secret)).toString("base64") }, book, bookName };
  }

  label(source: StoredContactSource) {
    return source.provider === "carddav" ? `Contacts (${new URL(source.server!).hostname})` : names[source.provider];
  }

  private carddav(provider: DavProvider, user: string, password: string, address?: string) {
    const server = provider === "carddav" ? address! : dav[provider];
    const own = new URL(server);
    return new CardDavClient({ server, user, password }, (url, init) => {
      const target = new URL(url);
      // Das Passwort geht nur an den Anbieter bzw. an genau den eingetragenen Server.
      const allowed = provider === "icloud" ? /^(?:p\d+-)?contacts\.icloud\.com$/.test(target.hostname) && !target.port : target.host === own.host;
      if (!allowed || target.protocol !== "https:" || target.username || target.password) {
        throw invalid("Unexpected contact server address.");
      }
      return this.davFetch(url, init);
    });
  }

  /** Die Adressbücher eines Kontos und die Adresse, die geantwortet hat. */
  private async discover(provider: DavProvider, user: string, password: string, address?: string) {
    const starts = provider === "carddav" ? davStarts(address ?? "") : [undefined];
    let failure: unknown;
    for (const start of starts) {
      try {
        const books = await this.carddav(provider, user, password, start).addressBooks();
        if (books.length) return { books, start };
      } catch (e) {
        // Falsches Passwort: nicht noch an den anderen Adressen probieren, manche Server sperren nach wenigen Versuchen.
        if (e instanceof CalDavError && (e.status === 401 || e.status === 403)) throw e;
        failure ??= e;
      }
    }
    if (provider === "carddav" && failure) {
      throw failure instanceof CalDavError && failure.status === 0 ? failure
        : invalid("No address book found at this address. Copy the CardDAV address from your provider’s settings.");
    }
    if (failure) throw failure;
    throw invalid("No address book found for this account.");
  }

  async addDav(provider: DavProvider, user: string, password: string, selected?: string, address?: string) {
    if (provider === "carddav" ? !user || !password : !user.includes("@") || !password) {
      throw invalid(provider === "carddav" ? "Enter your user name and password." : "Enter your email address and app password.");
    }
    const { books, start } = await this.discover(provider, user, password, address);
    const choices = books.map(({ url, name }) => ({ id: derivedID(url), name }));
    const index = selected ? choices.findIndex((b) => b.id === selected) : books.length === 1 ? 0 : -1;
    const book = books[index];
    if (!book) return { choices };
    return this.enroll(provider, user, password, book.url, book.name, start);
  }

  // MARK: Outlook – Anmeldung mit Code (RFC 8628): kein Secret, keine Rückkehr-Adresse, also überall gleich einfach.

  private async microsoftToken(path: "devicecode" | "token", params: Record<string, string>) {
    const res = await this.request(microsoft + path, { method: "POST", redirect: "error",
      headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(params),
      signal: AbortSignal.timeout(30_000) });
    const data = await res.json().catch(() => ({})) as Record<string, unknown>;
    return { ok: res.ok, data, error: typeof data.error === "string" ? data.error : undefined };
  }

  async beginMicrosoft(clientID: string | undefined) {
    const client = clientID?.trim() || microsoftClient() || "";
    if (!guid.test(client)) throw invalid("Enter the application (client) ID of your Microsoft app.");
    for (const [key, p] of this.devices) if (p.expiry <= this.now()) this.devices.delete(key);
    if (this.devices.size >= 12) throw invalid("Too many sign-ins in progress. Try again in ten minutes.");
    const { ok, data } = await this.microsoftToken("devicecode", { client_id: client, scope: microsoftScope });
    const code = data.user_code, device = data.device_code, url = data.verification_uri;
    if (!ok || typeof code !== "string" || typeof device !== "string" || typeof url !== "string") {
      throw invalid("Microsoft did not accept this app. Check the client ID and turn on “Allow public client flows”.");
    }
    const every = Math.max(1, Number(data.interval) || 5) * 1000;
    const expiry = this.now() + Math.min(Number(data.expires_in) || 900, 1800) * 1000;
    const state = random();
    this.devices.set(state, { client, device, expiry, every, next: 0 });
    return { state, code, url, intervalMs: every, expiresMs: expiry - this.now() };
  }

  /** Einmal nachfragen; `pending`, solange der Mensch den Code noch nicht eingegeben hat. */
  async finishMicrosoft(state: string): Promise<Enrollment | { pending: true }> {
    const p = this.devices.get(state);
    if (!p || p.expiry <= this.now()) { this.devices.delete(state); throw invalid("Sign-in expired. Start again."); }
    if (this.now() < p.next) return { pending: true };
    p.next = this.now() + p.every;
    const { ok, data, error } = await this.microsoftToken("token", { grant_type: "urn:ietf:params:oauth:grant-type:device_code", client_id: p.client, device_code: p.device });
    if (error === "authorization_pending") return { pending: true };
    if (error === "slow_down") { p.every += 5000; p.next = this.now() + p.every; return { pending: true }; }
    this.devices.delete(state);
    if (error === "authorization_declined" || error === "access_denied") throw invalid("Sign-in cancelled at Microsoft.");
    if (error === "invalid_client" || error === "unauthorized_client") throw invalid("Microsoft did not accept this app. Turn on “Allow public client flows” in its settings.");
    if (!ok || typeof data.refresh_token !== "string") throw invalid("Microsoft did not finish the sign-in. Start again.");
    if (typeof data.scope === "string" && !/(?:^|[\s/])Contacts\.ReadWrite(?:\s|$)/i.test(data.scope)) throw invalid("Outlook Contacts access was not granted.");
    const user = accountOf(data.id_token);
    if (!user) throw invalid("Microsoft did not name the signed-in account.");
    return this.enroll("microsoft", user, JSON.stringify({ client_id: p.client, refresh_token: data.refresh_token } satisfies MicrosoftGrant), "microsoft:me/contacts", "Outlook Contacts");
  }

  private async microsoftBook(id: string, source: StoredContactSource, secret: string) {
    const grant = JSON.parse(secret) as MicrosoftGrant;
    const { ok, data, error } = await this.microsoftToken("token", { grant_type: "refresh_token", client_id: grant.client_id, refresh_token: grant.refresh_token, scope: microsoftScope });
    if (!ok || typeof data.access_token !== "string") {
      throw error === "invalid_grant" || error === "interaction_required" ? invalid("Reconnect Outlook Contacts.") : new CalDavError("Outlook Contacts could not be reached. Try again.", 502);
    }
    // Microsoft gibt bei jeder Erneuerung ein neues Token mit neuer Frist aus; der Aufrufer speichert die Quelle nach dem Lauf.
    if (typeof data.refresh_token === "string") {
      source.sealed = Buffer.from(this.storage().seal(id, JSON.stringify({ ...grant, refresh_token: data.refresh_token }))).toString("base64");
    }
    return new MicrosoftContactsBook(data.access_token, this.request);
  }

  begin(clientID: string, clientSecret: string, redirect: string) {
    if (!/^[a-z0-9_-]+\.apps\.googleusercontent\.com$/i.test(clientID) || !clientSecret) throw invalid("Enter a Google web client ID and secret.");
    const uri = URL.canParse(redirect) && new URL(redirect);
    if (!uri || uri.pathname !== "/oauth/callback" || uri.username || uri.password || uri.search || uri.hash
      || (uri.protocol !== "https:" && !(uri.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(uri.hostname)))) {
      throw invalid("Use a server with HTTPS or a local loopback address for Google sign-in.");
    }
    const state = random(), code_verifier = random();
    for (const [key, p] of this.pending) if (p.expiry <= this.now()) this.pending.delete(key);
    if (this.pending.size >= 12) throw invalid("Too many sign-ins in progress. Try again in ten minutes.");
    this.pending.set(state, { client: { client_id: clientID, client_secret: clientSecret },
      redirect_uri: redirect, code_verifier, expiry: this.now() + 600_000 });
    const params = new URLSearchParams({ client_id: clientID, redirect_uri: redirect, state, response_type: "code",
      scope: "openid email " + scope, access_type: "offline", prompt: "consent select_account",
      code_challenge_method: "S256", code_challenge: createHash("sha256").update(code_verifier).digest("base64url") });
    return { state, url: "https://accounts.google.com/o/oauth2/v2/auth?" + params.toString() };
  }

  private async token(params: Record<string, string>) {
    const res = await this.request("https://oauth2.googleapis.com/token", { method: "POST", redirect: "error",
      headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(params),
      signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw invalid("Reconnect Google Contacts. Check your web client and callback address.");
    const data = await res.json() as { access_token?: string; refresh_token?: string; scope?: string };
    if (!data.access_token || (data.scope && !data.scope.split(" ").includes(scope))) throw invalid("Google Contacts access was not granted.");
    return { access: data.access_token, refresh: data.refresh_token };
  }

  async finish(state: string, code: string) {
    const p = this.pending.get(state);
    this.pending.delete(state);
    if (!p || !code || p.expiry <= this.now()) throw invalid("Sign-in expired. Start again.");
    const grant = await this.token({ ...p.client, code, redirect_uri: p.redirect_uri, code_verifier: p.code_verifier,
      grant_type: "authorization_code" });
    if (!grant.refresh) throw invalid("Google did not grant offline access. Reconnect this account.");
    const info = await this.request("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: "Bearer " + grant.access }, redirect: "error", signal: AbortSignal.timeout(30_000),
    });
    if (!info.ok) throw invalid("Google could not verify the signed-in account.");
    const identity = await info.json() as { email?: string; email_verified?: boolean };
    if (identity.email_verified !== true || !identity.email) throw invalid("Google could not verify the account email.");
    return this.enroll("google", identity.email, JSON.stringify({ ...p.client, refresh_token: grant.refresh }),
      "google:people/me", "Google Contacts");
  }

  async book(id: string, source: StoredContactSource, url: string): Promise<ContactBook> {
    const secret = this.storage().open(id, Buffer.from(source.sealed, "base64"));
    if (!secret) throw invalid("Reconnect this contact account.");
    if (source.provider === "microsoft") return this.microsoftBook(id, source, secret);
    if (source.provider !== "google") return this.carddav(source.provider, source.user, secret, source.server).book(url);
    const refresh = JSON.parse(secret) as Refresh;
    const grant = await this.token({ ...refresh, grant_type: "refresh_token" });
    return new GoogleContactsBook(grant.access, this.request);
  }
}
