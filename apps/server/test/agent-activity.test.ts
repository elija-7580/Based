// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentStore, MAIN_AGENT_ID, ScriptedEngine, runActivity, scheduleActivity } from "@based/brain";
import { homeModel } from "@based/brain/home";
import { changeWorkspaceEvent, workspaceEvents } from "@based/brain/calendar";
import { createTaskTracker } from "@based/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, expect, it, vi } from "vitest";
import { auth, post, startApp } from "./helpers.js";

const apps: { close(): Promise<void> }[] = [];
afterEach(async () => { for (const app of apps.splice(0)) await app.close(); });

async function mcp(url: string) {
  const client = new Client({ name: "activity", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(url + "/mcp?tools=all"), { requestInit: { headers: auth } }));
  apps.unshift(client);
  return async (name: string, args: Record<string, unknown> = {}) => {
    const reply = await client.callTool({ name, arguments: args });
    expect(reply.isError).not.toBe(true);
    return JSON.stringify(reply.content);
  };
}

it("keeps an attempted outside effect blocked after restart, including a stale offline retry", async () => {
  const db = join(mkdtempSync(join(tmpdir(), "based-effect-")), "day.sqlite");
  let writes = 0;
  const open = () => startApp({ db, scheduleEvery: 60000, agentEngine: store => ({ policy, runID }) => new ScriptedEngine({
    label: "local/fixture", policy,
    tools: {
      specs: [{ name: "test_write", description: "Local fixture", inputSchema: {} }],
      isWrite: () => true,
      call: async () => {
        if (new AgentStore(store).run(runID!)?.data.writeAttempt === "test_write") writes++;
        throw new Error("Lost acknowledgement");
      },
    },
    script: [{ tool: "test_write", input: {} }, { fail: "Lost acknowledgement" }],
  }) });
  const first = await open();
  const agents = new AgentStore(first.sync.store);
  agents.saveMain(a => { a.permissions.mode = "free"; });
  const schedule = agents.createSchedule("Weekly", "hourly", "Review");
  const run = agents.fireRoutine(schedule.id, { kind: "manual" })!;
  const initial = first.sync.store.blocks.get(run.id)!;
  await vi.waitFor(() => expect(agents.run(run.id)?.data.status).toBe("failed"));
  await first.close();
  const after = await open();
  apps.push(after);
  const current = new AgentStore(after.sync.store);
  const activity = runActivity(current.run(run.id)!);
  expect(activity).toMatchObject({ retry: false, model: "local/fixture", trigger: "manual", reason: "Lost acknowledgement" });
  expect(activity.blocked).toContain("test_write");
  expect(current.retryRun(run.id)?.data.status).toBe("failed");
  const stale = { ...initial, props: { run: { ...run.data, retryCount: 1, status: "queued" } } };
  expect((await post(after.url + "/sync/v2/push", { records: [{ kind: "block", data: stale }] })).status).toBe(200);
  await after.scheduler.cycle();
  expect(current.run(run.id)?.data.status).toBe("failed");
  expect(writes).toBe(1);
  const read = await mcp(after.url);
  expect(await read("inbox")).toContain("Lost acknowledgement");
  expect(await read("get_run", { run_id: run.id })).toContain("Retry blocked:");
  expect(await read("list_schedules")).toContain("last failed");
});

it("retries a failure before dispatch once and follows the same record through Home and MCP", async () => {
  let calls = 0;
  const app = await startApp({ scheduleEvery: 60000, agentEngine: () => () => new ScriptedEngine({
    label: "local/fixture", script: () => ++calls === 1 ? [{ fail: "Provider unavailable" }] : [{ text: "Finished" }],
  }) });
  apps.push(app);
  const agents = new AgentStore(app.sync.store);
  const job = agents.assign({ agentID: MAIN_AGENT_ID }, "Prepare");
  await vi.waitFor(() => expect(agents.run(job.id)?.data.status).toBe("failed"));
  expect(runActivity(agents.run(job.id)!).retry).toBe(true);
  expect(homeModel({ snapshot: agents.snapshot(), frame: "today", nowMs: Date.now(), approvals: [] }).done)
    .toContainEqual(expect.objectContaining({ runID: job.id, state: "failed", detail: "Provider unavailable" }));
  const read = await mcp(app.url);
  expect(await read("inbox")).toContain("Provider unavailable");
  agents.retryRun(job.id);
  agents.retryRun(job.id);
  await vi.waitFor(() => expect(agents.run(job.id)?.data.status).toBe("done"));
  expect(calls).toBe(2);
  const receipt = await read("get_run", { run_id: job.id });
  for (const part of ["Finished", "Trigger:", "Duration:", "Model: local/fixture", "Result link: get_run " + job.id]) expect(receipt).toContain(part);
});

it("reports future calendar matches and row events without assigning arbitrary dates to a database", async () => {
  const app = await startApp({ scheduleEvery: false });
  apps.push(app);
  const store = app.sync.store, agents = new AgentStore(store);
  const db = createTaskTracker(store, { parent: "w" }).databaseID;
  agents.createSchedule("Rows", "", "Check", { trigger: { kind: "event", event: "row.created", databaseID: db } });
  const cal = agents.createSchedule("Daily", "", "Prepare", { trigger: { kind: "event", event: "calendar.event", serverCalendar: true, leadMinutes: 10, titleContains: "team" } });
  const startMs = Date.now() + 3600000;
  for (const title of ["Lunch", "Team day"]) changeWorkspaceEvent(store, { kind: "create", fields: {
    title, startMs: title === "Lunch" ? startMs - 60000 : startMs, endMs: startMs + 3600000, allDay: false,
  } });
  expect(scheduleActivity(cal, [], workspaceEvents(store)).nextMs).toBe(startMs - 600000);
  const list = await (await mcp(app.url))("list_schedules");
  expect(list).toContain("next matching row.created in " + db);
  expect(list).toContain(new Date(startMs - 600000).toISOString().slice(0,16).replace("T", " "));
});
