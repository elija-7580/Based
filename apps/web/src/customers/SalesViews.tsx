// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { BasedButton, BasedField, BasedInlineForm, BasedPicker, BasedToolbar } from "@based/ui/astryx";
import { useState, type ReactNode } from "react";
import { workspaceKey } from "../shell/localWorkspace.js";

type Filters = { team: string; owner: string; period: string };
type View = Filters & { name: string };
const key = workspaceKey("based.sales.views.v1");

// Only save filters on this device. Every selection runs a fresh workspace query.
function readViews(): View[] {
  try {
    const rows: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(rows) ? rows.filter(v => v && typeof v.name === "string" && v.name.trim() &&
      typeof v.team === "string" && typeof v.owner === "string" && ["", "month"].includes(v.period)) : [];
  } catch { return []; }
}

export function SalesViews({ current, apply, children }: { current: Filters; apply: (filters: Filters) => void; children?: ReactNode }) {
  const [views, setViews] = useState(readViews);
  const [name, setName] = useState<string>();
  const [error, setError] = useState("");
  const selected = views.find(v => v.owner === current.owner && v.team === current.team && v.period === current.period);
  const persist = (next: View[]) => {
    try {
      localStorage.setItem(key, JSON.stringify(next));
      setViews(next);
      setName(undefined);
      setError("");
    } catch { setError("Couldn’t save views on this device."); }
  };
  const save = () => {
    const label = name?.trim();
    if (!label) return;
    if (views.some(v => v.name.toLowerCase() === label.toLowerCase())) return setError("Choose a different view name.");
    persist([...views, { ...current, name: label }]);
  };
  return <>
    <BasedToolbar label="Deal filters" className="based-tools based-tools-filters cust-bar">
      {children}
      {views.length ? <BasedPicker label="Saved view" value={selected?.name ?? ""} defaultValue="" emptyLabel="Saved view" options={[{ id: "", label: "Reset filters" }, ...views.map(v => ({ id: v.name, label: v.name }))]}
        onChange={id => apply(views.find(v => v.name === id) ?? { team: "", owner: "", period: "" })} /> : null}
      {selected ? <BasedButton label="Remove view" variant="ghost" ariaLabel={"Remove view " + selected.name} onClick={() => persist(views.filter(v => v !== selected))} />
        : current.team || current.owner || current.period ? <BasedButton label="Save view" variant="ghost" onClick={() => setName("")} /> : null}
    </BasedToolbar>
    {name !== undefined ? <BasedInlineForm title="Save view" subtitle="Only on this device" onClose={() => { setName(undefined); setError(""); }}
      onSubmit={save} actions={<BasedButton label="Save" variant="primary" disabled={!name.trim()} onClick={save} />}>
      <BasedField label="View name" autoFocus value={name} onChange={setName} />
    </BasedInlineForm> : null}
    {error ? <p role="alert" className="t-desc">{error}</p> : null}
  </>;
}
