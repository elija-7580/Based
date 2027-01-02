// Router mit Middleware-Kette wie Swift `ServerRouter` (ADR 0006): CORS-Preflight → Route suchen (404/405) →
// Body-Grenze (413) → Authentifizierung (nur Header, nie `?token=`) → Handler. Eine neue Route ist damit
// standardmäßig geschützt. Node-HTTP ohne Framework.
import { createHash, timingSafeEqual } from "node:crypto";
import { gunzip, gunzipSync, gzip, gzipSync } from "node:zlib";
import type { IncomingMessage, ServerResponse } from "node:http";
import { AuthGuard, clientAddress, type AuthResult } from "./auth-guard.js";
import type { Logger } from "./log.js";
import type { OnceRequests, OnceRule } from "./once.js";

export const DEFAULT_BODY_LIMIT = 1 << 20; // 1 MiB
export const LARGE_BODY_LIMIT = 32 << 20; // 32 MiB: Sync-Pushes, MCP-Aufrufe mit Seiteninhalt

/** Wer eine Route aufrufen darf: niemand Bestimmtes, nur der Owner, oder Owner und geteilte Principals (docs/sharing.md). */
export type RouteAccess = "public" | "owner" | "shared";

/** Wer anfragt. `owner` = BASED_TOKEN; sonst ein geteilter Principal (Gerät eines Gasts, Access-Link). */
/** `device`: Besitzer über ein eigenes Geräte-Token (BSD-315), sonst das Haupt-Token. */
export type Caller<P> = { kind: "mcp"; device: string } | { kind: "owner"; device?: string } | { kind: "shared"; principal: P };

export interface RouteContext {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  /** Gelesener Body (leer bei GET). */
  body: Buffer;
  /** Werte der `:name`-Abschnitte des Routenpfads. */
  params: Record<string, string>;
  /** Wird ausgelöst, wenn der Client die Verbindung schließt. */
  signal: AbortSignal;
  /** Wer anfragt (bei öffentlichen Routen: Owner, wenn der Owner-Token mitkam, sonst undefined). */
  caller: Caller<unknown> | undefined;
  /** Die Anfrage trägt eine Kennung (once.ts): ihr Ergebnis wird gemerkt, also zurückgeben statt selbst schreiben. */
  once: boolean;
}

/**
 * Adresse einer Anfrage, einheitlich für Router, CardDAV und WebSockets. Statt `new URL(req.url)` benutzen.
 * `undefined` = keine lesbare Adresse, Antwort 400.
 */
export function requestURL(req: Pick<IncomingMessage, "url">): URL | undefined {
  const target = req.url || "/";
  // Beginnt der Pfad mit „//“, ist das hier kein Rechnername, sondern Teil des Pfads.
  const text = target.startsWith("/") ? "http://localhost" + target : target;
  if (!URL.canParse(text, "http://localhost")) return undefined;
  return new URL(text, "http://localhost");
}

/** Antwort eines Handlers; `undefined` = der Handler hat selbst geantwortet (MCP-Transport). */
export type RouteResult = { status: number; json?: unknown; /** Fertiger JSON-Text statt `json`. */ jsonText?: string; text?: string; html?: string; /** `html` schon gepackt, für Seiten, die viele holen. */ gzip?: () => Buffer | Promise<Buffer>; body?: Buffer; headers?: Record<string, string>;
  /** Für once.ts: es ist sicher nichts geschehen, dieselbe Kennung darf es noch einmal versuchen. Ohne Angabe gilt das bei 4xx. */ undone?: boolean | undefined } | undefined;

/** Passt `path` auf das Muster (`/a/:name/b`)? Gibt die Parameter zurück. Ohne `:` nur exakter Vergleich. */
export function matchPath(pattern: string, path: string): Record<string, string> | undefined {
  if (!pattern.includes(":")) return pattern === path ? {} : undefined;
  return matchParts(pattern.split("/"), path.split("/"));
}

function matchParts(a: readonly string[], b: readonly string[]): Record<string, string> | undefined {
  if (a.length !== b.length) return undefined;
  const params: Record<string, string> = {};
  for (let i = 0; i < a.length; i++) {
    const seg = a[i]!;
    if (seg.startsWith(":")) {
      if (!b[i]) return undefined;
      params[seg.slice(1)] = b[i]!;
    } else if (seg !== b[i]) return undefined;
  }
  return params;
}

export interface Route {
  method: string;
  path: string;
  access: RouteAccess;
  bodyLimit: number;
  /** Wirkt draußen oder legt etwas an: mit einer Kennung in der Anfrage höchstens einmal (once.ts). */
  once?: ((params: Record<string, string>) => OnceRule) | undefined;
  handler: (ctx: RouteContext) => Promise<RouteResult> | RouteResult;
}

/** Eine Route, die zum Pfad einer Anfrage passt, mit ihren Parametern. */
export interface RouteMatch { route: Route; params: Record<string, string> }
interface Entry { at: number; route: Route; parts: readonly string[] }

/**
 * Nachschlagen statt jede Anfrage mit allen Routen zu vergleichen: feste Pfade direkt, Muster nur unter denen mit
 * gleich vielen Abschnitten und gleichem Anfang. Bei mehreren Treffern gilt weiter die Reihenfolge der Anmeldung.
 */
export class RouteTable {
  private readonly fixed = new Map<string, Entry[]>();
  private readonly patterns = new Map<string, Entry[]>();
  readonly size: number;

  constructor(routes: readonly Route[]) {
    this.size = routes.length;
    routes.forEach((route, at) => {
      const parts = route.path.split("/"), start = parts[1] ?? "", fixed = !route.path.includes(":");
      const map = fixed ? this.fixed : this.patterns, key = fixed ? route.path : `${parts.length}/${start.startsWith(":") ? ":" : start}`;
      const list = map.get(key);
      if (list) list.push({ at, route, parts }); else map.set(key, [{ at, route, parts }]);
    });
  }

  /** Alle Routen zu diesem Pfad, gleich welcher Methode, in der Reihenfolge der Anmeldung. */
  find(path: string): RouteMatch[] {
    const parts = path.split("/"), found: (RouteMatch & { at: number })[] = [];
    for (const { at, route } of this.fixed.get(path) ?? []) found.push({ at, route, params: {} });
    for (const start of new Set([parts[1] ?? "", ":"])) for (const e of this.patterns.get(`${parts.length}/${start}`) ?? []) {
      const params = matchParts(e.parts, parts);
      if (params) found.push({ at: e.at, route: e.route, params });
    }
    return found.length > 1 ? found.sort((a, b) => a.at - b.at) : found;
  }
}

export const json = (value: unknown, status = 200): RouteResult => ({ status, json: value });
export const error = (message: string, status: number): RouteResult => ({ status, json: { error: message } });

/** Gesperrt nach zu vielen falschen Tokens (auth-guard.ts). */
export const tooMany = (seconds: number): RouteResult => ({ status: 429, json: { error: "too many failed attempts; try again later" }, headers: { "Retry-After": String(seconds) } });

/** Konstante Laufzeit: beide Seiten erst hashen (gleich lang), dann vergleichen. */
export function tokenEquals(a: string, b: string): boolean {
  return timingSafeEqual(digest(a), digest(b)) && a.length === b.length;
}
const digest = (s: string) => createHash("sha256").update(s).digest();

export function bearer(req: IncomingMessage): string | undefined {
  const h = req.headers.authorization;
  if (!h) return undefined;
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  return m?.[1]?.trim();
}

class BodyTooLarge extends Error {}

function readBody(req: IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers["content-length"] ?? 0);
    if (declared > limit) return reject(new BodyTooLarge());
    const chunks: Buffer[] = [];
    let size = 0;
    const onEnd = () => resolve(Buffer.concat(chunks));
    const onData = (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        req.off("data", onData);
        req.off("end", onEnd);
        chunks.length = 0;
        reject(new BodyTooLarge());
        return;
      }
      chunks.push(c);
    };
    req.on("data", onData);
    req.on("end", onEnd);
    req.on("error", reject);
  });
}

export interface RouterConfig {
  /** Owner-Token. Pflicht: der Server startet ohne Token nicht (main.ts). */
  token: string;
  /** Origins mit CORS-Headern (BASED_PUBLIC_URL, die Based-Apps, BASED_ALLOWED_ORIGINS); undefined = kein Cross-Origin-Zugriff. */
  allowedOrigin?: string | readonly string[] | undefined;
  log: Logger;
  /** Sperre nach falschen Tokens und Zugriffsprotokoll (auth-guard.ts); ohne: eine eigene. */
  guard?: AuthGuard | undefined;
  /** Geteilte Principals aus einem Token (Geräte-Token `bdu_…`, Link-Geheimnis `bdl_…`); ohne: nur der Owner. */
  sharedPrincipal?: ((token: string) => unknown) | undefined;
  /** BSD-315: Geräte-Token des Besitzers (`bdo_…`) → Geräte-ID; gilt wie der Besitzer. */
  selfMcp?: ((token: string, req: IncomingMessage) => boolean) | undefined;
  mcpClient?: ((token: string) => string | undefined) | undefined;
  ownerDevice?: ((token: string) => string | undefined) | undefined;
  /** Gilt das Haupt-Token für diese Anfrage? Ohne: immer. Mit Based-Konto lässt es sich von außen abschalten (account.ts). */
  mainToken?: ((req: IncomingMessage) => boolean) | undefined;
  /** `WWW-Authenticate` für ein 401 an dieser Route (MCP: wo die Anmeldung beginnt, mcp-oauth.ts); ohne: keiner. */
  /** Absage für einen angemeldeten Aufrufer vor dem Handler (Admins, members.ts); ohne: keine. */
  refuse?: ((caller: Caller<unknown>, method: string, routePath: string, req: IncomingMessage) => string | undefined) | undefined;
  /** Führt den Handler im Namen des Aufrufers aus (Protokoll, audit.ts); ohne: direkt. */
  within?: ((caller: Caller<unknown> | undefined, run: () => Promise<RouteResult> | RouteResult, at: { method: string; path: string; params: Record<string, string> }) => Promise<RouteResult>) | undefined;
  challenge?: ((req: IncomingMessage, route: Route, hadToken: boolean) => string | undefined) | undefined;
  /** Merkt sich Anfragen mit Kennung (once.ts); ohne: jede läuft. */
  once?: OnceRequests | undefined;
}

/** Pfade des öffentlichen Tors: Teilen-Links, veröffentlichte Seiten, Teilen-API und Sync für Gäste. */
export const PUBLIC_GATE_PREFIXES = ["/p/", "/s/", "/share/v1/", "/sync/v2/"] as const;

/** Darf diese Route durchs öffentliche Tor? Nie, was nur der Besitzer darf. */
export function isPublicGateRoute(route: Pick<Route, "access" | "path">, path: string): boolean {
  if (route.access === "owner") return false;
  if (route.access === "public" && route.path === "/github/v1/webhook" && path === route.path) return true;
  return path === "/health" || PUBLIC_GATE_PREFIXES.some((p) => path.startsWith(p));
}

/** Grund für `signal`, einmal gebaut: `abort()` ohne Grund legt am Ende jeder Anfrage eine Ausnahme samt Aufrufliste an. */
const CLOSED = new DOMException("This operation was aborted", "AbortError");

export class Router {
  readonly routes: Route[] = [];
  readonly guard: AuthGuard;
  private table: RouteTable | undefined;
  private readonly tokenDigest: Buffer;
  constructor(readonly config: RouterConfig) {
    if (!config.token) throw new Error("Router needs a token");
    this.tokenDigest = digest(config.token);
    this.guard = config.guard ?? new AuthGuard(config.log);
  }

  add(method: string, path: string, handler: Route["handler"], opts: { access?: RouteAccess; bodyLimit?: number; once?: OnceRule | ((params: Record<string, string>) => OnceRule) } = {}) {
    const { once } = opts;
    this.routes.push({ method, path, handler, access: opts.access ?? "owner", bodyLimit: opts.bodyLimit ?? DEFAULT_BODY_LIMIT, ...(once ? { once: typeof once === "function" ? once : () => once } : {}) });
  }

  private find(path: string): RouteMatch[] {
    if (this.table?.size !== this.routes.length) this.table = new RouteTable(this.routes);
    return this.table.find(path);
  }

  /** Das Haupt-Token? Wie `tokenEquals`, dessen eigene Seite nur einmal gerechnet wird. */
  private isMain(token: string): boolean {
    return timingSafeEqual(digest(token), this.tokenDigest) && token.length === this.config.token.length;
  }

  /**
   * Öffentliches Tor (Plan „Based benutzbar machen“, Etappe 6, Entscheidung 3 vom 12.12.2026): Der Server bleibt im
   * Tailnet; ein zweiter Port – nur über Tailscale Funnel erreichbar – lässt allein das Teilen durch: Leseansichten
   * von Links und veröffentlichten Seiten, Einladungen annehmen und den Sync eingeladener Gäste. Alles, was nur der
   * Besitzer darf (Routen mit `access: "owner"`), und jede Anfrage mit dem Owner-Token antworten hier 404 bzw. 403.
   */
  readonly handlePublic = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = requestURL(req);
    if (!url) return send(res, error("bad request", 400)!);
    const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : url.pathname;
    const method = req.method ?? "GET";
    const route = this.find(path).find(({ route: r }) => method === "OPTIONS" || r.method === method || (method === "HEAD" && r.method === "GET"))?.route;
    if (!route || !isPublicGateRoute(route, path)) {
      await send(res, error("not found", 404)!, method === "HEAD", false);
      return;
    }
    const token = bearer(req);
    // Auch hier zählt ein falsches Token: 403 statt 200 verriete sonst beliebig oft, ob es das Owner-Token ist.
    const auth = token ? this.authenticate(req, token, route) : undefined;
    if (auth && !auth.ok && auth.retryAfter !== undefined) {
      await send(res, tooMany(auth.retryAfter)!, method === "HEAD", false);
      return;
    }
    if (auth?.ok && auth.value?.kind === "owner" && !auth.value.device) {
      await send(res, error("the owner token is not accepted here; use your tailnet address", 403)!, method === "HEAD", false);
      return;
    }
    return this.handle(req, res);
  };

  /** Node-`request`-Handler. */
  readonly handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const started = performance.now();
    const url = requestURL(req);
    if (!url) return send(res, error("bad request", 400)!);
    const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : url.pathname;
    const origin = req.headers.origin;
    const allowed = this.config.allowedOrigin;
    if (origin && allowed && (typeof allowed === "string" ? origin === allowed : allowed.includes(origin))) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      // BSD-286: Clients vergleichen ihre Uhr mit dem Date-Header (sonst im Browser nicht lesbar).
      res.setHeader("Access-Control-Expose-Headers", "Date");
    }
    const controller = new AbortController();
    res.on("close", () => controller.abort(CLOSED));
    let result: RouteResult;
    // Ins Log kommt das Muster der Route, nie der konkrete Pfad mit Kennungen.
    const matches = this.find(path);
    const logPath = matches[0]?.route.path ?? "(unmatched)";
    try {
      result = await this.dispatch(req, res, url, matches, controller.signal);
    } catch (e) {
      // Fehlermeldung ohne Inhalte: nur der Typ.
      this.config.log.error("handler failed", { method: req.method, path: logPath, error: e instanceof Error ? e.name : "unknown" });
      result = error("internal error", 500);
    }
    if (result && !res.headersSent && !res.writableEnded) await send(res, result, req.method === "HEAD", /\bgzip\b/i.test(String(req.headers["accept-encoding"] ?? "")));
    const status = result?.status ?? res.statusCode;
    this.config.log.log(status >= 500 ? "error" : "debug", "request", {
      method: req.method,
      path: logPath,
      status,
      ms: Math.round(performance.now() - started),
    });
  };

  /**
   * Token → Aufrufer, über die gemeinsame Sperre. An öffentlichen Routen zählt nur das Owner-Token; andere
   * Based-Tokens (`bd?_`) sind dort erlaubt, aber ohne Wirkung und kein Rateversuch.
   */
  private authenticate(req: IncomingMessage, token: string, route: Route): AuthResult<Caller<unknown> | undefined> {
    if (route.access === "public" && /^bd[a-z]_/.test(token) && !this.isMain(token)) return { ok: true, value: undefined };
    return this.guard.check(clientAddress(req), token, route.path, () => this.identify(req, token, route), (c) => ({ kind: c.kind === "shared" ? "guest" : c.kind, device: c.kind === "shared" ? undefined : c.device }));
  }

  /** Wer mit dem Token dieser Anfrage jetzt noch angemeldet ist: für Schritte, die auf etwas gewartet haben. */
  callerOf(req: IncomingMessage): Caller<unknown> | undefined {
    const token = bearer(req);
    return token ? this.identify(req, token, { access: "shared", path: "", method: "" }) : undefined;
  }

  private identify(req: IncomingMessage, token: string, route: Pick<Route, "access" | "path" | "method">): Caller<unknown> | undefined {
    if (this.isMain(token)) return this.config.mainToken && !this.config.mainToken(req) ? undefined : { kind: "owner" };
    if (route.access === "public") return undefined;
    // Agenten-Sitzung dieses Servers (self-access.ts): nur sein eigenes /mcp.
    if (token.startsWith("bds_")) return route.path === "/mcp" && route.method === "POST" && this.config.selfMcp?.(token, req) ? { kind: "owner" } : undefined;
    if (token.startsWith("bdm_")) {
      const device = this.config.mcpClient?.(token);
      return device ? { kind: "mcp", device } : undefined;
    }
    if (token.startsWith("bdo_") && this.config.ownerDevice) {
      const device = this.config.ownerDevice(token);
      return device ? { kind: "owner", device } : undefined;
    }
    const principal = this.config.sharedPrincipal?.(token);
    return principal === undefined ? undefined : { kind: "shared", principal };
  }

  private async dispatch(req: IncomingMessage, res: ServerResponse, url: URL, candidates: readonly RouteMatch[], signal: AbortSignal): Promise<RouteResult> {
    const method = req.method ?? "GET";
    if (method === "OPTIONS") {
      return {
        status: 204,
        headers: {
          // PATCH: /mail/v1/accounts/:id (docs/mail.md)
          "Access-Control-Allow-Methods": "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS",
          "Access-Control-Allow-Headers": "Authorization, Content-Type, Content-Encoding, Range, Mcp-Session-Id, Mcp-Protocol-Version, Mcp-Method, Mcp-Name, X-Based-Protocol, X-Based-Workspace, X-Based-Member",
          ...(res.hasHeader("Access-Control-Allow-Origin") ? { "Access-Control-Max-Age": String(PREFLIGHT_SECONDS) } : {}),
        },
      };
    }
    if (candidates.length === 0) return error("not found", 404);
    const match = candidates.find((c) => c.route.method === method);
    if (!match) {
      return { status: 405, json: { error: "method not allowed" }, headers: { Allow: [...new Set(candidates.map((c) => c.route.method))].sort().join(", ") } };
    }
    const { route, params } = match;
    const token = bearer(req);
    const auth = token ? this.authenticate(req, token, route) : undefined;
    let caller = auth?.ok ? auth.value : undefined;
    if (route.access !== "public") {
      if (auth && !auth.ok && auth.retryAfter !== undefined) return tooMany(auth.retryAfter);
      if (!token) this.guard.missing(clientAddress(req), route.path);
      if (!caller) {
        const challenge = this.config.challenge?.(req, route, !!token);
        return challenge ? { status: 401, json: { error: "unauthorized" }, headers: { "WWW-Authenticate": challenge } } : error("unauthorized", 401);
      }
      // Ein gültiger Gast-Token reicht nicht für Owner-Routen (MCP, Assets-GC, Sandbox …).
      if (caller.kind === "mcp") {
        if (route.path !== "/mcp" || method !== "POST") return error("forbidden", 403);
      } else if (route.access === "owner" && caller.kind !== "owner") return error("forbidden", 403);
    }
    const refused = caller && this.config.refuse?.(caller, method, route.path, req);
    if (refused) return error(refused, 403);
    let body: Buffer;
    try {
      body = method === "GET" || method === "HEAD" ? Buffer.alloc(0) : await readBody(req, route.bodyLimit);
      // ADR 0017 A2: komprimierter Körper (Sync-Push). Die Grenze der Route gilt für den entpackten Inhalt.
      const encoding = String(req.headers["content-encoding"] ?? "").trim().toLowerCase();
      if (encoding === "gzip" && body.length > 0) {
        try {
          body = await unpack(body, route.bodyLimit);
        } catch (e) {
          if ((e as { code?: string }).code === "ERR_BUFFER_TOO_LARGE") {
            res.setHeader("Connection", "close");
            return error("request body too large", 413);
          }
          return error("invalid gzip body", 400);
        }
      } else if (encoding !== "" && encoding !== "identity" && encoding !== "gzip") return error("unsupported content encoding", 415);
    } catch (e) {
      if (e instanceof BodyTooLarge) {
        res.setHeader("Connection", "close");
        return error("request body too large", 413);
      }
      throw e;
    }
    // Den Körper zu lesen kann dauern. Danach gilt, was jetzt gilt: ein inzwischen beendeter Zugang schreibt nichts mehr.
    if (caller && token && method !== "GET" && method !== "HEAD") {
      caller = this.identify(req, token, route);
      if (!caller && route.access !== "public") return error("unauthorized", 401);
      const now = caller && this.config.refuse?.(caller, method, route.path, req);
      if (now) return error(now, 403);
    }
    const op = route.once && this.config.once ? url.searchParams.get("op") : null;
    // Mit Kennung läuft die Handlung zu Ende, auch wenn die erste Verbindung abbricht: die Wiederholung wartet auf ihr Ergebnis.
    const ctx = { req, res, url, body, signal: op === null ? signal : AbortSignal.timeout(ONCE_MS), caller, params, once: op !== null };
    const run = () => route.handler(ctx);
    const go = () => (this.config.within ? this.config.within(caller, run, { method, path: route.path, params }) : run());
    return op === null ? go() : this.config.once!.run(route.once!(params), { op, route: `${method} ${route.path}`, path: url.pathname, body }, go);
  }
}

/** So lange darf eine Anfrage mit Kennung höchstens auf andere warten. */
const ONCE_MS = 120_000;

/**
 * So lange merkt sich der Browser je Adresse, dass die App anfragen darf (ohne Angabe 5 s). Mehr nimmt Chromium nicht
 * an, WebKit kürzt auf 10 Minuten. Das Token prüft der Server weiter bei jeder Anfrage.
 */
const PREFLIGHT_SECONDS = 7_200;

/** Ab dieser Größe lohnt Kompression (ADR 0017 A2); darunter kostet sie mehr, als sie spart. */
export const GZIP_MIN_BYTES = 1024;
export const GZIP_MAX_BYTES = 16 * 1024 * 1024;

/** Ab dieser Größe packt ein eigener Thread: der Server beantwortet währenddessen andere Anfragen. */
const GZIP_THREAD_BYTES = 64 * 1024;

const unpack = (body: Buffer, maxOutputLength: number): Buffer | Promise<Buffer> =>
  body.length < GZIP_THREAD_BYTES / 4
    ? gunzipSync(body, { maxOutputLength })
    : new Promise((resolve, reject) => gunzip(body, { maxOutputLength }, (e, out) => (e ? reject(e) : resolve(out))));

export const pack = (data: Buffer): Buffer | Promise<Buffer> =>
  data.length < GZIP_THREAD_BYTES
    ? gzipSync(data, { level: 5 })
    : new Promise((resolve, reject) => gzip(data, { level: 5 }, (e, out) => (e ? reject(e) : resolve(out))));

const gzipHeaders = (res: ServerResponse) => {
  const vary = res.getHeader("Vary"); // CORS setzt schon „Origin“ – ergänzen, nicht ersetzen
  return { "Content-Encoding": "gzip", Vary: vary ? `${String(vary)}, Accept-Encoding` : "Accept-Encoding" };
};

async function send(res: ServerResponse, r: NonNullable<RouteResult>, head = false, acceptsGzip = false): Promise<void> {
  for (const [k, v] of Object.entries(r.headers ?? {})) res.setHeader(k, v);
  if (head) {
    res.writeHead(r.status);
    res.end();
  } else if (r.json !== undefined || r.jsonText !== undefined) {
    const data = Buffer.from(r.jsonText ?? JSON.stringify(r.json));
    // ADR 0017 A2: JSON-Antworten selbst komprimieren (der lokale Server hat keinen Caddy davor; ein Proxy lässt eine
    // schon komprimierte Antwort unverändert). Sync-Seiten schrumpfen auf rund ein Fünftel.
    // Über 16 MiB unkomprimiert (Sync-Seiten sind auf 8 MiB begrenzt).
    if (acceptsGzip && data.length >= GZIP_MIN_BYTES && data.length <= GZIP_MAX_BYTES && !res.hasHeader("Content-Encoding")) {
      const packed = await pack(data);
      if (res.destroyed) return; // inzwischen aufgelegt
      res.writeHead(r.status, { "Content-Type": "application/json", ...gzipHeaders(res), "Content-Length": packed.length });
      res.end(packed);
      return;
    }
    res.writeHead(r.status, { "Content-Type": "application/json", "Content-Length": data.length });
    if (r.status === 413 && !res.req.complete) {
      // Ein sofortiges end() mit Connection: close kann den Upload per TCP-Reset abbrechen,
      // bevor der Client die 413 liest. Antwort vollständig senden, den Rest höchstens
      // eine Sekunde verwerfen (ohne Puffer), dann auch bei stockendem Upload schließen.
      res.write(data);
      const finish = () => { if (!res.writableEnded) res.end(); };
      const timer = setTimeout(finish, 1000).unref();
      res.once("close", () => clearTimeout(timer));
      res.req.once("end", finish);
      res.req.resume();
    } else res.end(data);
  } else if (r.html !== undefined && acceptsGzip && r.gzip) {
    const packed = await r.gzip();
    if (res.destroyed) return;
    res.writeHead(r.status, { "Content-Type": "text/html; charset=utf-8", ...gzipHeaders(res), "Content-Length": packed.length });
    res.end(packed);
  } else if (r.html !== undefined) {
    res.writeHead(r.status, { "Content-Type": "text/html; charset=utf-8", "Content-Length": Buffer.byteLength(r.html) });
    res.end(r.html);
  } else if (r.body !== undefined) {
    res.writeHead(r.status, { "Content-Length": r.body.length });
    res.end(r.body);
  } else if (r.text !== undefined) {
    res.writeHead(r.status, { "Content-Type": "text/plain; charset=utf-8", "Content-Length": Buffer.byteLength(r.text) });
    res.end(r.text);
  } else {
    res.writeHead(r.status);
    res.end();
  }
}
