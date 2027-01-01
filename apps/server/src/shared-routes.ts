// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Routen zu shared-accounts.ts, nur für den Besitzer. Ablegen und Ersetzen dürfen das Haupt-Token und angemeldete
// Geräte; nur gekoppelte Geräte nutzen, was da ist. Keine Antwort enthält ein Geheimnis.
//   GET    /connections/v1                 was am Server liegt
//   PUT    /connections/v1/mcp/:id         Anmeldung einer Verbindung ablegen
//   DELETE /connections/v1/mcp/:id
//   POST   /connections/v1/mcp/:id/relay   eine MCP-Nachricht durchreichen
//   PUT    /connections/v1/mcp/:id/access  nur Google Drive: was KI darf (off, read, edit)
//   GET    /connections/v1/mcp/:id/files   nur Google Drive: Anfrage der Dateiansicht (`path`), google-drive.ts
//   POST   /connections/v1/mcp/:id/files   Datei hochladen
//   PUT    /connections/v1/models/:kind    API-Schlüssel ablegen
//   PUT    /connections/v1/calendars/:id   Kalender-Link ablegen
//   PUT    /connections/v1/kdrive          Infomaniak kDrive ablegen (wird vorher geprüft)
//   DELETE /connections/v1/kdrive
//   PUT    /connections/v1/kdrive/access   ob Chats lesen und Agenten arbeiten dürfen
//   GET    /connections/v1/kdrive/list     Ordner für die Dateiansicht (`folder`)
//   GET    /connections/v1/kdrive/file     eine Datei (`path`); POST legt eine neue ab, ersetzt nie
//   POST   /connections/v1/own/check       eigenen Dienst prüfen (own-services.ts); legt noch nichts ab
//   PUT    /connections/v1/own/:id         das Geprüfte ablegen
//   PUT    /connections/v1/own/:id/bridge  der Dienst läuft auf einem Mac (bridge.ts)
//   POST   /connections/v1/bridge/poll     der Mac holt Aufrufe ab; /answer bringt die Antwort
//   PUT    /local/bridge                  nur Server der Mac-App: für diesen Based-Server Aufrufe abholen; GET, DELETE
// Eigene Dienste darf nur der Besitzer eintragen, kein Admin: sie öffnen eine Adresse in seinem Netz.
import { ConnectionLogin, configuredApp, connectionStart, connectionFinish, registeredApps } from "./google-workspace-login.js";
import { configuredClient } from "./mail/gmail.js";
import { listConnections } from "@based/brain";
import { zoneKnown } from "@based/brain/calendar";
import { DEFAULT_MAX_ASSET_BYTES, type WorkspaceStore } from "@based/core";
import type { ServerResponse } from "node:http";
import { z } from "zod";
import { error, json, type Caller, type Router, type RouteResult } from "./router.js";
import { DRIVE_ACCESS } from "./google-drive.js";
import { KDriveError, kDrivePath } from "./kdrive.js";
import { BRIDGE_BYTES, BridgeWorker } from "./bridge.js";
import { computerName, SharedAccountError, type SharedAccounts } from "./shared-accounts.js";

const RELAY_BYTES = 8 << 20;
/** Wie die größte Datei der App (DEFAULT_MAX_ASSET_BYTES), plus Rahmen des Uploads. */
const FILE_BYTES = DEFAULT_MAX_ASSET_BYTES + 65_536;
const ID = /^[A-Za-z0-9_-]{1,100}$/;
/** Anbieter, deren Schlüssel der Server verwenden kann (agent-engine.ts). */
export const SHARED_MODEL_KINDS = ["anthropic", "openai", "google", "mistral", "deepseek", "openrouter", "compatible"] as const;

const short = z.string().trim().min(1).max(500);
const secret = z.string().trim().min(1).max(20_000);
const url = z.string().trim().min(1).max(4000);
const connectionBody = z.discriminatedUnion("auth", [
  z.object({ auth: z.literal("token"), url, token: secret, headerName: z.string().trim().regex(/^[A-Za-z0-9-]{1,100}$/).optional() }),
  z.object({
    auth: z.literal("oauth"), url, scopes: z.array(short).max(50).optional(),
    client: z.object({ client_id: short, client_secret: short.optional() }).optional(),
    oauth: z.object({ tokens: z.looseObject({ access_token: secret, token_type: short }), client: z.looseObject({ client_id: short }).optional(), redirect: url.optional() }),
  }),
  z.object({ auth: z.literal("none"), url }),
  z.object({ auth: z.literal("google"), url, accountID: short, service: short, key: secret }),
]);
const accessField = z.object({ access: z.enum(DRIVE_ACCESS).optional() });
const accessBody = z.object({ access: z.enum(DRIVE_ACCESS) });
const modelBody = z.object({ key: secret.optional(), baseURL: url.optional(), models: z.array(short).max(200) });
const calendarBody = z.object({ name: short, url: url.optional(), paused: z.boolean().optional(), zone: z.string().max(100).refine(zoneKnown).optional() });
const kDriveBody = z.object({ driveID: z.string().trim().regex(/^\d{1,25}$/), email: z.string().trim().max(320).regex(/^[^\s:@]+@[^\s:@]+$/), password: z.string().min(1).max(1000), chat: z.boolean().optional(), agents: z.boolean().optional() });
const kDriveUse = z.object({ chat: z.boolean().optional(), agents: z.boolean().optional() });
const shownName = z.string().trim().min(1).max(100);
const signIn = z.discriminatedUnion("type", [
  z.object({ type: z.literal("none") }),
  z.object({ type: z.literal("token"), token: secret }),
  z.object({ type: z.literal("header"), name: z.string().trim().regex(/^[A-Za-z0-9-]{1,100}$/), value: secret.regex(/^[^\r\n]+$/) }),
  z.object({ type: z.literal("basic"), user: short.regex(/^[^:]+$/), password: z.string().max(20_000) }),
]);
const connectionID = z.string().regex(ID);
const ownCheck = z.union([
  z.object({ id: connectionID.optional(), url, signIn: signIn.optional(), network: z.boolean().default(false) }),
  z.object({ id: connectionID.optional(), program: z.object({ command: short, args: z.array(z.string().max(2000)).max(50), env: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,99}$/), z.string().max(20_000)).optional() }) }),
]);
const bridgeKey = z.string().regex(/^[A-Za-z0-9_-]{40,100}$/);
const ownBody = z.object({ ticket: z.uuid(), readOnly: z.boolean().optional(), bridge: bridgeKey.optional() });
const bridgeBody = z.object({ url, key: bridgeKey, computer: shownName, service: z.enum(["mcp", "api", "program"]), actions: z.number().int().min(0).max(100_000), readOnly: z.boolean().optional() });
const answerBody = z.object({ key: bridgeKey, call: z.uuid(), status: z.number().int().min(200).max(599), type: short.optional(), session: short.optional(), body: z.string().optional(), error: z.string().max(2000).optional(), signIn: z.boolean().optional() });
const relayBody = z.object({ message: z.unknown(), session: short.optional(), version: short.optional() });

/** Liest einen Ereignisstrom mit und sagt, wann die Antworten auf `message` (JSON-RPC, einzeln oder als Liste) da sind. */
function answerIn(message: unknown): ((chunk: Uint8Array) => boolean) | undefined {
  const open = new Set<unknown>((Array.isArray(message) ? message : [message]).flatMap((m: unknown) => { const { id, method } = (m ?? {}) as { id?: unknown; method?: unknown }; return method !== undefined && id !== undefined ? [id] : []; }));
  if (!open.size) return undefined;
  const text = new TextDecoder();
  let line = "", data: string[] = [];
  return (chunk) => {
    const lines = (line + text.decode(chunk, { stream: true })).split(/\r?\n/);
    line = lines.pop()!;
    for (const l of lines) {
      if (l.startsWith("data:")) { data.push(l.slice(5)); continue; }
      if (l || !data.length) continue;
      try {
        const said: unknown = JSON.parse(data.join("\n"));
        for (const m of (Array.isArray(said) ? said : [said]) as ({ id?: unknown; method?: unknown } | null)[]) if (m && m.method === undefined) open.delete(m.id);
      } catch { /* kein JSON: gehört nicht dazu */ }
      data = [];
    }
    return !open.size;
  };
}

/** Die Antwort der Gegenseite an die App weitergeben. `keep`: gesammelt statt Stück für Stück, damit once.ts sie behalten kann. */
async function pass(reply: Response, limit: number, res: ServerResponse, signal: AbortSignal, keep = false, message?: unknown): Promise<RouteResult> {
  // Status und Kopfzeilen der Gegenseite stehen in einer ersten Zeile, der Rest ist ihr Körper: so bleiben ihre
  // Fehler von denen dieses Servers unterscheidbar, und ein Browser braucht keine weiteren CORS-Freigaben.
  const head = { status: reply.status, retryAfter: reply.headers.get("retry-after") ?? undefined, type: reply.headers.get("content-type") ?? undefined, session: reply.headers.get("mcp-session-id") ?? undefined };
  if (keep) {
    const parts: Uint8Array[] = [Buffer.from(JSON.stringify(head) + "\n")];
    // Manche Gegenseiten lassen den Ereignisstrom nach der Antwort offen: Mit ihr ist die Sammlung fertig.
    const answered = /^text\/event-stream\b/i.test(head.type ?? "") ? answerIn(message) : undefined;
    let bytes = 0;
    if (reply.body) for await (const chunk of reply.body as unknown as AsyncIterable<Uint8Array>) {
      if ((bytes += chunk.byteLength) > limit) throw new Error("The answer is too large.");
      parts.push(chunk);
      if (answered?.(chunk)) break;
    }
    return { status: 200, body: Buffer.concat(parts), headers: { "Content-Type": "application/octet-stream", "Cache-Control": "no-store" } };
  }
  res.writeHead(200, { "Content-Type": "application/octet-stream", "Cache-Control": "no-store" });
  res.write(JSON.stringify(head) + "\n");
  let size = 0;
  try {
    if (reply.body) for await (const chunk of reply.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength;
      if (size > limit) { res.destroy(); return undefined; }
      if (!res.write(chunk)) await new Promise<void>((next) => { res.once("drain", next); res.once("close", next); });
      if (signal.aborted) return undefined;
    }
    res.end();
  } catch { res.destroy(); }
  return undefined;
}

export function registerSharedAccounts(router: Router, shared: SharedAccounts, store: WorkspaceStore, manage: (caller: Caller<unknown> | undefined) => boolean, owner: (caller: Caller<unknown> | undefined) => boolean,
  googleClient = configuredClient, googleFetch?: typeof fetch) {
  const google = new ConnectionLogin(shared, googleClient, googleFetch);
  const apps = registeredApps.map(entry => ({
    id: entry.id, login: new ConnectionLogin(shared, () => configuredApp(entry), shared.requestAppToken, entry),
  }));
  const guarded = (f: () => RouteResult | Promise<RouteResult>) => async (): Promise<RouteResult> => {
    try { return await f(); }
    catch (e) {
      if (e instanceof KDriveError) return error(e.message, e.status >= 400 && e.status < 500 ? e.status : 502);
      if (e instanceof SharedAccountError) return { status: e.status, json: { error: e.message, ...(e.signIn ? { signIn: true } : {}), ...(e.needs ? { needs: e.needs } : {}) } };
      throw e;
    }
  };
  const parse = <T>(schema: z.ZodType<T>, body: Buffer): T => {
    let raw: unknown;
    try { raw = JSON.parse(body.toString("utf8")); } catch { throw new SharedAccountError("Expected JSON.", 400); }
    const r = schema.safeParse(raw);
    // Nur das Feld nennen, nie den Wert.
    if (!r.success) throw new SharedAccountError(`Check ${r.error.issues[0]?.path.join(".") || "the request"}.`, 400);
    return r.data;
  };
  const denied = () => error("Sign in to your Based account on this device to share connections.", 403);
  const notion = (url: string) => URL.canParse(url) && new URL(url).hostname === "mcp.notion.com";
  const isNotion = (id: string) => shared.connections().some(c => c.id === id && notion(c.url));
  const removed = (ok: boolean) => (ok ? json({ ok: true }) : error("Nothing to remove.", 404));

  router.add("GET", "/connections/v1", ({ caller }) => {
    shared.prune(new Set(listConnections(store).map((c) => c.id)));
    // `drive`: dieser Server kann Google Drive führen (Dateiansicht und Einstellung für KI).
    // `kdrive`: `null` heißt, dieser Server kann es, es liegt aber keine Anmeldung da.
    const appSignIns = owner(caller) ? apps.filter(a => a.login.configured()).map(a => a.id) : [];
    return json({ appSignIns, googleWorkspace: owner(caller) && google.configured(), kdrive: shared.kDrive() ?? null, drive: true, manage: manage(caller), own: { manage: owner(caller), programs: shared.canRunPrograms, computer: shared.canRunPrograms ? computerName() : null }, connections: shared.connections().filter(row => owner(caller) || !notion(row.url)), models: shared.models(), calendars: shared.calendars() });
  });

  const registerLogin = (path: string, login: ConnectionLogin) => {
    router.add("POST", path + "/start", ({ caller, body }) => guarded(() => {
      if (caller?.kind !== "owner" || !owner(caller)) return denied();
      return json(login.start(parse(connectionStart, body), caller.device));
    })(), { bodyLimit: 8192 });
    router.add("POST", path + "/finish", ({ caller, body, req, signal }) => guarded(async () => {
      if (caller?.kind !== "owner" || !owner(caller)) return denied();
      return json(await login.finish(parse(connectionFinish, body), caller.device, () => {
        const active = router.callerOf(req);
        return active?.kind === "owner" && active.device === caller.device && owner(active);
      }, signal));
    })(), { bodyLimit: 8192, once: { unsure: "Check Connections before signing in again." } });
  };
  registerLogin("/connections/v1/google", google);
  for (const { id, login } of apps) registerLogin("/connections/v1/apps/" + id, login);

  router.add("PUT", "/connections/v1/mcp/:id", ({ caller, params, body }) => guarded(() => {
    if (!manage(caller)) return denied();
    if (!ID.test(params.id!)) return error("Check the connection.", 400);
    const { url: address, ...grant } = parse(connectionBody, body);
    if ((notion(address) || isNotion(params.id!)) && !owner(caller)) return denied();
    return json(shared.putConnection(params.id!, address, grant as Parameters<SharedAccounts["putConnection"]>[2], parse(accessField, body).access));
  })());
  router.add("PUT", "/connections/v1/mcp/:id/access", ({ caller, params, body }) => guarded(() =>
    (manage(caller) ? json(shared.setDriveAccess(params.id!, parse(accessBody, body).access)) : denied()))());

  const ownerOnly = () => error("Only the owner of this Based server can add their own services, on a signed-in device.", 403);
  router.add("POST", "/connections/v1/own/check", ({ caller, body, signal }) => guarded(async () => (owner(caller) ? json(await shared.checkOwn(parse(ownCheck, body), signal)) : ownerOnly()))());
  router.add("PUT", "/connections/v1/own/:id", ({ caller, params, body }) => guarded(() => {
    if (!owner(caller)) return ownerOnly();
    if (!ID.test(params.id!)) return error("Check the connection.", 400);
    return json(shared.putOwn(params.id!, parse(ownBody, body)));
  })());
  router.add("PUT", "/connections/v1/own/:id/bridge", ({ caller, params, body }) => guarded(() => {
    if (!owner(caller)) return ownerOnly();
    if (!ID.test(params.id!)) return error("Check the connection.", 400);
    const input = parse(bridgeBody, body);
    if (!/^(https?:|program:)/.test(input.url)) return error("Check url.", 400);
    return json(shared.putBridge(params.id!, input));
  })());
  router.add("POST", "/connections/v1/bridge/poll", ({ caller, body, signal }) => guarded(async () => {
    if (!owner(caller)) return ownerOnly();
    const { key } = parse(z.object({ key: bridgeKey }), body);
    if (!shared.knowsBridge(key)) return error("No service uses this computer.", 410);
    return json({ calls: await shared.bridge.poll(key, signal) });
  })(), { bodyLimit: 1024 });
  router.add("POST", "/connections/v1/bridge/answer", ({ caller, body }) => guarded(() => {
    if (!owner(caller)) return ownerOnly();
    const { key, ...answer } = parse(answerBody, body);
    return shared.bridge.answer(key, answer) ? json({ ok: true }) : error("Nobody waits for this answer.", 404);
  })(), { bodyLimit: BRIDGE_BYTES * 2 });
  // Am Mac: die App sagt nach jedem Start, für welchen Based-Server dieser Rechner seine Dienste bereithält.
  if (shared.canRunPrograms) {
    const worker = new BridgeWorker(shared);
    shared.onClose(() => worker.stop());
    router.add("PUT", "/local/bridge", ({ caller, body }) => guarded(() => {
      if (!owner(caller)) return ownerOnly();
      const target = parse(z.object({ url: url.regex(/^https?:\/\//i), token: secret, key: bridgeKey }), body);
      worker.start(target);
      return json(worker.status());
    })());
    router.add("GET", "/local/bridge", () => json(worker.status()));
    router.add("DELETE", "/local/bridge", ({ caller }) => { if (!owner(caller)) return ownerOnly(); worker.stop(); return json(worker.status()); });
  }
  router.add("DELETE", "/connections/v1/mcp/:id", ({ params, caller }) => !manage(caller) || (isNotion(params.id!) && !owner(caller)) ? denied() : removed(shared.removeConnection(params.id!)));

  router.add("POST","/connections/v1/mcp/:id/proposals",({params,body,caller})=>guarded(()=>{
    if (!owner(caller) || !isNotion(params.id!)) return denied();
    const {key}=parse(z.object({key:z.string().uuid().optional()}),body);
    return json(shared.notionProposals(params.id!,key));
  })(),{bodyLimit:1024});
  router.add("POST", "/connections/v1/mcp/:id/relay", ({ params, body, signal, res, caller, once }) => guarded(async () => {
    const row = shared.connections().find((c) => c.id === params.id);
    if (!row) return error("This connection is not on the server.", 404);
    if (notion(row.url) && !owner(caller)) return denied();
    const { message, session, version } = parse(relayBody, body);
    let reply: Response;
    try {
      reply = await shared.fetchFor(row.id)(row.url, {
        method: "POST", body: JSON.stringify(message), signal,
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(session ? { "mcp-session-id": session } : {}), ...(version ? { "mcp-protocol-version": version } : {}) },
      });
    } catch (e) {
      if (e instanceof SharedAccountError || signal.aborted) throw e;
      return error("The server of this connection could not be reached. Try again.", 502);
    }
    return pass(reply, RELAY_BYTES, res, signal, once, message);
  })(), { bodyLimit: RELAY_BYTES, once: { unsure: "It may already have happened. Check there before you try again." } });

  const driveFile: Parameters<Router["add"]>[2] = ({ params, url, req, body, signal, res, once }) => guarded(async () => {
    const upload = req.method === "POST" ? { body, type: String(req.headers["content-type"] ?? "") } : undefined;
    if (upload && !/^multipart\/related; boundary=[A-Za-z0-9_-]{1,100}$/.test(upload.type)) return error("Check the file.", 400);
    let reply: Response;
    try { reply = await shared.driveFile(params.id!, url.searchParams.get("path") ?? "", signal, upload); }
    catch (e) {
      if (e instanceof SharedAccountError || signal.aborted) throw e;
      return error("Google Drive could not be reached. Try again.", 502);
    }
    return pass(reply, FILE_BYTES, res, signal, once);
  })();
  router.add("GET", "/connections/v1/mcp/:id/files", driveFile);
  router.add("POST", "/connections/v1/mcp/:id/files", driveFile, { bodyLimit: FILE_BYTES, once: { unsure: "The file may already be in Google Drive. Check there before you try again." } });

  router.add("PUT", "/connections/v1/models/:kind", ({ caller, params, body }) => guarded(() => {
    if (!manage(caller)) return denied();
    if (!(SHARED_MODEL_KINDS as readonly string[]).includes(params.kind!)) return error("This provider can't be used on the server.", 400);
    const input = parse(modelBody, body);
    if (input.baseURL && !/^https?:\/\//i.test(input.baseURL)) return error("Check the address.", 400);
    if (params.kind === "compatible" && !input.baseURL) return error("Enter the address of the server.", 400);
    return json(shared.putModel(params.kind!, input));
  })());
  router.add("DELETE", "/connections/v1/models/:kind", ({ params, caller }) => manage(caller) ? removed(shared.removeModel(params.kind!)) : denied());

  router.add("PUT", "/connections/v1/calendars/:id", ({ caller, params, body }) => guarded(() => {
    if (!manage(caller)) return denied();
    if (!ID.test(params.id!)) return error("Check the calendar.", 400);
    return json(shared.putCalendar(params.id!, parse(calendarBody, body)));
  })());
  router.add("DELETE", "/connections/v1/calendars/:id", ({ params, caller }) => manage(caller) ? removed(shared.removeCalendar(params.id!)) : denied());

  router.add("PUT", "/connections/v1/kdrive", ({ caller, body, signal }) => guarded(async () => {
    if (!manage(caller)) return denied();
    const { chat = false, agents = false, ...login } = parse(kDriveBody, body);
    return json(await shared.putKDrive(login, { chat, agents }, signal));
  })());
  router.add("PUT", "/connections/v1/kdrive/access", ({ caller, body }) => guarded(() => (manage(caller) ? json(shared.setKDriveUse(parse(kDriveUse, body))) : denied()))());
  router.add("DELETE", "/connections/v1/kdrive", ({ caller }) => manage(caller) ? removed(shared.removeKDrive()) : denied());
  const drivePath = (value: string | null, root = false) => { try { return kDrivePath(value ?? "", root); } catch { throw new SharedAccountError("Choose a valid folder or file.", 400); } };
  router.add("GET", "/connections/v1/kdrive/list", ({ url, signal }) => guarded(async () => {
    const folder = drivePath(url.searchParams.get("folder"), true);
    return json({ entries: await shared.withKDrive((drive) => drive.list(folder, signal)) });
  })());
  router.add("GET", "/connections/v1/kdrive/file", ({ url, signal, res }) => guarded(async () => {
    const path = drivePath(url.searchParams.get("path"));
    const file = await shared.withKDrive((drive) => drive.read(path, undefined, signal));
    // Nie als Seite dieses Servers: die Datei kann von anderen stammen.
    res.writeHead(200, { "Content-Type": "application/octet-stream", "X-Content-Type-Options": "nosniff", "Content-Disposition": "attachment", "Cache-Control": "no-store", "Content-Length": file.bytes.length });
    res.end(file.bytes);
    return undefined;
  })());
  router.add("POST", "/connections/v1/kdrive/file", ({ url, body, signal }) => guarded(async () => {
    const path = drivePath(url.searchParams.get("path"));
    await shared.withKDrive((drive) => drive.create(path, body, "application/octet-stream", signal));
    return json({ id: path });
  })(), { bodyLimit: FILE_BYTES });
}
