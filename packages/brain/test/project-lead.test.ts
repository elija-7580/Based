// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { expect, it } from "vitest";
import { AgentStore, MAIN_AGENT_ID } from "../src/index.js";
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
  agents.updateProject(project.id, { name: "Release" });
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
  const submit = (text: string, key: string = id) => agents.messageProject(project.id, text, lead, false, key);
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
