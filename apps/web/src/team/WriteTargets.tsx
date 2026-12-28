// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { BasedButton, BasedCheck, BasedField, BasedPicker } from "@based/ui/astryx";
import type { AgentWriteScope } from "@based/brain";
import type { StoreClient } from "../worker/client.js";

type Grant = AgentWriteScope["databases"][number];
type Scope = AgentWriteScope | undefined;
type Choice = { id: string; title: string; path?: string };

function ResultField({ client, grant, change }: { client: StoreClient; grant: Grant; change: (next: Grant) => void }) {
  const [options, setOptions] = useState<{ id: string; name: string; type: string }[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    setFailed(false);
    void client.agents<typeof options>({ op: "databaseProperties", id: grant.id }).then(properties => {
      if (active) setOptions((properties ?? []).filter(p => p.type === "text"));
    }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [client, grant.id, attempt]);
  const current = grant.resultPropertyID;
  if (failed) return <span className="t-desc" role="alert">Could not load text fields. <BasedButton label="Try again" variant="ghost" onClick={() => retry(n => n + 1)} /></span>;
  if (!options) return <span className="t-desc">Loading text fields…</span>;
  if (!current && !options.length) return <span className="t-desc">Append to assigned rows only</span>;
  const missing = current && !options.some(p => p.id === current);
  return <BasedPicker label="Result" value={current ?? ""} options={[
    { id: "", label: "Append only" },
    ...(missing ? [{ id: current, label: "Unavailable field" }] : []),
    ...options.map(p => ({ id: p.id, label: p.name || "Untitled" })),
  ]} onChange={id => change(id ? { id: grant.id, resultPropertyID: id } : { id: grant.id })} />;
}

export function WriteTargets({ client, value, change }: { client: StoreClient; value: Scope; change: (next: Scope) => void }) {
  const { outline, titles } = useSyncExternalStore(client.subscribe, client.getState);
  const [query, setQuery] = useState("");
  const [dbs, setDbs] = useState<Choice[]>([]);
  const [error, setError] = useState(false);
  const [attempt, retry] = useState(0);
  const enabled = !!value;
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    // Keep selected databases visible even when a search excludes them.
    void client.listDatabases("", Number.MAX_SAFE_INTEGER).then(list => {
      if (active) { setDbs(list); setError(false); }
    }, () => { if (active) setError(true); });
    return () => { active = false; };
  }, [enabled, client, outline, attempt]);
  const databases = useMemo(() => new Map(dbs.map(d => [d.id, d])), [dbs]);
  const dbOptions = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return dbs.filter(d => d.title.toLocaleLowerCase().includes(needle) && !value?.databases.some(g => g.id === d.id)).slice(0, 12);
  }, [dbs, query, value]);
  const describe = (kind: string, id: string, path?: string) =>
    [kind, path, id.slice(-8)].filter(Boolean).join(" · ");
  const parent = (id: string) => titles.get(outline?.nodes[id]?.parent ?? "");
  const pages = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    const results: Choice[] = [];
    if (enabled && outline) for (const id of Object.keys(outline.nodes)) {
      if (outline.nodes[id]?.kind !== "page" || value?.pages.includes(id)) continue;
      const title = titles.get(id) || "Untitled";
      if (title.toLocaleLowerCase().includes(needle)) results.push({ id, title });
      if (results.length === 12) break;
    }
    return results;
  }, [enabled, outline, query, titles, value]);
  return <fieldset className="team-members" data-testid="write-targets" style={{ minWidth: 0, overflowWrap: "anywhere" }}>
    <legend className="t-meta">Write targets</legend>
    <BasedCheck label="Allow only selected targets" checked={enabled}
      description="By default, agents can return answers to assigned tracker tasks and use separately configured workflows."
      onChange={on => change(on ? { pages: [], databases: [] } : undefined)} />
    {value && <>
      <p className="t-desc">Allow appending to these pages and database rows. A result field must be empty. Child pages stay excluded.</p>
      {!value.pages.length && !value.databases.length && <span role="status" className="t-desc">No targets allowed</span>}
      {value.pages.map(id => <BasedCheck key={id} checked label={titles.get(id) || "Unavailable page"} description={describe("Page", id, parent(id))}
        onChange={() => change({ ...value, pages: value.pages.filter(p => p !== id) })} />)}
      {value.databases.map(grant => <section key={grant.id}>
        <BasedCheck checked label={databases.get(grant.id)?.title || "Selected database"}
          description={describe("Database", grant.id, databases.get(grant.id)?.path)} onChange={() => change({ ...value, databases: value.databases.filter(d => d.id !== grant.id) })} />
        <ResultField client={client} grant={grant} change={next => change({ ...value, databases: value.databases.map(d => d.id === grant.id ? next : d) })} />
      </section>)}
      <BasedField label="Find a page or database" type="search" value={query} onChange={setQuery} />
      {error && <p role="alert" className="t-desc">Could not load databases. <BasedButton label="Try again" variant="ghost" onClick={() => retry(n => n + 1)} /></p>}
      {pages.map(p =>
        <BasedCheck key={p.id} label={p.title} description={describe("Page", p.id, parent(p.id))} checked={false}
          onChange={() => change({ ...value, pages: [...value.pages, p.id] })} />)}
      {dbOptions.map(d =>
        <BasedCheck key={d.id} label={d.title || "Untitled"} description={describe("Database", d.id, d.path)} checked={false}
          onChange={() => {
            change({ ...value, databases: [...value.databases, { id: d.id }] });
          }} />)}
    </>}
  </fieldset>;
}

export function MainWriteTargets({ client, initial }: { client: StoreClient; initial: Scope }) {
  const [value, set] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const dirty = JSON.stringify(value) !== JSON.stringify(initial);
  return <section>
    <WriteTargets client={client} value={value} change={set} />
    {error && <p role="alert" className="t-desc">Could not save write targets. Check the current permissions and try again.</p>}
    {dirty && <BasedButton label="Save write targets" busy={saving} onClick={() => {
      setSaving(true);
      setError(false);
      void client.agents({ op: "saveMain", patch: value ? { writeScope: value } : {}, clear: value ? [] : ["writeScope"], expectedScope: initial ?? null })
        .catch(() => setError(true)).finally(() => setSaving(false));
    }} />}
  </section>;
}
