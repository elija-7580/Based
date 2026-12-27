// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { DIAGNOSTICS_DIR } from "./hangMarkers.js";
import { isInvitation } from "./pairing.js";
import { validateSyncForm } from "./settings.js";
import type { SyncConfig } from "../worker/protocol.js";

export function joinTarget(input: SyncConfig): SyncConfig {
  const result = validateSyncForm(input);
  if (!result.ok) throw new Error(result.error);
  const { url, token } = result.config;
  const u = new URL(url);
  if (/[?#]/.test(url) || !token || /[\r\n]/.test(token)) throw new Error("Enter the server address and a device token.");
  const privateHost = /^(localhost|127(?:\.\d+){3}|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+|\[::1\]|\[fd7a:115c:a1e0:[a-f0-9:]+\])$/.test(u.hostname);
  if (u.protocol !== "https:" && !privateHost) throw new Error("Use HTTPS or your server’s Tailscale IP address.");
  if (/^bd[mulr]_/.test(token)) throw new Error("Use a device token. Apps and guests have separate access.");
  return { url: u.href.replace(/\/+$/, ""), token };
}

/** Steht im Feld schon eine Adresse, mit der sich dieses Gerät verbinden dürfte? Auch ohne Punkt: „localhost“, „https://nas“. */
export function askableAddress(url: string): boolean {
  try { return !!joinTarget({ url, token: "account" }); } catch { return false; }
}

export async function inspectWorkspace(input: SyncConfig, request = fetch): Promise<SyncConfig> {
  const config = joinTarget(input);
  if (isInvitation(config.token)) throw new Error("Use the pairing screen to approve this device.");
  const r = await request(config.url + "/sync/v2/info", {
    headers: { Authorization: "Bearer " + config.token }, redirect: "error", cache: "no-store",
    credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(10000),
  }).catch(() => { throw new Error("Server unavailable. Check the address and your network."); });
  if (r.status === 401 || r.status === 403) throw new Error("Access denied. Check your device token.");
  if (!r.ok) throw new Error("The server could not open this workspace.");
  const data = await r.json().catch(() => null);
  if (![2, 3].includes(data?.protocol) || !Number.isSafeInteger(data?.seq) || data.seq < 0) throw new Error("This server does not support a compatible Based workspace.");
  return config;
}

/** The server did not answer. The invitation may still be good, so the caller can keep it for another try. */
export class PairingUnreachable extends Error {}

export async function redeemPairing(input: SyncConfig, showCode: (code: string) => void, signal: AbortSignal, request = fetch, name?: string): Promise<SyncConfig> {
  const { url, token } = joinTarget(input);
  const ticket = /^bdp_[\w-]+$/.test(token);
  if (!ticket && !isInvitation(token)) throw new Error("Enter a new pairing link.");
  const post = async (path: string, value: Record<string, string>) => {
    signal.throwIfAborted();
    const response = await request(url + "/pairing/" + path, {
      method: "POST", redirect: "error", cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", signal,
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(value),
    }).catch(() => { throw new PairingUnreachable("Could not reach the server. Check the address and network, then try again."); });
    if (response.status === 404) throw new Error("This server does not support pairing. Update the server first.");
    if (response.status === 429) throw new Error("Too many attempts. Wait 15 minutes and try again.");
    if (!response.ok) throw new Error(path === "claim" ? "This code is wrong, expired or already used. A dropped connection can use it up too. Get a new one on your other device." : "Pairing stopped. Get a new code on your other device.");
    return response;
  };
  const claim = await (await post("claim", { ...(ticket ? { ticket: token } : { code: token.trim() }), ...(name ? { name } : {}) })).json().catch(() => undefined);
  if (typeof claim?.receipt !== "string" || !/^bdr_[\w-]+$/.test(claim.receipt) || typeof claim.code !== "string" || !/^\d{6}$/.test(claim.code)) {
    throw new Error("Invalid pairing response.");
  }
  signal.throwIfAborted();
  showCode(claim.code);
  for (;;) {
    // A short network drop must not end the pairing: the receipt exists only here, and claiming the same code again would
    // look like a second device. The caller's signal limits the wait.
    const response = await post("redeem", { receipt: claim.receipt }).catch((e: unknown) => { if (e instanceof PairingUnreachable) return undefined; throw e; });
    if (!response || response.status === 202) {
      signal.throwIfAborted();
      await new Promise<void>((resolve, reject) => {
        const abort = () => { clearTimeout(timer); reject(signal.reason); };
        const timer = setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, 1500);
        signal.addEventListener("abort", abort, { once: true });
      });
      continue;
    }
    const result = await response.json().catch(() => undefined);
    if (typeof result?.token !== "string" || !/^bdo_[\w-]+$/.test(result.token)) throw new Error("Invalid device token.");
    signal.throwIfAborted();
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
