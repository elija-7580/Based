// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { AgentStore, changeProjectWorkflow, type ProjectWorkflowAction } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { flushSync } from "react-dom";
import { expect, it, vi } from "vitest";
import { mount, settle } from "../shell/testDom.js";
import type { StoreClient } from "../worker/client.js";
import { ProjectWorkflows, RoutineWorkflow } from "./ProjectWorkflows.js";

it("requires a review before saving, then opens a new draft without starting any runs", async () => {
  const store = new AgentStore(new WorkspaceStore({ node: "a", persistence: new MemoryPersistence() }));
  const project = store.createProject("Launch");
  const plan = store.startPlan(store.createPlan({ name: "Original", projectID: project.id,
    nodes: [{ id: "s", title: "Proofread", acceptance: ["Checked spelling"], instructions: "Personal notes" }] }).id);
  store.updateRun(plan.data.nodes[0]!.runID!, { status: "done" });
  const client = { agents: async ({ action }: { action: ProjectWorkflowAction }) => changeProjectWorkflow(store, action) } as unknown as StoreClient;
  const onNavigate = vi.fn();
  const panel = () => <ProjectWorkflows client={client} snap={store.snapshot()} plan={plan} onNavigate={onNavigate} />;
  const view = mount(panel());
  try {
    view.press("Save workflow");
    expect(view.text()).toContain("Checked spelling");
    expect(view.text()).not.toContain("Personal notes");
    view.type("Workflow name", "Release");
    expect(view.button("Save version")?.disabled).toBe(true);
    flushSync(() => document.querySelector<HTMLElement>('input[type="checkbox"], [role=checkbox]')!.click());
    view.press("Save version");
    await settle();
    view.render(panel());
    view.press("Use workflow");
    view.type("New goal", "Publish");
    view.press("Disable version");
    view.press("Cancel");
    expect(view.field("New goal")?.value).toBe("Publish");
    flushSync(() => { view.field("New goal")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true })); });
    await settle();
    const draft = store.plans().find(p => p.data.status === "draft");
    expect(draft?.data).toMatchObject({ workflow: { name: "Release", version: 1 }, goal: "Publish" });
    expect(onNavigate).toHaveBeenCalledWith({ name: "team", plan: draft!.id });
    expect(store.runs()).toHaveLength(1);
  } finally { view.unmount(); }
});

it("keeps a selected version pinned and blocks a broken graph before draft creation", () => {
  const store = new AgentStore(new WorkspaceStore({ node: "a", persistence: new MemoryPersistence() }));
  store.createProject("Launch");
  const snap = store.snapshot();
  const project = snap.projects[0]!;
  const step = { id: "a", title: "Check", role: "reviewer" as const, skills: [], acceptance: [], dependsOn: ["b"] };
  const broken = { name: "Release", version: 1, steps: [step, { ...step, id: "b", dependsOn: ["a"] }] };
  project.data.workflows = [broken];
  const agents = vi.fn();
  const client = { agents } as unknown as StoreClient;
  const panel = () => <ProjectWorkflows client={client} snap={snap} onNavigate={vi.fn()} />;
  const view = mount(panel());
  try {
    view.press("Use workflow");
    view.type("New goal", "Publish");
    expect(view.text()).toContain("circle");
    expect(view.button("Create draft")?.disabled).toBe(true);
    project.data.workflows = [{ ...broken, version: 2, steps: [{ ...step, dependsOn: [] }] }];
    view.render(panel());
    expect(view.text()).toContain("This version is no longer available.");
    expect(view.button("Create draft")?.disabled).toBe(true);
    expect(agents).not.toHaveBeenCalled();
  } finally { view.unmount(); }
});

it("shows an unavailable routine binding without silently switching", async () => {
  const store = new AgentStore(new WorkspaceStore({ node: "a", persistence: new MemoryPersistence() }));
  const project = store.createProject("Launch");
  const routine = store.createSchedule("Weekly", "daily 09:00", "Prepare report", { projectID: project.id });
  const snap = store.snapshot();
  const schedule = snap.schedules.find(s => s.id === routine.id)!;
  schedule.data.workflow = { name: "Report", sourceID: project.id, version: 1, fingerprint: "old" };
  const agents = vi.fn(async () => undefined);
  const client = { agents } as unknown as StoreClient;
  const panel = (readOnly: boolean) => <RoutineWorkflow client={client} snap={snap} id={routine.id} readOnly={readOnly} />;
  const view = mount(panel(true));
  try {
    expect(view.text()).toContain("Report v1");
    expect(view.button("Workflow for Weekly")).toBeUndefined();
    view.render(panel(false));
    view.press("Workflow for Weekly");
    expect(view.text()).toContain("Unavailable version");
    expect(view.button("Use version")?.disabled).toBe(true);
    view.press("Cancel");
    await settle();
    expect(agents).not.toHaveBeenCalled();
  } finally { view.unmount(); }
});
