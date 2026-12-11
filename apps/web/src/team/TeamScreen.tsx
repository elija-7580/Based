// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich „Team“ (Elija 11.12.2026, Vorbild: Agenten und Squads einer Management-Plattform): eigene Agenten mit Rolle
// und Anweisungen, Squads aus Agenten mit einer Leitung, und „Assign task“ – die Aufgabe wird ein Lauf, den Based im
// Hintergrund abarbeitet (bei einem Squad verteilt die Leitung). Darunter die letzten Aufgaben mit Stand; ein Klick
// öffnet den Lauf. Alles liegt als Records im Workspace (synct); gerechnet wird in ./model.ts und @based/brain.
import { MAIN_AGENT_ID, type AgentSnapshot, type Assignee, type Rec, type RunData } from "@based/brain";
import { BasedButton, BasedCheck, BasedConfirm, BasedDialog, BasedField, BasedPicker, BasedSwitcher, BasedTextArea } from "@based/ui/astryx";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { aiConfig } from "../chat/aiConfig.js";
import { Icon } from "../icons.js";
import type { Route } from "../shell/router.js";
import { tasksRuntime } from "../tasks/runtime.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { analytics, chartLabel, compact, euro, type Analytics, type AnalyticsRow } from "./analytics.js";
import { agentRows, squadRows, teamCount, workRows } from "./model.js";
import { openPresets, routineProblem, routineRows, type RoutinePreset } from "./routines.js";
import { useNow } from "../home/hooks.js";
import "./team.css";

type Tab = "agents" | "squads" | "routines" | "analytics";
const TABS: readonly { id: Tab; label: string }[] = [{ id: "agents", label: "Agents" }, { id: "squads", label: "Squads" }, { id: "routines", label: "Routines" }, { id: "analytics", label: "Analytics" }];
type Editing =
  | { kind: "agent"; id?: string }
  | { kind: "squad"; id?: string }
  | { kind: "routine"; id?: string; preset?: RoutinePreset }
  | { kind: "assign"; to: Assignee; name: string };

const SAME = "same";
const NONE = "none";
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function TeamScreen({ client, state, onNavigate }: { client: StoreClient; state: ShellState; onNavigate: (r: Route) => void }) {
  const snap = state.agents;
  const rt = tasksRuntime(client);
  const ui = useSyncExternalStore(rt.subscribe, rt.getState);
  const [tab, setTab] = useState<Tab>("agents");
  const [editing, setEditing] = useState<Editing>();
  useEffect(() => {
    if (state.ready && !snap) void client.agentSnapshot().catch(() => undefined);
  }, [state.ready, snap, client]);

  const agents = useMemo(() => (snap ? agentRows(snap) : []), [snap]);
  const squads = useMemo(() => (snap ? squadRows(snap) : []), [snap]);
  const work = useMemo(() => (snap ? workRows(snap) : []), [snap]);
  const now = useNow(60_000);
  const routines = useMemo(() => (snap ? routineRows(snap, now) : []), [snap, now]);
  const presets = useMemo(() => (snap ? openPresets(snap) : []), [snap]);
  const stats = useMemo(() => (snap ? analytics(snap, now) : undefined), [snap, now]);
  const open = (n: number) => (n ? <span className="t-meta team-open">{n} open</span> : null);

  return (
    <div className="content" data-testid="team-screen">
      <div className="column">
        <header className="trash-head">
          <div className="trash-title">
            <h1 className="t-heading">Agents</h1>
            <p className="t-meta" data-head-count="" data-testid="team-count">{teamCount(snap)}</p>
          </div>
          {tab === "agents" ? <BasedButton label="New agent" variant="primary" icon={<Icon name="plus" size={16} />} onClick={() => setEditing({ kind: "agent" })} disabled={!snap} /> : null}
          {tab === "squads" ? <BasedButton label="New squad" variant="primary" icon={<Icon name="plus" size={16} />} onClick={() => setEditing({ kind: "squad" })} disabled={!snap} /> : null}
          {tab === "routines" ? <BasedButton label="New routine" variant="primary" icon={<Icon name="plus" size={16} />} onClick={() => setEditing({ kind: "routine" })} disabled={!snap} /> : null}
        </header>
        <div className="team-bar">
          <BasedSwitcher label="Show" value={tab} onChange={(v) => setTab(TABS.find((t) => t.id === v)?.id ?? "agents")} items={[...TABS]} />
        </div>
        {!ui.ready ? (
          <p className="t-desc team-note" data-testid="team-no-model">
            No model is set up yet, so tasks wait in the queue.{" "}
            <BasedButton label="Set up a model" variant="ghost" onClick={() => onNavigate({ name: "settings", page: "agents" })} />
          </p>
        ) : null}

        {tab === "agents" ? (
          <ul className="group" aria-label="Agents" data-testid="team-agents">
            {agents.map((a) => (
              <li key={a.id} className="row" aria-label={a.name}>
                <span className="tile"><Icon name="agent" /></span>
                <span className="grow team-text">
                  <strong>{a.name}</strong>
                  <span className="t-desc">{a.detail}{a.model ? ` · ${a.model}` : ""}</span>
                </span>
                {open(a.open)}
                <BasedButton label="Assign task" ariaLabel={`Assign a task to ${a.name}`} onClick={() => setEditing({ kind: "assign", to: { agentID: a.id }, name: a.name })} />
                {a.main
                  ? <BasedButton label="Settings" variant="ghost" ariaLabel="Main agent settings" onClick={() => onNavigate({ name: "settings", page: "agents" })} />
                  : <BasedButton label="Edit" variant="ghost" ariaLabel={`Edit ${a.name}`} onClick={() => setEditing({ kind: "agent", id: a.id })} />}
              </li>
            ))}
          </ul>
        ) : tab === "routines" ? (
          <section className="team-routines" aria-label="Routines" data-testid="team-routines">
            <p className="t-desc">A routine is a task the main agent does on a schedule, while Based is open. It can read your calendar and your pages and writes what it finds to a page.</p>
            {routines.length ? (
              <ul className="group" aria-label="Your routines">
                {routines.map((r) => (
                  <li key={r.id} className="row" aria-label={r.name} data-off={r.enabled ? undefined : ""}>
                    <span className="tile"><Icon name="history" /></span>
                    <span className="grow team-text">
                      <strong>{r.name}</strong>
                      <span className="t-desc">{r.detail}</span>
                    </span>
                    <BasedButton label={r.enabled ? "Pause" : "Resume"} ariaLabel={`${r.enabled ? "Pause" : "Resume"} ${r.name}`} variant="ghost" onClick={() => void client.agents({ op: "updateSchedule", id: r.id, patch: { enabled: !r.enabled } })} />
                    <BasedButton label="Edit" variant="ghost" ariaLabel={`Edit ${r.name}`} onClick={() => setEditing({ kind: "routine", id: r.id })} />
                  </li>
                ))}
              </ul>
            ) : null}
            {presets.length ? (
              <>
                <h2 className="t-section">Start from a template</h2>
                <ul className="group" aria-label="Templates" data-testid="team-routine-presets">
                  {presets.map((p) => (
                    <li key={p.id} className="row" aria-label={p.name}>
                      <span className="tile"><Icon name="history" /></span>
                      <span className="grow team-text">
                        <strong>{p.name}</strong>
                        <span className="t-desc">{p.description}</span>
                      </span>
                      <BasedButton label="Add" ariaLabel={`Add ${p.name}`} onClick={() => setEditing({ kind: "routine", preset: p })} />
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
          </section>
        ) : tab === "analytics" ? (
          stats ? <AnalyticsView a={stats} /> : null
        ) : squads.length === 0 ? (
          <p className="t-desc" data-testid="team-squads-empty">A squad is a group of agents with a lead. Give the squad a task and the lead hands the parts to the members.</p>
        ) : (
          <ul className="group" aria-label="Squads" data-testid="team-squads">
            {squads.map((q) => (
              <li key={q.id} className="row" aria-label={q.name}>
                <span className="tile"><Icon name="teamspace" /></span>
                <span className="grow team-text">
                  <strong>{q.name}</strong>
                  <span className="t-desc">{q.detail}</span>
                </span>
                {open(q.open)}
                <BasedButton label="Assign task" ariaLabel={`Assign a task to ${q.name}`} onClick={() => setEditing({ kind: "assign", to: { squadID: q.id }, name: q.name })} />
                <BasedButton label="Edit" variant="ghost" ariaLabel={`Edit ${q.name}`} onClick={() => setEditing({ kind: "squad", id: q.id })} />
              </li>
            ))}
          </ul>
        )}

        {tab === "analytics" ? null : <section className="team-work" aria-label="Recent tasks">
          <h2 className="t-section">Recent tasks</h2>
          {work.length === 0 ? (
            <p className="t-desc" data-testid="team-work-empty">Nothing assigned yet. Use “Assign task” on an agent or a squad.</p>
          ) : (
            <ul className="group" data-testid="team-work">
              {work.map((w) => (
                <li key={w.runID} className="row" aria-label={w.title} data-status={w.status}>
                  <span className={`dot${w.status === "running" ? " agent" : w.status === "failed" ? " error-dot" : w.status === "done" ? " synced-dot" : ""}`} aria-hidden="true" />
                  <span className="grow team-text">
                    <strong>{w.title}</strong>
                    <span className="t-desc">{w.who} · {w.label}{w.result ? ` · ${w.result}` : ""}</span>
                  </span>
                  <BasedButton label="Open" variant="ghost" ariaLabel={`Open ${w.title}`} onClick={() => onNavigate({ name: "agent", id: w.runID })} />
                </li>
              ))}
            </ul>
          )}
        </section>}
      </div>

      {editing?.kind === "agent" && snap ? <AgentDialog client={client} snap={snap} id={editing.id} onClose={() => setEditing(undefined)} /> : null}
      {editing?.kind === "squad" && snap ? <SquadDialog client={client} snap={snap} id={editing.id} onClose={() => setEditing(undefined)} /> : null}
      {editing?.kind === "routine" && snap ? <RoutineDialog client={client} snap={snap} id={editing.id} preset={editing.preset} onClose={() => setEditing(undefined)} /> : null}
      {editing?.kind === "assign" && snap ? (
        <AssignDialog client={client} snap={snap} to={editing.to} name={editing.name} onClose={() => setEditing(undefined)} />
      ) : null}
    </div>
  );
}

function AgentDialog({ client, snap, id, onClose }: { client: StoreClient; snap: AgentSnapshot; id?: string | undefined; onClose: () => void }) {
  const cur = id ? snap.agents?.find((a) => a.id === id) : undefined;
  const [name, setName] = useState(cur?.name ?? "");
  const [role, setRole] = useState(cur?.data.role ?? "");
  const [instructions, setInstructions] = useState(cur?.data.instructions ?? "");
  const [model, setModel] = useState(cur?.data.model ?? SAME);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const models = aiConfig().models().filter((m) => m.usable);
  const options = [{ id: SAME, label: "Same as main agent" }, ...models.map((m) => ({ id: m.ref, label: m.ref })), ...(model !== SAME && !models.some((m) => m.ref === model) ? [{ id: model, label: model }] : [])];
  const save = () => {
    if (!name.trim()) return setError("Give the agent a name.");
    setBusy(true);
    const input = { name, role, instructions, model: model === SAME ? "" : model };
    client.agents(id ? { op: "updateAgent", id, patch: input } : { op: "createAgent", input }).then(onClose, (e: unknown) => { setBusy(false); setError(message(e)); });
  };
  return (
    <>
      <BasedDialog open={!removing} onClose={onClose} title={id ? "Edit agent" : "New agent"} form busy={busy} width={480} testID="team-agent-dialog"
        actions={<>
          {id ? <BasedButton label="Remove agent" variant="danger" onClick={() => setRemoving(true)} disabled={busy} /> : null}
          <BasedButton label="Cancel" variant="ghost" onClick={onClose} disabled={busy} />
          <BasedButton label={id ? "Save" : "Create agent"} variant="primary" onClick={save} busy={busy} />
        </>}>
        <BasedField label="Name" value={name} onChange={(v) => { setName(v); setError(undefined); }} placeholder="Researcher" autoFocus required {...(error ? { error } : {})} onEnter={save} />
        <BasedField label="Role" value={role} onChange={setRole} placeholder="finds and checks sources" hint="One line. A squad's lead picks members by their role." onEnter={save} />
        <BasedTextArea label="Instructions" value={instructions} onChange={setInstructions} rows={5} hint="How this agent should work. It gets this with every task." />
        <BasedPicker label="Model" options={options} value={model} onChange={setModel} defaultValue={SAME} testID="team-agent-model" />
      </BasedDialog>
      <BasedConfirm open={removing} onClose={() => setRemoving(false)} title={`Remove ${cur?.name ?? "agent"}?`}
        description="Its finished tasks stay. It leaves every squad, and squads it leads go to the main agent." actionLabel="Remove agent"
        onConfirm={async () => { await client.agents({ op: "deleteAgent", id: id! }); onClose(); }} />
    </>
  );
}

function SquadDialog({ client, snap, id, onClose }: { client: StoreClient; snap: AgentSnapshot; id?: string | undefined; onClose: () => void }) {
  const cur = id ? snap.squads?.find((q) => q.id === id) : undefined;
  const everyone = useMemo(() => agentRows(snap), [snap]);
  const [name, setName] = useState(cur?.name ?? "");
  const [leaderID, setLeaderID] = useState(cur && everyone.some((a) => a.id === cur.data.leaderID) ? cur.data.leaderID : MAIN_AGENT_ID);
  const [members, setMembers] = useState<readonly string[]>(cur?.data.memberIDs ?? []);
  const [instructions, setInstructions] = useState(cur?.data.instructions ?? "");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const save = () => {
    if (!name.trim()) return setError("Give the squad a name.");
    setBusy(true);
    const input = { name, leaderID, memberIDs: members.filter((m) => m !== leaderID), instructions };
    client.agents(id ? { op: "updateSquad", id, patch: input } : { op: "createSquad", input }).then(onClose, (e: unknown) => { setBusy(false); setError(message(e)); });
  };
  const others = everyone.filter((a) => a.id !== leaderID);
  return (
    <>
      <BasedDialog open={!removing} onClose={onClose} title={id ? "Edit squad" : "New squad"} form busy={busy} width={480} testID="team-squad-dialog"
        actions={<>
          {id ? <BasedButton label="Remove squad" variant="danger" onClick={() => setRemoving(true)} disabled={busy} /> : null}
          <BasedButton label="Cancel" variant="ghost" onClick={onClose} disabled={busy} />
          <BasedButton label={id ? "Save" : "Create squad"} variant="primary" onClick={save} busy={busy} />
        </>}>
        <BasedField label="Name" value={name} onChange={(v) => { setName(v); setError(undefined); }} placeholder="Launch" autoFocus required {...(error ? { error } : {})} onEnter={save} />
        <BasedPicker label="Lead" options={everyone.map((a) => ({ id: a.id, label: a.name }))} value={leaderID} onChange={setLeaderID} testID="team-squad-lead" />
        <fieldset className="team-members" data-testid="team-squad-members">
          <legend className="t-meta">Members</legend>
          {others.length === 0 ? <p className="t-desc">No other agents yet. Create agents first, then add them here.</p> : others.map((a) => (
            <BasedCheck key={a.id} label={a.name} {...(a.main ? {} : { description: a.detail })} checked={members.includes(a.id)}
              onChange={(on) => setMembers((m) => (on ? [...m.filter((x) => x !== a.id), a.id] : m.filter((x) => x !== a.id)))} />
          ))}
        </fieldset>
        <BasedTextArea label="How this squad works" value={instructions} onChange={setInstructions} rows={3} hint="The lead gets this with every task." />
      </BasedDialog>
      <BasedConfirm open={removing} onClose={() => setRemoving(false)} title={`Remove ${cur?.name ?? "squad"}?`}
        description="The agents stay, and so do the squad's finished tasks." actionLabel="Remove squad"
        onConfirm={async () => { await client.agents({ op: "deleteSquad", id: id! }); onClose(); }} />
    </>
  );
}

// Der wartende Lauf startet von selbst: tasks/runtime.ts beobachtet neue „queued“-Läufe (ein zweiter Anstoß von hier ließe ihn doppelt laufen).
function AssignDialog({ client, snap, to, name, onClose }: { client: StoreClient; snap: AgentSnapshot; to: Assignee; name: string; onClose: () => void }) {
  const [task, setTask] = useState("");
  const [projectID, setProjectID] = useState(NONE);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const projects = snap.projects.filter((p) => p.data.status === "active");
  const send = () => {
    if (!task.trim()) return setError("Say what should be done.");
    setBusy(true);
    client.agents<Rec<RunData>>({ op: "assign", to, task, ...(projectID !== NONE ? { projectID } : {}) }).then(onClose, (e: unknown) => { setBusy(false); setError(message(e)); });
  };
  return (
    <BasedDialog open onClose={onClose} title={`Assign a task to ${name}`} form busy={busy} width={480} testID="team-assign-dialog"
      subtitle={"squadID" in to ? "The lead splits it and hands the parts to the members." : "It runs in the background. You find it under Recent tasks and on Home."}
      actions={<>
        <BasedButton label="Cancel" variant="ghost" onClick={onClose} disabled={busy} />
        <BasedButton label="Assign task" variant="primary" onClick={send} busy={busy} />
      </>}>
      <BasedTextArea label="Task" value={task} onChange={(v) => { setTask(v); setError(undefined); }} rows={5} autoFocus required placeholder="What should be done, and what does a good result look like?" {...(error ? { error } : {})} />
      {projects.length ? (
        <BasedPicker label="Project" options={[{ id: NONE, label: "None" }, ...projects.map((p) => ({ id: p.id, label: p.name }))]} value={projectID} onChange={setProjectID} defaultValue={NONE} testID="team-assign-project" />
      ) : null}
    </BasedDialog>
  );
}

function RoutineDialog({ client, snap, id, preset, onClose }: { client: StoreClient; snap: AgentSnapshot; id?: string | undefined; preset?: RoutinePreset | undefined; onClose: () => void }) {
  const cur = id ? snap.schedules.find((x) => x.id === id) : undefined;
  const [name, setName] = useState(cur?.name ?? preset?.name ?? "");
  const [when, setWhen] = useState(cur?.data.when ?? preset?.when ?? "daily 07:00");
  const [prompt, setPrompt] = useState(cur?.data.prompt ?? preset?.prompt ?? "");
  const [error, setError] = useState<{ field: string; message: string }>();
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const err = (field: string) => (error?.field === field ? { error: error.message } : {});
  const save = () => {
    const problem = routineProblem(name, when, prompt);
    if (problem) return setError(problem);
    setBusy(true);
    const done = id
      ? client.agents({ op: "updateSchedule", id, patch: { when: when.trim(), prompt: prompt.trim() } })
      : client.agents({ op: "createSchedule", name: name.trim(), when: when.trim(), prompt: prompt.trim() });
    done.then(onClose, (e: unknown) => { setBusy(false); setError({ field: "when", message: message(e) }); });
  };
  return (
    <>
      <BasedDialog open={!removing} onClose={onClose} title={id ? "Edit routine" : "New routine"} form busy={busy} width={520} testID="team-routine-dialog"
        actions={<>
          {id ? <BasedButton label="Remove routine" variant="danger" onClick={() => setRemoving(true)} disabled={busy} /> : null}
          <BasedButton label="Cancel" variant="ghost" onClick={onClose} disabled={busy} />
          <BasedButton label={id ? "Save" : "Create routine"} variant="primary" onClick={save} busy={busy} />
        </>}>
        <BasedField label="Name" value={name} onChange={(v) => { setName(v); setError(undefined); }} placeholder="Morning briefing" autoFocus={!preset && !id} required disabled={Boolean(id)} {...err("name")} onEnter={save} />
        <BasedField label="When" value={when} onChange={(v) => { setWhen(v); setError(undefined); }} placeholder="daily 07:00" hint="For example daily 07:00, weekdays 18:00, weekly mon,thu 09:00, every 2h. Local time." required {...err("when")} onEnter={save} />
        <BasedTextArea label="What to do" value={prompt} onChange={(v) => { setPrompt(v); setError(undefined); }} rows={7} required {...err("prompt")} />
      </BasedDialog>
      <BasedConfirm open={removing} onClose={() => setRemoving(false)} title={`Remove ${cur?.name ?? "routine"}?`}
        description="It stops running. Pages it already wrote stay." actionLabel="Remove routine"
        onConfirm={async () => { await client.agents({ op: "deleteSchedule", id: id! }); onClose(); }} />
    </>
  );
}

function AnalyticsTable({ title, rows, testID }: { title: string; rows: readonly AnalyticsRow[]; testID: string }) {
  if (!rows.length) return null;
  return (
    <section className="team-stats-table" aria-label={title} data-testid={testID}>
      <h2 className="t-section">{title}</h2>
      <table className="team-table">
        <thead><tr><th scope="col">Name</th><th scope="col">Runs</th><th scope="col">Done</th><th scope="col">Failed</th><th scope="col">Tokens</th><th scope="col">Cost</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}><th scope="row">{r.name}</th><td>{r.runs}</td><td>{r.done}</td><td>{r.failed}</td><td>{compact(r.tokens)}</td><td>{euro(r.costEUR)}</td></tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function AnalyticsView({ a }: { a: Analytics }) {
  const tiles = [
    { label: "Runs", value: String(a.runs) },
    { label: "Done", value: a.successRate === undefined ? String(a.done) : `${a.done} · ${Math.round(a.successRate * 100)} %` },
    { label: "Failed", value: String(a.failed) },
    { label: "Open now", value: String(a.open) },
    { label: "Tokens", value: compact(a.tokens) },
    { label: "Cost", value: euro(a.costEUR) },
  ];
  return (
    <section className="team-stats" aria-label="Analytics" data-testid="team-analytics">
      <p className="t-desc">What your agents did in the last {a.days.length} days: tasks, routines and work the main agent planned. Chats are not counted.</p>
      <dl className="team-tiles">
        {tiles.map((t) => (
          <div key={t.label} className="team-tile"><dt className="t-meta">{t.label}</dt><dd className="t-section">{t.value}</dd></div>
        ))}
      </dl>
      <div className="team-chart" role="img" aria-label={chartLabel(a)} data-testid="team-chart">
        {a.days.map((d, i) => (
          <span key={d.startMs} className="team-chart-day" data-today={d.today ? "" : undefined} title={`${d.label}: ${d.count} ${d.count === 1 ? "run" : "runs"}`}>
            <span className="team-chart-track"><span className="team-chart-bar" style={{ height: `${Math.round((d.count / a.peak) * 100)}%` }} /></span>
            <span className="t-meta">{i === 0 || d.today || i === Math.floor(a.days.length / 2) ? d.label : ""}</span>
          </span>
        ))}
      </div>
      {a.empty ? <p className="t-desc" data-testid="team-analytics-empty">No runs in this period yet. Assign a task or add a routine, and the numbers show up here.</p> : null}
      <AnalyticsTable title="By agent" rows={a.byAgent} testID="team-by-agent" />
      <AnalyticsTable title="By model" rows={a.byModel} testID="team-by-model" />
    </section>
  );
}
