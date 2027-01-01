// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Einmal anmelden, überall nutzen: was am verbundenen Based-Server für alle Geräte und die Agenten dort liegt
// (apps/server/src/shared-accounts.ts, `/connections/v1`). Der Server gibt nie ein Geheimnis zurück; die App erfährt
// nur, was da ist, und lässt ihn die Anfragen stellen. Zuständig ist allein der Sync-Server des Arbeitsbereichs, nicht
// der lokale Server der Mac-App: nur dort sehen ihn die anderen Geräte.
import { addressOf, catalogEntry, type Connection } from "@based/brain";
import { deviceZone, withOperation } from "@based/brain/calendar";
import type { OAuthRecord, StaticClient } from "@based/brain/mcp";
import type { serverAuthorization } from "../mail/googleSignIn.js";
import { syncConfig } from "../shell/storage.js";

/** Was KI in Google Drive darf, wenn die Anmeldung am Server liegt (apps/server/src/google-drive.ts). */
export type DriveAccess = "off" | "read" | "edit";
type Server = { url: string; token: string };
export interface SharedConnection { id: string; url: string; auth: string; signIn: boolean; at: number; google?: { accountID: string; service: string }; access?: DriveAccess; own?: OwnInfo }
/** Eigener Dienst (apps/server/src/own-services.ts); welche Anmeldung er hat, nie ihr Inhalt. */
export interface OwnInfo { service: "mcp" | "api" | "program"; actions: number; signIn?: OwnSignIn["type"]; label?: string; network?: boolean; readOnly?: boolean; computer?: string; bridge?: boolean; online?: boolean }
export type OwnSignIn = { type: "none" } | { type: "token"; token: string } | { type: "header"; name: string; value: string } | { type: "basic"; user: string; password: string };
export type OwnRequest = { id?: string; url: string; signIn?: OwnSignIn; network: boolean } | { id?: string; program: { command: string; args: string[]; env?: Record<string, string> } };
/** Was beim Prüfen gefunden wurde. `described: false`: es gibt keine Liste von Aktionen, nur freie Anfragen. */
export interface OwnFound { ticket: string; service: OwnInfo["service"]; url: string; name: string; actions: { name: string; description: string; write: boolean }[]; total: number; described: boolean }
export interface SharedModel { kind: string; models: string[]; baseURL?: string }
export interface SharedCalendar { id: string; name: string; host: string; paused?: boolean }
/** Infomaniak kDrive am Server. `chat`: Chats lesen; `agents`: Agenten lesen und fragen vor jeder Änderung. */
export interface SharedKDrive { driveID: string; email: string; chat: boolean; agents: boolean; signIn: boolean }
export type SharedGrant =
  | { auth: "none" }
  | { auth: "token"; token: string; headerName?: string | undefined }
  | { auth: "oauth"; oauth: Pick<OAuthRecord, "tokens" | "client" | "redirect">; client?: StaticClient | undefined; scopes?: string[] | undefined }
  | { auth: "google"; accountID: string; service: string; key: string };

export interface SharedState {
  /** Der Server kann das (ein älterer oder ein Gastzugang nicht). */
  available: boolean;
  /** Dieses Gerät darf Anmeldungen dort ablegen (angemeldet oder mit dem Server-Token verbunden, nicht nur gekoppelt). */
  manage: boolean;
  /** Der Server kann Google Drive führen: Dateiansicht und Einstellung für KI. */
  drive: boolean;
  googleWorkspace?: boolean;
  appSignIns?: string[];
  /** kDrive am Server; `null`: er kann es, es liegt keines da; fehlt: ein älterer Server. */
  kdrive?: SharedKDrive | null | undefined;
  /** Eigene Dienste: darf dieses Gerät welche eintragen, startet der Server Programme, und wie heißt der Rechner? Fehlt bei älteren. */
  own?: { manage: boolean; programs: boolean; computer: string | null } | undefined;
  /** Es gibt einen Server, er antwortet gerade nicht. */
  unreachable: boolean;
  connections: SharedConnection[];
  models: SharedModel[];
  calendars: SharedCalendar[];
}

/** Der Based-Server hat eine Änderung abgelehnt. */
export class SharedRequestError extends Error {
  constructor(message: string, readonly status: number, /** Was beim Prüfen eines eigenen Diensts fehlt. */ readonly needs?: "network" | "signIn") { super(message); }
}

/** Anbieter, deren Schlüssel der Server verwenden kann (apps/server/src/shared-routes.ts). */
const SHARED_KINDS = ["anthropic", "openai", "google", "mistral", "deepseek", "openrouter", "compatible"];
const base = (url: string) => url.replace(/\/+$/, "");
const sameAddress = (a: string, b: string) => { try { return new URL(a).href === new URL(b).href; } catch { return false; } };
const hostname = (url: string) => { try { return new URL(url).hostname; } catch { return ""; } };
/** Ein Modellserver auf diesem Gerät ist für den Based-Server nicht erreichbar. */
export const shareableModel = (kind: string, baseURL: string): boolean =>
  SHARED_KINDS.includes(kind) && !["", "localhost", "127.0.0.1", "[::1]", "0.0.0.0"].includes(hostname(baseURL));
/** `drive`: kann der Server Google Drive führen? Ein älterer hätte keine Dateiansicht dafür. */
export const shareableConnection = (c: Pick<Connection, "data">, drive = false): boolean =>
  c.data.transport === "http" && !c.data.service && (drive || c.data.catalogID !== "google-drive") && /^https:\/\//i.test(c.data.url ?? "");

/** Meldung, wenn der Dienst hinter einer Verbindung ihre Anmeldung nicht mehr annimmt. */
export const SHARED_SIGN_IN = "Sign in again.";

const NONE: SharedState = { available: false, manage: false, drive: false, unreachable: false, connections: [], models: [], calendars: [] };
const FRESH_MS = 30_000;

// Das Formular öffnet das Fenster direkt beim Klick. Chat und Synchronisierung brauchen dafür keine Mail-Module.
export interface ServerSignIn { signal: AbortSignal; authorize: typeof serverAuthorization }

export class SharedAccountsClient {
  private state = NONE;
  private readonly listeners = new Set<() => void>();
  private asked = 0;
  private checkedAt = 0;
  private checkedFor = "";
  private running: Promise<void> | undefined;

  constructor(private readonly o: { server: () => Server | undefined; fetch?: typeof fetch; now?: () => number }) {}

  getState = (): SharedState => this.state;
  subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  /** Darf hier etwas Neues abgelegt werden? */
  canShare = (): boolean => this.state.available && this.state.manage;
  url = (): string | undefined => this.o.server()?.url;

  private set(next: SharedState) {
    if (JSON.stringify(next) === JSON.stringify(this.state)) return;
    this.state = next;
    for (const fn of this.listeners) fn();
  }
  private now() { return (this.o.now ?? Date.now)(); }
  private key() { const s = this.o.server(); return s ? `${s.url}\n${s.token}` : ""; }

  // Also cover requests started before the first inventory refresh. Keep a generation
  // so switching away and back cannot revive an earlier response.
  private activeKey = "";
  private generation = new AbortController();
  private currentGeneration() {
    const key = this.key();
    if (key !== this.activeKey) {
      const previous = this.generation;
      this.activeKey = key;
      this.generation = new AbortController();
      previous.abort();
    }
    return this.generation.signal;
  }

  /** A multi-step sign-in must not install the old account's bindings after a switch. */
  captureSession() {
    const generation = this.currentGeneration();
    return () => this.currentGeneration() === generation;
  }

  private async request(url: string, init: RequestInit) {
    const generation = this.currentGeneration();
    const signal = init.signal ? AbortSignal.any([generation, init.signal]) : generation;
    const response = await (this.o.fetch ?? fetch)(url, { ...init, signal, redirect: "error", cache: "no-store" });
    if (generation !== this.currentGeneration()) {
      void response.body?.cancel().catch(() => {});
      throw new Error("This connection has changed. Try again.");
    }
    return response;
  }

  private send(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
    const s = this.o.server();
    if (!s) return Promise.reject(new Error("Connect your Based server first (Settings → Sync & server)."));
    return this.request(`${base(s.url)}${path}`, {
      method, headers: { Authorization: `Bearer ${s.token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: signal ?? AbortSignal.timeout(20_000),
    });
  }

  /** Nachsehen, was am Server liegt. Ohne `force` höchstens alle 30 Sekunden. */
  refresh(force = false): Promise<void> {
    this.currentGeneration();
    if (this.key() !== this.checkedFor) { this.running = undefined; this.checkedAt = 0; if (this.checkedFor) this.set(NONE); }
    if (this.running) return this.running;
    if (!force && this.checkedAt && this.now() - this.checkedAt < FRESH_MS) return Promise.resolve();
    const run = this.check().finally(() => { if (this.running === run) this.running = undefined; });
    this.running = run;
    return run;
  }
  private async check() {
    const mine = ++this.asked, key = this.key();
    this.checkedFor = key;
    if (!key) return this.set(NONE);
    let next: SharedState;
    try {
      const r = await this.send("GET", "/connections/v1", undefined, AbortSignal.timeout(8000));
      if (r.ok) {
        const b = (await r.json()) as Partial<SharedState>;
        next = { available: true, manage: b.manage === true, drive: b.drive === true,
          ...(Array.isArray(b.appSignIns) ? { appSignIns: b.appSignIns.filter(id => !!catalogEntry(id)?.ownApp) } : {}), ...(typeof b.googleWorkspace === "boolean" ? { googleWorkspace: b.googleWorkspace } : {}), kdrive: b.kdrive, own: b.own, unreachable: false, connections: b.connections ?? [], models: b.models ?? [], calendars: b.calendars ?? [] };
      } else next = r.status >= 500 ? { ...this.state, unreachable: true } : NONE;
    } catch { next = { ...this.state, unreachable: true }; }
    if (mine !== this.asked || key !== this.key()) return;
    this.checkedAt = this.now();
    this.set(next);
  }

  private async change(method: string, path: string, body?: unknown): Promise<unknown> {
    let r: Response;
    try { r = await this.send(method, path, body); }
    catch { throw new Error("Your Based server could not be reached. Try again."); }
    const reply = (await r.json().catch(() => ({}))) as { error?: string };
    if (!r.ok) throw new SharedRequestError(reply.error ?? `Your Based server answered with an error (HTTP ${r.status}).`, r.status);
    await this.refreshNow();
    return reply;
  }
  /**
   * Entfernen. Was nicht mehr da ist, ist entfernt; ein 404 kann aber auch heißen, dass der Server den Weg nicht kennt
   * (älterer Server, Proxy davor). Dann zählt nur seine frische Liste, sonst gälte ein Zugang als weg, der noch da liegt.
   */
  private async drop(path: string, listed: (s: SharedState) => boolean): Promise<void> {
    try { await this.change("DELETE", path); }
    catch (e) {
      if (!(e instanceof SharedRequestError) || e.status !== 404) throw e;
      await this.refreshNow();
      if (!this.state.available || this.state.unreachable || listed(this.state)) throw new SharedRequestError("Your Based server could not remove this. Try again.", 404);
    }
  }
  private async refreshNow() { await this.running; await this.refresh(true); }

  // MARK: Verbindungen
  find(c: Pick<Connection, "id" | "data">): SharedConnection | undefined {
    return this.state.connections.find((x) => x.id === c.id && x.url === addressOf(c));
  }
  signInGoogle(prepare: () => Promise<{ id: string; service: string }[]>, login: ServerSignIn) {
    return this.signInTools(prepare, login);
  }
  async signInApp(service: string, prepare: () => Promise<string>, login: ServerSignIn) {
    const entry = catalogEntry(service);
    if (!entry?.ownApp || !this.state.appSignIns?.includes(service)) throw new Error("Check sign-in on your Based server.");
    return this.signInTools(async () => [{ id: await prepare(), service }], login,
      { service, name: entry.name, authorize: entry.ownApp.authorize });
  }
  private async signInTools(prepare: () => Promise<{ id: string; service: string }[]>, login: ServerSignIn,
    app?: { service: string; name: string; authorize: string }) {
    const provider = app?.name ?? "Google";
    const path = "/connections/v1/" + (app ? "apps/" + app.service : "google");
    const signal = AbortSignal.any([login.signal, this.currentGeneration()]);
    const server = this.o.server();
    if (!server || !this.canShare() || (!app && !this.state.googleWorkspace)) throw new Error(`Check ${provider} sign-in on your Based server.`);
    const active = this.captureSession();
    const check = () => {
      signal.throwIfAborted();
      if (!active()) throw new Error("Your Based account changed. Start again.");
    };
    const post = async <T>(path: string, body: object): Promise<T> => {
      check();
      const r = await this.send("POST", path, body, AbortSignal.any([signal, AbortSignal.timeout(35_000)]));
      const data = await r.json().catch(() => null) as (T & { error?: string }) | null;
      check();
      if (!r.ok || !data) throw new Error(data?.error || `Could not finish ${provider} sign-in. Try again.`);
      return data;
    };
    const answer = await login.authorize(server, signal, async redirect => {
      const tools = await prepare();
      return post<{ url: string; state: string }>(path + "/start", { tools, redirect });
    }, app);
    if (!answer) throw new Error(`${provider} sign-in canceled.`);
    await post(withOperation(path + "/finish"), answer);
    await this.refreshNow();
    check();
  }

  async notionProposals(id:string,key?:string):Promise<import("@based/brain/mcp").NotionProposal[]> {
    const r=await this.send("POST","/connections/v1/mcp/"+encodeURIComponent(id)+"/proposals",{key});
    if(!r.ok)throw new Error("Check the server for pending proposals.");
    return r.json();
  }
  putConnection = (id: string, url: string, grant: SharedGrant, access?: DriveAccess) => this.change("PUT", `/connections/v1/mcp/${encodeURIComponent(id)}`, { url, ...grant, ...(access ? { access } : {}) });
  setDriveAccess = (id: string, access: DriveAccess) => this.change("PUT", `/connections/v1/mcp/${encodeURIComponent(id)}/access`, { access });
  removeConnection = (id: string) => this.drop(`/connections/v1/mcp/${encodeURIComponent(id)}`, (s) => s.connections.some((c) => c.id === id));

  /**
   * `fetch` für den MCP-Client: schickt jede Nachricht über den Server. Gilt nur für den Server, von dem die Verbindung
   * stammt, und nur für ihre Adresse: nach einem Wechsel ginge sonst eine laufende Anfrage (mit Inhalt) an den neuen
   * Server oder an einen anderen Dienst mit derselben Kennung. Ein erneuertes Geräte-Token desselben Servers ist kein Wechsel.
   */
  fetchFor(c: Pick<Connection, "id" | "data">): typeof fetch {
    const id = c.id, bound = { id, data: { ...c.data } }, server = base(this.checkedFor.split("\n")[0]!);
    const original = this.find(bound);
    const check = () => {
      const current = this.find(bound);
      if (base(this.o.server()?.url ?? "") !== server || !original || !current || original.at !== current.at ||
        original.auth !== current.auth || original.google?.accountID !== current.google?.accountID || original.google?.service !== current.google?.service) {
        throw new Error("This connection has changed. Try again.");
      }
    };
    return async (url, init) => {
      if ((init?.method ?? "GET") !== "POST" || typeof init?.body !== "string") return new Response(null, { status: 405 });
      if (!sameAddress(url instanceof Request ? url.url : String(url), addressOf(bound) ?? "")) throw new Error("This connection has changed. Try again.");
      // Token gerade erneuert: die Liste kommt gleich wieder, vorher ist sie leer.
      if (this.key() !== this.checkedFor || (this.running && !this.state.available)) await this.refresh();
      check();
      const asked = this.key();
      const headers = new Headers(init.headers);
      const message = JSON.parse(init.body) as { method?: string }, relay = `/connections/v1/mcp/${encodeURIComponent(id)}/relay`;
      const r = await this.send("POST", message.method === "tools/call" ? withOperation(relay) : relay, {
        message, session: headers.get("mcp-session-id") ?? undefined, version: headers.get("mcp-protocol-version") ?? undefined,
      }, init.signal ?? undefined);
      check();
      if (!r.ok) {
        const reply = (await r.json().catch(() => ({}))) as { error?: string; signIn?: boolean };
        if (reply.signIn) {
          // Inzwischen gewechselt: die Antwort gilt nicht der Verbindung, die jetzt unter dieser Kennung steht.
          check();
          if (asked !== this.key()) throw new Error(SHARED_SIGN_IN);
          this.set({ ...this.state, connections: this.state.connections.map((c) => (c.id === id ? { ...c, signIn: true } : c)) });
          throw new Error(SHARED_SIGN_IN);
        }
        throw new Error(reply.error ?? `HTTP ${r.status}`);
      }
      const response = await unwrap(r);
      check();
      if (asked !== this.key()) throw new Error("This connection has changed. Try again.");
      return response;
    };
  }

  /** Eine Anfrage der Drive-Dateiansicht; `path` wie hinter `…/drive/v3/files`. */
  async driveFile(id: string, path: string, upload?: Blob): Promise<Response> {
    return unwrap(await this.file(`/connections/v1/mcp/${encodeURIComponent(id)}/files?path=${encodeURIComponent(path)}`, "Sign in to Google Drive again in Connections.", upload));
  }
  private async file(at: string, signIn: string, upload?: Blob): Promise<Response> {
    const s = this.o.server();
    if (!s) throw new Error("Connect your Based server first (Settings → Sync & server).");
    let r: Response;
    try {
      r = await this.request(base(s.url) + (upload ? withOperation(at) : at), {
        method: upload ? "POST" : "GET", headers: { Authorization: `Bearer ${s.token}`, ...(upload ? { "Content-Type": upload.type || "application/octet-stream" } : {}) },
        ...(upload ? { body: upload } : {}), signal: AbortSignal.timeout(120_000),
      });
    } catch { throw new Error("Your Based server could not be reached. Try again."); }
    if (r.ok) return r;
    const reply = (await r.json().catch(() => ({}))) as { error?: string; signIn?: boolean };
    throw new Error(reply.signIn ? signIn : reply.error ?? `HTTP ${r.status}`);
  }

  // MARK: Infomaniak kDrive
  putKDrive = (input: { driveID: string; email: string; password: string; chat: boolean }) => this.change("PUT", "/connections/v1/kdrive", input);
  setKDriveUse = (use: { chat?: boolean; agents?: boolean }) => this.change("PUT", "/connections/v1/kdrive/access", use);
  removeKDrive = () => this.change("DELETE", "/connections/v1/kdrive");
  kDriveFile = (kind: "list" | "file", path: string, upload?: Blob): Promise<Response> =>
    this.file(`/connections/v1/kdrive/${kind}?${kind === "list" ? "folder" : "path"}=${encodeURIComponent(path)}`, "kDrive no longer accepts the sign-in. Disconnect it and connect it again.", upload);

  // MARK: Eigene Dienste
  /** Nachsehen, was unter der Adresse läuft. Speichert nichts; ein Programm darf beim ersten Mal lange laden. */
  async checkOwn(input: OwnRequest, signal: AbortSignal): Promise<OwnFound> {
    let r: Response;
    try { r = await this.send("POST", "/connections/v1/own/check", input, AbortSignal.any([signal, AbortSignal.timeout(120_000)])); }
    catch (e) { if (signal.aborted) throw e; throw new Error("Your Based server could not be reached. Try again."); }
    const reply = (await r.json().catch(() => ({}))) as OwnFound & { error?: string; needs?: "network" | "signIn" };
    if (!r.ok) throw new SharedRequestError(reply.error ?? `Your Based server answered with an error (HTTP ${r.status}).`, r.status, reply.needs);
    return reply;
  }
  putOwn = (id: string, input: { ticket: string; readOnly?: boolean; bridge?: string }) => this.change("PUT", `/connections/v1/own/${encodeURIComponent(id)}`, input);
  putBridge = (id: string, input: { url: string; key: string; computer: string; service: OwnInfo["service"]; actions: number; readOnly?: boolean }) => this.change("PUT", `/connections/v1/own/${encodeURIComponent(id)}/bridge`, input);

  // MARK: API-Schlüssel
  model(kind: string): SharedModel | undefined { return this.state.models.find((m) => m.kind === kind); }
  putModel = (kind: string, input: { key?: string | undefined; baseURL?: string | undefined; models: string[] }) => this.change("PUT", `/connections/v1/models/${kind}`, input);
  removeModel = (kind: string) => this.drop(`/connections/v1/models/${kind}`, (s) => s.models.some((m) => m.kind === kind));

  // MARK: Kalender-Links
  putCalendar = (id: string, input: { name: string; url?: string | undefined; paused?: boolean | undefined }) => this.change("PUT", `/connections/v1/calendars/${encodeURIComponent(id)}`, { ...input, zone: deviceZone() });
  removeCalendar = (id: string) => this.drop(`/connections/v1/calendars/${encodeURIComponent(id)}`, (s) => s.calendars.some((c) => c.id === id));
  async fetchCalendar(id: string): Promise<string> {
    const r = await this.send("POST", "/local/calendar/fetch", { id }, AbortSignal.timeout(30_000));
    if (r.ok) return r.text();
    const reply = (await r.json().catch(() => ({}))) as { error?: string };
    throw new Error(`The calendar could not be loaded: ${reply.error ?? `HTTP ${r.status}`}.`);
  }
}

/** Antwort des Servers: erste Zeile Status und Kopfzeilen der Gegenseite, danach ihr Körper als Strom. */
async function unwrap(r: Response): Promise<Response> {
  const reader = r.body?.getReader();
  if (!reader) throw new Error("Empty answer from the server.");
  let head = new Uint8Array();
  for (;;) {
    const { done, value } = await reader.read();
    if (value) { const next = new Uint8Array(head.length + value.length); next.set(head); next.set(value, head.length); head = next; }
    const cut = head.indexOf(10);
    if (cut >= 0) {
      const info = JSON.parse(new TextDecoder().decode(head.subarray(0, cut))) as { status: number; type?: string; session?: string; retryAfter?: string };
      const rest = head.slice(cut + 1);
      const headers = new Headers({ ...(info.retryAfter ? {"Retry-After":info.retryAfter} : {}), ...(info.type ? { "Content-Type": info.type } : {}), ...(info.session ? { "mcp-session-id": info.session } : {}) });
      if ([204, 205, 304].includes(info.status)) { void reader.cancel(); return new Response(null, { status: info.status, headers }); }
      const body = new ReadableStream<Uint8Array>({
        start: (c) => { if (rest.length) c.enqueue(rest); },
        pull: async (c) => { const next = await reader.read(); if (next.done) c.close(); else c.enqueue(next.value); },
        cancel: (reason) => reader.cancel(reason),
      });
      return new Response(body, { status: info.status, headers });
    }
    if (done || head.length > 10_000) throw new Error("Unexpected answer from the server.");
  }
}

let shared: SharedAccountsClient | undefined;
/** Der eine Zugang dieser App; fragt neu, wenn der Server wechselt oder das Fenster wieder vorn ist. */
export function sharedAccounts(): SharedAccountsClient {
  if (shared) return shared;
  const client = new SharedAccountsClient({ server: () => { const c = syncConfig.get(); return c?.url ? { url: c.url, token: c.token } : undefined; } });
  shared = client;
  syncConfig.subscribe(() => void client.refresh(true));
  for (const event of ["focus", "online"]) globalThis.addEventListener?.(event, () => void client.refresh());
  void client.refresh();
  return client;
}
