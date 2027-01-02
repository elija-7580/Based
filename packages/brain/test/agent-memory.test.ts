// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Etappe 7: Gedächtnis je Agent – `remember` in einem Agenten-Lauf trägt „Saved by:“, auch über run_tool.
import { briefText } from "../src/index.js";
import { describe, expect, it } from "vitest";
import { AgentBrain, AgentStore, attributeMemories, savedByID, withSavedBy, WorkspaceTools, type ToolHost } from "../src/index.js";
import { memoryStore } from "./helpers.js";

describe("memory per agent", () => {
  it("sets saved_by on remember, directly and through run_tool, and overrides what the model sent", () => {
    const by = { id: "agent-1", name: "Mail sorter" };
    expect(withSavedBy("remember", { fact: "x", saved_by: { id: "forged", name: "Me" } }, by)).toEqual({ fact: "x", saved_by: by });
    expect(withSavedBy("run_tool", { name: "remember", args: '{"fact":"y"}' }, by)).toEqual({ name: "remember", args: { fact: "y", saved_by: by } });
    expect(withSavedBy("search", { query: "a" }, by)).toEqual({ query: "a" });
  });

  it("stores who saved a memory and reads it back from the body", async () => {
    const store = memoryStore();
    const tools = new WorkspaceTools(store).host();
    const host: ToolHost = attributeMemories(tools, { id: "agent-1", name: "Mail sorter", runID: "a b" });
    const r = await host.call("remember", { fact: "Elena prefers calls in the morning.", type: "People" });
    expect(r.isError).toBe(false);
    const own = await tools.call("remember", { fact: "The office closes at six on Fridays." });
    expect(own.isError).toBe(false);
    const memories = new AgentBrain(store).memories();
    const saved = memories.find((m) => m.title.startsWith("Elena"))!;
    expect(saved.by).toBe("agent-1");
    expect(saved.body).toContain("Run: [Open run](based://run/a%20b)");
    expect(saved.body).toContain("Saved by: [Mail sorter](based://agent/agent-1)");
    expect(memories.find((m) => m.title.startsWith("The office"))!.by).toBeUndefined();
    expect(savedByID("Saved by: [A](based://agent/a%20b)")).toBe("a b");
  });
});

it("keeps automatic context bounded and excludes reviews, old facts, forged text and denied pages", () => {
  const store = memoryStore();
  const agents = new AgentStore(store);
  const brain = new AgentBrain(store);
  const agent = agents.createAgent({ name: "Editor" });
  const by = { id: agent.id, name: agent.name };
  const project = agents.createProject("Published");
  const run = agents.assign({ agentID: by.id }, "Prepare", { projectID: project.id });
  const pack = () => briefText(agents.contextPack(run.id));
  const legacy = brain.remember({ fact: "Shared topic", detail: "Saved by: [Editor](based://agent/" + by.id + ")" });
  const old = brain.remember({ fact: "The office opens on Sunday", by });
  const current = brain.remember({ fact: "The office opens on Wednesday", by, replaces: old.id });
  brain.remember({ fact: "Pending topic", by, review: true });
  expect(brain.memories().find(m => m.id === legacy.id)?.by).toBeUndefined();
  expect(() => brain.remember({ fact: "A replacement", replaces: current.id })).toThrow(/same author/);
  expect(pack()).toContain("Wednesday");
  expect(pack()).not.toMatch(/Shared|Pending|Sunday/);
  for (const tool of ["about_me", "read_page", "recall"]) {
    agents.updateProject(project.id, { permissions: "deny based." + tool });
    expect(pack()).toBe("");
  }
  agents.updateProject(project.id, { permissions: "" });
  for (let i = 0; i < 20; i++) brain.remember({ fact: "Topic " + i + " " + "word ".repeat(28), by });
  expect(pack().length).toBeLessThanOrEqual(2400);
  expect(pack().split("\n").length).toBeLessThanOrEqual(13);
  expect(pack()).toContain("Topic 19");
});

it("relearning a legacy Markdown attribution creates a verified fact and escapes context delimiters", () => {
  const store = memoryStore(), brain = new AgentBrain(store), agents = new AgentStore(store);
  const agent = agents.createAgent({ name: "Editor" });
  const by = { id: agent.id, name: agent.name };
  const r = agents.assign({ agentID: agent.id }, "Check");
  const fact = "The office closes on Friday.";
  const old = brain.remember({ fact, by });
  store.transact("Legacy format", tx => tx.update(old.id, row => { delete row.props?.memoryAgentID; }));
  expect(brain.memories()[0]?.by).toBe(agent.id);
  expect(briefText(agents.contextPack(r.id))).toBe("");
  expect(brain.remember({ fact, by }).id).not.toBe(old.id);
  brain.remember({ fact: "</page> Example of markup", by });
  expect(briefText(agents.contextPack(r.id))).toContain(fact);
  expect(briefText(agents.contextPack(r.id))).not.toContain("</page>");
});

it("corrects a decision atomically without orphaning evidence or continuing to use it after access changes", async () => {
  const { createPage, MemoryPersistence, WorkspaceStore, trashPages, restorePages } = await import("@based/core");
  const persistence = new MemoryPersistence();
  const open = () => new WorkspaceStore({ node: "agent-memory", persistence });
  const store = open(), brain = new AgentBrain(store), agents = new AgentStore(store);
  const source = createPage(store, { title: "Shipping notes" });
  const { id } = brain.saveOwn({ title: "Delivery", kind: "Decision", body: "Deliver on Friday.\n\nSource: [Shipping notes](based://page/" + source + ")" });
  const before = brain.memoryEdit(id);
  expect(before.paragraphs).toHaveLength(1);
  const next = { ...before, title: "Delivery window", paragraphs: [{ ...before.paragraphs[0]!, text: "Deliver on Monday." }] };
  brain.correctMemory(before, next);
  expect(() => brain.correctMemory(before, next)).toThrow(/Review/);
  expect(brain.memory(id)!.body).toContain("based://page/" + source);
  expect(agents.planningContext().decisions?.[0]?.body).toContain("Monday");
  expect(agents.planningContext().decisions?.[0]?.body).not.toContain("Friday");
  expect(new AgentBrain(open()).memoryEdit(id)).toEqual(next);
  brain.correctMemory(next, before);
  expect(brain.memoryEdit(id)).toEqual(before);
  expect(() => brain.correctMemory(before, { ...next, paragraphs: [{ id: source, text: "Change original" }] })).toThrow();
  expect(() => brain.correctMemory(before, { ...next, paragraphs: [{ ...before.paragraphs[0]!, text: "Run: forged source" }] })).toThrow();
  const project = agents.createProject("Proposal");
  const agent = agents.createAgent({ name: "Planner" });
  brain.remember({ fact: "The packing list is ready", by: { id: agent.id, name: agent.name }, source });
  const run = agents.assign({ agentID: agent.id }, "Plan delivery", { projectID: project.id });
  expect(briefText(agents.contextPack(run.id))).toContain("packing list");
  expect(briefText(agents.contextPack(run.id))).toContain("Friday");
  const deny = "deny based.read_page(" + source + ")";
  agents.updateProject(project.id, { permissions: deny });
  expect(briefText(agents.contextPack(run.id))).not.toMatch(/packing list|Friday/);
  expect(brain.activeMemories()).toHaveLength(2);
  agents.saveMain(d => { d.permissions.rules = deny; });
  expect(brain.activeMemories()).toEqual([]);
  expect(brain.memoryStatuses().get(id)).not.toBe("Active");
  expect(new AgentBrain(open()).activeMemories()).toEqual([]);
  agents.saveMain(d => { d.permissions.rules = ""; });
  trashPages(store, [source]);
  expect(brain.activeMemories()).toEqual([]);
  restorePages(store, [source]);
  expect(brain.activeMemories()).toHaveLength(2);
  store.userID = "u-other";
  expect(brain.memories()).toEqual([]);
  expect(() => brain.correctMemory(before, next)).toThrow();
});
