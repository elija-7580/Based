// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import { AgentStore, delegateTask, MAIN_AGENT_ID, TaskRowAgents, WorkspaceTools } from "../src/index.js";

function setup() {
  let time = Date.now();
  const now = () => time;
  const store = new WorkspaceStore({ node: "device-test", persistence: new MemoryPersistence() });
  const client = new AgentStore(store, now);
  const mac = new AgentStore(store, now, "mac");
  const linux = new AgentStore(store, now, "Linux");
  return { store, client, mac, linux, advance: (ms: number) => { time += ms; } };
}

const to = { agentID: MAIN_AGENT_ID };

describe("agent execution devices", () => {
  it("keeps ordinary assignments eligible on any runner while targeting the exact configured id", () => {
    const { client, linux, mac, store } = setup();
    expect(client.claimRun(client.assign(to, "Default").id, "tab")).toBe(true);
    const run = client.assign(to, "Device only", { deviceID: "mac" });
    expect(store.blocks.get(run.id)?.props).not.toHaveProperty("run");
    expect(linux.claimRun(run.id, "mac")).toBe(false);
    expect(client.claimRun(run.id, "server:mac")).toBe(false);
    expect(mac.claimRun(run.id, "server:session")).toBe(true);
    expect(linux.updateRun(run.id, { status: "done", requireOwner: "server:session" })).toBeUndefined();
    expect(mac.run(run.id)?.data.status).toBe("running");
    expect(() => client.assign(to, "Invalid", { deviceID: "" })).toThrow(/device ID/);
    expect(() => client.assign(to, "Invalid", { deviceID: "invalid id" })).toThrow(/device ID/);
  });

  it("keeps a group request out of the ordinary queue until the coordinator chooses once", () => {
    const { client, mac, linux, store } = setup();
    const projectID = client.createProject("Drafts").id;
    client.updateProject(projectID, { deviceGroup: { devices: ["mac", "Linux"] } });
    const result = delegateTask(store, client, { to, text: "Draft", projectID });
    if (result.status !== "assigned") throw new Error(result.status);
    const id = result.run.id;
    expect(store.blocks.get(id)?.props).not.toHaveProperty("run");
    expect(JSON.stringify(store.blocks.get(result.rowID)?.values)).not.toContain("agent:");
    expect(new TaskRowAgents(store, linux, { server: true }).assignRow(result.rowID)).toEqual([]);
    expect(mac.claimRun(id, "server:mac")).toBe(false);
    new AgentStore(store, Date.now, "Linux", true).placeRun(id, "Not coordinator", "Linux");
    expect(client.run(id)?.data.deviceID).toBeUndefined();
    mac.placeRun(id, "Confirmed", "Linux");
    mac.placeRun(id, "Replayed", "mac");
    expect(client.run(id)?.data.deviceID).toBe("Linux");
    expect(client.assign(to, "Child", { parentID: id, projectID }).data.deviceID).toBe("Linux");
    expect(client.assign(to, "Fixed", { projectID, deviceID: "mac" }).data.placement).toBeUndefined();
    client.updateProject(projectID, { deviceGroup: null });
    expect(client.assign(to, "Automatic", { projectID }).data.placement).toBeUndefined();
  });

  it("routes new work from chat and follow-ups cancelled before assignment through the group", () => {
    const { client, mac, linux } = setup();
    const projectID = client.createProject("Drafts").id;
    client.updateProject(projectID, { deviceGroup: { devices: ["Linux"] } });
    const turn = client.say("Start a report");
    client.updateRun(turn.id, { status: "running" });
    const job = client.startBackground(turn.id, to, "Draft", undefined, projectID);
    expect(job.data.placement?.devices).toEqual(["Linux"]);
    expect(client.claimRun(job.id, "tab")).toBe(false);
    client.updateRun(job.id, { status: "cancelled" });
    const next = client.followUp(job.id, "Another draft");
    expect(next.data.placement?.devices).toEqual(["Linux"]);
    expect(client.claimRun(next.id, "tab")).toBe(false);
    mac.placeRun(next.id, "Confirmed", "Linux");
    expect(linux.claimRun(next.id, "server:linux")).toBe(true);
    linux.updateRun(next.id, { status: "done", lease: null });
    const retry = client.retryRun(job.id)!;
    expect(retry.data.status).toBe("queued");
    expect(client.claimRun(job.id, "tab")).toBe(false);
    mac.placeRun(job.id, "Confirmed", "Linux");
    expect(client.run(job.id)?.data.deviceID).toBe("Linux");
    client.updateProject(projectID, { deviceGroup: { devices: ["mac"] } });
    const follow = client.followUp(next.id, "Edit");
    expect(follow.data.deviceID).toBe("Linux");
    expect(follow.data.placement).toBeUndefined();
  });

  it("never drops a pin on retry, follow-up or delegation", () => {
    const { client, linux, mac } = setup();
    const lead = client.assign(to, "Plan", { deviceID: "mac" });
    const child = client.assign(to, "Write", { parentID: lead.id });
    expect(child.data.deviceID).toBe("mac");
    expect(() => client.assign(to, "Move", { parentID: lead.id, deviceID: "Linux" })).toThrow(/parent/);
    mac.updateRun(child.id, { status: "failed" });
    expect(client.retryRun(child.id)?.data.deviceID).toBe("mac");
    expect(linux.claimRun(child.id, "server:linux")).toBe(false);
    expect(mac.claimRun(child.id, "server:mac")).toBe(true);
    mac.updateRun(child.id, { status: "done", lease: null });
    expect(client.followUp(child.id, "Revise").data.deviceID).toBe("mac");
  });

  it("does not create a second, unpinned order when the task reaches an older field watcher", () => {
    const { store, client, linux, mac } = setup();
    const result = delegateTask(store, client, { to, text: "Draft", deviceID: "mac" });
    if (result.status !== "assigned") throw new Error(result.status);
    expect(result.run.data).toMatchObject({ deviceID: "mac", taskRowID: result.rowID });
    expect(JSON.stringify(store.blocks.get(result.rowID)?.values)).not.toContain("agent:");
    expect(new TaskRowAgents(store, linux, { server: true }).assignRow(result.rowID)).toEqual([]);
    expect(new TaskRowAgents(store, mac, { server: true }).ready(result.run)).toBe(true);
    expect(delegateTask(store, client, { to, text: "Draft", deviceID: "Linux", rowID: result.rowID }).status).toBe("rejected");
    expect(client.runs()).toHaveLength(1);
  });

  it("routes clock, manual and event jobs and allows changing the target for future runs only", () => {
    const { store, client, linux, mac, advance } = setup();
    const routine = client.createSchedule("Digest", "every 10m", "Summarise", { deviceID: "mac" });
    expect(store.blocks.get(routine.id)?.props).not.toHaveProperty("schedule");
    advance(601_000);
    expect(linux.fireDueSchedule(routine.id)).toBeUndefined();
    expect(client.claimSchedule(routine.id)).toBe(false);
    const run = mac.fireDueSchedule(routine.id)!;
    expect(run.data.deviceID).toBe("mac");
    expect(mac.fireDueSchedule(routine.id)).toBeUndefined();
    client.updateSchedule(routine.id, { deviceID: "Linux", trigger: { kind: "event", event: "page.created" } });
    expect(client.run(run.id)?.data.deviceID).toBe("mac");
    const event = client.fireRoutine(routine.id, { kind: "event", key: "page1", event: "page.created" })!;
    expect(event.data.deviceID).toBe("Linux");
    expect(mac.claimRun(event.id, "server:mac")).toBe(false);
    expect(linux.claimRun(event.id, "server:linux")).toBe(true);
    expect(client.fireRoutine(routine.id, { kind: "manual" })?.data.deviceID).toBe("Linux");
    client.updateSchedule(routine.id, { deviceID: null });
    expect(store.blocks.get(routine.id)?.props).toHaveProperty("schedule");
    expect(store.blocks.get(routine.id)?.props).not.toHaveProperty("deviceSchedule");
    expect(client.fireRoutine(routine.id, { kind: "manual" })?.data.deviceID).toBeUndefined();
  });

  it("lists only opt-in devices, throttles presence and routes MCP tools", () => {
    const { store, client, mac, advance } = setup();
    const tools = new WorkspaceTools(store, { groups: ["agents", "team"] });
    const call = (name: string, args: Record<string, unknown> = {}) => tools.callSync(name, args as never);
    client.announceDevice();
    expect(client.devices()).toHaveLength(0);
    mac.announceDevice();
    const rev = store.revision;
    advance(30_000);
    mac.announceDevice();
    expect(store.revision).toBe(rev);
    advance(30_000);
    mac.announceDevice();
    expect(store.revision).toBeGreaterThan(rev);
    expect(client.snapshot().devices).toHaveLength(1);
    expect(call("list_team").text).toContain("device_id: mac");
    expect(call("assign_task", { agent: "main", task: "Draft", device_id: "mac" }).isError).toBeFalsy();
    expect(client.runs()[0]?.data.deviceID).toBe("mac");
    expect(call("get_run", { run_id: client.runs()[0]!.id }).text).toContain("device mac");
    expect(call("create_schedule", { prompt: "Send", when: "every 2h", device_id: "mac" }).isError).toBeFalsy();
    const id = client.schedules()[0]!.id;
    expect(call("list_schedules").text).toContain("device mac");
    expect(call("update_schedule", { id, device_id: "new", clear_device: true }).isError).toBeTruthy();
    expect(call("update_schedule", { id, clear_device: true }).isError).toBeFalsy();
    expect(client.schedules()[0]?.data.deviceID).toBeUndefined();
  });
});
