// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { LIBRARY_COLORS, LIBRARY_PRESETS, WORKSPACE_TASKS_BLOCK_ID, parseLibraryType, type LibraryItem, type LibraryType } from "@based/core";
import { COMPANIES_DB_ID, PEOPLE_DB_ID } from "@based/brain/crm";
import { BasedButton, BasedField, BasedIconButton, BasedPicker, BasedSheet } from "@based/ui/astryx";
import { useState } from "react";
import { LibraryTypeBadge } from "../components/LibraryTypeBadge.js";
import { Icon } from "../icons.js";
import { LibraryMatching } from "./LibraryMatching.js";
import type { StoreClient } from "../worker/client.js";

interface Props {
  client: StoreClient;
  sources: LibraryItem[];
  readOnly: boolean;
  onClose: () => void;
  onOpen: (id: string) => void;
  onFilter: (type: LibraryType) => void;
  onChange: () => void;
}

const colors = LIBRARY_COLORS.map(id => ({ id, label: id[0]!.toUpperCase() + id.slice(1) }));
const presets = Object.values(LIBRARY_PRESETS);

export function LibraryTypes({ client, sources, readOnly, onClose, onOpen, onFilter, onChange }: Props) {
  const [query, setQuery] = useState("");
  const [matching, setMatching] = useState<LibraryItem>();
  const [editing, setEditing] = useState<LibraryItem | "new">();
  const [name, setName] = useState("");
  const [title, setTitle] = useState("");
  const [color, setColor] = useState<LibraryType["color"]>("green");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [limit, setLimit] = useState(40);
  const draft = parseLibraryType({ name, color });
  const current = editing === "new" ? undefined : editing;
  const begin = (item: LibraryItem | "new") => {
    const type = item === "new" ? undefined : item.libraryType;
    setName(type?.name ?? "");
    setColor(type?.color ?? "green");
    setTitle("");
    setError("");
    setEditing(item);
  };
  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try { await fn(); onChange(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  const change = (value?: LibraryType | false) => void run(async () => {
    if (current?.source) {
      await client.command({ op: "setLibraryType", databaseID: current.source.databaseID, value });
    } else if (editing === "new" && value && title.trim()) {
      await client.command({ op: "createDatabase", title: title.trim(), libraryType: value });
      setQuery(title.trim());
    } else return;
    setEditing(undefined);
  });
  const find = query.trim().toLowerCase();
  const matches = sources.filter(item => !find || [item.title, item.libraryType?.name, ...item.source!.properties].some(s => s?.toLowerCase().includes(find)));
  const hasCRM = sources.some(item => item.source?.databaseID === PEOPLE_DB_ID || item.source?.databaseID === COMPANIES_DB_ID);
  const close = () => { if (!busy) onClose(); };
  return (
    <BasedSheet open onClose={close} title={matching ? "Match rows" : editing === "new" ? "New database" : current ? "Edit type" : "Library types"}
      subtitle={matching ? "Link rows when two fields match. Manual links always take priority." : editing ? "A label for this database and its rows. Matching and automations stay unchanged." : "Choose a type to filter its rows. Star a database to pin it in the sidebar."}
      testID="library-types">
      <div className="lib-types">
        {matching ? <LibraryMatching client={client} sources={sources} item={matching} busy={busy}
          onBack={() => { setMatching(undefined); setError(""); }}
          onSave={fn => void run(async () => { await fn(); setMatching(undefined); })} /> : editing ? (
          <>
            {current ? (
              <div className="lib-source-info">
                <strong>{current.title}</strong>
                <span className="t-desc">{current.source?.properties.join(" · ")}</span>
              </div>
            ) : <BasedField label="Database name" placeholder="Plants" disabled={busy} value={title} onChange={setTitle} autoFocus />}
            <BasedField label="Type name" placeholder="Plant" disabled={busy} value={name} onChange={setName} autoFocus={!!current}
              {...(name.length > 40 ? { error: "Use up to 40 characters." } : {})} />
            <div className="lib-type-controls" aria-label="Suggested labels" role="group">
              {presets.map(t => <LibraryTypeBadge key={t.name} type={t} {...(busy ? {} : { onClick: () => { setName(t.name); setColor(t.color); } })} />)}
            </div>
            <div className="lib-type-controls">
              <BasedPicker label="Color" disabled={busy} options={colors} value={color} onChange={v => setColor(LIBRARY_COLORS.find(c => c === v) ?? color)} />
              <LibraryTypeBadge type={draft} />
            </div>
            <div className="lib-type-controls">
              <BasedButton label="Back" variant="ghost" disabled={busy} onClick={() => { setEditing(undefined); setError(""); }} />
              {current ? <BasedButton label="Reset" variant="ghost" disabled={busy} onClick={() => change()} /> : null}
              {current?.libraryType ? <BasedButton label="Remove type" variant="ghost" disabled={busy} onClick={() => change(false)} /> : null}
              <BasedButton label={current ? "Save type" : "Create database"} variant="primary" disabled={!draft || (!current && !title.trim())} busy={busy} onClick={() => change(draft)} />
            </div>
          </>
        ) : (
          <>
            <BasedField label="Find a database" labelHidden type="search" placeholder="Search names or properties" value={query}
              onChange={value => { setQuery(value); setLimit(40); }} />
            {!readOnly ? <div className="lib-type-controls">
              <BasedButton label="New database" icon={<Icon name="plus" size={16} />} onClick={() => begin("new")} />
              {!hasCRM ? <BasedButton label="Set up People & Companies" variant="ghost" disabled={busy} onClick={() => void run(async () => {
                await client.customers({ op: "openDatabase", databaseID: PEOPLE_DB_ID });
                setQuery("");
              })} /> : null}
              {!sources.some(item => item.id === WORKSPACE_TASKS_BLOCK_ID) ? <BasedButton label="Open Tasks database" variant="ghost" disabled={busy} onClick={() => void run(async () => {
                const task = await client.command<{ blockID: string; trashed: boolean } | undefined>({ op: "ensureTasks" });
                if (!task || task.trashed) throw new Error("Restore the Tasks database from Trash first.");
                onOpen(task.blockID);
              })} /> : null}
            </div> : null}
            {matches.length ? <div>{matches.slice(0, limit).map(item => (
              <div className="lib-source" key={item.id}>
                <div className="lib-source-info">
                  <div className="lib-type-controls">
                    <strong>{item.title}</strong>
                    <LibraryTypeBadge type={item.libraryType} onClick={() => item.libraryType && onFilter(item.libraryType)} />
                  </div>
                  <span className="t-desc" title={item.source!.properties.join(" · ")}>{item.source!.properties.join(" · ")}</span>
                </div>
                <div className="lib-type-controls">
                  {!readOnly ? <BasedIconButton label={`${item.favorite ? "Unpin" : "Pin"} ${item.title}`} tooltip={item.favorite ? "Remove from Favorites" : "Add to Favorites"}
                    icon={<Icon name="star" size={16} filled={item.favorite} />} pressed={item.favorite} disabled={busy}
                    onClick={() => void run(async () => { await client.command({ op: "favorite", ids: [item.id], on: !item.favorite }); })} /> : null}
                  {!readOnly ? <BasedIconButton label={`Match rows for ${item.title}`} tooltip="Match rows"
                    icon={<Icon name="link" size={16} />} pressed={item.source!.relations.some(r => !!r.rule)}
                    disabled={busy || item.source!.locked} onClick={() => { setError(""); setMatching(item); }} /> : null}
                  {!readOnly ? <BasedButton label={item.source!.locked ? "Locked" : item.libraryType ? "Edit" : "Set type"} variant="ghost"
                    ariaLabel={`Edit type for ${item.title}`} disabled={busy || item.source!.locked} onClick={() => begin(item)} /> : null}
                  <BasedButton label="Open" ariaLabel={`Open ${item.title}`} onClick={() => onOpen(item.id)} />
                </div>
              </div>
            ))}</div> : <p className="t-desc">{find ? "No matching databases." : "Create a database to get started."}</p>}
            {matches.length > limit ? <BasedButton label="Show more" onClick={() => setLimit(n => n + 40)} /> : null}
          </>
        )}
        {error ? <p role="alert" className="t-desc">{error}</p> : null}
      </div>
    </BasedSheet>
  );
}
