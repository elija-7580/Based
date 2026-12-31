// BSD-222: MCP-Connections im Hauptthread (wie die Modell-Engine: Netz und Geheimnisse leben hier, nie im Worker).
// Hält je eingeschalteter HTTP-Connection eine Verbindung (im Hintergrund aufgebaut, bei geänderter URL/Token neu),
// liefert die Werkzeuge als ToolHost für Chat und Agenten und meldet den Zustand für die Einstellungen.
// Records (Name, URL, Freigaben) kommen aus dem Store-Worker; das Token aus der verschlüsselten Ablage
// (shell/secrets.ts) unter `secretRef`. stdio-Server brauchen die Desktop-Hülle (noch nicht angebunden).
import type { JSONValue } from "@based/core";
import { connectionsFor, type AgentData, type Connection, type ConnectionPatch, type NewConnection, type ProjectData, type ToolHost } from "@based/brain";
import { addressOf, oauthRefFor, secretRefFor, validateConnection } from "@based/brain";
import { BasedOAuthProvider, GOOGLE_AUTH_PARAMS, httpTransport, McpConnection, McpToolHost, renewSignIn, SignInRequired, type FetchLike, type OAuthRecord, type McpStatus, type StaticClient } from "@based/brain/mcp";
import { SHARED_SIGN_IN, shareableConnection, sharedAccounts, type DriveAccess, type SharedAccountsClient, type SharedGrant } from "../connections/shared.js";
import { ownOnMac } from "../connections/ownServices.js";
import type { SecretStore } from "../shell/secrets.js";
import { readLink, workspaceFetch } from "../connections/googleServer.js";
import { trustedGoogleService } from "../connections/googleWorkspace.js";
import { allowGoogleMcp, googleAccess } from "../drive/googleAccess.js";
import { askUser } from "../shell/prompts.js";
import { secretVault } from "../shell/storage.js";
import { humanize } from "./steps.js";

/** Was die Laufzeit vom Store-Client braucht (StoreClient; in Tests ein Fake). */
export interface ConnectionsBackend {
  agents<T>(action: { op: "connections" } | { op: "addConnection"; input: NewConnection; id?: string } | { op: "updateConnection"; id: string; patch: ConnectionPatch } | { op: "removeConnection"; id: string }): Promise<T>;
}

export interface ConnectionStatus {
  status: McpStatus | "unsupported" | "disabled";
  tools: number;
  error?: string | undefined;
  server?: string | undefined;
  /** Braucht eine (neue) Anmeldung per Browser. */
  signIn?: boolean;
  /** Wo die Anmeldung liegt: am Based-Server für alle Geräte oder nur hier. Fehlt, wenn es dort nicht geht. */
  place?: "everywhere" | "device" | undefined;
}

export interface McpState {
  connections: Connection[];
  status: Record<string, ConnectionStatus>;
}

type Scope = { agent?: AgentData; project?: ProjectData };
export type ArtifactReader = {
  id: string; label: string; schema: JSONValue; description: string;
  read(input: JSONValue, signal: AbortSignal): Promise<string>;
};

interface Live {
  instance: string;
  key: string;
  conn: McpConnection;
  status: ConnectionStatus;
  ready: Promise<void>;
  /** Gescheiterte Versuche in Folge und ab wann der nächste lohnt. */
  tries: number;
  again: number;
}

/** Pause nach dem n-ten gescheiterten Aufbau: 5 s, 15 s, 45 s … höchstens fünf Minuten. */
const retryAfter = (tries: number) => Math.min(300_000, 5000 * 3 ** Math.max(0, tries - 1));

export class McpRuntime {
  private state: McpState = { connections: [], status: {} };
  private readonly listeners = new Set<() => void>();
  private live = new Map<string, Live>();
  private refreshing: Promise<void> | undefined;
  private again = false;
  /** Beim Entfernen nicht gelöscht: Geheimnisse hier und Anmeldungen am Server. Jeder Abgleich versucht es wieder. */
  private readonly leftSecrets = new Set<string>();
  /** Kennung → Adresse des Servers, auf dem die Anmeldung noch liegt. */
  private readonly leftShared = new Map<string, string | undefined>();

  constructor(
    private readonly backend: ConnectionsBackend,
    private readonly secrets: () => Pick<SecretStore, "getSecret" | "setSecret"> = secretVault,
    private readonly fetchImpl?: typeof fetch,
    /** Anmeldung per Browser: Fetch für Token-Anfragen (Mac-App ohne CORS) und der Google-Client des Nutzers. */
    private readonly oauth: { fetch?: () => Promise<FetchLike | undefined>; googleClient?: () => Promise<StaticClient | undefined> } = {},
    /** Anmeldungen, die am Based-Server für alle Geräte liegen (connections/shared.ts). */
    private readonly shared?: SharedAccountsClient,
    /** Eigene Dienste, die über den Server dieses Macs laufen (connections/ownServices.ts). */
    private readonly mac?: { remove(id: string): Promise<void>; tidy(known: ReadonlySet<string>): void },
  ) {
    let last = shared?.getState().connections;
    shared?.subscribe(() => {
      const now = shared.getState().connections;
      if (now === last) return;
      last = now;
      void this.refresh().catch(() => undefined);
    });
  }

  notionConnection() {
    const c = this.state.connections.find(c => c.data.enabled && c.data.catalogID === "notion" &&
      c.data.url === "https://mcp.notion.com/mcp" && c.data.auth === "oauth");
    const conn = c && this.live.get(c.id)?.conn;
    return conn?.status === "ready" ? conn : undefined;
  }
  getState = (): McpState => this.state;
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  private set(patch: Partial<McpState>) {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn();
  }
  private setStatus(id: string, s: ConnectionStatus) {
    this.set({ status: { ...this.state.status, [id]: { ...s, ...this.placeOf(id) } } });
  }

  /** Records neu lesen und Verbindungen abgleichen (läuft nie doppelt; ein Aufruf währenddessen läuft danach). */
  refresh(): Promise<void> {
    if (this.refreshing) {
      this.again = true;
      return this.refreshing;
    }
    this.refreshing = this.doRefresh().finally(() => {
      this.refreshing = undefined;
      if (this.again) {
        this.again = false;
        return this.refresh();
      }
    });
    return this.refreshing;
  }

  /** Am Server schon geändert, im Arbeitsbereich noch nicht: Jeder Abgleich holt es nach (Astra, E4-007). */
  private readonly halfway = new Map<string, { from: string | undefined; patch: ConnectionPatch & { withSecret?: boolean } }>();

  private async doRefresh() {
    let list = await this.backend.agents<Connection[]>({ op: "connections" });
    for (const [id, { from, patch }] of this.halfway) {
      // Inzwischen anders geändert oder entfernt: Dann gilt das.
      if (list.find((c) => c.id === id)?.data.url !== from) { this.halfway.delete(id); continue; }
      await this.backend.agents({ op: "updateConnection", id, patch }).then(async () => {
        this.halfway.delete(id);
        list = await this.backend.agents<Connection[]>({ op: "connections" });
      }, () => undefined);
    }
    // Was entfernt, pausiert oder enger freigegeben wurde, gilt sofort, nicht erst nach der Antwort des Servers.
    const now = new Map(list.map((c) => [c.id, c]));
    if (this.state.connections.some((c) => JSON.stringify(now.get(c.id)?.data) !== JSON.stringify(c.data))) this.set({ connections: this.state.connections.flatMap((c) => now.get(c.id) ?? []) });
    // Eine Verbindung, die wieder da ist (von einem anderen Gerät, aus einer Sicherung), behält ihre Anmeldung.
    const used = new Set(list.flatMap((c) => [c.data.secretRef, oauthRefFor(c.id)]));
    for (const ref of this.leftSecrets) if (!used.has(ref)) await this.secrets().setSecret(ref, undefined).then(() => this.leftSecrets.delete(ref), () => undefined);
    // Was am Server liegt, einmal abwarten, aber nie lange: ohne Netz gilt der letzte Stand.
    if (this.shared) await Promise.race([this.shared.refresh().catch(() => undefined), new Promise((r) => setTimeout(r, 3000))]);
    const server = this.shared?.getState();
    for (const [id, from] of this.leftShared) {
      if (now.has(id) || this.shared!.url() !== from) continue;
      if (!server?.connections.some((x) => x.id === id)) { if (server?.available) this.leftShared.delete(id); }
      else void this.shared!.removeConnection(id).then(() => this.leftShared.delete(id), () => undefined);
    }
    this.mac?.tidy(new Set(now.keys()));
    const status: Record<string, ConnectionStatus> = {};
    const keep = new Set<string>();
    for (const c of list) {
      if (!c.data.enabled) {
        status[c.id] = { status: "disabled", tools: 0 };
        continue;
      }
      const own = c.data.service !== undefined, remote = this.shared?.find(c), address = addressOf(c);
      // Ein eigener Dienst wird nie direkt angesprochen: seine Anmeldung und die Netzsperre liegen am Server.
      if (own && (!remote || remote.own?.online === false)) {
        const cur = this.live.get(c.id);
        if (cur) { void cur.conn.close(); this.live.delete(c.id); }
        status[c.id] = { status: "failed", tools: 0, error: remote ? `${remote.own!.computer ?? "The computer it runs on"} is not reachable. Open Based there.` : !this.shared?.url() ? "Connect your Based server to use this service here." : server?.unreachable ? "Your Based server could not be reached." : "This service is not on your Based server. Open Edit to set it up again." };
        continue;
      }
      if (!address || (c.data.transport !== "http" && !own)) {
        status[c.id] = { status: "unsupported", tools: 0, error: "Needs the desktop app (local command)." };
        continue;
      }
      if (c.data.oauthClient === "google" && !trustedGoogleService(c)) {
        status[c.id] = { status: "failed", tools: 0, error: "Reconnect this service from the Google Workspace catalogue." };
        continue;
      }
      const token = !remote && c.data.secretRef ? await this.secrets().getSecret(c.data.secretRef).catch(() => undefined) : undefined;
      const signIn = !remote && c.data.auth === "oauth" ? await this.secrets().getSecret(oauthRefFor(c.id)).catch(() => undefined) : undefined;
      // Fehlt das Token, wird nicht ohne verbunden: der Dienst sähe sonst Anfragen, die niemandem gehören.
      if (!remote && (c.data.auth === "oauth" ? !signIn : c.data.secretRef && !token)) {
        const cur = this.live.get(c.id);
        if (cur) { void cur.conn.close(); this.live.delete(c.id); }
        const waiting = server?.unreachable && "Your Based server could not be reached.";
        status[c.id] = c.data.auth === "oauth"
          ? { status: "failed", tools: 0, error: waiting || "Not signed in yet.", signIn: true }
          : { status: "failed", tools: 0, error: waiting || (server?.available ? "The token is on another device. Enter it here, or use the connection on all devices there." : "Enter the token for this connection on this device.") };
        continue;
      }
      // Schlüssel ohne das Token selbst (nur ob es eins gibt und wie lang es ist, damit ein neues neu verbindet).
      const key = JSON.stringify([c.name, address, c.data.headerName ?? "", token ? token.length + ":" + hash(token) : "", signIn ? hash(signIn) : "", ...(remote ? [this.shared!.url() ?? "", remote.at] : [])]);
      keep.add(c.id);
      const cur = this.live.get(c.id);
      if (cur && cur.key === key && !this.worthRetrying(c.id, cur)) continue;
      if (cur) void cur.conn.close();
      const relay = remote ? this.shared!.fetchFor(c) : workspaceFetch(c, signIn);
      const provider = !relay && c.data.auth === "oauth" ? await this.provider(c) : undefined;
      const conn = new McpConnection(c.name, () => httpTransport(address, { token, headerName: c.data.headerName, fetch: relay ?? this.fetchImpl, authProvider: provider }), { timeoutMs: 30_000 });
      const live: Live = { instance: crypto.randomUUID(), key, conn, ready: Promise.resolve(), status: { status: "connecting", tools: 0 }, tries: cur?.key === key ? cur.tries : 0, again: 0 };
      // Mit Anmeldung: vorher das Token erneuern (über den Fetch ohne CORS), dann verbinden. Fehlt eine gültige
      // Anmeldung, heißt der Zustand „neu anmelden“.
      const before = provider ? this.renew(c, provider) : Promise.resolve();
      live.ready = before.then(() => conn.connect()).catch((e: unknown) => {
        if (this.live.get(c.id) !== live) return;
        if (remote && String((e as Error)?.message ?? e).endsWith(SHARED_SIGN_IN)) { if (c.data.auth === "oauth") this.needsSignIn.add(c.id); else conn.lastError = "The server did not accept the token. Check it and try again."; }
        else if (provider && (e instanceof SignInRequired || /sign in again|unauthorized|invalid_grant|401/i.test(String((e as Error)?.message ?? e)))) this.needsSignIn.add(c.id);
        else if (provider && conn.status !== "failed") { conn.status = "failed"; conn.lastError = String((e as Error)?.message ?? e).slice(0, 300); }
      }).finally(() => {
        if (this.live.get(c.id) !== live) return;
        live.status = this.statusOf(conn, c.id);
        live.tries = conn.status === "failed" ? live.tries + 1 : 0;
        live.again = Date.now() + retryAfter(live.tries);
        this.setStatus(c.id, live.status);
      });
      this.live.set(c.id, live);
    }
    // Earlier handshakes may have finished while we awaited later secrets.
    // Snapshot each live status only after the last await in this batch.
    for (const [id, l] of this.live) {
      if (keep.has(id)) {
        status[id] = l.status;
        continue;
      }
      void l.conn.close();
      this.live.delete(id);
    }
    this.set({ connections: list, status });
    this.set({ status: Object.fromEntries(Object.entries(this.state.status).map(([id, s]) => [id, { ...s, ...this.placeOf(id) }])) });
  }

  /** Ohne Netz oder bei einem kurz abwesenden Dienst gescheitert: neu versuchen. Eine abgelaufene Anmeldung hilft das nicht. */
  private worthRetrying(id: string, l: Live): boolean {
    // The server can publish a changed sign-in while connect() is still settling.
    // Let its handler classify the failure before replacing the pending attempt.
    return l.status.status !== "connecting" && l.conn.status === "failed" && !this.needsSignIn.has(id) && Date.now() >= l.again;
  }

  /** Das Netz ist wieder da: Gescheitertes gleich noch einmal, ohne die Pause abzuwarten. */
  retryNow(): Promise<void> {
    for (const l of this.live.values()) l.again = 0;
    return this.refresh();
  }

  private placeOf(id: string): Pick<ConnectionStatus, "place"> {
    const c = this.state.connections.find((x) => x.id === id);
    if (!c || !this.shared?.getState().available) return {};
    if (this.shared.find(c)) return { place: "everywhere" };
    if (c.data.service) return {};
    return c.data.transport === "http" ? { place: "device" } : {};
  }

  private readonly needsSignIn = new Set<string>();

  private statusOf(conn: McpConnection, id?: string): ConnectionStatus {
    if (id && this.needsSignIn.has(id) && conn.status !== "ready") return { status: "failed", tools: 0, error: "Sign in again.", signIn: true };
    if (id) this.needsSignIn.delete(id);
    return { status: conn.status, tools: conn.tools.length, error: conn.lastError, server: conn.serverName };
  }

  private async provider(c: Connection): Promise<BasedOAuthProvider> {
    const client = c.data.oauthClient === "google" ? await this.oauth.googleClient?.() : undefined;
    return new BasedOAuthProvider({
      key: oauthRefFor(c.id), name: c.name, vault: this.secrets(), redirectUrl: "", scopes: c.data.scopes, client,
      ...(c.data.oauthClient === "google" ? { authParams: { ...GOOGLE_AUTH_PARAMS } } : {}),
    });
  }

  /** Token erneuern, falls es ein Refresh-Token gibt; ohne gültige Anmeldung wirft das SignInRequired. */
  private async renew(c: Connection, provider: BasedOAuthProvider): Promise<void> {
    const t = await provider.tokens();
    if (!t?.refresh_token) return;
    this.needsSignIn.delete(c.id);
    const fetchFn = await this.oauth.fetch?.();
    await renewSignIn(c.data.url!, provider, c.data.scopes, fetchFn);
  }

  /** Drive REST uses the same consent and allowlists as the Google Drive catalog connector.
   *  No other connector, custom endpoint or disabled connection may lend its token. */
  googleDrive(scope: { agent?: AgentData; project?: ProjectData } = {}): Connection | undefined {
    return connectionsFor(this.state.connections, scope).find((c) => c.data.catalogID === "google-drive"
      && c.data.url === "https://drivemcp.googleapis.com/mcp/v1" && c.data.auth === "oauth" && c.data.oauthClient === "google");
  }

  async googleDriveToken(id: string, renew: boolean, scope: { agent?: AgentData; project?: ProjectData } = {}): Promise<string> {
    const c = this.googleDrive(scope);
    if (!c || c.id !== id) throw new Error("Connect Google Drive and allow access first.");
    const provider = await this.provider(c);
    if (renew) await this.renew(c, provider);
    const token = (await provider.tokens())?.access_token;
    if (!token || this.googleDrive(scope)?.id !== id) throw new Error("Sign in to Google Drive again in Connections.");
    return token;
  }

  /** Wartet höchstens `ms`, bis laufende Verbindungsaufbauten fertig sind (vor einem Turn). */
  async ready(ms = 4000): Promise<void> {
    if ([...this.live].some(([id, l]) => this.worthRetrying(id, l))) void this.refresh().catch(() => undefined);
    // Eine Frist für beides: Abgleich und Aufbau (Astra, E4-016).
    const all = async () => {
      if (this.refreshing) await this.refreshing.catch(() => undefined);
      await Promise.all([...this.live.values()].map((l) => l.ready));
    };
    await Promise.race([all(), new Promise((r) => setTimeout(r, ms))]);
  }

  private permitted(scope: Scope) {
    return connectionsFor(this.state.connections, scope)
      .filter(c => c.data.catalogID !== "google-drive" || (this.serverDrive(c.id) ? this.serverDrive(c.id) !== "off" : allowGoogleMcp(c.id)));
  }

  /** Liegt die Anmeldung für Google Drive am Based-Server: was KI dort darf. Sonst gilt die Einstellung des Geräts (googleAccess.ts). */
  serverDrive(id: string): DriveAccess | undefined {
    const c = this.state.connections.find((x) => x.id === id);
    return c && this.shared?.find(c)?.access;
  }
  async setServerDrive(id: string, access: DriveAccess): Promise<void> {
    if (!this.shared) throw new Error("Connect your Based server first (Settings → Sync & server).");
    await this.shared.setDriveAccess(id, access);
  }
  /** Eine Anfrage der Dateiansicht über den Based-Server, nie für Agenten: die nutzen Googles MCP-Werkzeuge. */
  serverDriveFile(id: string, path: string, upload?: Blob): Promise<Response> {
    if (!this.shared || this.googleDrive()?.id !== id) throw new Error("Connect Google Drive and allow access first.");
    return this.shared.driveFile(id, path, upload);
  }

  /** Host-selected reads only. A grant is bound to the exact connection instance
   *  and tool, even when two accounts have the same display name. */
  artifactReaders(scope: () => Scope | undefined): ArtifactReader[] {
    const allowed = () => {
      const current = scope();
      return current ? this.permitted(current) : [];
    };
    const readers: ArtifactReader[] = [];
    for (const c of allowed()) {
      const live = this.live.get(c.id);
      if (!live || live.conn.status !== "ready") continue;
      for (const t of live.conn.tools) {
        if (!t.readOnly || live.conn.tools.filter(other => other.name === t.name).length !== 1) continue;
        readers.push({
          id: live.instance + ":" + t.name,
          label: c.name + " · " + t.name + " · " + c.id.slice(0, 6),
          schema: t.inputSchema, description: t.description,
          read: async (input, signal) => {
            const check = () => {
              if (signal.aborted || this.live.get(c.id) !== live || live.conn.status !== "ready" ||
                !allowed().some(entry => entry.id === c.id) || !live.conn.tools.includes(t) || !t.readOnly)
                throw new Error("This connection is no longer available.");
            };
            check();
            const result = await live.conn.call(t.name, input, signal);
            check();
            if (result.isError) throw new Error("The data source could not complete the request.");
            if (result.text.length > 256000) throw new Error("Request a smaller result.");
            return result.text;
          },
        });
      }
    }
    return readers;
  }

  /** Werkzeuge der bereiten Connections (Chat: alle eingeschalteten; Agenten: freigegebene, siehe connectionsFor). */
  tools(scope: { agent?: AgentData; project?: ProjectData } = {}): ToolHost | undefined {
    const permitted = () => this.permitted(scope);
    const allowed = permitted();
    const ready = [...this.live.entries()].filter(([id, l]) => allowed.some((c) => c.id === id) && l.conn.status === "ready");
    if (!ready.length) return;
    const tools = new McpToolHost(ready.map(([, l]) => l.conn));
    // A running turn may outlive sharing, folder permission or the connection itself.
    // Liegt Drive am Server und ist nur Lesen erlaubt, fehlen die ändernden Werkzeuge.
    const barred = (name: string) => tools.isWrite(name) && ready.some(([id, l]) => tools.belongsTo(name, l.conn) && this.serverDrive(id) === "read");
    return {
      specs: tools.specs.filter((s) => !barred(s.name)),
      isWrite: (name) => tools.isWrite(name),
      // Änderungen in einem eigenen Dienst brauchen immer ein Ja, auch bei „Work freely“ (am Server gilt dasselbe).
      asks: (name) => tools.isWrite(name) && ready.some(([id, l]) => tools.belongsTo(name, l.conn) && allowed.some((c) => c.id === id && c.data.service !== undefined)),
      call: async (name, input, signal) => {
        const source = ready.find(([, l]) => tools.belongsTo(name, l.conn));
        if (!source) return { text: "Unknown tool " + name, isError: true };
        const [id, live] = source;
        const drive = allowed.some(c => c.id === id && c.data.catalogID === "google-drive");
        const denied = { text: drive ? "Drive access changed." : "Connection access changed.", isError: true };
        const valid = () => !signal?.aborted && this.live.get(id) === live && permitted().some(c => c.id === id);
        if (!valid() || barred(name)) return denied;
        const { connection, tool } = tools.origin(name) ?? { connection: "Google Drive", tool: name };
        if (drive && tools.isWrite(name) && !await askUser(driveQuestion(connection, tool, input),
          { title: "Allow this Google Drive change?", okLabel: "Allow change" })) return { text: "Cancelled.", isError: true };
        // Während die Frage offen war, kann der Zugriff enger geworden sein.
        if (!valid() || barred(name)) return denied;
        const result = await tools.call(name, input, signal);
        return valid() ? result : denied;
      },
    };
  }

  // MARK: Einstellungen

  /** Kann diese Verbindung von hier aus auf allen Geräten gelten? */
  canShare(c: Pick<Connection, "data">): boolean { return Boolean(this.shared?.canShare()) && shareableConnection(c, this.shared?.getState().drive); }

  /**
   * Anmeldung vom Gerät an den Based-Server geben, für alle Geräte und die Agenten dort. Danach vergisst dieses Gerät
   * sie: zwei Stellen, die dasselbe Refresh-Token erneuern, würden sich gegenseitig abmelden.
   */
  async share(id: string): Promise<void> {
    const c = (await this.backend.agents<Connection[]>({ op: "connections" })).find((x) => x.id === id);
    if (!c?.data.url || !this.shared || !this.canShare(c)) throw new Error("This connection can only be used on this device.");
    // Der Server kennt keine Auswahl einzelner Ordner. Eine engere Freigabe wird beim Umziehen nie stillschweigend weiter.
    const drive = c.data.catalogID === "google-drive" ? googleAccess(c.id) : undefined;
    if (drive?.folders && drive.mode !== "off") throw new Error("AI access to Google Drive is limited to chosen folders on this device. Allow all accessible folders in Drive → AI access first, or keep it on this device.");
    const ref = c.data.auth === "oauth" ? oauthRefFor(c.id) : c.data.secretRef;
    const secret = ref ? await this.secrets().getSecret(ref) : undefined;
    if (ref && !secret) throw new Error(c.data.auth === "oauth" ? "Sign in on this device first." : "Enter the token first.");
    // Beim erneuten Anmelden bleibt, was am Server schon eingestellt ist.
    const access = this.serverDrive(c.id) ? undefined : drive?.mode;
    await this.shared.putConnection(c.id, c.data.url, await this.grant(c, secret), access);
    if (ref) {
      // Inzwischen neu angemeldet oder ein neues Token: Das neue zieht um, bevor es hier gelöscht wird.
      let sent = secret, latest = await this.secrets().getSecret(ref);
      for (; latest && latest !== sent; latest = await this.secrets().getSecret(ref)) {
        await this.shared.putConnection(c.id, c.data.url, await this.grant(c, latest), access);
        sent = latest;
      }
      await this.secrets().setSecret(ref, undefined);
    }
    await this.refresh();
  }

  private async grant(c: Connection, secret: string | undefined): Promise<SharedGrant> {
    if (c.data.auth !== "oauth") return secret ? { auth: "token", token: secret, headerName: c.data.headerName } : { auth: "none" };
    const link = readLink(secret);
    if (link) return { auth: "google", accountID: link.accountID, service: link.service, key: link.key };
    const { tokens, client, redirect } = JSON.parse(secret!) as OAuthRecord;
    const own = c.data.oauthClient === "google" ? await this.oauth.googleClient?.() : undefined;
    return { auth: "oauth", oauth: { tokens, client, redirect }, client: own, scopes: c.data.scopes };
  }

  /** Mit `everywhere` geht das Token gleich an den Based-Server. Kann der es nicht (mehr) führen, bleibt es verschlüsselt auf diesem Gerät. */
  async add(input: NewConnection, token?: string, everywhere = false): Promise<Connection> {
    const id = globalThis.crypto.randomUUID();
    const withSecret = Boolean(token?.trim()) || input.withSecret === true;
    const c = await this.backend.agents<Connection>({ op: "addConnection", id, input: { ...input, withSecret } });
    const secret = token?.trim();
    if (everywhere) await this.shared?.refresh();
    if (everywhere && this.shared && this.canShare(c)) {
      try { await this.shared.putConnection(c.id, c.data.url!, secret ? { auth: "token", token: secret, headerName: c.data.headerName } : { auth: "none" }); }
      catch (e) {
        await this.backend.agents({ op: "removeConnection", id: c.id });
        throw e;
      }
    } else if (secret && c.data.secretRef) {
      try { await this.secrets().setSecret(c.data.secretRef, secret); }
      catch (e) {
        await this.backend.agents({ op: "removeConnection", id: c.id });
        throw e;
      }
    }
    await this.refresh();
    return c;
  }

  /** Eigener Dienst: `store` legt ihn am Server (und am Mac) ab, bevor die Verbindung gilt. */
  async addOwn(input: NewConnection, store: (id: string) => Promise<void>): Promise<Connection> {
    const id = globalThis.crypto.randomUUID();
    const c = await this.backend.agents<Connection>({ op: "addConnection", id, input });
    try { await store(id); }
    catch (e) { await this.backend.agents({ op: "removeConnection", id }); throw e; }
    await this.refresh();
    return c;
  }
  async updateOwn(id: string, patch: ConnectionPatch, store: (id: string) => Promise<void>): Promise<void> {
    // Nimmt der Arbeitsbereich gerade nichts an, scheitert schon dieser leere Schritt; er ändert nichts.
    await this.backend.agents({ op: "updateConnection", id, patch: {} });
    await store(id);
    await this.backend.agents({ op: "updateConnection", id, patch });
    await this.refresh();
  }

  async update(id: string, patch: ConnectionPatch, token?: string): Promise<void> {
    const withToken = token !== undefined && token.trim() !== "";
    const before = (await this.backend.agents<Connection[]>({ op: "connections" })).find((x) => x.id === id);
    const remote = before && this.shared?.find(before);
    const moved = patch.url !== undefined && patch.url !== before?.data.url;
    if (remote && (withToken || moved)) {
      if (moved && !withToken && remote.auth !== "none") throw new Error("Enter the token again. Based does not send a saved token to another address.");
      // Erst prüfen, was der Record annimmt: Danach kennt der Server die alte Adresse und ihr Token nicht mehr.
      const problem = validateConnection({ name: patch.name ?? before.name, transport: before.data.transport, url: patch.url ?? before.data.url });
      if (problem) throw new Error(problem);
      // Nimmt der Arbeitsbereich gerade nichts an, scheitert schon dieser leere Schritt; er ändert nichts.
      await this.backend.agents({ op: "updateConnection", id, patch: {} });
      await this.shared!.putConnection(id, patch.url ?? remote.url, withToken ? { auth: "token", token: token.trim(), headerName: before.data.headerName } : { auth: "none" });
      const change = withToken ? { ...patch, withSecret: true } : patch;
      this.halfway.delete(id);
      try { await this.backend.agents({ op: "updateConnection", id, patch: change }); }
      catch {
        this.halfway.set(id, { from: before.data.url, patch: change });
        void this.refresh().catch(() => undefined);
        throw new Error("Your Based server has the change, but this workspace could not save it yet. Based tries again while it is open.");
      }
      return this.refresh();
    }
    if (moved && before) {
      if (before.data.secretRef && !withToken) throw new Error("Enter the token again. Based does not send a saved token to another address.");
      return this.move(before, patch, token?.trim());
    }
    // Erst das Token, dann der Record: Scheitert eines, bleibt die Verbindung, wie sie war.
    const ref = secretRefFor(id);
    const old = withToken && before ? await this.secrets().getSecret(ref) : undefined;
    const staged = withToken && before ? token.trim() : undefined;
    // Nur das eigene Token geht zurück, nie ein neueres, das inzwischen gespeichert wurde.
    const back = async (value: string | undefined) => { if (staged && await this.secrets().getSecret(ref) === staged) await this.secrets().setSecret(ref, value); };
    if (staged) await this.secrets().setSecret(ref, staged);
    let c: Connection | undefined;
    try { c = await this.backend.agents<Connection | undefined>({ op: "updateConnection", id, patch: withToken ? { ...patch, withSecret: true } : patch }); }
    catch (e) {
      await back(old);
      throw e;
    }
    // Inzwischen entfernt: Von ihr bleibt auch kein Token hier.
    if (!c) await back(undefined);
    await this.refresh();
  }

  /** Neue Adresse: erst das alte Geheimnis weg, dann der Record, dann das neue. Ein Abgleich dazwischen findet keins. */
  private async move(before: Connection, patch: ConnectionPatch, token: string | undefined): Promise<void> {
    const ref = before.data.auth === "oauth" ? oauthRefFor(before.id) : before.data.secretRef;
    const old = ref ? await this.secrets().getSecret(ref) : undefined;
    if (ref) await this.secrets().setSecret(ref, undefined);
    let c: Connection | undefined;
    try { c = await this.backend.agents<Connection | undefined>({ op: "updateConnection", id: before.id, patch: token ? { ...patch, withSecret: true } : patch }); }
    catch (e) {
      if (ref && old) await this.secrets().setSecret(ref, old);
      throw e;
    }
    // Ein Abgleich, der noch die alte Adresse gelesen hat, darf das neue Token nicht sehen.
    if (this.refreshing) await this.refreshing.catch(() => undefined);
    if (token && c?.data.secretRef) await this.secrets().setSecret(c.data.secretRef, token);
    await this.refresh();
  }

  async remove(id: string): Promise<void> {
    const c = this.state.connections.find((x) => x.id === id);
    await this.backend.agents({ op: "removeConnection", id });
    const refs = [c?.data.secretRef, c?.data.auth === "oauth" ? oauthRefFor(id) : undefined].filter((r) => r !== undefined);
    // Was sich hier nicht löschen lässt, hält das Trennen nicht auf.
    for (const ref of refs) await this.secrets().setSecret(ref, undefined).catch(() => this.leftSecrets.add(ref));
    const from = this.shared?.url();
    // Erreicht das den Server nicht, versucht es jeder Abgleich wieder; nach einer Woche ohne Record vergisst er die Anmeldung selbst.
    if (this.shared?.getState().connections.some((x) => x.id === id)) await this.shared.removeConnection(id).catch(() => this.leftShared.set(id, from));
    await this.mac?.remove(id);
    await this.refresh();
    if (refs.some((ref) => this.leftSecrets.has(ref))) throw new Error(`${c!.name} is removed, but its saved sign-in could not be deleted from this device yet. Based tries again while it is open.`);
  }

  /** One refresh opens every newly authorized transport. Wait only for the selected services. */
  async verifyNew(ids: readonly string[]) {
    if (this.refreshing) await this.refreshing;
    await this.refresh();
    await Promise.all(ids.map(id => this.live.get(id)?.ready));
    return this.state.status;
  }

  /** Neu verbinden (Knopf „Test“) und den Zustand liefern. */
  async verify(id: string): Promise<void> {
    const result = await this.test(id);
    if (result.status !== "ready") throw new Error(result.error || "Connection is not ready. Try again.");
  }

  async test(id: string): Promise<ConnectionStatus> {
    const l = this.live.get(id);
    if (l) {
      await l.conn.close();
      this.live.delete(id);
    }
    await this.refresh();
    await this.live.get(id)?.ready;
    return this.state.status[id] ?? { status: "failed", tools: 0, error: "Unknown connection." };
  }

  async close() {
    for (const l of this.live.values()) await l.conn.close();
    this.live.clear();
  }
}

/** Was sich in Drive ändern würde, zum Lesen: jede Angabe in ihrer eigenen Zeile, keine ausgelassen. Weitere Zeilen eines Werts sind eingerückt (mit festen Leerzeichen: der Dialog fasst andere zusammen). */
function driveQuestion(connection: string, tool: string, input: JSONValue): string {
  const text = (v: JSONValue) => (typeof v === "string" ? v : JSON.stringify(v, null, 2)).replace(/\r\n?|[\u2028\u2029]/g, "\n").replace(/\n/g, "\n\u00a0\u00a0\u00a0\u00a0");
  const words = (s: string) => humanize(s.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase());
  const given = input && typeof input === "object" && !Array.isArray(input) ? Object.entries(input).map(([k, v]) => `${words(k).replace(/\s+/g, " ")}: ${text(v)}`) : [text(input)];
  return [`${words(tool)} in “${connection}”`, ...given].join("\n");
}

/** Kurzer, nicht umkehrbarer Fingerabdruck (nur zum Erkennen eines geänderten Tokens im Speicher). */
function hash(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

let shared: McpRuntime | undefined;
export const activeMcpRuntime = () => shared;
/** Die eine Laufzeit der App; folgt Änderungen an den Records (lokal, anderer Tab, Sync). */
export function mcpRuntime(client: ConnectionsBackend & { subscribe(fn: () => void): () => void; getState(): { agents?: unknown } }): McpRuntime {
  if (!shared) {
    const rt = new McpRuntime(client, secretVault, undefined, {
      fetch: () => import("../connections/oauth.js").then((m) => m.oauthFetch()),
      googleClient: () => import("../connections/oauth.js").then((m) => m.googleClient.get()),
    }, sharedAccounts(), ownOnMac());
    shared = rt;
    let last = client.getState().agents;
    client.subscribe(() => {
      const now = client.getState().agents;
      if (now !== last) {
        last = now;
        void rt.refresh().catch(() => undefined);
      }
    });
    globalThis.addEventListener?.("online", () => void rt.retryNow().catch(() => undefined));
    void rt.refresh().catch(() => undefined);
  }
  return shared;
}
