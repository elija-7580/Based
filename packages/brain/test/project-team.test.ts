// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { briefText } from "../src/index.js";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { expect, it, vi } from "vitest";
import {
  AgentRunner, AgentStore, ChatStore, conversationParts, ModelEngine, ScriptedEngine, teamProgress, WorkspaceTools,
  type AgentRunnerOptions, type ChatRequest, type ScriptStep,
} from "../src/index.js";
import { ScriptedProvider } from "./helpers.js";

function setup() {
  const store = new WorkspaceStore({ node: "team", persistence: new MemoryPersistence() });
  const agents = new AgentStore(store);
  const project = agents.createProject("Demo", { createLead: true, goal: "Use metric units" });
  const members = ["Editor", "Reviewer"].map(name => agents.createAgent({ name }).id);
  const squad = agents.createSquad({ name: "Team", leaderID: project.data.lead!.agentID, memberIDs: members });
  const target = { ...project.data.lead!, squadID: squad.id };
  agents.updateProject(project.id, { lead: target });
  const lead = agents.messageProject(project.id, "Prepare two reports", target);
  expect(agents.claimRun(lead.id, "owner")).toBe(true);
  const tools = new WorkspaceTools(store, { groups: ["team", "pages"] }).host(lead.id);
  const delegate = (task: string, agent = "Editor", depends_on: string[] = []) =>
    tools.call("delegate_task", { agent, task, depends_on });
  const part = (title: string) => agents.runs().find(r => r.data.title === title)!;
  const progress = (s = agents) => teamProgress(s.run(lead.id)!, conversationParts(s.runs()).get(lead.id) ?? []);
  const finish = () => agents.updateRun(lead.id, { status: "done", result: "Assigned both parts.", lease: null });
  const ask = (s = agents) => s.messageProject(project.id, "Which evidence?", { ...target, replyTo: lead.id });
  return { store, agents, project, squad, target, lead, delegate, part, progress, finish, ask };
}

function runner(s: AgentStore, engine: AgentRunnerOptions["engine"]) {
  const chats = new ChatStore(s.store);
  return new AgentRunner({ engine, concurrency: 2, backend: {
    runs: async () => s.runs(), run: async id => s.run(id),
    claimRun: async (id, owner) => s.claimRun(id, owner), updateRun: async (id, patch) => s.updateRun(id, patch),
    createRun: async data => s.createRun(data), main: async () => s.main(), agents: async () => s.agents(),
    projects: async () => s.projects(), schedules: async () => [], claimSchedule: async () => false,
    chatCreate: async title => chats.create({ title }), chatSave: async (id, start, events) => chats.save(id, start, events),
    chatLoad: async id => chats.load(id), contextPack: async id => s.contextPack(id),
  } });
}

const a = "Changes in map.ts · zoom restored. Check map.test passed. Open: keyboard.";
const b = "Review of labels.csv · 17 entries checked. Open: Italian.";

it("runs independent parts concurrently, feeds both results to the dependent step and answers at the same lead", async () => {
  const t = setup();
  const given = await Promise.all([t.delegate("Map"), t.delegate("Labels", "Reviewer")]);
  expect(given.every(r => !r.isError)).toBe(true);
  const map = t.part("Map"), labels = t.part("Labels");
  expect(t.agents.run(t.lead.id)?.data.squadPartIDs?.sort()).toEqual([map.id, labels.id].sort());
  expect((await t.delegate("Summary", "Reviewer", [map.id, labels.id])).isError).toBe(false);
  const summary = t.part("Summary");
  expect((await t.delegate("Summary", "Reviewer", [labels.id, map.id])).text).toContain(summary.id);
  expect((await t.delegate("Summary", "Reviewer", [map.id])).isError).toBe(true);
  expect(t.agents.runs()).toHaveLength(4);
  t.finish();

  const done = new Map<string, () => void>();
  const requests = new Map<string, ChatRequest>();
  const r = runner(t.agents, ({ runID }) => ({
    label: "Local",
    async *run(request) {
      requests.set(runID!, request);
      if (runID === map.id || runID === labels.id) await new Promise<void>(resolve => done.set(runID!, resolve));
      yield { type: "text", text: runID === map.id ? a : runID === labels.id ? b : "Compared both sources." };
    },
  }));
  try {
    await r.tick(false);
    await vi.waitFor(() => expect([...done.keys()].sort()).toEqual([map.id, labels.id].sort()));
    expect(t.part("Summary").data.status).toBe("queued");
    done.get(labels.id)!();
    await vi.waitFor(() => expect(t.part("Labels").data.status).toBe("done"));
    await r.start(summary.id);
    expect(requests.has(summary.id)).toBe(false);
    expect(t.progress().result).toBeUndefined();
    expect(() => t.ask()).toThrow(/completed answer/);
    done.get(map.id)!();
    await vi.waitFor(() => expect(t.part("Map").data.status).toBe("done"));
    await r.start(summary.id);
    expect(t.progress().status).toBe("done");
    const reply = t.ask();
    expect(reply.data).toMatchObject({ parentID: t.lead.id, role: "advisor", foreign: true });
    await r.start(reply.id);
    for (const text of [a, b]) {
      expect(t.progress().result).toContain(text);
      expect(requests.get(summary.id)?.system).toContain(text);
      expect(requests.get(reply.id)?.system).toContain(text);
    }
    for (const id of [map.id, labels.id, summary.id]) expect(t.progress().result).toContain("based://run/" + id);
    expect(t.progress().parts).toHaveLength(3);
    expect(t.agents.runs()).toHaveLength(5);
  } finally {
    for (const resolve of done.values()) resolve();
    await r.shutdown();
  }
});

it("waits for declared run IDs and real evidence, including out-of-order sync, stale delivery and a long first answer", async () => {
  const t = setup();
  await t.delegate("Map");
  await t.delegate("Labels", "Reviewer");
  t.finish();
  const map = t.part("Map"), labels = t.part("Labels");
  t.agents.updateRun(map.id, { status: "done", result: "map.ts " + "x".repeat(9000) + a });
  t.agents.updateRun(labels.id, { status: "done", result: "Done" });
  const old = t.store.allRecords();
  const copy = new WorkspaceStore({ node: "copy", persistence: new MemoryPersistence() });
  const s = new AgentStore(copy);
  copy.applyRemote(old.filter(r => r.kind !== "block" || ![map.id, labels.id].includes(r.data.id)));
  expect(conversationParts(s.runs()).get(t.lead.id)).toEqual([]);
  expect(t.progress(s).status).toBe("running");
  expect(() => t.ask(s)).toThrow(/completed answer/);
  copy.applyRemote(old.filter(r => r.kind === "block" && r.data.id === map.id));
  expect(t.progress(s).result).toBeUndefined();
  copy.applyRemote(old);
  expect(t.progress(s).status).toBe("failed");
  expect(() => t.ask(s)).toThrow(/completed answer/);
  t.agents.updateRun(labels.id, { result: b });
  copy.applyRemote(t.store.allRecords());
  copy.applyRemote(old);
  const after = new AgentStore(new WorkspaceStore({ node: "restart", persistence: copy.persistence! }));
  expect(t.progress(after).status).toBe("done");
  const context = briefText(after.contextPack(t.ask(after).id));
  for (const item of [a, b, "Prepare two reports"]) expect(context).toContain(item);
  expect(context.length).toBeLessThan(8000);
  expect(t.progress(after).result?.split(b)).toHaveLength(2);
});

it("links a confirmed page and asks once for a missing finding before failing the empty part", async () => {
  const t = setup();
  await t.delegate("Map");
  await t.delegate("Labels", "Reviewer");
  t.finish();
  const map = t.part("Map"), labels = t.part("Labels");
  const empty = new ScriptedEngine({ script: [{ text: "Done." }] });
  const r = runner(t.agents, ({ runID, policy }) => runID === labels.id ? empty : new ScriptedEngine({
    policy, tools: new WorkspaceTools(t.store, { groups: ["pages"] }).host(runID),
    script: [{ tool: "create_page", input: { title: "Map", markdown: a } }, { text: a }],
  }));
  try {
    const pending = r.start(map.id);
    await vi.waitFor(() => expect(r.pendingApprovals).toHaveLength(1));
    expect(await r.approve(map.id, r.pendingApprovals[0]!.call.id, true)).toBe(true);
    await pending;
    const pages = [...t.store.rootIDs("page")];
    expect(pages).toHaveLength(1);
    const link = "based://page/" + pages[0];
    expect(t.part("Map").data.result).toContain(link);
    await r.start(labels.id);
    expect(empty.requests).toHaveLength(2);
    expect(t.part("Labels").data.status).toBe("failed");
    expect(t.progress().status).toBe("failed");
    expect(t.progress().result).toBeUndefined();
    expect(() => t.ask()).toThrow();
    t.agents.updateRun(labels.id, { status: "done", result: b });
    expect(t.progress().result).toContain(link);
    expect(briefText(t.agents.contextPack(t.ask().id))).toContain(link);
  } finally { await r.shutdown(); }
});

it("rejects foreign dependencies and never treats blocked or cancelled chains as complete", async () => {
  const t = setup();
  const other = t.agents.messageProject(t.project.id, "Unrelated", t.target);
  const outsider = t.agents.assign({ agentID: t.target.agentID }, "Private result", {
    parentID: other.id, squadID: t.squad.id, squadPart: true, projectID: t.project.id,
  });
  for (const id of [t.lead.id, other.id, outsider.id, "missing"]) {
    expect((await t.delegate("Bad", "Editor", [id])).isError).toBe(true);
  }
  await t.delegate("Map");
  const map = t.part("Map");
  await t.delegate("Review", "Reviewer", [map.id]);
  const review = t.part("Review");
  t.finish();
  for (const status of ["failed", "cancelled"] as const) {
    t.agents.updateRun(map.id, { status, result: "Partial" });
    expect(t.progress().status).toBe(status);
    expect(t.progress().result).toBeUndefined();
    expect(t.agents.claimRun(review.id, "worker")).toBe(false);
    expect(() => t.ask()).toThrow(/completed answer/);
  }
  t.agents.updateRun(map.id, { status: "done", result: "Done" });
  expect(t.progress().status).toBe("failed");
  expect(t.agents.claimRun(review.id, "worker")).toBe(false);
  t.agents.updateRun(map.id, { result: a });
  expect(t.agents.claimRun(review.id, "worker")).toBe(true);
  t.agents.updateRun(review.id, { status: "done", result: b });
  const lead = t.agents.run(t.lead.id)!;
  const spoof = { ...outsider, data: { ...outsider.data, parentID: lead.id, status: "done" as const, result: "Private" } };
  expect(teamProgress(lead, [...t.progress().parts, spoof]).result).not.toContain("Private");
});

it.each(["settled", "open", "tool", "cut short", "offline"] as const)("routes a clarification to the lead first, with no tool grant · %s", async outcome => {
  const t = setup();
  await t.delegate("Map");
  await t.delegate("Labels", "Reviewer");
  t.finish();
  const map = t.part("Map");
  t.agents.updateRun(t.part("Labels").id, { status: "done", result: b });
  const consulted: string[] = [];
  const calls: ChatRequest[] = [];
  const provider = new ScriptedProvider([{
    text: JSON.stringify(outcome === "open" ? { askUser: "Which length?" } : { answer: "Use meters" }),
    ...(outcome === "tool" && { calls: [{ id: "p", name: "create_page", arguments: { title: "Not approved" } }] }),
    ...(outcome === "cut short" && { stop: "length" }),
    ...(outcome === "offline" && { error: new Error("Offline") }),
    usage: { inputTokens: 25, outputTokens: 5 },
  }]);
  const engine: AgentRunnerOptions["engine"] = ({ agentID, runID, policy }) => {
    const tools = new WorkspaceTools(t.store, { groups: ["pages"] }).host(runID);
    if (!runID) {
      consulted.push(agentID!);
      return new ModelEngine({ provider, model: "m", policy, tools });
    }
    return new ScriptedEngine({ policy, tools, script(request): ScriptStep[] {
      calls.push(request);
      if (request.prompt === "Map") return [{ text: JSON.stringify({ questionForLead: "Which units?" }) }];
      return [{ text: a }];
    } });
  };
  const r = runner(t.agents, engine);
  await r.start(map.id);
  expect(consulted).toEqual([t.target.agentID]);
  expect(provider.seen).toHaveLength(1);
  expect(provider.seenOptions[0]!.tools).toEqual([]);
  const prompt = provider.seen[0]!.at(-1)?.content;
  expect(prompt).toContain("Use metric units");
  expect(prompt).toContain("Prepare two reports");
  expect(prompt).not.toContain(b);
  if (outcome !== "offline") expect(t.part("Map").data.usage).toMatchObject({ inputTokens: 25, outputTokens: 5 });
  expect(r.pendingApprovals).toEqual([]);
  await r.shutdown();
  if (outcome === "settled") {
    expect(calls.at(-1)?.prompt).toContain("Use meters");
    expect(t.part("Map").data.squadQuestion).toBeUndefined();
  } else {
    const part = t.part("Map"), q = part.data.squadQuestion!;
    expect(q.text).toBe(outcome === "open" ? "Which length?" : "Which units?");
    expect(part.data).toMatchObject({ status: "needsYou" });
    expect(part.data.lease).toBeUndefined();
    expect(part.data.approval).toBeUndefined();
    expect(t.progress().result).toBeUndefined();
    expect(() => t.ask()).toThrow();
    const s = new AgentStore(new WorkspaceStore({ node: "again", persistence: t.store.persistence! }));
    const next = runner(s, engine);
    await next.tick(false);
    expect(s.run(part.id)?.data.squadQuestion).toEqual(q);
    const answer = (id: string) => s.answerTeamQuestion(t.project.id, t.lead.id, part.id, id, "Use 15 meters");
    expect(() => answer("stale")).toThrow();
    expect(answer(q.id).data.status).toBe("queued");
    expect(() => answer(q.id)).toThrow();
    await next.start(part.id);
    await next.shutdown();
    expect(s.run(part.id)?.data.chatID).toBe(part.data.chatID);
    expect(s.run(part.id)?.data.status).toBe("done");
    expect(calls.at(-1)?.prompt).toContain("Use 15 meters");
    expect(t.progress(s).result).toContain(a);
  }
  expect(calls).toHaveLength(2);
  expect(calls.at(-1)?.prompt).toContain("never");
  expect(calls.at(-1)?.prompt).toContain("permission");
  expect(t.store.rootIDs("page")).toHaveLength(0);
});
