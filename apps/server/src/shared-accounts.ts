// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Einmal anmelden, überall nutzen (Elijá, 12.12. und 22.12.2026: „Ein Konto soll möglichst überall in Based gelten“).
// Bisher lag jede Anmeldung einer Verbindung nur auf dem Gerät, an dem sie gemacht wurde: das Handy fragte neu, und
// Agenten am Server hatten gar keine. Hier liegen sie einmal am Server, versiegelt mit AES-256-GCM in
// `<db>.connections.json` (Schlüssel `<db>.connections.key`, wie bei Mail und Kalender):
//  - Verbindungen mit MCP-Servern (Token oder Anmeldung im Browser). Der Server erneuert die Anmeldung und reicht
//    Anfragen der Geräte durch; ein Token verlässt ihn nie wieder. Die Verbindung selbst (Name, Freigabe für Agenten)
//    bleibt der Record im Arbeitsbereich.
//  - API-Schlüssel von KI-Anbietern, wenn der Mensch das am Formular so gewählt hat.
//  - Links abonnierter Kalender (die Adresse ist dort das Geheimnis).
//  - Passwörter, Schlüssel und Tokens, die ein Agent benutzen, aber nie sehen darf (secrets.ts).
//  - Infomaniak kDrive (Kennung und Anwendungspasswort, kdrive.ts).
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { KEY_NEEDS_HTTPS, keyNeedsHttps, type Connection } from "@based/brain";
import { bindNotionQueue, type NotionProposal, BasedOAuthProvider, oauthRefFor, renewSignIn, SignInRequired, type OAuthRecord, type StaticClient } from "@based/brain/mcp";
import { MailError } from "@based/brain/mail";
import { DRIVE_MCP_URL, driveFileURL, driveRequest, type DriveAccess, type DriveUpload } from "./google-drive.js";
import { KDriveClient, KDriveError, type KDriveLogin } from "./kdrive.js";
import { MailVault } from "./mail/store.js";
import { SecretStore, type AskRow, type SecretRow } from "./secrets.js";
import { Vaults, type VaultRow } from "./vaults.js";

/** Nach so langer Zeit ohne Record im Arbeitsbereich wird die Anmeldung dazu vergessen. */
const ORPHAN_MS = 7 * 86_400_000;
const CALL_TIMEOUT_MS = 120_000;

/** Was zu einer Verbindung geheim ist. `google`: die Anmeldung liegt schon beim Gmail-Konto, hier steht nur der Verweis. */
export type ConnectionGrant =
  | { auth: "none" }
  | { auth: "token"; token: string; headerName?: string | undefined }
  | { auth: "oauth"; oauth: OAuthRecord; client?: StaticClient | undefined; scopes?: string[] | undefined }
  | { auth: "google"; accountID: string; service: string; key: string };

interface ConnectionRow { google?: { accountID: string; service: string }; id: string; url: string; auth: ConnectionGrant["auth"]; sealed: string; savedAt: number; signIn?: true; missingSince?: number; access?: DriveAccess }
interface ModelRow { kind: string; baseURL?: string; models: string[]; sealed: string; savedAt: number }
interface CalendarRow { id: string; name: string; host: string; zone?: string; paused?: true; sealed: string; savedAt: number }
interface KDriveRow { driveID: string; email: string; sealed: string; savedAt: number; signIn?: true; chat?: true; agents?: true }
/** `kdrive` fehlt in Dateien vor dem 26.12.2026, `secrets`, `secretAsks` und `vaults` vor dem 28.12.2026. */
interface FileData { v: 1; connections: ConnectionRow[]; models: ModelRow[]; calendars: CalendarRow[]; kdrive?: KDriveRow; secrets?: SecretRow[]; secretAsks?: AskRow[]; vaults?: VaultRow[] }

export interface SharedConnectionInfo {
  id: string; url: string; auth: ConnectionGrant["auth"];
  /** Der Dienst nimmt die Anmeldung nicht mehr an. */
  signIn: boolean;
  /** Wann abgelegt (ms): ein anderer Wert heißt neu verbinden. */
  at: number;
  /** Bei `google`: für welches Gmail-Konto und welchen Dienst. */
  google?: { accountID: string; service: string };
  /** Nur Google Drive: was KI dort darf, auf jedem Gerät und am Server. */
  access?: DriveAccess;
}
export interface SharedModelInfo { kind: string; baseURL?: string; models: string[] }
/** `zone`: Zeitzone des Geräts, das den Link abgelegt hat; ohne Angabe unbekannt. */
export interface SharedCalendarInfo { id: string; name: string; host: string; zone?: string; paused?: true }

/** `chat`: Chats dürfen lesen. `agents`: Agenten dürfen lesen und nach Zustimmung anlegen und ändern. */
export interface SharedKDriveInfo { driveID: string; email: string; chat: boolean; agents: boolean; signIn: boolean }

/** Anfrage an ein Google-Workspace-Werkzeug über das Gmail-Konto (MailService.workspaceTool). */
export type GoogleRelay = (input: { accountID: string; service: string; key: string; message: unknown; session?: string | undefined; version?: string | undefined }, signal: AbortSignal) =>
  Promise<{ status: number; type?: string | undefined; session?: string | undefined; body: string }>;
/** Eine Anfrage der Dateiansicht an Google Drive über das Gmail-Konto (MailService.driveFile). */
export type GoogleDriveRelay = (input: { accountID: string; service: string; key: string; url: string; upload?: DriveUpload | undefined }, signal: AbortSignal) => Promise<Response>;

export interface SharedAccountsOptions {
  /** Ohne Datei: nur im Speicher (Tests, `:memory:`). */
  file?: string | undefined;
  keyFile?: string | undefined;
  fetch?: typeof fetch | undefined;
  /** Nur Tests: http:// auf diesem Rechner erlauben. */
  allowHttp?: boolean | undefined;
  now?: (() => number) | undefined;
}

export function sharedAccountFiles(db: string | undefined): { file?: string; keyFile?: string } {
  if (db === undefined || db === ":memory:") return {};
  return { file: db.replace(/(\.sqlite)?$/, ".connections.json"), keyFile: db.replace(/(\.sqlite)?$/, ".connections.key") };
}

export class SharedAccountError extends Error {
  constructor(message: string, readonly status: number, readonly signIn = false) { super(message); }
}

const info = (r: ConnectionRow): SharedConnectionInfo => ({ id: r.id, url: r.url, auth: r.auth, signIn: r.signIn === true, at: r.savedAt, ...(r.google ? { google: { ...r.google } } : {}), ...(r.url === DRIVE_MCP_URL ? { access: r.access ?? "read" } : {}) });

const empty = (): FileData => ({ v: 1, connections: [], models: [], calendars: [] });

export class SharedAccounts {
  private data = empty();
  private readonly vault: MailVault;
  private readonly request: typeof fetch;
  private readonly now: () => number;
  private readonly renewing = new Map<string, Promise<void>>();
  private readonly listeners = new Set<() => void>();
  /** Gesetzt von app.ts, sobald es den Mail-Dienst gibt. */
  google: GoogleRelay | undefined;
  googleDrive: GoogleDriveRelay | undefined;
  /** Zugänge für Agenten (secrets.ts), in derselben Datei und mit demselben Schlüssel. */
  readonly secrets: SecretStore;
  /** Passwort-Tresore, aus denen Zugänge kommen können (vaults.ts). */
  readonly vaults: Vaults;

  constructor(private readonly o: SharedAccountsOptions = {}) {
    this.vault = new MailVault(o.keyFile);
    this.request = o.fetch ?? fetch;
    this.now = o.now ?? Date.now;
    const sealing = { seal: (aad: string, value: unknown) => this.seal(aad, value), open: <T>(aad: string, sealed: string) => this.open<T>(aad, sealed), now: this.now, fetch: this.request };
    this.vaults = new Vaults({ ...sealing, rows: () => this.data.vaults ?? [], save: (rows) => { this.data.vaults = rows; this.store(); } });
    this.secrets = new SecretStore({
      rows: () => this.data.secrets ?? [], asks: () => this.data.secretAsks ?? [],
      save: (rows, asks) => { this.data.secrets = rows; this.data.secretAsks = asks; this.store(); },
      ...sealing, vaults: this.vaults,
    });
    if (!o.file || !existsSync(o.file)) return;
    try {
      const raw = JSON.parse(readFileSync(o.file, "utf8")) as Partial<FileData>;
      // Unbekannte Felder einer neueren Version bleiben stehen (nur additiv, docs/data-format.md).
      this.data = { ...raw, v: 1, connections: raw.connections ?? [], models: raw.models ?? [], calendars: raw.calendars ?? [] };
    } catch {
      // Unlesbar: beiseitelegen statt beim nächsten Speichern überschreiben.
      renameSync(o.file, `${o.file}.unreadable-${this.now()}`);
    }
  }

  onChange(fn: () => void): () => void { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }

  private store() {
    if (!this.o.file) return;
    const tmp = `${this.o.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data), { mode: 0o600 });
    renameSync(tmp, this.o.file);
  }
  private save() {
    this.store();
    for (const fn of this.listeners) fn();
  }
  private seal(aad: string, value: unknown) { return Buffer.from(this.vault.seal(aad, JSON.stringify(value))).toString("base64"); }
  private open<T>(aad: string, sealed: string): T | undefined {
    const raw = this.vault.open(aad, Buffer.from(sealed, "base64"));
    if (raw === undefined) return undefined;
    try { return JSON.parse(raw) as T; } catch { return undefined; }
  }

  // MARK: Verbindungen (MCP)

  /** Die Adresse, die dieser Server für alle Geräte ansprechen darf: https, ohne Zugangsdaten. */
  addressProblem(url: string): string | undefined {
    if (!URL.canParse(url)) return "That is not a server address.";
    const u = new URL(url);
    if (u.username || u.password) return "Put the token in the token field, not in the address.";
    if (u.protocol === "https:" || (this.o.allowHttp && u.protocol === "http:")) return undefined;
    return "Only https:// servers can be used on every device.";
  }

  connections(): SharedConnectionInfo[] {
    return this.data.connections.map(info);
  }
  has(c: Connection): boolean { return this.data.connections.some((r) => r.id === c.id && r.url === c.data.url); }

  /** `access` nur für Google Drive; fehlt es beim erneuten Anmelden, bleibt die bisherige Einstellung. */
  putConnection(id: string, url: string, grant: ConnectionGrant, access?: DriveAccess): SharedConnectionInfo {
    const problem = this.addressProblem(url);
    if (problem) throw new SharedAccountError(problem, 400);
    if (grant.auth === "oauth" && !grant.oauth.tokens?.access_token) throw new SharedAccountError("Sign in first.", 400);
    const kept = url === DRIVE_MCP_URL ? access ?? this.data.connections.find((r) => r.id === id && r.url === url)?.access : undefined;
    const row: ConnectionRow = { ...(kept ? { access: kept } : {}), id, url, auth: grant.auth, sealed: this.seal(`mcp:${id}:${url}`, grant), savedAt: this.now(), ...(grant.auth === "google" ? { google: { accountID: grant.accountID, service: grant.service } } : {}) };
    this.proposals.delete(id);
    this.data.connections = [...this.data.connections.filter((r) => r.id !== id), row];
    this.save();
    return info(row);
  }

  /** Was KI in Google Drive darf. Gilt sofort, auch für laufende Agenten (shared-tools.ts prüft jeden Aufruf). */
  setDriveAccess(id: string, access: DriveAccess): SharedConnectionInfo {
    const row = this.data.connections.find((r) => r.id === id && r.url === DRIVE_MCP_URL);
    if (!row) throw new SharedAccountError("This connection is not on the server.", 404);
    row.access = access;
    this.save();
    return info(row);
  }
  /** `undefined`: keine Drive-Verbindung. */
  driveAccess(id: string): DriveAccess | undefined {
    const row = this.data.connections.find((r) => r.id === id);
    return row?.url === DRIVE_MCP_URL ? row.access ?? "read" : undefined;
  }

  private readonly proposals=new Map<string,NotionProposal[]>();
  notionProposals(id:string,key?:string) {
    const queue=this.proposals.get(id)??[];
    if(key) {
      const index=queue.findIndex(x=>x.key===key);
      if(index<0)throw new SharedAccountError("Already reviewed.",409);
      queue.splice(index,1);
    }
    return queue;
  }
  removeConnection(id: string): boolean {
    this.proposals.delete(id);
    const before = this.data.connections.length;
    this.data.connections = this.data.connections.filter((r) => r.id !== id);
    if (this.data.connections.length === before) return false;
    this.save();
    return true;
  }

  /** Anmeldungen vergessen, deren Verbindung es im Arbeitsbereich seit einer Woche nicht mehr gibt. */
  prune(known: ReadonlySet<string>): void {
    const now = this.now();
    let changed = false;
    const keep: ConnectionRow[] = [];
    for (const r of this.data.connections) {
      if (known.has(r.id)) {
        if (r.missingSince !== undefined) { delete r.missingSince; changed = true; }
      } else if (r.missingSince === undefined) { r.missingSince = now; changed = true; }
      else if (now - r.missingSince > ORPHAN_MS) { changed = true; continue; }
      keep.push(r);
    }
    if (!changed) return;
    this.data.connections = keep;
    this.save();
  }

  private grant(row: ConnectionRow): ConnectionGrant | undefined { return this.open<ConnectionGrant>(`mcp:${row.id}:${row.url}`, row.sealed); }
  private current(row: ConnectionRow) { return this.data.connections.includes(row); }
  private write(row: ConnectionRow, grant: ConnectionGrant) {
    // Inzwischen neu angemeldet oder entfernt: der alte Stand darf den neuen nicht überschreiben.
    if (!this.current(row)) return;
    row.sealed = this.seal(`mcp:${row.id}:${row.url}`, grant);
    this.save();
  }
  private flag(row: ConnectionRow, signIn: boolean) {
    if (!this.current(row) || (row.signIn === true) === signIn) return;
    if (signIn) row.signIn = true; else delete row.signIn;
    this.save();
  }

  /** Token erneuern. Anbieter tauschen das Refresh-Token oft aus, deshalb läuft je Verbindung nur eine Erneuerung. */
  private async renew(row: ConnectionRow, stale: string): Promise<string> {
    const read = () => { const g = this.grant(row); return g?.auth === "oauth" ? g : undefined; };
    const latest = read()?.oauth.tokens?.access_token;
    if (latest && latest !== stale) return latest;
    let running = this.renewing.get(row.id);
    if (!running) {
      running = (async () => {
        const g = read();
        if (!g?.oauth.tokens?.refresh_token) throw new SignInRequired("This connection");
        const provider = new BasedOAuthProvider({
          key: oauthRefFor(row.id), name: "This connection", redirectUrl: "", scopes: g.scopes, client: g.client,
          vault: {
            getSecret: async () => { const now = read(); return now ? JSON.stringify(now.oauth) : undefined; },
            setSecret: async (_key, value) => { const now = read(); if (now && value) this.write(row, { ...now, oauth: JSON.parse(value) as OAuthRecord }); },
          },
        });
        await renewSignIn(row.url, provider, g.scopes, (input, init) => {
          const problem = this.addressProblem(String(input));
          if (problem) throw new Error(problem);
          return this.request(input, { ...init, signal: AbortSignal.timeout(25_000) });
        });
      })().finally(() => { this.renewing.delete(row.id); });
      this.renewing.set(row.id, running);
    }
    await running;
    const next = read()?.oauth.tokens?.access_token;
    if (!next || next === stale) throw new SignInRequired("This connection");
    return next;
  }

  /**
   * `fetch` für genau einen MCP-Server, mit seiner Anmeldung. Nur POST an die gespeicherte Adresse: der Record im
   * Arbeitsbereich kann sich ändern, das Token geht trotzdem nie woanders hin.
   */
  fetchFor(id: string): typeof fetch {
    const request:typeof fetch=async (input, init) => {
      const row = this.data.connections.find((r) => r.id === id);
      if (!row) throw new SharedAccountError("This connection is no longer on the server.", 404);
      const target = input instanceof Request ? input.url : String(input);
      if (new URL(target).href !== new URL(row.url).href) throw new SharedAccountError("The address of this connection changed. Connect it again.", 409);
      if ((init?.method ?? "GET") !== "POST") return new Response(null, { status: 405 });
      const grant = this.grant(row);
      if (!grant) { this.flag(row, true); throw this.needsSignIn(); }
      const signal = AbortSignal.any([...(init?.signal ? [init.signal] : []), AbortSignal.timeout(CALL_TIMEOUT_MS)]);
      const headers = new Headers(init?.headers);
      if (grant.auth === "google") return this.viaGoogle(grant, headers, String(init?.body ?? ""), signal);
      return this.signed(row, grant, (token) => {
        const h = new Headers(headers);
        if (!token) return this.request(row.url, { method: "POST", headers: h, body: init?.body ?? null, signal, redirect: "error" });
        const name = (grant.auth === "token" && grant.headerName?.trim()) || "Authorization";
        h.set(name, name.toLowerCase() === "authorization" ? `Bearer ${token}` : token);
        return this.request(row.url, { method: "POST", headers: h, body: init?.body ?? null, signal, redirect: "error" });
      });
    };
    if(this.data.connections.some(c=>c.id===id && c.url==="https://mcp.notion.com/mcp")){
      const queue=this.notionProposals(id);
      this.proposals.set(id,queue);
      bindNotionQueue(request,queue);
    }
    return request;
  }

  /** Mit der Anmeldung einer Verbindung anfragen; ist sie abgelaufen, einmal erneuern. */
  private async signed(row: ConnectionRow, grant: ConnectionGrant, send: (token: string) => Promise<Response>): Promise<Response> {
    let token = grant.auth === "token" ? grant.token : grant.auth === "oauth" ? grant.oauth.tokens?.access_token ?? "" : "";
    let res = await send(token);
    if (res.status === 401 && grant.auth === "oauth") {
      await res.body?.cancel();
      try { token = await this.renew(row, token); }
      catch (e) {
        if (!(e instanceof SignInRequired)) throw new SharedAccountError("The provider could not be reached to renew the sign-in. Try again.", 502);
        this.flag(row, true);
        throw this.needsSignIn();
      }
      res = await send(token);
    }
    if (res.status === 401) { await res.body?.cancel(); this.flag(row, true); throw this.needsSignIn(); }
    if (res.ok) this.flag(row, false);
    return res;
  }

  /** Eine Anfrage der Dateiansicht an Google Drive. Nur Drive-Verbindungen, nur die Adressen aus google-drive.ts. */
  async driveFile(id: string, path: string, signal: AbortSignal, upload?: DriveUpload): Promise<Response> {
    const row = this.data.connections.find((r) => r.id === id && r.url === DRIVE_MCP_URL);
    if (!row) throw new SharedAccountError("Google Drive is not on the server.", 404);
    const url = driveFileURL(path, upload !== undefined);
    if (!url) throw new SharedAccountError("Check the file.", 400);
    const grant = this.grant(row);
    if (!grant) { this.flag(row, true); throw this.needsSignIn(); }
    const within = AbortSignal.any([signal, AbortSignal.timeout(CALL_TIMEOUT_MS)]);
    if (grant.auth === "google") {
      if (!this.googleDrive) throw new SharedAccountError("Mail is off on this server. Google tools need it.", 409);
      return this.googleDrive({ accountID: grant.accountID, service: grant.service, key: grant.key, url, upload }, within)
        .catch((e: unknown) => { throw e instanceof MailError ? new SharedAccountError(e.message, 409) : e; });
    }
    if (grant.auth !== "oauth") throw this.needsSignIn();
    return this.signed(row, grant, (token) => driveRequest(this.request, url, token, within, upload));
  }
  private needsSignIn() { return new SharedAccountError("Sign in again.", 409, true); }

  private async viaGoogle(g: Extract<ConnectionGrant, { auth: "google" }>, headers: Headers, body: string, signal: AbortSignal) {
    if (!this.google) throw new SharedAccountError("Mail is off on this server. Google tools need it.", 409);
    const r = await this.google({ accountID: g.accountID, service: g.service, key: g.key, message: JSON.parse(body), session: headers.get("mcp-session-id") ?? undefined, version: headers.get("mcp-protocol-version") ?? undefined }, signal);
    const out = new Headers({ "Content-Type": r.type ?? "application/json" });
    if (r.session) out.set("mcp-session-id", r.session);
    return new Response(r.body || null, { status: r.status, headers: out });
  }

  // MARK: API-Schlüssel

  models(): SharedModelInfo[] { return this.data.models.map((r) => ({ kind: r.kind, models: [...r.models], ...(r.baseURL ? { baseURL: r.baseURL } : {}) })); }
  /** Nur im Server: der Schlüssel eines Anbieters. */
  modelKey(kind: string): { key: string; baseURL?: string | undefined; models: string[] } | undefined {
    const r = this.data.models.find((x) => x.kind === kind);
    const key = r ? this.open<string>(`model:${r.kind}:${r.baseURL ?? ""}`, r.sealed) : undefined;
    return r && key !== undefined ? { key, baseURL: r.baseURL, models: [...r.models] } : undefined;
  }
  /** `key` fehlt: der gespeicherte bleibt, aber nur für dieselbe Adresse. */
  putModel(kind: string, input: { key?: string | undefined; baseURL?: string | undefined; models: string[] }): SharedModelInfo {
    const prev = this.modelKey(kind);
    const key = input.key?.trim() || (prev && (prev.baseURL ?? "") === (input.baseURL ?? "") ? prev.key : undefined);
    if (key === undefined) throw new SharedAccountError("Enter the API key again.", 400);
    // „none“ schickt die App für einen Server ohne Schlüssel (`shareKey`).
    if (key !== "none" && keyNeedsHttps(input.baseURL ?? "")) throw new SharedAccountError(KEY_NEEDS_HTTPS, 400);
    const row: ModelRow = { kind, models: input.models, sealed: this.seal(`model:${kind}:${input.baseURL ?? ""}`, key), savedAt: this.now(), ...(input.baseURL ? { baseURL: input.baseURL } : {}) };
    this.data.models = [...this.data.models.filter((r) => r.kind !== kind), row];
    this.save();
    return { kind, models: [...row.models], ...(row.baseURL ? { baseURL: row.baseURL } : {}) };
  }
  removeModel(kind: string): boolean {
    const before = this.data.models.length;
    this.data.models = this.data.models.filter((r) => r.kind !== kind);
    if (this.data.models.length === before) return false;
    this.save();
    return true;
  }

  // MARK: Kalender-Links

  calendars(): SharedCalendarInfo[] { return this.data.calendars.map((r) => ({ id: r.id, name: r.name, host: r.host, ...(r.zone ? { zone: r.zone } : {}), ...(r.paused ? { paused: true as const } : {}) })); }
  calendarURL(id: string): string | undefined {
    const r = this.data.calendars.find((x) => x.id === id);
    return r ? this.open<string>(`calendar:${r.id}`, r.sealed) : undefined;
  }
  putCalendar(id: string, input: { name: string; url?: string | undefined; paused?: boolean | undefined; zone?: string | undefined }): SharedCalendarInfo {
    const prev = this.data.calendars.find((r) => r.id === id);
    if (input.url && this.data.calendars.some((r) => r.id !== id && this.calendarURL(r.id) === input.url)) throw new SharedAccountError("That calendar is already connected.", 409);
    const url = input.url ?? this.calendarURL(id);
    if (!url || !URL.canParse(url)) throw new SharedAccountError("That is not a calendar link.", 400);
    const row: CalendarRow = { id, name: input.name, host: new URL(url).hostname, sealed: prev && !input.url ? prev.sealed : this.seal(`calendar:${id}`, url), savedAt: this.now(), ...(input.zone ?? prev?.zone ? { zone: input.zone ?? prev!.zone! } : {}), ...(input.paused ? { paused: true as const } : {}) };
    this.data.calendars = prev ? this.data.calendars.map((r) => (r === prev ? row : r)) : [...this.data.calendars, row];
    this.save();
    return this.calendars().find((c) => c.id === id)!;
  }
  removeCalendar(id: string): boolean {
    const before = this.data.calendars.length;
    this.data.calendars = this.data.calendars.filter((r) => r.id !== id);
    if (this.data.calendars.length === before) return false;
    this.save();
    return true;
  }

  // MARK: Infomaniak kDrive

  kDrive(): SharedKDriveInfo | undefined {
    const r = this.data.kdrive;
    return r && { driveID: r.driveID, email: r.email, chat: r.chat === true, agents: r.agents === true, signIn: r.signIn === true };
  }
  /** Erst anmelden, dann ablegen: eine falsche Anmeldung ersetzt nie eine, die funktioniert. */
  async putKDrive(login: KDriveLogin, use: { chat: boolean; agents: boolean }, signal?: AbortSignal): Promise<SharedKDriveInfo> {
    try { await new KDriveClient(login, this.request).list("", signal); }
    catch (e) { throw e instanceof KDriveError ? new SharedAccountError(e.message, e.status === 401 ? 400 : 502) : e; }
    this.data.kdrive = { driveID: login.driveID, email: login.email, sealed: this.seal(`kdrive:${login.driveID}:${login.email}`, login.password), savedAt: this.now(), ...(use.chat ? { chat: true as const } : {}), ...(use.agents ? { agents: true as const } : {}) };
    this.save();
    return this.kDrive()!;
  }
  /** Gilt sofort, auch für laufende Agenten (kdrive-tools.ts fragt bei jedem Aufruf). */
  setKDriveUse(use: { chat?: boolean | undefined; agents?: boolean | undefined }): SharedKDriveInfo {
    const row = this.data.kdrive;
    if (!row) throw new SharedAccountError("kDrive is not on the server.", 404);
    for (const key of ["chat", "agents"] as const) if (use[key] !== undefined) { if (use[key]) row[key] = true; else delete row[key]; }
    this.save();
    return this.kDrive()!;
  }
  removeKDrive(): boolean {
    if (!this.data.kdrive) return false;
    delete this.data.kdrive;
    this.save();
    return true;
  }
  /** Nur im Server: mit der gespeicherten Anmeldung arbeiten. */
  async withKDrive<T>(use: (drive: KDriveClient) => Promise<T>): Promise<T> {
    const row = this.data.kdrive;
    if (!row) throw new SharedAccountError("kDrive is not on the server.", 404);
    const flag = (signIn: boolean) => {
      if (this.data.kdrive !== row || (row.signIn === true) === signIn) return;
      if (signIn) row.signIn = true; else delete row.signIn;
      this.save();
    };
    const password = this.open<string>(`kdrive:${row.driveID}:${row.email}`, row.sealed);
    if (password === undefined) { flag(true); throw this.needsSignIn(); }
    try {
      const result = await use(new KDriveClient({ driveID: row.driveID, email: row.email, password }, this.request));
      flag(false);
      return result;
    } catch (e) {
      if (e instanceof KDriveError && e.status === 401) { flag(true); throw this.needsSignIn(); }
      throw e;
    }
  }
}
