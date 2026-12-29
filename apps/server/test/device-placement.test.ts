// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, it, vi } from "vitest";
import { AgentStore, fromMs, MAIN_AGENT_ID, ScriptedEngine, WorkspaceTools } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { recommendDevice, recheckPlacement, type PlacementReport, type PlacementRequest } from "../src/device-placement.js";
import { Scheduler } from "../src/scheduler.js";

const now = Date.UTC(2026, 11, 29);
const group = { projectID: "project", devices: ["mac", "pc"] };
const job: PlacementRequest = { requestID: "request", projectID: group.projectID, phase: "new", group };
const devices = group.devices.map(deviceID => ({ v: 1 as const, deviceID, seenAt: now }));
const report = (deviceID: string, patch: Partial<PlacementReport> = {}): PlacementReport =>
  ({ deviceID, projectID: job.projectID, requestID: job.requestID, checkedAt: now, projectAllowed: true,
    folderReady: true, toolsReady: true, freeSlots: 1, ...patch });

it("leaves usual and fixed routing intact and never moves an uncertain or started run", () => {
  const ordinary: PlacementRequest = { requestID: "request", projectID: "project", phase: "new" };
  expect(recommendDevice(ordinary, false, [], [], now)).toEqual({ state: "usual" });
  const pinned = { ...job, deviceID: "pc" };
  expect(recommendDevice(pinned, false, devices, [], now)).toEqual({ state: "fixed", deviceID: "pc" });
  expect(recommendDevice(pinned, true, devices.slice(0, 1), [report("mac")], now)).toMatchObject({ state: "wait", reason: expect.stringContaining("reconnect") });
  for (const phase of ["unknown", "assigned", "started", "cancelled"] as const) {
    expect(recommendDevice({ ...job, phase }, true, devices, [report("mac")], now).state).toBe("wait");
  }
  expect(recommendDevice({ ...pinned, phase: "unknown" }, true, devices, [report("mac")], now).state).toBe("wait");
});

it("requires a coordinator, project permission and current request-specific evidence beyond presence", () => {
  const mac = report("mac");
  expect(recommendDevice(job, false, devices, [mac], now).state).toBe("wait");
  for (const invalid of [{ ...group, devices: [] }, { ...group, projectID: "other" }]) {
    expect(recommendDevice({ ...job, group: invalid }, true, devices, [mac], now).state).toBe("wait");
  }
  for (const reports of [[], [mac, mac], [report("unknown")], [report("pc", { requestID: "other" })],
    [report("mac", { projectID: "other" })], [report("mac", { checkedAt: now - 30_000 })], [report("pc", { checkedAt: now + 1 })],
    [report("pc", { freeSlots: 0.1 })], [report("mac", { projectAllowed: false })]]) {
    expect(recommendDevice(job, true, devices, reports, now).state).toBe("wait");
  }
  expect(recommendDevice(job, true, devices, [report("mac", { checkedAt: now + 180_000 })], now + 180_000).state).toBe("wait");
  const busy = recommendDevice(job, true, devices, [report("mac", { toolsReady: false }), report("pc", { freeSlots: 0 })], now);
  expect(busy).toMatchObject({ state: "wait", reason: expect.stringMatching(/tools.*slot/) });
});

it("prefers eligible free slots and breaks ties in project order", () => {
  const choose = (...reports: PlacementReport[]) => recommendDevice(job, true, devices, reports, now);
  expect(choose(report("pc"), report("mac"))).toMatchObject({ state: "recommend", deviceID: "mac" });
  expect(choose(report("pc", { freeSlots: 2 }), report("mac"))).toMatchObject({ state: "recommend", deviceID: "pc" });
  expect(choose(report("pc"), report("mac", { freeSlots: 5, folderReady: false }))).toMatchObject({ state: "recommend", deviceID: "pc" });
});

it("checks the persisted assignment locally and leaves execution to the assigned scheduler", async () => {
  const store = new WorkspaceStore({ node: "host", persistence: new MemoryPersistence(), now: () => fromMs(now) });
  const agents = new AgentStore(store, () => now, "mac");
  agents.createProject("Build", { id: job.projectID, createLead: false });
  agents.announceDevice();
  new AgentStore(store, () => now, "pc", true).announceDevice();
  const pc = report("pc");
  const pick = recommendDevice(job, true, agents.devices().map(d => d.data), [report("mac", { toolsReady: false }), pc], now);
  if (pick.state !== "recommend") throw new Error("Missing recommendation");
  const assigned: PlacementRequest = { ...job, phase: "assigned", deviceID: pick.deviceID };
  const make = (id: string) => agents.createRun({ deviceID: pick.deviceID, projectID: job.projectID,
    kind: "schedule", status: "queued", agentID: MAIN_AGENT_ID, title: "Test", instructions: "Prepare" }, id);
  const check = (d: string, r: PlacementReport) => recheckPlacement(assigned, agents.run(job.requestID), d, r, now).state;
  expect(check("pc", pc)).toBe("wait");
  make(job.requestID);
  expect(check("mac", report("mac"))).toBe("wait");
  for (const patch of [{ folderReady: false }, { toolsReady: false }, { freeSlots: 0 }, { projectAllowed: false }]) {
    expect(check("pc", report("pc", patch))).toBe("wait");
  }
  expect(check("pc", pc)).toBe("eligible");
  make("cancelled");
  agents.updateRun("cancelled", { status: "cancelled" });
  expect(recheckPlacement({ ...assigned, requestID: "cancelled" }, agents.run("cancelled"), "pc",
    report("pc", { requestID: "cancelled" }), now).state).toBe("wait");
  const calls: string[] = [];
  const servers = group.devices.map(deviceID => new Scheduler(store, { deviceID, pinnedOnly: deviceID === "pc", now: () => now, engine: ({ policy }) => {
    calls.push(deviceID);
    return new ScriptedEngine({ policy, tools: new WorkspaceTools(store), script: [{ text: "Done" }] });
  } }));
  try {
    await Promise.all(servers.map(server => server.cycle()));
    await vi.waitFor(() => expect(agents.run(job.requestID)?.data).toMatchObject({ status: "done", deviceID: "pc" }));
    expect(calls).toEqual(["pc"]);
  } finally { await Promise.all(servers.map(server => server.stop())); }
});
