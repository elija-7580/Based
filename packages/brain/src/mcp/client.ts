// BSD-222: Based als MCP-Client (Port von Swift `MCPClient`, aber über das offizielle SDK statt eigenem JSON-RPC).
// Eine Verbindung zu einem MCP-Server: verbinden, Werkzeuge auflisten (alle Seiten), Werkzeug aufrufen, trennen.
// Der Transport ist austauschbar: Streamable HTTP (Browser, Server) hier; stdio liefert die Hülle (Tauri/Server),
// Tests nehmen ein In-Memory-Paar. Geheimnisse (Token) kommen nur in den Transport, nie in Meldungen oder Logs.
import type { JSONValue } from "@based/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type { ToolResult } from "../engine.js";

import { clearNotion, inheritNotionQueue, NOTION_ENDPOINT, notionRetryAfter } from "./notion-live.js";
const notionTransports = new WeakMap<Transport,{ retry?: (s:string|null)=>void }>();

export const CLIENT_INFO = { name: "Based", version: "0.3.0" } as const;

export interface McpTool {
  name: string;
  description: string;
  inputSchema: JSONValue;
  /** Laut Server nur lesend (`annotations.readOnlyHint`); sonst gilt das Werkzeug als schreibend. */
  readOnly: boolean;
}

export type McpStatus = "idle" | "connecting" | "ready" | "failed" | "closed";

export interface HttpTransportOptions {
  /** Geheimnis für den Server (z. B. GitHub-Token); ohne: kein Auth-Header. */
  token?: string | undefined;
  /** Header für das Token (Standard `Authorization` mit `Bearer `). */
  headerName?: string | undefined;
  fetch?: typeof fetch | undefined;
  /** Anmeldung per Browser (oauth.ts): Token und Refresh übernimmt das SDK. */
  authProvider?: OAuthClientProvider | undefined;
}

/** Streamable-HTTP-Transport (MCP 2025-03-26 und neuer). */
export function httpTransport(url: string, opts: HttpTransportOptions = {}): Transport {
  const headers: Record<string, string> = {};
  if (opts.token) {
    const name = opts.headerName?.trim() || "Authorization";
    headers[name] = name.toLowerCase() === "authorization" ? `Bearer ${opts.token}` : opts.token;
  }
  const meta: {retry?: (s:string|null)=>void} = {};
  const notion = new URL(url).hostname === new URL(NOTION_ENDPOINT).hostname;
  const wrapped: typeof fetch = async (input,init) => {
    const reply = await (opts.fetch ?? fetch)(input,init);
    if (reply.status === 429) meta.retry?.(reply.headers.get("retry-after"));
    return reply;
  };
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers },
    ...(notion ? {fetch:wrapped} : opts.fetch ? { fetch: opts.fetch } : {}),
    ...(opts.authProvider ? { authProvider: opts.authProvider } : {}),
  });
  if (notion) { notionTransports.set(transport,meta); inheritNotionQueue(transport,opts.fetch); }
  return transport;
}

export interface McpClientOptions {
  /** Zeitgrenze je Anfrage in ms (Standard 60 s). */
  timeoutMs?: number;
}

/** Text einer `tools/call`-Antwort (wie Swift: Text, Bild als Platzhalter, Ressource als Text oder URI). */
export function toolResultText(result: { content?: unknown; structuredContent?: unknown; toolResult?: unknown }): string {
  const content = Array.isArray(result.content) ? (result.content as Record<string, unknown>[]) : [];
  const parts = content.map((c) => {
    switch (c.type) {
      case "text": return typeof c.text === "string" ? c.text : "";
      case "image": return `[image ${typeof c.mimeType === "string" ? c.mimeType : ""}]`.replace(" ]", "]");
      case "audio": return `[audio ${typeof c.mimeType === "string" ? c.mimeType : ""}]`.replace(" ]", "]");
      case "resource": {
        const r = (c.resource ?? {}) as Record<string, unknown>;
        return typeof r.text === "string" ? r.text : typeof r.uri === "string" ? r.uri : "";
      }
      case "resource_link": return typeof c.uri === "string" ? `${typeof c.name === "string" ? c.name + ": " : ""}${c.uri}` : "";
      default: return JSON.stringify(c);
    }
  }).filter((s) => s !== "");
  if (parts.length > 0) return parts.join("\n");
  if (result.structuredContent !== undefined) return JSON.stringify(result.structuredContent);
  if (result.toolResult !== undefined) return JSON.stringify(result.toolResult);
  return "";
}

/** Fehlermeldung ohne Geheimnisse (das Token steht nie in der URL; Header gibt das SDK nicht aus). */
function message(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  return m.length > 300 ? m.slice(0, 300) + "…" : m;
}

export class McpConnection {
  status: McpStatus = "idle";
  notion = false;
  lastError: string | undefined;
  tools: McpTool[] = [];
  serverName: string | undefined;
  private client: Client | undefined;
  private connecting: Promise<void> | undefined;

  constructor(readonly name: string, private readonly transport: () => Transport, private readonly opts: McpClientOptions = {}) {}

  /** Verbinden und Werkzeuge laden (mehrfach aufrufbar; läuft nur einmal gleichzeitig). */
  connect(): Promise<void> {
    if (this.status === "ready") return Promise.resolve();
    this.connecting ??= this.doConnect().finally(() => { this.connecting = undefined; });
    return this.connecting;
  }

  private async doConnect() {
    this.status = "connecting";
    this.lastError = undefined;
    const client = new Client(CLIENT_INFO, { capabilities: {} });
    try {
      const transport = this.transport();
      const meta = notionTransports.get(transport);
      this.notion = !!meta;
      if(meta)inheritNotionQueue(this,transport);
      if (meta) meta.retry = value => notionRetryAfter(this,value);
      await client.connect(transport, { timeout: this.opts.timeoutMs ?? 60_000 });
      this.client = client;
      this.serverName = client.getServerVersion()?.name;
      await this.refreshTools();
      this.status = "ready";
    } catch (e) {
      this.status = "failed";
      this.lastError = message(e);
      this.client = undefined;
      await client.close().catch(() => {});
      throw new Error(`${this.name}: ${this.lastError}`);
    }
  }

  /** Alle Werkzeuge (über alle Seiten der Liste). */
  async refreshTools(): Promise<McpTool[]> {
    const client = this.client;
    if (!client) throw new Error(`${this.name}: not connected`);
    const out: McpTool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 100; page++) {
      const r = await client.listTools(cursor ? { cursor } : {}, { timeout: this.opts.timeoutMs ?? 60_000 });
      for (const t of r.tools) {
        out.push({
          name: t.name,
          description: t.description ?? t.title ?? "",
          inputSchema: (t.inputSchema ?? { type: "object" }) as JSONValue,
          readOnly: t.annotations?.readOnlyHint === true,
        });
      }
      cursor = r.nextCursor;
      if (!cursor) break;
    }
    this.tools = out;
    return out;
  }

  /** Werkzeug aufrufen. Fehler (Netz, Server) kommen als `isError`, nur ein Abbruch wirft. */
  async call(tool: string, args: JSONValue, signal?: AbortSignal): Promise<ToolResult> {
    const ask = async () => {
      await this.connect();
      return this.client!.callTool(
        { name: tool, arguments: (args && typeof args === "object" && !Array.isArray(args) ? args : {}) as Record<string, unknown> },
        undefined,
        { timeout: this.opts.timeoutMs ?? 60_000, ...(signal ? { signal } : {}) },
      );
    };
    try {
      const r = await ask().catch(async (e: unknown) => {
        // Der Server kennt die Sitzung nicht mehr (neu gestartet): er hat nichts ausgeführt, also einmal neu anmelden.
        const old = this.client;
        if ((e as { code?: unknown } | null)?.code !== 404 || !(old?.transport as { sessionId?: string } | undefined)?.sessionId || signal?.aborted) throw e;
        this.client = undefined;
        this.status = "idle";
        await old?.close().catch(() => {});
        return ask();
      });
      return { text: toolResultText(r), isError: r.isError === true };
    } catch (e) {
      if (signal?.aborted) throw e;
      return { text: `${this.name}: ${message(e)}`, isError: true };
    }
  }

  async close() {
    clearNotion(this);
    const c = this.client;
    this.client = undefined;
    this.status = "closed";
    await c?.close().catch(() => {});
  }
}
