// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { AgentStore } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { expect, it, vi } from "vitest";
import { Scheduler } from "../src/scheduler.js";

it.each(["project", "permissions", "connections", "main", "cancel", "deleteAgent"])("aborts an in-flight turn immediately on %s revocation", async reason => {
  const store = new WorkspaceStore({ node: "jobs", persistence: new MemoryPersistence() });
  const agents = new AgentStore(store);
  const agentID = agents.createAgent({ name: "Reader", connections: ["documents"] }).id;
  const projectID = agents.createProject("Review").id;
  const id = agents.createRun({ agentID, projectID, title: "Read", kind: "subagent", status: "queued" }).id;
  const started = vi.fn<(signal: AbortSignal) => void>();
  const scheduler = new Scheduler(store, { engine: () => ({
    label: "Local",
    async *run(_, signal) {
      started(signal);
      await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
      yield { type: "text", text: "Late response" };
    },
  }) });
  try {
    const finished = scheduler.runner!.start(id);
    await vi.waitFor(() => expect(started).toHaveBeenCalledOnce());
    const signal = started.mock.calls[0]![0];
    agents.updateProject(projectID, { goal: "Keep going" });
    agents.updateAgent(agentID, { name: "Reviewer" });
    expect(signal.aborted).toBe(false);
    if (reason === "project") agents.updateProject(projectID, { status: "paused" });
    if (reason === "permissions") agents.updateProject(projectID, { permissions: "mode plan" });
    if (reason === "connections") agents.updateAgent(agentID, { connections: [] });
    if (reason === "main") agents.saveMain(d => { d.permissions = { mode: "plan", rules: "" }; });
    if (reason === "deleteAgent") agents.deleteAgent(agentID);
    if (reason === "cancel") agents.updateRun(id, { status: "cancelled" });
    expect(signal.aborted).toBe(true);
    await finished;
    expect(agents.run(id)?.data.status).toBe("cancelled");
    expect(agents.run(id)?.data.result ?? "").not.toContain("Late response");
    expect(started).toHaveBeenCalledOnce();
  } finally { await scheduler.stop(); }
});
