// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { briefText, fixed, from, joined, type Brief } from "./brief.js";
import { canonicalEqual, canonicalStringify, derivedID } from "@based/core";
import { AgentBrain } from "../agentbrain/store.js";
import { computeWaves, isAgentRole, isReadOnlyRole, planProgress, validatePlan, type AgentPlanData, type AgentRole, type PlanNode } from "./graph.js";
import { getRecord, MAIN_AGENT_ID, SCHEDULE_TYPE, type ScheduleData, PROJECT_TYPE, updateRecord, type AgentData, type ProjectData, type Rec } from "./records.js";
import { hasReview, planDependencies } from "./planReview.js";
import type { AgentStore } from "./store.js";

export interface ProjectWorkflowStep {
  id: string;
  title: string;
  role: AgentRole;
  dependsOn: string[];
  acceptance: string[];
  skills: string[];
  wave?: number;
}
export interface ProjectWorkflow {
  name: string;
  version: number;
  steps: ProjectWorkflowStep[];
  disabled?: boolean;
}
export interface ProjectWorkflowRef {
  sourceID: string;
  name: string;
  version: number;
  fingerprint: string;
}
export type ProjectWorkflowAction =
  | { kind: "save"; planID: string; reviewed: ProjectWorkflowRef }
  | { kind: "bind"; scheduleID: string; expected: ScheduleData; ref: ProjectWorkflowRef | null }
  | { kind: "disable"; ref: ProjectWorkflowRef }
  | { kind: "draft"; ref: ProjectWorkflowRef; projectID: string; agentID: string; goal: string };

export function projectWorkflowRef(sourceID: string, value: ProjectWorkflow): ProjectWorkflowRef {
  return { sourceID, name: value.name, version: value.version, fingerprint: derivedID("workflow", canonicalStringify(value.steps)) };
}

function checkGraph(nodes: PlanNode[]) {
  const errors = validatePlan(nodes);
  if (errors.length) throw new Error(errors.join(" "));
}

/** The review surface and the worker build the same allowlist. Never copy arbitrary node properties or instructions. */
export function previewProjectWorkflow(source: Rec<ProjectData>, plan: AgentPlanData, agents: Rec<AgentData>[], name: string,
  projects: readonly Rec<ProjectData>[] = [source]): ProjectWorkflow {
  if (source.id !== plan.projectID || source.data.status !== "active" || plan.foreign) throw new Error("Choose a completed plan in an active project without foreign content.");
  checkGraph(plan.nodes);
  // A workflow has no field for the review duty. Dropping it silently would turn the check into an ordinary step.
  if (hasReview(plan.nodes)) throw new Error("A plan with an independent review can't be saved as a workflow yet.");
  // A replay sends every step to the destination lead, but each step uses only its original skills.
  const ref = plan.workflow;
  const prior = ref && available(projects.find(project => project.id === ref.sourceID), ref);
  const ids = new Map(plan.nodes.map((node, i) => [node.id, "step-" + (i + 1)]));
  const steps = plan.nodes.map((node): ProjectWorkflowStep => {
    const agent = node.agentID && node.agentID !== MAIN_AGENT_ID ? agents.find(a => a.id === node.agentID) : undefined;
    if (node.agentID && node.agentID !== MAIN_AGENT_ID && !agent) throw new Error("The agent for “" + node.title + "” is missing.");
    if (node.role && !isAgentRole(node.role)) throw new Error("Unknown role “" + node.role + "”.");
    const skills = prior ? prior.steps.find(step => step.id === node.id)?.skills : agent?.data.skills ?? [];
    if (!Array.isArray(skills)) throw new Error("The original workflow step is unavailable. Review it again.");
    return {
      id: ids.get(node.id)!, title: node.title, role: isAgentRole(node.role) ? node.role : "implementer",
      dependsOn: planDependencies(node).map(dep => ids.get(dep)!),
      acceptance: [...(node.acceptance ?? [])], skills: [...skills],
      ...(node.wave ? { wave: node.wave } : {}),
    };
  });
  const old = (source.data.workflows ?? []).filter(w => w.name === name.trim());
  return { name: name.trim(), version: Math.max(0, ...old.map(w => w.version)) + 1, steps };
}

function available(source: Rec<ProjectData> | undefined, ref: ProjectWorkflowRef) {
  const workflow = source?.data.workflows?.find(w => w.name === ref.name && w.version === ref.version);
  if (!workflow || source?.data.status !== "active" || workflow.disabled || !canonicalEqual(projectWorkflowRef(source.id, workflow), ref)) {
    throw new Error("This workflow version is unavailable, disabled or changed. Review it again.");
  }
  return workflow;
}

/** Resolve again just before scheduling. An unavailable target must never silently fall back to the main agent. */
function materialize(store: AgentStore, ref: ProjectWorkflowRef, projectID: string, agentID: string, goal: string) {
  const workflow = available(getRecord<ProjectData>(store.store, PROJECT_TYPE, ref.sourceID), ref);
  if (!goal.trim() || goal.length > 4000) throw new Error("Enter a new goal of up to 4,000 characters.");
  const lead = store.projectRecipient(projectID);
  if (lead && !("agentID" in lead)) throw new Error("Choose a project with an individual lead or the main agent.");
  if ((lead?.agentID ?? MAIN_AGENT_ID) !== agentID) throw new Error("The project lead changed. Review the recipient again.");
  const allowed = store.agents().find(a => a.id === agentID)?.data.skills ?? [];
  const enabled = new Set(new AgentBrain(store.store).skills(true).map(s => s.id));
  const nodes: PlanNode[] = workflow.steps.map(({ id, title, role, wave, skills, acceptance, dependsOn }) => {
    if (!isAgentRole(role)) throw new Error("Unknown workflow role.");
    const missing = skills.filter(id => !allowed.includes(id) || !enabled.has(id));
    if (missing.length) throw new Error("Missing or disabled skills for “" + title + "” in this project: " + missing.join(", "));
    const instructions = [title, "Goal: " + goal.trim(), ...acceptance.map(c => "Acceptance criterion: " + c)].join("\n");
    if (instructions.length > 8000) throw new Error("The instructions for “" + title + "” are too long.");
    return { id, title, agentID, role, instructions, ...(wave ? { wave } : {}),
      ...(acceptance.length ? { acceptance } : {}), ...(dependsOn.length ? { dependsOn } : {}) };
  });
  checkGraph(nodes);
  return { nodes, skills: new Map(workflow.steps.map(step => [step.id, step.skills])) };
}

export function validateWorkflowStart(store: AgentStore, plan: AgentPlanData) {
  if (!plan.workflow) return;
  if (store.store.isReadOnly) throw new Error("This workspace is read-only.");
  const { nodes, skills } = materialize(store, plan.workflow, plan.projectID ?? "", plan.nodes[0]?.agentID ?? "", plan.goal ?? "");
  if (!canonicalEqual(nodes, plan.nodes)) throw new Error("The workflow steps changed. Create a new draft.");
  return skills;
}

/** One scheduled execution keeps the routine's single budget, trigger and write target.
 * Never merge different per-step skill grants into one execution. */
export function routineWorkflow(store: AgentStore, scheduleID: string, schedule: ScheduleData, ref: ProjectWorkflowRef): { prompt: Brief; grant: string[]; readOnly: boolean } {
  if (!schedule.projectID || schedule.checkIn || schedule.conversation) throw new Error("Choose a project routine outside the main conversation.");
  const { nodes, skills } = materialize(store, ref, schedule.projectID, schedule.agentID, schedule.prompt);
  const grant = skills.get(nodes[0]!.id)!;
  if (nodes.some(n => !canonicalEqual(skills.get(n.id), grant))) throw new Error("Steps with different skills need separate runs. Use a plan instead.");
  const waves = computeWaves(nodes);
  const steps = nodes.sort((a, b) => waves.get(a.id)! - waves.get(b.id)!).map(n =>
    [n.id + " (" + n.role + "): " + n.title, ...(n.dependsOn ? ["After: " + n.dependsOn.join(", ")] : []),
      ...(n.acceptance ?? []).map(item => "Acceptance criterion: " + item)].join("\n"));
  const prompt = joined([from(scheduleID, schedule.prompt), fixed`Complete these workflow steps in order:`, from(ref.sourceID, steps.join("\n\n"))], "\n\n");
  if (briefText(prompt).length > 8000) throw new Error("This workflow is too long for one routine. Use a plan instead.");
  return { prompt, grant, readOnly: nodes.some(n => isReadOnlyRole(n.role)) };
}

export function changeProjectWorkflow(store: AgentStore, action: ProjectWorkflowAction) {
  if (store.store.isReadOnly) throw new Error("This workspace is read-only.");
  if (action.kind === "bind") {
    const schedule = getRecord<ScheduleData>(store.store, SCHEDULE_TYPE, action.scheduleID);
    if (!schedule || !canonicalEqual(schedule.data, action.expected)) throw new Error("The routine changed. Review it again.");
    const ref = action.ref;
    if (ref) routineWorkflow(store, schedule.id, schedule.data, ref);
    store.store.transact("Set routine workflow", tx => updateRecord<ScheduleData>(tx, SCHEDULE_TYPE, schedule.id, data => {
      if (ref) data.workflow = ref;
      else delete data.workflow;
    }), { undoable: false });
    return;
  }
  if (action.kind === "draft") {
    const { ref, projectID, agentID, goal } = action;
    const { nodes } = materialize(store, ref, projectID, agentID, goal);
    return store.createPlan({ name: ref.name, goal, nodes, projectID, workflow: ref });
  }
  if (action.kind === "save") {
    const { reviewed } = action;
    const plan = store.plan(action.planID)?.data;
    const source = getRecord<ProjectData>(store.store, PROJECT_TYPE, reviewed.sourceID);
    if (!source || !plan || planProgress(plan, store.runs()).status !== "done") throw new Error("Choose a completed plan in an active project.");
    if (!reviewed.name.trim() || reviewed.name.length > 100) throw new Error("Enter a workflow name of up to 100 characters.");
    const value = previewProjectWorkflow(source, plan, store.agents(), reviewed.name, plan.workflow ? store.projects() : undefined);
    if (!canonicalEqual(projectWorkflowRef(source.id, value), reviewed)) throw new Error("The preview changed. Review it again.");
    store.store.transact("Save workflow", tx => updateRecord<ProjectData>(tx, PROJECT_TYPE, source.id, data => {
      (data.workflows ??= []).push(value);
    }), { undoable: false });
    return;
  }
  const value = available(getRecord<ProjectData>(store.store, PROJECT_TYPE, action.ref.sourceID), action.ref);
  store.store.transact("Disable workflow version", tx => updateRecord<ProjectData>(tx, PROJECT_TYPE, action.ref.sourceID, data => {
    const version = data.workflows?.find(w => w.name === value.name && w.version === value.version);
    if (version) version.disabled = true;
  }), { undoable: false });
}
