// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { MCP_CATALOG } from "@based/brain";
import { MailError } from "@based/brain/mail";
import { z } from "zod";
import { tokenEquals } from "../router.js";

// Never return a mailbox bearer. The file view of Drive goes through `driveFile` (service.ts), agents through the MCP server.
export const googleWorkspaceServices = MCP_CATALOG.filter(s => s.oauthClient === "google" && s.auth === "oauth"
  && ["google-drive", "google-docs", "google-sheets", "google-slides", "google-gmail", "google-calendar", "google-tasks"].includes(s.id)
  && s.scopes?.length && /^https:\/\/[a-z]+mcp\.googleapis\.com\/mcp\/v1$/.test(s.url ?? ""));
export const workspaceSelection = z.array(z.object({ service: z.string().max(64), key: z.string().uuid() }).strict()).max(7);
export type WorkspaceSelection = z.infer<typeof workspaceSelection>;
export function workspaceScopes(items: WorkspaceSelection) {
  if (new Set(items.map(i => i.service)).size !== items.length) throw new MailError("Duplicate Google service.", 400);
  return [...new Set(items.flatMap(i => {
    const service = googleWorkspaceServices.find(s => s.id === i.service);
    if (!service) throw new MailError("Choose a supported Google service.", 400);
    return service.scopes!;
  }))];
}

export const workspaceRequest = z.object({
  accountID: z.string().min(1).max(200), service: z.string().max(64), key: z.string().uuid(),
  message: z.object({
    jsonrpc: z.literal("2.0"), id: z.union([z.number(), z.string()]).optional(),
    method: z.enum(["initialize", "notifications/initialized", "tools/list", "tools/call", "ping"]),
    params: z.record(z.string(), z.unknown()).optional(),
  }).strict(),
  session: z.string().regex(/^[!-~]{1,256}$/).optional(),
  version: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
}).strict();
export type WorkspaceRequest = z.infer<typeof workspaceRequest>;

/** The service of a request must be one this mailbox was granted, with the key handed out at sign-in. */
export const grantedService = (grants: WorkspaceSelection, service: string, key: string) =>
  googleWorkspaceServices.find(s => s.id === service && grants.some(g => g.service === s.id && tokenEquals(g.key, key)));

// No caller-supplied URL or arbitrary headers. The server authenticates each POST independently.
export async function googleWorkspace(request: typeof fetch, input: WorkspaceRequest, grants: WorkspaceSelection,
  access: () => Promise<string>, active: () => boolean, signal: AbortSignal) {
  const service = grantedService(grants, input.service, input.key);
  if (!service)
    throw new MailError("Reconnect this tool through Gmail.", 403);
  const token = await access().catch(() => undefined);
  if (!token || !active()) throw new MailError("Reconnect Gmail.", 403);
  const headers = new Headers({ Authorization: "Bearer " + token, "Content-Type": "application/json", Accept: "application/json, text/event-stream" });
  if (input.version) headers.set("MCP-Protocol-Version", input.version);
  if (input.session) headers.set("MCP-Session-Id", input.session);
  try {
    const res = await request(service.url!, { method: "POST", body: JSON.stringify(input.message), headers,
      signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]), redirect: "error", credentials: "omit" });
    const type = res.headers.get("content-type")?.split(";")[0]?.trim();
    const empty = res.status === 202 || res.status === 204;
    if (!res.ok || (!empty && type !== "application/json" && type !== "text/event-stream")) {
      await res.body?.cancel();
      throw Error();
    }
    const reader = res.body?.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (reader) {
      const { value, done } = await reader.read();
      if (done) break;
      if ((size += value.length) > 8 * 1024 * 1024) { await reader.cancel(); throw Error(); }
      chunks.push(value);
    }
    const body = Buffer.concat(chunks).toString("utf8");
    const session = res.headers.get("mcp-session-id") ?? undefined;
    if (!active() || body.includes(token) || session?.includes(token)) throw Error();
    return { status: res.status, type, session, body: empty ? "" : body };
  } catch {
    throw new MailError("Google Workspace did not complete the request. Check access before retrying.", 502);
  }
}
