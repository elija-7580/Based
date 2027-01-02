// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import type { LibraryItem, MatchDraft, MatchPreview, RowMatch } from "@based/core";
import { BasedButton, BasedField, BasedPicker } from "@based/ui/astryx";
import { useEffect, useState } from "react";
import type { StoreClient } from "../worker/client.js";

interface Props {
  client: StoreClient;
  sources: LibraryItem[];
  item: LibraryItem;
  busy: boolean;
  onBack: () => void;
  onSave: (fn: () => Promise<unknown>) => void;
}

const modes = [{ id: "exact", label: "Same value" }, { id: "domain", label: "Work domain" }];
type Preview = { key: string; value?: MatchPreview; error?: string };

export function LibraryMatching({ item, sources, client, busy, onBack, onSave }: Props) {
  const source = item.source!;
  const targets = sources.filter(i => i.source && i.id !== item.id);
  const existing = source.relations.find(r => r.rule);
  const [relationID, setRelationID] = useState(existing?.id ?? "");
  const relation = source.relations.find(r => r.id === relationID);
  const [targetID, setTargetID] = useState(existing?.target ?? (targets.length === 1 ? targets[0]!.source!.databaseID : ""));
  const target = targets.find(i => i.source!.databaseID === targetID);
  const [mode, setMode] = useState<RowMatch["mode"]>(existing?.rule?.mode ?? "exact");
  const [from, setFrom] = useState(existing?.rule?.sourceID ?? "");
  const [to, setTo] = useState(existing?.rule?.targetID ?? "");
  const [name, setName] = useState("");
  const [search, setSearch] = useState("");
  const [preview, setPreview] = useState<Preview>();
  const fromFields = source.fields.filter(f => mode === "exact" || f.domain);
  const toFields = target?.source?.fields.filter(f => mode === "exact" || f.domain) ?? [];
  const sourceID = from || fromFields[0]?.id || "";
  const fieldID = to || toFields[0]?.id || "";
  const draft: MatchDraft = {
    databaseID: source.databaseID, sourceID, targetDatabaseID: targetID, targetID: fieldID, mode,
    ...(relation ? { relationID } : {}),
  };
  /** Die Seite, der ein passendes Feld fehlt: Ohne sie gäbe es nie eine Vorschau (Astra, 27.12.2026, E14-025). */
  const lacking = !target ? undefined : !sourceID ? item : !fieldID ? target : undefined;
  // Changes to the proposed column name do not invalidate the preview.
  const key = JSON.stringify(draft);
  useEffect(() => {
    const next = JSON.parse(key) as MatchDraft;
    if (!next.targetDatabaseID || !next.sourceID || !next.targetID) return;
    let active = true;
    client.command<MatchPreview>({ op: "previewRowMatch", draft: next }).then(
      value => { if (active) setPreview({ key, value }); },
      e => { if (active) setPreview({ key, error: e instanceof Error ? e.message : String(e) }); },
    );
    return () => { active = false; };
  }, [client, key]);
  const result = preview?.key === key ? preview : undefined;
  const left = (["unmatched", "ambiguous", "manual"] as const).flatMap(k => result?.value?.[k] ? [`${result.value[k]} ${k}`] : []).join(" · ");
  const chooseRelation = (id: string) => {
    const r = source.relations.find(x => x.id === id);
    setRelationID(id);
    setTargetID(r?.target ?? "");
    setFrom(r?.rule?.sourceID ?? "");
    setTo(r?.rule?.targetID ?? "");
    setMode(r?.rule?.mode ?? "exact");
    setSearch("");
    setName("");
  };
  const options = targets.filter(t => t.title.toLowerCase().includes(search.trim().toLowerCase()) || t === target)
    .map(t => ({ id: t.source!.databaseID, label: t.title, description: t.location }));
  const suggested = target ? target.title + (source.properties.includes(target.title) ? " link" : "") : "";
  const column = name.trim() || suggested;
  const duplicate = !relation && source.properties.some(n => n.toLowerCase() === column.toLowerCase());
  return (
    <>
      <div className="lib-source-info"><strong>{item.title}</strong></div>
      {source.relations.length ? <BasedPicker label="Relation" disabled={busy} value={relationID} onChange={chooseRelation}
        options={[{ id: "", label: "New relation" }, ...source.relations.map(r => ({ id: r.id, label: r.label, description: r.rule ? "Automatic" : "Manual" }))]} /> : null}
      <div className="lib-type-controls">
        <BasedPicker label="Match by" disabled={busy} value={mode} options={modes} onChange={id => {
          setMode(id === "domain" ? "domain" : "exact");
          if (id === "domain" && !source.fields.some(f => f.id === from && f.domain)) setFrom("");
          if (id === "domain" && !target?.source?.fields.some(f => f.id === to && f.domain)) setTo("");
        }} />
        <BasedPicker label="From" disabled={busy} value={sourceID} options={fromFields} onChange={setFrom} />
      </div>
      {mode === "domain" ? <span className="t-desc">Personal email providers are skipped.</span> : null}
      {!relation && targets.length > 12 ? <BasedField label="Find a database" type="search" value={search} onChange={setSearch} /> : null}
      <div className="lib-type-controls">
        {relation ? <strong>{target?.title ?? "Database unavailable"}</strong>
          : options.length ? <BasedPicker label={target ? "Database" : "Choose database"} disabled={busy} options={options} value={targetID} onChange={id => {
            setTargetID(id); setTo(""); setSearch("");
          }} /> : <span className="t-desc">{targets.length ? "No matching databases." : "Create another database to match rows."}</span>}
        {target ? <BasedPicker label="To" disabled={busy} value={fieldID} options={toFields} onChange={setTo} /> : null}
      </div>
      {target && !relation ? <BasedField label="New relation" disabled={busy} value={name} placeholder={suggested} onChange={setName}
        {...(duplicate ? { error: "Choose a new name or select an existing relation." } : {})} /> : null}
      <div className="lib-source-info" role="status">
        {result?.value ? <>
          <strong>{result.value.matched} matched</strong>
          {left ? <span className="t-desc">{left}</span> : null}
          {result.value.examples.map((pair, i) => <span key={i}>{pair.from} → {pair.to}</span>)}
          <span className="t-desc">Matches update as rows change. Links you set yourself stay.</span>
        </> : lacking ? <span className="t-desc">{lacking.title} has no {mode === "domain" ? "email, website or domain field" : "field to match"}.{mode === "domain" ? " Match by the same value instead, or add one." : ""}</span>
          : result?.error ?? (target ? "Checking matches…" : "")}
        {lacking && mode === "domain" ? <span><BasedButton label="Use same value" disabled={busy} onClick={() => setMode("exact")} /></span> : null}
      </div>
      <div className="lib-type-controls">
        <BasedButton label="Back" variant="ghost" disabled={busy} onClick={onBack} />
        {relation?.rule ? <BasedButton label="Stop matching" variant="ghost" disabled={busy}
          onClick={() => onSave(() => client.command({ op: "clearRowMatch", databaseID: source.databaseID, relationID }))} /> : null}
        <BasedButton label="Save matching" variant="primary" disabled={!result?.value || !target || duplicate || (!relation && !column)} busy={busy}
          onClick={() => onSave(() => client.command({ op: "setRowMatch", draft: { ...draft, name: column } }))} />
      </div>
    </>
  );
}
