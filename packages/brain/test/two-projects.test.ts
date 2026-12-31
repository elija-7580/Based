// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { startBackgroundTask } from "../src/tools/team-tools.js";
import { MemoryPersistence, WorkspaceStore, plainText } from "@based/core";
import { expect, it, vi } from "vitest";
import {
  AgentRunner, AgentStore, ChatStore, fromMs, InboxStore, domain, conversationEntries,
  ScriptedEngine, WorkspaceTools, type AgentRunBackend,
} from "../src/index.js";

function backend(agents: AgentStore, store: WorkspaceStore): AgentRunBackend {
  const chats = new ChatStore(store);
  const a = <T>(f: () => T) => Promise.resolve().then(f);
  return {
    runs: () => a(() => agents.runs()), claimRun: (id, o) => a(() => agents.claimRun(id, o)), updateRun: (id, p) => a(() => agents.updateRun(id, p)),
    createRun: (d) => a(() => agents.createRun(d)), main: () => a(() => agents.main()), projects: () => a(() => agents.projects()), schedules: () => a(() => agents.schedules()),
    claimSchedule: (id, n) => a(() => agents.claimSchedule(id, n)), chatCreate: (title) => a(() => chats.create({ title })), chatSave: (id, b, e) => a(() => chats.save(id, b, e)),
    projectUpdate: (id, md, run) => a(() => agents.projectUpdate(id, md, run)),
    contextPack: id => a(() => agents.contextPack(id)),
    chatLoad: (id) => a(() => chats.load(id)),
  };
}

it("persists one decision between two same-named projects and resumes the approved operation once", async () => {
  const mac = new MemoryPersistence(), phone = new MemoryPersistence();
  let clock = Date.UTC(2026, 11, 20, 11);
  const open = (node: string) => {
    const store = new WorkspaceStore({ node, persistence: node === "mac" ? mac : phone, now: () => fromMs(clock += 10) });
    const agents = new AgentStore(store, () => clock);
    const inbox = new InboxStore(store, agents, () => clock);
    const decisions = () => {
      inbox.sync();
      return domain.queryInbox(domain.inboxItems(store, clock)).items.filter(item => item.decision?.pending);
    };
    return { agents, store, decisions };
  };
  const first = open("mac");
  const p = first.agents.createProject("Atlas", { createLead: true });
  const q = first.agents.createProject("Atlas", { createLead: true });
  const turn = first.agents.say("Check both projects");
  first.agents.updateRun(turn.id, { status: "running" });
  startBackgroundTask(first.store, turn.id, { project_id: p.id, task: "Prepare the draft" });
  startBackgroundTask(first.store, turn.id, { project_id: q.id, task: "Check the schedule" });
  first.agents.updateRun(turn.id, { status: "done", result: "Checking both." });
  const runs = first.agents.runs().filter(r => r.data.parentID === turn.id);
  expect(runs).toHaveLength(2);
  const draft = runs.find(r => r.data.projectID === p.id)!;
  const late = runs.find(r => r.data.projectID === q.id)!;
  expect(draft.data.agentID).toBe(p.data.lead!.agentID);
  expect(late.data.agentID).toBe(q.data.lead!.agentID);
  const before = new AgentRunner({
    backend: backend(first.agents, first.store), owner: "mac", now: () => clock,
    engine: ({ policy }) => new ScriptedEngine({ tools: new WorkspaceTools(first.store), policy,
      script: [{ tool: "create_page", input: { title: "Reviewed draft" } }, { text: "Draft filed." }] }),
  });
  void before.start(draft.id);
  await vi.waitFor(() => expect(first.agents.run(draft.id)?.data.approval?.name).toBe("create_page"));
  const approval = first.agents.run(draft.id)!.data.approval!;
  // While the first project waits, stop the other one and retry exactly that run.
  expect(first.agents.stopRun(late.id)?.data.status).toBe("cancelled");
  const stopped = first.store.allRecords();
  expect(first.agents.restartRun(late.id, 0).id).toBe(late.id);
  expect(() => first.agents.restartRun(late.id, 0)).toThrow(/changed/);
  const schedule = new ScriptedEngine({ script: [{ text: "Schedule checked." }] });
  const retry = new AgentRunner({ backend: backend(first.agents, first.store), now: () => clock, engine: () => schedule });
  await retry.start(late.id);
  await retry.shutdown();
  expect(schedule.requests).toHaveLength(1);
  expect(first.agents.run(late.id)?.data).toMatchObject({ status: "done", retryCount: 1, result: "Schedule checked." });
  expect(first.decisions().map(i => i.id)).toEqual(["approval:" + draft.id + ":" + approval.callID]);
  const synced = first.store.allRecords();
  await before.shutdown();
  clock += 900000;
  const next = open("phone");
  next.store.applyRemote(synced);
  expect(next.decisions().map(i => i.id)).toEqual(["approval:" + draft.id + ":" + approval.callID]);
  const tools = new WorkspaceTools(next.store);
  const runner = new AgentRunner({
    backend: backend(next.agents, next.store), owner: "phone", now: () => clock,
    engine: ({ policy }) => new ScriptedEngine({ tools, policy,
      script: [{ tool: "create_page", input: { title: "Reviewed draft" } }, { text: "Draft filed." }] }),
  });
  await runner.tick();
  expect(runner.pendingApprovals).toHaveLength(1);
  expect(await runner.approve(draft.id, approval.callID, true)).toBe(true);
  expect(await runner.approve(draft.id, approval.callID, true)).toBe(false);
  await vi.waitFor(() => expect(next.agents.run(draft.id)?.data.status).toBe("done"));
  expect(next.decisions()).toHaveLength(0);
  expect([...next.store.blocks.values()].filter(b => b.type === "page" && plainText(b.text) === "Reviewed draft")).toHaveLength(1);
  const back = open("mac");
  back.store.applyRemote(next.store.allRecords());
  back.store.applyRemote(synced); // old delivery must not revive the question
  back.store.applyRemote(stopped); // nor roll the second project back to cancelled
  const entries = conversationEntries(back.agents.runs()).filter(e => e.kind === "background");
  expect(entries).toHaveLength(2);
  expect(entries.map(e => [e.run.data.projectID, e.run.data.result])).toEqual(expect.arrayContaining([
    [p.id, "Draft filed."], [q.id, "Schedule checked."],
  ]));
  expect(back.decisions()).toHaveLength(0);
  const target = { ...p.data.lead!, replyTo: draft.id }, id = crypto.randomUUID();
  const ask = (agents: AgentStore) => agents.messageProject(p.id, "Und warum?", target, false, id);
  expect(ask(back.agents).data.parentID).toBe(draft.id);
  const again = open("mac");
  const reply = ask(again.agents);
  const reason = new ScriptedEngine({ script: [{ text: "Because the draft was reviewed." }] });
  const reader = new AgentRunner({ backend: backend(again.agents, again.store), now: () => clock, engine: () => reason });
  await reader.start(reply.id);
  await reader.shutdown();
  expect(reason.requests).toHaveLength(1);
  expect(reason.requests[0]?.system).toContain("Draft filed.");
  expect(reason.requests[0]?.system).not.toContain("Schedule checked.");
  expect(again.agents.runs().filter(r => r.data.parentID === draft.id)).toHaveLength(1);
  expect(again.agents.run(id)?.data.result).toBe("Because the draft was reviewed.");
  expect(open("mac").decisions()).toHaveLength(0);
  await runner.shutdown();
});

it("keeps a direct project reply and its follow-up beyond the activity preview across a restart", async () => {
  const persistence = new MemoryPersistence();
  const store = new WorkspaceStore({ node: "mac", persistence });
  const agents = new AgentStore(store);
  const project = agents.createProject("Atlas", { createLead: true });
  const answer = "Findings. ".repeat(50) + "Final recommendation.";
  const engine = new ScriptedEngine({ script: [{ text: answer }] });
  const runner = new AgentRunner({ backend: backend(agents, store), engine: () => engine });
  const question = agents.messageProject(project.id, "Review the figures", project.data.lead!);
  await runner.start(question.id);
  const follow = agents.followUp(question.id, "Und warum?");
  await runner.start(follow.id);
  await runner.shutdown();

  const reopened = new AgentStore(new WorkspaceStore({ node: "mac", persistence }));
  expect(reopened.tasks()).toHaveLength(0);
  expect(reopened.runs()).toHaveLength(2);
  for (const { id } of [question, follow]) {
    expect(reopened.run(id)?.data).toMatchObject({ status: "done", projectID: project.id, result: answer });
  }
  expect(reopened.run(follow.id)?.data.parentID).toBe(question.id);
  expect(engine.requests[1]!.prompt).toContain(answer);
});

it.each(["cancel", "retry", "done", "unchanged"])("late approval status after %s affects only its own attempt", async state => {
  const store = new WorkspaceStore({ node: "mac", persistence: new MemoryPersistence() });
  const agents = new AgentStore(store);
  const project = agents.createProject("Atlas", { createLead: true });
  const run = agents.messageProject(project.id, "Prepare a draft", project.data.lead!);
  const resume = { callID: "one", name: "create_page", arguments: { title: "Reviewed draft" }, ok: true };
  agents.updateRun(run.id, { resume });
  const engine = vi.fn();
  const runner = new AgentRunner({
    backend: backend(agents, store), engine,
    reserve: async () => {
      // A newer state reaches this device before the old reservation response.
      if (state === "done") agents.updateRun(run.id, { status: "done", result: "Draft filed.", resume: null });
      if (state === "cancel" || state === "retry") agents.stopRun(run.id);
      if (state === "retry") agents.restartRun(run.id, 0);
      return "uncertain";
    },
  });
  await runner.start(run.id);
  expect(engine).not.toHaveBeenCalled();
  expect(agents.runs()).toHaveLength(1);
  const data = agents.run(run.id)!.data;
  expect(data.resume).toBeUndefined();
  if (state === "done") expect(data).toMatchObject({ status: "done", result: "Draft filed." });
  if (state === "cancel") expect(data.status).toBe("cancelled");
  if (state === "retry") expect(data).toMatchObject({ status: "queued", retryCount: 1 });
  if (state === "unchanged") expect(data).toMatchObject({ status: "failed", result: expect.stringContaining("no confirmed result") });
});

it("shows project progress before completion, then stops the same run and resumes it once", async () => {
  const store = new WorkspaceStore({ node: "mac", persistence: new MemoryPersistence() });
  const agents = new AgentStore(store);
  const project = agents.createProject("Atlas", { createLead: true });
  const run = agents.messageProject(project.id, "Review the figures", project.data.lead!);
  const paused = new ScriptedEngine({ script: [{ text: "First section checked." }, { hold: true }] });
  const before = new AgentRunner({ backend: backend(agents, store), engine: () => paused });
  const work = before.start(run.id);
  try {
    await vi.waitFor(() => {
      const current = agents.run(run.id)!.data;
      expect(current.status).toBe("running");
      expect(new ChatStore(store).load(current.chatID!)).toContainEqual(expect.objectContaining({ type: "text", text: "First section checked." }));
    });
  } finally {
    agents.stopRun(run.id);
    before.cancel(run.id);
    await work;
  }
  expect(agents.run(run.id)?.data.status).toBe("cancelled");
  agents.restartRun(run.id, 0);
  expect(() => agents.restartRun(run.id, 0)).toThrow(/changed/);
  const engine = new ScriptedEngine({ script: [{ text: "Everything checked." }] });
  const after = new AgentRunner({ backend: backend(agents, store), engine: () => engine });
  await Promise.all([after.start(run.id), after.start(run.id)]);
  expect(engine.requests).toHaveLength(1);
  expect(agents.runs()).toHaveLength(1);
  expect(agents.run(run.id)?.data).toMatchObject({ status: "done", retryCount: 1, result: "Everything checked." });
});
