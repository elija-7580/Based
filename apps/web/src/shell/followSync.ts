// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { StoreClient } from "../worker/client.js";
import { diagnosticsLog } from "./diagnostics.js";
import { syncConfig } from "./storage.js";

/**
 * Beim Start war ein Sync-Server gespeichert, aber nicht lesbar (`syncConfig.unread`). Der Workspace dieses Geräts ist
 * offen; hier wird weiter nachgesehen, und sobald der Server lesbar ist, läuft der Sync, ohne dass jemand neu lädt.
 */
export function followSync(client: Pick<StoreClient, "setSync" | "showNotice">, everyMs = 5000): void {
  client.showNotice("Based couldn't read your server settings yet, so nothing syncs right now. It keeps trying.");
  const look = async () => {
    const sync = await syncConfig.load();
    if (syncConfig.unread()) { setTimeout(() => void look(), everyMs); return; }
    diagnosticsLog.add("info", `boot: server settings readable again${sync ? "" : " (none saved)"}`);
    if (sync) await client.setSync(sync);
    syncConfig.announce();
  };
  setTimeout(() => void look().catch(() => undefined), everyMs);
}
