// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, it, vi } from "vitest";
import { AgentStore, CodingSessions, DEFAULT_AGENTS, MAIN_AGENT_ID, ScriptedEngine, WorkspaceTools } from "@based/brain";
import type { AppOptions } from "../src/app.js";
import { pair } from "./peer-helpers.js";

it("routes a pinned timed run and its approval between two encrypted peers", async () => {
  const calls: string[] = [];
  let now = Date.now();
  const options = (device: string): Partial<AppOptions> => ({
    agentDeviceID: device, agentPinnedOnly: device === "pc", nowMillis: () => now,
    agentEngine: store => ({ policy }) => {
      calls.push(device);
      return new ScriptedEngine({ policy, tools: new WorkspaceTools(store), script: [
        { tool: "create_page", input: { title: "Peer draft" } }, { text: "Draft saved" },
      ] });
    },
  });
  const { local, remote, mac, pc, a, b, credentials, start } = await pair(options("mac"), options("pc"));
  const sender = new AgentStore(local.sync.store, () => now);
  const target = new AgentStore(remote.sync.store, () => now);
  const routine = sender.createSchedule("Draft", "every 10m", "Save a page", { deviceID: "pc" });
  const one = await start(local, { ...mac, ...credentials(a, b), mode: "listen" });
  const two = await start(remote, { ...pc, ...credentials(b, a), mode: "connect" });
  expect(target.schedules()[0]?.data.deviceID).toBe("pc");
  now += 601_000;
  expect(await local.scheduler.cycle()).toBe(0);
  expect(await remote.scheduler.cycle()).toBe(1);
  await vi.waitFor(() => expect(target.runs()[0]?.data.status).toBe("needsYou"));
  await two.round();
  await one.round();
  await local.scheduler.cycle();
  const question = sender.runs()[0]!;
  expect(question.data).toMatchObject({ deviceID: "pc", scheduleID: routine.id, status: "needsYou" });
  local.scheduler.runner!.approve(question.id, question.data.approval!.callID, true);
  await vi.waitFor(() => expect(sender.run(question.id)?.data.status).toBe("queued"));
  await local.scheduler.cycle();
  expect(calls).toEqual(["pc"]);
  await one.round();
  await two.round();
  await remote.scheduler.cycle();
  await vi.waitFor(() => expect(target.run(question.id)?.data.status).toBe("done"));
  await two.round();
  await one.round();
  expect(sender.run(question.id)?.data).toMatchObject({ deviceID: "pc", status: "done", result: "Draft saved" });
  expect(local.pages.searchPages("Peer draft").filter(p => p.title === "Peer draft")).toHaveLength(1);
  await Promise.all([local.scheduler.cycle(), remote.scheduler.cycle()]);
  expect(calls).toEqual(["pc", "pc"]);
}, 20_000);

it("only one peer runs an automatic routine even before another replication round", async () => {
  const calls: string[] = [];
  let now = Date.now();
  const options = (device: string): Partial<AppOptions> => ({
    agentDeviceID: device, agentPinnedOnly: device === "pc", nowMillis: () => now,
    agentEngine: () => () => {
      calls.push(device);
      return new ScriptedEngine({ script: [{ text: "Done" }] });
    },
  });
  const { local, remote, mac, pc, dir, start } = await pair(options("mac"), options("pc"));
  const sender = new AgentStore(local.sync.store, () => now);
  sender.createSchedule("Refresh", "every 10m", "Summarise");
  const one = await start(local, { ...mac, mode: "folder" });
  const two = await start(remote, { ...pc, mode: "folder", dir });
  now += 601_000;
  await Promise.all([local.scheduler.cycle(), remote.scheduler.cycle()]);
  await vi.waitFor(() => expect(sender.runs()[0]?.data.status).toBe("done"));
  await one.round();
  await two.round();
  await remote.scheduler.cycle();
  expect(calls).toEqual(["mac"]);
  expect(new AgentStore(remote.sync.store).runs()[0]?.data.status).toBe("done");
}, 20_000);

it("places fresh project work only on a capable peer, rechecks locally and keeps cancellation", async () => {
  const calls: string[] = [];
  let now = Date.now();
  let installed = true;
  const options = (device: string): Partial<AppOptions> => ({
    coding: new CodingSessions({
      roots: [process.cwd()],
      agents: () => [{ ...DEFAULT_AGENTS[0]!, id: "local-tool", command: process.execPath, enabled: device === "pc" && installed }],
      connect: async () => { throw new Error("No external process"); },
    }),
    agentDeviceID: device, agentPinnedOnly: device === "pc", nowMillis: () => now,
    agentEngine: () => () => {
      calls.push(device);
      return new ScriptedEngine({ script: [{ text: "Done" }] });
    },
  });
  const { local, remote, mac, pc, dir, start } = await pair(options("mac"), options("pc"));
  const sender = new AgentStore(local.sync.store, () => now);
  const target = new AgentStore(remote.sync.store, () => now);
  const projectID = sender.createProject("Two devices").id;
  const group = { devices: ["mac", "pc"], tool: "local-tool" };
  sender.updateProject(projectID, { deviceGroup: group, codeFolder: process.cwd() });
  const assign = () => sender.assign({ agentID: MAIN_AGENT_ID }, "Summarize", { projectID });
  const jobs = [assign(), assign(), assign()];
  expect(sender.claimRun(jobs[0]!.id, "client")).toBe(false);
  const one = await start(local, { ...mac, mode: "folder" });
  const two = await start(remote, { ...pc, mode: "folder", dir });
  await remote.scheduler.cycle();
  expect(target.run(jobs[0]!.id)?.data.deviceID).toBeUndefined();
  await two.round();
  await one.round();
  now += 31_000;
  await local.scheduler.cycle();
  expect(sender.run(jobs[0]!.id)?.data.placement?.reason).toContain("fresh");
  await remote.scheduler.cycle();
  await two.round();
  await one.round();
  await local.scheduler.cycle();
  await local.scheduler.cycle();
  const assigned = jobs.filter(j => sender.run(j.id)?.data.deviceID === "pc");
  expect(assigned).toHaveLength(2);
  const run = assigned[0]!, cancelled = assigned[1]!;
  const waiting = jobs.find(j => !assigned.includes(j))!;
  expect(sender.run(waiting.id)?.data.placement?.reason).toContain("slot");
  sender.updateRun(waiting.id, { status: "cancelled" });
  sender.updateRun(cancelled.id, { status: "cancelled" });
  await one.round();
  await two.round();
  target.updateProject(projectID, { deviceGroup: { devices: ["mac"] } });
  await remote.scheduler.cycle();
  expect(calls).toEqual([]);
  expect(target.run(run.id)?.data.placement?.waiting).toContain("Project access");
  installed = false;
  target.updateProject(projectID, { deviceGroup: group });
  await remote.scheduler.cycle();
  expect(target.run(run.id)?.data.placement?.waiting).toContain("required tools");
  expect(calls).toEqual([]);
  installed = true;
  await Promise.all([local.scheduler.cycle(), remote.scheduler.cycle()]);
  await vi.waitFor(() => expect(target.run(run.id)?.data.status).toBe("done"));
  expect(target.run(run.id)?.data.placement?.waiting).toBeUndefined();
  expect(target.run(cancelled.id)?.data.status).toBe("cancelled");
  expect(calls).toEqual(["pc"]);
}, 20_000);
