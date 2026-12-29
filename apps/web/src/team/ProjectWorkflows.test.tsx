// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { AgentStore, changeProjectWorkflow, type ProjectWorkflowAction } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { flushSync } from "react-dom";
import { expect, it, vi } from "vitest";
import { mount, settle } from "../shell/testDom.js";
import type { StoreClient } from "../worker/client.js";
import { ProjectWorkflows } from "./ProjectWorkflows.js";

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
    view.press("Create draft");
    await settle();
    const draft = store.plans().find(p => p.data.status === "draft");
    expect(draft?.data).toMatchObject({ workflow: { name: "Release", version: 1 }, goal: "Publish" });
    expect(onNavigate).toHaveBeenCalledWith({ name: "team", plan: draft!.id });
    expect(store.runs()).toHaveLength(1);
  } finally { view.unmount(); }
});
