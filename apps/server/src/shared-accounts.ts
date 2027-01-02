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
//  - Eigene Dienste: MCP-Server und APIs auch im eigenen Netz, Programme am Server der Mac-App (own-services.ts) und
//    Verweise auf einen Mac, der sie für diesen Server erreicht (bridge.ts).
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { addressOf, MCP_CATALOG, KEY_NEEDS_HTTPS, keyNeedsHttps, type Connection } from "@based/brain";
import { bindNotionQueue, type NotionProposal, BasedOAuthProvider, oauthRefFor, renewSignIn, SignInRequired, type OAuthRecord, type StaticClient } from "@based/brain/mcp";
import { MailError } from "@based/brain/mail";
import { DRIVE_MCP_URL, driveFileURL, driveRequest, type DriveAccess, type DriveUpload } from "./google-drive.js";
import { KDriveClient, KDriveError, type KDriveLogin } from "./kdrive.js";
import { googleWorkspaceServices } from "./mail/workspace.js";
import { MailVault } from "./mail/store.js";
import { BridgeHub } from "./bridge.js";
import { apiReply, checkService, ownProblem, OwnServiceError, ownRequest, ProgramHost, signedHeaders, type OwnCheck, type OwnGrant, type OwnSend, type OwnSignIn, type ProgramGrant } from "./own-services.js";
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
  | { auth: "google"; accountID: string; service: string; key: string }
  | OwnGrant
  | ProgramGrant
  /** Ein Dienst auf einem Mac: hier liegt nur der Schlüssel, mit dem dieser Mac die Aufrufe abholt (bridge.ts). */
  | { auth: "bridge"; key: string };

/** Was zu einem eigenen Dienst lesbar ist: nichts davon ist geheim. */
export interface OwnInfo {
  service: "mcp" | "api" | "program";
  /** Anzahl Aktionen beim Prüfen; 0: freie Anfragen. */
  actions: number;
  signIn?: OwnSignIn["type"];
  /** Name der Kopfzeile oder des Nutzers, zum Bearbeiten. */
  label?: string;
  network?: true;
  readOnly?: true;
  /** Läuft auf diesem Rechner. Am Mac selbst: `bridge`, der Based-Server darf ihn über die Brücke rufen. */
  computer?: string;
  bridge?: true;
  /** Nur am Based-Server: ist der Rechner gerade da? */
  online?: boolean;
}

interface ConnectionRow { own?: OwnInfo; /** Nur am Mac: versiegelter Schlüssel der Brücke, die diesen Eintrag rufen darf. */ bridgeKey?: string; google?: { accountID: string; service: string }; id: string; url: string; auth: ConnectionGrant["auth"]; sealed: string; savedAt: number; signIn?: true; missingSince?: number; access?: DriveAccess }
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
  own?: OwnInfo;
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
  /** Nur am Server der Mac-App: Programme dieses Rechners starten. */
  programs?: boolean | undefined;
}

/** Name dieses Rechners, wie Menschen ihn kennen („Elijas-MacBook-Pro.local“ → „Elijas MacBook Pro“). */
export const computerName = (raw = hostname()): string => raw.replace(/\.(local|lan|home|fritz\.box)$/i, "").replace(/-/g, " ").trim().slice(0, 60) || "This computer";
const TICKET_MS = 15 * 60_000;

export function sharedAccountFiles(db: string | undefined): { file?: string; keyFile?: string } {
  if (db === undefined || db === ":memory:") return {};
  return { file: db.replace(/(\.sqlite)?$/, ".connections.json"), keyFile: db.replace(/(\.sqlite)?$/, ".connections.key") };
}

export class SharedAccountError extends Error {
  /** `needs`: was beim Prüfen eines eigenen Diensts fehlt (own-services.ts). */
  constructor(message: string, readonly status: number, readonly signIn = false, readonly needs?: "network" | "signIn") { super(message); }
}

const info = (r: ConnectionRow): SharedConnectionInfo => ({ id: r.id, url: r.url, auth: r.auth, signIn: r.signIn === true, at: r.savedAt, ...(r.google ? { google: { ...r.google } } : {}), ...(r.url === DRIVE_MCP_URL ? { access: r.access ?? "read" } : {}), ...(r.own ? { own: { ...r.own } } : {}) });

const empty = (): FileData => ({ v: 1, connections: [], models: [], calendars: [] });

export class SharedAccounts {
  private data = empty();
  private readonly vault: MailVault;
  private readonly request: typeof fetch;
  private readonly now: () => number;
  private readonly renewing = new WeakMap<ConnectionRow, Promise<void>>();
  private readonly toolGrants = new WeakMap<ConnectionRow, AbortController>();
  private readonly lifetimes = new WeakMap<ConnectionRow, AbortController>();

  private readonly listeners = new Set<() => void>();
  /** Gesetzt von app.ts, sobald es den Mail-Dienst gibt. */
  google: GoogleRelay | undefined;
  googleDrive: GoogleDriveRelay | undefined;
  readonly bridge = new BridgeHub();
  private readonly programs = new ProgramHost();
  private readonly tickets = new Map<string, { at: number; check: OwnCheck; grant: OwnGrant | ProgramGrant }>();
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

  private lifetime(row: ConnectionRow): AbortSignal {
    let controller = this.lifetimes.get(row);
    if (!controller) {
      controller = new AbortController();
      this.lifetimes.set(row, controller);
    }
    return controller.signal;
  }

  connectionLifetime(id: string): AbortSignal {
    const row = this.data.connections.find(r => r.id === id);
    return row ? this.lifetime(row) : AbortSignal.abort();
  }

  /** A change to AI permissions cancels tool calls without interrupting the personal file view. */
  toolLifetime(id: string): AbortSignal {
    const row = this.data.connections.find(r => r.id === id);
    if (!row) return AbortSignal.abort();
    let grant = this.toolGrants.get(row);
    if (!grant) {
      grant = new AbortController();
      this.toolGrants.set(row, grant);
    }
    return AbortSignal.any([this.lifetime(row), grant.signal]);
  }

  private retire(row: ConnectionRow) {
    this.lifetimes.get(row)?.abort();
    this.programs.stop(row.id);
    this.proposals.delete(row.id);
  }

  private replace(row: ConnectionRow) {
    const previous = this.data.connections.find(r => r.id === row.id);
    if (previous) row.savedAt = Math.max(row.savedAt, previous.savedAt + 1);
    this.data.connections = [...this.data.connections.filter(r => r.id !== row.id), row];
    if (previous) this.retire(previous);
    this.save();
    return info(row);
  }

  /** Die Adresse, die dieser Server für alle Geräte ansprechen darf: https, ohne Zugangsdaten. */
  addressProblem(url: string): string | undefined {
    if (!URL.canParse(url)) return "That is not a server address.";
    const u = new URL(url);
    if (u.username || u.password) return "Put the token in the token field, not in the address.";
    if (u.protocol === "https:" || (this.o.allowHttp && u.protocol === "http:")) return undefined;
    return "Only https:// servers can be used on every device.";
  }

  connections(): SharedConnectionInfo[] {
    return this.data.connections.map((r) => {
      const i = info(r);
      if (r.auth === "bridge" && i.own) { const g = this.grant(r); i.own.online = g?.auth === "bridge" && this.bridge.online(g.key); }
      return i;
    });
  }
  has(c: Connection): boolean { const url = addressOf(c); return this.data.connections.some((r) => r.id === c.id && r.url === url); }

  // MARK: Eigene Dienste

  get canRunPrograms(): boolean { return this.o.programs === true; }
  /** Tests stellen das Netz mit `fetch` nach; sonst gilt die Netzsperre aus own-services.ts. */
  private get send(): OwnSend {
    const f = this.o.fetch;
    return f ? (url, init) => f(url, { method: init.method, headers: init.headers, body: init.body ?? null, signal: init.signal, redirect: "manual" }) : ownRequest;
  }
  /**
   * Prüfen, was unter einer Adresse läuft oder ein Programm kann. Gespeichert wird danach genau das Geprüfte (`ticket`),
   * eine Viertelstunde lang nur im Speicher. Ohne neue Anmeldung gilt die gespeicherte, aber nur für denselben Rechner.
   */
  async checkOwn(input: { id?: string | undefined; url: string; signIn?: OwnSignIn | undefined; network: boolean } | { id?: string | undefined; program: Omit<ProgramGrant, "auth" | "env"> & { env?: Record<string, string> | undefined } }, signal: AbortSignal): Promise<OwnCheck & { ticket: string }> {
    const row = input.id ? this.data.connections.find((r) => r.id === input.id) : undefined, saved = row && this.grant(row);
    let found: { check: OwnCheck; grant: OwnGrant | ProgramGrant };
    try {
      if ("program" in input) {
        if (!this.canRunPrograms) throw new SharedAccountError("Programs only run on a Mac with the Based app.", 400);
        const grant: ProgramGrant = { auth: "program", command: input.program.command, args: input.program.args, env: input.program.env ?? (saved?.auth === "program" && saved.command === input.program.command ? saved.env : {}) };
        const key = `check:${randomUUID()}`;
        try {
          const tools = await this.programs.tools(key, grant);
          found = { grant, check: { service: "program", url: "", name: grant.command, described: true, total: tools.length, actions: tools.slice(0, 200).map((t) => ({ name: t.name, description: (t.description ?? "").slice(0, 200), write: t.annotations?.readOnlyHint !== true })) } };
        } finally { this.programs.stop(key); }
      } else {
        const sameHost = saved?.auth === "own" && URL.canParse(input.url) && new URL(input.url).origin === new URL(row!.url).origin;
        if (!input.signIn && saved?.auth === "own" && saved.signIn.type !== "none" && !sameHost) throw new SharedAccountError("Enter the sign-in again. Based does not send a saved one to another address.", 400);
        found = await checkService({ url: input.url, signIn: input.signIn ?? (sameHost ? saved.signIn : { type: "none" }), network: input.network }, this.send, signal);
      }
    } catch (e) {
      if (e instanceof OwnServiceError) throw new SharedAccountError(e.message, 400, false, e.needs);
      throw e;
    }
    const ticket = randomUUID(), now = this.now();
    for (const [k, t] of this.tickets) if (now - t.at > TICKET_MS) this.tickets.delete(k);
    this.tickets.set(ticket, { at: now, ...found });
    return { ...found.check, ticket };
  }

  /** Das Geprüfte ablegen. `bridge`: der Based-Server darf es über diesen Rechner rufen. */
  putOwn(id: string, input: { ticket: string; readOnly?: boolean | undefined; bridge?: string | undefined }): SharedConnectionInfo {
    const t = this.tickets.get(input.ticket);
    if (!t || this.now() - t.at > TICKET_MS) throw new SharedAccountError("Check the service again.", 409);
    this.tickets.delete(input.ticket);
    const readOnly = input.readOnly === true && t.check.service === "api";
    const grant = t.grant.auth === "own" ? { ...t.grant, ...(readOnly ? { readOnly } : {}) } : t.grant;
    const signIn = grant.auth === "own" ? grant.signIn : undefined;
    const label = signIn?.type === "header" ? signIn.name : signIn?.type === "basic" ? signIn.user : undefined;
    return this.storeOwn(id, t.check.service === "program" ? `program:${id}` : t.check.url, grant, {
      service: t.check.service, actions: t.check.described ? t.check.total : 0,
      ...(signIn ? { signIn: signIn.type } : {}), ...(label ? { label } : {}), ...(grant.auth === "own" && grant.network ? { network: true as const } : {}), ...(readOnly ? { readOnly: true as const } : {}),
      ...(this.canRunPrograms ? { computer: computerName() } : {}), ...(input.bridge ? { bridge: true as const } : {}),
    }, input.bridge);
  }
  /** Am Based-Server: der Dienst läuft auf einem Mac, der ihn mit `key` bedient. */
  putBridge(id: string, input: { url: string; key: string; computer: string; service: OwnInfo["service"]; actions: number; readOnly?: boolean | undefined }): SharedConnectionInfo {
    return this.storeOwn(id, input.url, { auth: "bridge", key: input.key }, { service: input.service, actions: input.actions, computer: input.computer, ...(input.readOnly ? { readOnly: true as const } : {}) });
  }
  private storeOwn(id: string, url: string, grant: ConnectionGrant, own: OwnInfo, bridgeKey?: string): SharedConnectionInfo {
    const row: ConnectionRow = { id, url, auth: grant.auth, own, sealed: this.seal(`mcp:${id}:${url}`, grant), savedAt: this.now(), ...(bridgeKey ? { bridgeKey: this.seal(`bridge:${id}`, bridgeKey) } : {}) };
    return this.replace(row);
  }
  /** Am Mac: ist dieser Eintrag für genau diese Brücke freigegeben? */
  bridgesWith(id: string, key: string): boolean {
    const row = this.data.connections.find((r) => r.id === id);
    return !!row?.bridgeKey && this.open<string>(`bridge:${id}`, row.bridgeKey) === key;
  }
  /** Am Based-Server: gibt es einen Dienst, der über diesen Schlüssel läuft? */
  knowsBridge(key: string): boolean {
    return this.data.connections.some((r) => { if (r.auth !== "bridge") return false; const g = this.grant(r); return g?.auth === "bridge" && g.key === key; });
  }
  private readonly closing: (() => void)[] = [];
  onClose(fn: () => void) { this.closing.push(fn); }
  close() { for (const row of this.data.connections) this.lifetimes.get(row)?.abort(); for (const fn of this.closing) fn(); this.bridge.close(); this.programs.close(); }

  /** `access` nur für Google Drive; fehlt es beim erneuten Anmelden, bleibt die bisherige Einstellung. */
  putConnection(id: string, url: string, grant: ConnectionGrant, access?: DriveAccess): SharedConnectionInfo {
    const problem = this.addressProblem(url);
    if (problem) throw new SharedAccountError(problem, 400);
    if (grant.auth === "oauth" && !grant.oauth.tokens?.access_token) throw new SharedAccountError("Sign in first.", 400);
    const previous = this.data.connections.find(r => r.id === id && r.url === url);
    const sameLogin = grant.auth === "google" ? previous?.google?.accountID === grant.accountID : previous?.auth === grant.auth;
    // A replacement account has not opted into agent access, even if its predecessor had.
    const kept = url === DRIVE_MCP_URL ? access ?? (sameLogin ? previous?.access : previous ? "off" : undefined) : undefined;
    const row: ConnectionRow = { ...(kept ? { access: kept } : {}), id, url, auth: grant.auth, sealed: this.seal(`mcp:${id}:${url}`, grant), savedAt: this.now(), ...(grant.auth === "google" ? { google: { accountID: grant.accountID, service: grant.service } } : {}) };
    return this.replace(row);
  }

  /** Was KI in Google Drive darf. Gilt sofort, auch für laufende Agenten (shared-tools.ts prüft jeden Aufruf). */
  setDriveAccess(id: string, access: DriveAccess): SharedConnectionInfo {
    const row = this.data.connections.find((r) => r.id === id && r.url === DRIVE_MCP_URL);
    if (!row) throw new SharedAccountError("This connection is not on the server.", 404);
    if ((row.access ?? "read") !== access) {
      this.toolGrants.get(row)?.abort();
      this.toolGrants.delete(row);
    }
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
    const previous = this.data.connections.find(r => r.id === id);
    if (!previous) return false;
    this.data.connections = this.data.connections.filter((r) => r.id !== id);
    this.retire(previous);
    this.save();
    return true;
  }

  /** Anmeldungen vergessen, deren Verbindung es im Arbeitsbereich seit einer Woche nicht mehr gibt. */
  prune(known: ReadonlySet<string>): void {
    const now = this.now();
    let changed = false;
    const keep: ConnectionRow[] = [];
    for (const r of this.data.connections) {
      // Der Workspace dazu liegt am Based-Server, nicht hier: die App räumt solche Einträge selbst auf.
      if (r.own?.bridge) { keep.push(r); continue; }
      if (known.has(r.id)) {
        if (r.missingSince !== undefined) { delete r.missingSince; changed = true; }
      } else if (r.missingSince === undefined) { r.missingSince = now; changed = true; }
      else if (now - r.missingSince > ORPHAN_MS) { changed = true; continue; }
      keep.push(r);
    }
    if (!changed) return;
    const retained = new Set(keep);
    const removed = this.data.connections.filter(r => !retained.has(r));
    this.data.connections = keep;
    for (const row of removed) this.retire(row);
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

  /** Use the same transport for initial authorization and renewal. */
  readonly requestAppToken: typeof fetch = (url, init) => {
    if (!MCP_CATALOG.some(e => e.ownApp?.token === String(url))) throw new SharedAccountError("Choose a supported sign-in.", 400);
    return this.request(url, { ...init, redirect: "error" });
  };

  /** Token erneuern. Anbieter tauschen das Refresh-Token oft aus, deshalb läuft je Verbindung nur eine Erneuerung. */
  private async renew(row: ConnectionRow, stale: string): Promise<string> {
    const read = () => { const g = this.grant(row); return g?.auth === "oauth" ? g : undefined; };
    const latest = read()?.oauth.tokens?.access_token;
    if (latest && latest !== stale) return latest;
    let running = this.renewing.get(row);
    if (!running) {
      running = (async () => {
        const g = read();
        if (!g?.oauth.tokens?.refresh_token) throw new SignInRequired("This connection");
        // A server registration may only be used at the provider's pinned token endpoint, including on renewal.
        const app = MCP_CATALOG.find(e => e.ownApp && e.url === row.url);
        const tokenURL = app?.ownApp?.token ?? (googleWorkspaceServices.some(s => s.url === row.url) ? "https://oauth2.googleapis.com/token" : undefined);
        if (g.client?.client_secret && tokenURL) {
          const response = await this.request(tokenURL, {
            method: "POST", redirect: "error", signal: AbortSignal.any([this.lifetime(row), AbortSignal.timeout(25_000)]),
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ client_id: g.client.client_id, client_secret: g.client.client_secret,
              ...(app ? { resource: row.url } : {}), refresh_token: g.oauth.tokens.refresh_token, grant_type: "refresh_token" }),
          });
          if (response.status === 429 || response.status >= 500) throw new Error("The service is unavailable.");
          if (!response.ok) throw new SignInRequired(app?.name ?? "Google");
          const next = await response.json() as { access_token?: string; refresh_token?: string; scope?: string };
          const granted = next.scope?.split(/[\s,]+/);
          if (!next.access_token || (granted && g.scopes?.some(scope => !granted.includes(scope)))) throw new SignInRequired(app?.name ?? "Google");
          this.write(row, { ...g, oauth: { ...g.oauth, tokens: { ...g.oauth.tokens, access_token: next.access_token,
            refresh_token: next.refresh_token || g.oauth.tokens.refresh_token } } });
          return;
        }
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
          return this.request(input, { ...init, signal: AbortSignal.any([this.lifetime(row), AbortSignal.timeout(25_000)]) });
        });
      })().finally(() => { this.renewing.delete(row); });
      this.renewing.set(row, running);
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
    // A cached transport must never silently start using another account.
    const row = this.data.connections.find((r) => r.id === id);
    const request: typeof fetch = async (input, init) => {
      if (!row) throw new SharedAccountError("This connection is no longer on the server.", 404);
      if (!this.current(row)) throw new SharedAccountError("This connection changed. Connect again.", 409);
      const target = input instanceof Request ? input.url : String(input);
      if (new URL(target).href !== new URL(row.url).href) throw new SharedAccountError("The address of this connection changed. Connect it again.", 409);
      if ((init?.method ?? "GET") !== "POST") return new Response(null, { status: 405 });
      const grant = this.grant(row);
      if (!grant) { this.flag(row, true); throw this.needsSignIn(); }
      const signal = AbortSignal.any([this.lifetime(row), ...(init?.signal ? [init.signal] : []), AbortSignal.timeout(CALL_TIMEOUT_MS)]);
      const headers = new Headers(init?.headers);
      if (grant.auth === "google") return this.viaGoogle(grant, headers, String(init?.body ?? ""), signal);
      if (grant.auth === "own" || grant.auth === "program" || grant.auth === "bridge") return this.viaOwn(row, grant, headers, String(init?.body ?? ""), signal);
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
    this.lifetime(row).throwIfAborted();
    if (res.status === 401 && grant.auth === "oauth") {
      await res.body?.cancel();
      try { token = await this.renew(row, token); }
      catch (e) {
        if (!(e instanceof SignInRequired)) throw new SharedAccountError("The provider could not be reached to renew the sign-in. Try again.", 502);
        this.flag(row, true);
        throw this.needsSignIn();
      }
      this.lifetime(row).throwIfAborted();
      res = await send(token);
      this.lifetime(row).throwIfAborted();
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
    const within = AbortSignal.any([this.lifetime(row), signal, AbortSignal.timeout(CALL_TIMEOUT_MS)]);
    if (grant.auth === "google") {
      if (!this.googleDrive) throw new SharedAccountError("Mail is off on this server. Google tools need it.", 409);
      return this.googleDrive({ accountID: grant.accountID, service: grant.service, key: grant.key, url, upload }, within)
        .then(response => { within.throwIfAborted(); return response; })
        .catch((e: unknown) => { throw e instanceof MailError ? new SharedAccountError(e.message, 409) : e; });
    }
    if (grant.auth !== "oauth") throw this.needsSignIn();
    return this.signed(row, grant, (token) => driveRequest(this.request, url, token, within, upload));
  }
  private needsSignIn() { return new SharedAccountError("Sign in again.", 409, true); }

  private async viaOwn(row: ConnectionRow, g: OwnGrant | ProgramGrant | Extract<ConnectionGrant, { auth: "bridge" }>, headers: Headers, body: string, signal: AbortSignal): Promise<Response> {
    if (g.auth === "bridge") {
      try {
        const r = await this.bridge.call(g.key, row.own?.computer ?? "That computer", { id: row.id, message: JSON.parse(body) as unknown, session: headers.get("mcp-session-id") ?? undefined, version: headers.get("mcp-protocol-version") ?? undefined }, signal);
        this.flag(row, false);
        return r;
      } catch (e) {
        if (e instanceof SharedAccountError && e.signIn) this.flag(row, true);
        throw e;
      }
    }
    try {
      if (g.auth === "program") {
        if (!this.canRunPrograms) throw new OwnServiceError("Programs only run on a Mac with the Based app.");
        return await this.programs.reply(row.id, g, JSON.parse(body), signal);
      }
      // Eine einzelne Aktion darf 401 sagen, ohne dass die Anmeldung falsch ist: gemerkt wird es, bis etwas gelingt.
      if (g.service === "api") return await apiReply(JSON.parse(body), row.url, g, this.send, signal, (code) => { if (code === 401) this.flag(row, true); else if (code < 400) this.flag(row, false); });
      const r = await this.send(row.url, { method: "POST", headers: signedHeaders(g.signIn, headers), body, signal, network: g.network });
      if (r.status === 401) { await r.body?.cancel(); this.flag(row, true); throw this.needsSignIn(); }
      if (r.ok) this.flag(row, false);
      return r;
    } catch (e) {
      if (e instanceof SharedAccountError || signal.aborted) throw e;
      throw new SharedAccountError(ownProblem(e).message, 502);
    }
  }

  private async viaGoogle(g: Extract<ConnectionGrant, { auth: "google" }>, headers: Headers, body: string, signal: AbortSignal) {
    if (!this.google) throw new SharedAccountError("Mail is off on this server. Google tools need it.", 409);
    const r = await this.google({ accountID: g.accountID, service: g.service, key: g.key, message: JSON.parse(body), session: headers.get("mcp-session-id") ?? undefined, version: headers.get("mcp-protocol-version") ?? undefined }, signal);
    signal.throwIfAborted();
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
