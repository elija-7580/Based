// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { createHash, randomBytes } from "node:crypto";
import { derivedID } from "@based/core";
import { CardDavClient, type ContactBook } from "@based/brain/crm";
import { CalDavError, type CalDavFetch } from "@based/brain/calendar";
import { GoogleContactsBook } from "./google-contacts.js";
import { MailVault } from "./mail/store.js";

const dav = { icloud: "https://contacts.icloud.com/", infomaniak: "https://sync.infomaniak.com/" };
type Provider = keyof typeof dav | "google";
const names = { google: "Google Contacts", icloud: "iCloud Contacts", infomaniak: "Infomaniak Contacts" };
const scope = "https://www.googleapis.com/auth/contacts";

export interface StoredContactSource {
  provider: Provider;
  user: string;
  sealed: string;
}
interface Enrollment {
  id: string;
  source: StoredContactSource;
  book: string;
  bookName: string;
}

interface GoogleClient { client_id: string; client_secret: string }
interface Pending { client: GoogleClient; redirect_uri: string; code_verifier: string; expiry: number }
interface Refresh extends GoogleClient { refresh_token: string }
const random = () => randomBytes(32).toString("base64url");
const invalid = (message: string) => new CalDavError(message, 400);

/** Separate credentials for contact-only connections. No mail, calendar or workspace access tokens. */
export class ContactSources {
  private readonly pending = new Map<string, Pending>();
  private vault: MailVault | undefined;
  constructor(private readonly davFetch: CalDavFetch, private readonly keyFile?: string,
    private readonly request: typeof fetch = fetch, private readonly now = Date.now) {}

  private storage() { return this.vault ??= new MailVault(this.keyFile); }

  private enroll(provider: Provider, user: string, secret: string, book: string, bookName: string): Enrollment {
    const id = derivedID("contact-source", provider, user.toLowerCase());
    return { id, source: { provider, user, sealed: Buffer.from(this.storage().seal(id, secret)).toString("base64") }, book, bookName };
  }

  label(source: StoredContactSource) { return names[source.provider]; }

  private carddav(provider: keyof typeof dav, user: string, password: string) {
    return new CardDavClient({ server: dav[provider], user, password }, (url, init) => {
      const target = new URL(url);
      const allowed = provider === "icloud" ? /^(?:p\d+-)?contacts\.icloud\.com$/.test(target.hostname)
        : target.hostname === "sync.infomaniak.com";
      if (!allowed || target.protocol !== "https:" || target.port || target.username || target.password) {
        throw invalid("Unexpected contact server address.");
      }
      return this.davFetch(url, init);
    });
  }

  async addDav(provider: keyof typeof dav, user: string, password: string, selected?: string) {
    if (!user.includes("@") || !password) throw invalid("Enter your email address and app password.");
    const books = await this.carddav(provider, user, password).addressBooks();
    if (!books.length) throw invalid("No address book found for this account.");
    const choices = books.map(({ url, name }) => ({ id: derivedID(url), name }));
    const index = selected ? choices.findIndex((b) => b.id === selected) : books.length === 1 ? 0 : -1;
    const book = books[index];
    if (!book) return { choices };
    return this.enroll(provider, user, password, book.url, book.name);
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
    if (source.provider !== "google") return this.carddav(source.provider, source.user, secret).book(url);
    const refresh = JSON.parse(secret) as Refresh;
    const grant = await this.token({ ...refresh, grant_type: "refresh_token" });
    return new GoogleContactsBook(grant.access, this.request);
  }
}
