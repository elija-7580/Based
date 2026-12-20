// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { lazy, Suspense, useEffect, useState, useSyncExternalStore } from "react";
import { BasedButton, BasedDialog, BasedLinkRow, BasedMenu } from "@based/ui/astryx";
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

const Routine = lazy(() => import("../team/RoutineDialog.js").then(m => ({ default: m.RoutineDialog })));
type Panel = "icloud" | "google" | "automate";

function SourceIcon({ google }: { google: boolean }) {
  return google ? <svg aria-hidden="true" width="26" height="26" viewBox="0 0 32 32">
    <path fill="var(--drive-green)" d="M11 3h10L10 23H0z"/>
    <path fill="var(--drive-yellow)" d="M11 3h10l11 20H22z"/>
    <path fill="var(--drive-blue)" d="M5 29l5-9h20l2 3-4 6z"/>
  </svg> : <svg aria-hidden="true" width="26" height="26" viewBox="0 0 32 32" fill="var(--drive-blue)">
    <path d="M8 26a7 7 0 0 1-2-13.7 10 10 0 0 1 19.6-.4A7.1 7.1 0 0 1 25 26Z"/>
  </svg>;
}

/** Show actual account state separately from the permissions for each agent. */
export function DriveSources({ client, navigate, google }: {
  client: StoreClient;
  navigate: (r: Route) => void;
  google: {connected: boolean; onOpen: () => void} | undefined;
}) {
  const [panel, show] = useState<Panel>();
  const [roots, update] = useState<ComputerRoot[]>();
  const [snap, setSnap] = useState<AgentSnapshot>();
  const [error, setError] = useState("");
  const ai = useSyncExternalStore(aiSetting.subscribe, aiSetting.get);
  const runtime = mcpRuntime(client);
  const state = useSyncExternalStore(runtime.subscribe, runtime.getState);
  const account = runtime.googleDrive() ?? state.connections.find(c => c.data.catalogID === "google-drive");
  const getMode = () => {
    if (!account) return "off";
    const policy = googleAccess(account.id);
    if (policy.folders?.length === 0) return "off";
    return policy.mode === "edit" && policy.folders ? "create" : policy.mode;
  };
  const mode = useSyncExternalStore(subscribeGoogleAccess, getMode);
  const cloud = roots?.filter(r => r.provider === "icloud") ?? [];
  const desktopGoogle = roots?.filter(r => r.provider === "google") ?? [];
  const connected = ai && !!account?.data.enabled;
  const status = !ai ? "AI is off" : !account ? "Not connected" : !connected ? "Paused" :
    mode === "off" ? "AI access off" : (account.data.exposeToAgents ? "Permitted agents" : "Chat only") + (mode === "read" ? " · Read" : mode === "create" ? " · Create" : " · Edit");
  const count = (n: number) => n === 1 ? "1 shared folder" : n + " shared folders";
  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => { void computerRoots(undefined, controller.signal).then(r => {
      if (!controller.signal.aborted) update(r);
    }).catch(() => { if (!controller.signal.aborted) update(undefined); }); };
    refresh();
    window.addEventListener("focus", refresh);
    return () => { controller.abort(); window.removeEventListener("focus", refresh); };
  }, []);
  const go = (r: Route) => { show(undefined); navigate(r); };
  const settings = () => go({ name: "settings", page: "sync" });
  const agents = () => go({ name: "settings", page: "agents" });
  const folders = () => go({name:"drive", source:"computer"});
  const create = async () => {
    setError("");
    try { setSnap(await client.agentSnapshot()); show(undefined); }
    catch { setError("Could not load agents. Try again in a moment."); }
  };
  const googleTab = panel === "google";
  const list = googleTab ? desktopGoogle : cloud;
  return <section className="drive-sources" aria-label="Connected storage">
    <div className="drive-sources-head"><span className="t-meta">Cloud storage</span>
      <BasedMenu label="Agent access" variant="ghost" align="end" items={[
        {label:"iCloud Drive",description:"Manage access to Mac folders",onSelect:()=>show("icloud")},
        {label:"Google Drive",description:"Choose folders and permissions",onSelect:()=>show("google")},
        {},{label:"Review changed files",description:"Set up a recurring agent task",onSelect:()=>show("automate")},
        {label:"All connections",onSelect:()=>go({name:"connections"})},
      ]}/>
    </div>
    <div className="drive-source-grid">
      <BasedLinkRow label="iCloud Drive" snippet={cloud.length ? count(cloud.length) : "Choose folders on your Mac"} icon={<SourceIcon google={false}/>}
        meta={cloud.length ? "Manage" : "Set up"} onClick={()=>show("icloud")} testID="source-icloud"/>
      <BasedLinkRow label="Google Drive" snippet={desktopGoogle.length && !connected ? count(desktopGoogle.length) : status}
        icon={<SourceIcon google/>} meta={account || desktopGoogle.length ? "Manage" : "Set up"} onClick={()=>show("google")} testID="source-google"/>
    </div>
    {panel && <BasedDialog open title={panel==="automate" ? "Review changed files" : googleTab ? "Google Drive" : "iCloud Drive"}
      onClose={()=>show(undefined)} actions={<>
        <BasedButton variant="ghost" label="Close" onClick={()=>show(undefined)}/>
        {panel==="automate" ? <BasedButton variant="primary" label={ai?"Set up routine":"Agents & AI"} onClick={ai?()=>void create():agents}/> :
          googleTab ? <BasedButton variant="primary" label={!ai?"Agents & AI":connected?"Open Google Drive":account?"Connections":"Connect Google Drive"}
            onClick={!ai?agents:connected?()=>go({name:"drive",source:"google"}):account||!google?()=>go({name:"connections"}):google.onOpen}/> :
            <BasedButton variant="primary" label={list.length?"Manage access":"Sync & server"} onClick={list.length?folders:settings}/>}
      </>}>
      <div className="drive-setup">
        {panel==="automate" ? <>
          <p>Choose an agent and a schedule to review new or updated files. The routine starts only after you save it.</p>
          <p className="t-desc">With Based closed, a running server with a model and separate folder permissions is required. Google Drive must be synced to that computer.</p>
          {error && <p role="alert">{error}</p>}
        </> : <>
          {googleTab && <>
            <strong>{status}</strong>
            <p>{!ai ? "Enable AI in Agents & AI, then return here to connect a Google account." :
              connected ? "Open Google Drive to select folders and permissions. Under Connections, choose “Let agents use it” to allow delegated tasks." :
              "Sign in through Connections. Chat can read files within your Google permissions. Access for agents is a separate choice."}</p>
          </>}
          <strong>{googleTab ? "Google Drive for desktop" : "Folders on your Mac"}</strong>
          <p>{isTauri() ? "In Sync & server, choose a provider and a synced folder. Keep its files downloaded on this Mac." :
            "In the Mac app, open Sync & server → Connected folders and choose a downloaded folder. Pair this device with that server to see it here."}</p>
          {list.map(r=><BasedLinkRow key={r.id} label={r.name} icon={<Icon name="folder" size={16}/>} meta="Open"
            onClick={()=>go({name:"drive",source:"computer",cloudFolder:r.id})}/>)}
          <p className="t-desc">Each Mac folder needs a separate grant for chat or an agent. Creating files requires confirmation.</p>
          {(googleTab || list.length>0) && <BasedButton label="Folder settings" onClick={settings}/>}
          {googleTab && list.length>0 && <BasedButton label="Manage access" onClick={folders}/>}
        </>}
      </div>
    </BasedDialog>}
    {snap && <Suspense fallback={<p role="status">Loading routine…</p>}><Routine client={client} snap={snap} preset={driveReview} onClose={()=>setSnap(undefined)} onNavigate={navigate}/></Suspense>}
  </section>;
}
