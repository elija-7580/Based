// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { googleWorkspaceServices } from "./mail/workspace.js";
import { MCP_CATALOG, type CatalogEntry } from "@based/brain";
import { SharedAccountError, type SharedAccounts } from "./shared-accounts.js";

export const connectionStart = z.object({
  redirect: z.string().max(1024),
  tools: z.array(z.object({ id: z.uuid(), service: z.string().max(64) }).strict()).min(1).max(7),
}).strict();
export const connectionFinish = z.object({ state: z.string().min(1).max(128), code: z.string().min(1).max(4096) }).strict();
interface AppClient { client_id: string; client_secret: string }
export const registeredApps = MCP_CATALOG.filter(e => e.ownApp && e.auth === "oauth" && e.transport === "http" && e.url);
export function configuredApp(entry: CatalogEntry): AppClient | undefined {
  if (!registeredApps.includes(entry)) return;
  const prefix = "BASED_" + entry.id.toUpperCase() + "_CLIENT_";
  const client_id = process.env[prefix + "ID"]?.trim(), client_secret = process.env[prefix + "SECRET"]?.trim();
  return client_id && client_secret ? { client_id, client_secret } : undefined;
}

const tokenReply = z.object({
  access_token: z.string().min(1), refresh_token: z.string().min(1).optional(), scope: z.string().optional(),
  token_type: z.string().regex(/^bearer$/i), expires_in: z.number().optional(),
});
const random = () => randomBytes(32).toString("base64url");
const invalid = (message: string) => new SharedAccountError(message, 400);

interface Pending {
  device: string | undefined;
  tools: { id: string; url: string }[];
  scopes: string[];
  reconnect: AbortSignal | undefined;
  client: AppClient;
  verifier: string;
  redirect: string;
  expires: number;
  cleanup: ReturnType<typeof setTimeout>;
}

/** Consent for tools only. No mailbox, profile, client secret or tokens in the browser. */
export class ConnectionLogin {
  private readonly pending = new Map<string, Pending>();
  constructor(private readonly shared: SharedAccounts, private readonly client: () => AppClient | undefined,
    private readonly request: typeof fetch = fetch, private readonly app?: CatalogEntry) {
    if (app && !registeredApps.includes(app)) throw invalid("Choose an app from Connections.");
    shared.onClose(() => {
      for (const p of this.pending.values()) clearTimeout(p.cleanup);
      this.pending.clear();
    });
  }

  private get name() { return this.app?.name ?? "Google"; }
  private credentials() {
    if (this.app) return this.client();
    // A project offering both ordinary mail and MCP needs a separate AI-agent client.
    const client_id = process.env.BASED_GOOGLE_WORKSPACE_CLIENT_ID?.trim();
    const client_secret = process.env.BASED_GOOGLE_WORKSPACE_CLIENT_SECRET?.trim();
    if (!client_id && !client_secret) return this.client();
    return client_id && client_secret && /^[a-z0-9_-]+\.apps\.googleusercontent\.com$/i.test(client_id)
      ? { client_id, client_secret } : undefined;
  }
  configured() { return !!this.credentials(); }

  start({ redirect, tools }: z.infer<typeof connectionStart>, device: string | undefined) {
    const client = this.credentials();
    if (!client) throw invalid(`Ask your server administrator to set up ${this.name} sign-in.`);
    const uri = URL.canParse(redirect) && new URL(redirect);
    if (!uri || redirect !== uri.origin + "/oauth/callback" || (uri.protocol !== "https:" &&
      !(uri.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(uri.hostname))))
      throw invalid("Use your HTTPS Based server or a local server to sign in.");
    if (new Set(tools.map(t => t.id)).size !== tools.length || new Set(tools.map(t => t.service)).size !== tools.length)
      throw invalid("Select each tool once.");
    if (this.app && (tools.length !== 1 || tools[0]!.service !== this.app.id)) throw invalid("Choose the matching service.");
    const scopes = new Set<string>();
    const selected = tools.map(({ id, service }) => {
      const entry = this.app ?? googleWorkspaceServices.find(s => s.id === service);
      if (!entry) throw invalid("Choose a Google Workspace tool from Connections.");
      for (const scope of entry.scopes ?? []) scopes.add(scope);
      return { id, url: entry.url! };
    });
    // A retry can only renew a single expired connection. A later replacement or removal invalidates the attempt.
    const existing = this.shared.connections().filter(c => selected.some(t => t.id === c.id));
    const previous = existing[0];
    if (previous && (selected.length !== 1 || previous.url !== selected[0]!.url || previous.auth !== "oauth" || !previous.signIn))
      throw invalid("This connection already exists. Review it in Connections.");
    const reconnect = previous && this.shared.connectionLifetime(previous.id);
    if (this.pending.size >= 12) throw invalid("Too many sign-ins in progress. Try again in ten minutes.");
    const state = random(), verifier = random();
    const cleanup = setTimeout(() => this.pending.delete(state), 600_000);
    cleanup.unref();
    this.pending.set(state, { client, device, reconnect, tools: selected, scopes: [...scopes], verifier, redirect, cleanup, expires: Date.now() + 600_000 });
    const params = new URLSearchParams({ client_id: client.client_id, redirect_uri: redirect, state,
      response_type: "code",
      code_challenge_method: "S256", code_challenge: createHash("sha256").update(verifier).digest("base64url") });
    if (scopes.size) params.set("scope", [...scopes].join(" "));
    if (this.app) {
      params.set("resource", this.app.url!);
      if (this.app.id === "dropbox") params.set("token_access_type", "offline");
    } else {
      params.set("access_type", "offline");
      params.set("prompt", "consent select_account");
    }
    const authorize = this.app?.ownApp?.authorize ?? "https://accounts.google.com/o/oauth2/v2/auth";
    return { state, url: authorize + "?" + params };
  }

  async finish({ state, code }: z.infer<typeof connectionFinish>, device: string | undefined, current: () => boolean, signal: AbortSignal) {
    const p = this.pending.get(state);
    if (!p || p.device !== device || p.expires <= Date.now()) throw invalid(`Start ${this.name} sign-in again on this device.`);
    this.pending.delete(state);
    clearTimeout(p.cleanup);
    const response = await this.request(this.app?.ownApp?.token ?? "https://oauth2.googleapis.com/token", {
      method: "POST", redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(25_000)]),
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ ...p.client, ...(this.app ? { resource: this.app.url! } : {}), code, code_verifier: p.verifier, redirect_uri: p.redirect, grant_type: "authorization_code" }),
    }).catch(() => undefined);
    if (!response || response.status >= 500 || response.status === 429) throw new SharedAccountError(`${this.name} is unavailable. Try again.`, 502);
    const result = tokenReply.safeParse(response.ok && await response.json().catch(() => null));
    if (!result.success) throw invalid(`${this.name} did not complete sign-in. Try again.`);
    if (!this.app && (!result.data.refresh_token || !result.data.scope)) throw invalid("Google did not grant offline access. Sign in again.");
    const tokens = result.data;
    // An omitted scope means the requested scopes were granted (RFC 6749 §5.1).
    const granted = new Set(tokens.scope?.split(/[\s,]+/) ?? p.scopes);
    if (p.scopes.some(scope => !granted.has(scope))) throw invalid(this.app
      ? `Allow the requested permissions in ${this.name} and try again. Nothing was added.`
      : "Allow all selected tools or uncheck the ones you don’t want. Nothing was added.");
    if (!current() || signal.aborted) throw new SharedAccountError("Your Based account changed. Sign in again.", 403);
    const existing = this.shared.connections().filter(c => p.tools.some(t => t.id === c.id));
    if (p.reconnect ? p.reconnect.aborted || !existing[0]?.signIn : existing.length > 0)
      throw invalid("This connection changed. Review it in Connections.");
    const saved: string[] = [];
    try {
      for (const { id, url } of p.tools) {
        this.shared.putConnection(id, url, { auth: "oauth", client: p.client, scopes: p.scopes, oauth: { tokens, redirect: p.redirect } },
          p.reconnect ? "off" : undefined);
        saved.push(id);
      }
    } catch (e) {
      for (const id of saved) this.shared.removeConnection(id);
      throw e;
    }
    return { connected: saved };
  }
}
