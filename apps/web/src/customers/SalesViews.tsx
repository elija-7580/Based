// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { BasedButton, BasedField, BasedInlineForm, BasedPicker, BasedToolbar } from "@based/ui/astryx";
import { useEffect, useState, type ReactNode } from "react";
import { workspaceKey } from "../shell/localWorkspace.js";
import { isSalesPeriod } from "./salesPeriod.js";

type Filters = { team: string; owner: string; period: string };
type View = Filters & { name: string };
const key = workspaceKey("based.sales.views.v1");

const isView = (v: unknown): v is View => {
  if (typeof v !== "object" || v === null) return false;
  const { name, team, owner, period } = v as Record<string, unknown>;
  return typeof name === "string" && !!name.trim() && typeof team === "string" && typeof owner === "string" && typeof period === "string";
};
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const sameFilters = (a: Filters, b: Filters) => a.team === b.team && a.owner === b.owner && a.period === b.period;

// Only save filters on this device. Every selection runs a fresh workspace query.
function readViews(): View[] {
  try {
    const rows: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(rows) ? rows.filter(isView) : [];
  } catch { return []; }
}

export function SalesViews({ current, apply, children }: { current: Filters; apply: (filters: Filters) => void; children?: ReactNode }) {
  const [stored, setStored] = useState(readViews);
  const [name, setName] = useState<string>();
  const [error, setError] = useState("");
  // Ansichten mit einem Zeitraum aus einer neueren Version bleiben gespeichert, werden hier aber nicht angeboten.
  const views = stored.filter(v => isSalesPeriod(v.period));
  const selected = views.find(v => sameFilters(v, current));
  useEffect(() => {
    const onStorage = (e: StorageEvent) => { if (e.key === key || e.key === null) setStored(readViews()); };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  const persist = (next: View[]) => {
    try {
      localStorage.setItem(key, JSON.stringify(next));
      setStored(next);
      setName(undefined);
      setError("");
    } catch { setError("Couldn’t save views on this device."); }
  };
  // Vor dem Schreiben neu lesen: Ein zweites Fenster kann inzwischen eine Ansicht gespeichert haben.
  const save = () => {
    const label = name?.trim();
    if (!label) return;
    const latest = readViews();
    if (latest.some(v => sameName(v.name, label))) return setError("Choose a different view name.");
    persist([...latest, { ...current, name: label }]);
  };
  // Nur die Ansicht entfernen, die hier zu sehen ist: Unter ihrem Namen kann ein zweites Fenster inzwischen andere Filter gespeichert haben.
  const remove = (view: View) => {
    const latest = readViews();
    const replaced = latest.find(v => sameName(v.name, view.name) && !sameFilters(v, view));
    if (!replaced) return persist(latest.filter(v => !sameName(v.name, view.name)));
    setStored(latest);
    setError("“" + replaced.name + "” was changed in another window, so it was kept.");
  };
  return <>
    <BasedToolbar label="Deal filters" className="based-tools based-tools-filters cust-bar">
      {children}
      {views.length ? <BasedPicker label="Saved view" value={selected?.name ?? ""} defaultValue="" emptyLabel="Saved view" options={[{ id: "", label: "Reset filters" }, ...views.map(v => ({ id: v.name, label: v.name }))]}
        onChange={id => { setError(""); apply(views.find(v => v.name === id) ?? { team: "", owner: "", period: "" }); }} /> : null}
      {selected ? <BasedButton label="Remove view" variant="ghost" ariaLabel={"Remove view " + selected.name} onClick={() => remove(selected)} />
        : current.team || current.owner || current.period ? <BasedButton label="Save view" variant="ghost" onClick={() => setName("")} /> : null}
    </BasedToolbar>
    {name !== undefined ? <BasedInlineForm title="Save view" subtitle="Only on this device" onClose={() => { setName(undefined); setError(""); }}
      onSubmit={save} actions={<BasedButton label="Save" variant="primary" disabled={!name.trim()} onClick={save} />}>
      <BasedField label="View name" autoFocus value={name} onChange={setName} />
    </BasedInlineForm> : null}
    {error ? <p role="alert" className="t-desc">{error}</p> : null}
  </>;
}
