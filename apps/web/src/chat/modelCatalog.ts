// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import type { ProviderKind } from "./aiConfig.js";

/** Treat the server as a base URL, never a credential store. */
export function modelServer(raw: string): string | undefined {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return;
    if (url.username || url.password || url.search || url.hash) return;
    return url.href.replace(/\/+$/, "");
  } catch { return; }
}

/** The saved key belongs to exactly one endpoint. Re-enter it when moving to another. */
export function needsFreshKey(saved: string, entered: string, hasKey: boolean) {
  return hasKey && modelServer(saved) !== modelServer(entered);
}

/** Namen, die nur im eigenen Netz etwas bedeuten (RFC 6762 Anhang G, RFC 8375, Tailscale, FRITZ!Box). */
const OWN_NAMES = /(^|\.)(localhost|local|localdomain|internal|intranet|private|corp|lan|home|home\.arpa|ts\.net|fritz\.box)$/;

/** Dieses Gerät, das eigene Netz oder das Tailnet. Der Browser löst nicht auf: Namen zählen nach ihrer Endung. */
function ownNetwork(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  const v4 = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host);
  if (v4) {
    const a = Number(v4[1]), b = Number(v4[2]);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  if (host.includes(":")) {
    const mapped = /^::ffff:([0-9a-f]+):[0-9a-f]+$/.exec(host);
    if (mapped) { const hi = parseInt(mapped[1]!, 16); return ownNetwork(`${hi >> 8}.${hi & 255}.0.0`); }
    return host === "::" || host === "::1" || /^f[cd][0-9a-f]{2}:/.test(host) || /^fe[89ab][0-9a-f]:/.test(host);
  }
  return !host.includes(".") || OWN_NAMES.test(host);
}

export const KEY_NEEDS_HTTPS = "Use an https:// address. Based sends a key over http only inside your own network.";

/** Unverschlüsselt über das offene Internet? Dorthin geht kein Schlüssel (Ollama, LM Studio & Co. im eigenen Netz schon). */
export function keyNeedsHttps(server: string): boolean {
  try {
    const url = new URL(server.trim());
    return url.protocol === "http:" && !ownNetwork(url.hostname);
  } catch { return false; }
}

export interface ModelCatalogRequest {
  kind: ProviderKind;
  server: string;
  key?: string | undefined;
  signal: AbortSignal;
}

/** Explicit user action only. No chat prompt, no redirects, no provider response in errors. */
export async function loadModels({ kind, server, key, signal }: ModelCatalogRequest, request = globalThis.fetch): Promise<string[]> {
  const base = modelServer(server);
  if (!base || kind === "chatgpt" || kind === "claude") throw new Error("Enter the provider’s API base URL.");
  if (!key && (kind === "anthropic" || kind === "openai")) throw new Error("Enter your API key to load the model list.");
  if (key && kind !== "ollama" && keyNeedsHttps(base)) throw new Error(KEY_NEEDS_HTTPS);
  const headers: Record<string, string> = { Accept: "application/json" };
  if (kind === "anthropic" && key) {
    headers["x-api-key"] = key;
    headers["anthropic-version"] = "2023-06-01";
    headers["anthropic-dangerous-direct-browser-access"] = "true";
  } else if (key && kind !== "ollama") headers.Authorization = "Bearer " + key;
  let response: Response;
  try {
    response = await request(base + (kind === "anthropic" ? "/v1/models" : "/models"), {
      headers, signal, cache: "no-store", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
    });
  } catch {
    throw new Error(signal.aborted ? "The server took too long to respond." : "Could not reach the model list. Check the server and browser access, or enter model IDs manually.");
  }
  if (response.status === 401 || response.status === 403) throw new Error("The provider denied access to its model list. Check your API key or enter model IDs manually.");
  if (!response.ok) throw new Error(`Model list unavailable (HTTP ${response.status}). You can enter model IDs manually.`);
  const body = await response.json().catch(() => null) as { data?: unknown } | null;
  const ids = new Set<string>();
  if (Array.isArray(body?.data)) for (const entry of body.data) {
    const id: unknown = entry?.id;
    if (typeof id === "string" && id.trim() && !/[,\r\n]/.test(id) && (!key || !id.includes(key))) ids.add(id.trim());
  }
  if (!ids.size) throw new Error("No model IDs were returned. Enter a chat model ID manually.");
  return [...ids].sort((a, b) => a.localeCompare(b));
}
