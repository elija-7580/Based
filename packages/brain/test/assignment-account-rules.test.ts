// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { expect, test } from "vitest";
import { AgentStore } from "../src/index.js";

test("one-off account choices preserve the origin of direct and squad assignments", () => {
  const store = new WorkspaceStore({ node: "test", persistence: new MemoryPersistence() });
  const agents = new AgentStore(store);
  const defaults = { model: "claude/default", account: "11111111-2222-4333-8444-555555555555" };
  const selection = { model: "chatgpt/task", account: "22222222-3333-4444-8555-666666666666" };
  const lead = agents.createAgent({ name: "Writer", ...defaults });
  const squad = agents.createSquad({ name: "Review", leaderID: lead.id, memberIDs: [] });
  for (const to of [{ agentID: lead.id }, { squadID: squad.id }]) {
    const run = agents.assign(to, "Review the external request", { selection, foreign: true });
    expect(run.data).toMatchObject({ agentID: lead.id, ...selection, foreign: true });
    const next = agents.assign(to, "Start a separate task");
    expect(next.data).toMatchObject(defaults);
    expect(next.data.foreign).toBeUndefined();
  }
});
