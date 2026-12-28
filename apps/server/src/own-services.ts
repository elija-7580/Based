// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eigene Dienste (28.12.2026, Elijá: „einfach deine eigenen Services zu verbinden, auch wenn sie nur lokal laufen“):
// MCP-Server, gewöhnliche APIs und, nur am Server der Mac-App, Programme. Hier steht, wie Based sie anspricht und
// erkennt; abgelegt werden sie in shared-accounts.ts.
//
// Netzsperre: Adressen im eigenen Netz sind nur für genau den Dienst erlaubt, bei dem der Besitzer das eingetragen hat
// (`network`). Geprüft wird die aufgelöste Adresse, mit der die Verbindung dann auch steht, nicht der Name. Ohne
// Verschlüsselung geht es nur ins eigene Netz. Umleitungen folgt Based nie. Die übrigen Sperren (web-research.ts)
// bleiben unberührt.
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { Readable } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { CallToolResultSchema, ListToolsResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { CLIENT_INFO, httpTransport, isOpenApi, McpConnection, readOpenApi, serviceReply, serviceTools, type ApiAction, type ServiceAnswer, type ServiceRequest } from "@based/brain/mcp";
import { internalHost } from "@based/brain";
import { stdioTransport } from "@based/brain/mcp-node";
import type { JSONValue } from "@based/core";
import { load as readYaml } from "js-yaml";
import { isPrivateAddress } from "./web-research.js";

export type OwnSignIn =
  | { type: "none" }
  | { type: "token"; token: string }
  | { type: "header"; name: string; value: string }
  | { type: "basic"; user: string; password: string };

/** `network`: der Besitzer hat für diesen Dienst Adressen im eigenen Netz erlaubt. */
export interface OwnGrant { auth: "own"; service: "mcp" | "api"; name: string; signIn: OwnSignIn; network: boolean; readOnly?: boolean; actions?: ApiAction[] }
export interface ProgramGrant { auth: "program"; command: string; args: string[]; env: Record<string, string> }

export class OwnServiceError extends Error {
  /** `network`: die Adresse liegt im eigenen Netz und ist nicht freigegeben. `signIn`: der Dienst will eine Anmeldung. */
  constructor(message: string, readonly needs?: "network" | "signIn") { super(message); }
}

/** Nie, auch nicht im eigenen Netz: Metadaten von Cloud-Rechnern (dort liegen deren Schlüssel), Rundsende-Adressen. */
function neverReachable(address: string): boolean {
  const a = address.toLowerCase().replace(/^\[|\]$/g, "").replace(/%.*$/, "").replace(/^::ffff:(?=\d+\.)/, "");
  const v4 = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(a);
  if (v4) return a === "100.100.100.200" || v4[1] === "0" || Number(v4[1]) >= 224 || (v4[1] === "169" && v4[2] === "254");
  // Eingepackte IPv4-Adressen in anderer Schreibweise: niemand trägt so einen Dienst ein.
  if (/^::ffff:/.test(a) || /^64:ff9b:/.test(a) || /^2002:/.test(a)) return true;
  return a === "::" || /^fe[89ab]/.test(a) || /^ff/.test(a) || a === "fd00:ec2::254";
}

const NETWORK = "This address is in your own network. Allow it for this service to go on.";
/** Darf Based mit dieser Adresse sprechen? Meldung oder `undefined`. */
export function addressRefusal(address: string, secure: boolean, network: boolean): OwnServiceError | undefined {
  if (neverReachable(address)) return new OwnServiceError("Based does not connect to this address.");
  const inside = isPrivateAddress(address);
  if (inside && !network) return new OwnServiceError(NETWORK, "network");
  if (!inside && !secure) return new OwnServiceError("This address is on the internet and not encrypted. Use https://.");
  return undefined;
}

const guarded = (secure: boolean, network: boolean): LookupFunction => (hostname, options, callback) => {
  const done = callback as (e: Error | null, a: string | LookupAddress[], f?: number) => void;
  dnsLookup(hostname, { ...options, all: true }, (err, found) => {
    const list = found as unknown as LookupAddress[] | undefined;
    if (err || !list?.length) return done(err ?? new Error("host not found"), "", 4);
    for (const x of list) {
      const no = addressRefusal(x.address, secure, network);
      if (no) return done(no, "", 4);
    }
    if ((options as { all?: boolean }).all) return done(null, list);
    done(null, list[0]!.address, list[0]!.family);
  });
};

/** Eine Anfrage an einen eigenen Dienst. Jede Verbindung ist neu, damit die Prüfung für jede gilt. */
export function ownRequest(target: string, init: { method: string; headers: Headers; body?: string | undefined; signal: AbortSignal; network: boolean }): Promise<Response> {
  const u = new URL(target), secure = u.protocol === "https:", host = u.hostname.replace(/^\[|\]$/g, "");
  if (!secure && u.protocol !== "http:") return Promise.reject(new OwnServiceError("Use an address that starts with https:// or http://."));
  const no = isIP(host) ? addressRefusal(host, secure, init.network) : undefined;
  if (no) return Promise.reject(no);
  return new Promise((resolve, reject) => {
    const body = init.body === undefined ? undefined : Buffer.from(init.body);
    const headers: Record<string, string> = { "user-agent": "Based", ...Object.fromEntries(init.headers), ...(body ? { "content-length": String(body.length) } : {}) };
    const req = (secure ? httpsRequest : httpRequest)(u, { method: init.method, headers, agent: false, signal: init.signal, lookup: guarded(secure, init.network) }, (res: IncomingMessage) => {
      const out = new Headers();
      for (const name of ["content-type", "mcp-session-id", "retry-after", "location"]) {
        const v = res.headers[name];
        if (typeof v === "string") out.set(name, v);
      }
      const status = res.statusCode ?? 502;
      res.on("error", () => undefined);
      if (init.method === "HEAD" || [204, 205, 304].includes(status)) { res.resume(); return resolve(new Response(null, { status, headers: out })); }
      resolve(new Response(Readable.toWeb(res) as ReadableStream<Uint8Array>, { status: status >= 200 && status <= 599 ? status : 502, headers: out }));
    });
    req.on("error", (e) => reject(e));
    req.end(body);
  });
}

/** Warum der Dienst nicht antwortet, in einem Satz. Nennt nie Kopfzeilen oder Zugangsdaten. */
export function ownProblem(e: unknown): OwnServiceError {
  if (e instanceof OwnServiceError) return e;
  const code = String((e as { code?: unknown } | null)?.code ?? "");
  if (e instanceof Error && /abort|timeout/i.test(e.name)) return new OwnServiceError("The service took too long to answer.");
  if (["ENOTFOUND", "EAI_AGAIN"].includes(code)) return new OwnServiceError("This address could not be found.");
  if (["ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH", "ECONNRESET", "ETIMEDOUT"].includes(code)) return new OwnServiceError("Nothing answers at this address. Is the service running?");
  if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ERR_TLS/.test(code)) return new OwnServiceError("The certificate of this service is not trusted. Use one from a known authority, or http:// inside your own network.");
  if (/^(EPROTO|ERR_SSL|HPE_)/.test(code)) return new OwnServiceError("The service answers in another protocol. Check http:// or https:// and the port.");
  return new OwnServiceError("The service could not be reached.");
}

export function signedHeaders(signIn: OwnSignIn, input?: ConstructorParameters<typeof Headers>[0]): Headers {
  const h = new Headers(input);
  if (signIn.type === "token") h.set("Authorization", `Bearer ${signIn.token}`);
  else if (signIn.type === "header") h.set(signIn.name, signIn.value);
  else if (signIn.type === "basic") h.set("Authorization", `Basic ${Buffer.from(`${signIn.user}:${signIn.password}`).toString("base64")}`);
  return h;
}
/** Manche Dienste schreiben die Anfrage samt Anmeldung in die Antwort: das Modell sieht sie nicht. */
function withoutSecrets(text: string, signIn: OwnSignIn): string {
  const secrets = signIn.type === "token" ? [signIn.token] : signIn.type === "header" ? [signIn.value, signIn.value.split(" ").at(-1)!] : signIn.type === "basic" ? [signIn.password, Buffer.from(`${signIn.user}:${signIn.password}`).toString("base64")] : [];
  return secrets.filter((s) => s.length >= 8).reduce((t, s) => t.split(s).join("[hidden]"), text);
}

const ANSWER_BYTES = 4 << 20;
async function readText(r: Response, max: number): Promise<{ text: string; cut: boolean }> {
  const chunks: Uint8Array[] = [];
  let size = 0, cut = false;
  if (r.body) for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) {
    size += c.byteLength;
    chunks.push(c);
    if (size > max) { cut = true; break; }
  }
  return { text: Buffer.concat(chunks).subarray(0, max).toString("utf8"), cut };
}

export type OwnSend = typeof ownRequest;

/** Eine MCP-Nachricht für eine gewöhnliche API beantworten. `status` meldet, ob der Dienst die Anmeldung annimmt. */
export async function apiReply(message: unknown, url: string, g: OwnGrant, send: OwnSend, signal: AbortSignal, status: (code: number) => void): Promise<Response> {
  const base = new URL(url), root = base.pathname.replace(/\/+$/, "");
  const ask = async (r: ServiceRequest): Promise<ServiceAnswer> => {
    const target = new URL(base.origin + root + r.path);
    // Letzte Prüfung, nachdem die Adresse fertig ist: gleicher Rechner, unter demselben Pfad.
    if (target.origin !== base.origin || !(target.pathname + "/").startsWith(root + "/")) throw new OwnServiceError("The path leaves this service.");
    const headers = new Headers({ Accept: "application/json, text/*;q=0.9, */*;q=0.5", ...r.headers });
    const reply = await send(target.href, { method: r.method, headers: signedHeaders(g.signIn, headers), body: r.body, signal, network: g.network });
    status(reply.status);
    const { text, cut } = await readText(reply, ANSWER_BYTES);
    return { status: reply.status, type: reply.headers.get("content-type") ?? "", text: withoutSecrets(text, g.signIn), location: reply.headers.get("location") ?? undefined, cut };
  };
  try {
    return reply(await serviceReply(message, { name: g.name, actions: g.actions ?? [], readOnly: g.readOnly }, ask));
  } catch (e) {
    if (signal.aborted) throw e;
    return failed(message, ownProblem(e).message);
  }
}
const reply = (v: JSONValue | undefined) => (v === undefined ? new Response(null, { status: 202 }) : new Response(JSON.stringify(v), { status: 200, headers: { "Content-Type": "application/json" } }));
/** Netzfehler als Antwort des Werkzeugs: das Modell und der Mensch lesen, woran es liegt. */
const failed = (message: unknown, text: string) => reply({ jsonrpc: "2.0", id: (message as { id?: JSONValue }).id ?? null, result: { content: [{ type: "text", text }], isError: true } });

// MARK: Programme (nur am Server der Mac-App)

const PROGRAM_IDLE_MS = 10 * 60_000;
const PROGRAM_START_MS = 90_000;

/** Ein gestartetes Programm mit MCP über stdin/stdout, für alle Geräte eines. Endet nach zehn Minuten ohne Aufruf. */
export class ProgramHost {
  private readonly running = new Map<string, { client: Promise<Client>; timer?: NodeJS.Timeout }>();

  private start(key: string, g: ProgramGrant): Promise<Client> {
    const cur = this.running.get(key);
    if (cur) { this.touch(key); return cur.client; }
    const client = (async () => {
      const c = new Client(CLIENT_INFO, { capabilities: {} });
      c.onclose = () => { if (this.running.get(key)?.client === client) this.forget(key); };
      try { await c.connect(stdioTransport({ command: g.command, args: g.args }, { extraEnv: g.env }), { timeout: PROGRAM_START_MS }); }
      catch (e) {
        await c.close().catch(() => undefined);
        throw (e as { code?: string }).code === "ENOENT" ? new OwnServiceError(`“${g.command}” was not found on this computer.`)
          : new OwnServiceError("The program did not start as an MCP server. Try the command in a terminal first.");
      }
      return c;
    })();
    this.running.set(key, { client });
    client.catch(() => { if (this.running.get(key)?.client === client) this.forget(key); });
    this.touch(key);
    return client;
  }
  private touch(key: string) {
    const r = this.running.get(key);
    if (!r) return;
    clearTimeout(r.timer);
    r.timer = setTimeout(() => this.stop(key), PROGRAM_IDLE_MS);
    r.timer.unref?.();
  }
  private forget(key: string) { clearTimeout(this.running.get(key)?.timer); this.running.delete(key); }
  stop(key: string) {
    const r = this.running.get(key);
    this.forget(key);
    void r?.client.then((c) => c.close()).catch(() => undefined);
  }
  close() { for (const key of [...this.running.keys()]) this.stop(key); }

  async tools(key: string, g: ProgramGrant) {
    return (await (await this.start(key, g)).request({ method: "tools/list" }, ListToolsResultSchema, { timeout: 60_000 })).tools;
  }

  async reply(key: string, g: ProgramGrant, message: unknown, signal: AbortSignal): Promise<Response> {
    const m = message as { id?: JSONValue; method?: string; params?: Record<string, unknown> };
    if (m.id === undefined || !m.method) return reply(undefined);
    const ok = (result: unknown) => reply({ jsonrpc: "2.0", id: m.id!, result: result as JSONValue });
    try {
      if (m.method === "ping") return ok({});
      const client = await this.start(key, g);
      const opts = { signal, timeout: 110_000 };
      if (m.method === "initialize") return ok({ protocolVersion: m.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: client.getServerVersion() ?? { name: g.command, version: "1" } });
      if (m.method === "tools/list") return ok(await client.request({ method: "tools/list", params: m.params }, ListToolsResultSchema, opts));
      if (m.method === "tools/call") return ok(await client.request({ method: "tools/call", params: m.params as { name: string } }, CallToolResultSchema, opts));
      return reply({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "Not supported." } });
    } catch (e) {
      if (signal.aborted) throw e;
      if (m.method === "initialize") throw e instanceof OwnServiceError ? e : new OwnServiceError("The program did not answer.");
      return failed(m, e instanceof Error ? e.message.slice(0, 1000) : "The program did not answer.");
    }
  }
}

// MARK: Erkennen

export interface OwnAction { name: string; description: string; write: boolean }
export interface OwnCheck { service: "mcp" | "api" | "program"; url: string; name: string; actions: OwnAction[]; total: number; /** Gibt es eine Beschreibung? Ohne: freie Anfragen. */ described: boolean }

/** Wo Dienste ihre Beschreibung üblicherweise ablegen (FastAPI, Spring, .NET, NestJS, Gitea, Paperless, Immich …). */
const DOCS = ["openapi.json", "openapi.yaml", "swagger.json", "api/openapi.json", "api/openapi.yaml", "api/swagger.json", "v3/api-docs", "swagger/v1/swagger.json", "swagger.v1.json", "api-json", "api/docs-json", "api/schema/?format=json", "api/v1/openapi.json", "docs/openapi.json"];
const DOC_BYTES = 12 << 20;
const CHECK_MS = 12_000;

/** Adresse, wie Menschen sie eintippen: ohne Vorsatz ist es im eigenen Netz http, sonst https. */
export function serviceAddress(input: string): string {
  const raw = input.trim();
  const full = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
  if (!URL.canParse(full)) throw new OwnServiceError("That is not an address.");
  let u = new URL(full);
  if (full !== raw && internalHost(u.hostname) && !u.hostname.endsWith(".ts.net")) u = new URL(`http://${raw}`);
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new OwnServiceError("Use an address that starts with https:// or http://.");
  if (u.username || u.password) throw new OwnServiceError("Put the sign-in in the fields below, not in the address.");
  u.hash = "";
  return u.href;
}

const parseDoc = (text: string): unknown => {
  const t = text.trimStart();
  if (t.startsWith("<")) return undefined;
  try { return JSON.parse(t); } catch { /* vielleicht YAML */ }
  if (!/^\s*(openapi|swagger)\s*:/m.test(t)) return undefined;
  try { return readYaml(t); } catch { return undefined; }
};

/** Herausfinden, was unter der Adresse läuft, und was sich dort tun lässt. */
export async function checkService(input: { url: string; signIn: OwnSignIn; network: boolean }, send: OwnSend, signal: AbortSignal): Promise<{ check: OwnCheck; grant: OwnGrant }> {
  const url = serviceAddress(input.url), at = new URL(url);
  const within = () => AbortSignal.any([signal, AbortSignal.timeout(CHECK_MS)]);
  const get = async (target: string) => {
    const r = await send(target, { method: "GET", headers: signedHeaders(input.signIn, { Accept: "application/json, application/yaml;q=0.9, */*;q=0.5" }), signal: within(), network: input.network });
    const { text, cut } = await readText(r, DOC_BYTES);
    return { status: r.status, type: r.headers.get("content-type") ?? "", location: r.headers.get("location") ?? undefined, doc: r.ok && !cut ? parseDoc(text) : undefined };
  };
  const api = (doc: unknown, from: string): { check: OwnCheck; grant: OwnGrant } => {
    const d = readOpenApi(doc, from);
    // Selbst eingetragene Beschreibung: ihre Adresse gilt. Gefundene: der Dienst bleibt, wo der Mensch ihn eingetragen hat
    // (viele nennen dort `localhost` oder ihre Demo).
    const base = from === url ? d.base : at.origin + new URL(d.base).pathname.replace(/\/+$/, "");
    if (from === url && new URL(base).origin !== at.origin && input.signIn.type !== "none" && new URL(base).protocol !== "https:" && !internalHost(new URL(base).hostname)) throw new OwnServiceError("The description names an address without encryption. Enter the address of the service instead.");
    return result("api", base, d.title || at.hostname, d.actions);
  };
  const result = (service: "mcp" | "api", base: string, name: string, actions: ApiAction[] | undefined, tools?: OwnAction[]): { check: OwnCheck; grant: OwnGrant } => {
    const list = tools ?? (actions?.length ? actions.map((a) => ({ name: a.name, description: a.description, write: !/^(GET|HEAD)$/.test(a.method) })) : serviceTools({ name, actions: [] }).map((t) => ({ name: t.name, description: t.description, write: !t.annotations.readOnlyHint })));
    return {
      check: { service, url: base, name, actions: list.slice(0, 200).map((a) => ({ ...a, description: a.description.slice(0, 200) })), total: list.length, described: service === "mcp" || !!actions?.length },
      grant: { auth: "own", service, name, signIn: input.signIn, network: input.network, ...(service === "api" ? { actions: actions ?? [] } : {}) },
    };
  };

  let first: Awaited<ReturnType<typeof get>>;
  try { first = await get(url); } catch (e) { signal.throwIfAborted(); throw ownProblem(e); }
  if (isOpenApi(first.doc)) return api(first.doc, url);
  let refused = first.status === 401 || first.status === 403;

  const mcp = async (target: string) => {
    const conn = new McpConnection("check", () => httpTransport(target, { fetch: async (_u, init) => {
      if ((init?.method ?? "GET") !== "POST") return new Response(null, { status: 405 });
      const r = await send(target, { method: "POST", headers: signedHeaders(input.signIn, init?.headers), body: String(init?.body ?? ""), signal: init?.signal ? AbortSignal.any([init.signal, within()]) : within(), network: input.network });
      if (r.status === 401 || r.status === 403) refused = true;
      return r;
    } }), { timeoutMs: CHECK_MS });
    try {
      await conn.connect();
      return result("mcp", target, conn.serverName || at.hostname, undefined, conn.tools.map((t) => ({ name: t.name, description: t.description, write: !t.readOnly })));
    } catch { return undefined; } finally { await conn.close(); }
  };
  // Nur wo ein MCP-Server zu erwarten ist: ein POST an eine fremde API könnte dort etwas anlegen.
  const likely = /mcp/i.test(at.pathname) || [400, 405, 406].includes(first.status) || /event-stream/.test(first.type);
  const found = likely ? await mcp(url) : undefined;
  if (found) return found;
  const root = at.pathname.replace(/\/+$/, "") + "/";
  const places = [...new Set(DOCS.flatMap((p) => [new URL(root + p, at.origin).href, new URL("/" + p, at.origin).href]))];
  const docs = await Promise.all(places.map((p) => get(p).then((r) => (isOpenApi(r.doc) ? { p, doc: r.doc } : undefined), () => undefined)));
  const doc = docs.find((d) => d);
  if (doc) return api(doc.doc, doc.p);
  if (!/mcp/i.test(at.pathname)) for (const p of ["/mcp", "/api/mcp"]) {
    const m = await mcp(at.origin + p);
    if (m) return m;
  }
  signal.throwIfAborted();
  if (refused) throw new OwnServiceError(input.signIn.type === "none" ? "This service asks for a sign-in." : "The service did not accept this sign-in.", "signIn");
  if (/mcp/i.test(at.pathname)) throw new OwnServiceError("No MCP server answers at this address.");
  if (first.status >= 300 && first.status < 400) throw new OwnServiceError(`The service redirects${first.location ? ` to ${first.location.slice(0, 200)}` : ""}. Enter that address instead.`);
  if (first.status >= 500) throw new OwnServiceError(`The service answers with an error (HTTP ${first.status}).`);
  return result("api", url.replace(/[?#].*$/, "").replace(/\/+$/, ""), at.hostname, []);
}

/** Befehlszeile in Befehl und Angaben teilen (Anführungszeichen halten zusammen, keine Shell). */
export function splitCommand(line: string): string[] {
  const out: string[] = [];
  let cur = "", quote = "", open = false;
  for (const c of line.trim()) {
    if (quote) { if (c === quote) quote = ""; else cur += c; }
    else if (c === '"' || c === "'") { quote = c; open = true; }
    else if (/\s/.test(c)) { if (cur || open) out.push(cur); cur = ""; open = false; }
    else cur += c;
  }
  if (quote) throw new OwnServiceError("A quotation mark is missing in the command.");
  if (cur || open) out.push(cur);
  return out;
}
