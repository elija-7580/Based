// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Anmeldung für MCP-Clients, die kein Token im Header mitgeben können (claude.ai, Claude Desktop, Claude am Handy,
// Claude Code, ChatGPT): OAuth 2.1 nach der MCP-Spezifikation (RFC 9728 Metadaten der Ressource, RFC 8414 Metadaten des
// Anmeldeservers, RFC 7591 Registrierung, PKCE S256, RFC 7009 Widerruf, RFC 9207 `iss`, Client ID Metadata Documents
// in mcp-client-document.ts). docs/mcp.md „Sign in from Claude and ChatGPT“.
//
// Der Besitzer meldet sich auf einer Seite dieses Servers mit seinem Based-Konto an (account.ts) und erlaubt die App.
// Daraus entsteht ein MCP-Zugang wie bei „Connect AI apps“: ein Eintrag in der Geräteliste (`mcp-…`), einzeln
// widerrufbar, nur `POST /mcp`, mit denselben Rückfragen im Eingang. Statt eines dauerhaften Tokens bekommt die App
// ein Zugangstoken für eine Stunde (`bdm_…`) und ein Erneuerungstoken (`bdr_…`), das bei jeder Nutzung wechselt.
// Gespeichert werden nur SHA-256-Hashes. Rückkehradressen sind fest: die von Claude und ChatGPT und Loopback (Claude Code, Codex).
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { SqlDatabase } from "@based/sync";
import type { OwnerAccount } from "./account.js";
import { atomically, type AuditLog } from "./audit.js";
import { clientAddress, crowded } from "./auth-guard.js";
import { normalizeLogin } from "./account.js";
import type { OwnerDevices } from "./devices.js";
import { appName, ClientDocuments, isDocumentURL, type OAuthClient as Client } from "./mcp-client-document.js";
import { OWNER_ACCOUNT, type SecondFactorCheck } from "./two-factor.js";
import { tooMany, type RouteResult, type Router } from "./router.js";

export const ACCESS_TTL_MS = 60 * 60_000;
export const REFRESH_TTL_MS = 90 * 24 * 60 * 60_000;
export const CODE_TTL_MS = 5 * 60_000;
/** Ein schon getauschtes Erneuerungstoken gilt so lange noch einmal (verlorene Antwort); danach gilt es als gestohlen und der Zugang endet. */
export const REFRESH_REUSE_GRACE_MS = 60_000;
/** Registrierte Apps, denen noch niemand zugestimmt hat: höchstens so viele, und höchstens so lange. */
export const MAX_OAUTH_CLIENTS = 200;
export const PENDING_CLIENT_MS = 7 * 24 * 60 * 60_000;
const MAX_CODES = 100;
export const MCP_SCOPE = "mcp";

/**
 * Rückkehradressen der Claude-Apps im Netz (claude.ai, Desktop, Handy) und von ChatGPT. Andere https-Adressen nimmt der
 * Server nicht an. ChatGPT nimmt die feste Adresse bei Servern, die sich in der Antwort ausweisen (`iss`), sonst
 * eine je Verbindung (developers.openai.com/apps-sdk/build/auth).
 */
export const HOSTED_REDIRECTS: readonly string[] = ["https://claude.ai/api/mcp/auth_callback", "https://claude.com/api/mcp/auth_callback", "https://chatgpt.com/connector_platform_oauth_redirect"];
const CHATGPT_CONNECTION = /^https:\/\/chatgpt\.com\/connector\/oauth\/[A-Za-z0-9_-]{1,128}$/;

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const secret = (prefix: string) => prefix + randomBytes(32).toString("base64url");
export const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * Schlüssel einer erlaubten Rückkehradresse, sonst `undefined`. Loopback (RFC 8252) gilt ohne Port: Claude Code
 * lauscht je Sitzung auf einem anderen.
 */
export function redirectKey(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 500) return undefined;
  let u: URL;
  try { u = new URL(value); } catch { return undefined; }
  if (u.username || u.password || u.hash) return undefined;
  if (HOSTED_REDIRECTS.includes(value) || CHATGPT_CONNECTION.test(value)) return value;
  if (u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)) return `loopback ${u.hostname}${u.pathname}`;
  return undefined;
}

interface Code { client: string; redirect: string; challenge: string; expires: number }
export interface TokenPair { access_token: string; token_type: "Bearer"; expires_in: number; refresh_token: string; scope: string }

/** Registrierte Apps und ihre Tokens in der Server-Datenbank; Anmeldecodes nur im Speicher. */
export class McpGrants {
  private readonly codes = new Map<string, Code>();
  /** Von welcher Adresse eine wartende Registrierung kam (nur im Speicher). */
  private readonly from = new Map<string, string>();

  /**
   * Das Paar zu einem eben verbrauchten Erneuerungstoken, nur im Speicher und nur für die Kulanzzeit: fragt die App
   * zweimal zugleich, bekommt sie zweimal dasselbe, egal welche Antwort zuerst ankommt.
   */
  private readonly renewed = new Map<string, { at: number; tokens: TokenPair }>();

  /** Ein Zugang endete, weil ein verbrauchtes Erneuerungstoken wiederkam. */
  onReuse: ((device: string) => void) | undefined;

  constructor(private readonly db: SqlDatabase, private readonly devices: OwnerDevices, private readonly now: () => number = Date.now) {
    db.exec("CREATE TABLE IF NOT EXISTS mcp_oauth_clients (id TEXT PRIMARY KEY, name TEXT NOT NULL, redirects TEXT NOT NULL, created REAL NOT NULL)");
    db.exec("CREATE TABLE IF NOT EXISTS mcp_oauth_tokens (hash TEXT PRIMARY KEY, kind TEXT NOT NULL, device TEXT NOT NULL, client TEXT NOT NULL, expires REAL NOT NULL, spent REAL)");
    // Später dazugekommen (26.12.2026): wann der Besitzer der App zugestimmt hat. Wer schon Tokens hat, dem wurde zugestimmt.
    if (!db.all("PRAGMA table_info(mcp_oauth_clients)").some((c) => c.name === "approved")) db.exec("ALTER TABLE mcp_oauth_clients ADD COLUMN approved REAL");
    db.run("UPDATE mcp_oauth_clients SET approved = created WHERE approved IS NULL AND id IN (SELECT client FROM mcp_oauth_tokens)");
  }

  /**
   * Neue App (RFC 7591). Registrieren gibt keinen Zugriff. Nur Einträge ohne Zustimmung weichen: nach einer Woche oder,
   * wenn es zu viele sind, zuerst die der Adresse `from` mit den meisten.
   */
  register(name: unknown, redirects: unknown, from = ""): Client | undefined {
    if (!Array.isArray(redirects) || redirects.length === 0 || redirects.length > 8 || !redirects.every((r) => redirectKey(r) !== undefined)) return undefined;
    const client: Client = { id: "mcpc-" + randomUUID(), name: appName(name), redirects: redirects as string[] };
    this.db.run("DELETE FROM mcp_oauth_clients WHERE approved IS NULL AND created <= ?", [this.now() - PENDING_CLIENT_MS]);
    const pending = this.db.all("SELECT id FROM mcp_oauth_clients WHERE approved IS NULL ORDER BY created, rowid").map((r) => String(r.id));
    for (const id of this.from.keys()) if (!pending.includes(id)) this.from.delete(id);
    while (pending.length >= MAX_OAUTH_CLIENTS) {
      const id = crowded(pending, (p) => this.from.get(p) ?? "")!;
      pending.splice(pending.indexOf(id), 1);
      this.from.delete(id);
      this.db.run("DELETE FROM mcp_oauth_clients WHERE id = ?", [id]);
    }
    this.from.set(client.id, from);
    this.db.run("INSERT INTO mcp_oauth_clients(id, name, redirects, created) VALUES(?, ?, ?, ?)", [client.id, client.name, JSON.stringify(client.redirects), this.now()]);
    return client;
  }

  client(id: unknown): Client | undefined {
    if (typeof id !== "string" || !id) return undefined;
    const r = this.db.all("SELECT id, name, redirects FROM mcp_oauth_clients WHERE id = ?", [id])[0];
    if (!r) return undefined;
    try { return { id: String(r.id), name: String(r.name), redirects: JSON.parse(String(r.redirects)) as string[] }; } catch { return undefined; }
  }

  /** Gehört die Adresse zu dieser App? Loopback ohne Port verglichen. */
  redirectAllowed(client: Client, uri: unknown): uri is string {
    const key = redirectKey(uri);
    return key !== undefined && client.redirects.some((r) => redirectKey(r) === key);
  }

  /** Nach der Zustimmung: Code für genau einen Tausch. */
  code(client: Client, redirect: string, challenge: string): string {
    const now = this.now();
    for (const [k, v] of this.codes) if (v.expires <= now) this.codes.delete(k);
    while (this.codes.size >= MAX_CODES) this.codes.delete(this.codes.keys().next().value!);
    if (isDocumentURL(client.id)) {
      // Nie registriert: ab der Zustimmung steht sie in der Liste, damit Erneuern ohne ihr Dokument geht.
      this.db.run("INSERT INTO mcp_oauth_clients(id, name, redirects, created, approved) VALUES(?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, redirects = excluded.redirects, approved = excluded.approved", [client.id, client.name, JSON.stringify(client.redirects), now, now]);
    } else this.db.run("UPDATE mcp_oauth_clients SET approved = ? WHERE id = ?", [now, client.id]);
    const code = secret("");
    this.codes.set(sha(code), { client: client.id, redirect, challenge, expires: now + CODE_TTL_MS });
    return code;
  }

  /** Code gegen Tokens tauschen (PKCE). Erst hier entsteht der Eintrag in der Geräteliste. */
  exchange(input: { code: unknown; verifier: unknown; client: unknown; redirect: unknown }): TokenPair | undefined {
    if (typeof input.code !== "string" || typeof input.verifier !== "string" || !/^[A-Za-z0-9._~-]{43,128}$/.test(input.verifier)) return undefined;
    const key = sha(input.code);
    const found = this.codes.get(key);
    this.codes.delete(key);
    if (!found || found.expires <= this.now() || found.client !== input.client) return undefined;
    if (input.redirect !== undefined && input.redirect !== found.redirect) return undefined;
    if (createHash("sha256").update(input.verifier).digest("base64url") !== found.challenge) return undefined;
    const client = this.client(found.client);
    if (!client) return undefined;
    const taken = new Set(this.devices.list().map((d) => d.name));
    let name = client.name;
    for (let n = 2; taken.has(name); n++) name = `${client.name} ${n}`;
    // Das Token des Eintrags selbst gibt es nie heraus: gültig sind nur die Tokens unten.
    return this.issue(this.devices.add(name, "mcp").device.id, client.id);
  }

  private issue(device: string, client: string): TokenPair {
    const now = this.now();
    this.db.run("DELETE FROM mcp_oauth_tokens WHERE expires <= ? OR device NOT IN (SELECT id FROM owner_devices)", [now]);
    const access = secret("bdm_"), refresh = secret("bdr_");
    this.db.run("INSERT INTO mcp_oauth_tokens(hash, kind, device, client, expires, spent) VALUES(?, 'access', ?, ?, ?, NULL)", [sha(access), device, client, now + ACCESS_TTL_MS]);
    this.db.run("INSERT INTO mcp_oauth_tokens(hash, kind, device, client, expires, spent) VALUES(?, 'refresh', ?, ?, ?, NULL)", [sha(refresh), device, client, now + REFRESH_TTL_MS]);
    return { access_token: access, token_type: "Bearer", expires_in: ACCESS_TTL_MS / 1000, refresh_token: refresh, scope: MCP_SCOPE };
  }

  /** Erneuern: das alte Token gilt danach nicht mehr. Kommt es später noch einmal, endet der ganze Zugang. */
  refresh(token: unknown, client: unknown): TokenPair | undefined {
    if (typeof token !== "string" || !token.startsWith("bdr_")) return undefined;
    const now = this.now();
    const r = this.db.all("SELECT device, client, expires, spent FROM mcp_oauth_tokens WHERE hash = ? AND kind = 'refresh'", [sha(token)])[0];
    if (!r || String(r.client) !== client) return undefined;
    const device = String(r.device);
    if (r.spent != null) {
      // Kurz nach dem Tausch noch einmal dasselbe Token: die Antwort ging verloren oder zwei Anfragen liefen zugleich.
      // Die App bekommt ein weiteres Paar, statt die Verbindung zu verlieren. Später gilt das Token als gestohlen.
      if (now - Number(r.spent) <= REFRESH_REUSE_GRACE_MS && this.devices.touch(device)) {
        const same = this.renewed.get(sha(token));
        return same ? { ...same.tokens, expires_in: Math.max(1, Math.ceil((same.at + ACCESS_TTL_MS - now) / 1000)) } : this.issue(device, String(r.client));
      }
      this.db.run("DELETE FROM mcp_oauth_tokens WHERE device = ?", [device]);
      if (this.devices.name(device) !== undefined) this.onReuse?.(device);
      return undefined;
    }
    if (Number(r.expires) <= now || !this.devices.touch(device)) return undefined;
    // Andere Paare dieses Zugangs enden hier. Ein zweites Erneuerungstoken (aus der Kulanz oben) gilt ab jetzt als
    // verbraucht und abgelaufen: meldet es sich doch noch, hatten zwei Stellen den Zugang, und er endet ganz.
    this.db.run("DELETE FROM mcp_oauth_tokens WHERE device = ? AND kind = 'access'", [device]);
    this.db.run("UPDATE mcp_oauth_tokens SET spent = ? WHERE device = ? AND kind = 'refresh' AND spent IS NULL", [now - REFRESH_REUSE_GRACE_MS - 1, device]);
    this.db.run("UPDATE mcp_oauth_tokens SET spent = ? WHERE hash = ?", [now, sha(token)]);
    const tokens = this.issue(device, String(r.client));
    for (const [k, v] of this.renewed) if (now - v.at > REFRESH_REUSE_GRACE_MS) this.renewed.delete(k);
    this.renewed.set(sha(token), { at: now, tokens });
    return tokens;
  }

  /** Zugangstoken → Kennung des Eintrags (für den Router), solange der Eintrag besteht. */
  device(token: string): string | undefined {
    if (!token.startsWith("bdm_")) return undefined;
    const r = this.db.all("SELECT device, expires FROM mcp_oauth_tokens WHERE hash = ? AND kind = 'access'", [sha(token)])[0];
    if (!r || Number(r.expires) <= this.now()) return undefined;
    const device = String(r.device);
    return this.devices.touch(device) ? device : undefined;
  }

  /** Die App trennt sich selbst (RFC 7009): Tokens und Eintrag verschwinden. */
  revoke(token: unknown): string | undefined {
    if (typeof token !== "string") return undefined;
    const r = this.db.all("SELECT device FROM mcp_oauth_tokens WHERE hash = ?", [sha(token)])[0];
    if (!r) return undefined;
    this.forget(String(r.device));
    this.devices.remove(String(r.device));
    return String(r.device);
  }

  /** Alle über die Anmeldung verbundenen Apps entfernen (Konto zurückgesetzt, „überall abmelden“). */
  removeAll(): number {
    const ids = this.db.all("SELECT DISTINCT device FROM mcp_oauth_tokens").map((r) => String(r.device));
    for (const id of ids) this.devices.remove(id);
    this.db.run("DELETE FROM mcp_oauth_tokens");
    this.codes.clear(); // auch Zustimmungen, die noch nicht eingelöst sind
    return ids.length;
  }

  appName(device: string): string | undefined { return this.devices.name(device); }

  /** Eintrag wurde in Based entfernt. */
  forget(device: string) {
    this.db.run("DELETE FROM mcp_oauth_tokens WHERE device = ?", [device]);
  }
}

/** Adresse dieses Servers, wie der Client sie sieht: fest eingestellt (BASED_PUBLIC_URL) oder aus der Anfrage. */
export function requestOrigin(req: Pick<IncomingMessage, "headers">, publicURL: string | undefined): string {
  if (publicURL) return publicURL.replace(/\/+$/, "");
  const host = String(req.headers.host ?? "localhost").replace(/[^A-Za-z0-9.:[\]-]/g, "");
  const proto = String(req.headers["x-forwarded-proto"] ?? "").split(",")[0]!.trim() === "https" ? "https" : "http";
  return `${proto}://${host}`;
}

/** Antwort auf `/mcp` ohne gültiges Token: zeigt dem Client, wo die Anmeldung beginnt (RFC 9728). */
export const mcpChallenge = (origin: string, hadToken: boolean) =>
  `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"${hadToken ? ', error="invalid_token"' : ""}`;

const PAGE_HEADERS = {
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
};

// Werte aus packages/design-tokens (Based Default, elements.md v13): weiße Fläche ohne Karte, Blau nur für die eine
// Entscheidung, Knöpfe und Felder `md` (32 px) mit weicher Kante. Die Seite lädt nichts nach, deshalb stehen sie hier.
const STYLE = `*{box-sizing:border-box}
:root{color-scheme:light dark;--bg:#FFFFFF;--ink:#1D1D1F;--muted:#6E6E73;--line:#EBEBEF;--focus:#0A66F0;--button:#0A66F0;--danger:#B3261E;--edge:0 0 0 .5px rgba(0,0,0,.14),0 1px 2px rgba(0,0,0,.08)}
@media(prefers-color-scheme:dark){:root{--bg:#1C1C1E;--ink:#F5F5F7;--muted:#A3A3AA;--line:#303033;--focus:#5CA3FF;--button:#1470F5;--danger:#F2867E;--edge:0 0 0 .5px rgba(255,255,255,.14),0 1px 2px rgba(0,0,0,.4)}}
body{margin:0;color:var(--ink);background:var(--bg);font:400 14px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased}
header{display:flex;align-items:center;gap:8px;height:48px;padding:0 16px;border-bottom:1px solid var(--line);font-weight:600}
header svg{width:28px;height:28px}
main{max-width:392px;margin:0 auto;padding:clamp(24px,9vh,96px) 16px 32px}
h1{margin:0;font-size:20px;line-height:1.3;font-weight:650;letter-spacing:-.014em;overflow-wrap:anywhere}
p{margin:8px 0 0;color:var(--muted);overflow-wrap:anywhere}
strong{color:var(--ink);font-weight:600}
ul{list-style:none;margin:24px 0 0;padding:0;border-top:1px solid var(--line)}
li{padding:8px 0;border-bottom:1px solid var(--line);font-size:13px;line-height:1.4;color:var(--muted)}
label{display:block;margin:16px 0 4px;font-size:13px;font-weight:500}
form{margin-top:8px}
input,button{font:inherit;color:inherit;border:0;border-radius:9px;background:var(--bg);box-shadow:var(--edge);height:32px;padding:0 12px}
input{display:block;width:100%}
.row{display:flex;justify-content:flex-end;gap:8px;margin-top:24px}
button{cursor:pointer;font-weight:500}
button.go{background:var(--button);color:#fff;box-shadow:none}
:focus-visible{outline:2px solid var(--focus);outline-offset:1px}
.code{margin:24px 0;color:var(--ink);font:600 28px/1.3 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.04em}
.bad{color:var(--danger);font-size:13px;margin-top:12px}
@media(pointer:coarse){input,button{height:44px;font-size:16px}.row button{flex:1}}`;

const LOGO = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" aria-hidden="true"><path d="M38.3 63.8Q35.5 78.8 19.5 79.8" fill="none" stroke="currentColor" stroke-width="6.6" stroke-linecap="round"/><path transform="translate(16.7 80.2) rotate(56) scale(.75)" d="M-5 -6L5 -6C9 -1 19 -1 20 5Q20 7 17 7L-5 7Z" fill="currentColor" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/><path d="M58 63.8Q74.9 71.3 76.8 85.4" fill="none" stroke="currentColor" stroke-width="6.6" stroke-linecap="round"/><path transform="translate(76.8 88.2) rotate(-16) scale(.75)" d="M-5 -6L5 -6C9 -1 19 -1 20 5Q20 7 17 7L-5 7Z" fill="currentColor" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/><path d="M21.1 62.9 29.9 7.2 62.8 12.4Q73.7 14.2 79.2 18.8Q84.7 23.3 83.5 30.9Q82.8 34.9 80.3 37.8Q77.7 40.7 72.8 41.9Q77.9 44.5 79.7 47.9Q81.4 51.4 80.7 55.8Q79.5 63.8 72.7 66.9Q65.9 70 54.6 68.3ZM61 23.8 43.8 21.1 42.1 31.9 59.3 34.7Q67.2 35.9 68 30.8L68.1 30.1Q68.9 25.1 61 23.8ZM38.6 53.8 56.5 56.7Q64.6 57.9 65.4 52.5L65.5 51.8Q66.3 46.8 58.2 45.5L40.4 42.7Z" fill="currentColor"/></svg>`;

/** Seite dieses Servers rund um die Anmeldung; auch company-login.ts nutzt sie. */
export const signInPage = (title: string, inner: string, status = 200): RouteResult => ({
  status, headers: PAGE_HEADERS,
  html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)} · Based</title><style>${STYLE}</style></head><body><header>${LOGO}Based</header><main>${inner}</main></body></html>`,
});

const note = (title: string, text: string, status = 400) => signInPage(title, `<h1>${escape(title)}</h1><p>${escape(text)}</p>`, status);

const FIELDS = ["client_id", "redirect_uri", "state", "code_challenge", "code_challenge_method", "response_type", "scope", "resource"] as const;

export interface McpOAuthDeps {
  account: OwnerAccount;
  grants: McpGrants;
  /** Passwortprüfung über die gemeinsame Sperre (account.ts). */
  attempt: (req: IncomingMessage, login: string | undefined, password: string, path: string) => Promise<{ ok: true } | { ok: false; retryAfter?: number } | { busy: RouteResult }>;
  publicURL?: string | undefined;
  audit?: AuditLog | undefined;
  /** Zweiter Faktor des Besitzers (two-factor.ts); ohne: nur das Passwort. */
  second?: SecondFactorCheck | undefined;
  now?: (() => number) | undefined;
  /** Apps, die sich mit einer Adresse ausweisen. */
  documents?: ClientDocuments | undefined;
}

/** So lange gilt das richtige Passwort, bis der Code eingegeben ist. */
export const SECOND_STEP_MS = 5 * 60_000;

export function registerMcpOAuth(router: Router, { account, grants, attempt, publicURL, audit, second = () => undefined, now = Date.now, documents = new ClientDocuments(undefined, now) }: McpOAuthDeps) {
  // Passwort war richtig, der Code fehlt noch. Gilt nur für genau diese Anfrage einer App.
  const waiting = new Map<string, { client: string; redirect: string; challenge: string; login: string; expires: number }>();
  const open = { access: "public" as const, bodyLimit: 16 * 1024 };
  grants.onReuse = (device) => {
    router.config.log.warning("app access ended: used refresh token came back", { device });
    audit?.add("app_revoked", { actor: { kind: "server", label: "Server" }, target: { kind: "app", id: device, label: grants.appName(device) }, detail: { reason: "refresh_token_reused" } });
  };
  const meta = (value: unknown): RouteResult => ({ status: 200, json: value, headers: { "Cache-Control": "max-age=300", "Access-Control-Allow-Origin": "*" } });
  const fail = (code: string, description: string, status = 400): RouteResult => ({ status, json: { error: code, error_description: description }, headers: { "Cache-Control": "no-store" } });

  const resource = ({ req }: { req: IncomingMessage }) => {
    const origin = requestOrigin(req, publicURL);
    return meta({ resource: `${origin}/mcp`, authorization_servers: [origin], bearer_methods_supported: ["header"], scopes_supported: [MCP_SCOPE], resource_name: "Based" });
  };
  router.add("GET", "/.well-known/oauth-protected-resource", resource, { access: "public" });
  router.add("GET", "/.well-known/oauth-protected-resource/mcp", resource, { access: "public" });
  router.add("GET", "/.well-known/oauth-authorization-server", ({ req }) => {
    const origin = requestOrigin(req, publicURL);
    return meta({
      issuer: origin,
      authorization_endpoint: `${origin}/oauth/authorize`,
      token_endpoint: `${origin}/oauth/token`,
      registration_endpoint: `${origin}/oauth/register`,
      revocation_endpoint: `${origin}/oauth/revoke`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      revocation_endpoint_auth_methods_supported: ["none"],
      scopes_supported: [MCP_SCOPE],
      authorization_response_iss_parameter_supported: true,
      client_id_metadata_document_supported: true,
    });
  }, { access: "public" });

  router.add("POST", "/oauth/register", ({ req, body }) => {
    let v: Record<string, unknown>;
    try { v = (JSON.parse(body.toString("utf8")) as Record<string, unknown> | null) ?? {}; } catch { return fail("invalid_client_metadata", "The body is not JSON."); }
    const client = grants.register(v.client_name, v.redirect_uris, clientAddress(req));
    if (!client) return fail("invalid_redirect_uri", "This server accepts the callback addresses of Claude and ChatGPT and loopback addresses only.");
    router.config.log.info("MCP app registered", { client: client.id });
    return { status: 201, headers: { "Cache-Control": "no-store" }, json: {
      client_id: client.id, client_name: client.name, redirect_uris: client.redirects, client_id_issued_at: Math.floor(Date.now() / 1000),
      grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none", scope: MCP_SCOPE,
    } };
  }, open);

  /** Prüft die Anfrage. Solange App oder Rückkehradresse nicht stimmen, wird nie weitergeleitet. */
  const check = async (req: IncomingMessage, get: (name: string) => string | undefined) => {
    const id = get("client_id");
    // Schon einmal erlaubt: gilt weiter, wenn das Dokument der App gerade nicht zu holen ist.
    const client = (isDocumentURL(id) ? await documents.client(id) : undefined) ?? grants.client(id);
    if (!client) return { stop: note("This sign-in link is not valid", "The app that sent you here is not known to this server, or its description could not be loaded. Go back to the app and connect again.") };
    const redirect = get("redirect_uri") ?? (client.redirects.length === 1 ? client.redirects[0] : undefined);
    if (!grants.redirectAllowed(client, redirect)) return { stop: note("This sign-in link is not valid", "The return address does not belong to the app that sent you here. Nothing was shared.") };
    const state = get("state");
    const back = (params: Record<string, string>): RouteResult => {
      const u = new URL(redirect);
      for (const [k, val] of Object.entries(params)) u.searchParams.set(k, val);
      if (state !== undefined) u.searchParams.set("state", state);
      // RFC 9207: von welchem Server die Antwort kommt, genau wie `issuer` in den Metadaten, auch bei Fehlern.
      u.searchParams.set("iss", requestOrigin(req, publicURL));
      return { status: 302, headers: { Location: u.toString(), "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" }, text: "" };
    };
    const challenge = get("code_challenge");
    if (get("response_type") !== "code") return { stop: back({ error: "unsupported_response_type" }) };
    if (!challenge || !/^[A-Za-z0-9_-]{43}$/.test(challenge) || get("code_challenge_method") !== "S256") return { stop: back({ error: "invalid_request", error_description: "PKCE with S256 is required" }) };
    const target = get("resource");
    if (target !== undefined) {
      let path: string | undefined;
      try { path = new URL(target).pathname.replace(/\/+$/, ""); } catch { /* unten */ }
      if (path !== "/mcp") return { stop: back({ error: "invalid_target" }) };
    }
    return { client, redirect, challenge, back };
  };

  const consent = (get: (name: string) => string | undefined, client: Client, redirect: string, problem?: string, status = 200) => {
    const hidden = FIELDS.map((f) => { const val = get(f); return val === undefined ? "" : `<input type="hidden" name="${f}" value="${escape(val)}">`; }).join("");
    const host = new URL(redirect).host;
    const loopback = redirectKey(redirect)?.startsWith("loopback ");
    const login = normalizeLogin(get("login")) ?? "";
    return signInPage(`Connect ${client.name}`, `<h1>Connect ${escape(client.name)} to Based</h1>
<p>Sign in with your Based account to allow it. After that you return to <strong>${escape(host)}</strong>${loopback ? " (an app on this computer)" : ""}.${isDocumentURL(client.id) ? ` The app identifies itself as <strong>${escape(new URL(client.id).host)}</strong>.` : ""}</p>
<ul><li>It can read and change pages, databases, tasks, mail and calendar in this workspace.</li><li>Deleting, sending and other actions that reach outside still wait for your OK in Based.</li><li>You can remove it any time in Based under Settings → Connect AI apps.</li></ul>
<form method="post" action="/oauth/authorize">${hidden}
<label for="login">Email</label><input id="login" name="login" type="email" autocomplete="username" required maxlength="254" value="${escape(login)}"${login ? "" : " autofocus"}>
<label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" required maxlength="256"${login ? " autofocus" : ""}>
${problem ? `<p class="bad" role="alert">${escape(problem)}</p>` : ""}
<div class="row"><button type="submit" name="decision" value="deny" formnovalidate>Cancel</button><button class="go" type="submit" name="decision" value="allow">Allow</button></div>
</form>`, status);
  };

  /** Zweiter Schritt: nur der Code. Das Passwort steht nicht noch einmal in der Seite, nur ein Verweis auf den ersten Schritt. */
  const askCode = (get: (name: string) => string | undefined, client: Client, ticket: string, problem?: string, status = 200) => {
    const hidden = FIELDS.map((f) => { const val = get(f); return val === undefined ? "" : `<input type="hidden" name="${f}" value="${escape(val)}">`; }).join("");
    return signInPage(`Connect ${client.name}`, `<h1>Enter your code</h1>
<p>Open your authenticator app and enter the code for Based to connect <strong>${escape(client.name)}</strong>. A recovery code works too.</p>
<form method="post" action="/oauth/authorize">${hidden}<input type="hidden" name="step" value="${escape(ticket)}">
<label for="code">Code</label><input id="code" name="code" autocomplete="one-time-code" autocapitalize="off" spellcheck="false" required maxlength="64" autofocus>
${problem ? `<p class="bad" role="alert">${escape(problem)}</p>` : ""}
<div class="row"><button type="submit" name="decision" value="deny" formnovalidate>Cancel</button><button class="go" type="submit" name="decision" value="allow">Allow</button></div>
</form>`, status);
  };

  const noAccount = () => note("Create a Based account first", "This server has no Based account yet. Open Based, go to Settings → Sync & server → Create account, then connect the app again.", 409);

  router.add("GET", "/oauth/authorize", async ({ req, url }) => {
    const get = (name: string) => url.searchParams.get(name) ?? undefined;
    const c = await check(req, get);
    if ("stop" in c) return c.stop;
    if (!account.state().configured) return noAccount();
    return consent(get, c.client, c.redirect);
  }, { access: "public" });

  router.add("POST", "/oauth/authorize", async ({ req, body }) => {
    const form = new URLSearchParams(body.toString("utf8"));
    const get = (name: string) => form.get(name) ?? undefined;
    const c = await check(req, get);
    if ("stop" in c) return c.stop;
    if (get("decision") !== "allow") return c.back({ error: "access_denied" });
    if (!account.state().configured) return noAccount();
    const allow = () => {
      router.config.log.info("MCP app allowed", { client: c.client.id });
      return c.back({ code: grants.code(c.client, c.redirect, c.challenge) });
    };
    const step = get("step");
    if (step !== undefined) {
      const w = waiting.get(sha(step));
      if (!w || w.expires <= now() || w.client !== c.client.id || w.redirect !== c.redirect || w.challenge !== c.challenge || w.login !== account.state().login) {
        return consent(get, c.client, c.redirect, "This took too long. Sign in again.", 401);
      }
      const refused = second(req, OWNER_ACCOUNT, get("code"), "/oauth/authorize");
      if (refused?.status === 429) return { ...askCode(get, c.client, step, "Too many wrong codes. Use a recovery code or try again later.", 429)!, headers: { ...PAGE_HEADERS, ...refused.headers } };
      if (refused) return askCode(get, c.client, step, "This code is wrong or was already used. Wait for the next one and try again.", 401);
      waiting.delete(sha(step));
      return allow();
    }
    const login = normalizeLogin(get("login"));
    const password = get("password") ?? "";
    if (!password) return consent(get, c.client, c.redirect, "Enter your email and password.", 400);
    const tried = await attempt(req, login, password, "/oauth/authorize");
    const found = "busy" in tried ? { ok: false as const, retryAfter: 5 } : tried;
    if (!found.ok) {
      audit?.failedSignIn(login === account.state().login ? login : undefined);
      if (found.retryAfter !== undefined) return { ...consent(get, c.client, c.redirect, "Too many failed attempts. Try again later.", 429)!, headers: { ...PAGE_HEADERS, ...tooMany(found.retryAfter)!.headers } };
      return consent(get, c.client, c.redirect, "Wrong email or password.", 401);
    }
    if (second(req, OWNER_ACCOUNT, undefined, "/oauth/authorize")) {
      const t = now(), ticket = secret("");
      for (const [k, w] of waiting) if (w.expires <= t) waiting.delete(k);
      while (waiting.size >= MAX_CODES) waiting.delete(waiting.keys().next().value!);
      waiting.set(sha(ticket), { client: c.client.id, redirect: c.redirect, challenge: c.challenge, login: login!, expires: t + SECOND_STEP_MS });
      return askCode(get, c.client, ticket);
    }
    return allow();
  }, open);

  router.add("POST", "/oauth/token", ({ body }) => {
    const form = new URLSearchParams(body.toString("utf8"));
    const get = (name: string) => form.get(name) ?? undefined;
    const grant = get("grant_type");
    if (grant !== "authorization_code" && grant !== "refresh_token") return fail("unsupported_grant_type", "Use authorization_code or refresh_token.");
    const client = get("client_id");
    if (!grants.client(client)) return fail("invalid_client", "Unknown client.", 401);
    // Ganz oder gar nicht: ein halb erneuerter Zugang wäre für die App verloren.
    const tokens = atomically(audit, () => {
      if (grant === "refresh_token") return grants.refresh(get("refresh_token"), client);
      const made = grants.exchange({ code: get("code"), verifier: get("code_verifier"), client, redirect: get("redirect_uri") });
      if (made) audit?.add("app_added", { actor: { kind: "owner", id: "owner", label: account.state().login ?? "Owner" }, target: { kind: "app", id: grants.device(made.access_token), label: grants.client(client)?.name } });
      return made;
    });
    if (!tokens) return fail("invalid_grant", grant === "authorization_code" ? "The code is wrong, used or expired." : "The refresh token is no longer valid. Connect again.");
    return { status: 200, json: tokens, headers: { "Cache-Control": "no-store", Pragma: "no-cache" } };
  }, open);

  router.add("POST", "/oauth/revoke", ({ body }) => {
    const device = atomically(audit, () => {
      const ended = grants.revoke(new URLSearchParams(body.toString("utf8")).get("token") ?? undefined);
      if (ended) audit?.add("app_revoked", { actor: { kind: "app", id: ended, label: "The app itself" }, target: { kind: "app", id: ended } });
      return ended;
    });
    if (device) router.config.log.info("access revoked", { device });
    return { status: 200, json: {}, headers: { "Cache-Control": "no-store" } };
  }, open);
}
