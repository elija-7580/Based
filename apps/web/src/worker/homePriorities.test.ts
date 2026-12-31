// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { createTask, fromMs, type AgentSnapshot } from "@based/brain";
import { confirmDeadline, type PersonalPriorities } from "@based/brain/home";
import { createTaskTracker, MemoryPersistence, WorkspaceStore } from "@based/core";
import { expect, it } from "vitest";
import { AgentHost } from "./agents.js";
import { StoreClient } from "./client.js";

it("reads the current task and briefing in Home without starting another run or scheduling a write", async () => {
  const nowMs = +new Date(2026, 11, 31, 12);
  const store = new WorkspaceStore({ node: "home", persistence: new MemoryPersistence(), now: () => fromMs(nowMs) });
  createTaskTracker(store, { parent: "w", workspace: true });
  const host = new AgentHost(store);
  const client = new StoreClient({ addEventListener: () => {}, removeEventListener: () => {}, postMessage: () => {} });
  try {
    const task = createTask(store, { title: "Review" });
    if (!task.ok) throw new Error(task.message);
    const { id } = host.agents.say("Daily briefing");
    const briefing = { atMs: nowMs, attention: [], cursors: [] };
    host.agents.updateRun(id, { status: "done", result: "Review today", briefing });
    confirmDeadline(store, { taskRowID: task.rowID, day: "2026-12-31", expectedDay: null, runID: id });
    const revision = store.revision;
    const read = { op: "homePriorities", personal: [], nowMs } as const;
    const result = host.handle(read) as PersonalPriorities;
    expect(result.open).toEqual([]);
    expect(result.due).toMatchObject([{ rowID: task.rowID, priority: { sources: [{ id, kind: "chat" }] } }]);
    expect((host.handle({ op: "snapshot" }) as AgentSnapshot).runs).toMatchObject([{ id, data: { briefing, result: "Review today" } }]);
    expect(store.revision).toBe(revision);
    const pending = client.agents(read).catch(() => undefined);
    expect(client.unsavedWrites).toBe(0);
    client.dispose();
    await pending;
  } finally { client.dispose(); host.dispose(); }
});
