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
import { agentRows, squadRows, teamCount, workRows } from "./model.js";
import "./team.css";

type Tab = "agents" | "squads";
type Editing =
  | { kind: "agent"; id?: string }
  | { kind: "squad"; id?: string }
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
  const open = (n: number) => (n ? <span className="t-meta team-open">{n} open</span> : null);

  return (
    <div className="content" data-testid="team-screen">
      <div className="column">
        <header className="trash-head">
          <div className="trash-title">
            <h1 className="t-heading">Team</h1>
            <p className="t-meta" data-head-count="" data-testid="team-count">{teamCount(snap)}</p>
          </div>
          {tab === "agents"
            ? <BasedButton label="New agent" variant="primary" icon={<Icon name="plus" size={16} />} onClick={() => setEditing({ kind: "agent" })} disabled={!snap} />
            : <BasedButton label="New squad" variant="primary" icon={<Icon name="plus" size={16} />} onClick={() => setEditing({ kind: "squad" })} disabled={!snap} />}
        </header>
        <div className="team-bar">
          <BasedSwitcher label="Show" value={tab} onChange={(v) => setTab(v === "squads" ? "squads" : "agents")} items={[{ id: "agents", label: "Agents" }, { id: "squads", label: "Squads" }]} />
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

        <section className="team-work" aria-label="Recent tasks">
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
        </section>
      </div>

      {editing?.kind === "agent" && snap ? <AgentDialog client={client} snap={snap} id={editing.id} onClose={() => setEditing(undefined)} /> : null}
      {editing?.kind === "squad" && snap ? <SquadDialog client={client} snap={snap} id={editing.id} onClose={() => setEditing(undefined)} /> : null}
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
