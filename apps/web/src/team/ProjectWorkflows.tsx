// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useState } from "react";
import {
  MAIN_AGENT_ID, isAgentRole, validatePlan, planProgress, previewProjectWorkflow, projectWorkflowRef, type AgentPlanData, type AgentSnapshot,
  type ProjectWorkflow, type ProjectWorkflowAction, type Rec,
} from "@based/brain";
import { BasedButton, BasedCheck, BasedDialog, BasedField, BasedPicker } from "@based/ui/astryx";
import type { Route } from "../shell/router.js";
import type { StoreClient } from "../worker/client.js";
import "./projectWorkflows.css";

interface Props {
  client: StoreClient;
  snap: AgentSnapshot;
  plan?: Rec<AgentPlanData>;
  onNavigate: (route: Route) => void;
}

function Steps({ value }: { value: ProjectWorkflow }) {
  const title = (id: string) => value.steps.find(step => step.id === id)?.title ?? id;
  return <section aria-label="Workflow preview">
    {value.steps.map(step => <div key={step.id} className="workflow-step">
      <strong>{step.title}</strong> · {step.role}{step.wave ? " · Wave " + step.wave : ""}
      {step.dependsOn.length > 0 && <p>After {step.dependsOn.map(title).join(", ")}</p>}
      <p>Required skills · {step.skills.join(", ") || "None"}</p>
      {step.acceptance.map(item => <p key={item}>Check · {item}</p>)}
    </div>)}
  </section>;
}

function workflowChoices(projects: AgentSnapshot["projects"]) {
  return projects.filter(p => p.data.status === "active").flatMap(p => (p.data.workflows ?? []).filter(w => !w.disabled).map(value => {
    const ref = projectWorkflowRef(p.id, value);
    return { id: JSON.stringify(ref), label: p.name + " · " + value.name + " v" + value.version, ref, value };
  }));
}

export function ProjectWorkflows({ client, snap, plan, onNavigate }: Props) {
  const [dialog, show] = useState<"save" | "draft" | "disable">();
  const [selected, select] = useState("");
  const [projectID, setProject] = useState("");
  const [name, setName] = useState("");
  const [goal, setGoal] = useState("");
  const [reviewed, review] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const projects = snap.projects.filter(p => p.data.status === "active");
  const source = projects.find(p => p.id === plan?.data.projectID);
  const canSave = source && plan && !plan.data.foreign && planProgress(plan.data, snap.runs).status === "done";
  const choices = workflowChoices(projects);
  const current = choices.find(c => c.id === selected);
  const target = projects.find(p => p.id === projectID);
  const lead = target?.data.lead;
  const agentID = lead?.agentID ?? MAIN_AGENT_ID;
  const agent = snap.agents?.find(a => a.id === agentID);
  const saving = dialog === "save";
  const disabling = dialog === "disable";
  const used = plan?.data.workflow;
  if (!canSave && !choices.length && !used && !dialog) return null;

  let value = current?.value;
  let problem = "";
  if (saving) {
    value = undefined;
    if (canSave) {
      try { value = previewProjectWorkflow(source, plan.data, snap.agents ?? [], name, projects); }
      catch (e) { problem = e instanceof Error ? e.message : String(e); }
    } else problem = "This plan is no longer available to save.";
  } else if (dialog && !current) problem = "This version is no longer available.";
  else if (dialog === "draft") {
    if (!target || lead?.squadID || (lead && !agent)) problem = "Select an active project with an individual lead or the main agent.";
    else if (current && current.value.steps.some(step => !isAgentRole(step.role))) problem = "This workflow contains an unknown role.";
    else if (current) {
      problem = validatePlan(current.value.steps.map(step => ({ ...step }))).join(" ");
      const missing = new Set(current?.value.steps.flatMap(step => step.skills.filter(id => !agent?.data.skills?.includes(id))));
      if (!problem && missing.size) problem = "This lead is missing required skills: " + [...missing].join(", ");
    }
  }
  if (!problem && saving && name.trim().length > 100) problem = "Enter a workflow name of up to 100 characters.";
  if (!problem && dialog === "draft" && goal.length > 4000) problem = "Enter a goal of up to 4,000 characters.";
  const ref = saving && source && value ? projectWorkflowRef(source.id, value) : current?.ref;
  const reviewID = JSON.stringify(ref);
  const disabled = !!problem || !ref || (saving ? !name.trim() || reviewed !== reviewID : !disabling && !goal.trim());
  const close = () => { show(undefined); setError(""); setName(""); setGoal(""); review(""); };
  const submit = async () => {
    if (!ref || disabled || busy || !dialog) return;
    const action: ProjectWorkflowAction = saving ? { kind: "save", reviewed: ref, planID: plan!.id }
      : disabling ? { kind: "disable", ref } : { kind: "draft", projectID, agentID, goal, ref };
    setBusy(true);
    try {
      const result = await client.agents<Rec<AgentPlanData> | undefined>({ op: "projectWorkflow", action });
      close();
      if (result && action.kind === "draft") onNavigate({ name: "team", plan: result.id });
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  return <section className="project-workflows" aria-label="Project workflows">
    {used && <span className="t-meta">Workflow · {used.name} v{used.version}</span>}
    {canSave && <BasedButton label="Save workflow" variant="ghost" onClick={() => show("save")} />}
    {!!choices.length && <BasedButton label="Use workflow" variant="ghost" onClick={() => {
      select(choices[0]!.id); setProject(source?.id ?? choices[0]!.ref.sourceID); show("draft");
    }} />}
    {dialog && <BasedDialog open form title={saving ? "Save workflow" : disabling ? "Disable this version?" : "Use workflow"}
      busy={busy} {...(!disabling ? { onSubmit: submit } : {})}
      onClose={() => { if (!busy) close(); }} actions={<>
        {!saving && !disabling && current && <BasedButton label="Disable version" variant="ghost" disabled={busy} onClick={() => { show("disable"); setError(""); }} />}
        <BasedButton label="Cancel" disabled={busy} onClick={() => disabling ? show("draft") : close()} />
        <BasedButton label={saving ? "Save version" : disabling ? "Disable" : "Create draft"} variant={disabling ? "danger" : "primary"} onClick={submit} disabled={disabled} busy={busy} />
      </>}>
      <section className="workflow-review">
        {saving ? <>
          <BasedField label="Workflow name" value={name} onChange={v => { setName(v); review(""); setError(""); }} autoFocus required />
          {value && <p>{source?.name} · Version {value.version} · Requires a new goal each time</p>}
          <p>Review all text before saving it in this project. Original instructions, people, context pages, results and approvals are excluded.</p>
        </> : disabling ? <>
          <strong>{current?.label}</strong>
          <p>This blocks new drafts and starts, including existing drafts. Running plans and their history stay intact.</p>
        </> : <>
          <BasedPicker label="Workflow version" options={choices} value={selected} onChange={id => { select(id); setError(""); }} />
          <BasedPicker label="Destination project" options={projects.map(p => ({ id: p.id, label: p.name }))} value={projectID} onChange={id => { setProject(id); setError(""); }} />
          <BasedField label="New goal" value={goal} onChange={v => { setGoal(v); setError(""); }} required />
          <p>All steps go to {agent?.name ?? (lead ? "the project lead" : "Main agent")}. Review the draft before starting it.</p>
        </>}
        {!disabling && value && <Steps value={value} />}
        {saving && value && <BasedCheck label="I reviewed these steps and criteria for sensitive content." checked={reviewed === reviewID}
          onChange={checked => review(checked ? reviewID : "")} />}
        {(problem || error) && <p role="alert">{problem || error}</p>}
      </section>
    </BasedDialog>}
  </section>;
}

export function RoutineWorkflow({ client, snap, id, readOnly }: {
  client: StoreClient; snap: AgentSnapshot; id: string; readOnly: boolean;
}) {
  const schedule = snap.schedules.find(s => s.id === id);
  const [review, setReview] = useState<typeof schedule>();
  const [selected, select] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  if (!schedule) return null;
  const { projectID, workflow, checkIn, conversation } = schedule.data;
  const project = snap.projects.find(p => p.id === projectID && p.data.status === "active");
  const choices = review ? workflowChoices(snap.projects) : [];
  const current = choices.find(c => c.id === selected);
  const label = workflow ? workflow.name + " v" + workflow.version : "Set workflow";
  if (readOnly || !project || checkIn || conversation) return workflow ? <span className="t-meta">{label}</span> : null;
  if (!workflow && !review && !snap.projects.some(p => p.data.status === "active" && p.data.workflows?.some(w => !w.disabled))) return null;
  const disabled = !review || (!!selected && !current) || (!selected && !workflow) || selected === JSON.stringify(workflow);
  const submit = async () => {
    if (!review || busy || disabled) return;
    setBusy(true);
    try {
      await client.agents({ op: "projectWorkflow", action: { kind: "bind", scheduleID: id, expected: review.data, ref: current?.ref ?? null } });
      setReview(undefined);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  return <>
    <BasedButton label={label} variant="ghost" ariaLabel={"Workflow for " + schedule.name}
      onClick={() => { setReview(schedule); select(workflow ? JSON.stringify(workflow) : ""); setError(""); }} />
    {review && <BasedDialog open title={"Workflow for " + review.name} busy={busy} onClose={() => setReview(undefined)}
      actions={<>
        <BasedButton label="Cancel" disabled={busy} onClick={() => setReview(undefined)} />
        <BasedButton label={selected ? "Use version" : "Remove workflow"} variant="primary" busy={busy} disabled={disabled} onClick={submit} />
      </>}>
      <section className="workflow-review">
        <p>{project.name} · {review.data.prompt}</p>
        <BasedPicker label="Workflow version" value={selected} options={[
          { id: "", label: "Routine only" },
          ...(selected && !current ? [{ id: selected, label: "Unavailable version" }] : []), ...choices,
        ]} onChange={value => { select(value); setError(""); }} />
        {current && <Steps value={current.value} />}
        <p>Future runs use this version with the routine’s instructions and budget. Steps run in order in one run and must use the same skills. Any read-only step makes the entire run read-only.</p>
        {error && <p role="alert">{error}</p>}
      </section>
    </BasedDialog>}
  </>;
}
