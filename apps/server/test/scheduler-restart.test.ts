// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { said } from "@based/brain";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentStore, fromMs, ScriptedEngine } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { openWorkspace } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { expect, it, onTestFinished, vi } from "vitest";
import { APP_GRACE_SECONDS } from "../src/home-tasks.js";
import { RunOwners } from "../src/run-owners.js";
import { Scheduler } from "../src/scheduler.js";

it.each([false, true])("recovers both project queues after a second restart before the first tick (properties: %s)", async (propertyRecords) => {
  const dir = mkdtempSync(join(tmpdir(), "based-restart-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "server.sqlite");
  let time = Date.UTC(2026, 11, 28);
  const now = () => time;
  const calls: string[] = [];
  const open = () => {
    const db = openNodeDatabase(file);
    const { store } = openWorkspace(db, { node: "server", propertyRecords, now: () => fromMs(time) });
    expect(store.propertyRecords).toBe(propertyRecords);
    const owners = new RunOwners(db, now);
    const agents = new AgentStore(store, now);
    const scheduler = new Scheduler(store, {
      now, owner: owners.owner, deadOwner: owners.dead, intervalMs: 3_600_000,
      engine: ({ runID, agentID, project, task }) => new ScriptedEngine({
        script: () => {
          calls.push(String(runID));
          return [{ text: [agentID, project?.goal, task].join("/") }];
        },
      }),
    });
    return { agents, scheduler, owner: owners.owner, close: async () => { await scheduler.stop(); db.close(); } };
  };

  let s = open();
  try {
    // The original process has been up for two days, but its leases are brand new.
    time += 48 * 3_600_000;
    const projects = ["alpha", "beta"].map(goal => s.agents.createProject("Site", { createLead: true, goal }));
    const submit = (n: number) => {
      const project = projects[n % 2]!;
      const lead = project.data.lead!;
      const task = "Brief " + n;
      const { id } = s.agents.messageProject(project.id, said(task), lead);
      return { id, projectID: project.id, result: [lead.agentID, project.data.goal, task].join("/") };
    };
    const jobs = Array.from({ length: 10 }, (_, n) => submit(n));
    await s.scheduler.runner!.start(jobs[0]!.id);
    expect(s.agents.claimRun(jobs[1]!.id, s.owner)).toBe(true);
    // Two negative controls. Neither an uncertain write nor another server's active lease may be retried.
    const uncertain = submit(10), foreign = submit(11);
    expect(s.agents.claimRun(uncertain.id, s.owner)).toBe(true);
    s.agents.updateRun(uncertain.id, { writeAttempt: "create_page" });
    expect(s.agents.claimRun(foreign.id, "server:elsewhere")).toBe(true);
    await s.close();
    s = open();
    await s.close(); // Exits before the scheduler has a chance to recover the first process.
    s = open();
    s.scheduler.start();
    await vi.waitFor(() => expect(s.agents.run(uncertain.id)?.data.status).toBe("failed"), { timeout: 3000 });
    await vi.waitFor(() => expect(s.agents.runs().filter(r => r.data.status === "done")).toHaveLength(10), { timeout: 3000 });
    await s.close();
    s = open();
    await s.scheduler.cycle();
    for (const { id, projectID, result } of jobs) expect(s.agents.run(id)?.data).toMatchObject({ status: "done", projectID, result });
    expect(s.agents.run(jobs[1]!.id)?.data.autoRetries).toBe(1);
    expect(s.agents.run(uncertain.id)?.data).toMatchObject({ status: "failed", result: expect.stringMatching(/interrupted/i) });
    expect(s.agents.run(foreign.id)?.data).toMatchObject({ status: "running", lease: { owner: "server:elsewhere" } });
    expect([...calls].sort()).toEqual(jobs.map(j => j.id).sort());
  } finally { await s.close(); }
});

it("leaves an unattended Home request for the next process if model discovery returns after shutdown", async () => {
  let time = Date.UTC(2026, 11, 29);
  const store = new WorkspaceStore({ node: "server", persistence: new MemoryPersistence(), now: () => fromMs(time) });
  const agents = new AgentStore(store, () => time);
  const { id } = agents.createTask("Compare the offers");
  time += (APP_GRACE_SECONDS + 1) * 1000;
  let ready!: (value: boolean) => void;
  const modelReady = vi.fn(() => new Promise<boolean>(resolve => { ready = resolve; }));
  const engine = new ScriptedEngine({ script: [{ text: "Offer A costs less." }] });
  const options = { now: () => time, engine: () => engine };
  const old = new Scheduler(store, { ...options, modelReady });
  const tick = vi.spyOn(old.runner!, "tick");
  const pending = old.cycle();
  expect(modelReady).toHaveBeenCalledOnce();
  await old.stop();
  ready(true);
  await pending;
  expect(await old.cycle()).toBe(0);
  expect(tick).not.toHaveBeenCalled();
  expect(agents.task(id).data.state).toBe("received");
  expect(agents.task(id).data.delegatedRunIDs).toBeUndefined();
  const next = new Scheduler(store, { ...options, modelReady: async () => true });
  try {
    await next.cycle();
    await vi.waitFor(() => expect(agents.task(id).data.result).toContain("Offer A costs less."));
    expect(agents.task(id).data.delegatedRunIDs).toHaveLength(1);
    expect(engine.requests).toHaveLength(1);
  } finally { await next.stop(); }
});
