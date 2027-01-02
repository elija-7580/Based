// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { said, briefText } from "../src/index.js";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { expect, it } from "vitest";
import { AgentStore, localBackend, MAIN_AGENT_ID, parsePlan, ScriptedEngine, TaskRunner, WorkspaceTools } from "../src/index.js";
import { startBackgroundTask } from "../src/tools/team-tools.js";

function setup() {
  const store = new WorkspaceStore({ node: "lead", persistence: new MemoryPersistence() });
  const agents = new AgentStore(store);
  const project = agents.createProject("Example", { createLead: true });
  const turn = agents.say("Check the project");
  agents.updateRun(turn.id, { status: "running" });
  const send = (extra = {}) => startBackgroundTask(store, turn.id, { task: "Check", project_id: project.id, ...extra });
  return { agents, project, lead: project.data.lead!, send, turn };
}

it("creates distinct leads only when requested and leaves existing projects alone", () => {
  const { agents, project, lead } = setup();
  const second = agents.createProject("Example", { createLead: true });
  expect(lead.agentID).not.toBe(second.data.lead?.agentID);
  expect(agents.createProject("Plain").data.lead).toBeUndefined();
  expect(agents.agents()).toHaveLength(2);
  expect(project.data.status).toBe("active");
});

it("routes direct and background work by ID with the selected OpenCode model even after a rename", () => {
  const { agents, project, lead, send, turn } = setup();
  agents.updateAgent(lead.agentID, { model: "opencode/auto", name: "Developer" });
  expect(() => agents.messageProject(project.id, "First", lead)).toThrow(/code folder/);
  expect(() => send()).toThrow(/code folder/);
  expect(agents.runs()).toHaveLength(1);
  agents.updateProject(project.id, { name: "Release", codeFolder: "/work/example" });
  const direct = agents.messageProject(project.id, "First", lead);
  send();
  const background = agents.runs().find(r => r.data.parentID === turn.id);
  for (const run of [direct, background]) {
    expect(run?.data).toMatchObject({ agentID: lead.agentID, projectID: project.id, model: "opencode/auto", status: "queued" });
  }
  expect(background?.data.conversation).toBe("main");
  send({ agent: "main" });
  expect(agents.runs().some(r => r.data.parentID === turn.id && r.data.agentID === MAIN_AGENT_ID)).toBe(true);
});

it("does not redirect stale, paused or unstaffed work to another agent", () => {
  const { agents, project, lead, send } = setup();
  const direct = () => agents.messageProject(project.id, "First", lead);
  agents.updateProject(project.id, { status: "paused" });
  expect(direct).toThrow();
  expect(() => send()).toThrow();
  agents.updateProject(project.id, { status: "active", lead: null });
  expect(direct).toThrow();
  agents.updateProject(project.id, { lead });
  agents.deleteAgent(lead.agentID);
  expect(direct).toThrow();
  expect(() => send()).toThrow();
  expect(agents.runs()).toHaveLength(1);
});

it("routes to the selected squad and detects a changed leader", () => {
  const { agents, project, lead, send } = setup();
  const member = agents.createAgent({ name: "Reviewer" });
  const squad = agents.createSquad({ name: "Studio", leaderID: lead.agentID, memberIDs: [member.id] });
  const team = { ...lead, squadID: squad.id };
  agents.updateProject(project.id, { lead: team });
  expect(() => agents.messageProject(project.id, "Old", lead)).toThrow();
  expect(agents.messageProject(project.id, "Review", team).data.squadID).toBe(squad.id);
  send();
  expect(agents.runs().filter(r => r.data.squadID === squad.id)).toHaveLength(2);
  agents.updateSquad(squad.id, { leaderID: member.id });
  expect(() => send()).toThrow();
});

it("binds the OpenCode override to this assignment without changing the agent or carrying over a Claude account", () => {
  const { agents, project, lead } = setup();
  agents.updateAgent(lead.agentID, { model: "claude/auto", account: "10000000-0000-4000-8000-000000000001" });
  const give = () => agents.messageProject(project.id, "Test", lead, true);
  expect(give).toThrow(/code folder/);
  agents.updateProject(project.id, { codeFolder: "/work/example" });
  const run = give();
  expect(run.data.model).toBe("opencode/auto");
  expect(run.data.account).toBeUndefined();
  expect(agents.messageProject(project.id, "Next", lead).data.model).toBe("claude/auto");
});

it("never overwrites an existing run or page on redelivery and rechecks the lead", () => {
  const { agents, project, lead, turn } = setup();
  const id = crypto.randomUUID();
  const submit = (text: string, key: string = id) => agents.messageProject(project.id, said(text), lead, false, key);
  const first = submit("Test");
  agents.updateRun(first.id, { status: "done", result: "Ready" });
  expect(submit("Test").data.result).toBe("Ready");
  expect(() => submit("Changed")).toThrow();
  expect(() => submit("Test", turn.id)).toThrow();
  expect(() => submit("Test", project.id)).toThrow();
  expect(agents.run(first.id)?.data.instructions).toBe("Test");
  agents.updateProject(project.id, { lead: null });
  expect(() => submit("Test")).toThrow("lead changed");
});

it("keeps a project question linked, read-only and on the same account across a restart", () => {
  const { agents, project, lead } = setup();
  const account = "10000000-0000-4000-8000-000000000001";
  agents.updateAgent(lead.agentID, { model: "claude/auto", account });
  const a = agents.messageProject(project.id, "First request", lead);
  const target = { ...lead, replyTo: a.id };
  expect(() => agents.messageProject(project.id, "Yes", target)).toThrow(/completed answer/);
  agents.updateRun(a.id, { status: "done", result: "First result", model: "Display label", modelRef: "claude/auto" });
  const other = agents.createProject(project.name);
  agents.updateProject(other.id, { lead });
  const b = agents.messageProject(other.id, "Other request", lead);
  agents.updateRun(b.id, { status: "done", result: "Other result" });
  expect(() => agents.messageProject(other.id, "Und warum?", target)).toThrow(/completed answer/);
  agents.updateAgent(lead.agentID, { account: "10000000-0000-4000-8000-000000000002" });
  const id = crypto.randomUUID();
  const reply = agents.messageProject(project.id, "Und warum?", target, false, id);
  expect(reply.data).toMatchObject({ parentID: a.id, projectID: project.id, agentID: lead.agentID, role: "advisor",
    model: "claude/auto", account, instructions: "Und warum?", via: "project-reply", foreign: true });
  const next = new AgentStore(new WorkspaceStore({ node: "again", persistence: agents.store.persistence! }));
  expect(next.messageProject(project.id, "Und warum?", target, false, id).id).toBe(reply.id);
  expect(next.runs().filter(r => r.data.parentID === a.id)).toHaveLength(1);
  expect(next.tasks()).toHaveLength(0);
  expect(briefText(next.contextPack(id))).toContain("First request");
  expect(briefText(next.contextPack(id))).toContain("First result");
  expect(briefText(next.contextPack(id))).not.toContain("Other result");
  expect(next.followUp(a.id, "Continue").data.account).toBe(account);
  next.updateProject(project.id, { lead: null });
  expect(next.claimRun(id, "server")).toBe(false);
  expect(next.run(id)?.data.status).toBe("cancelled");
});

it("uses the actual answer of a planner task without making a second task or writing a project page", () => {
  const { agents } = setup();
  const p = agents.createProject("Example");
  const task = agents.createTask("Original question", { projectID: p.id });
  agents.apply(task.id, { type: "understand" });
  const parsed = parsePlan(JSON.stringify({ actions: [{ type: "answer", text: "Full explanation" }] }));
  if (!parsed.ok) throw new Error(parsed.error);
  agents.apply(task.id, { type: "planned", plan: parsed.plan, decisions: {}, next: "executing" });
  const done = agents.apply(task.id, { type: "executed", applied: [], undo: [], result: "Summary", answer: "Full explanation" });
  const follow = agents.messageProject(p.id, "Und warum?", { agentID: MAIN_AGENT_ID, replyTo: done.data.runID! });
  expect(follow.data.parentID).toBe(done.data.runID);
  expect(briefText(agents.contextPack(follow.id))).toContain("Full explanation");
  agents.updateRun(done.data.runID!, { model: "Display/label" });
  agents.saveMain(d => { d.model = "claude/auto"; d.account = "10000000-0000-4000-8000-000000000001"; });
  expect(() => agents.messageProject(p.id, "Again?", { agentID: MAIN_AGENT_ID, replyTo: done.data.runID! })).toThrow(/original account/);
  expect(agents.tasks()).toHaveLength(1);
  agents.projectUpdate(p.id, "No automatic page", follow.id);
  expect(agents.projects().find(x => x.id === p.id)?.data.pageID).toBeUndefined();
});

it("pins the verified planner model and account without inheriting a permission or a one-time grant", async () => {
  const { agents } = setup();
  const project = agents.createProject("Example");
  const account = "10000000-0000-4000-8000-000000000001";
  const model = "claude/auto";
  const engine = Object.assign(new ScriptedEngine({
    label: "Display/label", script: [{ text: JSON.stringify({ actions: [{ type: "answer", text: "Reason", confidence: 1 }] }) }],
  }), { modelRef: model, plannerSelection: { model, account } });
  const runner = new TaskRunner({ backend: localBackend(agents), engine: () => engine });
  const task = await runner.submit("What was decided?", { projectID: project.id });
  await runner.idle();
  const done = agents.task(task.id).data;
  expect(done.state).toBe("done");
  expect(agents.run(done.runID!)?.data).toMatchObject({ modelRef: model, account });
  agents.saveMain(d => { d.model = model; d.account = "10000000-0000-4000-8000-000000000002"; });
  const reply = agents.messageProject(project.id, "Und warum?", { agentID: MAIN_AGENT_ID, replyTo: done.runID! });
  expect(reply.data).toMatchObject({ model, account, role: "advisor" });
  expect(reply.data.grantedCall).toBeUndefined();
  expect(reply.data.approval).toBeUndefined();
  expect(agents.tasks()).toHaveLength(1);
});

it("asks for the lead ID when two projects have the same name and keeps independent handoffs separate", async () => {
  const { agents, project, turn } = setup();
  const duplicate = agents.createProject(project.name, { createLead: true });
  const reviewer = agents.createAgent({ name: "Reviewer" });
  const [a, b] = [project, duplicate].map(p => {
    const lead = p.data.lead!;
    const squad = agents.createSquad({ name: "Review", leaderID: lead.agentID, memberIDs: [reviewer.id] });
    const target = { ...lead, squadID: squad.id };
    agents.updateProject(p.id, { lead: target });
    const job = agents.messageProject(p.id, "Check", target);
    agents.updateRun(job.id, { status: "running" });
    return job.id;
  });
  const tools = new WorkspaceTools(agents.store, { groups: ["team"] });
  const args = { agent: reviewer.id, task: "Review the plan" };
  expect(tools.callSync("delegate_task", args)).toMatchObject({ isError: true, text: expect.stringContaining("parent_run") });
  expect(() => startBackgroundTask(agents.store, turn.id, { agent: project.name, task: "Check" })).toThrow(/by ID/);
  expect(() => startBackgroundTask(agents.store, turn.id, { squad: "Review", task: "Check" })).toThrow(/by ID/);
  const parts = await Promise.all([a!, b!].map(id => tools.host(id).call("delegate_task", args)));
  expect(parts.every(part => !part.isError)).toBe(true);
  agents.updateRun(a!, { status: "done", result: "Draft" });
  const reply = () => agents.messageProject(project.id, "Und warum?", { ...agents.projects().find(p => p.id === project.id)!.data.lead!, replyTo: a! });
  expect(() => reply()).toThrow(/completed answer/);
  const review = agents.runs().find(r => r.data.parentID === a)!;
  agents.updateRun(review.id, { status: "done", result: "Verified" });
  expect(reply().data.parentID).toBe(a);
  expect(agents.runs().filter(r => r.data.agentID === reviewer.id).map(r => r.data.projectID).sort()).toEqual([project.id, duplicate.id].sort());
});
