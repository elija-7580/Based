// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Der lokale Server der Mac-App, mit einem Knopf eingeschaltet und als Sync-Ziel gewählt: Abos melden sich darüber an,
// und andere KI-Apps sehen darüber dieselben Seiten. Dasselbe wie „Start & sync“ in Settings → Sync & server.
import { useState, useSyncExternalStore } from "react";
import { localServer } from "../../desktop/localServer.js";
import { connectSync } from "../../shell/serverChange.js";
import { syncConfig } from "../../shell/storage.js";
import type { StoreClient } from "../../worker/client.js";

export function useMacServer(client: StoreClient) {
  const ls = localServer();
  const local = useSyncExternalStore(ls.subscribe, ls.getState);
  const sync = useSyncExternalStore(syncConfig.subscribe, syncConfig.get);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const start = async () => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      if (!ls.getState().enabled || ls.getState().status !== "running") await ls.setEnabled(true);
      const cfg = await ls.syncConfig();
      if (!cfg) throw new Error(ls.getState().error ?? ls.getState().node?.message ?? "The local server didn’t start.");
      // `false`: Based fragt gerade selbst nach, weil dort schon ein anderer Workspace liegt.
      await connectSync(client, cfg);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  return {
    /** Mac-App, die noch mit keinem Server verbunden ist */
    offered: local.status !== "unavailable" && !sync,
    /** Diese App gleicht mit dem lokalen Server ab. */
    syncsHere: !!sync && !!local.url && sync.url.replace(/\/+$/, "") === local.url.replace(/\/+$/, ""),
    busy, error, start,
  };
}
