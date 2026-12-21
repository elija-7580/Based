// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { MAIN_AGENT_ID, type AgentSnapshot, type Assignee, type DelegateResult } from "@based/brain";
import { BasedButton, BasedDialog, BasedField, BasedLinkRow, BasedPicker, BasedSwitcher, BasedTextArea } from "@based/ui/astryx";
import { useEffect, useRef, useState } from "react";
import { AiSettingsSection } from "../chat/AiSettingsSection.js";
import { ModelState } from "../components/ModelState.js";
import { Icon } from "../icons.js";
import type { Route } from "../shell/router.js";
import type { StoreClient } from "../worker/client.js";
import { DevicePicker } from "./DevicePicker.js";
import { statusLabel, type AgentRow, type SquadRow } from "./model.js";

type TaskHit = { id: string; title: string; status?: string };
type Props = {
  client: StoreClient;
  snap: AgentSnapshot;
  agents: AgentRow[];
  squads: SquadRow[];
  requested: Assignee | undefined;
  ready: boolean;
  readOnly: boolean;
  onNavigate: (route: Route) => void;
};
const keyOf = (to: Assignee) => "agentID" in to ? "agent:" + to.agentID : "squad:" + to.squadID;
const main = keyOf({ agentID: MAIN_AGENT_ID });

export function TaskAssignment({ client, snap, agents, squads, requested, ready, readOnly, onNavigate }: Props) {
  const root = useRef<HTMLElement>(null);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [settings, setSettings] = useState(false);
  const [mode, setMode] = useState("new");
  const [draft, setDraft] = useState("");
  const [note, setNote] = useState("");
  const [recipient, setRecipient] = useState(main);
  const [deviceID, setDeviceID] = useState("");
  const [project, setProject] = useState("");
  const [error, setError] = useState<string>();
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<TaskHit[]>();
  const [picked, setPicked] = useState<string>();
  const [saved, setSaved] = useState<{ rowID: string; runID: string; title: string; duplicate: boolean }>();
  const existing = mode === "existing";
  const targets = [
    ...agents.map(a => ({ to: { agentID: a.id }, label: a.name })),
    ...squads.map(s => ({ to: { squadID: s.id }, label: s.name + " · Squad" })),
  ];
  const to = targets.find(t => keyOf(t.to) === recipient)?.to;
  const projects = snap.projects.filter(p => p.data.status === "active");
  const run = saved && snap.runs.find(r => r.id === saved.runID);
  const focus = () => {
    const field = root.current?.querySelector<HTMLElement>('input[type="search"], textarea');
    field?.focus({ preventScroll: true });
    root.current?.scrollIntoView({ block: "nearest" });
  };
  useEffect(() => {
    if (!requested) return;
    setRecipient(keyOf(requested));
    setError(undefined);
    const frame = requestAnimationFrame(focus);
    return () => cancelAnimationFrame(frame);
  }, [requested]);

  useEffect(() => {
    if (!existing) return;
    let active = true;
    const timer = setTimeout(() => void client.agents<TaskHit[]>({ op: "searchTasks", q: query, limit: 8 }).then(result => {
      if (!active) return;
      setHits(result);
      setPicked(result[0]?.id);
    }, () => { if (active) setError("Couldn’t load tasks. Try another search."); }), query ? 120 : 0);
    return () => { active = false; clearTimeout(timer); };
  }, [client, existing, query]);
  const search = (value: string) => {
    // A slower response must never assign the previous search result.
    setQuery(value);
    setHits(undefined);
    setPicked(undefined);
    setError(undefined);
  };
  const send = async () => {
    if (pending.current || readOnly) return;
    if (!to) return setError("Choose an available agent or squad.");
    if (project && !projects.some(p => p.id === project)) return setError("Choose an active project.");
    if (!existing && !draft.trim()) return setError("Say what should be done.");
    if (existing && !picked) return setError("Choose a task.");
    pending.current = true;
    setBusy(true);
    setError(undefined);
    try {
      // delegate writes the Tasks row, assignee and run atomically. The runtime picks up the run.
      const result = await client.agents<DelegateResult>({ op: "delegate", to, text: existing ? note : draft,
        ...(deviceID ? { deviceID } : {}), ...(existing && picked ? { rowID: picked } : {}), ...(project ? { projectID: project } : {}) });
      if (result.status === "rejected") return setError(result.message);
      setSaved({ rowID: result.rowID, runID: result.run.id, title: result.run.data.title || result.run.name, duplicate: result.status === "duplicate" });
      if (existing) { setNote(""); search(""); setMode("new"); } else setDraft("");
      window.dispatchEvent(new Event("based:relations-changed"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t assign the task.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  return <section ref={root} className="team-assignment" data-testid="team-assignment" aria-label="Assign a task" tabIndex={-1}
    onKeyDown={e => {
      if (e.defaultPrevented || e.nativeEvent.isComposing || settings || !(e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement)) return;
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); root.current?.focus(); }
      if (e.key === "Enter" && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        if (!e.repeat) void send();
      }
    }}>
    <div className="team-assignment-options">
      <BasedSwitcher label="Which task" items={[{ id: "new", label: "New task" }, { id: "existing", label: "Existing task" }]} value={mode}
        disabled={busy} onChange={v => { if (v !== mode) { setMode(v); search(""); } }} testID="team-assign-mode" />
      <BasedPicker label="To" options={targets.map(t => ({ id: keyOf(t.to), label: t.label }))}
        value={recipient} onChange={v => { if (!pending.current) { setRecipient(v); setError(undefined); } }} testID="team-assign-to" />
      <DevicePicker snap={snap} value={deviceID} onChange={v => { if (!pending.current) setDeviceID(v); }} />
      {projects.length || project ? <BasedPicker label="Project" options={[{ id: "", label: "None" }, ...projects.map(p => ({ id: p.id, label: p.name }))]}
        value={project} onChange={v => { if (!pending.current) { setProject(v); setError(undefined); } }} testID="team-assign-project" /> : null}
    </div>
    {existing && <>
      <BasedField label="Find a task" type="search" autoFocus value={query} onChange={search} disabled={busy} placeholder="Open tasks by title"
        onKeyDown={e => {
          if (!hits?.length || !["ArrowUp", "ArrowDown"].includes(e.key)) return;
          e.preventDefault();
          const i = hits.findIndex(h => h.id === picked);
          const next = Math.max(0, Math.min(hits.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)));
          setPicked(hits[next]!.id);
          root.current?.querySelectorAll('[role="option"]')[next]?.scrollIntoView({ block: "nearest" });
        }} />
      {hits?.length ? <div className="backlinks-list object-picker-list" role="listbox" aria-label="Open tasks" data-testid="team-assign-tasks">
        {hits.map(h => <BasedLinkRow key={h.id} option selected={h.id === picked} label={h.title} {...(h.status ? { meta: h.status } : {})}
          icon={<Icon name="tasks" size={16} />} onClick={() => { if (!pending.current) setPicked(h.id); }} />)}
      </div> : !error && <p className="t-desc" role="status">{!hits ? "Finding open tasks…" : query ? "No matching open task." : "No open tasks yet."}</p>}
    </>}
    <BasedTextArea label={existing ? "Additional instructions" : "Task"} rows={2} disabled={busy || readOnly} value={existing ? note : draft}
      onChange={v => { (existing ? setNote : setDraft)(v); setError(undefined); }}
      placeholder={existing ? "Optional details for this assignment" : "What should be done?"} />
    {error && <p className="routine-error t-desc" role="alert">{error}</p>}
    <div className="team-assignment-actions">
      {readOnly ? <span className="t-desc">Read-only workspace</span> :
        <BasedButton label="Open Tasks" icon={<Icon name="tasks" size={16} />} variant="ghost" onClick={() => onNavigate({ name: "tasks" })} />}
      <BasedButton label="Assign task" variant="primary" onClick={() => void send()} busy={busy} disabled={readOnly || (existing && !picked)} />
    </div>
    <ModelState context="assignment" ready={ready} testID="team-no-model" onSetup={() => setSettings(true)} />
    {saved && <div role="status" data-testid="team-assigned">
      <BasedLinkRow icon={<Icon name="tasks" size={16} />} label={saved.title} meta={(saved.duplicate ? "Already assigned" : "Saved to Tasks") + (run ? " · " + statusLabel(run.data.status) + (run.data.deviceID ? " · " + run.data.deviceID : "") : "")}
        onClick={() => onNavigate({ name: "page", id: saved.rowID })} testID="team-assigned-row"
        action={<BasedButton label="Open run" variant="ghost" onClick={() => onNavigate({ name: "agent", id: saved.runID })} />} />
    </div>}
    {settings && <BasedDialog open title="Model settings" onClose={() => setSettings(false)} testID="assignment-settings"
      actions={<BasedButton label="Back to assignment" variant="ghost" onClick={() => setSettings(false)} />}>
      <AiSettingsSection compact />
    </BasedDialog>}
  </section>;
}
