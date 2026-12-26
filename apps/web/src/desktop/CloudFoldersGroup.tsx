// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useState, useSyncExternalStore } from "react";
import { MAIN_AGENT_ID } from "@based/brain";
import type { StoreClient } from "../worker/client.js";
import { BasedButton, BasedCheck, BasedConfirm, BasedDialog, BasedPicker } from "@based/ui/astryx";
import { Group, Row } from "../screens/settings/parts.js";
import { localServer, type CloudFolder } from "./localServer.js";

const providers = [
  { id: "icloud", label: "iCloud Drive" },
  { id: "google", label: "Google Drive" },
  { id: "kdrive", label: "Infomaniak kDrive" },
  { id: "other", label: "Other folder" },
];

export function CloudFoldersGroup({ client }: { client: StoreClient }) {
  const server = localServer();
  const state = useSyncExternalStore(server.subscribe, server.getState);
  const [editing, setEditing] = useState<CloudFolder>();
  const [agents, setAgents] = useState<{ id: string; name: string }[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const openAgents = async (item: CloudFolder) => {
    setBusy(true); setNote("");
    try {
      const snapshot = await client.agentSnapshot();
      setAgents([{ id: MAIN_AGENT_ID, name: "Main agent" }, ...(snapshot.agents ?? []).filter(a => a.id !== MAIN_AGENT_ID)]);
      setSelected(item.backgroundAgents ?? []);
      setEditing(item);
    } catch { setNote("Could not load agents. Check the workspace and try again."); }
    finally { setBusy(false); }
  };
  const [provider, setProvider] = useState("icloud");
  const [pending, setPending] = useState<CloudFolder>();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const selectFolder = async () => {
    setNote("");
    try {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const path = await open({ directory: true, multiple: false, title: "Choose a folder to share with Based" });
      if (!path) return;
      if (state.cloudFolders.some((item) => item.path === path)) return setNote("This folder is already connected.");
      if (path === "/" || path.split("/").some((part) => part.startsWith("."))) return setNote("Choose a visible project folder.");
      const { homeDir } = await import("@tauri-apps/api/path");
      if (path.replace(/\/+$/, "") === (await homeDir()).replace(/\/+$/, "")) return setNote("Choose a specific folder inside your home folder.");
      setPending({ provider: provider as CloudFolder["provider"], path, approval: crypto.randomUUID() });
    } catch { setNote("Could not open the folder picker. Check folder access in System Settings."); }
  };
  const change = async (folders: CloudFolder[]) => {
    setBusy(true);
    setPending(undefined);
    setNote("");
    try {
      await server.setCloudFolders(folders);
      if (server.getState().status === "failed") setNote("The server could not restart. Check its status above.");
      else if (server.getState().status === "running") {
        const available = await server.availableCloudFolders();
        if (available.roots.length < folders.length) setNote("Some folders are unavailable. Open them in Finder and check that they are downloaded.");
      }
    } catch { setNote("Could not verify folder access. Check the local server and try again."); }
    finally { setBusy(false); }
  };
  return <Group>
      <Row label="Connected folders" hint="Choose a folder already synced to this Mac. Its files become available in Drive through this local server.">
        <BasedPicker label="Provider" value={provider} onChange={setProvider} options={providers} />
      </Row>
      <Row label="Folder access">
        <BasedButton label="Choose folder…" disabled={busy || state.status === "starting" || state.cloudFolders.length >= 24} onClick={() => void selectFolder()} />
      </Row>
      {state.cloudFolders.map((item) => <Row key={item.path} label={providers.find((p) => p.id === item.provider)?.label ?? "Folder"} hint={item.path}>
        {(item.provider === "icloud" || item.provider === "google") && <BasedButton label={"Server agents · " + (item.backgroundAgents?.length ?? 0)} disabled={busy || state.status === "starting"}
          onClick={() => void openAgents(item)} />}
        <BasedButton variant="ghost" label="Disconnect" ariaLabel={"Disconnect " + item.path} disabled={busy} onClick={() => void change(state.cloudFolders.filter((other) => other.path !== item.path))} />
      </Row>)}
      {editing && <BasedDialog open title="Server agents" subtitle={editing.path} onClose={() => setEditing(undefined)}
        actions={<><BasedButton variant="ghost" label="Cancel" onClick={() => setEditing(undefined)} />
          <BasedButton variant="primary" label="Save and restart" onClick={() => {
            const backgroundAgents = selected.filter(id => agents.some(a => a.id === id));
            setEditing(undefined);
            void change(state.cloudFolders.map(f => f.path === editing.path ? { ...f, backgroundAgents } : f));
          }} /></>}>
        <section className="fields">
          <p className="t-desc">Allow these agents to read this folder and its subfolders in runs on this server. Contents may be sent to your AI provider. The server must be running.</p>
          {agents.map(a => <BasedCheck key={a.id} label={a.name} checked={selected.includes(a.id)}
            onChange={on => setSelected(ids => on ? [...ids, a.id] : ids.filter(id => id !== a.id))} />)}
        </section>
      </BasedDialog>}
      {note && <Row label="Status" hint={note} />}
      <BasedConfirm open={!!pending} title="Connect this folder?" actionLabel="Connect folder"
        description={(pending?.path ?? "") + " and its subfolders will be readable on this Mac and paired devices through the local server. Saving a copy requires confirmation. The local server will start or restart."}
        onClose={() => setPending(undefined)} onConfirm={() => { if (pending) void change([...state.cloudFolders, pending]); }} />
  </Group>;
}
