// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { StoreClient } from "../worker/client.js";
import type { StatusInfo, SyncConfig } from "../worker/protocol.js";
import { syncConfig } from "./storage.js";

type Change = NonNullable<StatusInfo["serverChange"]>;
const staged = new WeakMap<StoreClient, SyncConfig>();
const normalize = (url: string) => url.replace(/\/+$/, "");

// Never display credentials, query strings or fragments in a confirmation prompt.
export function serverLabel(raw: string): string {
  try {
    const url = new URL(raw);
    if (url.protocol === "https:" || url.protocol === "http:") return url.origin + normalize(url.pathname);
  } catch { /* Invalid addresses are never echoed. */ }
  return "Unknown server";
}

// Other features (mail, calendar, agents) read syncConfig directly. Keep the candidate private
// to this window until the worker has checked the address and the owner has agreed.
export async function connectSync(client: StoreClient, cfg: SyncConfig): Promise<boolean> {
  const candidate = { ...cfg, url: normalize(cfg.url) };
  staged.set(client, candidate);
  try {
    const connected = await client.setSync(candidate);
    if (!connected || staged.get(client) !== candidate) return false;
    const change = client.getState().status.serverChange;
    if (change) return false;
    await syncConfig.save(candidate);
    // Inzwischen eine andere Verbindung begonnen: Ihre Wahl bleibt stehen (Astra, E16-008).
    if (staged.get(client) !== candidate) return false;
    staged.delete(client);
    return true;
  } catch (e) {
    if (staged.get(client) === candidate) {
      staged.delete(client);
      await client.setSync(undefined);
    }
    throw e;
  }
}

export function canConfirm(client: StoreClient, change: Change): boolean {
  const cfg = staged.get(client) ?? syncConfig.get();
  return !!cfg && normalize(cfg.url) === change.to;
}

export async function decideServerChange(client: StoreClient, change: Change, approve: boolean): Promise<boolean> {
  const current = client.getState().status.serverChange;
  if (!current || current.to !== change.to || current.reason !== change.reason || current.from !== change.from) return false;
  const cfg = staged.get(client);
  if (approve) {
    if (!canConfirm(client, change) || !await client.confirmServerChange(change.to)) return false;
  } else if (!await client.declineServerChange(change.to)) return false;
  if (staged.get(client) !== cfg) return false;
  staged.delete(client);
  try {
    if (!approve) await syncConfig.save(undefined);
    else if (cfg) await syncConfig.save(cfg);
  } catch (e) {
    if (approve) await client.setSync(undefined);
    throw e;
  }
  return true;
}
