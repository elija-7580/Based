// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import { AgentStore, changeProjectWorkflow, previewProjectWorkflow, projectWorkflowRef, type ProjectWorkflowRef } from "../src/index.js";
import { AgentBrain } from "../src/agentbrain/store.js";

function setup() {
  const store = new WorkspaceStore({ node: "one", persistence: new MemoryPersistence() });
  const s = new AgentStore(store);
  const a = s.createProject("First", { createLead: true });
  const b = s.createProject("Second", { createLead: true });
  const agentID = a.data.lead!.agentID;
  const target = b.data.lead!.agentID;
  const skill = new AgentBrain(store).saveSkill({ name: "Check", body: "private skill body", description: "" }).id;
  s.updateAgent(agentID, { skills: [skill] });
  const p = s.createPlan({ name: "Private plan", goal: "private goal", projectID: a.id, nodes: [
    { id: "private-id", title: "Outline", instructions: "private instructions", agentID, contextPack: ["private page"], files: ["private file"], approval: true },
    { id: "review", title: "Check facts", dependsOn: ["private-id"], role: "reviewer", acceptance: ["All facts sourced"] },
  ] });
  const plan = s.startPlan(p.id);
  for (const n of plan.data.nodes) s.updateRun(n.runID!, { status: "done", result: "private result" });
  const source = () => s.projects().find(v => v.id === a.id)!;
  const preview = () => projectWorkflowRef(a.id, previewProjectWorkflow(source(), plan.data, s.agents(), "Publish"));
  const save = (reviewed = preview()) => {
    changeProjectWorkflow(s, { kind: "save", reviewed, planID: plan.id });
    return reviewed;
  };
  const draft = (ref: ProjectWorkflowRef) => changeProjectWorkflow(s, { kind: "draft", projectID: b.id, agentID: target, goal: "New goal", ref })!;
  const grant = () => s.updateAgent(target, { skills: [skill] });
  return { s, plan, source, b, target, skill, preview, save, draft, grant };
}

describe("Project workflows", () => {
  it("reuses each step's reviewed skills across projects, including a reviewer with no skills", () => {
    const { s, save, draft, skill, target, b } = setup();
    const v1 = save();
    const extra = new AgentBrain(s.store).saveSkill({ name: "Other", body: "unrelated skill body", description: "" }).id;
    s.updateAgent(target, { skills: [skill, extra] });
    const plan = s.startPlan(draft(v1).id);
    const destination = () => s.projects().find(p => p.id === b.id)!;
    const preview = () => previewProjectWorkflow(destination(), plan.data, s.agents(), "Publish", s.projects());
    const saveCopy = () => changeProjectWorkflow(s, { kind: "save", planID: plan.id, reviewed: projectWorkflowRef(b.id, preview()) });
    s.updateRun(plan.data.nodes[0]!.runID!, { status: "done" });
    expect(() => saveCopy()).toThrow(/completed plan/);
    s.updateRun(plan.data.nodes[1]!.runID!, { status: "done" });
    expect(preview().steps.map(step => step.skills)).toEqual([[skill], []]);
    saveCopy();
    const copy = destination().data.workflows![0]!;
    expect(copy.steps[1]).toMatchObject({ role: "reviewer", skills: [], dependsOn: ["step-1"], acceptance: ["All facts sourced"] });
    const rerun = s.startPlan(draft(projectWorkflowRef(b.id, copy)).id);
    const prompts = rerun.data.nodes.map(n => s.run(n.runID!)!.data.system ?? "");
    expect(prompts[0]).toContain("private skill body");
    expect(prompts[1]).not.toContain("private skill body");
    expect(prompts.join(" ")).not.toContain("unrelated skill body");
  });

  it("does not substitute the lead's current skills if the original workflow is gone or disabled after review", () => {
    const { s, save, draft, grant, b } = setup();
    grant();
    const ref = save();
    const plan = s.startPlan(draft(ref).id);
    for (const step of plan.data.nodes) s.updateRun(step.runID!, { status: "done" });
    const preview = () => previewProjectWorkflow(b, plan.data, s.agents(), "Copy", s.projects());
    expect(() => previewProjectWorkflow(b, plan.data, s.agents(), "Copy", [b])).toThrow(/unavailable/);
    const changed = structuredClone(s.projects());
    changed.find(p => p.id === ref.sourceID)!.data.workflows![0]!.steps[0]!.skills = [];
    expect(() => previewProjectWorkflow(b, plan.data, s.agents(), "Copy", changed)).toThrow(/changed/);
    const reviewed = projectWorkflowRef(b.id, preview());
    changeProjectWorkflow(s, { kind: "disable", ref });
    expect(preview).toThrow(/disabled/);
    expect(() => changeProjectWorkflow(s, { kind: "save", planID: plan.id, reviewed })).toThrow(/disabled/);
    expect(s.projects().find(p => p.id === b.id)?.data.workflows).toBeUndefined();
  });

  it("copies only reviewed fields and requires an enabled skill on the destination lead, including at start", () => {
    const { s, source, target, skill, save, draft, grant } = setup();
    const ref = save();
    const stored = JSON.stringify(source().data.workflows);
    expect(stored).not.toMatch(/private|approval|agentID|runID/i);
    expect(() => draft(ref)).toThrow(skill);
    grant();
    const p = draft(ref);
    expect(p.data.nodes[1]).toMatchObject({ agentID: target, dependsOn: ["step-1"], role: "reviewer", acceptance: ["All facts sourced"] });
    expect(p.data.nodes[0]?.instructions).toContain("New goal");
    expect(p.data.status).toBe("draft");
    s.updateAgent(target, { skills: [] });
    expect(() => s.startPlan(p.id)).toThrow(skill);
    expect(s.runs()).toHaveLength(2);
  });

  it("keeps running plans pinned while disabling a version blocks new drafts and starts", () => {
    const { s, save, draft, grant } = setup();
    grant();
    const v1 = save();
    const live = s.startPlan(draft(v1).id);
    expect(s.run(live.data.nodes[0]!.runID!)?.data.system).toContain("private skill body");
    expect(s.run(live.data.nodes[1]!.runID!)?.data.system ?? "").not.toContain("private skill body");
    const waiting = draft(v1);
    const v2 = save();
    expect(v2.version).toBe(2);
    changeProjectWorkflow(s, { kind: "disable", ref: v1 });
    expect(() => draft(v1)).toThrow(/disabled/);
    expect(() => s.startPlan(waiting.id)).toThrow(/disabled/);
    expect(s.startPlan(live.id).data.workflow).toEqual(v1);
    expect(s.run(live.data.nodes[0]!.runID!)?.data.workflow).toEqual(v1);
    expect(draft(v2).data.workflow).toEqual(v2);
  });

  it("rejects stale reviews, cycles, and changed recipients without fallback", () => {
    const { s, source, b, plan, save, draft, grant } = setup();
    const ref = save();
    expect(() => save(ref)).toThrow(/preview changed/);
    const cyclic = { ...plan.data, nodes: [{ id: "a", title: "A", dependsOn: ["b"] }, { id: "b", title: "B", dependsOn: ["a"] }] };
    expect(() => previewProjectWorkflow(source(), cyclic, s.agents(), "Test")).toThrow(/circle/);
    grant();
    const p = draft(ref);
    s.updateProject(b.id, { lead: null });
    expect(() => s.startPlan(p.id)).toThrow(/lead changed/);
    expect(s.runs()).toHaveLength(2);
  });
});

it("pins a reviewed project routine across new versions, validates at claim and never falls back after disable", () => {
  const { s, b, target, save, grant } = setup();
  const routine = s.createSchedule("Weekly", "daily 09:00", "New goal", { projectID: b.id, agentID: target });
  const bind = (ref: ProjectWorkflowRef | null, expected = routine.data) =>
    changeProjectWorkflow(s, { kind: "bind", ref, scheduleID: routine.id, expected });
  const mixed = save();
  expect(() => bind(mixed)).toThrow(/skills/);
  grant();
  expect(() => bind(mixed)).toThrow(/different skills/);
  const plan = s.startPlan(s.createPlan({ name: "Repeat", projectID: b.id, nodes: [
    { id: "last", title: "Review", dependsOn: ["first"], agentID: target, acceptance: ["Checked"] },
    { id: "first", title: "Prepare", agentID: target },
  ] }).id);
  for (const n of plan.data.nodes) s.updateRun(n.runID!, { status: "done" });
  const publish = () => {
    const source = s.projects().find(p => p.id === b.id)!;
    const reviewed = projectWorkflowRef(b.id, previewProjectWorkflow(source, plan.data, s.agents(), "Repeat"));
    changeProjectWorkflow(s, { kind: "save", reviewed, planID: plan.id });
    return reviewed;
  };
  const first = publish();
  bind(first);
  const second = publish();
  expect(() => bind(second)).toThrow(/changed/);
  const live = s.fireRoutine(routine.id, { kind: "manual" })!;
  expect(live.data.workflow).toEqual(first);
  expect(live.data.instructions).toMatch(/New goal.*Prepare.*Review.*Checked/s);
  expect(live.data.system).toContain("private skill body");
  expect(s.claimRun(live.id, "test")).toBe(true);
  const queued = s.fireDueSchedule(routine.id, (routine.data.nextAt! + 978307200) * 1000 + 1)!;
  expect(queued.data.workflow).toEqual(first);
  changeProjectWorkflow(s, { kind: "disable", ref: first });
  expect(s.claimRun(queued.id, "test")).toBe(false);
  expect(s.run(queued.id)?.data.result).toMatch(/disabled/);
  expect(s.run(live.id)?.data.status).toBe("running");
  expect(s.fireRoutine(routine.id, { kind: "manual" })?.data.status).toBe("cancelled");
  bind(null, s.schedules().find(r => r.id === routine.id)!.data);
  expect(s.fireRoutine(routine.id, { kind: "manual" })?.data.workflow).toBeUndefined();
});
