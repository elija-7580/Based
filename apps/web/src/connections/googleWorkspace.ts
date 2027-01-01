// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { connectionFromCatalog, MCP_CATALOG, oauthRefFor, type Connection } from "@based/brain";
import { BasedOAuthProvider, type OAuthVault } from "@based/brain/mcp";
import type { ServerSignIn, SharedAccountsClient } from "./shared.js";
import type { McpRuntime, McpState } from "../chat/mcp.js";

export const googleServices = MCP_CATALOG.filter(e => e.auth === "oauth" && e.oauthClient === "google"
  && e.transport === "http" && e.scopes?.length && /^https:\/\/[a-z]+mcp\.googleapis\.com\/mcp\/v1$/.test(e.url ?? ""));

export function trustedGoogleService(c: Connection): boolean {
  return c.data.transport === "http" && c.data.auth === "oauth" && c.data.oauthClient === "google" &&
    googleServices.some(g => g.id === c.data.catalogID && c.data.url === g.url);
}

/** OAuth grants apply to a device. There is no verified account email in the MCP record. */
export function googleToolStatus(state: McpState): Map<string, string> {
  const result = new Map<string, string>();
  for (const c of state.connections) {
    if (!trustedGoogleService(c)) continue;
    const service = c.data.catalogID!;
    const access = state.status[c.id];
    const status = !c.data.enabled ? "Paused" : access?.signIn ? "Sign in again" :
      access?.status === "ready" ? c.data.exposeToAgents ? "Agent sharing on" : "Chat only" :
      access?.status === "failed" ? "Check connection" : "Checking…";
    result.set(service, result.has(service) ? "Multiple connections" : status);
  }
  return result;
}

const permissionNames: Record<string, string> = {
  "drive.file": "edit app files", "drive.readonly": "read files", "documents": "read and edit documents",
  "spreadsheets": "read and edit sheets", "presentations": "read and edit slides",
  "gmail.readonly": "read mail", "gmail.compose": "compose and send mail",
  "calendar.events": "read and edit events", "tasks": "read and edit tasks",
};

export function googlePermissions(scopes: string[]) {
  return scopes.map(scope => {
    const key = scope.replace("https://www.googleapis.com/auth/", "");
    return permissionNames[key] ?? key;
  }).join(", ");
}

/** One fresh authorization for this selection only. Never look up a different account's token.
 * Keep the verifier and client out of the other records and the entire grant out of workspace sync. */
export async function connectGoogleServices(rt: Pick<McpRuntime, "add" | "remove">, ids: readonly string[],
  login: (connection: Connection) => Promise<void>, vault: OAuthVault, server?: ServerSignIn & { shared: SharedAccountsClient }): Promise<Connection[]> {
  const selected = googleServices.filter(g => ids.includes(g.id));
  if (!selected.length || selected.length !== ids.length) throw new Error("Select valid Google Workspace services.");
  const scopes = [...new Set(selected.flatMap(g => g.scopes!))];
  const added: Connection[] = [];
  const credentials = (c: Connection) => new BasedOAuthProvider({ name: c.name, key: oauthRefFor(c.id), redirectUrl: "", vault });
  const active = server?.shared.captureSession();
  const prepare = async () => {
    for (const service of selected) {
      server?.signal.throwIfAborted();
      if (active && !active()) throw new Error("Your Based account changed. Start again.");
      const c = await rt.add(connectionFromCatalog(service));
      added.push(c);
      if (!trustedGoogleService(c) || c.data.catalogID !== service.id || c.data.exposeToAgents) {
        throw new Error("This service does not match the Google Workspace catalogue.");
      }
    }
    return added.map(c => ({ id: c.id, service: c.data.catalogID! }));
  };
  try {
    if (server) {
      await server.shared.signInGoogle(prepare, server);
      return added;
    }
    await prepare();
    const first = added[0]!;
    await login({ ...first, data: { ...first.data, scopes } });
    const tokens = await credentials(first).tokens();
    // OAuth 2.0 permits omitting scope only when the grant matches the request (RFC 6749 §5.1).
    const granted = tokens?.scope?.split(/\s+/);
    if (!tokens?.access_token) throw new Error("Google did not return access. Sign in again.");
    const missing = granted ? selected.flatMap(service => {
      const denied = service.scopes!.filter(s => !granted.includes(s));
      return denied.length ? [service.name + " (" + googlePermissions(denied) + ")"] : [];
    }) : [];
    if (missing.length) {
      throw new Error("Google did not grant every selected permission. Missing: " + missing.join(", ") +
        ". Nothing was added. Uncheck these tools or allow the permissions when signing in again.");
    }
    for (const c of added.slice(1)) await credentials(c).saveTokens(tokens);
    return added;
  } catch (e) {
    for (const c of added) {
      if (active && !active()) break;
      if (!server) await vault.setSecret(oauthRefFor(c.id), undefined).catch(() => undefined);
      await rt.remove(c.id).catch(() => undefined);
    }
    throw e;
  }
}
