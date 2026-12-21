// BSD-222: MCP-Connections im Hauptthread (wie die Modell-Engine: Netz und Geheimnisse leben hier, nie im Worker).
// Hält je eingeschalteter HTTP-Connection eine Verbindung (im Hintergrund aufgebaut, bei geänderter URL/Token neu),
// liefert die Werkzeuge als ToolHost für Chat und Agenten und meldet den Zustand für die Einstellungen.
// Records (Name, URL, Freigaben) kommen aus dem Store-Worker; das Token aus der verschlüsselten Ablage
// (shell/secrets.ts) unter `secretRef`. stdio-Server brauchen die Desktop-Hülle (noch nicht angebunden).
import type { JSONValue } from "@based/core";
import { connectionsFor, type AgentData, type Connection, type ConnectionPatch, type NewConnection, type ProjectData, type ToolHost } from "@based/brain";
import { oauthRefFor } from "@based/brain";
import { BasedOAuthProvider, GOOGLE_AUTH_PARAMS, httpTransport, McpConnection, McpToolHost, renewSignIn, SignInRequired, type FetchLike, type McpStatus, type StaticClient } from "@based/brain/mcp";
import type { SecretStore } from "../shell/secrets.js";
import { workspaceFetch } from "../connections/googleServer.js";
import { trustedGoogleService } from "../connections/googleWorkspace.js";
import { allowGoogleMcp } from "../drive/googleAccess.js";
import { askUser } from "../shell/prompts.js";
import { secretVault } from "../shell/storage.js";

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
}

export class McpRuntime {
  private state: McpState = { connections: [], status: {} };
  private readonly listeners = new Set<() => void>();
  private live = new Map<string, Live>();
  private refreshing: Promise<void> | undefined;
  private again = false;

  constructor(
    private readonly backend: ConnectionsBackend,
    private readonly secrets: () => Pick<SecretStore, "getSecret" | "setSecret"> = secretVault,
    private readonly fetchImpl?: typeof fetch,
    /** Anmeldung per Browser: Fetch für Token-Anfragen (Mac-App ohne CORS) und der Google-Client des Nutzers. */
    private readonly oauth: { fetch?: () => Promise<FetchLike | undefined>; googleClient?: () => Promise<StaticClient | undefined> } = {},
  ) {}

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
    this.set({ status: { ...this.state.status, [id]: s } });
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

  private async doRefresh() {
    const list = await this.backend.agents<Connection[]>({ op: "connections" });
    const status: Record<string, ConnectionStatus> = {};
    const keep = new Set<string>();
    for (const c of list) {
      if (!c.data.enabled) {
        status[c.id] = { status: "disabled", tools: 0 };
        continue;
      }
      if (c.data.transport !== "http" || !c.data.url) {
        status[c.id] = { status: "unsupported", tools: 0, error: "Needs the desktop app (local command)." };
        continue;
      }
      if (c.data.oauthClient === "google" && !trustedGoogleService(c)) {
        status[c.id] = { status: "failed", tools: 0, error: "Reconnect this service from the Google Workspace catalogue." };
        continue;
      }
      const token = c.data.secretRef ? await this.secrets().getSecret(c.data.secretRef).catch(() => undefined) : undefined;
      const signIn = c.data.auth === "oauth" ? await this.secrets().getSecret(oauthRefFor(c.id)).catch(() => undefined) : undefined;
      if (c.data.auth === "oauth" && !signIn) {
        const cur = this.live.get(c.id);
        if (cur) { void cur.conn.close(); this.live.delete(c.id); }
        status[c.id] = { status: "failed", tools: 0, error: "Not signed in yet.", signIn: true };
        continue;
      }
      // Schlüssel ohne das Token selbst (nur ob es eins gibt und wie lang es ist, damit ein neues neu verbindet).
      const key = JSON.stringify([c.name, c.data.url, c.data.headerName ?? "", token ? token.length + ":" + hash(token) : "", signIn ? hash(signIn) : ""]);
      keep.add(c.id);
      const cur = this.live.get(c.id);
      if (cur && cur.key === key) continue;
      if (cur) void cur.conn.close();
      const relay = workspaceFetch(c, signIn);
      const provider = !relay && c.data.auth === "oauth" ? await this.provider(c) : undefined;
      const conn = new McpConnection(c.name, () => httpTransport(c.data.url!, { token, headerName: c.data.headerName, fetch: relay ?? this.fetchImpl, authProvider: provider }), { timeoutMs: 30_000 });
      const live: Live = { instance: crypto.randomUUID(), key, conn, ready: Promise.resolve(), status: { status: "connecting", tools: 0 } };
      // Mit Anmeldung: vorher das Token erneuern (über den Fetch ohne CORS), dann verbinden. Fehlt eine gültige
      // Anmeldung, heißt der Zustand „neu anmelden“.
      const before = provider ? this.renew(c, provider) : Promise.resolve();
      live.ready = before.then(() => conn.connect()).catch((e: unknown) => {
        if (this.live.get(c.id) !== live) return;
        if (provider && (e instanceof SignInRequired || /sign in again|unauthorized|invalid_grant|401/i.test(String((e as Error)?.message ?? e)))) this.needsSignIn.add(c.id);
        else if (provider && conn.status !== "failed") { conn.status = "failed"; conn.lastError = String((e as Error)?.message ?? e).slice(0, 300); }
      }).finally(() => {
        if (this.live.get(c.id) !== live) return;
        live.status = this.statusOf(conn, c.id);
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
    if (this.refreshing) await this.refreshing.catch(() => undefined);
    const all = Promise.all([...this.live.values()].map((l) => l.ready));
    await Promise.race([all, new Promise((r) => setTimeout(r, ms))]);
  }

  private permitted(scope: Scope) {
    return connectionsFor(this.state.connections, scope)
      .filter(c => c.data.catalogID !== "google-drive" || allowGoogleMcp(c.id));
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
    return {
      specs: tools.specs,
      isWrite: (name) => tools.isWrite(name),
      call: async (name, input, signal) => {
        const source = ready.find(([, l]) => tools.belongsTo(name, l.conn));
        if (!source) return { text: "Unknown tool " + name, isError: true };
        const [id, live] = source;
        const drive = allowed.some(c => c.id === id && c.data.catalogID === "google-drive");
        const denied = { text: drive ? "Drive access changed." : "Connection access changed.", isError: true };
        const valid = () => !signal?.aborted && this.live.get(id) === live && permitted().some(c => c.id === id);
        if (!valid()) return denied;
        if (drive && tools.isWrite(name) && !await askUser((tools.origin(name)?.tool ?? name) + "\n" + JSON.stringify(input, null, 2),
          { title: "Allow this Google Drive change?", okLabel: "Allow change" })) return { text: "Cancelled.", isError: true };
        if (!valid()) return denied;
        const result = await tools.call(name, input, signal);
        return valid() ? result : denied;
      },
    };
  }

  // MARK: Einstellungen

  async add(input: NewConnection, token?: string): Promise<Connection> {
    const id = globalThis.crypto.randomUUID();
    const withSecret = Boolean(token?.trim()) || input.withSecret === true;
    const c = await this.backend.agents<Connection>({ op: "addConnection", id, input: { ...input, withSecret } });
    if (token?.trim() && c.data.secretRef) await this.secrets().setSecret(c.data.secretRef, token.trim());
    await this.refresh();
    return c;
  }

  async update(id: string, patch: ConnectionPatch, token?: string): Promise<void> {
    const withToken = token !== undefined && token.trim() !== "";
    const c = await this.backend.agents<Connection | undefined>({ op: "updateConnection", id, patch: withToken ? { ...patch, withSecret: true } : patch });
    if (withToken && c?.data.secretRef) await this.secrets().setSecret(c.data.secretRef, token.trim());
    await this.refresh();
  }

  async remove(id: string): Promise<void> {
    const c = this.state.connections.find((x) => x.id === id);
    await this.backend.agents({ op: "removeConnection", id });
    if (c?.data.secretRef) await this.secrets().setSecret(c.data.secretRef, undefined);
    if (c?.data.auth === "oauth") await this.secrets().setSecret(oauthRefFor(c.id), undefined);
    await this.refresh();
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
    });
    shared = rt;
    let last = client.getState().agents;
    client.subscribe(() => {
      const now = client.getState().agents;
      if (now !== last) {
        last = now;
        void rt.refresh().catch(() => undefined);
      }
    });
    void rt.refresh().catch(() => undefined);
  }
  return shared;
}
