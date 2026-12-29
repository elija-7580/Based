// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// MCP in der Fassung 2026-07-28 über POST /mcp, neben den älteren Fassungen (docs/mcp.md „Protocol versions“).
// Diese Fassung kennt keine Anmeldung mit `initialize` mehr: jede Anfrage nennt Fassung, Client und Fähigkeiten in
// `_meta`, dazu Kopfzeilen, die zum Inhalt passen müssen. Das SDK im Einsatz (1.x) spricht sie nicht; was sie anders
// macht, steht hier. Werkzeuge, Rechte und Rückfragen sind dieselben (`mcpToolHandlers`), Prompts und Ressourcen
// beantwortet derselbe Server wie bisher (`legacy`).
//
// Nicht angeboten, weil Based davon nichts meldet: `subscriptions/listen`, Rückfragen im Ergebnis, Aufgaben.
import type { IncomingHttpHeaders, ServerResponse } from "node:http";
import type { DirectHandlers } from "./mcp-direct.js";

export const MODERN_VERSION = "2026-07-28";
const VERSION = "io.modelcontextprotocol/protocolVersion", CLIENT = "io.modelcontextprotocol/clientInfo", CAPABILITIES = "io.modelcontextprotocol/clientCapabilities", SERVER = "io.modelcontextprotocol/serverInfo";
const ENVELOPE = [VERSION, CLIENT, CAPABILITIES, "io.modelcontextprotocol/logLevel"];

const HEADER_MISMATCH = -32020, UNSUPPORTED_VERSION = -32022, METHOD_NOT_FOUND = -32601, INVALID_PARAMS = -32602, INVALID_REQUEST = -32600;

/** Diese Methoden beantwortet der Server der älteren Fassungen; ihre Ergebnisse haben dieselbe Form. */
const PASSED_ON: ReadonlySet<string> = new Set(["prompts/list", "prompts/get", "resources/list", "resources/templates/list", "resources/read", "completion/complete"]);
/** Ergebnisse, die sagen müssen, wie lange sie gelten. Rechte und Seiten ändern sich jederzeit: immer neu fragen. */
const CACHEABLE: ReadonlySet<string> = new Set(["server/discover", "tools/list", "prompts/list", "resources/list", "resources/templates/list", "resources/read"]);
const FRESH = { ttlMs: 0, cacheScope: "private" } as const;

type Json = Record<string, unknown>;
type ID = string | number;
interface RpcError { code: number; message: string; data?: unknown }

const isObject = (v: unknown): v is Json => v !== null && typeof v === "object" && !Array.isArray(v);
const isID = (v: unknown): v is ID => typeof v === "string" || Number.isSafeInteger(v);

export type ModernRequest =
  | { kind: "request"; id: ID; method: string; params: Json; client: string | undefined }
  | { kind: "notification" }
  | { kind: "refused"; id: ID | undefined; error: RpcError };

const header = (headers: IncomingHttpHeaders, name: string) => { const v = headers[name]; return typeof v === "string" ? v : undefined; };

/** Kopfzeilenwert, auch in der Schreibweise für Zeichen außerhalb von ASCII (`=?base64?…?=`). */
function headerText(value: string): string | undefined {
  const m = /^=\?base64\?([A-Za-z0-9+/]*={0,2})\?=$/.exec(value);
  if (!m) return value;
  try { return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(m[1]!, "base64")); } catch { return undefined; }
}

/** Die Anfrage, wenn sie in der neuen Fassung kommt (Kopfzeile oder `_meta` nennt sie); sonst `undefined`. */
export function modernRequest(headers: IncomingHttpHeaders, message: unknown): ModernRequest | undefined {
  if (!isObject(message)) return undefined; // Stapel gibt es nur in den älteren Fassungen
  const params = isObject(message.params) ? message.params : {};
  const meta = isObject(params._meta) ? params._meta : {};
  const named = header(headers, "mcp-protocol-version");
  if (!(VERSION in meta) && named !== MODERN_VERSION) return undefined;

  const id = isID(message.id) ? message.id : undefined;
  const refused = (code: number, text: string, data?: unknown): ModernRequest => ({ kind: "refused", id, error: { code, message: text, ...(data !== undefined ? { data } : {}) } });
  const method = message.method;
  if (message.jsonrpc !== "2.0" || typeof method !== "string" || (message.id !== undefined && id === undefined) || (message.params !== undefined && !isObject(message.params))) return refused(INVALID_REQUEST, "Not a valid JSON-RPC request.");

  const version = meta[VERSION];
  if (id === undefined && version === undefined) return { kind: "notification" };
  if (typeof version !== "string") return refused(INVALID_PARAMS, `Missing _meta["${VERSION}"].`);
  if (named !== version) return refused(HEADER_MISMATCH, `Header mismatch: MCP-Protocol-Version is ${named ?? "missing"}, the request says ${version}.`);
  if (version !== MODERN_VERSION) return refused(UNSUPPORTED_VERSION, `Unsupported protocol version: ${version}`, { supported: [MODERN_VERSION], requested: version });
  if (id === undefined) return { kind: "notification" };
  if (!isObject(meta[CAPABILITIES])) return refused(INVALID_PARAMS, `Missing _meta["${CAPABILITIES}"].`);

  if (header(headers, "mcp-method") !== method) return refused(HEADER_MISMATCH, "Header mismatch: Mcp-Method does not name the method of the request.");
  const field = method === "resources/read" ? "uri" : method === "tools/call" || method === "prompts/get" ? "name" : undefined;
  if (field) {
    const target = params[field], sent = header(headers, "mcp-name");
    if (typeof target !== "string") return refused(INVALID_PARAMS, `“${field}” must be a string.`);
    if (sent === undefined || headerText(sent) !== target) return refused(HEADER_MISMATCH, `Header mismatch: Mcp-Name does not name the ${field} of the request.`);
  }
  const info = meta[CLIENT];
  return { kind: "request", id, method, params, client: isObject(info) && typeof info.name === "string" ? info.name : undefined };
}

export interface ModernServer {
  info: { name: string; version: string };
  instructions: string;
  tools: DirectHandlers;
  /** Dieser Zugang darf nur Werkzeuge benutzen: Prompts und Ressourcen gibt es für ihn nicht. */
  toolsOnly: boolean;
  /** Fragt den Server der älteren Fassungen; wirft dessen JSON-RPC-Fehler. */
  legacy: (method: string, params: Json) => Promise<Json>;
}

class Refusal extends Error { constructor(readonly code: number, message: string) { super(message); } }

/** Verbundene Dienste dürfen Parameter in Kopfzeilen spiegeln lassen; das gilt für ihren Server, nicht für diesen. */
const withoutHeaderHints = (json: string): unknown => JSON.parse(json, (k, v: unknown) => (k === "x-mcp-header" ? undefined : v));

async function answer(req: Extract<ModernRequest, { kind: "request" }>, s: ModernServer): Promise<Json> {
  const { method, params } = req;
  if (method === "server/discover") return { supportedVersions: [MODERN_VERSION], capabilities: { tools: {}, ...(s.toolsOnly ? {} : { prompts: {}, resources: {} }) }, instructions: s.instructions };
  if (method === "tools/list") return { tools: withoutHeaderHints(s.tools.listJSON()) };
  if (method === "tools/call") {
    const args = params.arguments;
    if (args !== undefined && (!isObject(args) || Object.hasOwn(args, "__proto__"))) throw new Refusal(INVALID_PARAMS, "“arguments” must be an object.");
    return { ...(await s.tools.call(params.name as string, args)) };
  }
  if (s.toolsOnly || !PASSED_ON.has(method)) throw new Refusal(METHOD_NOT_FOUND, "Method not found");
  const { _meta, ...rest } = params;
  const meta = Object.fromEntries(Object.entries(isObject(_meta) ? _meta : {}).filter(([k]) => !ENVELOPE.includes(k)));
  try {
    return await s.legacy(method, Object.keys(meta).length ? { ...rest, _meta: meta } : rest);
  } catch (e) {
    // Ohne eingeschalteten Skill meldet der ältere Server keine Prompts an; hier sind sie angesagt, also leer.
    if (!method.startsWith("prompts/") || (e as { code?: unknown }).code !== METHOD_NOT_FOUND) throw e;
    if (method === "prompts/list") return { prompts: [] };
    throw new Refusal(INVALID_PARAMS, "Prompt not found");
  }
}

export async function answerModern(res: ServerResponse, req: ModernRequest, server: () => ModernServer): Promise<void> {
  if (req.kind === "notification") {
    res.writeHead(202);
    res.end();
    return;
  }
  let status = 200, body: Json;
  if (req.kind === "refused") {
    status = 400;
    body = { jsonrpc: "2.0", ...(req.id !== undefined ? { id: req.id } : {}), error: req.error };
  } else {
    try {
      const s = server();
      const result = await answer(req, s);
      body = { jsonrpc: "2.0", id: req.id, result: { ...result, resultType: "complete", ...(CACHEABLE.has(req.method) ? FRESH : {}), _meta: { ...(isObject(result._meta) ? result._meta : {}), [SERVER]: s.info } } };
    } catch (e) {
      const error = e as { code?: unknown; message?: string; data?: unknown };
      const code = Number.isSafeInteger(error.code) ? (error.code as number) : -32603;
      if (code === METHOD_NOT_FOUND) status = 404;
      // „Nicht gefunden“ hieß bei Ressourcen früher -32002.
      body = { jsonrpc: "2.0", id: req.id, error: { code: code === -32002 ? INVALID_PARAMS : code, message: error.message ?? "Internal error", ...(error.data !== undefined ? { data: error.data } : {}) } };
    }
  }
  if (res.destroyed || res.headersSent) return;
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(text) });
  res.end(text);
}
