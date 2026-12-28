// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useEffect, useState } from "react";
import { BasedButton, BasedConfirm, BasedDialog, BasedPicker } from "@based/ui/astryx";
import { Row } from "../screens/settings/parts.js";
import { workspaceAPI } from "../home/BackgroundWork.js";
import type { syncConfig } from "../shell/storage.js";

type Target = NonNullable<ReturnType<typeof syncConfig.get>>;
type Rule = { category: string; folder: string; active: boolean };
type Root = { id: string; name: string; provider: string };
const categories = ["Invoice", "Receipt", "Contract", "Document"];
const route = "/agents/v1/capture-filing";

/** `onCount`: wie viele Regeln es gibt; `undefined`, solange das nicht bekannt ist. */
export function FilingRules({ target, onCount }: { target: Target; onCount?: (n: number | undefined) => void }) {
  const [data, setData] = useState<{ target: Target; rules: Rule[]; roots: Root[] }>();
  const [dialog, setDialog] = useState<"pick" | "confirm">();
  const [category, setCategory] = useState("");
  const [folder, setFolder] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let live = true;
    setDialog(undefined); setError(""); setData(undefined);
    Promise.all([workspaceAPI<{ rules: Rule[] }>(target, route), workspaceAPI<{ roots: Root[] }>(target, "/cloud/v1/roots")])
      .then(([a,b]) => { if (live) setData({ target, rules: a.rules, roots: b.roots }); })
      .catch(() => { if (live) setError("Open this setting on the main device with an up-to-date server."); });
    return () => { live = false; };
  }, [target, reload]);
  const current = data?.target === target ? data : undefined;
  const count = current?.rules.length;
  useEffect(() => { onCount?.(count); }, [count, onCount]);
  const choices = categories.filter((c) => !current?.rules.some((r) => r.category === c));
  const root = current?.roots.find((r) => r.id === folder);
  async function change(name: string, add: boolean) {
    if (busy || !current || (add && (!root || !choices.includes(name)))) return;
    setBusy(true); setError("");
    try {
      const { rules } = await workspaceAPI<{ rules: Rule[] }>(target, route, add ?
        { action: "add", category: name, root: folder, confirmed: true } : { action: "remove", category: name });
      setData({ ...current, rules });
    } catch { setError("Could not confirm the change. Reload the rules to check their status."); }
    finally { setDialog(undefined); setBusy(false); }
  }
  return <>
    <Row label="Automatic filing" hint={error || (!current ? "Checking this server…" :
      !current.roots.length ? "Approve a destination folder on your server first. A synced iCloud Drive, Google Drive or kDrive folder works too." :
      "Each approved rule copies future matching files from all devices. Other files wait for review.")}>
      {error || !current?.roots.length ? <BasedButton label="Reload" variant="ghost" disabled={busy} onClick={() => setReload(reload + 1)} /> :
        choices.length > 0 ? <BasedButton label="Add rule" disabled={busy} onClick={() => { setCategory(choices[0]!); setFolder(""); setDialog("pick"); }} /> : null}
    </Row>
    {current?.rules.map((r) => <Row key={r.category} label={r.category} hint={r.folder + (r.active ? "" : " · Folder unavailable")}>
      <BasedButton label="Turn off" ariaLabel={"Turn off automatic filing for " + r.category} disabled={busy} onClick={() => change(r.category, false)} />
    </Row>)}
    {current && dialog === "pick" ? <BasedDialog open title="Automatic filing" onClose={() => setDialog(undefined)}
      actions={<><BasedButton label="Cancel" variant="ghost" onClick={() => setDialog(undefined)} />
        <BasedButton label="Review rule" variant="primary" disabled={!root} onClick={() => setDialog("confirm")} /></>}>
      <BasedPicker label="Category" value={category} options={choices.map((c) => ({ id: c, label: c }))} onChange={setCategory} />
      <BasedPicker label="Destination" value={folder} options={[{ id: "", label: "Choose an approved folder" },
        ...current.roots.map((r) => ({ id: r.id, label: r.name + " · " + r.provider }))]} onChange={setFolder} />
    </BasedDialog> : null}
    {root && dialog === "confirm" ? <BasedConfirm open title={"Automatically file " + category + " captures?"}
      description={"Based will copy future matching documents to " + root.name + " (" + root.provider + ") using the suggested file name. Classification may be wrong. Other people with access to the folder can see these files. Originals stay in Based."}
      actionLabel="Allow automatic copies" danger busy={busy} onClose={() => setDialog("pick")} onConfirm={() => change(category, true)} /> : null}
  </>;
}
