// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { attachSearchIndex, createPage, trashPages } from "@based/core";
import { expect, it } from "vitest";
import { AgentBrain, AgentStore, BrainTools, LocalSemanticIndex, Recall, RelationGraph, WorkspaceTools } from "../src/index.js";
import { memoryStore } from "./helpers.js";

const WARNING = "Check the scope before acting";
interface MemoryList { memories: { id: string; fact: string; check_scope_with?: string[] }[] }

function setup() {
  const store = memoryStore(), brain = new AgentBrain(store);
  const { index } = attachSearchIndex(store), { graph } = RelationGraph.attach(store);
  const recall = new Recall(store, brain, { search: () => index, graph: () => graph });
  const source = createPage(store, { title: "Shipping notes" });
  const friday = brain.saveOwn({ title: "Delivery day", kind: "Decision", body: "Deliver on Friday.\n\nSource: [Shipping notes](based://page/" + source + ")" }).id;
  const monday = brain.saveOwn({ title: "Delivery day", kind: "Decision", body: "Deliver on Monday." }).id;
  /** What the main conversation, a project agent and an external app read. */
  const views = async () => {
    const list = JSON.parse(new WorkspaceTools(store).callSync("about_me", { view: "memories" }).text) as MemoryList;
    return {
      recalled: Recall.format(await recall.run("delivery day")),
      agent: (await new BrainTools(store, brain, () => new LocalSemanticIndex()).call("recall_memories", { query: "delivery day" })).text,
      list: list.memories,
    };
  };
  return { store, brain, source, friday, monday, views };
}

it("shows a contradicting decision next to each entry in every view", async () => {
  const { friday, monday, views } = setup();
  const { recalled, agent, list } = await views();
  for (const text of [recalled, agent]) {
    expect(text).toContain("Friday");
    expect(text).toContain("Monday");
    expect(text).toContain(WARNING);
    expect(text).toContain("The newer date alone does not settle it.");
  }
  expect(list.find(m => m.id === friday)!.check_scope_with).toEqual([monday]);
  expect(list.find(m => m.id === monday)!.check_scope_with).toEqual([friday]);
});

it.each(["denied", "trashed"])("removes the fact and the hint everywhere once its source is %s", async how => {
  const { store, source, monday, views } = setup();
  if (how === "trashed") trashPages(store, [source]);
  else new AgentStore(store).saveMain(d => { d.permissions.rules = "deny based.read_page(" + source + ")"; });
  const { recalled, agent, list } = await views();
  for (const text of [recalled, agent]) {
    expect(text).toContain("Monday");
    expect(text).not.toContain("Deliver on Friday");
    expect(text).not.toContain(WARNING);
  }
  expect(list.map(m => m.id)).toEqual([monday]);
  expect(list[0]!.check_scope_with).toBeUndefined();
});

it("stops asking once the user replaced the earlier decision", async () => {
  const { brain, friday, monday, views } = setup();
  const next = brain.saveOwn({ title: "Delivery day for spare parts", kind: "Decision", body: "Deliver on Friday.", replaces: friday }).id;
  const { recalled, list } = await views();
  expect(recalled).not.toContain(WARNING);
  expect(list.map(m => m.id).sort()).toEqual([monday, next].sort());
  expect(list.every(m => m.check_scope_with === undefined)).toBe(true);
});
