// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { connectionFromCatalog, MCP_CATALOG, oauthRefFor, type Connection } from "@based/brain";
import { BasedOAuthProvider, type OAuthVault } from "@based/brain/mcp";
import type { McpRuntime } from "../chat/mcp.js";

export const googleServices = MCP_CATALOG.filter(e => e.auth === "oauth" && e.oauthClient === "google"
  && e.transport === "http" && e.scopes?.length && /^https:\/\/[a-z]+mcp\.googleapis\.com\/mcp\/v1$/.test(e.url ?? ""));

export function trustedGoogleService(c: Connection): boolean {
  return c.data.transport === "http" && c.data.auth === "oauth" && c.data.oauthClient === "google" &&
    googleServices.some(g => g.id === c.data.catalogID && c.data.url === g.url);
}

/** One fresh authorization for this selection only. Never look up a different account's token.
 * Keep the verifier and client out of the other records and the entire grant out of workspace sync. */
export async function connectGoogleServices(rt: Pick<McpRuntime, "add" | "remove">, ids: readonly string[],
  login: (connection: Connection) => Promise<void>, vault: OAuthVault): Promise<Connection[]> {
  const selected = googleServices.filter(g => ids.includes(g.id));
  if (!selected.length || selected.length !== ids.length) throw new Error("Select valid Google Workspace services.");
  const scopes = [...new Set(selected.flatMap(g => g.scopes!))];
  const added: Connection[] = [];
  const credentials = (c: Connection) => new BasedOAuthProvider({ name: c.name, key: oauthRefFor(c.id), redirectUrl: "", vault });
  try {
    for (const service of selected) {
      const c = await rt.add(connectionFromCatalog(service));
      added.push(c);
      if (!trustedGoogleService(c) || c.data.catalogID !== service.id || c.data.exposeToAgents) {
        throw new Error("This service does not match the Google Workspace catalogue.");
      }
    }
    const first = added[0]!;
    await login({ ...first, data: { ...first.data, scopes } });
    const tokens = await credentials(first).tokens();
    // OAuth 2.0 permits omitting scope only when the grant matches the request (RFC 6749 §5.1).
    const granted = tokens?.scope?.split(/\s+/);
    if (!tokens?.access_token || (granted && scopes.some(s => !granted.includes(s)))) {
      throw new Error("Google did not grant every selected permission. Choose fewer services or sign in again.");
    }
    for (const c of added.slice(1)) await credentials(c).saveTokens(tokens);
    return added;
  } catch (e) {
    for (const c of added) {
      await vault.setSecret(oauthRefFor(c.id), undefined).catch(() => undefined);
      await rt.remove(c.id).catch(() => undefined);
    }
    throw e;
  }
}
