// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Firmen-Login (24.12.2026): Anmeldung über den Anbieter der Firma nach OpenID Connect (Microsoft Entra ID, Google
// Workspace, Okta, Keycloak, Authentik …). docs/server.md „Firmen-Login“.
//
// - Aus, bis der Besitzer ihn einrichtet. Passwörter gelten daneben weiter.
// - Ablauf: Authorization Code mit PKCE, `state` und `nonce`; der Server tauscht den Code und prüft das ID-Token
//   (Signatur, Aussteller, Empfänger, Ablauf, nonce). Client-Secret und Tokens des Anbieters sieht kein Gerät.
// - Rückweg: das Gerät, das begonnen hat, behält ein `ticket`; der Browser, in dem sich der Mensch angemeldet hat,
//   bekommt einen kurzen Code. Erst beides zusammen meldet an. Wer jemandem einen Anmeldelink unterschiebt, hat nur
//   das Ticket und bekommt nichts.
// - Eine Person ist der Anbieter plus dessen feste Kennung (`iss` + `sub`), nie die E-Mail-Adresse: die lässt sich
//   beim Anbieter ändern. Ein Konto mit derselben Adresse verbindet die Person selbst, angemeldet und mit Passwort.
// - Neu dazu kommt man mit einem Einladungs-Code oder, wenn der Besitzer das einschaltet, mit einer bestätigten
//   Adresse der Firma; dann immer als `member`, also ohne eine einzige Seite.
// - Konten, die nur den Firmen-Login haben, werden nach `sessionDays` überall abgemeldet: wer die Firma verlässt und
//   dort gesperrt wird, verliert so auch hier den Zugang.
import { createHash, randomBytes } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { JSONWebKeySet, JWTPayload } from "jose";
import type { SqlDatabase } from "@based/sync";
import { cleanCode, newRecoveryCode, normalizeLogin, type OwnerAccount } from "./account.js";
import type { AuditLog } from "./audit.js";
import { clientAddress, crowded } from "./auth-guard.js";
import type { Member, MemberAccounts } from "./members.js";
import { escape, requestOrigin, signInPage } from "./mcp-oauth.js";
import { error, tooMany, type Caller, type RouteResult, type Router } from "./router.js";
import type { ShareService } from "./share.js";
import { OWNER_ACCOUNT, type SignInVault } from "./two-factor.js";
import { shortName } from "./names.js";

export const COMPANY_FLOW_MS = 10 * 60_000;
export const COMPANY_CODE_TRIES = 5;
export const SESSION_DAYS = { standard: 30, min: 1, max: 90 } as const;
const MAX_FLOWS = 1000;
const MAX_FLOWS_PER_CLIENT = 20;
const DISCOVERY_MS = 10 * 60_000;
const MAX_ANSWER = 1 << 20;
const TIMEOUT_MS = 10_000;
/** Nur Verfahren mit öffentlichem Schlüssel; `none` und HMAC mit dem Client-Secret sind damit ausgeschlossen. */
const ALGORITHMS = ["RS256", "RS384", "RS512", "PS256", "PS384", "PS512", "ES256", "ES384", "ES512", "EdDSA"];

const secret = () => randomBytes(32).toString("base64url");
const isMicrosoft = (issuer: string) => { const h = new URL(issuer).hostname; return h === "login.microsoftonline.com" || h === "login.microsoftonline.us" || h === "login.partner.microsoftonline.cn"; };

export interface CompanyConfig { issuer: string; clientID: string; label: string; domains: string[]; autoJoin: boolean; sessionDays: number }
interface Metadata { issuer: string; authorization_endpoint: string; token_endpoint: string; jwks_uri: string; basic: boolean }
export interface Identity { issuer: string; subject: string; account: string; email: string | undefined; only: boolean; lastSignIn: number }
interface Person { issuer: string; subject: string; email: string | undefined; confirmed: string | undefined; name: string | undefined }
interface Flow {
  ticket: string; verifier: string; nonce: string; redirect: string; metadata: Metadata; config: string; client: string; expires: number;
  back: string | undefined; invite: string | undefined; link: string | undefined;
  /** Beim Verbinden eines Kontos: ist der Zugang, der begonnen hat, noch angemeldet? */
  still?: (() => boolean) | undefined;
  /** Vom Anbieter zurück: wer es ist, und der Code für das Gerät. */
  person?: Person; code?: string; tries: number;
}

/** Ein Satz für Menschen; alles andere landet als „nicht erreichbar“ in der Oberfläche. */
export class CompanyLoginError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

/** Adresse eines Anbieters: https, oder http nur auf diesem Rechner. */
function safeURL(value: unknown): URL | undefined {
  if (typeof value !== "string" || value.length > 1000) return undefined;
  let u: URL;
  try { u = new URL(value); } catch { return undefined; }
  if (u.username || u.password || u.hash) return undefined;
  return u.protocol === "https:" || (u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)) ? u : undefined;
}

/** Aussteller, wie er eingegeben wurde, ohne Anhang; sonst ein Satz, was nicht stimmt. */
export function issuerProblem(value: unknown): { issuer: string } | { problem: string } {
  const text = typeof value === "string" ? value.trim().replace(/\/\.well-known\/openid-configuration$/, "") : "";
  const u = safeURL(text);
  if (!u || u.search) return { problem: "Enter the issuer address of your company login. It starts with https://." };
  if (isMicrosoft(text) && /^\/(common|organizations|consumers)(\/|$)/i.test(u.pathname)) return { problem: "Use the address with your own tenant ID. “common” and “organizations” would let any Microsoft account in." };
  return { issuer: text };
}

const domainOf = (address: string) => address.slice(address.lastIndexOf("@") + 1);

export interface CompanyLoginOptions { fetch?: typeof fetch | undefined; now?: (() => number) | undefined }

export class CompanyLogin {
  private discovered: { issuer: string; at: number; metadata: Metadata } | undefined;
  private readonly request: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly db: SqlDatabase, private readonly vault: SignInVault, o: CompanyLoginOptions = {}) {
    this.request = o.fetch ?? fetch;
    this.now = o.now ?? Date.now;
    db.exec("CREATE TABLE IF NOT EXISTS company_login (id INTEGER PRIMARY KEY CHECK (id = 1), issuer TEXT NOT NULL, client_id TEXT NOT NULL, secret TEXT, label TEXT NOT NULL, domains TEXT NOT NULL, auto_join INTEGER NOT NULL, session_days INTEGER NOT NULL, updated REAL NOT NULL)");
    db.exec("CREATE TABLE IF NOT EXISTS company_identities (issuer TEXT NOT NULL, subject TEXT NOT NULL, account TEXT NOT NULL UNIQUE, email TEXT, only_company INTEGER NOT NULL, created REAL NOT NULL, last_sign_in REAL NOT NULL, PRIMARY KEY (issuer, subject))");
    db.exec("CREATE TABLE IF NOT EXISTS company_blocked (issuer TEXT NOT NULL, subject TEXT NOT NULL, PRIMARY KEY (issuer, subject))");
  }

  // MARK: Einstellung

  config(): (CompanyConfig & { hasSecret: boolean }) | undefined {
    const r = this.db.all("SELECT * FROM company_login WHERE id = 1")[0];
    if (!r) return undefined;
    let domains: string[] = [];
    try { domains = (JSON.parse(String(r.domains)) as unknown[]).filter((d): d is string => typeof d === "string"); } catch { /* keine: dann tritt niemand von selbst bei */ }
    return { issuer: String(r.issuer), clientID: String(r.client_id), label: String(r.label), domains, autoJoin: Number(r.auto_join) === 1, sessionDays: Number(r.session_days), hasSecret: r.secret != null };
  }

  /** Zählt jede Änderung der Einstellung: was dazwischen auf den Anbieter gewartet hat, überschreibt keine neuere. */
  private revision = 0;

  /**
   * Fragt den Anbieter; die Rückgabe speichert, ohne noch einmal zu warten. Hat sich die Einstellung inzwischen
   * geändert (auch: wurde sie entfernt), speichert sie nichts.
   */
  async prepare(c: CompanyConfig, clientSecret: string | undefined): Promise<() => void> {
    const revision = this.revision;
    this.discovered = undefined;
    await this.metadata(c.issuer);
    return () => {
      if (this.revision !== revision) throw new CompanyLoginError("The company login was changed in the meantime. Check the settings and save again.", 409);
      this.store(c, clientSecret);
    };
  }
  /** `clientSecret` weglassen behält das gespeicherte, solange Anbieter und Client gleich bleiben. */
  private store(c: CompanyConfig, clientSecret: string | undefined) {
    this.revision++;
    const before = this.config();
    const same = before?.issuer === c.issuer && before.clientID === c.clientID;
    const sealed = clientSecret ? this.vault.seal(this.purpose(c), clientSecret) : same ? this.db.all("SELECT secret FROM company_login WHERE id = 1")[0]?.secret ?? null : null;
    this.db.run("INSERT OR REPLACE INTO company_login(id, issuer, client_id, secret, label, domains, auto_join, session_days, updated) VALUES(1, ?, ?, ?, ?, ?, ?, ?, ?)",
      [c.issuer, c.clientID, sealed, c.label, JSON.stringify(c.domains), c.autoJoin ? 1 : 0, c.sessionDays, this.now()]);
  }
  removeConfig(): boolean {
    const had = this.config() !== undefined;
    this.revision++;
    this.db.run("DELETE FROM company_login");
    return had;
  }
  /** Das Secret ist an Aussteller und Client gebunden: es geht nie an einen anderen Anbieter. */
  private purpose(c: Pick<CompanyConfig, "issuer" | "clientID">) { return `company-login:${c.issuer}\n${c.clientID}`; }

  // MARK: Personen

  private identity(r: Record<string, unknown> | undefined): Identity | undefined {
    return r && { issuer: String(r.issuer), subject: String(r.subject), account: String(r.account), email: r.email == null ? undefined : String(r.email), only: Number(r.only_company) === 1, lastSignIn: Number(r.last_sign_in) };
  }
  find(p: Pick<Person, "issuer" | "subject">): Identity | undefined {
    return this.identity(this.db.all("SELECT * FROM company_identities WHERE issuer = ? AND subject = ?", [p.issuer, p.subject])[0]);
  }
  of(account: string): Identity | undefined {
    return this.identity(this.db.all("SELECT * FROM company_identities WHERE account = ?", [account])[0]);
  }
  identities(): Identity[] {
    return this.db.all("SELECT * FROM company_identities").map((r) => this.identity(r)!);
  }
  connect(p: Person, account: string, only: boolean) {
    const now = this.now();
    this.db.run("DELETE FROM company_identities WHERE account = ?", [account]);
    this.db.run("DELETE FROM company_blocked WHERE issuer = ? AND subject = ?", [p.issuer, p.subject]);
    this.db.run("INSERT INTO company_identities(issuer, subject, account, email, only_company, created, last_sign_in) VALUES(?, ?, ?, ?, ?, ?, ?)", [p.issuer, p.subject, account, p.email ?? null, only ? 1 : 0, now, now]);
  }
  seen(p: Person) {
    this.db.run("UPDATE company_identities SET last_sign_in = ?, email = ? WHERE issuer = ? AND subject = ?", [this.now(), p.email ?? null, p.issuer, p.subject]);
  }
  disconnect(account: string) {
    this.db.run("DELETE FROM company_identities WHERE account = ?", [account]);
  }
  /** Entferntes Konto: die Person kommt nicht von selbst zurück, nur mit einer neuen Einladung. */
  block(account: string) {
    const i = this.of(account);
    if (i) this.db.run("INSERT OR REPLACE INTO company_blocked(issuer, subject) VALUES(?, ?)", [i.issuer, i.subject]);
    this.disconnect(account);
  }
  blocked(p: Pick<Person, "issuer" | "subject">): boolean {
    return this.db.all("SELECT issuer FROM company_blocked WHERE issuer = ? AND subject = ?", [p.issuer, p.subject]).length > 0;
  }
  hasPassword(account: string) {
    this.db.run("UPDATE company_identities SET only_company = 0 WHERE account = ?", [account]);
  }
  /** Konten ohne Passwort, deren letzte Firmen-Anmeldung zu alt ist oder deren Anbieter hier nicht mehr gilt. */
  stale(): string[] {
    const c = this.config(), oldest = this.now() - (c?.sessionDays ?? 0) * 86_400_000;
    return this.identities().filter((i) => i.only && (!c || i.issuer !== c.issuer || i.lastSignIn <= oldest)).map((i) => i.account);
  }

  // MARK: Gespräch mit dem Anbieter

  private async answer(url: string, init: RequestInit = {}): Promise<{ ok: boolean; body: Record<string, unknown> }> {
    let text: string, ok: boolean;
    try {
      const r = await this.request(url, { ...init, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { Accept: "application/json", ...(init.headers as Record<string, string> | undefined) } });
      ok = r.ok;
      if (Number(r.headers.get("content-length") ?? 0) > MAX_ANSWER) throw new Error("too large");
      text = await limitedText(r, MAX_ANSWER);
    } catch { throw new CompanyLoginError("Could not reach the company login. Check the address and try again.", 502); }
    try {
      const body: unknown = JSON.parse(text);
      if (typeof body === "object" && body !== null && !Array.isArray(body)) return { ok, body: body as Record<string, unknown> };
    } catch { /* unten */ }
    throw new CompanyLoginError("The company login did not answer as expected. Check the address.", 502);
  }

  async metadata(issuer: string): Promise<Metadata> {
    const t = this.now(), known = this.discovered;
    if (known?.issuer === issuer && t - known.at < DISCOVERY_MS) return known.metadata;
    const { ok, body: d } = await this.answer(issuer.replace(/\/+$/, "") + "/.well-known/openid-configuration");
    if (!ok) throw new CompanyLoginError("There is no company login at this address.", 422);
    // OpenID Connect Discovery 4.3: genau gleich, sonst gibt sich ein Anbieter für einen anderen aus.
    if (d.issuer !== issuer) throw new CompanyLoginError(`This login names a different issuer${typeof d.issuer === "string" && d.issuer.length < 200 ? `: ${d.issuer}. Use exactly that address.` : "."}`, 422);
    const [authorize, token, keys] = [d.authorization_endpoint, d.token_endpoint, d.jwks_uri].map(safeURL);
    if (!authorize || !token || !keys) throw new CompanyLoginError("The company login did not answer as expected. Check the address.", 502);
    const methods = d.token_endpoint_auth_methods_supported;
    const metadata: Metadata = { issuer, authorization_endpoint: authorize.href, token_endpoint: token.href, jwks_uri: keys.href, basic: !Array.isArray(methods) || methods.includes("client_secret_basic") };
    this.discovered = { issuer, at: t, metadata };
    return metadata;
  }

  /** Code tauschen und das ID-Token prüfen. */
  async person(flow: Pick<Flow, "metadata" | "verifier" | "nonce" | "redirect">, code: string): Promise<Person> {
    const c = this.config(), m = flow.metadata;
    if (!c || c.issuer !== m.issuer) throw new CompanyLoginError("The company login was changed in the meantime. Start again.", 409);
    const row = this.db.all("SELECT secret FROM company_login WHERE id = 1")[0];
    const clientSecret = row?.secret == null ? undefined : this.vault.open(this.purpose(c), String(row.secret));
    if (row?.secret != null && clientSecret === undefined) throw new CompanyLoginError("The server cannot read the stored client secret. Ask the owner to enter it again.", 500);
    const form = new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: flow.redirect, code_verifier: flow.verifier });
    const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded" };
    if (clientSecret !== undefined && m.basic) headers.Authorization = "Basic " + Buffer.from(`${formEncode(c.clientID)}:${formEncode(clientSecret)}`).toString("base64");
    else {
      form.set("client_id", c.clientID);
      if (clientSecret !== undefined) form.set("client_secret", clientSecret);
    }
    const { ok, body } = await this.answer(m.token_endpoint, { method: "POST", headers, body: form.toString() });
    if (!ok || typeof body.id_token !== "string") {
      throw new CompanyLoginError(body.error === "invalid_client" ? "The company login rejected Based. Ask the owner to check the client ID and secret." : "The company login did not confirm the sign-in. Try again.", 502);
    }
    const keys = await this.answer(m.jwks_uri);
    // Erst bei einer Anmeldung laden; scheitert das, ist es ein Fehler des Servers, keine ungültige Antwort.
    const { createLocalJWKSet, jwtVerify } = await import("jose");
    let claims: JWTPayload;
    try {
      claims = (await jwtVerify(body.id_token, createLocalJWKSet(keys.body as unknown as JSONWebKeySet), {
        issuer: m.issuer, audience: c.clientID, algorithms: ALGORITHMS, clockTolerance: 60, currentDate: new Date(this.now()), requiredClaims: ["sub", "exp", "iat", "nonce"], maxTokenAge: "15m",
      })).payload;
    } catch { throw new CompanyLoginError("The answer of the company login could not be verified. Nobody was signed in.", 401); }
    if (claims.nonce !== flow.nonce || !claims.sub || (Array.isArray(claims.aud) && claims.aud.length > 1 && claims.azp !== c.clientID) || (claims.azp !== undefined && claims.azp !== c.clientID)) {
      throw new CompanyLoginError("The answer of the company login could not be verified. Nobody was signed in.", 401);
    }
    const email = normalizeLogin(claims.email) ?? normalizeLogin(claims.preferred_username);
    return { issuer: m.issuer, subject: claims.sub, email, confirmed: confirmedAddress(m.issuer, claims), name: typeof claims.name === "string" && claims.name.trim() ? shortName(claims.name) : undefined };
  }
}

/** Höchstens `max` Bytes lesen, gleich was die Antwort über ihre Länge sagt; danach wird sie abgebrochen. */
async function limitedText(r: Response, max: number): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  // `return` in einer Schleife über den Strom (auch durch einen Fehler) schließt ihn.
  for await (const chunk of (r.body ?? []) as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > max) throw new Error("too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8").replace(/^\uFEFF/, "");
}

const formEncode = (value: string) => new URLSearchParams([["", value]]).toString().slice(1);

/**
 * Die Adresse, der man zum Beitreten glauben darf. Microsoft bestätigt `email` nicht (jeder Mandant kann sie frei
 * setzen); dort zählt der Anmeldename, dessen Domain dem Mandanten gehört. Google nennt die Firma in `hd`, eine
 * private Adresse mit fremder Domain hat das nicht. Überall sonst muss der Anbieter die Adresse bestätigen.
 */
export function confirmedAddress(issuer: string, claims: JWTPayload): string | undefined {
  if (isMicrosoft(issuer)) return normalizeLogin(claims.preferred_username);
  const email = claims.email_verified === true ? normalizeLogin(claims.email) : undefined;
  if (email && new URL(issuer).hostname === "accounts.google.com" && claims.hd !== domainOf(email)) return undefined;
  return email;
}

// MARK: Routen

const noStore = (value: unknown, status = 200): RouteResult => ({ status, json: value, headers: { "Cache-Control": "no-store" } });
const parse = (body: Buffer): Record<string, unknown> => {
  try { return (JSON.parse(body.toString("utf8")) as Record<string, unknown> | null) ?? {}; } catch { return {}; }
};

export interface CompanyLoginDeps {
  company: CompanyLogin;
  account: OwnerAccount;
  members: MemberAccounts;
  share: ShareService;
  audit: AuditLog;
  publicURL?: string | undefined;
  /** Adressen des Web-Clients: nur dorthin geht der Browser mit dem Code zurück. */
  webURL?: string | undefined;
  origins: readonly string[];
  now?: (() => number) | undefined;
  /** Nur der Besitzer selbst, kein Admin. */
  isOwner: (caller: Caller<unknown> | undefined) => boolean;
  memberOf: (caller: Caller<unknown> | undefined) => Member | undefined;
  ownerPassword: (req: IncomingMessage, caller: Caller<unknown> | undefined, v: Record<string, unknown>, path: string) => Promise<RouteResult>;
  memberPassword: (req: IncomingMessage, m: Member, v: Record<string, unknown>, path: string) => Promise<RouteResult>;
  signInOwner: (name: unknown, method: "company") => RouteResult;
  signInMember: (m: Member, name: unknown, method: "company") => RouteResult;
  signOutMember: (m: Member) => number;
}

export function registerCompanyLogin(router: Router, d: CompanyLoginDeps) {
  const { company, account, members, share, audit } = d;
  const now = d.now ?? Date.now;
  const flows = new Map<string, Flow>(); // nach `state`, solange der Anbieter noch nicht geantwortet hat
  const tickets = new Map<string, Flow>();
  const small = { bodyLimit: 8192 };
  const open = { access: "public" as const, bodyLimit: 8192 };
  const shared = { access: "shared" as const, bodyLimit: 8192 };

  const forget = (f: Flow) => {
    tickets.delete(f.ticket);
    for (const [state, x] of flows) if (x === f) flows.delete(state);
  };
  const fail = (e: unknown): RouteResult => {
    if (e instanceof CompanyLoginError) return error(e.message, e.status);
    throw e;
  };
  const redirectURI = (req: IncomingMessage) => requestOrigin(req, d.publicURL) + "/company/callback";

  /** Rückkehr zum Web-Client: nur an dessen eigene Startseite, sonst zeigt die Seite hier den Code zum Abtippen. */
  const backTo = (value: unknown): string | undefined => {
    if (typeof value !== "string" || value.length > 500) return undefined;
    let u: URL, web: URL | undefined;
    try { u = new URL(value); web = d.webURL ? new URL(d.webURL) : undefined; } catch { return undefined; }
    if (u.search || u.hash || u.username || u.password || !/^https?:$/.test(u.protocol) || u.hostname === "tauri.localhost") return undefined;
    const home = u.pathname === "/" || (web?.origin === u.origin && web.pathname.replace(/\/*$/, "/") === u.pathname.replace(/\/*$/, "/"));
    return home && d.origins.includes(u.origin) ? u.origin + u.pathname : undefined;
  };

  const start = async (req: IncomingMessage, v: Record<string, unknown>, extra: { invite?: string; link?: string; still?: () => boolean }): Promise<RouteResult> => {
    const c = company.config();
    if (!c) return error("This server has no company login", 404);
    const t = now(), client = clientAddress(req);
    for (const f of [...tickets.values()]) if (f.expires <= t) forget(f);
    if ([...tickets.values()].filter((f) => f.client === client).length >= MAX_FLOWS_PER_CLIENT) return tooMany(60);
    let metadata: Metadata;
    try { metadata = await company.metadata(c.issuer); } catch (e) { return fail(e); }
    const state = secret(), flow: Flow = {
      ticket: secret(), verifier: secret(), nonce: secret(), redirect: redirectURI(req), metadata, config: c.clientID, client, expires: t + COMPANY_FLOW_MS,
      back: backTo(v.return), invite: extra.invite, link: extra.link, still: extra.still, tries: 0,
    };
    while (tickets.size >= MAX_FLOWS) forget(crowded([...tickets.values()], (f) => f.client)!);
    flows.set(state, flow);
    tickets.set(flow.ticket, flow);
    const url = new URL(metadata.authorization_endpoint);
    for (const [k, val] of Object.entries({
      response_type: "code", client_id: c.clientID, redirect_uri: flow.redirect, scope: "openid profile email", state, nonce: flow.nonce,
      code_challenge: createHash("sha256").update(flow.verifier).digest("base64url"), code_challenge_method: "S256",
    })) url.searchParams.set(k, val);
    return noStore({ url: url.href, state, ticket: flow.ticket, returns: flow.back !== undefined, expiresIn: COMPANY_FLOW_MS / 1000 }, 201);
  };

  // MARK: Einrichten (nur der Besitzer)

  const settings = (req: IncomingMessage) => {
    const c = company.config();
    return { redirectURI: redirectURI(req), ...(c ? { config: c } : {}) };
  };
  router.add("GET", "/company/v1/config", ({ req, caller }) => (d.isOwner(caller) ? noStore(settings(req)) : error("Only the owner can set up the company login", 403)));

  router.add("POST", "/company/v1/config", async ({ req, caller, body }) => {
    if (!d.isOwner(caller)) return error("Only the owner can set up the company login", 403);
    const v = parse(body);
    const issuer = issuerProblem(v.issuer);
    if ("problem" in issuer) return error(issuer.problem, 400);
    const clientID = typeof v.clientID === "string" ? v.clientID.trim() : "";
    if (!clientID || clientID.length > 300) return error("Enter the client ID", 400);
    const clientSecret = typeof v.clientSecret === "string" ? v.clientSecret.trim() : "";
    if (clientSecret.length > 2000) return error("The client secret is too long", 400);
    const label = typeof v.label === "string" && v.label.trim() ? v.label.trim().slice(0, 40) : "your company";
    const domains = [...new Set((Array.isArray(v.domains) ? v.domains : []).filter((x): x is string => typeof x === "string").map((x) => x.trim().toLowerCase().replace(/^@/, "")).filter(Boolean))];
    if (domains.length > 20 || domains.some((x) => x.length > 253 || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(x))) return error("Enter domains like example.com", 400);
    const autoJoin = v.autoJoin === true;
    if (autoJoin && !domains.length) return error("Enter the email domain of your company, so that nobody else can join", 400);
    const sessionDays = v.sessionDays === undefined ? SESSION_DAYS.standard : Number(v.sessionDays);
    if (!Number.isInteger(sessionDays) || sessionDays < SESSION_DAYS.min || sessionDays > SESSION_DAYS.max) return error(`Choose between ${SESSION_DAYS.min} and ${SESSION_DAYS.max} days`, 400);
    const refused = await d.ownerPassword(req, caller, v, "/company/v1/config");
    if (refused) return refused;
    try {
      const save = await company.prepare({ issuer: issuer.issuer, clientID, label, domains, autoJoin, sessionDays }, clientSecret || undefined);
      // Der Anbieter kann sich Zeit lassen: inzwischen abgemeldet heißt auch hier nichts mehr ändern.
      if (!d.isOwner(caller)) return error("Only the owner can set up the company login", 403);
      audit.atomic(() => {
        save();
        audit.add("company_sign_in_changed", { detail: { issuer: new URL(issuer.issuer).host, autoJoin, sessionDays } });
      });
    } catch (e) { return fail(e); }
    router.config.log.info("company login changed", { autoJoin });
    sweep();
    return noStore(settings(req));
  }, small);

  router.add("POST", "/company/v1/config/remove", async ({ req, caller, body }) => {
    if (!d.isOwner(caller)) return error("Only the owner can set up the company login", 403);
    if (!company.config()) return error("Not found", 404);
    const refused = await d.ownerPassword(req, caller, parse(body), "/company/v1/config/remove");
    if (refused) return refused;
    const removed = audit.atomic(() => { const had = company.removeConfig(); if (had) audit.add("company_sign_in_removed"); return had; });
    if (!removed) return error("Not found", 404);
    flows.clear();
    tickets.clear();
    router.config.log.info("company login removed");
    return noStore({ ok: true, signedOut: sweep() });
  }, small);

  // MARK: Das eigene Konto verbinden

  /** Konto des Aufrufers: der Besitzer an einem angemeldeten Gerät oder ein Mitglied. */
  const self = (caller: Caller<unknown> | undefined): { id: string; label: string | undefined; member?: Member } | undefined => {
    const m = d.memberOf(caller);
    if (m) return { id: m.id, label: m.login, member: m };
    return d.isOwner(caller) && account.state().configured ? { id: OWNER_ACCOUNT, label: account.state().login } : undefined;
  };
  const password = (req: IncomingMessage, caller: Caller<unknown> | undefined, me: { member?: Member }, v: Record<string, unknown>, path: string) =>
    (me.member ? d.memberPassword(req, me.member, v, path) : d.ownerPassword(req, caller, v, path));

  router.add("GET", "/company/v1/status", () => {
    const c = company.config();
    return noStore(c ? { configured: true, label: c.label } : { configured: false });
  }, { access: "public" });

  router.add("GET", "/company/v1/me", ({ caller }) => {
    const me = self(caller), c = company.config(), i = me && company.of(me.id);
    return noStore({ configured: !!c, ...(c ? { label: c.label } : {}), account: !!me, connected: !!i && i.issuer === c?.issuer, ...(i?.email ? { email: i.email } : {}), only: i?.only === true });
  }, { access: "shared" });

  router.add("POST", "/company/v1/connect", async ({ req, caller, body }) => {
    const me = self(caller);
    if (!me) return error("Sign in with your account on this device first", 403);
    const v = parse(body);
    // Bis der Browser zurück ist, vergehen Minuten: abgemeldet oder entfernt heißt dann auch nicht mehr verbinden.
    const still = () => (caller?.kind === "owner" ? self(caller) : self(router.callerOf(req)))?.id === me.id;
    return (await password(req, caller, me, v, "/company/v1/connect")) ?? await start(req, v, { link: me.id, still });
  }, shared);

  router.add("POST", "/company/v1/disconnect", async ({ req, caller, body }) => {
    const me = self(caller);
    if (!me) return error("Sign in with your account on this device first", 403);
    const i = company.of(me.id);
    if (!i) return error("Not found", 404);
    if (i.only) return error("This account has no password. Ask the person who manages this workspace for a reset code first.", 409);
    const refused = await password(req, caller, me, parse(body), "/company/v1/disconnect");
    if (refused) return refused;
    audit.atomic(() => {
      company.disconnect(me.id);
      audit.add("company_sign_in_disconnected", { target: { kind: "account", id: me.id, label: me.label } });
    });
    return noStore({ ok: true });
  }, shared);

  // MARK: Anmelden

  router.add("POST", "/company/v1/start", ({ req, body }) => {
    const v = parse(body);
    if (v.invite !== undefined && typeof v.invite !== "string") return error("Invite code required", 400);
    const invite = v.invite?.trim();
    if (invite) {
      const found = router.guard.check(clientAddress(req), `member-code\n${invite}`, "/company/v1/start", () => { const c = members.findCode(invite); return c?.kind === "invite" ? c : undefined; }, () => ({ kind: "account" }));
      if (!found.ok) return found.retryAfter === undefined ? error("This code is wrong or has expired", 401) : tooMany(found.retryAfter);
    }
    return start(req, v, invite ? { invite } : {});
  }, open);

  router.add("GET", "/company/callback", async ({ url }) => {
    const get = (name: string) => url.searchParams.get(name) ?? undefined;
    const state = get("state") ?? "", flow = flows.get(state);
    flows.delete(state); // gilt genau einmal
    if (!flow || flow.expires <= now()) {
      if (flow) forget(flow);
      return signInPage("Sign-in incomplete", "<h1>This sign-in has expired</h1><p>Go back to Based and start again.</p>", 400);
    }
    const stop = (message: string, status: number): RouteResult => {
      forget(flow);
      if (flow.back) return redirect(flow.back, { state, error: message });
      return signInPage("Sign-in incomplete", `<h1>You are not signed in</h1><p>${escape(message)}</p><p>Go back to Based and try again.</p>`, status);
    };
    const problem = get("error");
    if (problem) return stop(problem === "access_denied" ? "The sign-in was cancelled." : "The company login refused the sign-in.", 200);
    // RFC 9207: nennt die Antwort einen Aussteller, muss es unserer sein.
    if (get("iss") !== undefined && get("iss") !== flow.metadata.issuer) return stop("The answer came from a different login.", 400);
    const code = get("code");
    if (!code || code.length > 8192) return stop("The company login did not confirm the sign-in.", 400);
    try { flow.person = await company.person(flow, code); } catch (e) {
      if (!(e instanceof CompanyLoginError)) throw e;
      router.config.log.warning("company sign-in failed", { status: e.status });
      audit.failedSignIn(undefined, "company");
      return stop(e.message, e.status);
    }
    flow.code = newRecoveryCode().slice(0, 9);
    if (flow.back) return redirect(flow.back, { state, code: flow.code });
    return signInPage("Enter this code in Based", `<h1>Enter this code in Based</h1><p>Go back to the Based window where you started and type it in.</p><p class="code">${flow.code}</p><p>Only enter it on your own device. Nobody will ever ask you for it by message or phone.</p>`);
  }, { access: "public" });

  router.add("POST", "/company/v1/finish", ({ body }) => {
    const v = parse(body);
    // Das Ticket hat 256 Bit und lässt sich nicht raten; den kurzen Code begrenzt COMPANY_CODE_TRIES.
    const flow = typeof v.ticket === "string" ? tickets.get(v.ticket) : undefined;
    if (!flow) return error("This sign-in has expired. Start again.", 410);
    if (flow.expires <= now()) { forget(flow); return error("This sign-in has expired. Start again.", 410); }
    if (!flow.person || !flow.code) return error("Finish signing in in the browser first.", 409);
    if (typeof v.code !== "string" || cleanCode(v.code) !== cleanCode(flow.code)) {
      if (++flow.tries >= COMPANY_CODE_TRIES) { forget(flow); return error("Too many wrong codes. Start again.", 410); }
      return error("This code is wrong. Check the page in your browser.", 401);
    }
    forget(flow);
    const c = company.config();
    if (!c || c.issuer !== flow.person.issuer || c.clientID !== flow.config) return error("The company login was changed in the meantime. Start again.", 409);
    if (flow.still && !flow.still()) return error("This device was signed out in the meantime. Sign in and start again.", 409);
    return flow.link ? link(flow.person, flow.link) : signIn(flow.person, c, flow.invite, v.name);
  }, open);

  const link = (p: Person, id: string): RouteResult => {
    const m = id === OWNER_ACCOUNT ? undefined : members.get(id);
    if (id === OWNER_ACCOUNT ? !account.state().configured : !m) return error("This account no longer exists", 409);
    const other = company.find(p);
    if (other && other.account !== id) return error("This company login already belongs to another account here", 409);
    const before = company.of(id);
    const label = m?.login ?? account.state().login;
    audit.atomic(() => {
      company.connect(p, id, before?.only === true);
      audit.add("company_sign_in_connected", { actor: { kind: m?.role ?? "owner", id, label: label ?? "Owner", ...(m ? { account: id } : {}) }, target: { kind: "account", id, label } });
    });
    return noStore({ connected: true, ...(p.email ? { email: p.email } : {}) });
  };

  const signIn = (p: Person, c: CompanyConfig, invite: string | undefined, name: unknown): RouteResult => {
    const known = company.find(p);
    if (known) {
      const m = known.account === OWNER_ACCOUNT ? undefined : members.get(known.account);
      if (known.account === OWNER_ACCOUNT ? account.state().configured : m) {
        company.seen(p);
        return m ? d.signInMember(m, name, "company") : d.signInOwner(name, "company");
      }
      company.disconnect(known.account); // Konto gibt es nicht mehr
    }
    const taken = (login: string) => account.state().login === login || members.byLogin(login) !== undefined;
    const exists = () => error("There is already an account with your email address. Sign in with its password once, then connect the company login in Settings → Sync & server.", 409);
    let login: string, role: Member["role"] = "member", called = p.name, codeFrom: string | undefined, codeID: string | undefined;
    if (invite) {
      const code = members.findCode(invite);
      if (code?.kind !== "invite") return error("This code is wrong or has expired", 401);
      if (taken(code.login)) return exists();
      login = code.login; role = code.role; called ??= code.name;
      codeFrom = code.issuer ? members.get(code.issuer)?.login : undefined;
      codeID = code.id;
    } else {
      if (p.confirmed && taken(p.confirmed)) return exists();
      const refused = (why: string) => { audit.failedSignIn(undefined, "company"); return error(why, 403); };
      const ask = "Ask the person who manages this workspace for an invitation code. If you already have a password here, sign in with it and connect the company login in Settings.";
      if (company.blocked(p)) return refused(`Your account here was removed. ${ask}`);
      if (!c.autoJoin) return refused(`You have no account here yet. ${ask}`);
      if (!p.confirmed) return refused(`The company login did not confirm your email address. ${ask}`);
      if (!c.domains.includes(domainOf(p.confirmed))) return refused(`Your email address does not belong to this company. ${ask}`);
      login = p.confirmed;
    }
    const shown = called ?? login.split("@")[0]!;
    // Ein zufälliges Passwort, das niemand kennt: anmelden geht nur über die Firma, bis ein Einmal-Code eines setzt.
    return audit.atomic(() => {
      if (codeID !== undefined) members.dropCode(codeID);
      const m = members.create(login, shown, role, secret(), role === "member" ? share.createUser(shown).id : undefined);
      members.setCodeBy(m.id, codeFrom);
      company.connect(p, m.id, true);
      router.config.log.info("member joined", { role, method: "company" });
      audit.add("member_joined", { actor: { kind: role, id: m.id, label: login, account: m.id }, target: { kind: "account", id: m.id, label: login }, detail: { role, method: "company", codeFrom } });
      return d.signInMember(m, name, "company");
    });
  };

  /** Abgelaufene Firmen-Anmeldungen beenden; läuft jede Minute und nach jeder Änderung der Einstellung. */
  const sweep = (): number => {
    let n = 0;
    for (const id of company.stale()) {
      const m = members.get(id);
      // Läuft auch beim Start und minütlich: lässt sich gerade nicht speichern, meldet die nächste Runde ab.
      try { if (m) n += d.signOutMember(m); }
      catch (e) { router.config.log.warning("company sign-out will retry", { error: e instanceof Error ? e.name : "unknown" }); }
    }
    if (n) router.config.log.info("company sign-ins expired", { signedOut: n });
    return n;
  };
  return { sweep };
}

const redirect = (to: string, params: Record<string, string>): RouteResult => {
  const u = new URL(to);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return { status: 302, headers: { Location: u.href, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" }, text: "" };
};
