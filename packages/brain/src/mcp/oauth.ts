// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Anmeldung per Browser für MCP-Server (MCP-Autorisierung: OAuth 2.1 mit PKCE, Metadaten-Suche und Dynamic Client
// Registration). Die Abläufe selbst macht das offizielle SDK (`auth` aus @modelcontextprotocol/sdk, MIT); hier liegt
// nur, wo Based Tokens, registrierten Client und PKCE-Prüfwert ablegt: als ein JSON unter `oauthRefFor(id)` im
// verschlüsselten Gerätespeicher, nie im Record und nie in Meldungen.
//
// Zwei Arten: mit Registrierung zur Laufzeit (Notion, Linear …: kein eigener Client nötig) und mit festem Client des
// Nutzers (Google bietet keine Registrierung an; Kennung und Geheimnis gibt der Nutzer einmal ein).
import { auth, type OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";

export interface OAuthVault {
  getSecret(key: string): Promise<string | undefined>;
  setSecret(key: string, value: string | undefined): Promise<void>;
}

/** Was je Connection gespeichert wird. */
export interface OAuthRecord {
  tokens?: OAuthTokens;
  client?: OAuthClientInformationMixed;
  /** Für diese Rückkehr-Adresse ist `client` registriert (ändert sie sich, wird neu registriert). */
  redirect?: string;
  /** `client` ist die eigene App des Nutzers beim Anbieter: gilt für jede Rückkehr-Adresse und wird nie neu registriert. */
  own?: true;
  verifier?: string;
  state?: string;
}

/** Fester Client des Nutzers (Google). */
export interface StaticClient {
  client_id: string;
  client_secret?: string;
}

export class SignInRequired extends Error {
  constructor(name: string) {
    super(`${name}: sign in again to use this connection.`);
    this.name = "SignInRequired";
  }
}

export interface OAuthProviderOptions {
  /** Schlüssel im Gerätespeicher (oauthRefFor(id)). */
  key: string;
  /** Für Meldungen. */
  name: string;
  vault: OAuthVault;
  /** Wohin der Anbieter nach der Anmeldung zurückschickt; leer = nur im Hintergrund erneuern, nie neu anmelden. */
  redirectUrl: string;
  scopes?: string[] | undefined;
  client?: StaticClient | undefined;
  /** Interaktiv: bekommt die Anmelde-Adresse. Ohne: eine nötige Anmeldung wirft SignInRequired. */
  onRedirect?: ((url: URL) => void) | undefined;
  /** Zusätzliche Parameter der Anmelde-Adresse (Google: offline, damit es ein Refresh-Token gibt). */
  authParams?: Record<string, string> | undefined;
}

export class BasedOAuthProvider implements OAuthClientProvider {
  private cache: OAuthRecord | undefined;
  constructor(private readonly o: OAuthProviderOptions) {}

  private async load(): Promise<OAuthRecord> {
    if (this.cache) return this.cache;
    const raw = await this.o.vault.getSecret(this.o.key).catch(() => undefined);
    try { this.cache = raw ? (JSON.parse(raw) as OAuthRecord) : {}; } catch { this.cache = {}; }
    return this.cache;
  }
  private async save(patch: { [K in keyof OAuthRecord]?: OAuthRecord[K] | undefined }) {
    const next: OAuthRecord = { ...(await this.load()) };
    for (const [k, v] of Object.entries(patch) as [keyof OAuthRecord, unknown][]) {
      if (v === undefined) delete next[k];
      else (next as Record<string, unknown>)[k] = v;
    }
    this.cache = next;
    await this.o.vault.setSecret(this.o.key, JSON.stringify(next));
  }

  // Leer heißt „nur erneuern“: das SDK braucht trotzdem eine Adresse, sonst hält es den Ablauf für einen ohne Nutzer
  // (client_credentials). Eine nötige Anmeldung endet dann in redirectToAuthorization mit SignInRequired.
  get redirectUrl() { return this.o.redirectUrl || "http://127.0.0.1/oauth/callback"; }
  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: "Based",
      client_uri: "https://basednotes.app",
      redirect_uris: [this.redirectUrl],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      ...(this.o.scopes?.length ? { scope: this.o.scopes.join(" ") } : {}),
    };
  }
  async state() {
    const s = globalThis.crypto.randomUUID();
    await this.save({ state: s });
    return s;
  }
  async clientInformation() {
    if (this.o.client) return { ...this.o.client };
    const r = await this.load();
    // Ohne Rückkehr-Adresse (Erneuern im Hintergrund) gilt der gespeicherte Client; sonst nur, wenn er für genau
    // diese Adresse registriert ist (der Port des lokalen Servers kann sich ändern).
    return r.client && (r.own || !this.o.redirectUrl || r.redirect === this.o.redirectUrl) ? r.client : undefined;
  }
  async saveClientInformation(client: OAuthClientInformationMixed) {
    if (this.o.client || !this.o.redirectUrl || (await this.load()).own) return;
    await this.save({ client, redirect: this.o.redirectUrl });
  }
  async tokens() { return (await this.load()).tokens; }
  async saveTokens(tokens: OAuthTokens) {
    // Ein Refresh liefert oft kein neues Refresh-Token: das alte bleibt dann gültig.
    const old = (await this.load()).tokens;
    await this.save({ tokens: { ...tokens, ...(tokens.refresh_token || !old?.refresh_token ? {} : { refresh_token: old.refresh_token }) } });
  }
  async redirectToAuthorization(url: URL) {
    if (!this.o.onRedirect) throw new SignInRequired(this.o.name);
    for (const [k, v] of Object.entries(this.o.authParams ?? {})) url.searchParams.set(k, v);
    this.o.onRedirect(url);
  }
  async saveCodeVerifier(verifier: string) { await this.save({ verifier }); }
  async codeVerifier() {
    const v = (await this.load()).verifier;
    if (!v) throw new Error(`${this.o.name}: the sign-in expired. Try again.`);
    return v;
  }
  /** Der beim Start gemerkte state (zum Abgleich mit der Rückkehr). */
  async expectedState() { return (await this.load()).state; }
  async invalidateCredentials(scope: "all" | "client" | "tokens" | "verifier" | "discovery") {
    // Der Anbieter lehnt die eigene App ab. Sie bleibt gespeichert, bis der Nutzer sie ersetzt; ohne den Abbruch
    // versuchte das SDK es gleich noch einmal und meldete „abgelaufen“ statt der Ursache.
    if ((scope === "all" || scope === "client") && (await this.load()).own) {
      throw new Error(`${this.o.name} does not accept this client ID and secret. Check both and try again.`);
    }
    if (scope === "all") await this.save({ tokens: undefined, client: undefined, verifier: undefined, state: undefined });
    else if (scope === "client") await this.save({ client: undefined });
    else if (scope === "tokens") await this.save({ tokens: undefined });
    else if (scope === "verifier") await this.save({ verifier: undefined });
  }
}

/** Gibt es für die Connection schon eine Anmeldung? */
export async function hasSignIn(vault: OAuthVault, key: string): Promise<boolean> {
  const raw = await vault.getSecret(key).catch(() => undefined);
  if (!raw) return false;
  try { return Boolean((JSON.parse(raw) as OAuthRecord).tokens?.access_token); } catch { return false; }
}

/** Eigene App des Nutzers beim Anbieter hinterlegen (vor `beginSignIn`), für Anbieter ohne Registrierung zur Laufzeit. */
export async function storeOwnApp(vault: OAuthVault, key: string, client: StaticClient): Promise<void> {
  const secret = client.client_secret?.trim();
  await vault.setSecret(key, JSON.stringify({ own: true, client: { client_id: client.client_id.trim(), ...(secret ? { client_secret: secret } : {}) } } satisfies OAuthRecord));
}

/** Liegt für die Connection hier eine eigene App des Nutzers? */
export async function hasOwnApp(vault: OAuthVault, key: string): Promise<boolean> {
  const raw = await vault.getSecret(key).catch(() => undefined);
  try { return raw ? (JSON.parse(raw) as OAuthRecord).own === true : false; } catch { return false; }
}

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

/**
 * Anmeldung von vorn: sucht die Metadaten, registriert Based (wo nötig) und liefert die Adresse, die der Nutzer im
 * Browser öffnet. Danach `finishSignIn` mit dem Code aus der Rückkehr.
 */
export async function beginSignIn(serverUrl: string, o: Omit<OAuthProviderOptions, "onRedirect">, fetchFn?: FetchLike): Promise<{ url: URL; state: string; provider: BasedOAuthProvider } | { done: true }> {
  let target: URL | undefined;
  const provider = new BasedOAuthProvider({ ...o, onRedirect: (u) => { target = u; } });
  await provider.invalidateCredentials("tokens");
  const r = await auth(provider, { serverUrl, ...(o.scopes?.length ? { scope: o.scopes.join(" ") } : {}), ...(fetchFn ? { fetchFn } : {}) });
  if (r === "AUTHORIZED") return { done: true };
  if (!target) throw new Error(`${o.name}: the server did not offer a sign-in.`);
  return { url: target, state: target.searchParams.get("state") ?? "", provider };
}

export async function finishSignIn(serverUrl: string, provider: BasedOAuthProvider, code: string, scopes?: string[], fetchFn?: FetchLike): Promise<void> {
  const r = await auth(provider, { serverUrl, authorizationCode: code, ...(scopes?.length ? { scope: scopes.join(" ") } : {}), ...(fetchFn ? { fetchFn } : {}) });
  if (r !== "AUTHORIZED") throw new Error("The sign-in did not finish. Try again.");
}

/** Google: Refresh-Token anfordern und die Einwilligung zeigen, damit es auch kommt. */
export const GOOGLE_AUTH_PARAMS = { access_type: "offline", prompt: "consent" } as const;

/** Token mit dem Refresh-Token erneuern (ohne Browser); ohne gültige Anmeldung wirft das SignInRequired. */
export async function renewSignIn(serverUrl: string, provider: BasedOAuthProvider, scopes?: string[], fetchFn?: FetchLike): Promise<void> {
  const r = await auth(provider, { serverUrl, ...(scopes?.length ? { scope: scopes.join(" ") } : {}), ...(fetchFn ? { fetchFn } : {}) });
  if (r !== "AUTHORIZED") throw new SignInRequired("This connection");
}
