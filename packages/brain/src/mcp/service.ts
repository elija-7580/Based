// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eigene Dienste mit gewöhnlicher HTTP-API als Werkzeuge (Elijá, 28.12.2026: „einfach deine eigenen Services zu
// verbinden, auch wenn sie nur lokal laufen“). Aus einer OpenAPI-Beschreibung werden Aktionen; `serviceReply` beantwortet
// damit MCP-Nachrichten, als wäre der Dienst ein MCP-Server. Freigaben, Regeln und Anzeige gelten so ohne Sonderweg.
// Lesen ist nur GET und HEAD; alles andere gilt als Ändern und fragt. Reines Rechnen: das Netz gibt der Server
// (apps/server/src/own-services.ts) als `request` herein, mit Anmeldung und Prüfung der Adresse.
import type { JSONValue } from "@based/core";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : undefined);
const text = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

export interface ApiParam { key: string; name: string; in: "path" | "query" | "header"; required: boolean; schema: JSONValue }
export interface ApiAction {
  name: string;
  method: string;
  /** Pfad unter der Adresse des Dienstes, mit `{platzhalter}`. */
  path: string;
  description: string;
  params: ApiParam[];
  body?: { type: "json" | "form"; required: boolean; schema: JSONValue };
}
export interface ApiDescription {
  title: string;
  /** Adresse, unter der die Pfade liegen; ohne Angabe in der Beschreibung die Adresse der Beschreibung selbst. */
  base: string;
  actions: ApiAction[];
  /** Wie viele Aktionen über der Grenze weggelassen wurden. */
  dropped: number;
}
/** Eine Anfrage an den Dienst; `path` samt Abfrage, beginnt mit `/`. */
export interface ServiceRequest { method: string; path: string; headers?: Record<string, string>; body?: string }
export interface ServiceAnswer { status: number; type: string; text: string; location?: string | undefined; cut?: boolean | undefined }
export interface ServiceSpec {
  name: string;
  /** Leer: keine Beschreibung bekannt, dann zwei freie Werkzeuge. */
  actions: readonly ApiAction[];
  /** Nur lesen: ändernde Werkzeuge gibt es nicht. */
  readOnly?: boolean | undefined;
}

const METHODS = ["get", "head", "post", "put", "patch", "delete"];
const MAX_ACTIONS = 600;
/** Mehr eigene Werkzeuge überfordern Modelle; darüber sucht das Modell die Aktion erst (`find_actions`). */
export const MANY_ACTIONS = 40;
const MAX_TEXT = 60_000;
/** Kopfzeilen, die nie aus einer Beschreibung oder vom Modell kommen. */
const OWN_HEADERS = new Set(["authorization", "proxy-authorization", "cookie", "host", "content-length", "content-type", "connection", "transfer-encoding", "upgrade", "expect", "te", "trailer", "accept"]);

export const readsOnly = (method: string): boolean => /^(get|head)$/i.test(method);

// MARK: OpenAPI lesen

/** Ist das eine OpenAPI- oder Swagger-Beschreibung? */
export const isOpenApi = (doc: unknown): boolean => {
  const d = obj(doc);
  return !!d && (typeof d.openapi === "string" || typeof d.swagger === "string") && !!obj(d.paths);
};

/** `$ref` innerhalb des Dokuments; andere Dokumente lädt Based nicht nach. */
function deref(doc: Obj, v: unknown): Obj | undefined {
  let cur = obj(v);
  for (let i = 0; cur && typeof cur.$ref === "string" && i < 10; i++) {
    if (!cur.$ref.startsWith("#/")) return undefined;
    let at: unknown = doc;
    for (const part of cur.$ref.slice(2).split("/")) {
      const key = decodeURIComponentSafe(part).replace(/~1/g, "/").replace(/~0/g, "~");
      at = obj(at) && Object.hasOwn(at as Obj, key) ? (at as Obj)[key] : undefined;
    }
    cur = obj(at);
  }
  return cur && typeof cur.$ref === "string" ? undefined : cur;
}
const decodeURIComponentSafe = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

/** Schema für das Modell: Verweise aufgelöst, in Tiefe und Menge begrenzt (Beschreibungen verweisen oft im Kreis). */
function slim(doc: Obj, v: unknown, left: { n: number }, depth = 0): JSONValue {
  const s = deref(doc, v);
  if (!s || depth > 6 || left.n-- <= 0) return {};
  const out: Record<string, JSONValue> = {};
  // OpenAPI 3.0 schreibt `nullable`, JSON Schema kennt es nicht: weglassen, der Dienst prüft selbst.
  if (typeof s.type === "string" && s.type !== "file") out.type = s.type;
  else if (Array.isArray(s.type)) out.type = s.type.filter((t): t is string => typeof t === "string");
  const about = text(s.description ?? s.title, 240);
  if (about) out.description = about;
  if (typeof s.format === "string") out.format = s.format;
  if (Array.isArray(s.enum)) out.enum = s.enum.filter((e) => ["string", "number", "boolean"].includes(typeof e)).slice(0, 60) as JSONValue[];
  if (["string", "number", "boolean"].includes(typeof s.default)) out.default = s.default as JSONValue;
  const parts = Array.isArray(s.allOf) ? s.allOf.map((p) => deref(doc, p)).filter((p) => p !== undefined) : [];
  const props: Obj = Object.assign({}, ...parts.map((p) => obj(p.properties) ?? {}), obj(s.properties) ?? {});
  const names = Object.keys(props).filter((k) => obj(props[k])?.readOnly !== true);
  if (names.length) {
    out.type = "object";
    out.properties = Object.fromEntries(names.slice(0, 80).map((k) => [k, slim(doc, props[k], left, depth + 1)]));
    const required = [...parts.flatMap((p) => (Array.isArray(p.required) ? p.required : [])), ...(Array.isArray(s.required) ? s.required : [])];
    const need = [...new Set(required)].filter((k): k is string => typeof k === "string" && names.slice(0, 80).includes(k));
    if (need.length) out.required = need;
  }
  if (s.items !== undefined) { out.type = "array"; out.items = slim(doc, s.items, left, depth + 1); }
  for (const k of ["oneOf", "anyOf"] as const) if (Array.isArray(s[k])) out.anyOf = s[k].slice(0, 8).map((x) => slim(doc, x, left, depth + 1));
  return out;
}

function toolName(method: string, path: string, id: unknown, used: Set<string>): string {
  const raw = typeof id === "string" && id.trim() ? id : `${method}_${path}`;
  const base = raw.replace(/[^A-Za-z0-9_-]+/g, "_").replace(/_+/g, "_").replace(/^_+|_+$/g, "").slice(0, 36).replace(/_+$/, "") || method;
  let name = base;
  for (let i = 2; used.has(name); i++) name = `${base}_${i}`;
  used.add(name);
  return name;
}

/** Aktionen einer Beschreibung (OpenAPI 3.x oder Swagger 2). `from`: Adresse, unter der sie lag. */
export function readOpenApi(input: unknown, from: string): ApiDescription {
  if (!isOpenApi(input)) throw new Error("This is not an OpenAPI description.");
  const doc = input as Obj;
  const actions: ApiAction[] = [], used = new Set<string>();
  let dropped = 0;
  for (const [path, raw] of Object.entries(doc.paths as Obj)) {
    const item = deref(doc, raw);
    if (!item || !path.startsWith("/")) continue;
    for (const method of METHODS) {
      const op = obj(item[method]);
      if (!op) continue;
      if (actions.length >= MAX_ACTIONS) { dropped++; continue; }
      const left = { n: 300 };
      const params: ApiParam[] = [];
      let body: ApiAction["body"];
      const form: Record<string, JSONValue> = {}, formNeed: string[] = [];
      const list = [...(Array.isArray(op.parameters) ? op.parameters : []), ...(Array.isArray(item.parameters) ? item.parameters : [])];
      for (const p of list.map((x) => deref(doc, x))) {
        if (!p || typeof p.name !== "string") continue;
        const schema = slim(doc, p.schema ?? { type: p.type, enum: p.enum, items: p.items, format: p.format, default: p.default }, left) as Record<string, JSONValue>;
        const about = text(p.description, 240);
        if (about) schema.description = about;
        if (p.in === "body") { body = { type: "json", required: p.required === true, schema: slim(doc, p.schema, left) }; continue; }
        if (p.in === "formData") { form[p.name] = schema; if (p.required === true) formNeed.push(p.name); continue; }
        if (p.in !== "path" && p.in !== "query" && p.in !== "header") continue;
        if (p.in === "header" && OWN_HEADERS.has(p.name.toLowerCase())) continue;
        // Angaben der Aktion gehen denen des Pfads vor.
        if (params.some((x) => x.name === p.name && x.in === p.in)) continue;
        const key = params.some((x) => x.key === p.name) || p.name === "body" ? `${p.in}_${p.name}` : p.name;
        params.push({ key, name: p.name, in: p.in, required: p.in === "path" || p.required === true, schema });
      }
      if (Object.keys(form).length) body = { type: "form", required: formNeed.length > 0, schema: { type: "object", properties: form, ...(formNeed.length ? { required: formNeed } : {}) } };
      const request = deref(doc, op.requestBody), content = obj(request?.content);
      if (request && content) {
        const json = Object.keys(content).find((t) => /[/+]json\b/i.test(t)), form = "application/x-www-form-urlencoded";
        const type = json ?? (content[form] ? form : content["*/*"] ? "*/*" : undefined);
        // Datei-Uploads kann ein Modell nicht ausfüllen: solche Aktionen gibt es nicht.
        if (!type) { if (request.required === true) continue; }
        else body = { type: type === form ? "form" : "json", required: request.required === true, schema: slim(doc, obj(content[type])?.schema, left) };
      }
      const about = [text(op.summary, 200), text(op.description, 500)].filter((s, i, all) => s && all.indexOf(s) === i).join(". ");
      actions.push({ name: toolName(method, path, op.operationId, used), method: method.toUpperCase(), path, description: `${op.deprecated === true ? "Deprecated. " : ""}${about || `${method.toUpperCase()} ${path}`}`, params, ...(body ? { body } : {}) });
    }
  }
  return { title: text(obj(doc.info)?.title, 80), base: baseOf(doc, from), actions, dropped };
}

function baseOf(doc: Obj, from: string): string {
  const at = new URL(from);
  let raw: string | undefined;
  const server = Array.isArray(doc.servers) ? obj(doc.servers[0]) : undefined;
  if (typeof server?.url === "string") {
    const vars = obj(server.variables);
    raw = server.url.replace(/\{([^}]+)\}/g, (_, k: string) => String(obj(vars?.[k])?.default ?? ""));
  } else if (typeof doc.swagger === "string") {
    const schemes = Array.isArray(doc.schemes) ? doc.schemes.filter((s) => s === "https" || s === "http") : [];
    const scheme = schemes.includes("https") ? "https" : (schemes[0] as string | undefined) ?? at.protocol.slice(0, -1);
    const path = typeof doc.basePath === "string" ? doc.basePath : "/";
    raw = typeof doc.host === "string" ? `${scheme}://${doc.host}${path}` : path;
  }
  const url = URL.canParse(raw ?? "/", from) ? new URL(raw ?? "/", from) : new URL("/", from);
  if (url.protocol !== "https:" && url.protocol !== "http:") return at.origin;
  return `${url.origin}${url.pathname}`.replace(/\/+$/, "");
}

// MARK: Als MCP-Server antworten

interface Tool { name: string; description: string; inputSchema: JSONValue; annotations: { readOnlyHint: boolean; openWorldHint: true } }
const tool = (name: string, description: string, read: boolean, properties: Record<string, JSONValue>, required: string[] = []): Tool =>
  ({ name, description, inputSchema: { type: "object", properties, ...(required.length ? { required } : {}) }, annotations: { readOnlyHint: read, openWorldHint: true } });

const actionSchema = (a: ApiAction): [Record<string, JSONValue>, string[]] => [
  { ...Object.fromEntries(a.params.map((p) => [p.key, p.schema])), ...(a.body ? { body: a.body.schema } : {}) },
  [...a.params.filter((p) => p.required).map((p) => p.key), ...(a.body?.required ? ["body"] : [])],
];

/** Die Werkzeuge eines Dienstes, wie Chat und Agenten sie sehen. */
export function serviceTools(s: ServiceSpec): Tool[] {
  const query: JSONValue = { type: "object", description: "Query parameters" };
  if (!s.actions.length) return [
    tool("read", "Read from this service with a GET request.", true, { path: { type: "string", description: "Path below the address of the service, for example /api/items" }, query }, ["path"]),
    ...(s.readOnly ? [] : [tool("send", "Change something in this service.", false, { method: { type: "string", enum: ["POST", "PUT", "PATCH", "DELETE"] }, path: { type: "string", description: "Path below the address of the service" }, query, body: { description: "JSON body" } }, ["method", "path"])]),
  ];
  const actions = s.readOnly ? s.actions.filter((a) => readsOnly(a.method)) : s.actions;
  if (actions.length <= MANY_ACTIONS) return actions.map((a) => tool(a.name, a.description, readsOnly(a.method), ...actionSchema(a)));
  const input: JSONValue = { type: "object", description: "Values for the action, as described by find_actions" };
  const action: JSONValue = { type: "string", description: "Name of the action from find_actions" };
  return [
    tool("find_actions", `Search the ${actions.length} actions of this service. Returns name, what it does and which values it needs. Use it before read_action${s.readOnly ? "" : " and change_action"}.`, true, { query: { type: "string", description: "A few English words, for example: list documents" } }, ["query"]),
    tool("read_action", "Run an action that only reads.", true, { action, input }, ["action"]),
    ...(s.readOnly ? [] : [tool("change_action", "Run an action that creates, changes or deletes something.", false, { action, input }, ["action"])]),
  ];
}

/** Passende Aktionen zu ein paar Wörtern: Treffer im Namen und Pfad zählen mehr als in der Beschreibung. */
export function findActions(actions: readonly ApiAction[], query: string, limit = 12): ApiAction[] {
  const words = query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1).map((w) => (w.length > 4 ? w.replace(/(ies|es|s)$/, "") : w));
  if (!words.length) return actions.slice(0, limit);
  return actions.map((a) => {
    const head = `${a.name.replace(/([a-z])([A-Z])/g, "$1 $2")} ${a.method} ${a.path}`.toLowerCase(), about = a.description.toLowerCase();
    return { a, score: words.reduce((n, w) => n + (head.includes(w) ? 3 : 0) + (about.includes(w) ? 1 : 0), 0) };
  }).filter((x) => x.score > 0).sort((x, y) => y.score - x.score).slice(0, limit).map((x) => x.a);
}

class BadInput extends Error {}

const plain = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : JSON.stringify(v));

function queryOf(pairs: Iterable<[string, unknown]>): string {
  const q = new URLSearchParams();
  for (const [k, v] of pairs) {
    if (v === undefined || v === null) continue;
    for (const one of Array.isArray(v) ? v : [v]) q.append(k, plain(one));
  }
  const s = q.toString();
  return s ? `?${s}` : "";
}

/** Freier Pfad vom Modell: bleibt unter der Adresse des Dienstes, ohne `..` und ohne anderen Rechner. */
export function safePath(path: string): string {
  const p = path.trim();
  if (!p.startsWith("/") || p.startsWith("//") || /[\\\s#\0]/.test(p)) throw new BadInput("The path must start with / and stay below the address of this service.");
  // Auch doppelt verpackt (`%252e`): manche Dienste entpacken zweimal.
  let open = p.split("?")[0]!;
  for (let i = 0; i < 3; i++) open = decodeURIComponentSafe(open);
  if (open.includes("\\") || open.split("/").some((s) => s === ".." || s === ".")) throw new BadInput("The path must start with / and stay below the address of this service.");
  return p;
}

/** Anfrage zu einer Aktion; wirft, wenn etwas fehlt. */
export function actionRequest(a: ApiAction, input: Obj): ServiceRequest {
  const missing = actionSchema(a)[1].filter((k) => input[k] === undefined || input[k] === null || input[k] === "");
  if (missing.length) throw new BadInput(`Missing: ${missing.join(", ")}.`);
  const headers: Record<string, string> = {}, query: [string, unknown][] = [];
  let path = a.path;
  for (const p of a.params) {
    const v = input[p.key];
    if (v === undefined || v === null) continue;
    if (p.in === "query") query.push([p.name, v]);
    else if (p.in === "header") headers[p.name] = plain(v).replace(/[\r\n]+/g, " ");
    else {
      const s = plain(v);
      if (s === "." || s === "..") throw new BadInput(`Check ${p.key}.`);
      path = path.split(`{${p.name}}`).join(encodeURIComponent(s));
    }
  }
  const body = input.body;
  if (a.body && body !== undefined) {
    headers["Content-Type"] = a.body.type === "form" ? "application/x-www-form-urlencoded" : "application/json";
    return { method: a.method, path: safePath(path) + queryOf(query), headers, body: a.body.type === "form" ? queryOf(Object.entries(obj(body) ?? {})).slice(1) : JSON.stringify(body) };
  }
  return { method: a.method, path: safePath(path) + queryOf(query), headers };
}

function free(name: string, input: Obj): ServiceRequest {
  const path = safePath(plain(input.path ?? ""));
  const q = queryOf(Object.entries(obj(input.query) ?? {}));
  const full = path + (q && path.includes("?") ? `&${q.slice(1)}` : q);
  if (name === "read") return { method: "GET", path: full };
  const method = plain(input.method ?? "").toUpperCase();
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(method)) throw new BadInput("Check the method.");
  return { method, path: full, ...(input.body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: typeof input.body === "string" ? input.body : JSON.stringify(input.body) }) };
}

type ToolAnswer = { content: { type: "text"; text: string }[]; isError?: true };
const say = (t: string, isError = false): ToolAnswer => ({ content: [{ type: "text", text: t }], ...(isError ? { isError: true as const } : {}) });

function shown(r: ServiceAnswer): ToolAnswer {
  if (r.status >= 300 && r.status < 400) return say(`The service answered with a redirect${r.location ? ` to ${r.location}` : ""}. Based does not follow it.`, true);
  const readable = !r.type || /json|text|xml|yaml|javascript|csv|urlencoded/i.test(r.type);
  const cut = r.cut || r.text.length > MAX_TEXT;
  const body = !r.text ? "" : readable ? r.text.slice(0, MAX_TEXT) + (cut ? "\n… The answer is longer. Ask for less, for example with a filter or a page size." : "") : `[${r.type.split(";")[0]}]`;
  if (r.status === 401 || r.status === 403) return say(`The service did not allow this (HTTP ${r.status}). The saved sign-in may lack the right.${body ? `\n${body.slice(0, 1000)}` : ""}`, true);
  if (r.status >= 400) return say(`HTTP ${r.status}${body ? `\n${body.slice(0, 4000)}` : ""}`, true);
  return say(body || `Done (HTTP ${r.status}).`);
}

async function callTool(s: ServiceSpec, name: string, input: Obj, request: (r: ServiceRequest) => Promise<ServiceAnswer>): Promise<ToolAnswer> {
  const def = serviceTools(s).find((t) => t.name === name);
  if (!def) return say(`Unknown action ${name}.`, true);
  const actions = s.readOnly ? s.actions.filter((a) => readsOnly(a.method)) : s.actions;
  try {
    if (!s.actions.length) return shown(await request(free(name, input)));
    if (actions.length <= MANY_ACTIONS) return shown(await request(actionRequest(actions.find((a) => a.name === name)!, input)));
    if (name === "find_actions") {
      const found = findActions(actions, plain(input.query ?? ""));
      if (!found.length) return say("Nothing found. Try other words.");
      return say(found.map((a) => {
        const [properties, required] = actionSchema(a);
        return JSON.stringify({ action: a.name, use: readsOnly(a.method) ? "read_action" : "change_action", what: a.description, input: { type: "object", properties, required } });
      }).join("\n").slice(0, MAX_TEXT));
    }
    const action = actions.find((a) => a.name === input.action);
    if (!action) return say("Unknown action. Look it up with find_actions.", true);
    // Der Weg entscheidet, ob gefragt wird: eine ändernde Aktion geht nie über das lesende Werkzeug.
    if (readsOnly(action.method) !== def.annotations.readOnlyHint) return say(`Use ${readsOnly(action.method) ? "read_action" : "change_action"} for this action.`, true);
    return shown(await request(actionRequest(action, obj(input.input) ?? {})));
  } catch (e) {
    if (e instanceof BadInput) return say(e.message, true);
    throw e;
  }
}

/** Antwort auf eine MCP-Nachricht; `undefined` = eine Mitteilung, auf die nichts folgt. */
export async function serviceReply(message: unknown, s: ServiceSpec, request: (r: ServiceRequest) => Promise<ServiceAnswer>): Promise<JSONValue | undefined> {
  const m = obj(message);
  if (!m || typeof m.method !== "string" || m.id === undefined) return undefined;
  const params = obj(m.params) ?? {}, id = m.id as JSONValue;
  const ok = (result: unknown): JSONValue => ({ jsonrpc: "2.0", id, result: result as JSONValue });
  switch (m.method) {
    case "initialize": return ok({ protocolVersion: typeof params.protocolVersion === "string" ? params.protocolVersion : "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: s.name, version: "1" } });
    case "ping": return ok({});
    case "tools/list": return ok({ tools: serviceTools(s) });
    case "tools/call": return ok(await callTool(s, String(params.name), obj(params.arguments) ?? {}, request));
    default: return { jsonrpc: "2.0", id, error: { code: -32601, message: "Not supported." } };
  }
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
  if (quote) throw new Error("A quotation mark is missing in the command.");
  if (cur || open) out.push(cur);
  return out;
}
