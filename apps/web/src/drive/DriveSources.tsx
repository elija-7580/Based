// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { lazy, Suspense, useEffect, useState, useSyncExternalStore } from "react";
import { BasedButton, BasedInlineForm, BasedLinkRow } from "@based/ui/astryx";
import type { AgentSnapshot } from "@based/brain";
import { computerRoots, type ComputerRoot } from "./computer.js";
import { isTauri } from "../desktop.js";
import { Icon } from "../icons.js";
import { aiSetting } from "../shell/ai.js";
import type { Route } from "../shell/router.js";
import type { StoreClient } from "../worker/client.js";
import { mcpRuntime } from "../chat/mcp.js";
import { googleAccess, subscribeGoogleAccess } from "./googleAccess.js";
import { driveReview } from "../team/routines.js";

const Routine = lazy(() => import("../team/RoutineEditor.js").then(m => ({ default: m.RoutineEditor })));
export type DrivePanel = "icloud" | "google" | "automate";

/**
 * Zugriff der AI auf iCloud und Google Drive und die Routine für geänderte Dateien, aus „More“. Die Ablagen selbst
 * stehen in der Spalte (DriveSidebar). Show actual account state separately from the permissions for each agent.
 */
export function DriveSources({ client, navigate, google, panel, show }: {
  /** Offenes Blatt; auch das Menü „More“ der Kopfzeile öffnet es. */
  panel: DrivePanel | undefined;
  show: (panel: DrivePanel | undefined) => void;
  client: StoreClient;
  navigate: (r: Route) => void;
  google: {connected: boolean; onOpen: () => void} | undefined;
}) {
  const [roots, update] = useState<ComputerRoot[]>();
  const [snap, setSnap] = useState<AgentSnapshot>();
  const [error, setError] = useState("");
  const ai = useSyncExternalStore(aiSetting.subscribe, aiSetting.get);
  const runtime = mcpRuntime(client);
  const state = useSyncExternalStore(runtime.subscribe, runtime.getState);
  const account = runtime.googleDrive() ?? state.connections.find(c => c.data.catalogID === "google-drive");
  const getMode = () => {
    if (!account) return "off";
    const everywhere = runtime.serverDrive(account.id);
    if (everywhere) return everywhere;
    const policy = googleAccess(account.id);
    if (policy.folders?.length === 0) return "off";
    return policy.mode === "edit" && policy.folders ? "create" : policy.mode;
  };
  const [subscribe] = useState(() => (f: () => void) => {
    const off = [subscribeGoogleAccess(f), runtime.subscribe(f)];
    return () => off.forEach(stop => stop());
  });
  const mode = useSyncExternalStore(subscribe, getMode);
  const cloud = roots?.filter(r => r.provider === "icloud") ?? [];
  const desktopGoogle = roots?.filter(r => r.provider === "google") ?? [];
  const connected = ai && !!account?.data.enabled;
  const status = !ai ? "AI is off" : !account ? "Not connected" : !connected ? "Paused" :
    mode === "off" ? "AI access off" : (account.data.exposeToAgents ? "Permitted agents" : "Chat only") + (mode === "read" ? " · Read" : mode === "create" ? " · Create" : " · Edit");
  const open = panel === "icloud" || panel === "google";
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const refresh = () => { void computerRoots(undefined, controller.signal).then(r => {
      if (!controller.signal.aborted) update(r);
    }).catch(() => { if (!controller.signal.aborted) update(undefined); }); };
    refresh();
    window.addEventListener("focus", refresh);
    return () => { controller.abort(); window.removeEventListener("focus", refresh); };
  }, [open]);
  const go = (r: Route) => { show(undefined); navigate(r); };
  const settings = () => go({ name: "settings", page: "sync-advanced" });
  const agents = () => go({ name: "settings", page: "agents" });
  const folders = () => go({name:"drive", source:"computer"});
  const create = async () => {
    setError("");
    try { setSnap(await client.agentSnapshot()); show(undefined); }
    catch { setError("Could not load agents. Try again in a moment."); }
  };
  const googleTab = panel === "google";
  const list = googleTab ? desktopGoogle : cloud;
  if (!panel && !snap) return null;
  return <section className="drive-sources" aria-label="Storage access">
    {panel && <BasedInlineForm title={panel==="automate" ? "Review changed files" : googleTab ? "Google Drive" : "iCloud Drive"}
      onClose={()=>show(undefined)} actions={<>
        <BasedButton variant="ghost" label="Close" onClick={()=>show(undefined)}/>
        {panel==="automate" ? <BasedButton variant="primary" label={ai?"Set up routine":"AI settings"} onClick={ai?()=>void create():agents}/> :
          googleTab ? <BasedButton variant="primary" label={!ai?"AI settings":connected?"Open Google Drive":account?"Connections":"Connect Google Drive"}
            onClick={!ai?agents:connected?()=>go({name:"drive",source:"google"}):account||!google?()=>go({name:"connections"}):google.onOpen}/> :
            <BasedButton variant="primary" label={list.length?"Manage access":"Sync & server"} onClick={list.length?folders:settings}/>}
      </>}>
      <div className="drive-setup">
        {panel==="automate" ? <>
          <p>An agent looks at new or updated files on a schedule.</p>
          <p className="t-desc">While Based is closed, this needs a running server with a model and its own folder permissions. Google Drive must be synced to that computer.</p>
          {error && <p role="alert">{error}</p>}
        </> : <>
          {googleTab && <>
            {account && <strong>{status}</strong>}
            <p>{!ai ? "Turn on AI to connect a Google account." :
              connected ? "Choose folders and permissions in Google Drive. For delegated tasks, turn on “Let agents use it” in Connections." :
              "Chat reads files within your Google permissions. Agents need a separate choice."}</p>
          </>}
          {googleTab && <strong>Google Drive for desktop</strong>}
          {list.length === 0 && <p>{isTauri() ? "Choose a synced folder in Sync & server → Advanced. Keep its files downloaded on this Mac." :
            "In the Mac app, choose a downloaded folder in Sync & server → Advanced → Connected folders. Then pair this device with that server."}</p>}
          {list.map(r=><BasedLinkRow key={r.id} label={r.name} icon={<Icon name="folder" size={16}/>} meta="Open"
            onClick={()=>go({name:"drive",source:"computer",cloudFolder:r.id})}/>)}
          <p className="t-desc">Each folder needs its own permission for chat or an agent. Creating files asks you first.</p>
          {(googleTab || list.length>0) && <BasedButton variant="ghost" label="Folder settings" onClick={settings}/>}
          {googleTab && list.length>0 && <BasedButton variant="ghost" label="Manage access" onClick={folders}/>}
        </>}
      </div>
    </BasedInlineForm>}
    {snap && <Suspense fallback={<p role="status">Loading routine…</p>}><Routine client={client} snap={snap} preset={driveReview} onClose={()=>setSnap(undefined)} onNavigate={navigate}/></Suspense>}
  </section>;
}
