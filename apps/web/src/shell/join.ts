// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { DIAGNOSTICS_DIR } from "./hangMarkers.js";
import { validateSyncForm } from "./settings.js";
import type { SyncConfig } from "../worker/protocol.js";

export function joinTarget(input: SyncConfig): SyncConfig {
  const result = validateSyncForm(input);
  if (!result.ok) throw new Error(result.error);
  const { url, token } = result.config;
  const u = new URL(url);
  if (u.search || u.hash || !token) throw new Error("Enter the server address and a device token.");
  const privateHost = /^(localhost|127(?:\.\d+){3}|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+|\[::1\]|\[fd7a:115c:a1e0:[a-f0-9:]+\])$/.test(u.hostname);
  if (u.protocol !== "https:" && !privateHost) throw new Error("Use HTTPS or your server’s Tailscale IP address.");
  if (/^bd[mul]_/.test(token)) throw new Error("Use a device token. Apps and guests have separate access.");
  return { url, token };
}

export async function inspectWorkspace(input: SyncConfig, request = fetch): Promise<SyncConfig> {
  const config = joinTarget(input);
  const r = await request(config.url + "/sync/v2/info", {
    headers: { Authorization: "Bearer " + config.token }, redirect: "error", cache: "no-store",
    credentials: "omit", signal: AbortSignal.timeout(10000),
  }).catch(() => { throw new Error("Server unavailable. Check the address and your network."); });
  if (r.status === 401 || r.status === 403) throw new Error("Access denied. Check your device token.");
  if (!r.ok) throw new Error("The server could not open this workspace.");
  const data = await r.json().catch(() => null);
  if (![2, 3].includes(data?.protocol) || !Number.isSafeInteger(data?.seq)) throw new Error("This server does not support a compatible Based workspace.");
  return config;
}

export async function redeemPairing(input: SyncConfig, showCode: (code: string) => void, signal: AbortSignal, request = fetch): Promise<SyncConfig> {
  const { url, token } = joinTarget(input);
  const post = async (path: string, value: Record<string, string>) => {
    const response = await request(url + "/pairing/" + path, {
      method: "POST", redirect: "error", cache: "no-store", credentials: "omit", signal,
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(value),
    });
    if (!response.ok) throw new Error("Pairing expired or cancelled. Create a new link.");
    return response;
  };
  const { receipt, code } = await (await post("claim", { ticket: token })).json();
  if (typeof receipt !== "string" || !receipt.startsWith("bdr_") || typeof code !== "string" || !/^\d{6}$/.test(code)) throw new Error("Invalid pairing response.");
  showCode(code);
  for (;;) {
    signal.throwIfAborted();
    const response = await post("redeem", { receipt });
    if (response.status === 202) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      continue;
    }
    const result = await response.json();
    if (typeof result.token !== "string" || !result.token.startsWith("bdo_")) throw new Error("Invalid device token.");
    return { url, token: result.token };
  }
}

// A cleared localStorage does not imply an empty SQLite SAH pool. Only the
// existing workspace's settings may connect when we cannot establish emptiness.
export async function assertEmptyDevice(
  open: () => Promise<{ keys(): AsyncIterable<string> }> = async () =>
    await navigator.storage.getDirectory() as FileSystemDirectoryHandle & { keys(): AsyncIterable<string> },
): Promise<void> {
  const empty = async () => {
    // The hang monitor starts before the workspace picker and creates its own directory.
    for await (const name of (await open()).keys()) {
      if (name !== DIAGNOSTICS_DIR) return false;
    }
    return true;
  };
  if (!await empty().catch(() => false)) {
    throw new Error("This device may already have local data. Go back, start on this device and review Sync in Settings.");
  }
}
