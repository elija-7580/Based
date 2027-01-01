// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { connectionFromCatalog, oauthRefFor, type Connection } from "@based/brain";
import type { OAuthVault } from "@based/brain/mcp";
import type { McpRuntime } from "../chat/mcp.js";
import type { SharedAccountsClient } from "./shared.js";
import { googleServices, trustedGoogleService } from "./googleWorkspace.js";

export const serverServices = googleServices.filter(s =>
  ["google-drive", "google-docs", "google-sheets", "google-slides", "google-gmail", "google-calendar", "google-tasks"].includes(s.id));
export type ToolBinding = { service: string; key: string };
type Link = ToolBinding & { server: string; accountID: string };

export function readLink(raw: string | undefined): Link | undefined {
  if (!raw) return;
  try {
    const link = JSON.parse(raw)?.basedGoogle;
    if (link && [link.server, link.accountID, link.service, link.key].every(s => typeof s === "string" && !!s)) return link;
  } catch { /* Ordinary OAuth state. */ }
}

/** Without sharing (./shared.ts), only a per-service binding lives on the device. Neither bearer crosses the trust boundary. */
export function workspaceFetch(c: Connection, raw: string | undefined): typeof fetch | undefined {
  const link = readLink(raw);
  if (!link) return;
  // A live MCP session belongs to the login that initialized it, even at the same server URL.
  let sessionToken: string | undefined;
  return async (url, init) => {
    if (!trustedGoogleService(c) || link.service !== c.data.catalogID || String(url) !== c.data.url)
      throw Error("Google service changed. Reconnect Gmail.");
    if (init?.method !== "POST" || typeof init.body !== "string") return new Response(null, { status: 405 });
    const { serverAccess } = await import("../mail/store.js");
    const server = await serverAccess();
    if (!server || server.url !== link.server) throw Error("Reconnect to the original Based server.");
    sessionToken ??= server.token;
    if (server.token !== sessionToken) throw Error("Your Based account changed. Reconnect Google Workspace.");
    const { gmailRequest } = await import("../mail/gmail.js");
    const headers = new Headers(init.headers);
    const reply = await gmailRequest<{ status: number; type?: string; session?: string; body: string }>(server, "workspace", {
      accountID: link.accountID, service: link.service, key: link.key, message: JSON.parse(init.body),
      session: headers.get("mcp-session-id") ?? undefined, version: headers.get("mcp-protocol-version") ?? undefined,
    }, init.signal ?? undefined);
    const active = await serverAccess();
    if (active?.url !== link.server || active.token !== sessionToken) throw Error("Your Based account changed. Reconnect Google Workspace.");
    const response = new Headers({ "Content-Type": reply.type ?? "application/json" });
    if (reply.session) response.set("mcp-session-id", reply.session);
    return new Response(reply.body || null, { status: reply.status, headers: response });
  };
}

export async function bindWorkspace(rt: Pick<McpRuntime, "getState" | "add" | "remove" | "verifyNew" | "refresh">,
  vault: OAuthVault, server: string, accountID: string, selection: ToolBinding[], shared?: SharedAccountsClient) {
  // Die Anmeldung liegt schon an diesem Server; die Verweise darauf gelten dann gleich für alle Geräte.
  const everywhere = shared?.url() === server ? shared : undefined;
  const sameSession = shared?.captureSession();
  const check = () => {
    if (sameSession && !sameSession()) throw Error("Your Based account changed. Reconnect Google Workspace.");
  };
  await everywhere?.refresh(true);
  check();
  await rt.refresh();
  check();
  const prior: Connection[] = [];
  for (const c of rt.getState().connections) {
    if (!trustedGoogleService(c)) continue;
    const remote = everywhere?.find(c)?.google;
    const link = remote ? { ...remote, server } : readLink(await vault.getSecret(oauthRefFor(c.id)));
    check();
    if (link?.server === server && link.accountID === accountID && link.service === c.data.catalogID) prior.push(c);
  }
  const ids: string[] = [];
  const added: string[] = [];
  try {
    for (const binding of selection) {
      check();
      const entry = serverServices.find(s => s.id === binding.service);
      if (!entry) throw Error("Unknown Google service.");
      const previous = prior.find(c => c.data.catalogID === entry.id);
      const c = previous ?? await rt.add(connectionFromCatalog(entry));
      check();
      if (!previous) added.push(c.id);
      if (!trustedGoogleService(c) || c.data.catalogID !== entry.id || (!previous && c.data.exposeToAgents))
        throw Error("Google service changed.");
      if (everywhere?.canShare()) {
        await everywhere.putConnection(c.id, c.data.url!, { auth: "google", accountID, ...binding });
        check();
        await vault.setSecret(oauthRefFor(c.id), undefined);
      } else {
        // Ein älterer Verweis am Server gilt nach der neuen Anmeldung nicht mehr.
        if (everywhere?.find(c)) await everywhere.removeConnection(c.id);
        check();
        await vault.setSecret(oauthRefFor(c.id), JSON.stringify({ basedGoogle: { ...binding, server, accountID } }));
      }
      ids.push(c.id);
    }
    for (const c of prior) if (!ids.includes(c.id)) {
      check();
      await rt.remove(c.id);
    }
  } catch (e) {
    for (const id of added) {
      if (sameSession && !sameSession()) break;
      await rt.remove(id).catch(() => undefined);
    }
    throw e;
  }
  check();
  const status = await rt.verifyNew(ids);
  check();
  return ids.filter(id => status[id]?.status === "ready").length;
}
