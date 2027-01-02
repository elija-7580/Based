// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { AgentStore, briefText, type TextEmbedder } from "@based/brain";
import { expect, it } from "vitest";
import { BrainHost } from "./brain.js";

it("uses the session index for writing and local runs only while allowed", async () => {
  let now = 1, allowed = false, calls = 0;
  const store = new WorkspaceStore({ node: "test", now: () => ++now, persistence: new MemoryPersistence() });
  const model: TextEmbedder = { id: "test", async embed(texts) {
    calls++;
    return texts.map(t => Float32Array.from(/water|gießen/i.test(t) ? [1, 0] : [0, 1]));
  } };
  const host = new BrainHost(store, async () => model, () => allowed);
  const agents = new AgentStore(store);
  const by = agents.createAgent({ name: "Garden" });
  const query = "Pflanzen gießen";
  const run = agents.assign({ agentID: by.id }, query);
  const target = host.brain.remember({ fact: "Water the basil", by });
  for (let i = 0; i < 20; i++) host.brain.remember({ fact: "Budget " + i, by });
  const pack = async () => briefText(await agents.rankedContextPack(run.id, (q, ids) => host.rankFacts(q, ids)));
  const personal = () => host.handle({ op: "personal", query });
  expect(await personal()).not.toContain("Water");
  expect(await pack()).not.toContain("Water");
  expect(calls).toBe(0);
  allowed = true;
  expect(await personal()).toContain("Water");
  expect(await pack()).toContain("Water");
  allowed = false;
  await host.tools.memoryVectors.clear();
  expect(await personal()).not.toContain("Water");
  expect(await pack()).not.toContain("Water");
  allowed = true;
  host.brain.setMemoryStatus(target.id, "To review");
  expect(await personal()).not.toContain("Water");
  expect(await pack()).not.toContain("Water");
});

it("keeps denied chat memories available for owner corrections and out of both conversation prompts", async () => {
  const store = new WorkspaceStore({ node: "test", persistence: new MemoryPersistence() });
  const host = new BrainHost(store);
  host.brain.saveOwn({ title: "Delivery", kind: "Decision", body: "On Monday.\n\nChat: [Open chat](based://chat/proposal)" });
  const prompt = () => host.handle({ op: "chatContext", query: "When is delivery?" });
  expect(await prompt()).toContain("Monday");
  new AgentStore(store).saveMain(d => { d.permissions.rules = "deny based.read_chat(proposal)"; });
  expect(await prompt()).not.toContain("Monday");
  expect(await host.handle({ op: "memories", activeOnly: true })).toEqual([]);
  expect(await host.handle({ op: "memories" })).toMatchObject([{ title: "Delivery" }]);
});
