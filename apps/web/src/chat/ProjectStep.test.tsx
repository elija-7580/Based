// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { AgentStore, INCOMPLETE_ANSWER, type Rec, type RunData } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { expect, it } from "vitest";
import { mount } from "../shell/testDom.js";
import { NORTH_MISSING, reviewedPlan } from "../test/reviewedPlan.js";
import { AgentHost, type AgentAction } from "../worker/agents.js";
import type { StoreClient } from "../worker/client.js";
import { ProjectStep } from "./ProjectStep.js";

it("pauses and resumes just one step, submits its clarification and keeps its ID on continuation", async () => {
  const workspace = new WorkspaceStore({ node: "team", persistence: new MemoryPersistence() });
  const host = new AgentHost(workspace);
  const store = new AgentStore(workspace);
  const project = store.createProject("Workshop", { createLead: true });
  const member = store.createAgent({ name: "Analyst" });
  const squad = store.createSquad({ name: "Studio", leaderID: project.data.lead!.agentID, memberIDs: [member.id] });
  const lead = { ...project.data.lead!, squadID: squad.id };
  store.updateProject(project.id, { lead });
  const job = store.messageProject(project.id, "Review the workshop", lead);
  const data = { projectID: project.id, kind: "subagent", status: "queued", parentID: job.id, squadID: squad.id,
    squadPart: true, agentID: member.id, writeTracking: true } as const;
  const first = store.createRun({ ...data, title: "Count seats" });
  const second = store.createRun({ ...data, title: "Choose room", dependsOn: [first.id] });
  store.updateRun(job.id, { status: "done", result: "Assigned" });
  const client = { getState: () => ({ agents: store.snapshot() }), agents: (a: AgentAction) => host.handle(a) } as unknown as StoreClient;
  let pending: Promise<unknown> | undefined;
  const act = (id: string, f: () => Promise<unknown>) => { expect(id).toBe(second.id); pending = f(); };
  const render = (run: Rec<RunData> = store.run(second.id)!) => <ProjectStep run={run} client={client} act={act} writable disabled={false} />;
  const view = mount(render());
  const press = async (label: string) => {
    pending = undefined;
    view.press(label);
    expect(pending).toBeDefined();
    await pending;
    view.render(render());
  };
  try {
    expect(view.text()).toContain("Waiting for Count seats");
    await press("Pause");
    expect(store.run(second.id)?.data).toMatchObject({ paused: true, queueRevision: 1 });
    expect(store.run(first.id)?.data.paused).toBeUndefined();
    await press("Resume");
    expect(store.run(second.id)?.data).toMatchObject({ paused: false, queueRevision: 2 });
    expect(store.claimRun(second.id, "local")).toBe(false);
    store.updateRun(first.id, { status: "done", result: "37 seats" });
    store.updateRun(second.id, { status: "needsYou", squadQuestion: { id: "room", text: "Which room?" } });
    view.render(render());
    expect(view.button("Send answer")?.disabled).toBe(true);
    view.type("Your answer", "Studio");
    await press("Send answer");
    expect(store.run(second.id)?.data).toMatchObject({ status: "queued", squadQuestion: { id: "room", answer: "Studio" } });
    expect(store.run(second.id)?.data.approval).toBeUndefined();
    store.updateRun(second.id, { status: "failed", result: INCOMPLETE_ANSWER });
    view.render(render());
    await press("Continue answer");
    expect(store.run(second.id)?.data.status).toBe("queued");
    expect(store.run(first.id)?.data.result).toBe("37 seats");
    expect(store.runs()).toHaveLength(3);
  } finally { view.unmount(); host.dispose(); }
});

it("nennt beim wartenden Folgeschritt, warum die Prüfung ihn noch nicht freigibt", () => {
  const p = reviewedPlan();
  p.start();
  const step = () => <ProjectStep run={p.store.run(p.run("publish"))!} client={p.client} act={() => {}} writable disabled={false} />;
  const view = mount(step());
  const status = () => view.host.querySelector("[role=status]")?.textContent;
  try {
    expect(status()).toBe("Waiting for Final review.");
    p.work();
    p.review(NORTH_MISSING);
    view.render(step());
    expect(status()).toBe("Waiting for Final review. 2 of 3 criteria met, 1 needs rework.");
    expect(p.store.claimRun(p.run("publish"), "local")).toBe(false);
  } finally { view.unmount(); p.dispose(); }
});

it("wartet nach erfüllter Prüfung nicht weiter", () => {
  const p = reviewedPlan();
  p.start();
  p.work();
  p.review();
  const view = mount(<ProjectStep run={p.store.run(p.run("publish"))!} client={p.client} act={() => {}} writable disabled={false} />);
  try {
    expect(view.text()).not.toContain("Waiting for Final review");
    expect(p.store.claimRun(p.run("publish"), "local")).toBe(true);
  } finally { view.unmount(); p.dispose(); }
});
