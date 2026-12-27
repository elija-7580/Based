// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { KEY_NEEDS_HTTPS, keyNeedsHttps } from "@based/brain";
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

export { KEY_NEEDS_HTTPS, keyNeedsHttps };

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
