// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, it, vi } from "vitest";
import { AgentStore, MAIN_AGENT_ID, ScriptedEngine, WorkspaceTools } from "@based/brain";
import { openNodeDatabase } from "@based/sync/node";
import { OwnerDevices } from "../src/devices.js";
import { EffectLedger } from "../src/effect-ledger.js";
import { Scheduler } from "../src/scheduler.js";
import { SyncService } from "../src/sync.js";

it("keeps a synced approval and effect on the designated runner across restart", async ({ onTestFinished }) => {
  const make = (agentDeviceID: string) => {
    const db = openNodeDatabase(":memory:");
    new OwnerDevices(db);
    const service = new SyncService(db, { node: agentDeviceID, executesTasks: true, agentDeviceID });
    const agents = new AgentStore(service.store);
    const calls: string[] = [];
    const scheduler = () => new Scheduler(service.store, {
      deviceID: agentDeviceID, ledger: new EffectLedger(db),
      engine: ({ runID, policy }) => {
        calls.push(runID!);
        return new ScriptedEngine({ policy, tools: new WorkspaceTools(service.store), script: [
          { tool: "create_page", input: { title: "Pinned draft" } }, { text: "Created" },
        ] });
      },
    });
    onTestFinished(() => { service.close(); db.close(); });
    return { service, agents, scheduler, calls };
  };
  const mac = make("mac"), hub = make("hub");
  const server = hub.scheduler(), target = mac.scheduler();
  const { id } = hub.agents.assign({ agentID: MAIN_AGENT_ID }, "Draft", { deviceID: "mac" });
  const initial = hub.service.pull(0);
  await server.cycle();
  expect(hub.agents.run(id)?.data.status).toBe("queued");
  mac.service.push(initial);
  await target.cycle();
  await vi.waitFor(() => expect(mac.agents.run(id)?.data.status).toBe("needsYou"));
  target.stop();
  hub.service.push(mac.service.pull(0));
  await server.cycle();
  const approval = hub.agents.run(id)!.data.approval!;
  expect(approval.server).toBeTruthy();
  server.runner!.approve(id, approval.callID, true);
  await vi.waitFor(() => expect(hub.agents.run(id)?.data.status).toBe("queued"));
  await server.cycle();
  expect(hub.calls).toEqual([]);
  const answer = hub.service.pull(0);
  mac.service.push(answer);
  expect(mac.agents.run(id)?.data.resume?.server).toBe(approval.server);
  const restarted = mac.scheduler();
  await restarted.cycle();
  await vi.waitFor(() => expect(mac.agents.run(id)?.data.status).toBe("done"));
  hub.service.push(mac.service.pull(0));
  expect(hub.agents.run(id)?.data).toMatchObject({ status: "done", deviceID: "mac", result: "Created" });
  mac.service.push(initial);
  mac.service.push(answer);
  await restarted.cycle();
  expect(mac.agents.run(id)?.data.status).toBe("done");
  expect(mac.calls).toEqual([id, id]);
  expect([...mac.service.store.blocks.values()].filter(b => b.type === "page")).toHaveLength(1);
  restarted.stop();
  server.stop();
});

it("does not interrupt a foreign expired lease or starve unpinned work", async ({ onTestFinished }) => {
  const db = openNodeDatabase(":memory:");
  const service = new SyncService(db);
  onTestFinished(() => { service.close(); db.close(); });
  const a = new AgentStore(service.store, Date.now, "mac");
  const opts = { deviceID: "mac" };
  const target = { agentID: MAIN_AGENT_ID };
  const pinned = a.assign(target, "Expired", opts);
  a.claimRun(pinned.id, "server:old", -1);
  const calls: string[] = [];
  const other = new Scheduler(service.store, { deviceID: "server", engine: ({ runID }) => {
    calls.push(runID!);
    return new ScriptedEngine({ script: [{ text: "Done" }] });
  } });
  a.assign(target, "Queued 1", opts);
  a.assign(target, "Queued 2", opts);
  const free = a.assign(target, "Free");
  await other.cycle();
  await vi.waitFor(() => expect(a.run(free.id)?.data.status).toBe("done"));
  expect(a.run(pinned.id)?.data.status).toBe("running");
  expect(calls).toEqual([free.id]);
  other.stop();
});
