// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useState } from "react";
import { MAIN_AGENT_ID } from "@based/brain";
import { BasedButton, BasedDialog, BasedPicker, BasedSwitcher } from "@based/ui/astryx";
import type { StoreClient } from "../worker/client.js";
import { agentKey, CHAT, computerBinding, grants, sameComputer, setGrant, type AccessMode } from "./computerAccess.js";
import { computerRoots } from "./computer.js";

const providerNames = new Map([["icloud", "iCloud Drive"], ["google", "Google Drive"], ["kdrive", "kDrive"]]);
type Selection = { id: string; label: string };
const modes = [{ id: "off", label: "Off" }, { id: "read", label: "Read" }, { id: "create", label: "Create" }];

export function ComputerAccessPanel({ client }: { client: StoreClient }) {
  const [open, show] = useState(false);
  const [busy, setBusy] = useState(false);
  const [binding, bind] = useState<Awaited<ReturnType<typeof computerBinding>>>();
  const [folders, setFolders] = useState<Selection[]>([]);
  const [agents, setAgents] = useState<Selection[]>([]);
  const [root, select] = useState("");
  const [user, choose] = useState(CHAT);
  /** Noch nicht gespeicherte Änderungen je Person und Ordner. */
  const [changes, setChanges] = useState<ReadonlyMap<string, { user: string; root: string; mode: AccessMode }>>(new Map());
  const pair = JSON.stringify([user, root]);
  const mode = changes.get(pair)?.mode ?? (binding ? grants(binding.key, user).get(root) : undefined) ?? "off";
  const update = (next: AccessMode) => setChanges((all) => new Map(all).set(pair, { user, root, mode: next }));
  const [error, setError] = useState("");
  const load = async () => {
    setBusy(true); show(true); setError(""); bind(undefined); setChanges(new Map());
    try {
      const active = await computerBinding();
      if (!active) throw new Error();
      const [roots, snapshot] = await Promise.all([computerRoots(active.server), client.agentSnapshot()]);
      const first = roots[0];
      if (!first || !await sameComputer(active.server)) throw new Error();
      bind(active);
      setFolders(roots.map(r => ({
        id: r.id, label: (providerNames.get(r.provider) ?? "Computer") + " / " + r.name +
          (roots.some(other => other !== r && other.provider === r.provider && other.name === r.name) ? " · " + r.id.slice(-6) : ""),
      })));
      setAgents([{ id: CHAT, label: "Personal chat" }, { id: agentKey(MAIN_AGENT_ID), label: "Main agent" },
        ...(snapshot.agents ?? []).filter(a => a.id !== MAIN_AGENT_ID).map(a => ({ id: agentKey(a.id), label: a.name }))]);
      select(first.id); choose(CHAT);
    } catch {
      setError("Check your server and connected folders, then try again.");
    } finally { setBusy(false); }
  };
  const save = async () => {
    if (!binding || busy) return;
    setBusy(true);
    try {
      const open = [...changes.values()].filter((c) => c.mode !== "off");
      if (open.length) {
        const known = new Set((await computerRoots(binding.server)).map((r) => r.id));
        if (open.some((c) => !known.has(c.root))) throw new Error();
      }
      if (!await sameComputer(binding.server) || client.getState().status.state === "readonly") throw new Error();
      for (const c of changes.values()) setGrant(binding.key, c.user, c.root, c.mode);
      show(false);
    } catch { setError("Could not update permissions. Reopen folder access and check your server."); }
    finally { setBusy(false); }
  };
  return <>
    <BasedButton label="AI access" variant="ghost" onClick={() => void load()} />
    <BasedDialog open={open} title="Folder access" subtitle="On this device" busy={busy} onClose={() => show(false)}
      actions={<><BasedButton label="Cancel" variant="ghost" disabled={busy} onClick={() => show(false)} />
        {binding && <BasedButton label="Save access" variant="primary" busy={busy} onClick={() => void save()} />}</>}>
      {binding && <section className="fields">
        <BasedPicker label="Folder" options={folders} value={root} onChange={select} />
        <BasedPicker label="Allow" options={agents} value={user} onChange={choose} />
        <BasedSwitcher label="Permission" items={modes} value={mode} onChange={v => update(v as AccessMode)} fill disabled={busy} />
        <p className="t-desc">Access includes subfolders. Names and file contents may be sent to your AI provider.
          {mode === "create" && " Create includes reading. New text files always need your confirmation. Existing files stay unchanged."}</p>
        <p className="t-desc">Manage runs on the Mac server separately in Sync &amp; server.</p>
      </section>}
      {busy && !binding && <p role="status">Loading permissions…</p>}
      {error && <p role="alert">{error}</p>}
    </BasedDialog>
  </>;
}
