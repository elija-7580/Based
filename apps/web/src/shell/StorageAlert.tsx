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
import { safeReload } from "./safeReload.js";
import { syncConfig } from "./storage.js";
import { memoryAlertsAllowed, onlyInWindow, storageAlertKind, workspaceMark, type StorageAlertKind } from "./storageLoss.js";

const TEXT: Record<StorageAlertKind, string> = {
  gone: "The browser deleted Based's storage. What you see is only in this window now: export it before you close or reload.",
  unopened: "Based couldn't open your workspace. This one is empty and nothing here is saved. Make sure the disk isn't full, then reload.",
  full: "No room left on this device, so nothing is saved. Free up space, then reload.",
  memory: "Nothing here is saved. It is gone when you close or reload this window.",
  offline: "You're offline and this device keeps no copy. Keep this window open until you're back, or your latest changes are lost.",
  missing: "Your workspace is no longer on this device. The browser may have deleted it. A server or an archive can bring it back.",
};

export function StorageAlert({ client, status, onNavigate, onImport }: { client: StoreClient; status: StatusInfo; onNavigate: (r: Route) => void; onImport: () => void }) {
  const server = useSyncExternalStore(syncConfig.subscribe, syncConfig.get)?.url;
  const mark = useSyncExternalStore(workspaceMark.subscribe, workspaceMark.get);
  const [exporting, setExporting] = useState(false);
  const [reloading, setReloading] = useState(false);
  const reload = () => {
    setReloading(true);
    void safeReload({ onExport: () => setExporting(true) }).finally(() => setReloading(false));
  };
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
          {kind === "memory" || onlyInWindow(kind, status) ? <BasedButton label="Export…" variant="secondary" onClick={() => setExporting(true)} /> : null}
          {kind === "full" || kind === "unopened" ? <BasedButton label="Reload" variant="secondary" busy={reloading} onClick={reload} /> : null}
        </>} />
      {/* Nur das Archiv nimmt alles mit und lässt sich ganz wieder einlesen; Markdown ließe zum Beispiel Termine hier. */}
      {exporting ? <ExportDialog client={client} preset="archive" onClose={() => setExporting(false)} /> : null}
    </div>
  );
}
