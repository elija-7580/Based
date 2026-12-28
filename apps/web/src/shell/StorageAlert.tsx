// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was hier steht, wird nicht gespeichert, oder der Workspace ist von diesem Gerät verschwunden: Das stand höchstens
// klein in der Seitenleiste, am Handy gar nicht. Wie SyncDenied eine Zeile über jeder Ansicht, solange es so ist.
import { BasedButton, BasedInlineStatus } from "@based/ui/astryx";
import { useEffect, useState, useSyncExternalStore } from "react";
import { ExportDialog } from "../components/viewParts.js";
import type { StoreClient } from "../worker/client.js";
import type { StatusInfo } from "../worker/protocol.js";
import { isGuest } from "./guest.js";
import type { Route } from "./router.js";
import { syncConfig } from "./storage.js";
import { memoryAlertsAllowed, storageAlertKind, workspaceMark, type StorageAlertKind } from "./storageLoss.js";

const TEXT: Record<StorageAlertKind, string> = {
  gone: "The browser deleted Based's storage on this device. What you see is only in this window now. Export it before you close or reload.",
  unopened: "Based couldn't open your workspace, so this one is empty and nothing you write here is saved. Make sure the disk isn't full, then reload.",
  full: "There is no room left on this device, so nothing you write here is saved. Free up some space, then reload.",
  memory: "This browser window doesn't save anything. What you write here is gone when you close or reload it.",
  offline: "You're not connected, and this device keeps no copy. Keep this window open until you're connected again, or your latest changes are lost.",
  missing: "Your workspace is no longer on this device. The browser may have deleted it because the disk was full. A server or an archive can bring it back.",
};

export function StorageAlert({ client, status, onNavigate, onImport }: { client: StoreClient; status: StatusInfo; onNavigate: (r: Route) => void; onImport: () => void }) {
  const server = useSyncExternalStore(syncConfig.subscribe, syncConfig.get)?.url;
  const mark = useSyncExternalStore(workspaceMark.subscribe, workspaceMark.get);
  const [exporting, setExporting] = useState(false);
  // Mit einem Server kommt der Workspace von dort; trennt man ihn später, ist der Hinweis erledigt.
  useEffect(() => { if (server && mark.lost === "shown") workspaceMark.dismiss(); }, [server, mark]);
  const kind = isGuest() ? undefined : storageAlertKind(status, mark, !!server || syncConfig.unread());
  if (!kind || (kind !== "missing" && kind !== "gone" && !memoryAlertsAllowed())) return null;
  return (
    <div className="shell-alert" role="alert" data-testid="storage-alert" data-kind={kind}>
      <span className="dot error-dot" aria-hidden="true" />
      <BasedInlineStatus message={TEXT[kind]} action={
        kind === "missing" ? <>
          <BasedButton label="Connect a server…" variant="secondary" onClick={() => onNavigate({ name: "settings", page: "sync" })} />
          <BasedButton label="Import an archive…" variant="secondary" onClick={onImport} />
          <BasedButton label="Dismiss" variant="ghost" onClick={() => workspaceMark.dismiss()} />
        </> : kind === "offline" ? null : <>
          {/* Neuladen hilft nur, wo Platz fehlte. Was schon geschrieben ist, soll vorher hinaus können. */}
          {kind === "gone" || kind === "memory" || status.canUndo ? <BasedButton label="Export…" variant="secondary" onClick={() => setExporting(true)} /> : null}
          {kind === "full" || kind === "unopened" ? <BasedButton label="Reload" variant="secondary" onClick={() => location.reload()} /> : null}
        </>} />
      {exporting ? <ExportDialog client={client} onClose={() => setExporting(false)} /> : null}
    </div>
  );
}
