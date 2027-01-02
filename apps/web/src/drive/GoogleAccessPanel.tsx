// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useState, useSyncExternalStore } from "react";
import { BasedButton, BasedCheck, BasedDialog, BasedSwitcher } from "@based/ui/astryx";
import { mcpRuntime } from "../chat/mcp.js";
import type { StoreClient } from "../worker/client.js";
import type { DriveAccess } from "../connections/shared.js";
import { googleAccess, setGoogleAccess, subscribeGoogleAccess, type GoogleAccess } from "./googleAccess.js";

interface Props { client: StoreClient; folderID?: string; folderName: string }

export function GoogleAccessPanel({ client, folderID, folderName }: Props) {
  const rt = mcpRuntime(client);
  useSyncExternalStore(rt.subscribe, rt.getState);
  const connection = rt.googleDrive();
  if (!connection) return null;
  return <Access key={connection.id} id={connection.id} everywhere={rt.serverDrive(connection.id)} onServer={(mode) => rt.setServerDrive(connection.id, mode)} agents={!!connection.data.exposeToAgents} folderID={folderID} folderName={folderName} />;
}

/** `everywhere`: die Anmeldung liegt am Based-Server, die Einstellung dann auch. Sie gilt für das ganze Drive. */
function Access({ id, agents, folderID, folderName, everywhere, onServer }: Omit<Props, "client"> & {
  id: string; agents: boolean; everywhere: DriveAccess | undefined; onServer: (mode: DriveAccess) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const stored = () => JSON.stringify(everywhere ? { mode: everywhere, folders: null } : googleAccess(id));
  const snapshot = useSyncExternalStore(subscribeGoogleAccess, stored);
  const saved: GoogleAccess = JSON.parse(snapshot);
  const [draft, setDraft] = useState<GoogleAccess>();
  const [error, setError] = useState("");
  const [initial, setInitial] = useState("");
  const close = () => setDraft(undefined);
  const active = saved.mode !== "off" && saved.folders?.length !== 0;
  const current = folderID && folderID !== "root" ? { id: folderID, name: folderName } : undefined;
  const options = draft?.folders ?? [];
  const choices = current && !options.some((f) => f.id === current.id) ? [current, ...options] : options;
  const save = () => {
    if (!draft || busy) return;
    if (initial !== stored()) return setError("Access changed. Reopen this dialog.");
    if (everywhere) {
      setBusy(true); setError("");
      void onServer(draft.mode).then(close, (e: unknown) => setError(e instanceof Error ? e.message : "Could not save access. Try again.")).finally(() => setBusy(false));
      return;
    }
    try { setGoogleAccess(id, draft); close(); }
    catch { setError("Could not save access. Check this device’s storage."); }
  };
  return <>
    <BasedButton variant="ghost" label={active ? "AI access · " + (saved.mode === "read" ? "Read" : saved.folders ? "Create" : "Edit") : "AI access"}
      onClick={() => { setInitial(snapshot); setDraft(saved); setError(""); }} />
    {draft && <BasedDialog open title="Google Drive access" subtitle={(agents ? "Chat and permitted agents" : "Chat only") + (everywhere ? " on all your devices" + (agents ? " and your server" : "") : " on this device")}
      onClose={close} form actions={<>
        <BasedButton label="Cancel" variant="ghost" onClick={close} />
        <BasedButton label="Save access" variant="primary" busy={busy} onClick={save} disabled={draft.mode !== "off" && draft.folders?.length === 0} />
      </>}>
      <section className="fields">
        <BasedSwitcher label="AI access" fill value={draft.mode} items={[{ id: "off", label: "Off" }, { id: "read", label: "Read" },
          { id: "edit", label: draft.folders ? "Create" : "Edit" }]} onChange={(mode) => setDraft({ ...draft, mode: mode as GoogleAccess["mode"] })} />
        {draft.mode !== "off" && <>
          {!everywhere && <BasedCheck label="All accessible folders" checked={draft.folders === null}
            onChange={(all) => setDraft({ ...draft, folders: all ? null : current ? [current] : [] })} />}
          {draft.folders && <>
            <p className="t-desc">{choices.length ? "Includes subfolders. Open another folder to add it." : "Open a folder first to add it here."}</p>
            {choices.map((f) => <BasedCheck key={f.id} label={f.name} description={f.id === current?.id ? "Current folder" : choices.some((o) => o.id !== f.id && o.name === f.name) ? f.id : undefined}
              checked={options.some((row) => row.id === f.id)}
              onChange={(on) => setDraft({ ...draft, folders: on ? [...options, f] : options.filter((row) => row.id !== f.id) })} />)}
          </>}
          <p className="t-desc">{draft.mode === "read" ? "AI can search and read supported files. File content may reach your AI provider." : draft.folders
            ? "AI can read files and create text files after you confirm. Existing files stay unchanged."
            : "AI can read files and request changes through Google Drive. You confirm each change."}</p>
          {!agents && <p className="t-desc">Agents need “Let agents use it” in Connections.</p>}
        </>}
        <p className="t-desc">Separate Google Docs, Sheets and Slides connections have their own permissions.</p>
        {error && <p role="alert" className="t-desc">{error}</p>}
      </section>
    </BasedDialog>}
  </>;
}
