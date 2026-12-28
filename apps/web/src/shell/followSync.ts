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
  let failed = "";
  const look = async (): Promise<boolean> => {
    const sync = await syncConfig.load();
    if (syncConfig.unread()) return false;
    if (sync) await client.setSync(sync);
    diagnosticsLog.add("info", `boot: server settings readable again${sync ? "" : " (none saved)"}`);
    syncConfig.announce();
    return true;
  };
  // Auch ein gescheitertes Einschalten zählt als „noch nicht“: Der Hinweis verspricht, dass es weiter versucht wird (Astra, E15-014).
  const again = () => setTimeout(() => void look().catch((e: unknown) => {
    const why = e instanceof Error ? e.message : String(e);
    if (why !== failed) diagnosticsLog.add("warning", `boot: sync could not start yet: ${failed = why}`);
    return false;
  }).then((done) => { if (!done) again(); }), everyMs);
  again();
}
