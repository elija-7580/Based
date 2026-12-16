// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useMemo, useRef, useState } from "react";
import type { AgentSnapshot } from "@based/brain";
import type { HomeList } from "@based/brain/home";
import { BasedButton, BasedDialog, BasedField, BasedIconButton, BasedLinkRow, BasedShowMore, BasedTextArea } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import type { Route } from "../shell/router.js";
import type { StoreClient } from "../worker/client.js";
import markLight from "../../../../docs/design/logo/based-mark-small.svg?url";
import markDark from "../../../../docs/design/logo/based-mark-small-on-dark.svg?url";
import { projectFlow } from "./branches.js";

export function ProjectFlow({ client, snap, list, onNavigate, onSelect, writable, projectID }: {
  projectID?: string; client: StoreClient; snap: AgentSnapshot | undefined; list: HomeList; writable: boolean;
  onNavigate: (r: Route) => void; onSelect: (key: string) => void;
}) {
  const branches = useMemo(() => snap ? projectFlow(snap, list) : [], [list, snap]);
  const [adding, setAdding] = useState(false);
  return (
    <section aria-label="Main agent and projects" className="home-flow" data-testid="home-flow">
      <header className="home-flow-head">
        <img className="on-light" src={markLight} alt="" /><img className="on-dark" src={markDark} alt="" />
        <h2 className="t-section">Main agent</h2>
        <BasedButton variant="ghost" icon={<Icon name="chat" size={16} />} label="Chat" onClick={() => onNavigate(projectID ? { name: "chat", projectID } : { name: "chat" })} />
        {writable ? <BasedIconButton label="New project" tooltip="New project" icon={<Icon name="plus" />} onClick={() => setAdding(true)} /> : null}
      </header>
      {snap && !branches.length ? <section className="home-flow-empty">
        <p className="t-desc">Give Based a goal to track decisions and results across projects.</p>
        {writable ? <BasedButton label="Create a project" onClick={() => setAdding(true)} /> : null}
      </section> : null}
      {branches.length > 0 ? <div className="project-map-heading">
        <BasedButton label="Projects" variant="ghost" icon={<Icon name="folder" size={16} />} onClick={() => onNavigate({ name: "team", tab: "projects" })} />
        <BasedButton label="Runs" variant="ghost" icon={<Icon name="board" size={16} />} onClick={() => onNavigate({ name: "team", tab: "runs" })} />
      </div> : null}
      <BasedShowMore items={branches} limit={4} noun="projects">
        {(shown) => <ul className="home-branches">{shown.map((p) => (
          <li key={p.id} data-current={projectID === p.id ? "" : undefined} data-direction={p.direction} data-needs={p.priority === 0 ? "" : undefined} data-active={p.priority === 1 ? "" : undefined} className="home-branch">
            <div className="branch-title">
              <BasedLinkRow label={p.name} meta={p.status} testID="home-project" onClick={() => onNavigate({ name: "project", id: p.id })}
              icon={<Icon name={p.direction === "in" ? "back" : p.direction === "out" ? "forward" : "folder"} size={16} />} />
              <BasedIconButton label={"Chat about " + p.name} tooltip="Project chat" icon={<Icon name="chat" size={16} />}
                onClick={() => onNavigate({ name: "chat", projectID: p.id })} />
            </div>
            {p.steps.length ? <BasedShowMore items={p.steps} limit={1} noun="steps">
              {(steps) => steps.map((step) => <BasedButton key={step.key} variant="ghost"
                label={steps.length > 1 ? step.status + " · " + step.detail : step.detail}
                ariaLabel={p.name + " · " + step.status + " · " + step.detail} onClick={() => onSelect(step.key)} />)}
            </BasedShowMore> : <p className="t-desc" title={p.detail}>{p.detail}</p>}
          </li>
        ))}</ul>}
      </BasedShowMore>
      {adding ? <NewProject client={client} onClose={() => setAdding(false)} onOpen={(id) => { setAdding(false); onNavigate({ name: "project", id }); }} /> : null}
    </section>
  );
}

export function NewProject({ client, onClose, onOpen }: { client: StoreClient; onClose: () => void; onOpen: (id: string) => void }) {
  const [name, setName] = useState("");
  const [goal, setGoal] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const create = async () => {
    if (!name.trim() || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    try {
      const p = await client.agents<{ id: string }>({ op: "createProject", name: name.trim(), goal: goal.trim() });
      onOpen(p.id);
    } catch {
      setError("Could not save the project. Your text is still here.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };
  return <BasedDialog open title="New project" onClose={onClose} busy={busy} form onSubmit={create} actions={<>
    <BasedButton variant="ghost" label="Cancel" disabled={busy} onClick={onClose} />
    <BasedButton variant="primary" label="Create project" disabled={!name.trim()} busy={busy} onClick={create} keys="Mod+Enter" />
  </>}>
    <BasedField label="Name" value={name} onChange={setName} autoFocus required />
    <BasedTextArea label="Goal" value={goal} onChange={setGoal} rows={3} placeholder="What would a finished result look like?" />
    <p className="t-desc">You can set rules and a monthly budget in the project before assigning work.</p>
    {error ? <p role="alert" className="t-desc">{error}</p> : null}
  </BasedDialog>;
}
