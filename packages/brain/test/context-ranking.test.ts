// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { briefText } from "../src/index.js";
import { expect, it, vi } from "vitest";
import { AgentBrain, AgentStore } from "../src/index.js";
import { memoryStore } from "./helpers.js";

function example() {
  const store = memoryStore(), agents = new AgentStore(store), brain = new AgentBrain(store);
  const by = agents.createAgent({ name: "Writer" });
  const project = agents.createProject("Garden");
  const run = agents.assign({ agentID: by.id }, "Pflanzen gießen", { projectID: project.id });
  const target = brain.remember({ fact: "Water the garden", by });
  for (let i = 0; i < 18; i++) brain.remember({ fact: "Budget " + i, by });
  return { agents, brain, project, run, target, by };
}

it("scopes before ranking, resolves only eligible facts and rechecks permissions after inference", async () => {
  const { agents, brain, project, run, target, by } = example();
  const foreign = brain.remember({ fact: "Other agent", by: agents.createAgent({ name: "Other" }) });
  const pending = brain.remember({ fact: "Pending", review: true, by });
  expect(briefText(agents.contextPack(run.id))).not.toContain("Water");
  const seen = vi.fn();
  const result = briefText(await agents.rankedContextPack(run.id, async (query, ids) => {
    seen(query, ids);
    return [foreign.id, pending.id, target.id];
  }));
  expect(seen.mock.calls[0]![0]).toContain("Pflanzen");
  expect(seen.mock.calls[0]![1].size).toBe(19);
  expect(result.split("\n")[1]).toContain("Water");
  expect(result).not.toMatch(/Other agent|Pending/);
  expect(result.split("\n")).toHaveLength(13);
  const denied = await agents.rankedContextPack(run.id, async () => {
    agents.updateProject(project.id, { permissions: "deny based.recall" });
    return [target.id];
  });
  expect(briefText(denied)).toBe("");
  const rank = vi.fn(async () => [target.id]);
  expect(briefText(await agents.rankedContextPack(run.id, rank))).toBe("");
  expect(rank).not.toHaveBeenCalled();
});

it("drops revoked facts, falls back on failure, and bounds a stalled index", async () => {
  const { agents, brain, run, target } = example();
  expect(briefText(await agents.rankedContextPack(run.id, async () => {
    brain.setMemoryStatus(target.id, "To review");
    return [target.id];
  }))).not.toContain("Water");
  const plain = agents.contextPack(run.id);
  expect(await agents.rankedContextPack(run.id, async () => { throw Error("offline"); })).toEqual(plain);
  vi.useFakeTimers();
  try {
    const pack = agents.rankedContextPack(run.id, () => new Promise(() => {}));
    await vi.advanceTimersByTimeAsync(1500);
    expect(await pack).toEqual(plain);
  } finally { vi.useRealTimers(); }
});
