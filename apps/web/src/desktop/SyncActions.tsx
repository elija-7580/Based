// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useState, useSyncExternalStore } from "react";
import { BasedButton } from "@based/ui/astryx";
import { Row } from "../screens/settings/parts.js";
import { settingsPageVisible } from "../shell/beta.js";
import { aiSetting } from "../shell/ai.js";
import type { SyncConfig } from "../worker/protocol.js";
import { ConnectAIAppsDialog } from "./AIAppsSection.js";
import { localServer } from "./localServer.js";
import { serverTarget } from "./aiApps.js";

export function LocalSyncAction({ busy, onConnect }: { busy: boolean; onConnect(): void }) {
  const ls = localServer();
  const local = useSyncExternalStore(ls.subscribe, ls.getState);
  if (local.status === "unavailable") return null;
  const running = local.status === "running";
  const sharing = [local.tailnet && "Tailscale", local.icloud && "iCloud"].filter(Boolean).join(" and ");
  return (
    <Row label="Host on this Mac"
      hint={`Sync this workspace with the local server${sharing ? " using your existing " + sharing + " settings" : ""}. Keep Based open while using it.`}>
      <BasedButton label={running ? "Sync on this Mac" : "Start & sync"} disabled={busy || local.status === "starting"} onClick={onConnect} />
    </Row>
  );
}

export function SyncAgentActions({ server, onModels }: { server: SyncConfig; onModels(): void }) {
  const ai = useSyncExternalStore(aiSetting.subscribe, aiSetting.get);
  const ls = localServer();
  const local = useSyncExternalStore(ls.subscribe, ls.getState);
  const [open, setOpen] = useState(false);
  if (!settingsPageVisible("ai-apps")) return null;
  const remote = serverTarget(server, local.url);
  return <>
    <Row label="AI apps" hint={remote ? "Choose the commands each app can use on this server." : "Use the local server from Claude, Codex or Cursor."}>
      <BasedButton label="Connect AI apps" onClick={() => setOpen(true)} />
      {ai && settingsPageVisible("agents") ? <BasedButton label="Models" variant="ghost" onClick={onModels} /> : null}
    </Row>
    {open ? <ConnectAIAppsDialog open initialTarget={remote ? "server" : "mac"} onClose={() => setOpen(false)} onOpenSync={() => setOpen(false)} /> : null}
  </>;
}
